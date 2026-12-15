//! OLE interop for drag-out and clipboard parity (ADR 0076).
//!
//! * One documented OLE STA broker thread, `owl-ole-sta`, started lazily and
//!   `OleInitialize`d. Every OLE call (`DoDragDrop`, `OleGetClipboard` and the
//!   data-object reads behind virtual files) runs there through
//!   [`run_on_ole_sta`]. Jobs carry and return only paths, strings and
//!   numbers; no COM interface pointer leaves that thread.
//! * [`drag_out`]: outbound drag of local files. The data object comes from
//!   the Shell (`SHCreateDataObject` over the items' PIDLs). The drop source
//!   is ours and reads the *physical* button state, because the press
//!   happened in the NSH window, which is another process. Allowed effects
//!   are `COPY | LINK` only, so a target can never move our source away
//!   behind the write dispatcher.
//! * Clipboard: `CF_HDROP` plus `Preferred DropEffect` written in a single
//!   clipboard session, a read-only [`clipboard_info`] (sequence number,
//!   effect, virtual file names), and [`materialize_virtual`], which stages
//!   `FileGroupDescriptorW` / `FileContents` virtual files into a
//!   bridge-private temp directory. The frontend then copies the staged files
//!   into the user's target **through the dispatcher**, like any paste.

#![allow(unsafe_code)]

use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, anyhow, bail};
use serde::Serialize;
use windows::Win32::Foundation::{
    DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, GlobalFree, HANDLE, HGLOBAL,
    POINT, S_OK,
};
use windows::Win32::System::Com::{FORMATETC, IDataObject, STGMEDIUM};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
    IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock,
};
use windows::Win32::System::Ole::{
    CF_HDROP, CF_UNICODETEXT, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_MOVE,
    DoDragDrop, IDropSource, IDropSource_Impl, OleGetClipboard, OleInitialize, OleUninitialize,
    ReleaseStgMedium,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    DROPFILES, DragQueryFileW, HDROP, ILClone, ILFindLastID, ILFree, ILRemoveLastID,
};
use windows::Win32::UI::Shell::{SHCreateDataObject, SHParseDisplayName};
use windows::core::{BOOL, HRESULT, PCWSTR};
use windows_core::implement;

use crate::fs_provider::{local_path_string, normalize_local_path};

// ---------------------------------------------------------------------------
// The OLE STA broker thread
// ---------------------------------------------------------------------------

type Job = Box<dyn FnOnce() + Send + 'static>;

static OLE_STA: OnceLock<Option<Mutex<mpsc::Sender<Job>>>> = OnceLock::new();

/// How long a non-modal OLE job (virtual-file staging) may
/// take before the caller gets an error. A drag has no timeout.
pub const OLE_JOB_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Timeout for fast Win32 clipboard operations serialized on `owl-ole-sta`.
pub const CLIPBOARD_JOB_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_HGLOBAL_BYTES: usize = 64 * 1024 * 1024;
const MAX_CLIPBOARD_FILES: u32 = 65_536;
const MAX_CLIPBOARD_PATH_CHARS: usize = 32_768;

fn ole_sender() -> Result<mpsc::Sender<Job>> {
    let slot = OLE_STA.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<Job>();
        std::thread::Builder::new()
            .name("owl-ole-sta".into())
            .spawn(move || {
                // S_FALSE (already initialized) is fine too.
                let inited = unsafe { OleInitialize(None) }.is_ok();
                for job in rx {
                    // A panicking job must not take the broker down with it.
                    if let Err(payload) =
                        std::panic::catch_unwind(std::panic::AssertUnwindSafe(job))
                    {
                        let msg = crate::server::panic_message(payload.as_ref());
                        log::error!("owl-ole-sta: job panicked: {msg}");
                        crate::crash_log::record_caught_panic("owl-ole-sta", &msg);
                    }
                }
                if inited {
                    unsafe { OleUninitialize() };
                }
            })
            .ok()
            .map(|_| Mutex::new(tx))
    });
    let Some(lock) = slot else {
        bail!("OLE STA broker thread could not be started");
    };
    Ok(lock
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone())
}

/// Run `f` on the OLE STA broker thread and wait for its result
/// (`timeout: None` waits for as long as it takes, which is what a modal drag needs).
pub fn run_on_ole_sta<T, F>(timeout: Option<Duration>, f: F) -> Result<T>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    let (rtx, rrx) = mpsc::channel::<T>();
    ole_sender()?
        .send(Box::new(move || {
            let _ = rtx.send(f());
        }))
        .map_err(|_| anyhow!("OLE STA broker thread is gone"))?;
    match timeout {
        Some(t) => rrx
            .recv_timeout(t)
            .map_err(|e| anyhow!("OLE STA job did not finish: {e}")),
        None => rrx
            .recv()
            .map_err(|_| anyhow!("OLE STA job ended without a result")),
    }
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

/// `"copy"` → `DROPEFFECT_COPY`, `"move"` → `DROPEFFECT_MOVE` (the clipboard's `Preferred DropEffect`).
pub fn parse_drop_effect(raw: &str) -> Result<u32> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "" | "copy" => Ok(DROPEFFECT_COPY.0),
        "move" | "cut" => Ok(DROPEFFECT_MOVE.0),
        other => bail!("Unknown clipboard effect: {other} (expected copy or move)"),
    }
}

