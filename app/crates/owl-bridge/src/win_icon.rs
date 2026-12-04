//! Native HiDPI Windows Explorer shell icon extraction:
//! - Existing local paths: `SHCreateItemFromParsingName` ->
//!   `IShellItemImageFactory::GetImage` at `64x64` or `128x128`
//!   (`SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK`) with clean premultiplied-alpha
//!   un-premultiplication.
//! - Virtual / stock / extension-only paths: `SHGetFileInfoW(SHGFI_SYSICONINDEX)` /
//!   `SHGetStockIconInfo(SHGSI_SYSICONINDEX)` -> `SHGetImageList(SHIL_JUMBO |
//!   SHIL_EXTRALARGE)` -> `IImageList::GetIcon` -> `GetIconInfo` -> `GetDIBits`.
//! - Persistent PNG cache in `%LOCALAPPDATA%\OwlCommander\icon-cache-v2\`.
#![allow(unsafe_code, non_snake_case)]

use base64::Engine as _;
use crc32fast::Hasher as Crc32;
use flate2::{Compression, read::ZlibDecoder, write::ZlibEncoder};
use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::ffi::{OsStr, c_void};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{Read, Write};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::{Mutex, OnceLock};
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize};
use windows_core::GUID;

const SHGFI_ICON: u32 = 0x0000_0100;
const SHGFI_LARGEICON: u32 = 0x0000_0000;
const SHGFI_SMALLICON: u32 = 0x0000_0001;
const SHGFI_SYSICONINDEX: u32 = 0x0000_4000;
const SHGFI_USEFILEATTRIBUTES: u32 = 0x0000_0010;
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x0000_0010;
const FILE_ATTRIBUTE_NORMAL: u32 = 0x0000_0080;

const SHGSI_ICON: u32 = 0x0000_0100;
const SHGSI_SYSICONINDEX: u32 = 0x0000_4000;
const SIID_RECYCLER: u32 = 31;
const SIID_FOLDER: u32 = 3;
const SIID_DRIVEFIXED: u32 = 8;
const SIID_DRIVENET: u32 = 9;
const SIID_ZIPFILE: u32 = 105;

const SHIL_LARGE: i32 = 0; // 32x32
const SHIL_SMALL: i32 = 1; // 16x16
const SHIL_EXTRALARGE: i32 = 2; // 48x48
const SHIL_JUMBO: i32 = 4; // 256x256
const ILD_TRANSPARENT: u32 = 0x0000_0001;

const SIIGBF_BIGGERSIZEOK: i32 = 0x0000_0001;
const SIIGBF_ICONONLY: i32 = 0x0000_0004;

const BI_RGB: u32 = 0;
const DIB_RGB_COLORS: u32 = 0;
/// Byte budget for in-memory `data:` URI icons. Keys are mostly per-extension,
/// so a few hundred entries cover typical browsing; 128px PNGs reach ~80 KiB as
/// base64, so a count cap (the previous 4096 entries) could pin >100 MiB.
const MEM_CACHE_BUDGET_BYTES: usize = 12 * 1024 * 1024;

const IID_ISHELL_ITEM_IMAGE_FACTORY: GUID = GUID::from_u128(0xbcc18b79_ba16_442f_80c4_8a59c30c463b);
const IID_IIMAGE_LIST: GUID = GUID::from_u128(0x46eb5926_582e_4017_9fdf_e8998daa0950);

#[allow(clippy::upper_case_acronyms)]
#[repr(C)]
#[derive(Clone, Copy)]
struct SIZE {
    cx: i32,
    cy: i32,
}

#[repr(C)]
struct IUnknownVtbl {
    QueryInterface: unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32,
    AddRef: unsafe extern "system" fn(*mut c_void) -> u32,
    Release: unsafe extern "system" fn(*mut c_void) -> u32,
}

#[repr(C)]
struct IShellItemImageFactoryVtbl {
    base: IUnknownVtbl,
    GetImage: unsafe extern "system" fn(*mut c_void, SIZE, i32, *mut isize) -> i32,
}

#[repr(C)]
struct IImageListVtbl {
    base: IUnknownVtbl,
    _add: usize,
    _replace_icon: usize,
    _set_overlay_image: usize,
    _replace: usize,
    _add_masked: usize,
    _draw: usize,
    _remove: usize,
    GetIcon: unsafe extern "system" fn(*mut c_void, i32, u32, *mut isize) -> i32,
}

#[allow(clippy::upper_case_acronyms)]
#[repr(C)]
struct SHFILEINFOW {
    hIcon: isize,
    iIcon: i32,
    dwAttributes: u32,
    szDisplayName: [u16; 260],
    szTypeName: [u16; 80],
}

#[allow(clippy::upper_case_acronyms)]
#[repr(C)]
struct SHSTOCKICONINFO {
    cbSize: u32,
    hIcon: isize,
    iSysImageIndex: i32,
    iIcon: i32,
    szPath: [u16; 260],
}

#[allow(clippy::upper_case_acronyms)]
#[repr(C)]
struct ICONINFO {
    fIcon: i32,
    xHotspot: u32,
    yHotspot: u32,
    hbmMask: isize,
    hbmColor: isize,
}

#[allow(clippy::upper_case_acronyms)]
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

