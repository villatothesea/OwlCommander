//! Windows shell file icons → in-memory `gpui::Image` (BMP bytes, no disk
//! round-trip, no PNG encode). Extraction runs on a background worker; rows
//! paint a fallback icon first and swap in the real icon on repaint.
#![allow(non_snake_case, dead_code)]

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use gpui_kit::{Image, ImageFormat};

static CACHE: OnceLock<Mutex<HashMap<String, Arc<Image>>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, Arc<Image>>> {
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_key(path: &str, is_dir: bool) -> String {
    // Do not call `exists()` here — this runs from paint. `is_dir` already
    // comes from the directory listing.
    if is_dir {
        format!("dir:{}", path.to_ascii_lowercase())
    } else {
        format!("file:{}", path.to_ascii_lowercase())
    }
}

/// Extraction requests queued for the background worker (cache key set).
static PENDING: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();
/// Channel feeding `(path, is_dir)` to the extraction worker.
static QUEUE: OnceLock<std::sync::mpsc::SyncSender<(String, bool)>> = OnceLock::new();
/// Bumped by the worker when a whole request batch drains; panels watch it
/// to repaint once per batch instead of blocking paint on SHGetFileInfoW.
static READY_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn pending() -> &'static Mutex<std::collections::HashSet<String>> {
    PENDING.get_or_init(|| Mutex::new(std::collections::HashSet::new()))
}

/// Generation counter of completed extraction batches — repaint scheduling.
pub fn ready_gen() -> u64 {
    READY_GEN.load(std::sync::atomic::Ordering::Relaxed)
}

fn enqueue_extraction(path: &str, is_dir: bool, key: &str) {
    {
        let Ok(mut p) = pending().lock() else {
            return;
        };
        if p.contains(key) {
            return;
        }
        p.insert(key.to_string());
    }
    let tx = QUEUE.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::sync_channel::<(String, bool)>(512);
        std::thread::Builder::new()
            .name("shell-icons".into())
            .spawn(move || {
                while let Ok((path, is_dir)) = rx.recv() {
                    let key = cache_key(&path, is_dir);
                    match extract_to_image(&path, is_dir) {
                        Some(image) => {
                            if let Ok(mut guard) = cache().lock() {
                                guard.insert(key.clone(), image);
                            }
                        }
                        None => {
                            if let Ok(mut f) = failed().lock() {
                                f.insert(key.clone());
                            }
                        }
                    }
                    // Repaint only when the request batch drains — one wave
                    // per navigation instead of a flicker per icon.
                    let drained = if let Ok(mut p) = pending().lock() {
                        p.remove(&key);
                        p.is_empty()
                    } else {
                        false
                    };
                    if drained {
                        READY_GEN.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    }
                }
            })
            .expect("spawn shell-icons worker");
        tx
    });
    // If the queue is full the row just shows the fallback icon this paint;
    // the pending marker is cleared so a later paint can retry.
    if tx.try_send((path.to_string(), is_dir)).is_err() {
        if let Ok(mut p) = pending().lock() {
            p.remove(key);
        }
    }
}

/// Deterministic on-disk BMP slot for a cache key — reused across sessions,
/// so an icon extracted once never has to be extracted again.
fn bmp_path_for(key: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join("duckcommander-shell-icons");
    let name = format!("{:x}.bmp", {
        use std::collections::hash_map::DefaultHasher;
        use std::hash::{Hash, Hasher};
        let mut hasher = DefaultHasher::new();
        key.hash(&mut hasher);
        hasher.finish()
    });
    dir.join(name)
}

fn image_from_bmp(bytes: Vec<u8>) -> Arc<Image> {
    Arc::new(Image::from_bytes(ImageFormat::Bmp, bytes))
}

/// Load a cached BMP slot from disk into the memory cache, if present.
fn load_disk_slot(key: &str) -> Option<Arc<Image>> {
    let slot = bmp_path_for(key);
    let bytes = std::fs::read(&slot).ok()?;
    let image = image_from_bmp(bytes);
    if let Ok(mut guard) = cache().lock() {
        guard.insert(key.to_string(), image.clone());
    }
    Some(image)
}

/// Keys whose extraction failed — negative cache so a paint-path miss does
/// not re-read the disk slot + re-enqueue every frame.
static FAILED: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();

fn failed() -> &'static Mutex<std::collections::HashSet<String>> {
    FAILED.get_or_init(|| Mutex::new(std::collections::HashSet::new()))
}

/// Returns the shell icon image for `path`, or None (fallback icon) while
/// extraction runs on the background worker.
pub fn shell_icon(path: &str, is_dir: bool) -> Option<Arc<Image>> {
    #[cfg(not(windows))]
    {
        let _ = (path, is_dir);
        None
    }
    #[cfg(windows)]
    {
        let key = cache_key(path, is_dir);
        if let Ok(guard) = cache().lock() {
            if let Some(p) = guard.get(&key) {
                return Some(p.clone());
            }
        }
        // Already queued or known-bad: nothing to do this frame — critical
        // because this runs inside paint for every visible row.
        if let Ok(p) = pending().lock() {
            if p.contains(&key) {
                return None;
            }
        }
        if let Ok(f) = failed().lock() {
            if f.contains(&key) {
                return None;
            }
        }
        if let Some(image) = load_disk_slot(&key) {
            return Some(image);
        }
        enqueue_extraction(path, is_dir, &key);
        None
    }
}