/// `Preferred DropEffect` → `"move"` only when it asks for a move and not a copy (Explorer's Cut writes 2).
pub fn drop_effect_name(value: u32) -> &'static str {
    if value & DROPEFFECT_MOVE.0 != 0 && value & DROPEFFECT_COPY.0 == 0 {
        "move"
    } else {
        "copy"
    }
}

/// Result effect of `DoDragDrop`, as the frontend reports it.
pub fn drag_result_name(effect: u32) -> &'static str {
    if effect & DROPEFFECT_MOVE.0 != 0 {
        "move"
    } else if effect & DROPEFFECT_COPY.0 != 0 {
        "copy"
    } else if effect & DROPEFFECT_LINK.0 != 0 {
        "link"
    } else {
        "none"
    }
}

/// A drag-out source must be an absolute local path (`C:\…` or UNC), never a
/// provider URL (`archive://`, `trash://`, `search://`, `sftp://`, …).
pub fn check_local_drag_path(raw: &str) -> Result<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        bail!("Empty path cannot be dragged");
    }
    if trimmed.contains("://") && !trimmed.to_ascii_lowercase().starts_with("file://") {
        bail!("Only local files can be dragged to other apps: {trimmed}");
    }
    // `file:///C:/x` → `C:/x` (a drive URL has an extra slash before the letter).
    let unprefixed = match trimmed.get(..8) {
        Some(head) if head.eq_ignore_ascii_case("file:///") => &trimmed[8..],
        _ => trimmed,
    };
    let path = normalize_local_path(unprefixed);
    let s = local_path_string(&path);
    let b = s.as_bytes();
    let drive_abs = b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\';
    let unc = s.starts_with("\\\\") && !s.starts_with("\\\\?\\") && !s.starts_with("\\\\.\\");
    if !drive_abs && !unc {
        bail!("Only absolute local paths can be dragged: {trimmed}");
    }
    Ok(path)
}

/// One `FILEDESCRIPTORW` of a `FileGroupDescriptorW`, reduced to what we use.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VirtualEntry {
    pub name: String,
    pub is_dir: bool,
    pub size: Option<u64>,
}

const FD_ATTRIBUTES: u32 = 0x0000_0004;
const FD_FILESIZE: u32 = 0x0000_0040;
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
/// `sizeof(FILEDESCRIPTORW)`: flags, clsid, sizel, pointl, attributes, 3 × FILETIME, size hi/lo, name[260].
pub const FILEDESCRIPTORW_SIZE: usize = 592;
const FD_ATTR_OFFSET: usize = 36;
const FD_SIZE_HIGH_OFFSET: usize = 64;
const FD_SIZE_LOW_OFFSET: usize = 68;
const FD_NAME_OFFSET: usize = 72;
const FD_NAME_CHARS: usize = 260;

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    bytes
        .get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

/// Parse a `FILEGROUPDESCRIPTORW` buffer (`cItems` then `cItems` descriptors).
/// Truncated buffers yield only the complete descriptors.
pub fn parse_file_group_descriptor(bytes: &[u8]) -> Vec<VirtualEntry> {
    let Some(count) = u32_at(bytes, 0) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for i in 0..count as usize {
        let base = 4 + i * FILEDESCRIPTORW_SIZE;
        let Some(fd) = bytes.get(base..base + FILEDESCRIPTORW_SIZE) else {
            break;
        };
        let flags = u32_at(fd, 0).unwrap_or(0);
        let attrs = u32_at(fd, FD_ATTR_OFFSET).unwrap_or(0);
        let name_units: Vec<u16> = (0..FD_NAME_CHARS)
            .map(|k| {
                let at = FD_NAME_OFFSET + k * 2;
                u16::from_le_bytes([fd[at], fd[at + 1]])
            })
            .take_while(|&u| u != 0)
            .collect();
        let size = (flags & FD_FILESIZE != 0).then(|| {
            let hi = u64::from(u32_at(fd, FD_SIZE_HIGH_OFFSET).unwrap_or(0));
            let lo = u64::from(u32_at(fd, FD_SIZE_LOW_OFFSET).unwrap_or(0));
            (hi << 32) | lo
        });
        out.push(VirtualEntry {
            name: String::from_utf16_lossy(&name_units),
            is_dir: flags & FD_ATTRIBUTES != 0 && attrs & FILE_ATTRIBUTE_DIRECTORY != 0,
            size,
        });
    }
    out
}

const RESERVED_DEVICE_NAMES: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// A virtual file's relative name, made safe to create under the staging
/// root: `\`-separated, no absolute/UNC/drive prefix, no `.`/`..`, no reserved
/// characters or device names, no trailing dot/space. `None` means skip it.
pub fn sanitize_relative_name(raw: &str) -> Option<String> {
    let unified = raw.replace('/', "\\");
    if unified.is_empty() || unified.starts_with('\\') || unified.contains(':') {
        return None;
    }
    let trimmed = unified.trim_end_matches('\\');
    let mut parts = Vec::new();
    for comp in trimmed.split('\\') {
        if comp.is_empty() || comp == "." || comp == ".." {
            return None;
        }
        if comp
            .chars()
            .any(|c| (c as u32) < 0x20 || matches!(c, '<' | '>' | '"' | '|' | '?' | '*'))
        {
            return None;
        }
        if comp.ends_with('.') || comp.ends_with(' ') {
            return None;
        }
        let stem = comp.split('.').next().unwrap_or("").trim_end();
        if RESERVED_DEVICE_NAMES
            .iter()
            .any(|r| r.eq_ignore_ascii_case(stem))
        {
            return None;
        }
        parts.push(comp);
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("\\"))
    }
}