#[allow(clippy::upper_case_acronyms)]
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
    fn SHGetStockIconInfo(siid: u32, uFlags: u32, psii: *mut SHSTOCKICONINFO) -> i32;
    fn SHCreateItemFromParsingName(
        pszPath: *const u16,
        pbc: *mut c_void,
        riid: *const GUID,
        ppv: *mut *mut c_void,
    ) -> i32;
    fn SHGetImageList(iImageList: i32, riid: *const GUID, ppvObj: *mut *mut c_void) -> i32;
}

#[link(name = "user32")]
unsafe extern "system" {
    fn GetIconInfo(hIcon: isize, piconinfo: *mut ICONINFO) -> i32;
    fn DestroyIcon(hIcon: isize) -> i32;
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

/// RAII STA COM initializer kept strictly scoped to the calling thread.
struct ComApartmentGuard {
    should_uninit: bool,
}

impl ComApartmentGuard {
    fn enter() -> Self {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        // S_OK (0) and S_FALSE (1) both require a matching CoUninitialize().
        // RPC_E_CHANGED_MODE (0x80010106) means COM is already initialized on this thread.
        let should_uninit = hr.0 == 0 || hr.0 == 1;
        Self { should_uninit }
    }
}

impl Drop for ComApartmentGuard {
    fn drop(&mut self) {
        if self.should_uninit {
            unsafe { CoUninitialize() };
        }
    }
}

/// RAII release guard for a raw COM interface pointer kept on the originating thread.
struct ComPtrGuard {
    ptr: *mut c_void,
}

impl Drop for ComPtrGuard {
    fn drop(&mut self) {
        if !self.ptr.is_null() {
            unsafe {
                let vtbl = *(self.ptr as *const *const IUnknownVtbl);
                ((*vtbl).Release)(self.ptr);
            }
        }
    }
}

#[derive(Clone)]
struct CachedIcon {
    uri: String,
    accent: Option<String>,
}

/// Byte-bounded least-recently-used icon cache.
///
/// On overflow it evicts the oldest entries down to 3/4 of the budget, so the
/// O(n log n) eviction pass is amortised over many inserts and a full cache
/// never collapses into a miss storm (the old behaviour cleared everything).
struct IconLru {
    map: HashMap<String, (CachedIcon, u64)>,
    bytes: usize,
    tick: u64,
    budget: usize,
}

impl IconLru {
    fn new(budget: usize) -> Self {
        Self {
            map: HashMap::new(),
            bytes: 0,
            tick: 0,
            budget,
        }
    }

    fn cost(key: &str, item: &CachedIcon) -> usize {
        // Strings plus a rough per-entry HashMap/allocation overhead.
        key.len() + item.uri.len() + item.accent.as_ref().map_or(0, String::len) + 96
    }

    fn get(&mut self, key: &str) -> Option<CachedIcon> {
        self.tick += 1;
        let tick = self.tick;
        self.map.get_mut(key).map(|(item, stamp)| {
            *stamp = tick;
            item.clone()
        })
    }

    fn insert(&mut self, key: String, item: CachedIcon) {
        let cost = Self::cost(&key, &item);
        if cost > self.budget / 4 {
            return; // Never let one oversized icon flush the working set.
        }
        self.tick += 1;
        if let Some((old, _)) = self.map.insert(key.clone(), (item, self.tick)) {
            self.bytes -= Self::cost(&key, &old);
        }
        self.bytes += cost;
        if self.bytes > self.budget {
            self.evict_to(self.budget / 4 * 3);
        }
    }

    fn evict_to(&mut self, target: usize) {
        let mut by_age: Vec<(u64, String)> = self
            .map
            .iter()
            .map(|(k, (_, stamp))| (*stamp, k.clone()))
            .collect();
        by_age.sort_unstable_by_key(|(stamp, _)| *stamp);
        for (_, key) in by_age {
            if self.bytes <= target {
                break;
            }
            if let Some((item, _)) = self.map.remove(&key) {
                self.bytes -= Self::cost(&key, &item);
            }
        }
    }
}

static MEM_CACHE: OnceLock<Mutex<IconLru>> = OnceLock::new();

fn mem_cache() -> &'static Mutex<IconLru> {
    MEM_CACHE.get_or_init(|| Mutex::new(IconLru::new(MEM_CACHE_BUDGET_BYTES)))
}

fn icon_cache_dir() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("OwlCommander").join("icon-cache-v2");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn disk_cache_paths(key: &str) -> (PathBuf, PathBuf) {
    let mut h = DefaultHasher::new();
    key.hash(&mut h);
    let stem = format!("{:016x}", h.finish());
    let dir = icon_cache_dir();
    (
        dir.join(format!("{stem}.png")),
        dir.join(format!("{stem}.accent")),
    )
}

fn wide_null(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(std::iter::once(0)).collect()
}

/// DPI-matched Explorer icon extraction bucket: returns 16/20/24/32 for
/// 1:1 list & sidebar icons without blurry multi-x downscaling, 48/64 for medium
/// icons, and 128 for grid tiles & preview heroes.
pub fn icon_bucket(size: u32) -> u32 {
    if size == 0 {
        64
    } else if size <= 16 {
        16
    } else if size <= 20 {
        20
    } else if size <= 24 {
        24
    } else if size <= 32 {
        32
    } else if size <= 48 {
        48
    } else if size <= 64 {
        64
    } else {
        128
    }
}

