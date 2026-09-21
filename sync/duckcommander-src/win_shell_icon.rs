//! Windows shell file icons → small PNG files for gpui `img()`.
#![allow(non_snake_case, dead_code)]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const ICON_PX: i32 = 16;

static CACHE: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, PathBuf>> {
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_key(path: &str, is_dir: bool) -> String {
    let p = Path::new(path);
    if is_dir {
        format!("dir:{}", path.to_ascii_lowercase())
    } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
        // Prefer extension cache for files (Explorer-like shared icons).
        format!("ext:{}", ext.to_ascii_lowercase())
    } else {
        format!("file:{}", path.to_ascii_lowercase())
    }
}

/// Returns a PNG path for the shell icon of `path`, or None on failure.
pub fn shell_icon_png(path: &str, is_dir: bool) -> Option<PathBuf> {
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
                if p.is_file() {
                    return Some(p.clone());
                }
            }
        }
        let png = extract_to_png(path, is_dir)?;
        if let Ok(mut guard) = cache().lock() {
            guard.insert(key, png.clone());
        }
        Some(png)
    }
}

#[cfg(windows)]
fn extract_to_png(path: &str, is_dir: bool) -> Option<PathBuf> {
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
    let flags = SHGFI_ICON | SHGFI_SMALLICON | SHGFI_USEFILEATTRIBUTES;
    let ok = unsafe {
        SHGetFileInfoW(
            wide.as_ptr(),
            attrs,
            &mut sfi,
            std::mem::size_of::<SHFILEINFOW>() as u32,
            flags,
        )
    };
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

        // BGRA → RGBA
        for px in pixels.chunks_exact_mut(4) {
            px.swap(0, 2);
        }

        let dir = std::env::temp_dir().join("yazigpui-shell-icons");
        let _ = std::fs::create_dir_all(&dir);
        let name = format!("{:x}.png", {
            use std::collections::hash_map::DefaultHasher;
            use std::hash::{Hash, Hasher};
            let mut hasher = DefaultHasher::new();
            cache_key(path, is_dir).hash(&mut hasher);
            hasher.finish()
        });
        let out = dir.join(name);
        write_rgba_png(&out, w as u32, h as u32, &pixels).ok()?;
        Some(out)
    })();

    unsafe { DestroyIcon(sfi.hIcon) };
    let _ = ICON_PX;
    result
}

/// Minimal PNG writer (RGBA8, no filter fancy).
fn write_rgba_png(path: &Path, width: u32, height: u32, rgba: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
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
        raw.push(0); // filter None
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
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]); // 8-bit RGBA
    chunk(b"IHDR", &ihdr, &mut png);
    chunk(b"IDAT", &compressed, &mut png);
    chunk(b"IEND", &[], &mut png);
    std::fs::write(path, png)
}

/// Tiny stored-block zlib (no real deflate) — valid and simple.
fn deflate_zlib(data: &[u8]) -> Vec<u8> {
    // zlib header + stored blocks + adler32
    let mut out = vec![0x78, 0x01]; // no compression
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