/// The distinct first components of the entries, in order (what a paste shows as top-level items).
pub fn top_level_names(entries: &[VirtualEntry]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for e in entries {
        let unified = e.name.replace('/', "\\");
        let first = unified.split('\\').find(|s| !s.is_empty());
        if let Some(first) = first
            && !out.iter().any(|x| x.eq_ignore_ascii_case(first))
        {
            out.push(first.to_string());
        }
    }
    out
}

/// Staging dirs are named `<sequence>-<unix millis>`; stale past `max_age`. Foreign names are left alone.
pub fn staging_dir_is_stale(name: &str, now_millis: u128, max_age: Duration) -> bool {
    let Some((seq, millis)) = name.split_once('-') else {
        return false;
    };
    if seq.is_empty() || !seq.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let Ok(created) = millis.parse::<u128>() else {
        return false;
    };
    now_millis.saturating_sub(created) > max_age.as_millis()
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// `%TEMP%\OwlCommander\clip-staging` (bridge-private; never a user location).
pub fn staging_base() -> PathBuf {
    std::env::temp_dir()
        .join("OwlCommander")
        .join("clip-staging")
}

/// Remove stale staging dirs under `base`; returns how many were removed.
pub fn prune_staging(base: &Path, max_age: Duration) -> usize {
    let Ok(rd) = std::fs::read_dir(base) else {
        return 0;
    };
    let now = now_millis();
    let mut removed = 0;
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if entry.path().is_dir()
            && staging_dir_is_stale(&name, now, max_age)
            && std::fs::remove_dir_all(entry.path()).is_ok()
        {
            removed += 1;
        }
    }
    removed
}