/// Normalize cache key so common file extensions share cached icons while
/// executables, shortcuts, drives, and directories keep per-path shell icons.
pub fn icon_cache_key(path: &str, is_dir: bool, size: u32) -> String {
    let bucket = icon_bucket(size);
    let trimmed = path.trim();
    if trimmed.starts_with("trash://") {
        return format!("special:trash:{bucket}");
    }
    if crate::remote::is_remote_url(trimmed) {
        return if is_dir {
            format!("special:netdir:{bucket}")
        } else {
            let ext = Path::new(trimmed)
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            format!("ext:{ext}:{bucket}")
        };
    }
    if trimmed.starts_with("archive://") {
        return if is_dir {
            format!("special:zip:{bucket}")
        } else {
            let ext = Path::new(trimmed)
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            format!("ext:{ext}:{bucket}")
        };
    }
    let lower = trimmed.to_ascii_lowercase();
    if is_dir {
        return format!("dir:{bucket}:{lower}");
    }
    let ext = Path::new(&lower)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    // Executables, shortcuts, icons, and MSI installers carry unique embedded icons.
    if matches!(ext, "exe" | "lnk" | "ico" | "cur" | "url" | "msi" | "scr") {
        return format!("path:{bucket}:{lower}");
    }
    if ext.is_empty() {
        format!("ext:generic:{bucket}")
    } else {
        format!("ext:{ext}:{bucket}")
    }
}

/// Compute a weighted saturated dominant accent hex (`#rrggbb`) directly from
/// decoded RGBA icon pixels, ignoring transparent (`alpha < 96`) and neutral,
/// near-white, or near-black background pixels. Returns `None` for monochrome
/// gray or empty icons.
pub fn dominant_icon_hex(rgba: &[u8]) -> Option<String> {
    const BUCKETS: usize = 24;
    let mut w_sum = [0.0f64; BUCKETS];
    let mut r_sum = [0.0f64; BUCKETS];
    let mut g_sum = [0.0f64; BUCKETS];
    let mut b_sum = [0.0f64; BUCKETS];

    for px in rgba.as_chunks::<4>().0 {
        let a = px[3];
        if a < 96 {
            continue;
        }
        let r = f64::from(px[0]) / 255.0;
        let g = f64::from(px[1]) / 255.0;
        let b = f64::from(px[2]) / 255.0;
        let max_c = r.max(g).max(b);
        let min_c = r.min(g).min(b);
        let delta = max_c - min_c;
        let lum = (max_c + min_c) * 0.5;

        // Ignore near-white, near-black, and neutral gray pixels.
        if lum > 0.92 || lum < 0.08 || delta < 0.14 {
            continue;
        }
        let denom = (1.0 - (2.0 * lum - 1.0).abs()).max(1e-4);
        let sat = (delta / denom).clamp(0.0, 1.0);
        if sat < 0.22 {
            continue;
        }

        let mut hue = if (max_c - r).abs() < 1e-6 {
            ((g - b) / delta) % 6.0
        } else if (max_c - g).abs() < 1e-6 {
            (b - r) / delta + 2.0
        } else {
            (r - g) / delta + 4.0
        };
        if hue < 0.0 {
            hue += 6.0;
        }
        let bucket = ((hue / 6.0 * BUCKETS as f64).floor() as usize).min(BUCKETS - 1);
        let alpha_w = f64::from(a) / 255.0;
        let mid_lum_w = 1.0 - (lum - 0.5).abs() * 0.6;
        let weight = alpha_w * sat * sat * mid_lum_w;

        w_sum[bucket] += weight;
        r_sum[bucket] += f64::from(px[0]) * weight;
        g_sum[bucket] += f64::from(px[1]) * weight;
        b_sum[bucket] += f64::from(px[2]) * weight;
    }

    let mut best_idx = None;
    let mut best_w = 0.0f64;
    for (i, &w) in w_sum.iter().enumerate() {
        if w > best_w {
            best_w = w;
            best_idx = Some(i);
        }
    }

    // Require enough saturated chromatic coverage so 1px noise on monochrome icons stays neutral.
    let idx = best_idx?;
    if best_w < 1.25 {
        return None;
    }
    let r = (r_sum[idx] / best_w).round().clamp(0.0, 255.0) as u8;
    let g = (g_sum[idx] / best_w).round().clamp(0.0, 255.0) as u8;
    let b = (b_sum[idx] / best_w).round().clamp(0.0, 255.0) as u8;
    Some(format!("#{r:02x}{g:02x}{b:02x}"))
}

