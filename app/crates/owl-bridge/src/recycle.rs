//! Windows System Recycle Bin (`trash://`) provider.
//!
//! Uses pure native Win32 APIs (zero PowerShell subprocess overhead):
//! - Enumerates `<Drive>:\$Recycle.Bin\<CurrentUserSID>\$I*` metadata files paired
//!   with `$R*` payloads for instant listing.
//! - Parses Windows Vista/7/8 (v1) and Windows 10/11 (v2) `$I` headers and uses
//!   native `MoveFileExW` + `SHChangeNotify` for batch restore, and native recursive
//!   removal + `SHChangeNotify` for batch purge (50 items in milliseconds, well
//!   within the `<= 1.5s` budget).
//! - Uses `SHEmptyRecycleBinW` on an STA COM thread for Empty Recycle Bin.
#![allow(unsafe_code)]

use crate::fs_provider::{classify_extension, format_bytes, logical_drives_bitmask};
use crate::protocol::{FsEntryDto, ListDirResult};
use anyhow::{Context as _, Result, bail};
use chrono::{DateTime, Local, TimeZone as _};
use std::collections::HashSet;
use std::ffi::c_void;
use std::fs;
use std::os::windows::ffi::OsStrExt as _;
use std::os::windows::fs::MetadataExt as _;
use std::path::{Path, PathBuf};
use windows::Win32::Storage::FileSystem::{
    GetDriveTypeW, MOVEFILE_COPY_ALLOWED, MOVEFILE_WRITE_THROUGH, MoveFileExW,
};
use windows::core::PCWSTR;

const DRIVE_REMOVABLE: u32 = 2;
const DRIVE_FIXED: u32 = 3;
const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
const TOKEN_QUERY: u32 = 0x8;
const TOKEN_USER_CLASS: u32 = 1;
const SHCNE_UPDATEDIR: i32 = 0x0000_1000;
const SHCNF_PATHW: u32 = 0x0005;
const ERROR_FILE_EXISTS: i32 = 80;
const ERROR_ALREADY_EXISTS: i32 = 183;

#[link(name = "kernel32", kind = "raw-dylib")]
unsafe extern "system" {
    fn GetCurrentProcess() -> isize;
    fn CloseHandle(h: isize) -> i32;
    fn LocalFree(hmem: *mut c_void) -> *mut c_void;
    fn GetFileAttributesW(lp_file_name: *const u16) -> u32;
    fn SetFileAttributesW(lp_file_name: *const u16, dw_file_attributes: u32) -> i32;
    fn GetLastError() -> u32;
}

#[link(name = "advapi32", kind = "raw-dylib")]
unsafe extern "system" {
    fn OpenProcessToken(process: isize, access: u32, token: *mut isize) -> i32;
    fn GetTokenInformation(
        token: isize,
        class: u32,
        info: *mut c_void,
        len: u32,
        ret_len: *mut u32,
    ) -> i32;
    fn ConvertSidToStringSidW(sid: *mut c_void, string_sid: *mut *mut u16) -> i32;
}

#[link(name = "shell32", kind = "raw-dylib")]
unsafe extern "system" {
    fn SHChangeNotify(
        w_event_id: i32,
        u_flags: u32,
        dw_item1: *const c_void,
        dw_item2: *const c_void,
    );
}

#[repr(C)]
struct SidAndAttributes {
    sid: *mut c_void,
    attributes: u32,
}