// ---------------------------------------------------------------------------
// Clipboard (Win32 clipboard API; HGLOBAL formats only, no COM)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardInfo {
    pub sequence: u32,
    pub paths: Vec<String>,
    pub effect: &'static str,
    pub has_virtual: bool,
    pub virtual_names: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterializeReport {
    pub staging_dir: String,
    pub paths: Vec<String>,
    pub skipped: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DragOutOutcome {
    pub effect: &'static str,
    pub started: bool,
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn register_format(name: &str) -> u32 {
    let w = wide(name);
    unsafe { RegisterClipboardFormatW(PCWSTR(w.as_ptr())) }
}

struct ClipboardGuard;

impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

fn open_clipboard_retry() -> Result<ClipboardGuard> {
    for _ in 0..50 {
        if unsafe { OpenClipboard(None) }.is_ok() {
            return Ok(ClipboardGuard);
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    bail!("clipboard busy")
}

unsafe fn hglobal_bytes(h: HGLOBAL, limit: Option<usize>) -> Vec<u8> {
    if h.0.is_null() {
        return Vec::new();
    }
    unsafe {
        let total = GlobalSize(h);
        if total == 0 {
            return Vec::new();
        }
        let cap = limit.map_or(MAX_HGLOBAL_BYTES, |l| l.min(MAX_HGLOBAL_BYTES));
        let len = total.min(cap);
        if len == 0 {
            return Vec::new();
        }
        let ptr = GlobalLock(h) as *const u8;
        if ptr.is_null() {
            return Vec::new();
        }
        let out = std::slice::from_raw_parts(ptr, len).to_vec();
        let _ = GlobalUnlock(h);
        out
    }
}

/// Read `CF_HDROP` paths from an already-open clipboard session with strict bounds checks.
unsafe fn read_hdrop_from_open_clipboard() -> Vec<String> {
    unsafe {
        if IsClipboardFormatAvailable(u32::from(CF_HDROP.0)).is_err() {
            return Vec::new();
        }
        let Ok(handle) = GetClipboardData(u32::from(CF_HDROP.0)) else {
            return Vec::new();
        };
        if handle.is_invalid() || handle.0.is_null() {
            return Vec::new();
        }
        let hglobal = HGLOBAL(handle.0);
        if GlobalSize(hglobal) < std::mem::size_of::<DROPFILES>() {
            return Vec::new();
        }
        let hdrop = HDROP(handle.0);
        let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, None);
        if count == 0 || count == u32::MAX {
            return Vec::new();
        }
        let bounded = count.min(MAX_CLIPBOARD_FILES);
        let mut out = Vec::with_capacity((bounded as usize).min(256));
        for i in 0..bounded {
            let len = DragQueryFileW(hdrop, i, None) as usize;
            if len == 0 || len > MAX_CLIPBOARD_PATH_CHARS {
                continue;
            }
            let mut buf = vec![0u16; len + 1];
            let written = DragQueryFileW(hdrop, i, Some(&mut buf));
            if written == 0 || (written as usize) > len {
                continue;
            }
            buf.truncate(written as usize);
            let os = <std::ffi::OsString as std::os::windows::ffi::OsStringExt>::from_wide(&buf);
            out.push(local_path_string(&PathBuf::from(os)));
        }
        out
    }
}

fn alloc_hglobal(bytes: &[u8]) -> Result<HGLOBAL> {
    unsafe {
        let h = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1)).context("GlobalAlloc")?;
        let ptr = GlobalLock(h) as *mut u8;
        if ptr.is_null() {
            let _ = GlobalFree(Some(h));
            bail!("GlobalLock failed");
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
        let _ = GlobalUnlock(h);
        Ok(h)
    }
}

fn hdrop_bytes(paths: &[PathBuf]) -> Vec<u8> {
    let header = std::mem::size_of::<DROPFILES>();
    let mut list: Vec<u16> = Vec::new();
    for p in paths {
        list.extend(local_path_string(p).encode_utf16());
        list.push(0);
    }
    list.push(0);
    let dropfiles = DROPFILES {
        pFiles: header as u32,
        pt: POINT { x: 0, y: 0 },
        fNC: false.into(),
        fWide: true.into(),
    };
    let mut out = vec![0u8; header];
    unsafe {
        std::ptr::write_unaligned(out.as_mut_ptr() as *mut DROPFILES, dropfiles);
    }
    for u in list {
        out.extend_from_slice(&u.to_le_bytes());
    }
    out
}

/// Put files on the clipboard as `CF_HDROP` + `Preferred DropEffect`
/// (`"copy"` or `"move"`) in one clipboard session on `owl-ole-sta`.
/// Returns the clipboard sequence number after the write, which the frontend uses for ownership.
pub fn set_clipboard_files_with_effect(paths: &[String], effect: &str) -> Result<u32> {
    let effect_value = parse_drop_effect(effect)?;
    let bufs: Vec<PathBuf> = paths
        .iter()
        .filter(|p| !p.trim().is_empty())
        .map(|p| normalize_local_path(p))
        .collect();
    if bufs.is_empty() {
        bail!("No files to put on the clipboard");
    }
    run_on_ole_sta(Some(CLIPBOARD_JOB_TIMEOUT), move || {
        set_clipboard_files_with_effect_sta(&bufs, effect_value)
    })?
}

fn set_clipboard_files_with_effect_sta(bufs: &[PathBuf], effect_value: u32) -> Result<u32> {
    let drop_fmt = register_format("Preferred DropEffect");
    let hdrop = alloc_hglobal(&hdrop_bytes(bufs))?;
    let heffect = match alloc_hglobal(&effect_value.to_le_bytes()) {
        Ok(h) => h,
        Err(e) => {
            unsafe {
                let _ = GlobalFree(Some(hdrop));
            }
            return Err(e);
        }
    };
    let _guard = match open_clipboard_retry() {
        Ok(g) => g,
        Err(e) => {
            unsafe {
                let _ = GlobalFree(Some(hdrop));
                let _ = GlobalFree(Some(heffect));
            }
            return Err(e);
        }
    };
    unsafe {
        if let Err(e) = EmptyClipboard().context("EmptyClipboard") {
            let _ = GlobalFree(Some(hdrop));
            let _ = GlobalFree(Some(heffect));
            return Err(e);
        }
        // On success the clipboard owns the memory.
        if SetClipboardData(u32::from(CF_HDROP.0), Some(HANDLE(hdrop.0))).is_err() {
            let _ = GlobalFree(Some(hdrop));
            let _ = GlobalFree(Some(heffect));
            bail!("SetClipboardData CF_HDROP failed");
        }
        if SetClipboardData(drop_fmt, Some(HANDLE(heffect.0))).is_err() {
            let _ = GlobalFree(Some(heffect));
            bail!("SetClipboardData Preferred DropEffect failed");
        }
    }
    drop(_guard);
    Ok(unsafe { GetClipboardSequenceNumber() })
}

/// Put Unicode text on the system clipboard, serialized on `owl-ole-sta`.
pub fn set_clipboard_text(text: &str) -> Result<()> {
    let owned = text.to_string();
    run_on_ole_sta(Some(CLIPBOARD_JOB_TIMEOUT), move || {
        set_clipboard_text_sta(&owned)
    })?
}

fn set_clipboard_text_sta(text: &str) -> Result<()> {
    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let mut bytes = Vec::with_capacity(wide.len() * 2);
    for u in wide {
        bytes.extend_from_slice(&u.to_le_bytes());
    }
    let hmem = alloc_hglobal(&bytes)?;
    let _guard = match open_clipboard_retry() {
        Ok(g) => g,
        Err(e) => {
            unsafe {
                let _ = GlobalFree(Some(hmem));
            }
            return Err(e);
        }
    };
    unsafe {
        if let Err(e) = EmptyClipboard().context("EmptyClipboard") {
            let _ = GlobalFree(Some(hmem));
            return Err(e);
        }
        if SetClipboardData(u32::from(CF_UNICODETEXT.0), Some(HANDLE(hmem.0))).is_err() {
            let _ = GlobalFree(Some(hmem));
            bail!("SetClipboardData CF_UNICODETEXT failed");
        }
    }
    Ok(())
}

/// Read `CF_HDROP` file paths from the clipboard, serialized on `owl-ole-sta`.
pub fn get_clipboard_files() -> Vec<String> {
    run_on_ole_sta(Some(CLIPBOARD_JOB_TIMEOUT), || {
        if let Ok(_guard) = open_clipboard_retry() {
            unsafe { read_hdrop_from_open_clipboard() }
        } else {
            Vec::new()
        }
    })
    .unwrap_or_default()
}

/// Read-only snapshot of the system clipboard's file content, serialized on
/// `owl-ole-sta` in a single `OpenClipboard` session.
pub fn clipboard_info() -> ClipboardInfo {
    run_on_ole_sta(Some(CLIPBOARD_JOB_TIMEOUT), clipboard_info_sta).unwrap_or_else(|_| {
        ClipboardInfo {
            sequence: unsafe { GetClipboardSequenceNumber() },
            paths: Vec::new(),
            effect: "copy",
            has_virtual: false,
            virtual_names: Vec::new(),
        }
    })
}

fn clipboard_info_sta() -> ClipboardInfo {
    let sequence = unsafe { GetClipboardSequenceNumber() };
    let drop_fmt = register_format("Preferred DropEffect");
    let fgd_fmt = register_format("FileGroupDescriptorW");
    let mut paths = Vec::new();
    let mut effect = "copy";
    let mut has_virtual = false;
    let mut virtual_names = Vec::new();
    if let Ok(_guard) = open_clipboard_retry() {
        unsafe {
            paths = read_hdrop_from_open_clipboard();
            if IsClipboardFormatAvailable(drop_fmt).is_ok()
                && let Ok(h) = GetClipboardData(drop_fmt)
                && !h.is_invalid()
                && !h.0.is_null()
            {
                let bytes = hglobal_bytes(HGLOBAL(h.0), Some(4));
                if let Some(v) = u32_at(&bytes, 0) {
                    effect = drop_effect_name(v);
                }
            }
            if IsClipboardFormatAvailable(fgd_fmt).is_ok() {
                has_virtual = true;
                if let Ok(h) = GetClipboardData(fgd_fmt)
                    && !h.is_invalid()
                    && !h.0.is_null()
                {
                    let bytes = hglobal_bytes(HGLOBAL(h.0), None);
                    virtual_names = top_level_names(&parse_file_group_descriptor(&bytes));
                }
            }
        }
    }
    ClipboardInfo {
        sequence,
        paths,
        effect,
        has_virtual,
        virtual_names,
    }
}

const DVASPECT_CONTENT: u32 = 1;
const TYMED_HGLOBAL: u32 = 1;
const TYMED_ISTREAM: u32 = 4;

/// Stage the clipboard's virtual files (`FileGroupDescriptorW` +
/// `FileContents`) into a fresh bridge-private directory. Runs on the OLE STA
/// broker thread. The caller copies the staged top-level paths into the user's
/// target through the dispatcher.
pub fn materialize_virtual() -> Result<MaterializeReport> {
    let base = staging_base();
    let _ = prune_staging(&base, Duration::from_secs(24 * 60 * 60));
    let sequence = unsafe { GetClipboardSequenceNumber() };
    let root = base.join(format!("{sequence}-{}", now_millis()));
    run_on_ole_sta(Some(OLE_JOB_TIMEOUT), move || {
        materialize_virtual_sta(&root)
    })?
}

fn materialize_virtual_sta(root: &Path) -> Result<MaterializeReport> {
    let fgd_fmt = register_format("FileGroupDescriptorW");
    let contents_fmt = register_format("FileContents");
    let data: IDataObject = unsafe { OleGetClipboard() }.context("OleGetClipboard")?;
    let fgd = FORMATETC {
        cfFormat: fgd_fmt as u16,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT,
        lindex: -1,
        tymed: TYMED_HGLOBAL,
    };
    let entries = unsafe {
        let mut medium = data
            .GetData(&fgd)
            .context("The clipboard holds no virtual files")?;
        let bytes = if medium.tymed == TYMED_HGLOBAL {
            hglobal_bytes(medium.u.hGlobal, None)
        } else {
            Vec::new()
        };
        ReleaseStgMedium(&mut medium);
        parse_file_group_descriptor(&bytes)
    };
    if entries.is_empty() {
        bail!("The clipboard holds no virtual files");
    }
    std::fs::create_dir_all(root)
        .with_context(|| format!("Cannot create staging dir {}", root.display()))?;

    let mut skipped = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        let Some(rel) = sanitize_relative_name(&entry.name) else {
            skipped.push(entry.name.clone());
            continue;
        };
        let target = root.join(&rel);
        if entry.is_dir {
            if std::fs::create_dir_all(&target).is_err() {
                skipped.push(entry.name.clone());
            }
            continue;
        }
        if let Some(parent) = target.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let fmt = FORMATETC {
            cfFormat: contents_fmt as u16,
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT,
            lindex: index as i32,
            tymed: TYMED_ISTREAM | TYMED_HGLOBAL,
        };
        let written = unsafe {
            match data.GetData(&fmt) {
                Ok(mut medium) => {
                    let res = write_medium(&medium, entry.size, &target);
                    ReleaseStgMedium(&mut medium);
                    res
                }
                Err(e) => Err(anyhow!("FileContents unavailable: {e}")),
            }
        };
        if written.is_err() {
            let _ = std::fs::remove_file(&target);
            skipped.push(entry.name.clone());
        }
    }

    let paths = top_level_names(&entries)
        .into_iter()
        .map(|name| root.join(name))
        .filter(|p| p.exists())
        .map(|p| local_path_string(&p))
        .collect();
    Ok(MaterializeReport {
        staging_dir: local_path_string(root),
        paths,
        skipped,
    })
}

unsafe fn write_medium(medium: &STGMEDIUM, size: Option<u64>, target: &Path) -> Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create(target)
        .with_context(|| format!("Cannot create {}", target.display()))?;
    unsafe {
        if medium.tymed == TYMED_HGLOBAL {
            let limit = size.and_then(|s| usize::try_from(s).ok());
            file.write_all(&hglobal_bytes(medium.u.hGlobal, limit))?;
            return Ok(());
        }
        if medium.tymed == TYMED_ISTREAM {
            let Some(stream) = (*medium.u.pstm).as_ref() else {
                bail!("empty stream");
            };
            let mut buf = vec![0u8; 256 * 1024];
            loop {
                let mut read = 0u32;
                let hr = stream.Read(
                    buf.as_mut_ptr() as *mut c_void,
                    buf.len() as u32,
                    Some(&mut read),
                );
                if hr.is_err() {
                    bail!("stream read failed: {hr:?}");
                }
                if read == 0 {
                    break;
                }
                file.write_all(&buf[..read as usize])?;
            }
            return Ok(());
        }
    }
    bail!("unsupported storage medium {}", medium.tymed)
}