fn decode_stored_rgba_png(png: &[u8]) -> Option<Vec<u8>> {
    let (w, h) = png_dimensions(png)?;
    let mut pos = 8usize;
    let mut idat = Vec::new();
    while pos + 12 <= png.len() {
        let len = u32::from_be_bytes([png[pos], png[pos + 1], png[pos + 2], png[pos + 3]]) as usize;
        let kind = &png[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start.checked_add(len)?;
        if data_end + 4 > png.len() {
            return None;
        }
        if kind == b"IDAT" {
            idat.extend_from_slice(&png[data_start..data_end]);
        } else if kind == b"IEND" {
            break;
        }
        pos = data_end + 4;
    }
    if idat.is_empty() {
        return None;
    }
    let mut dec = ZlibDecoder::new(idat.as_slice());
    let mut raw = Vec::new();
    dec.read_to_end(&mut raw).ok()?;
    let stride = (w as usize).checked_mul(4)?;
    let row_bytes = stride + 1;
    if raw.len() != row_bytes.checked_mul(h as usize)? {
        return None;
    }
    let mut rgba = Vec::with_capacity(stride * h as usize);
    for row in 0..h as usize {
        let start = row * row_bytes;
        if raw[start] != 0 {
            return None;
        }
        rgba.extend_from_slice(&raw[start + 1..start + 1 + stride]);
    }
    Some(rgba)
}

fn read_accent_sidecar(path: &Path) -> Option<Option<String>> {
    let text = fs::read_to_string(path).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("none") {
        Some(None)
    } else if trimmed.len() == 7 && trimmed.starts_with('#') {
        Some(Some(trimmed.to_ascii_lowercase()))
    } else {
        None
    }
}

fn write_accent_sidecar(path: &Path, accent: Option<&str>) {
    let content = accent.unwrap_or("none");
    let _ = fs::write(path, content);
}

/// Extract a HiDPI shell icon and return `(data:image/png;base64,..., Option<#rrggbb>)`.
pub fn get_icon_with_accent(
    path: &str,
    is_dir: bool,
    size: u32,
) -> Option<(String, Option<String>)> {
    let key = icon_cache_key(path, is_dir, size);
    if let Ok(mut guard) = mem_cache().lock()
        && let Some(entry) = guard.get(&key)
    {
        return Some((entry.uri, entry.accent));
    }

    let target_px = icon_bucket(size);
    let min_dim = target_px.min(48);
    let (disk_png, disk_accent) = disk_cache_paths(&key);
    if let Ok(png_bytes) = fs::read(&disk_png)
        && png_bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        && png_dimensions(&png_bytes).is_some_and(|(w, h)| w >= min_dim && h >= min_dim)
    {
        let accent = match read_accent_sidecar(&disk_accent) {
            Some(cached_accent) => cached_accent,
            None => {
                let computed =
                    decode_stored_rgba_png(&png_bytes).and_then(|rgba| dominant_icon_hex(&rgba));
                write_accent_sidecar(&disk_accent, computed.as_deref());
                computed
            }
        };
        let uri = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&png_bytes)
        );
        insert_mem_cache(
            key,
            CachedIcon {
                uri: uri.clone(),
                accent: accent.clone(),
            },
        );
        return Some((uri, accent));
    }

    let (png_bytes, accent) = extract_icon_png_and_accent(path, is_dir, size)?;
    let _ = fs::write(&disk_png, &png_bytes);
    write_accent_sidecar(&disk_accent, accent.as_deref());
    let uri = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&png_bytes)
    );
    insert_mem_cache(
        key,
        CachedIcon {
            uri: uri.clone(),
            accent: accent.clone(),
        },
    );
    Some((uri, accent))
}

/// Extract a HiDPI shell icon and return a `data:image/png;base64,...` URI.
#[cfg(test)]
pub fn get_icon_data_uri(path: &str, is_dir: bool, size: u32) -> Option<String> {
    get_icon_with_accent(path, is_dir, size).map(|(uri, _)| uri)
}

fn png_dimensions(png: &[u8]) -> Option<(u32, u32)> {
    if png.len() < 24 || !png.starts_with(b"\x89PNG\r\n\x1a\n") {
        return None;
    }
    let w = u32::from_be_bytes([png[16], png[17], png[18], png[19]]);
    let h = u32::from_be_bytes([png[20], png[21], png[22], png[23]]);
    Some((w, h))
}

fn insert_mem_cache(key: String, item: CachedIcon) {
    if let Ok(mut guard) = mem_cache().lock() {
        guard.insert(key, item);
    }
}

/// Extract a HiDPI icon directly via `IShellItemImageFactory::GetImage` for an
/// existing local path (files, folders, drives, `.exe`, `.lnk`).
fn extract_via_image_factory(
    wide_path: &[u16],
    target_px: u32,
) -> Option<(Vec<u8>, Option<String>)> {
    let mut raw_factory: *mut c_void = ptr::null_mut();
    let hr = unsafe {
        SHCreateItemFromParsingName(
            wide_path.as_ptr(),
            ptr::null_mut(),
            &IID_ISHELL_ITEM_IMAGE_FACTORY,
            &mut raw_factory,
        )
    };
    if hr < 0 || raw_factory.is_null() {
        return None;
    }
    let _factory_guard = ComPtrGuard { ptr: raw_factory };

    let mut hbm: isize = 0;
    let sz = SIZE {
        cx: target_px as i32,
        cy: target_px as i32,
    };
    let flags = if target_px <= 32 {
        SIIGBF_ICONONLY
    } else {
        SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK
    };
    let hr_img = unsafe {
        let vtbl = *(raw_factory as *const *const IShellItemImageFactoryVtbl);
        ((*vtbl).GetImage)(raw_factory, sz, flags, &mut hbm)
    };
    if hr_img < 0 || hbm == 0 {
        return None;
    }

    let encoded = hbitmap_to_png_and_accent(hbm, true);
    unsafe { DeleteObject(hbm) };
    let min_dim = target_px.min(48);
    encoded.filter(|(bytes, _)| {
        png_dimensions(bytes).is_some_and(|(w, h)| w >= min_dim && h >= min_dim)
    })
}

