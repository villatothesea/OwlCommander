//! Windows shell thumbnail via IShellItemImageFactory → PNG under %TEMP%/duckcommander-thumbs/.
//! No extra crates; HBITMAP → BGRA → RGBA → minimal PNG (stored zlib).
#![allow(non_snake_case, dead_code, clippy::too_many_arguments)]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
#[cfg(windows)]
use std::time::Duration;
use std::time::SystemTime;

const THUMB_PX: i32 = 512;

static CACHE: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, PathBuf>> {
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_key(path: &Path, mtime: Option<SystemTime>) -> String {
    let mt = mtime
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{}|{mt}", path.to_string_lossy().to_ascii_lowercase())
}

/// Extract a shell thumbnail PNG for `path`. Cached by path+mtime.
/// Returns Ok(png_path) or Err with a short Chinese reason.
pub fn shell_thumb_png(path: &Path) -> Result<PathBuf, String> {
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("thumbnails are only available on Windows".into())
    }
    #[cfg(windows)]
    {
        let loose = path.to_string_lossy().to_ascii_lowercase();
        if let Ok(guard) = cache().lock() {
            if let Some(p) = guard.get(&loose) {
                return Ok(p.clone());
            }
        }
        if !path.is_file() {
            return Err("not a file".into());
        }
        let mtime = std::fs::metadata(path).ok().and_then(|m| m.modified().ok());
        let key = cache_key(path, mtime);
        let path_owned = path.to_path_buf();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let r = extract_thumb_sta(&path_owned);
            let _ = tx.send(r);
        });
        let result = rx
            .recv_timeout(Duration::from_secs(3))
            .map_err(|_| "thumbnail timed out".to_string())??;
        if let Ok(mut guard) = cache().lock() {
            guard.insert(key, result.clone());
            guard.insert(loose, result.clone());
        }
        Ok(result)
    }
}

/// Convenience: try thumb, else None (caller falls back to text summary).
pub fn shell_thumb_png_opt(path: &Path) -> Option<PathBuf> {
    shell_thumb_png(path).ok()
}

#[cfg(windows)]
fn extract_thumb_sta(path: &Path) -> Result<PathBuf, String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[repr(C)]
    struct GUID {
        Data1: u32,
        Data2: u16,
        Data3: u16,
        Data4: [u8; 8],
    }

    #[repr(C)]
    struct SIZE {
        cx: i32,
        cy: i32,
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

    // IShellItemImageFactory
    const IID_ISHELL_ITEM_IMAGE_FACTORY: GUID = GUID {
        Data1: 0xbcc18b79,
        Data2: 0xba16,
        Data3: 0x442f,
        Data4: [0x80, 0xc4, 0x8a, 0x59, 0xc3, 0x0c, 0x46, 0x3b],
    };
    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const SIIGBF_BIGGERSIZEOK: u32 = 0x01;
    const BI_RGB: u32 = 0;
    const DIB_RGB_COLORS: u32 = 0;

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(pv: *mut u8, dw: u32) -> i32;
        fn CoUninitialize();
    }
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHCreateItemFromParsingName(
            pszPath: *const u16,
            pbc: *mut u8,
            riid: *const GUID,
            ppv: *mut *mut u8,
        ) -> i32;
    }
    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn GetObjectW(h: isize, cb: i32, pv: *mut u8) -> i32;
        fn CreateCompatibleDC(hdc: isize) -> isize;
        fn DeleteDC(hdc: isize) -> i32;
        fn GetDIBits(
            hdc: isize,
            hbm: isize,
            start: u32,
            cLines: u32,
            lpvBits: *mut u8,
            lpbmi: *mut u8,
            usage: u32,
        ) -> i32;
        fn DeleteObject(h: isize) -> i32;
    }

    unsafe fn vtable(this: *mut u8) -> *const *const u8 {
        unsafe { *(this as *const *const *const u8) }
    }

    let wide: Vec<u16> = OsStr::new(path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        let hr_init = CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED);
        // S_OK=0, S_FALSE=1, RPC_E_CHANGED_MODE=0x80010106 — continue if already init
        let _ = hr_init;

        let mut item: *mut u8 = std::ptr::null_mut();
        let hr = SHCreateItemFromParsingName(
            wide.as_ptr(),
            std::ptr::null_mut(),
            &IID_ISHELL_ITEM_IMAGE_FACTORY,
            &mut item,
        );
        if hr < 0 || item.is_null() {
            CoUninitialize();
            return Err(format!("SHCreateItemFromParsingName failed (0x{hr:08X})"));
        }

        // IShellItemImageFactory::GetImage is vtable slot 3 (after QI/AddRef/Release)
        let vt = vtable(item);
        type GetImageFn = unsafe extern "system" fn(
            this: *mut u8,
            size: SIZE,
            flags: u32,
            phbm: *mut isize,
        ) -> i32;
        let get_image: GetImageFn = std::mem::transmute(*vt.add(3));
        let mut hbm: isize = 0;
        let size = SIZE {
            cx: THUMB_PX,
            cy: THUMB_PX,
        };
        let hr_img = get_image(item, size, SIIGBF_BIGGERSIZEOK, &mut hbm);

        // Release shell item (vtable[2])
        type ReleaseFn = unsafe extern "system" fn(this: *mut u8) -> u32;
        let release: ReleaseFn = std::mem::transmute(*vt.add(2));
        release(item);

        if hr_img < 0 || hbm == 0 {
            CoUninitialize();
            return Err(format!("GetImage failed (0x{hr_img:08X})"));
        }

        let mut bm: BITMAP = std::mem::zeroed();
        if GetObjectW(
            hbm,
            std::mem::size_of::<BITMAP>() as i32,
            &mut bm as *mut _ as *mut u8,
        ) == 0
        {
            DeleteObject(hbm);
            CoUninitialize();
            return Err("GetObjectW failed".into());
        }
        let w = bm.bmWidth.max(1);
        let h = bm.bmHeight.max(1);
        let mut bmi = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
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
        let hdc = CreateCompatibleDC(0);
        if hdc == 0 {
            DeleteObject(hbm);
            CoUninitialize();
            return Err("CreateCompatibleDC failed".into());
        }
        let got = GetDIBits(
            hdc,
            hbm,
            0,
            h as u32,
            pixels.as_mut_ptr(),
            &mut bmi as *mut _ as *mut u8,
            DIB_RGB_COLORS,
        );
        DeleteDC(hdc);
        DeleteObject(hbm);
        if got == 0 {
            CoUninitialize();
            return Err("GetDIBits failed".into());
        }
        // BGRA → RGBA
        for px in pixels.chunks_exact_mut(4) {
            px.swap(0, 2);
        }

        let dir = std::env::temp_dir().join("duckcommander-thumbs");
        std::fs::create_dir_all(&dir).map_err(|e| format!("mkdir thumbs: {e}"))?;
        let name = {
            use std::collections::hash_map::DefaultHasher;
            use std::hash::{Hash, Hasher};
            let mut hasher = DefaultHasher::new();
            path.to_string_lossy().hash(&mut hasher);
            if let Ok(meta) = std::fs::metadata(path) {
                if let Ok(m) = meta.modified() {
                    if let Ok(d) = m.duration_since(SystemTime::UNIX_EPOCH) {
                        d.as_secs().hash(&mut hasher);
                    }
                }
            }
            format!("{:x}.png", hasher.finish())
        };
        let out = dir.join(name);
        write_rgba_png(&out, w as u32, h as u32, &pixels).map_err(|e| format!("write PNG: {e}"))?;
        CoUninitialize();
        Ok(out)
    }
}