// ---------------------------------------------------------------------------
// Outbound drag
// ---------------------------------------------------------------------------

#[link(name = "user32", kind = "raw-dylib")]
unsafe extern "system" {
    fn GetAsyncKeyState(vkey: i32) -> i16;
    fn GetSystemMetrics(index: i32) -> i32;
}

const VK_LBUTTON: i32 = 0x01;
const VK_RBUTTON: i32 = 0x02;
const SM_SWAPBUTTON: i32 = 23;

fn left_button_down() -> bool {
    let primary_vk = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 {
        VK_RBUTTON
    } else {
        VK_LBUTTON
    };
    (unsafe { GetAsyncKeyState(primary_vk) } as u16) & 0x8000 != 0
}

struct OleInitGuard(bool);

impl OleInitGuard {
    fn enter() -> Self {
        Self(unsafe { OleInitialize(None) }.is_ok())
    }
}

impl Drop for OleInitGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe { OleUninitialize() };
        }
    }
}

/// Drop source driven by the physical button: the press belongs to another
/// process (the NSH window), so the key state OLE passes in is not reliable.
#[implement(IDropSource)]
struct OwlDropSource;

impl IDropSource_Impl for OwlDropSource_Impl {
    fn QueryContinueDrag(&self, fescapepressed: BOOL, _keys: MODIFIERKEYS_FLAGS) -> HRESULT {
        if fescapepressed.as_bool() {
            DRAGDROP_S_CANCEL
        } else if !left_button_down() {
            DRAGDROP_S_DROP
        } else {
            S_OK
        }
    }