/// Query a size-appropriate icon (`SHIL_SMALL` 16x16, `SHIL_LARGE` 32x32,
/// `SHIL_EXTRALARGE` 48x48, or `SHIL_JUMBO` 256x256) from the Windows system
/// image list by `sys_icon_index`.
fn extract_from_sys_image_list(
    sys_icon_index: i32,
    target_px: u32,
) -> Option<(Vec<u8>, Option<String>)> {
    if sys_icon_index < 0 {
        return None;
    }

    let try_list = |shil: i32, min_dim: u32| -> Option<(Vec<u8>, Option<String>)> {
        let (w, h, rgba) = get_image_list_rgba(shil, sys_icon_index)?;
        if w < min_dim || h < min_dim {
            return None;
        }
        if shil == SHIL_JUMBO && is_corner_anchored_jumbo(w, h, &rgba) {
            return None;
        }
        let png = encode_rgba_png(w, h, &rgba)?;
        Some((png, dominant_icon_hex(&rgba)))
    };

    if target_px <= 16 {
        return try_list(SHIL_SMALL, 16)
            .or_else(|| try_list(SHIL_LARGE, 32))
            .or_else(|| try_list(SHIL_EXTRALARGE, 48));
    }
    if target_px <= 32 {
        return try_list(SHIL_LARGE, 32)
            .or_else(|| try_list(SHIL_EXTRALARGE, 48))
            .or_else(|| try_list(SHIL_JUMBO, 48));
    }

    // Try SHIL_JUMBO (256x256) first; reject legacy corner-anchored 48px icons inside a 256px box.
    try_list(SHIL_JUMBO, 48).or_else(|| try_list(SHIL_EXTRALARGE, 48))
}

fn get_image_list_rgba(shil: i32, index: i32) -> Option<(u32, u32, Vec<u8>)> {
    let mut raw_list: *mut c_void = ptr::null_mut();
    let hr = unsafe { SHGetImageList(shil, &IID_IIMAGE_LIST, &mut raw_list) };
    if hr < 0 || raw_list.is_null() {
        return None;
    }
    let _list_guard = ComPtrGuard { ptr: raw_list };

    let mut hicon: isize = 0;
    let hr_icon = unsafe {
        let vtbl = *(raw_list as *const *const IImageListVtbl);
        ((*vtbl).GetIcon)(raw_list, index, ILD_TRANSPARENT, &mut hicon)
    };
    if hr_icon < 0 || hicon == 0 {
        return None;
    }

    let decoded = hicon_to_rgba(hicon);
    unsafe { DestroyIcon(hicon) };
    decoded
}

/// Detect legacy Windows Shell JUMBO icons where a 32x32 or 48x48 bitmap sits in
/// the top-left corner of an otherwise empty 256x256 canvas.
fn is_corner_anchored_jumbo(w: u32, h: u32, rgba: &[u8]) -> bool {
    if w < 128 || h < 128 {
        return false;
    }
    let threshold_x = (w / 3).max(64);
    let threshold_y = (h / 3).max(64);
    for y in 0..h {
        let row_offset = (y * w * 4) as usize;
        for x in 0..w {
            if x < threshold_x && y < threshold_y {
                continue;
            }
            if rgba[row_offset + (x * 4) as usize + 3] > 8 {
                return false;
            }
        }
    }
    true
}

fn extract_stock_icon_png(siid: u32, target_px: u32) -> Option<(Vec<u8>, Option<String>)> {
    let mut sii: SHSTOCKICONINFO = unsafe { std::mem::zeroed() };
    sii.cbSize = std::mem::size_of::<SHSTOCKICONINFO>() as u32;
    let hr = unsafe { SHGetStockIconInfo(siid, SHGSI_SYSICONINDEX, &mut sii) };
    if hr == 0
        && let Some(out) = extract_from_sys_image_list(sii.iSysImageIndex, target_px)
    {
        return Some(out);
    }

    // Fallback to SHGetStockIconInfo(SHGSI_ICON | ...) only if image list fails.
    sii = unsafe { std::mem::zeroed() };
    sii.cbSize = std::mem::size_of::<SHSTOCKICONINFO>() as u32;
    let sz_flag = if target_px <= 20 {
        SHGFI_SMALLICON
    } else {
        SHGFI_LARGEICON
    };
    let hr2 = unsafe { SHGetStockIconInfo(siid, SHGSI_ICON | sz_flag, &mut sii) };
    if hr2 == 0 && sii.hIcon != 0 {
        let out = hicon_to_png_and_accent(sii.hIcon);
        unsafe { DestroyIcon(sii.hIcon) };
        return out;
    }
    None
}