/// Blocking extraction for the pre-paint warm path: fills the cache for
/// `path` (memory or disk) so the first frame of a fresh listing already
/// has real icons. Caller bounds the total time spent here.
#[cfg(windows)]
pub fn prefetch(path: &str, is_dir: bool) {
    let key = cache_key(path, is_dir);
    if let Ok(guard) = cache().lock() {
        if guard.contains_key(&key) {
            return;
        }
    }
    if load_disk_slot(&key).is_some() {
        return;
    }
    if let Some(image) = extract_to_image(path, is_dir) {
        if let Ok(mut guard) = cache().lock() {
            guard.insert(key.clone(), image);
        }
    }
    // Drop a queued duplicate if one raced in from a prior paint.
    if let Ok(mut p) = pending().lock() {
        p.remove(&key);
    }
}

#[cfg(not(windows))]
pub fn prefetch(_path: &str, _is_dir: bool) {}

#[cfg(windows)]
fn extract_to_image(path: &str, is_dir: bool) -> Option<Arc<Image>> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[repr(C)]
    struct SHFILEINFOW {
        hIcon: isize,
        iIcon: i32,
        dwAttributes: u32,
        szDisplayName: [u16; 260],
        szTypeName: [u16; 80],
    }

    #[repr(C)]
    struct ICONINFO {
        fIcon: i32,
        xHotspot: u32,
        yHotspot: u32,
        hbmMask: isize,
        hbmColor: isize,
    }

    #[repr(C)]
    struct BITMAP {
        bmType: i32,
        bmWidth: i32,
        bmHeight: i32,
        bmWidthBytes: i32,
        bmPlanes: u16,
        bmBitsPixel: u16,
        bmBits: *mut u8,
    }

    #[repr(C)]
    struct BITMAPINFOHEADER {
        biSize: u32,
        biWidth: i32,
        biHeight: i32,
        biPlanes: u16,
        biBitCount: u16,
        biCompression: u32,
        biSizeImage: u32,
        biXPelsPerMeter: i32,
        biYPelsPerMeter: i32,
        biClrUsed: u32,
        biClrImportant: u32,
    }

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHGetFileInfoW(
            pszPath: *const u16,
            dwFileAttributes: u32,
            psfi: *mut SHFILEINFOW,
            cbFileInfo: u32,
            uFlags: u32,
        ) -> usize;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn DestroyIcon(hIcon: isize) -> i32;
        fn GetIconInfo(hIcon: isize, piconinfo: *mut ICONINFO) -> i32;
    }
    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn GetObjectW(h: isize, c: i32, pv: *mut u8) -> i32;
        fn GetDIBits(
            hdc: isize,
            hbm: isize,
            start: u32,
            cLines: u32,
            lpvBits: *mut u8,
            lpbmi: *mut u8,
            usage: u32,
        ) -> i32;
        fn CreateCompatibleDC(hdc: isize) -> isize;
        fn DeleteDC(hdc: isize) -> i32;
        fn DeleteObject(ho: isize) -> i32;
    }

    const SHGFI_ICON: u32 = 0x000000100;
    const SHGFI_SMALLICON: u32 = 0x000000001;
    const SHGFI_USEFILEATTRIBUTES: u32 = 0x000000010;
    const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
    const FILE_ATTRIBUTE_NORMAL: u32 = 0x80;
    const BI_RGB: u32 = 0;
    const DIB_RGB_COLORS: u32 = 0;

    let wide: Vec<u16> = OsStr::new(path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let mut sfi: SHFILEINFOW = unsafe { std::mem::zeroed() };
    let attrs = if is_dir {
        FILE_ATTRIBUTE_DIRECTORY
    } else {
        FILE_ATTRIBUTE_NORMAL
    };
    // Real shell icon for the actual path (exe overlays, OneDrive badges,
    // special known-folder icons). Runs off-paint (worker / bounded warm
    // path). Nonexistent paths fail fast and fall through to the
    // attribute-only lookup below.
    let mut ok: usize = unsafe {
        SHGetFileInfoW(
            wide.as_ptr(),
            0,
            &mut sfi,
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_SMALLICON,
        )
    };
    if ok == 0 || sfi.hIcon == 0 {
        sfi = unsafe { std::mem::zeroed() };
        ok = unsafe {
            SHGetFileInfoW(
                wide.as_ptr(),
                attrs,
                &mut sfi,
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_SMALLICON | SHGFI_USEFILEATTRIBUTES,
            )
        };
    }
    if ok == 0 || sfi.hIcon == 0 {
        return None;
    }

    let result = (|| {
        let mut ii: ICONINFO = unsafe { std::mem::zeroed() };
        if unsafe { GetIconInfo(sfi.hIcon, &mut ii) } == 0 {
            return None;
        }
        let hbm = if ii.hbmColor != 0 {
            ii.hbmColor
        } else {
            ii.hbmMask
        };
        if hbm == 0 {
            if ii.hbmMask != 0 {
                unsafe { DeleteObject(ii.hbmMask) };
            }
            if ii.hbmColor != 0 {
                unsafe { DeleteObject(ii.hbmColor) };
            }
            return None;
        }

        let mut bm: BITMAP = unsafe { std::mem::zeroed() };
        if unsafe {
            GetObjectW(
                hbm,
                std::mem::size_of::<BITMAP>() as i32,
                &mut bm as *mut _ as *mut u8,
            )
        } == 0
        {
            if ii.hbmMask != 0 {
                unsafe { DeleteObject(ii.hbmMask) };
            }
            if ii.hbmColor != 0 {
                unsafe { DeleteObject(ii.hbmColor) };
            }
            return None;
        }

        let w = bm.bmWidth.max(1);
        let h = bm.bmHeight.max(1);
        let mut bmi = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h, // top-down
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            biSizeImage: 0,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
        };
        let mut pixels = vec![0u8; (w * h * 4) as usize];
        let hdc = unsafe { CreateCompatibleDC(0) };
        if hdc == 0 {
            if ii.hbmMask != 0 {
                unsafe { DeleteObject(ii.hbmMask) };
            }
            if ii.hbmColor != 0 {
                unsafe { DeleteObject(ii.hbmColor) };
            }
            return None;
        }
        let got = unsafe {
            GetDIBits(
                hdc,
                hbm,
                0,
                h as u32,
                pixels.as_mut_ptr(),
                &mut bmi as *mut _ as *mut u8,
                DIB_RGB_COLORS,
            )
        };
        unsafe { DeleteDC(hdc) };
        if ii.hbmMask != 0 {
            unsafe { DeleteObject(ii.hbmMask) };
        }
        if ii.hbmColor != 0 {
            unsafe { DeleteObject(ii.hbmColor) };
        }
        if got == 0 {
            return None;
        }

        // BMP (BI_BITFIELDS, alpha mask) keeps the BGRA byte order as-is —
        // no channel swap, no compression, just a 138-byte header.
        let bmp = bmp_bytes(w as u32, h as u32, &pixels);
        let image = image_from_bmp(bmp.clone());
        // Persist to the disk slot so later sessions skip extraction.
        let dir = std::env::temp_dir().join("duckcommander-shell-icons");
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(bmp_path_for(&cache_key(path, is_dir)), bmp);
        Some(image)
    })();

    unsafe { DestroyIcon(sfi.hIcon) };
    result
}