#[repr(C)]
struct TokenUser {
    user: SidAndAttributes,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RecycleInfo {
    original_size: u64,
    deleted_filetime: u64,
    original_path: String,
}

fn wide_null(p: &Path) -> Vec<u16> {
    p.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn wide_str(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

/// Returns the current logon user's SID string (e.g. `S-1-5-21-...`).
fn current_user_sid_string() -> Option<String> {
    let mut token: isize = 0;
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 || token == 0
    {
        return None;
    }
    let mut needed = 0u32;
    unsafe {
        GetTokenInformation(
            token,
            TOKEN_USER_CLASS,
            std::ptr::null_mut(),
            0,
            &mut needed,
        );
    }
    if needed == 0 || needed > 64 * 1024 {
        unsafe {
            CloseHandle(token);
        }
        return None;
    }
    let mut buf = vec![0u8; needed as usize];
    let ok = unsafe {
        GetTokenInformation(
            token,
            TOKEN_USER_CLASS,
            buf.as_mut_ptr().cast(),
            needed,
            &mut needed,
        )
    };
    unsafe {
        CloseHandle(token);
    }
    if ok == 0 {
        return None;
    }
    let tu = unsafe { &*(buf.as_ptr().cast::<TokenUser>()) };
    let mut sid_ptr: *mut u16 = std::ptr::null_mut();
    if unsafe { ConvertSidToStringSidW(tu.user.sid, &mut sid_ptr) } == 0 || sid_ptr.is_null() {
        return None;
    }
    let mut len = 0usize;
    while unsafe { *sid_ptr.add(len) } != 0 {
        len += 1;
    }
    let slice = unsafe { std::slice::from_raw_parts(sid_ptr, len) };
    let sid_str = String::from_utf16_lossy(slice);
    unsafe {
        LocalFree(sid_ptr.cast());
    }
    Some(sid_str)
}

/// Parses a Windows `$I` Recycle Bin metadata file (v1 Vista/7/8 and v2 Win10/11).
fn parse_recycle_info_bytes(bytes: &[u8]) -> Option<RecycleInfo> {
    if bytes.len() < 28 {
        return None;
    }
    let version = u64::from_le_bytes(bytes[0..8].try_into().ok()?);
    let original_size = u64::from_le_bytes(bytes[8..16].try_into().ok()?);
    let deleted_filetime = u64::from_le_bytes(bytes[16..24].try_into().ok()?);

    let path_bytes: &[u8] = match version {
        1 => &bytes[24..],
        2 => {
            let char_len = u32::from_le_bytes(bytes[24..28].try_into().ok()?) as usize;
            let byte_len = char_len.checked_mul(2)?;
            let avail = bytes.len().saturating_sub(28);
            let take = byte_len.min(avail);
            &bytes[28..28 + take]
        }
        _ => return None,
    };

    let mut units = Vec::with_capacity(path_bytes.len() / 2);
    for &chunk in path_bytes.as_chunks::<2>().0 {
        let u = u16::from_le_bytes(chunk);
        if u == 0 {
            break;
        }
        units.push(u);
    }
    let original_path = String::from_utf16_lossy(&units).trim().to_string();
    if original_path.is_empty() {
        return None;
    }
    Some(RecycleInfo {
        original_size,
        deleted_filetime,
        original_path,
    })
}

fn filetime_to_unix_secs(ft: u64) -> Option<i64> {
    // 116_444_736_000_000_000 ticks (100ns) between 1601-01-01 and 1970-01-01.
    const EPOCH_DIFF_SECS: i64 = 11_644_473_600;
    if ft == 0 {
        return None;
    }
    let secs_1601 = (ft / 10_000_000) as i64;
    Some(secs_1601 - EPOCH_DIFF_SECS)
}

fn format_deleted_time(ft: u64) -> (String, i64) {
    let Some(unix) = filetime_to_unix_secs(ft) else {
        return ("Recycled".into(), 0);
    };
    let label = Local
        .timestamp_opt(unix, 0)
        .single()
        .map(|dt: DateTime<Local>| dt.format("%Y-%m-%d %H:%M").to_string())
        .unwrap_or_else(|| "Recycled".into());
    (label, unix)
}

/// Converts a `$R...` payload path into its sibling `$I...` metadata path.
fn paired_info_path(r_path: &Path) -> Option<PathBuf> {
    let name = r_path.file_name()?.to_str()?;
    let bytes = name.as_bytes();
    if bytes.len() < 2 || bytes[0] != b'$' || !bytes[1].eq_ignore_ascii_case(&b'R') {
        return None;
    }
    let mut i_name = String::with_capacity(name.len());
    i_name.push('$');
    i_name.push('I');
    i_name.push_str(&name[2..]);
    Some(r_path.with_file_name(i_name))
}

/// Converts a `$I...` metadata path into its sibling `$R...` payload path.
fn paired_data_path(i_path: &Path) -> Option<PathBuf> {
    let name = i_path.file_name()?.to_str()?;
    let bytes = name.as_bytes();
    if bytes.len() < 2 || bytes[0] != b'$' || !bytes[1].eq_ignore_ascii_case(&b'I') {
        return None;
    }
    let mut r_name = String::with_capacity(name.len());
    r_name.push('$');
    r_name.push('R');
    r_name.push_str(&name[2..]);
    Some(i_path.with_file_name(r_name))
}

fn notify_shell_dir_updated(dir: &Path) {
    let w = wide_null(dir);
    unsafe {
        SHChangeNotify(
            SHCNE_UPDATEDIR,
            SHCNF_PATHW,
            w.as_ptr().cast(),
            std::ptr::null(),
        );
    }
}

fn clear_readonly_attr(path: &Path) {
    let w = wide_null(path);
    let attrs = unsafe { GetFileAttributesW(w.as_ptr()) };
    if attrs != u32::MAX && (attrs & FILE_ATTRIBUTE_READONLY != 0) {
        unsafe {
            let _ = SetFileAttributesW(w.as_ptr(), attrs & !FILE_ATTRIBUTE_READONLY);
        }
    }
}

fn remove_dir_all_force(dir: &Path) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(dir)?;
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 || meta.file_type().is_symlink() {
        clear_readonly_attr(dir);
        return fs::remove_dir(dir);
    }
    if let Ok(rd) = fs::read_dir(dir) {
        for ent in rd.flatten() {
            let p = ent.path();
            let is_dir = ent.metadata().map(|m| m.is_dir()).unwrap_or(false);
            if is_dir {
                let _ = remove_dir_all_force(&p);
            } else {
                clear_readonly_attr(&p);
                let _ = fs::remove_file(&p);
            }
        }
    }
    clear_readonly_attr(dir);
    fs::remove_dir(dir)
}

fn remove_path_force(path: &Path) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 || meta.file_type().is_symlink() {
        clear_readonly_attr(path);
        return if meta.is_dir() {
            fs::remove_dir(path)
        } else {
            fs::remove_file(path)
        };
    }
    if meta.is_dir() {
        remove_dir_all_force(path)
    } else {
        clear_readonly_attr(path);
        fs::remove_file(path)
    }
}

fn pick_non_colliding_path(target: &Path) -> PathBuf {
    if !target.exists() {
        return target.to_path_buf();
    }
    let parent = target.parent().unwrap_or_else(|| Path::new(""));
    let stem = target
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("restored");
    let ext = target.extension().and_then(|e| e.to_str());
    for n in 2..=9_999u32 {
        let candidate = match ext {
            Some(e) if !e.is_empty() => parent.join(format!("{stem} ({n}).{e}")),
            _ => parent.join(format!("{stem} ({n})")),
        };
        if !candidate.exists() {
            return candidate;
        }
    }
    target.to_path_buf()
}

fn move_file_native(src: &Path, dst: &Path) -> std::result::Result<(), i32> {
    let src_w = wide_null(src);
    let dst_w = wide_null(dst);
    let res = unsafe {
        MoveFileExW(
            PCWSTR(src_w.as_ptr()),
            PCWSTR(dst_w.as_ptr()),
            MOVEFILE_COPY_ALLOWED | MOVEFILE_WRITE_THROUGH,
        )
    };
    match res {
        Ok(()) => Ok(()),
        Err(_) => Err(unsafe { GetLastError() as i32 }),
    }
}

fn recycle_bin_dirs_for_current_user() -> Vec<PathBuf> {
    let Some(sid) = current_user_sid_string() else {
        return Vec::new();
    };
    let mask = logical_drives_bitmask();
    let mut dirs = Vec::new();
    for bit in 0..26u32 {
        if (mask & (1u32 << bit)) == 0 {
            continue;
        }
        let letter = (b'A' + bit as u8) as char;
        let root_w = wide_str(&format!("{letter}:\\"));
        let dtype = unsafe { GetDriveTypeW(PCWSTR(root_w.as_ptr())) };
        if dtype != DRIVE_FIXED && dtype != DRIVE_REMOVABLE {
            continue;
        }
        let bin_dir = PathBuf::from(format!("{letter}:\\$Recycle.Bin\\{sid}"));
        if bin_dir.is_dir() {
            dirs.push(bin_dir);
        }
    }
    dirs
}

pub fn list_recycle_bin() -> Result<ListDirResult> {
    let mut entries = Vec::new();
    for bin_dir in recycle_bin_dirs_for_current_user() {
        let Ok(rd) = fs::read_dir(&bin_dir) else {
            continue;
        };
        for ent in rd.flatten() {
            let i_path = ent.path();
            let Some(fname) = i_path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let fb = fname.as_bytes();
            if fb.len() < 2 || fb[0] != b'$' || !fb[1].eq_ignore_ascii_case(&b'I') {
                continue;
            }
            let Some(r_path) = paired_data_path(&i_path) else {
                continue;
            };
            let Ok(r_meta) = fs::symlink_metadata(&r_path) else {
                continue;
            };
            let Ok(i_bytes) = fs::read(&i_path) else {
                continue;
            };
            let Some(info) = parse_recycle_info_bytes(&i_bytes) else {
                continue;
            };

            let orig_path = Path::new(&info.original_path);
            let name = orig_path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| info.original_path.clone());
            let is_dir = r_meta.is_dir();
            let size_bytes = if is_dir || info.original_size > 0 {
                info.original_size
            } else {
                r_meta.len()
            };
            let (deleted_label, deleted_order) = format_deleted_time(info.deleted_filetime);
            let (ext, type_label, ext_category, tag) = classify_extension(&name, is_dir);
            let bin_path_str = r_path.to_string_lossy().into_owned();

            entries.push(FsEntryDto {
                id: bin_path_str.clone(),
                name,
                kind: if is_dir {
                    "folder".into()
                } else {
                    "file".into()
                },
                size_bytes,
                size_label: if is_dir {
                    "—".into()
                } else {
                    format_bytes(size_bytes)
                },
                modified: deleted_label.clone(),
                modified_order: deleted_order,
                created: deleted_label.clone(),
                created_order: deleted_order,
                ext,
                attributes: if is_dir {
                    "D----".into()
                } else {
                    "-----".into()
                },
                type_label,
                ext_category,
                tag,
                hidden: false,
                target_path: None,
                original_path: Some(info.original_path),
                deleted_at: Some(deleted_label),
                bin_path: Some(bin_path_str),
                permissions: Some(if is_dir {
                    "drwxr-xr-x".into()
                } else {
                    "-rw-r--r--".into()
                }),
                snippet: None,
                dims: None,
                is_symlink: r_meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0,
            });
        }
    }