fn extract_icon_png_and_accent(
    raw_path: &str,
    is_dir: bool,
    size: u32,
) -> Option<(Vec<u8>, Option<String>)> {
    let _com = ComApartmentGuard::enter();
    let target_px = icon_bucket(size);
    let trimmed = raw_path.trim();

    // Virtual providers use genuine Windows Stock Shell icons matched to target_px.
    if trimmed.starts_with("trash://") {
        return extract_stock_icon_png(SIID_RECYCLER, target_px);
    }
    if crate::remote::is_remote_url(trimmed) && is_dir {
        return extract_stock_icon_png(SIID_DRIVENET, target_px)
            .or_else(|| extract_stock_icon_png(SIID_FOLDER, target_px));
    }
    if trimmed.starts_with("archive://") && is_dir {
        return extract_stock_icon_png(SIID_ZIPFILE, target_px)
            .or_else(|| extract_stock_icon_png(SIID_FOLDER, target_px));
    }

    // For virtual file paths (archive/sftp), query by filename with SHGFI_USEFILEATTRIBUTES.
    let is_virtual_file =
        trimmed.starts_with("archive://") || crate::remote::is_remote_url(trimmed);
    let query_path = if is_virtual_file {
        trimmed
            .rsplit(['/', '\\', '!'])
            .next()
            .unwrap_or("file.bin")
            .to_string()
    } else {
        trimmed.replace('/', "\\")
    };

    let wide = wide_null(&query_path);
    let exists_locally = !is_virtual_file && Path::new(&query_path).exists();

    // 1. Primary HiDPI path for real files, folders, drives, .exe, .lnk:
    //    IShellItemImageFactory::GetImage at 64x64 or 128x128.
    if exists_locally && let Some(out) = extract_via_image_factory(&wide, target_px) {
        return Some(out);
    }

    let attrs = if is_dir {
        FILE_ATTRIBUTE_DIRECTORY
    } else {
        FILE_ATTRIBUTE_NORMAL
    };

    // 2. System image list HiDPI path (SHIL_JUMBO 256x256 / SHIL_EXTRALARGE 48x48)
    //    for extensions, virtual files, or items where IShellItemImageFactory failed.
    let mut sfi: SHFILEINFOW = unsafe { std::mem::zeroed() };
    let mut ok = 0usize;
    if exists_locally {
        ok = unsafe {
            SHGetFileInfoW(
                wide.as_ptr(),
                0,
                &mut sfi,
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_SYSICONINDEX,
            )
        };
    }
    if ok == 0 {
        sfi = unsafe { std::mem::zeroed() };
        ok = unsafe {
            SHGetFileInfoW(
                wide.as_ptr(),
                attrs,
                &mut sfi,
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_SYSICONINDEX | SHGFI_USEFILEATTRIBUTES,
            )
        };
    }
    if ok != 0
        && let Some(out) = extract_from_sys_image_list(sfi.iIcon, target_px)
    {
        return Some(out);
    }

    if is_dir {
        let fallback_siid = if query_path.len() <= 3 && query_path.contains(':') {
            SIID_DRIVEFIXED
        } else {
            SIID_FOLDER
        };
        if let Some(out) = extract_stock_icon_png(fallback_siid, target_px) {
            return Some(out);
        }
    }

    // 3. Last-resort fallback via SHGetFileInfoW.
    sfi = unsafe { std::mem::zeroed() };
    let sz_flag = if target_px <= 20 {
        SHGFI_SMALLICON
    } else {
        SHGFI_LARGEICON
    };
    let ok_fallback = unsafe {
        SHGetFileInfoW(
            wide.as_ptr(),
            attrs,
            &mut sfi,
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | sz_flag | SHGFI_USEFILEATTRIBUTES,
        )
    };
    if ok_fallback == 0 || sfi.hIcon == 0 {
        return None;
    }
    let out = hicon_to_png_and_accent(sfi.hIcon);
    unsafe { DestroyIcon(sfi.hIcon) };
    out
}

fn hbitmap_to_png_and_accent(
    hbm: isize,
    unpremultiply_if_valid: bool,
) -> Option<(Vec<u8>, Option<String>)> {
    let mut bm: BITMAP = unsafe { std::mem::zeroed() };
    if unsafe {
        GetObjectW(
            hbm,
            std::mem::size_of::<BITMAP>() as i32,
            &mut bm as *mut _ as *mut u8,
        )
    } == 0
    {
        return None;
    }

    let w = bm.bmWidth.max(1) as u32;
    let h = bm.bmHeight.abs().max(1) as u32;
    let hdc = unsafe { CreateCompatibleDC(0) };
    if hdc == 0 {
        return None;
    }

    let mut bmi = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: w as i32,
        biHeight: -(h as i32), // top-down
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        biSizeImage: 0,
        biXPelsPerMeter: 0,
        biYPelsPerMeter: 0,
        biClrUsed: 0,
        biClrImportant: 0,
    };

    let mut bgra = vec![0u8; (w * h * 4) as usize];
    let got = unsafe {
        GetDIBits(
            hdc,
            hbm,
            0,
            h,
            bgra.as_mut_ptr(),
            &mut bmi as *mut _ as *mut u8,
            DIB_RGB_COLORS,
        )
    };
    unsafe { DeleteDC(hdc) };

    if got == 0 {
        return None;
    }

    // Legacy opaque bitmaps have all-zero alpha bytes; promote them to fully opaque.
    if bgra.as_chunks::<4>().0.iter().all(|px| px[3] == 0) {
        for px in bgra.as_chunks_mut::<4>().0 {
            px[3] = 255;
        }
    }

    let rgba = bgra_to_rgba(&bgra, unpremultiply_if_valid);
    let accent = dominant_icon_hex(&rgba);
    let png = encode_rgba_png(w, h, &rgba)?;
    Some((png, accent))
}