fn write_rgba_png(path: &Path, width: u32, height: u32, rgba: &[u8]) -> std::io::Result<()> {
    fn crc32(data: &[u8]) -> u32 {
        let mut c = 0xffff_ffffu32;
        for &b in data {
            c ^= b as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 {
                    0xedb8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                };
            }
        }
        !c
    }
    fn chunk(tag: &[u8; 4], data: &[u8], out: &mut Vec<u8>) {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend_from_slice(tag);
        out.extend_from_slice(data);
        let mut for_crc = Vec::with_capacity(4 + data.len());
        for_crc.extend_from_slice(tag);
        for_crc.extend_from_slice(data);
        out.extend_from_slice(&crc32(&for_crc).to_be_bytes());
    }
    let mut raw = Vec::with_capacity(((width * 4 + 1) * height) as usize);
    for y in 0..height {
        raw.push(0);
        let start = (y * width * 4) as usize;
        let end = start + (width * 4) as usize;
        raw.extend_from_slice(&rgba[start..end]);
    }
    let compressed = deflate_zlib(&raw);
    let mut png = Vec::new();
    png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    chunk(b"IHDR", &ihdr, &mut png);
    chunk(b"IDAT", &compressed, &mut png);
    chunk(b"IEND", &[], &mut png);
    std::fs::write(path, png)
}

fn deflate_zlib(data: &[u8]) -> Vec<u8> {
    let mut out = vec![0x78, 0x01];
    let mut i = 0;
    while i < data.len() {
        let end = (i + 65535).min(data.len());
        let chunk = &data[i..end];
        let last = end == data.len();
        out.push(if last { 0x01 } else { 0x00 });
        let n = chunk.len() as u16;
        out.extend_from_slice(&n.to_le_bytes());
        out.extend_from_slice(&(!n).to_le_bytes());
        out.extend_from_slice(chunk);
        i = end;
    }
    out.extend_from_slice(&adler32(data).to_be_bytes());
    out
}

fn adler32(data: &[u8]) -> u32 {
    let mut a = 1u32;
    let mut b = 0u32;
    for &x in data {
        a = (a + x as u32) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}