    fn GiveFeedback(&self, _effect: DROPEFFECT) -> HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

/// Validate drag-out sources: local, absolute and existing.
pub fn validate_drag_paths(paths: &[String]) -> Result<Vec<PathBuf>> {
    if paths.is_empty() {
        bail!("Nothing to drag");
    }
    let mut out = Vec::with_capacity(paths.len());
    for raw in paths {
        let p = check_local_drag_path(raw)?;
        if !p.exists() {
            bail!("Path does not exist: {}", p.display());
        }
        out.push(p);
    }
    Ok(out)
}

/// Start an outbound OLE drag of local files (`COPY | LINK` only) on NSH's UI
/// thread when in-process (or the OLE STA broker thread in sidecar mode).
pub fn drag_out(paths: &[String]) -> Result<DragOutOutcome> {
    crate::startup_window::cancel_pending_mouse_activate();
    let items: Vec<String> = validate_drag_paths(paths)?
        .iter()
        .map(|p| local_path_string(p))
        .collect();
    let ui_items = items.clone();
    let res = match crate::startup_window::run_on_ui_thread_for_drag(move || {
        let _ole = OleInitGuard::enter();
        drag_out_sta(&ui_items)
    })? {
        Some(outcome) => outcome,
        None => run_on_ole_sta(None, move || drag_out_sta(&items))?,
    };
    crate::startup_window::cancel_pending_mouse_activate();
    res
}

struct Pidls(Vec<*mut ITEMIDLIST>);

impl Drop for Pidls {
    fn drop(&mut self) {
        for p in self.0.drain(..) {
            unsafe { ILFree(Some(p)) };
        }
    }
}

fn same_parent(items: &[String]) -> bool {
    let parent = |s: &String| {
        Path::new(s)
            .parent()
            .map(|p| local_path_string(p).to_ascii_lowercase())
    };
    let first = items.first().and_then(parent);
    first.is_some() && items.iter().all(|s| parent(s) == first)
}

fn drag_out_sta(items: &[String]) -> Result<DragOutOutcome> {
    if !left_button_down() {
        // The button was released before the job started: nothing to drag.
        return Ok(DragOutOutcome {
            effect: "none",
            started: false,
        });
    }
    let mut absolute = Pidls(Vec::with_capacity(items.len()));
    for item in items {
        let w = wide(item);
        let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
        unsafe { SHParseDisplayName(PCWSTR(w.as_ptr()), None, &mut pidl, 0, None) }
            .with_context(|| format!("Shell cannot resolve {item}"))?;
        absolute.0.push(pidl);
    }

    let data: IDataObject = unsafe {
        if same_parent(items) {
            // Folder + child IDs: the shape Explorer itself produces.
            let folder = Pidls(vec![ILClone(absolute.0[0])]);
            let _ = ILRemoveLastID(Some(folder.0[0]));
            let children: Vec<*const ITEMIDLIST> = absolute
                .0
                .iter()
                .map(|&p| ILFindLastID(p) as *const ITEMIDLIST)
                .collect();
            SHCreateDataObject(Some(folder.0[0]), Some(&children), None::<&IDataObject>)
                .context("SHCreateDataObject")?
        } else {
            // Mixed parents: absolute IDs relative to the desktop.
            let abs: Vec<*const ITEMIDLIST> =
                absolute.0.iter().map(|&p| p as *const ITEMIDLIST).collect();
            SHCreateDataObject(None, Some(&abs), None::<&IDataObject>)
                .context("SHCreateDataObject")?
        }
    };

    let source: IDropSource = OwlDropSource.into();
    let mut effect = DROPEFFECT(0);
    let hr = unsafe {
        DoDragDrop(
            &data,
            &source,
            DROPEFFECT_COPY | DROPEFFECT_LINK,
            &mut effect,
        )
    };
    if hr == DRAGDROP_S_DROP {
        Ok(DragOutOutcome {
            effect: drag_result_name(effect.0),
            started: true,
        })
    } else if hr == DRAGDROP_S_CANCEL {
        Ok(DragOutOutcome {
            effect: "none",
            started: true,
        })
    } else {
        bail!("DoDragDrop failed: {hr:?}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn descriptor(name: &str, flags: u32, attrs: u32, size: u64) -> Vec<u8> {
        let mut fd = vec![0u8; FILEDESCRIPTORW_SIZE];
        fd[0..4].copy_from_slice(&flags.to_le_bytes());
        fd[FD_ATTR_OFFSET..FD_ATTR_OFFSET + 4].copy_from_slice(&attrs.to_le_bytes());
        fd[FD_SIZE_HIGH_OFFSET..FD_SIZE_HIGH_OFFSET + 4]
            .copy_from_slice(&((size >> 32) as u32).to_le_bytes());
        fd[FD_SIZE_LOW_OFFSET..FD_SIZE_LOW_OFFSET + 4]
            .copy_from_slice(&(size as u32).to_le_bytes());
        for (k, u) in name.encode_utf16().enumerate() {
            let at = FD_NAME_OFFSET + k * 2;
            fd[at..at + 2].copy_from_slice(&u.to_le_bytes());
        }
        fd
    }

    #[test]
    fn descriptor_size_matches_the_windows_struct() {
        assert_eq!(
            std::mem::size_of::<windows::Win32::UI::Shell::FILEDESCRIPTORW>(),
            FILEDESCRIPTORW_SIZE
        );
    }

    #[test]
    fn parses_a_file_group_descriptor() {
        let mut buf = 3u32.to_le_bytes().to_vec();
        buf.extend(descriptor(
            "docs",
            FD_ATTRIBUTES,
            FILE_ATTRIBUTE_DIRECTORY,
            0,
        ));
        buf.extend(descriptor(
            "docs\\readme.md",
            FD_ATTRIBUTES | FD_FILESIZE,
            0x20,
            (5u64 << 32) + 7,
        ));
        buf.extend(descriptor("photo.jpg", 0, 0, 99));
        let entries = parse_file_group_descriptor(&buf);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].name, "docs");
        assert!(entries[0].is_dir);
        assert_eq!(entries[1].name, "docs\\readme.md");
        assert!(!entries[1].is_dir);
        assert_eq!(entries[1].size, Some((5u64 << 32) + 7));
        assert_eq!(entries[2].size, None, "no FD_FILESIZE flag");
        assert_eq!(top_level_names(&entries), vec!["docs", "photo.jpg"]);

        // Truncated buffers keep only complete descriptors; garbage yields nothing.
        assert_eq!(parse_file_group_descriptor(&buf[..buf.len() - 10]).len(), 2);
        assert!(parse_file_group_descriptor(&[1, 0]).is_empty());
    }