fn hicon_to_png_and_accent(hicon: isize) -> Option<(Vec<u8>, Option<String>)> {
    let (w, h, rgba) = hicon_to_rgba(hicon)?;
    let accent = dominant_icon_hex(&rgba);
    let png = encode_rgba_png(w, h, &rgba)?;
    Some((png, accent))
}

fn hicon_to_png(hicon: isize) -> Option<Vec<u8>> {
    let (w, h, rgba) = hicon_to_rgba(hicon)?;
    encode_rgba_png(w, h, &rgba)
}

/// Convert a raw Win32 `HICON` handle to a `data:image/png;base64,...` URI.
pub fn hicon_to_png_data_uri(hicon: isize) -> Option<String> {
    let png = hicon_to_png(hicon)?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&png)
    ))
}

fn hicon_to_rgba(hicon: isize) -> Option<(u32, u32, Vec<u8>)> {
    let mut ii: ICONINFO = unsafe { std::mem::zeroed() };
    if unsafe { GetIconInfo(hicon, &mut ii) } == 0 {
        return None;
    }
    let hbm = if ii.hbmColor != 0 {
        ii.hbmColor
    } else {
        ii.hbmMask
    };
    if hbm == 0 {
        cleanup_icon_bitmaps(&ii);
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
        cleanup_icon_bitmaps(&ii);
        return None;
    }

    let w = bm.bmWidth.max(1) as u32;
    let h = bm.bmHeight.abs().max(1) as u32;
    let hdc = unsafe { CreateCompatibleDC(0) };
    if hdc == 0 {
        cleanup_icon_bitmaps(&ii);
        return None;
    }

    let mut bmi = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: w as i32,
        biHeight: -(h as i32), // top-down
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        biSizeImage: 0,
        biXPelsPerMeter: 0,
        biYPelsPerMeter: 0,
        biClrUsed: 0,
        biClrImportant: 0,
    };

    let mut bgra = vec![0u8; (w * h * 4) as usize];
    let got = unsafe {
        GetDIBits(
            hdc,
            hbm,
            0,
            h,
            bgra.as_mut_ptr(),
            &mut bmi as *mut _ as *mut u8,
            DIB_RGB_COLORS,
        )
    };

    // If all alpha bytes are 0 (legacy icons), derive alpha from the AND mask bitmap.
    let all_zero_alpha = bgra.as_chunks::<4>().0.iter().all(|px| px[3] == 0);
    if got != 0 && all_zero_alpha && ii.hbmMask != 0 {
        let mut mask_bgra = vec![0u8; (w * h * 4) as usize];
        let mut mask_bmi = bmi;
        let got_mask = unsafe {
            GetDIBits(
                hdc,
                ii.hbmMask,
                0,
                h,
                mask_bgra.as_mut_ptr(),
                &mut mask_bmi as *mut _ as *mut u8,
                DIB_RGB_COLORS,
            )
        };
        if got_mask != 0 {
            for (px, mpx) in bgra
                .as_chunks_mut::<4>()
                .0
                .iter_mut()
                .zip(mask_bgra.as_chunks::<4>().0.iter())
            {
                px[3] = if mpx[0] == 0 { 255 } else { 0 };
            }
        } else {
            for px in bgra.as_chunks_mut::<4>().0 {
                px[3] = 255;
            }
        }
    }

    unsafe { DeleteDC(hdc) };
    cleanup_icon_bitmaps(&ii);

    if got == 0 {
        return None;
    }

    let rgba = bgra_to_rgba(&bgra, false);
    Some((w, h, rgba))
}

fn bgra_to_rgba(bgra: &[u8], unpremultiply_if_valid: bool) -> Vec<u8> {
    let chunks = bgra.as_chunks::<4>().0;
    let should_unpremultiply = unpremultiply_if_valid && {
        let mut has_partial_alpha = false;
        let mut all_within_alpha = true;
        for px in chunks {
            let a = px[3];
            if a < 255 {
                if a > 0 {
                    has_partial_alpha = true;
                }
                if px[0] > a || px[1] > a || px[2] > a {
                    all_within_alpha = false;
                    break;
                }
            }
        }
        has_partial_alpha && all_within_alpha
    };

    let mut rgba = Vec::with_capacity(bgra.len());
    if should_unpremultiply {
        for px in chunks {
            let a = px[3];
            if a == 0 {
                rgba.extend_from_slice(&[0, 0, 0, 0]);
            } else if a == 255 {
                rgba.extend_from_slice(&[px[2], px[1], px[0], 255]);
            } else {
                let a32 = u32::from(a);
                let half = a32 / 2;
                let r = ((u32::from(px[2]) * 255 + half) / a32).min(255) as u8;
                let g = ((u32::from(px[1]) * 255 + half) / a32).min(255) as u8;
                let b = ((u32::from(px[0]) * 255 + half) / a32).min(255) as u8;
                rgba.extend_from_slice(&[r, g, b, a]);
            }
        }
    } else {
        for px in chunks {
            rgba.extend_from_slice(&[px[2], px[1], px[0], px[3]]);
        }
    }
    rgba
}