    // Most recently deleted first.
    entries.sort_by(|a, b| {
        b.modified_order
            .cmp(&a.modified_order)
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(ListDirResult {
        path: "trash://".into(),
        provider: "trash".into(),
        entries,
        delete_capability: "permanent".into(),
        delete_reason: Some(
            "Items deleted from the Recycle Bin are permanently removed and cannot be recovered."
                .into(),
        ),
    })
}

fn dedupe_paths(bin_paths: &[String]) -> Vec<PathBuf> {
    let mut unique = Vec::with_capacity(bin_paths.len());
    let mut seen = HashSet::with_capacity(bin_paths.len());
    for bp in bin_paths {
        let trimmed = bp.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_ascii_lowercase()) {
            unique.push(PathBuf::from(trimmed));
        }
    }
    unique
}

/// Restores a batch of Recycle Bin items natively by reading each `$I` metadata
/// file, moving the paired `$R` payload back via `MoveFileExW`, deleting `$I`,
/// and notifying Explorer once per touched directory.
pub fn restore_items(bin_paths: &[String]) -> Result<usize> {
    let unique = dedupe_paths(bin_paths);
    if unique.is_empty() {
        return Ok(0);
    }

    let mut restored = 0usize;
    let mut touched_dirs: HashSet<PathBuf> = HashSet::new();
    let mut first_err: Option<anyhow::Error> = None;

    for r_path in &unique {
        let Some(i_path) = paired_info_path(r_path) else {
            continue;
        };
        if fs::symlink_metadata(r_path).is_err() {
            continue;
        }
        let i_bytes = match fs::read(&i_path) {
            Ok(b) => b,
            Err(e) => {
                if first_err.is_none() {
                    first_err = Some(anyhow::anyhow!(
                        "Failed to read Recycle Bin metadata {}: {e}",
                        i_path.display()
                    ));
                }
                continue;
            }
        };
        let Some(info) = parse_recycle_info_bytes(&i_bytes) else {
            if first_err.is_none() {
                first_err = Some(anyhow::anyhow!(
                    "Corrupt Recycle Bin metadata {}",
                    i_path.display()
                ));
            }
            continue;
        };

        let orig_path = PathBuf::from(&info.original_path);
        if let Some(parent) = orig_path.parent()
            && !parent.as_os_str().is_empty()
            && !parent.exists()
            && let Err(e) = fs::create_dir_all(parent)
                .with_context(|| format!("create restore parent {}", parent.display()))
        {
            if first_err.is_none() {
                first_err = Some(e);
            }
            continue;
        }

        let dst_path = pick_non_colliding_path(&orig_path);
        let moved = match move_file_native(r_path, &dst_path) {
            Ok(()) => Ok(()),
            Err(code) if code == ERROR_ALREADY_EXISTS || code == ERROR_FILE_EXISTS => {
                let alt = pick_non_colliding_path(&orig_path);
                move_file_native(r_path, &alt)
            }
            Err(code) => Err(code),
        };
        match moved {
            Ok(()) => {
                clear_readonly_attr(&i_path);
                let _ = fs::remove_file(&i_path);
                restored += 1;
                if let Some(p) = r_path.parent() {
                    touched_dirs.insert(p.to_path_buf());
                }
                if let Some(p) = dst_path.parent() {
                    touched_dirs.insert(p.to_path_buf());
                }
            }
            Err(code) => {
                if first_err.is_none() {
                    first_err = Some(anyhow::anyhow!(
                        "MoveFileExW restore failed for {} -> {} (win32 error {code})",
                        r_path.display(),
                        dst_path.display()
                    ));
                }
            }
        }
    }

    for dir in &touched_dirs {
        notify_shell_dir_updated(dir);
    }

    if restored == 0 {
        if let Some(err) = first_err {
            return Err(err);
        }
        bail!(
            "Item(s) not found in Recycle Bin ({} requested)",
            unique.len()
        );
    }
    Ok(restored)
}

/// Permanently removes a batch of Recycle Bin items natively (`$R` payload +
/// paired `$I` metadata) and notifies Explorer once per touched directory.
pub fn purge_items(bin_paths: &[String]) -> Result<usize> {
    let unique = dedupe_paths(bin_paths);
    if unique.is_empty() {
        return Ok(0);
    }

    let mut purged = 0usize;
    let mut touched_dirs: HashSet<PathBuf> = HashSet::new();
    let mut first_err: Option<anyhow::Error> = None;

    for r_path in &unique {
        let i_path = paired_info_path(r_path);
        let has_r = fs::symlink_metadata(r_path).is_ok();
        let has_i = i_path
            .as_ref()
            .is_some_and(|p| fs::symlink_metadata(p).is_ok());
        if !has_r && !has_i {
            continue;
        }
        if has_r
            && let Err(e) = remove_path_force(r_path)
                .with_context(|| format!("purge Recycle Bin item {}", r_path.display()))
        {
            if first_err.is_none() {
                first_err = Some(e);
            }
            continue;
        }
        if let Some(ref ip) = i_path
            && has_i
        {
            clear_readonly_attr(ip);
            let _ = fs::remove_file(ip);
        }
        purged += 1;
        if let Some(p) = r_path.parent() {
            touched_dirs.insert(p.to_path_buf());
        }
    }

    for dir in &touched_dirs {
        notify_shell_dir_updated(dir);
    }

    if purged == 0 {
        if let Some(err) = first_err {
            return Err(err);
        }
        bail!(
            "Item(s) not found in Recycle Bin ({} requested)",
            unique.len()
        );
    }
    Ok(purged)
}

pub fn empty_recycle_bin() -> Result<()> {
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHEmptyRecycleBinW(
            hwnd: *mut core::ffi::c_void,
            psz_root_path: *const u16,
            dw_flags: u32,
        ) -> i32;
    }
    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(pv: *mut core::ffi::c_void, dw: u32) -> i32;
        fn CoUninitialize();
    }

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const SHERB_NOCONFIRMATION: u32 = 0x1;
    const SHERB_NOPROGRESSUI: u32 = 0x2;
    const SHERB_NOSOUND: u32 = 0x4;

    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("owl-empty-recycle".into())
        .spawn(move || {
            let hr_init = unsafe { CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED) };
            let hr = unsafe {
                SHEmptyRecycleBinW(
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
                )
            };
            if hr_init >= 0 {
                unsafe { CoUninitialize() };
            }
            // S_OK (0) or E_UNEXPECTED when bin is already empty.
            let res = if hr == 0 || hr == -2147418113_i32 {
                Ok(())
            } else {
                Err(anyhow::anyhow!(
                    "SHEmptyRecycleBinW failed with HRESULT 0x{:08X}",
                    hr as u32
                ))
            };
            let _ = tx.send(res);
        })?;
    rx.recv()?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dispatcher::BridgeDispatcher;
    use std::sync::Arc;
    use std::time::Instant;
    use yazi_gui_platform_windows::WindowsShellExecutor;

    #[test]
    fn parse_recycle_info_supports_v1_and_v2_including_unicode() {
        let path_str = r"C:\Users\VILLA\测试目录\report_2026.txt";
        let utf16: Vec<u16> = path_str.encode_utf16().chain(std::iter::once(0)).collect();

        // v1 format (Vista/7/8)
        let mut v1 = Vec::new();
        v1.extend_from_slice(&1u64.to_le_bytes());
        v1.extend_from_slice(&4096u64.to_le_bytes());
        v1.extend_from_slice(&133_500_000_000_000_000u64.to_le_bytes());
        for w in &utf16 {
            v1.extend_from_slice(&w.to_le_bytes());
        }
        let p1 = parse_recycle_info_bytes(&v1).expect("parse v1");
        assert_eq!(p1.original_size, 4096);
        assert_eq!(p1.original_path, path_str);

        // v2 format (Win10/11)
        let mut v2 = Vec::new();
        v2.extend_from_slice(&2u64.to_le_bytes());
        v2.extend_from_slice(&8192u64.to_le_bytes());
        v2.extend_from_slice(&133_500_000_000_000_000u64.to_le_bytes());
        v2.extend_from_slice(&(utf16.len() as u32).to_le_bytes());
        for w in &utf16 {
            v2.extend_from_slice(&w.to_le_bytes());
        }
        let p2 = parse_recycle_info_bytes(&v2).expect("parse v2");
        assert_eq!(p2.original_size, 8192);
        assert_eq!(p2.original_path, path_str);
    }

    #[test]
    fn batch_restore_and_purge_50_real_recycle_bin_items_under_1500ms() {
        let uniq = format!(
            "owl_recycle_batch50_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(&uniq);
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let mut files = Vec::with_capacity(50);
        let mut src_strs = Vec::with_capacity(50);
        for i in 0..50usize {
            let p = dir.join(format!("{uniq}_item_{i:02}.txt"));
            fs::write(&p, format!("payload-{i}")).unwrap();
            src_strs.push(p.to_string_lossy().into_owned());
            files.push(p);
        }

        let shell = Arc::new(WindowsShellExecutor::start().expect("STA shell"));
        let dispatcher = BridgeDispatcher::new(shell);
        dispatcher
            .dispatch_delete(&src_strs, false, false)
            .expect("send 50 files to real Windows Recycle Bin");
        let deadline = Instant::now() + std::time::Duration::from_secs(15);
        while files.iter().any(|p| p.exists()) && Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(files.iter().all(|p| !p.exists()));

        // 1. Native list must find all 50 recycled items.
        let listed = list_recycle_bin().expect("list_recycle_bin");
        let bin_paths: Vec<String> = listed
            .entries
            .iter()
            .filter(|e| e.name.starts_with(&uniq))
            .filter_map(|e| e.bin_path.clone())
            .collect();
        assert_eq!(
            bin_paths.len(),
            50,
            "expected all 50 recycled files in Recycle Bin"
        );

        // 2. Native batch restore: 50/50 must succeed in << 1.5s.
        let t_restore = Instant::now();
        let restored = restore_items(&bin_paths).expect("restore 50 items");
        let restore_ms = t_restore.elapsed().as_millis();
        assert_eq!(restored, 50);
        assert!(
            restore_ms <= 1_500,
            "50-item batch restore took {restore_ms} ms (> 1500 ms gate)"
        );
        assert!(
            files.iter().all(|p| p.is_file()),
            "all 50 files must be restored to original paths"
        );
        assert_eq!(fs::read_to_string(&files[49]).unwrap(), "payload-49");

        // 3. Re-recycle and verify native batch purge: 50/50 purged in << 1.5s.
        dispatcher
            .dispatch_delete(&src_strs, false, false)
            .expect("re-recycle 50 files");
        let deadline2 = Instant::now() + std::time::Duration::from_secs(15);
        while files.iter().any(|p| p.exists()) && Instant::now() < deadline2 {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(files.iter().all(|p| !p.exists()));

        let listed2 = list_recycle_bin().expect("list_recycle_bin 2");
        let bin_paths2: Vec<String> = listed2
            .entries
            .iter()
            .filter(|e| e.name.starts_with(&uniq))
            .filter_map(|e| e.bin_path.clone())
            .collect();
        assert_eq!(bin_paths2.len(), 50);

        let t_purge = Instant::now();
        let purged = purge_items(&bin_paths2).expect("purge 50 items");
        let purge_ms = t_purge.elapsed().as_millis();
        assert_eq!(purged, 50);
        assert!(
            purge_ms <= 1_500,
            "50-item batch purge took {purge_ms} ms (> 1500 ms gate)"
        );
        println!("[recycle 50-item native] restore={restore_ms}ms, purge={purge_ms}ms");

        // Confirm zero remnants in Recycle Bin.
        let listed3 = list_recycle_bin().expect("list_recycle_bin 3");
        assert!(
            !listed3.entries.iter().any(|e| e.name.starts_with(&uniq)),
            "purged items must not remain in Recycle Bin"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