/// BITMAPV5HEADER (124B) + BITMAPFILEHEADER (14B) around raw 32bpp BGRA
/// pixels, top-down. `image` crate decodes via bitfield masks → RGBA8.
#[cfg(windows)]
fn bmp_bytes(width: u32, height: u32, bgra: &[u8]) -> Vec<u8> {
    const FILE_HEADER: usize = 14;
    const V5: usize = 124;
    let pixel_bytes = bgra.len() as u32;
    let mut out = Vec::with_capacity(FILE_HEADER + V5 + bgra.len());
    // BITMAPFILEHEADER
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&((FILE_HEADER + V5) as u32 + pixel_bytes).to_le_bytes());
    out.extend_from_slice(&[0; 4]); // reserved
    out.extend_from_slice(&((FILE_HEADER + V5) as u32).to_le_bytes());
    // BITMAPV5HEADER
    out.extend_from_slice(&(V5 as u32).to_le_bytes()); // bV5Size
    out.extend_from_slice(&(width as i32).to_le_bytes()); // width
    out.extend_from_slice(&(-(height as i32)).to_le_bytes()); // top-down
    out.extend_from_slice(&1u16.to_le_bytes()); // planes
    out.extend_from_slice(&32u16.to_le_bytes()); // bpp
    out.extend_from_slice(&3u32.to_le_bytes()); // BI_BITFIELDS
    out.extend_from_slice(&pixel_bytes.to_le_bytes()); // sizeImage
    out.extend_from_slice(&0i32.to_le_bytes()); // xppm
    out.extend_from_slice(&0i32.to_le_bytes()); // yppm
    out.extend_from_slice(&0u32.to_le_bytes()); // clrUsed
    out.extend_from_slice(&0u32.to_le_bytes()); // clrImportant
    out.extend_from_slice(&0x00FF_0000u32.to_le_bytes()); // red mask
    out.extend_from_slice(&0x0000_FF00u32.to_le_bytes()); // green mask
    out.extend_from_slice(&0x0000_00FFu32.to_le_bytes()); // blue mask
    out.extend_from_slice(&0xFF00_0000u32.to_le_bytes()); // alpha mask
    out.extend_from_slice(&0x7352_4742u32.to_le_bytes()); // LCS_sRGB
    out.extend_from_slice(&[0u8; 36]); // endpoints
    out.extend_from_slice(&[0u8; 16]); // gammaRed/Green/Blue + intent
    out.extend_from_slice(&[0u8; 12]); // profileData + profileSize + reserved
    debug_assert_eq!(out.len(), FILE_HEADER + V5);
    out.extend_from_slice(bgra);
    out
}