    #[test]
    fn sanitizes_virtual_names() {
        assert_eq!(sanitize_relative_name("a.txt").as_deref(), Some("a.txt"));
        assert_eq!(
            sanitize_relative_name("dir/sub/a.txt").as_deref(),
            Some("dir\\sub\\a.txt")
        );
        assert_eq!(sanitize_relative_name("dir\\").as_deref(), Some("dir"));
        for bad in [
            "",
            "\\abs.txt",
            "\\\\server\\share\\x",
            "C:\\x.txt",
            "x:y",
            "..\\evil.txt",
            "a\\..\\b",
            "a\\.\\b",
            "a\\\\b",
            "what?.txt",
            "pipe|name",
            "CON",
            "nul.txt",
            "com1.log",
            "trailing.",
            "trailing ",
            "tab\tname",
        ] {
            assert_eq!(sanitize_relative_name(bad), None, "{bad:?} must be refused");
        }
        assert_eq!(
            sanitize_relative_name("console.txt").as_deref(),
            Some("console.txt")
        );
    }

    #[test]
    fn staging_dirs_expire_by_their_name() {
        let day = Duration::from_secs(24 * 60 * 60);
        let now = 10 * day.as_millis();
        assert!(staging_dir_is_stale(
            &format!("42-{}", now - 2 * day.as_millis()),
            now,
            day
        ));
        assert!(!staging_dir_is_stale(
            &format!("42-{}", now - 1000),
            now,
            day
        ));
        assert!(!staging_dir_is_stale("notes", now, day));
        assert!(!staging_dir_is_stale("abc-123", now, day));
        assert!(!staging_dir_is_stale("42-xyz", now, day));
    }