fn cleanup_icon_bitmaps(ii: &ICONINFO) {
    if ii.hbmMask != 0 {
        unsafe { DeleteObject(ii.hbmMask) };
    }
    if ii.hbmColor != 0 {
        unsafe { DeleteObject(ii.hbmColor) };
    }
}

fn encode_rgba_png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let stride = (width as usize) * 4;
    if rgba.len() != stride * (height as usize) {
        return None;
    }
    let mut raw_scanlines = Vec::with_capacity((stride + 1) * (height as usize));
    for row in 0..height as usize {
        raw_scanlines.push(0u8); // filter type 0 (None)
        let start = row * stride;
        raw_scanlines.extend_from_slice(&rgba[start..start + stride]);
    }
    let mut enc = ZlibEncoder::new(Vec::new(), Compression::fast());
    enc.write_all(&raw_scanlines).ok()?;
    let compressed = enc.finish().ok()?;

    let mut out = Vec::with_capacity(64 + compressed.len());
    out.extend_from_slice(b"\x89PNG\r\n\x1a\n");

    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.push(8); // bit depth
    ihdr.push(6); // color type RGBA
    ihdr.push(0); // compression
    ihdr.push(0); // filter
    ihdr.push(0); // interlace
    write_png_chunk(&mut out, b"IHDR", &ihdr);
    write_png_chunk(&mut out, b"IDAT", &compressed);
    write_png_chunk(&mut out, b"IEND", &[]);
    Some(out)
}

fn write_png_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    let mut crc = Crc32::new();
    crc.update(chunk_type);
    crc.update(data);
    out.extend_from_slice(&crc.finalize().to_be_bytes());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn icon(len: usize) -> CachedIcon {
        CachedIcon {
            uri: "x".repeat(len),
            accent: None,
        }
    }

    #[test]
    fn native_exe_icons_extract_at_16px() {
        let windir = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        for exe in [
            "System32\\conhost.exe",
            "System32\\notepad.exe",
            "explorer.exe",
        ] {
            let path = format!("{windir}\\{exe}");
            if !Path::new(&path).is_file() {
                continue;
            }
            let (uri, _) = get_icon_with_accent(&path, false, 16)
                .unwrap_or_else(|| panic!("no native icon for {path}"));
            let b64 = uri
                .strip_prefix("data:image/png;base64,")
                .expect("PNG data URI");
            let png = base64::engine::general_purpose::STANDARD
                .decode(b64)
                .unwrap();
            let (w, h) = png_dimensions(&png).expect("PNG header");
            assert!(w >= 16 && h >= 16, "{path}: {w}x{h}");
        }
        // Concurrent extraction (the bridge's parallel `icon.batch`) works:
        // every thread enters its own STA apartment.
        let me = std::env::current_exe()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        std::thread::scope(|s| {
            for _ in 0..4 {
                s.spawn(|| assert!(get_icon_with_accent(&me, false, 16).is_some()));
            }
        });
    }

    #[test]
    fn icon_lru_stays_within_byte_budget_and_evicts_least_recently_used() {
        let mut lru = IconLru::new(10_000);
        for i in 0..8 {
            lru.insert(format!("k{i}"), icon(1_000));
        }
        assert!(lru.bytes <= 10_000);
        // Touch k0 so it is the most recently used entry.
        assert!(lru.get("k0").is_some());
        // Each entry costs 1_098 bytes: k8 fits (9 entries), k9 overflows and
        // evicts the least recently used entries down to 3/4 of the budget.
        for i in 8..10 {
            lru.insert(format!("k{i}"), icon(1_000));
            assert!(lru.bytes <= 10_000, "budget exceeded: {}", lru.bytes);
        }
        assert!(lru.bytes <= 7_500);
        assert!(lru.get("k0").is_some(), "recently used entry survives");
        assert!(lru.get("k1").is_none(), "oldest untouched entry is evicted");
        assert!(lru.get("k9").is_some(), "newest entry survives");
        for i in 10..200 {
            lru.insert(format!("k{i}"), icon(1_000));
            assert!(lru.bytes <= 10_000, "budget exceeded: {}", lru.bytes);
        }
        let recount: usize = lru.map.iter().map(|(k, (v, _))| IconLru::cost(k, v)).sum();
        assert_eq!(recount, lru.bytes, "byte accounting matches contents");
    }

    #[test]
    fn icon_lru_rejects_oversized_entries_and_replaces_existing_keys() {
        let mut lru = IconLru::new(4_000);
        lru.insert("big".into(), icon(2_000));
        assert!(lru.get("big").is_none(), "entry > budget/4 is not cached");
        lru.insert("a".into(), icon(100));
        lru.insert("a".into(), icon(300));
        assert_eq!(lru.map.len(), 1);
        assert_eq!(lru.get("a").unwrap().uri.len(), 300);
        assert_eq!(lru.bytes, IconLru::cost("a", &icon(300)));
    }
}