    #[test]
    fn prune_removes_only_stale_staging_dirs() {
        let base = std::env::temp_dir().join(format!("owl-ole-prune-{}", now_millis()));
        let old = base.join("1-1000");
        let fresh = base.join(format!("2-{}", now_millis()));
        let foreign = base.join("keep-me");
        for d in [&old, &fresh, &foreign] {
            std::fs::create_dir_all(d).unwrap();
        }
        assert_eq!(prune_staging(&base, Duration::from_secs(3600)), 1);
        assert!(!old.exists());
        assert!(fresh.exists());
        assert!(foreign.exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn effects_parse_and_name() {
        assert_eq!(parse_drop_effect("copy").unwrap(), 1);
        assert_eq!(parse_drop_effect("").unwrap(), 1);
        assert_eq!(parse_drop_effect("Move").unwrap(), 2);
        assert!(parse_drop_effect("delete").is_err());
        assert_eq!(drop_effect_name(2), "move");
        assert_eq!(
            drop_effect_name(5),
            "copy",
            "Explorer's Copy writes COPY|LINK"
        );
        assert_eq!(drop_effect_name(3), "copy");
        assert_eq!(drop_effect_name(0), "copy");
        assert_eq!(drag_result_name(0), "none");
        assert_eq!(drag_result_name(1), "copy");
        assert_eq!(drag_result_name(4), "link");
        assert_eq!(drag_result_name(2), "move");
    }

    #[test]
    fn drag_out_accepts_only_existing_local_paths() {
        for bad in [
            "archive://D:/x.zip/a.txt",
            "trash://",
            "search://foo",
            "sftp://u@h/x",
            "relative\\path.txt",
            "",
        ] {
            assert!(
                check_local_drag_path(bad).is_err(),
                "{bad:?} must be refused"
            );
            assert!(drag_out(&[bad.to_string()]).is_err());
        }
        assert!(check_local_drag_path("C:\\Windows").is_ok());
        assert!(check_local_drag_path("\\\\server\\share\\a").is_ok());
        assert!(check_local_drag_path("file:///C:/Windows").is_ok());
        assert!(drag_out(&[]).is_err());
        assert!(validate_drag_paths(&["C:\\definitely-missing-owl-file.txt".into()]).is_err());
        assert!(same_parent(&["C:\\a\\x".into(), "c:\\A\\y".into()]));
        assert!(!same_parent(&["C:\\a\\x".into(), "C:\\b\\y".into()]));
    }

    #[test]
    fn ole_sta_broker_runs_jobs_on_one_named_thread() {
        let first = run_on_ole_sta(Some(Duration::from_secs(10)), || {
            std::thread::current().name().map(str::to_string)
        })
        .unwrap();
        assert_eq!(first.as_deref(), Some("owl-ole-sta"));
        let id1 = run_on_ole_sta(Some(Duration::from_secs(10)), || {
            std::thread::current().id()
        })
        .unwrap();
        let id2 = run_on_ole_sta(Some(Duration::from_secs(10)), || {
            std::thread::current().id()
        })
        .unwrap();
        assert_eq!(id1, id2);
        // A panicking job errors for its caller and leaves the broker alive.
        assert!(
            run_on_ole_sta(Some(Duration::from_secs(10)), || -> u8 { panic!("boom") }).is_err()
        );
        assert_eq!(
            run_on_ole_sta(Some(Duration::from_secs(10)), || 7).unwrap(),
            7
        );
    }

    #[test]
    fn hdrop_buffer_lists_paths_double_nul_terminated() {
        let bytes = hdrop_bytes(&[PathBuf::from("C:\\a.txt"), PathBuf::from("D:\\b")]);
        let header = std::mem::size_of::<DROPFILES>();
        let units: Vec<u16> = bytes[header..]
            .chunks(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        let text = String::from_utf16_lossy(&units);
        assert_eq!(text, "C:\\a.txt\0D:\\b\0\0");
    }

    #[test]
    #[ignore = "uses the shared desktop clipboard; run manually with --ignored"]
    fn clipboard_round_trips_cut_effect_and_sequence() {
        let dir = std::env::temp_dir().join(format!("owl-ole-clip-{}", now_millis()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("cut-me.txt");
        std::fs::write(&file, b"x").unwrap();
        let path = local_path_string(&file);
        let seq = set_clipboard_files_with_effect(std::slice::from_ref(&path), "move").unwrap();
        let info = clipboard_info();
        assert_eq!(info.sequence, seq);
        assert_eq!(info.effect, "move");
        assert_eq!(info.paths, vec![path.clone()]);
        assert!(!info.has_virtual);
        let seq2 = set_clipboard_files_with_effect(&[path], "copy").unwrap();
        assert_ne!(seq2, seq);
        assert_eq!(clipboard_info().effect, "copy");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
