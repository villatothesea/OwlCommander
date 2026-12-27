//! Real local filesystem provider, Windows drive enumeration, known folders,
//! metadata formatting, and `WindowsDirectoryWatcher` coordination.
#![allow(unsafe_code)]

use crate::protocol::{DriveDto, FsEntryDto, ListDirResult, PlaceDto};
use anyhow::{Context as _, Result};
use chrono::{DateTime, Local};
use std::collections::HashMap;
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use windows::Win32::Storage::FileSystem::{
    GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW, GetLogicalDrives,
    GetVolumeInformationW,
};
use windows::core::PCWSTR;
use yazi_gui_engine::Location;
use yazi_gui_platform::{
    DeleteCapability, DirectoryWatchFactory, DirectoryWatcher, LocationCapabilities,
    PlatformWatchEvent,
};
use yazi_gui_platform_windows::{WindowsDirectoryWatchFactory, WindowsShellExecutor};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DirSizeOutcome {
    pub bytes: u64,
    pub files: u64,
    pub truncated: bool,
    pub cancelled: bool,
}

/// Bounded, cooperatively cancellable recursive size calculation matching
/// original OwlCommander `dir_size_recursive`. Skips symlinks and Windows
/// reparse points / junctions to prevent cycles.
pub fn compute_paths_size(
    paths: &[PathBuf],
    cancel: &AtomicBool,
    max_entries: u64,
) -> DirSizeOutcome {
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    let mut total_bytes = 0u64;
    let mut total_files = 0u64;
    let mut scanned = 0u64;
    let mut stack: Vec<PathBuf> = Vec::with_capacity(paths.len());

    for raw in paths {
        if cancel.load(Ordering::Relaxed) {
            return DirSizeOutcome {
                bytes: total_bytes,
                files: total_files,
                truncated: false,
                cancelled: true,
            };
        }
        let Ok(meta) = std::fs::symlink_metadata(raw) else {
            continue;
        };
        let ft = meta.file_type();
        if ft.is_symlink() {
            continue;
        }
        if ft.is_file() {
            total_bytes = total_bytes.saturating_add(meta.len());
            total_files = total_files.saturating_add(1);
        } else if ft.is_dir() {
            if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                continue;
            }
            stack.push(raw.clone());
        }
    }

    while let Some(dir) = stack.pop() {
        if cancel.load(Ordering::Relaxed) {
            return DirSizeOutcome {
                bytes: total_bytes,
                files: total_files,
                truncated: false,
                cancelled: true,
            };
        }
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for ent in rd.flatten() {
            scanned += 1;
            if scanned > max_entries {
                return DirSizeOutcome {
                    bytes: total_bytes,
                    files: total_files,
                    truncated: true,
                    cancelled: false,
                };
            }
            if scanned & 0x3FF == 0 && cancel.load(Ordering::Relaxed) {
                return DirSizeOutcome {
                    bytes: total_bytes,
                    files: total_files,
                    truncated: false,
                    cancelled: true,
                };
            }
            let Ok(ft) = ent.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_file() {
                if let Ok(meta) = ent.metadata() {
                    total_bytes = total_bytes.saturating_add(meta.len());
                    total_files = total_files.saturating_add(1);
                }
            } else if ft.is_dir() {
                if let Ok(meta) = ent.metadata()
                    && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
                {
                    continue;
                }
                stack.push(ent.path());
            }
        }
    }

    DirSizeOutcome {
        bytes: total_bytes,
        files: total_files,
        truncated: false,
        cancelled: false,
    }
}

pub fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        return format!("{bytes} B");
    }
    let kb = bytes as f64 / 1024.0;
    if kb < 1024.0 {
        return if kb >= 100.0 {
            format!("{kb:.0} KB")
        } else {
            format!("{kb:.1} KB")
        };
    }
    let mb = kb / 1024.0;
    if mb < 1024.0 {
        return format!("{mb:.1} MB");
    }
    format!("{:.2} GB", mb / 1024.0)
}

const SHORT_MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/// Howard Hinnant civil-from-days (days since 1970-01-01 -> (year, month 1..=12, day 1..=31)).
#[inline]
fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let year = (if m <= 2 { y + 1 } else { y }) as i32;
    (year, m, d)
}

/// Precomputed local timezone & calendar anchor for O(1) pure-integer timestamp
/// formatting inside tight directory listing loops (zero per-entry `Local::now()` calls).
#[derive(Clone, Copy)]
struct LocalTimeFormatter {
    tz_offset_secs: i64,
    today_days: i64,
    yesterday_days: i64,
    cur_year: i32,
}

impl LocalTimeFormatter {
    fn now() -> Self {
        let now: DateTime<Local> = Local::now();
        let tz_offset_secs = now.offset().local_minus_utc() as i64;
        let today_days = (now.timestamp() + tz_offset_secs).div_euclid(86_400);
        let (cur_year, _, _) = civil_from_days(today_days);
        Self {
            tz_offset_secs,
            today_days,
            yesterday_days: today_days - 1,
            cur_year,
        }
    }

    #[inline]
    fn format(&self, time: Option<SystemTime>) -> (String, i64) {
        let Some(t) = time else {
            return ("—".into(), 0);
        };
        let secs = t
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let local_secs = secs.saturating_add(self.tz_offset_secs);
        let days = local_secs.div_euclid(86_400);
        let rem = local_secs.rem_euclid(86_400) as u32;
        let hour = rem / 3_600;
        let min = (rem % 3_600) / 60;

        use std::fmt::Write as _;
        let mut label = String::with_capacity(16);
        if days == self.today_days {
            let _ = write!(label, "Today {hour:02}:{min:02}");
        } else if days == self.yesterday_days {
            let _ = write!(label, "Yesterday {hour:02}:{min:02}");
        } else {
            let (year, month, day) = civil_from_days(days);
            if year == self.cur_year {
                let mon = SHORT_MONTHS[(month.saturating_sub(1) as usize).min(11)];
                let _ = write!(label, "{mon} {day:02} {hour:02}:{min:02}");
            } else {
                let _ = write!(label, "{year:04}-{month:02}-{day:02}");
            }
        }
        (label, secs)
    }
}

pub fn format_system_time(time: Option<SystemTime>) -> (String, i64) {
    LocalTimeFormatter::now().format(time)
}

#[inline]
fn cmp_ascii_ignore_case(a: &str, b: &str) -> std::cmp::Ordering {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let n = ab.len().min(bb.len());
    for i in 0..n {
        let ca = ab[i].to_ascii_lowercase();
        let cb = bb[i].to_ascii_lowercase();
        if ca != cb {
            return ca.cmp(&cb);
        }
    }
    ab.len().cmp(&bb.len())
}

pub fn classify_extension(name: &str, is_dir: bool) -> (String, String, String, String) {
    if is_dir {
        return ("".into(), "Folder".into(), "folder".into(), "DIR".into());
    }
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let (type_label, cat, tag) = match ext.as_str() {
        "apk" => ("Android Package", "app", "APK"),
        "aab" => ("Android App Bundle", "app", "AAB"),
        "exe" => ("Application", "app", "EXE"),
        "msi" => ("Windows Installer", "app", "MSI"),
        "dll" => ("Dynamic Library", "sys", "DLL"),
        "sys" => ("System Driver", "sys", "SYS"),
        "lnk" => ("Shortcut", "link", "LNK"),
        "url" => ("Internet Shortcut", "link", "URL"),
        "doc" => ("Word Document", "doc", "DOC"),
        "docx" => ("Word Document", "doc", "DOCX"),
        "rtf" => ("Rich Text", "doc", "RTF"),
        "xls" => ("Excel Spreadsheet", "sheet", "XLS"),
        "xlsx" => ("Excel Spreadsheet", "sheet", "XLSX"),
        "csv" => ("CSV Table", "sheet", "CSV"),
        "ppt" => ("PowerPoint Deck", "slide", "PPT"),
        "pptx" => ("PowerPoint Deck", "slide", "PPTX"),
        "pdf" => ("PDF Document", "pdf", "PDF"),
        "md" | "markdown" => ("Markdown", "doc", "MD"),
        "txt" => ("Text Document", "text", "TXT"),
        "log" => ("Log File", "text", "LOG"),
        "rs" => ("Rust Source", "code", "RS"),
        "ts" => ("TypeScript", "code", "TS"),
        "tsx" => ("TypeScript JSX", "code", "TSX"),
        "js" | "mjs" | "cjs" => ("JavaScript", "code", "JS"),
        "jsx" => ("JavaScript JSX", "code", "JSX"),
        "py" => ("Python Script", "code", "PY"),
        "go" => ("Go Source", "code", "GO"),
        "c" | "h" => ("C Source", "code", "C"),
        "cpp" | "cc" | "hpp" => ("C++ Source", "code", "CPP"),
        "cs" => ("C# Source", "code", "CS"),
        "java" => ("Java Source", "code", "JAVA"),
        "html" | "htm" => ("HTML", "code", "HTML"),
        "css" | "scss" => ("Stylesheet", "code", "CSS"),
        "lua" => ("Lua Script", "code", "LUA"),
        "ps1" => ("PowerShell", "script", "PS1"),
        "sh" | "bash" => ("Shell Script", "script", "SH"),
        "bat" | "cmd" => ("Batch Script", "script", "BAT"),
        "json" | "jsonc" => ("JSON", "data", "JSON"),
        "toml" => ("TOML", "data", "TOML"),
        "yaml" | "yml" => ("YAML", "data", "YAML"),
        "xml" => ("XML", "data", "XML"),
        "sql" | "db" | "sqlite" => ("Database", "data", "SQL"),
        "ini" | "cfg" | "conf" | "env" => ("Configuration", "data", "CFG"),
        "png" => ("PNG Image", "image", "PNG"),
        "jpg" | "jpeg" => ("JPEG Image", "image", "JPG"),
        "gif" => ("GIF Image", "image", "GIF"),
        "webp" => ("WebP Image", "image", "WEBP"),
        "bmp" => ("Bitmap Image", "image", "BMP"),
        "ico" => ("Icon Asset", "image", "ICO"),
        "svg" => ("SVG Vector", "design", "SVG"),
        "psd" => ("Photoshop Document", "design", "PSD"),
        "ai" => ("Illustrator Vector", "design", "AI"),
        "fig" => ("Figma Design", "design", "FIG"),
        "mp4" => ("MP4 Video", "video", "MP4"),
        "mkv" => ("MKV Video", "video", "MKV"),
        "mov" => ("QuickTime Video", "video", "MOV"),
        "avi" => ("AVI Video", "video", "AVI"),
        "webm" => ("WebM Video", "video", "WEBM"),
        "mp3" => ("MPEG Audio", "audio", "MP3"),
        "wav" => ("WAV Audio", "audio", "WAV"),
        "flac" => ("FLAC Audio", "audio", "FLAC"),
        "ogg" => ("OGG Audio", "audio", "OGG"),
        "m4a" => ("M4A Audio", "audio", "M4A"),
        "zip" => ("ZIP Archive", "archive", "ZIP"),
        "7z" => ("7-Zip Archive", "archive", "7Z"),
        "rar" => ("RAR Archive", "archive", "RAR"),
        "tar" | "gz" | "tgz" | "bz2" | "xz" => ("TAR Archive", "archive", "TAR"),
        "iso" => ("ISO Disk Image", "disc", "ISO"),
        "img" => ("Disk Image", "disc", "IMG"),
        "dmg" => ("Apple Disk Image", "disc", "DMG"),
        "ttf" => ("TrueType Font", "font", "TTF"),
        "otf" => ("OpenType Font", "font", "OTF"),
        "woff" => ("Web Font", "font", "WOFF"),
        "woff2" => ("Web Font 2", "font", "WOFF2"),
        "lock" => ("Lockfile", "other", "LOCK"),
        "" => ("File", "other", "FILE"),
        other => {
            let up = other.to_ascii_uppercase();
            // Up to 4 *characters*: extensions may be CJK or emoji, where a
            // 4-byte slice would split a UTF-8 sequence and panic.
            let short: String = up.chars().take(4).collect();
            return (ext, format!("{up} File"), "other".into(), short);
        }
    };
    (ext, type_label.into(), cat.into(), tag.into())
}

pub fn format_win_attributes(attrs: u32, is_dir: bool) -> (String, String, bool) {
    // Windows FILE_ATTRIBUTE_* flags
    const READONLY: u32 = 0x1;
    const HIDDEN: u32 = 0x2;
    const SYSTEM: u32 = 0x4;
    const DIRECTORY: u32 = 0x10;
    const ARCHIVE: u32 = 0x20;
    const REPARSE: u32 = 0x400;

    let mut short = String::with_capacity(6);
    if is_dir || (attrs & DIRECTORY != 0) {
        short.push('D');
    } else {
        short.push('-');
    }
    if attrs & READONLY != 0 {
        short.push('R');
    } else {
        short.push('-');
    }
    if attrs & HIDDEN != 0 {
        short.push('H');
    } else {
        short.push('-');
    }
    if attrs & SYSTEM != 0 {
        short.push('S');
    } else {
        short.push('-');
    }
    if attrs & ARCHIVE != 0 {
        short.push('A');
    } else {
        short.push('-');
    }
    if attrs & REPARSE != 0 {
        short.push('L');
    }

    let perms = if attrs & REPARSE != 0 {
        "lrwxrwxrwx".to_string()
    } else if is_dir {
        if attrs & READONLY != 0 {
            "dr-xr-xr-x".to_string()
        } else {
            "drwxr-xr-x".to_string()
        }
    } else if attrs & READONLY != 0 {
        "-r--r--r--".to_string()
    } else {
        "-rw-r--r--".to_string()
    };

    let is_hidden = (attrs & HIDDEN != 0) || (attrs & SYSTEM != 0);
    (short, perms, is_hidden)
}

pub fn normalize_local_path(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("file://") {
        let mut p = rest.replace('/', "\\");
        if p.len() == 2 && p.as_bytes()[1] == b':' {
            p.push('\\');
        }
        return PathBuf::from(p);
    }
    if trimmed.len() == 2 && trimmed.as_bytes()[1] == b':' {
        return PathBuf::from(format!("{trimmed}\\"));
    }
    PathBuf::from(trimmed)
}

pub fn local_path_string(path: &Path) -> String {
    let s = path.to_string_lossy().replace('/', "\\");
    if s.len() == 2 && s.as_bytes()[1] == b':' {
        format!("{s}\\")
    } else {
        s
    }
}

pub fn list_local_dir(raw_path: &str, shell_caps: &WindowsShellExecutor) -> Result<ListDirResult> {
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    let path = normalize_local_path(raw_path);
    let display_path = local_path_string(&path);
    let read_dir = std::fs::read_dir(&path)
        .with_context(|| format!("Cannot read directory: {}", path.display()))?;

    // Compute local timezone & calendar anchor once outside the loop (BE-03).
    let time_fmt = LocalTimeFormatter::now();
    let base_prefix = display_path.trim_end_matches('\\');

    let mut entries = Vec::new();
    for item in read_dir {
        let Ok(de) = item else { continue };
        let name = de.file_name().to_string_lossy().into_owned();
        // Fast path (BE-03): reuse `WIN32_FIND_DATAW` already cached in `DirEntry::metadata()`
        // (zero extra `CreateFileW` syscalls / zero per-file Defender scan hooks).
        let Ok(de_meta) = de.metadata() else { continue };
        let de_attrs = de_meta.file_attributes();
        let is_reparse = de_attrs & FILE_ATTRIBUTE_REPARSE_POINT != 0;
        let is_symlink = is_reparse || de_meta.file_type().is_symlink();

        let mut child_str = String::with_capacity(base_prefix.len() + 1 + name.len());
        child_str.push_str(base_prefix);
        child_str.push('\\');
        child_str.push_str(&name);

        // Only reparse points / symlinks perform a secondary `fs::metadata` to follow the target;
        // broken symlinks fall back cleanly to `de_meta`.
        let resolved_meta = if is_reparse {
            std::fs::metadata(&child_str).ok()
        } else {
            None
        };
        let meta = resolved_meta.as_ref().unwrap_or(&de_meta);

        let is_dir = meta.is_dir();
        let size_bytes = if is_dir { 0 } else { meta.len() };
        let size_label = if is_dir {
            "—".to_string()
        } else {
            format_bytes(size_bytes)
        };
        let (modified, modified_order) = time_fmt.format(meta.modified().ok());
        let (created, created_order) = time_fmt.format(meta.created().ok());
        let (ext, type_label, ext_category, tag) = classify_extension(&name, is_dir);
        let (attributes, permissions, win_hidden) =
            format_win_attributes(meta.file_attributes(), is_dir);
        let hidden = win_hidden || name.starts_with('.');

        let target_path = if is_dir {
            Some(child_str.clone())
        } else if ext == "zip" {
            Some(format!("archive://{}!", child_str.replace('\\', "/")))
        } else {
            None
        };

        entries.push(FsEntryDto {
            id: child_str,
            name,
            kind: if is_dir {
                "folder".into()
            } else {
                "file".into()
            },
            size_bytes,
            size_label,
            modified,
            modified_order,
            created,
            created_order,
            ext,
            attributes,
            type_label,
            ext_category,
            tag,
            hidden,
            target_path,
            original_path: None,
            deleted_at: None,
            bin_path: None,
            permissions: Some(permissions),
            snippet: None,
            dims: None,
            is_symlink,
        });
    }

    entries.sort_by(|a, b| {
        let ad = a.kind == "folder";
        let bd = b.kind == "folder";
        bd.cmp(&ad)
            .then_with(|| cmp_ascii_ignore_case(&a.name, &b.name))
    });

    let (delete_capability, delete_reason) = match Location::file(&display_path) {
        Ok(loc) => match shell_caps.delete_capability(&loc) {
            DeleteCapability::Recycle { .. } => ("recycle".to_string(), None),
            DeleteCapability::Permanent { supported: true } => (
                "permanent".to_string(),
                Some("This location does not have a Recycle Bin; deletions are permanent.".into()),
            ),
            DeleteCapability::Permanent { supported: false } => (
                "unsupported".to_string(),
                Some("Provider does not support deletion.".into()),
            ),
            DeleteCapability::Unsupported { reason } => ("unsupported".to_string(), Some(reason)),
        },
        Err(_) => (
            "permanent".to_string(),
            Some("Non-local path; deletions are permanent.".into()),
        ),
    };

    Ok(ListDirResult {
        path: display_path,
        provider: "local".into(),
        entries,
        delete_capability,
        delete_reason,
    })
}

pub fn list_subdirs(raw_path: &str) -> Result<Vec<(String, String)>> {
    let path = normalize_local_path(raw_path);
    let mut dirs = Vec::new();
    let rd = std::fs::read_dir(&path)
        .with_context(|| format!("Cannot read subdirs of {}", path.display()))?;
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            let name = entry.file_name().to_string_lossy().into_owned();
            dirs.push((name, local_path_string(&p)));
        }
    }
    dirs.sort_by_key(|a| a.0.to_ascii_lowercase());
    dirs.truncate(64);
    Ok(dirs)
}

pub fn classify_win_drive_type(raw_type: u32) -> &'static str {
    // Win32 DRIVE_* constants from winbase.h
    match raw_type {
        2 => "removable", // DRIVE_REMOVABLE (USB flash / SD / floppy)
        3 => "fixed",     // DRIVE_FIXED (HDD / SSD / external USB HDD)
        4 => "remote",    // DRIVE_REMOTE (mapped network share)
        5 => "cdrom",     // DRIVE_CDROM (optical / mounted ISO)
        6 => "ramdisk",   // DRIVE_RAMDISK
        _ => "fixed",
    }
}

pub fn logical_drives_bitmask() -> u32 {
    unsafe { GetLogicalDrives() }
}

pub fn list_windows_drives() -> Vec<DriveDto> {
    let mut buf = vec![0u16; 512];
    let len = unsafe { GetLogicalDriveStringsW(Some(&mut buf)) } as usize;
    if len == 0 {
        return Vec::new();
    }
    let mut drives = Vec::new();
    let mut start = 0;
    while start < len && start < buf.len() {
        let mut end = start;
        while end < len && buf[end] != 0 {
            end += 1;
        }
        if end == start {
            break;
        }
        let root = String::from_utf16_lossy(&buf[start..end]);
        start = end + 1;

        let wide_root: Vec<u16> = OsStr::new(&root)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let raw_type = unsafe { GetDriveTypeW(PCWSTR(wide_root.as_ptr())) };
        // Skip DRIVE_UNKNOWN (0) and DRIVE_NO_ROOT_DIR (1).
        if raw_type < 2 {
            continue;
        }
        let drive_type = classify_win_drive_type(raw_type);

        let mut avail: u64 = 0;
        let mut total: u64 = 0;
        let mut free: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                PCWSTR(wide_root.as_ptr()),
                Some(&mut avail),
                Some(&mut total),
                Some(&mut free),
            )
            .is_ok()
        };
        if !ok || total == 0 {
            // Skip unready empty card readers / empty CD trays so we don't stall on dead drives.
            continue;
        }

        let mut vol_name = [0u16; 128];
        let mut fs_name = [0u16; 64];
        let has_vol = unsafe {
            GetVolumeInformationW(
                PCWSTR(wide_root.as_ptr()),
                Some(&mut vol_name),
                None,
                None,
                None,
                Some(&mut fs_name),
            )
            .is_ok()
        };
        let vol = if has_vol {
            let n = vol_name
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(vol_name.len());
            String::from_utf16_lossy(&vol_name[..n]).trim().to_string()
        } else {
            String::new()
        };

        let letter = root.trim_end_matches('\\');
        let fallback_prefix = match drive_type {
            "removable" => "Removable Disk",
            "cdrom" => "CD/DVD Drive",
            "remote" => "Network Drive",
            "ramdisk" => "RAM Disk",
            _ => "Local Disk",
        };
        let label = if vol.is_empty() {
            format!("{fallback_prefix} ({letter})")
        } else {
            format!("{vol} ({letter})")
        };

        const GB: f64 = 1024.0 * 1024.0 * 1024.0;
        let total_gb = ((total as f64) / GB).round().max(1.0) as u64;
        let free_gb = ((free as f64) / GB).round() as u64;
        let used_gb = total_gb.saturating_sub(free_gb);
        let free_label = format!("{free_gb} GB free");

        let (media, removable) = crate::volume_eject::probe_drive_media(&root, drive_type, total);
        drives.push(DriveDto {
            id: format!("drv-{}", letter.trim_end_matches(':').to_ascii_lowercase()),
            label,
            path: root,
            used_gb,
            total_gb,
            free_label,
            drive_type: drive_type.to_string(),
            media,
            removable,
        });
    }
    drives
}

pub fn list_system_places() -> Vec<PlaceDto> {
    let home = std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\Users\\Public".into());
    let home_path = PathBuf::from(&home);
    let mut places = Vec::new();
    let specs: &[(&str, &str, PathBuf, &str, Option<&str>)] = &[
        (
            "loc-desktop",
            "Desktop",
            home_path.join("Desktop"),
            "monitor",
            None,
        ),
        ("loc-home", "Home", home_path.clone(), "home", None),
        (
            "loc-downloads",
            "Downloads",
            home_path.join("Downloads"),
            "download",
            None,
        ),
        (
            "loc-docs",
            "Documents",
            home_path.join("Documents"),
            "fileText",
            None,
        ),
        (
            "loc-pictures",
            "Pictures",
            home_path.join("Pictures"),
            "image",
            None,
        ),
        ("loc-music", "Music", home_path.join("Music"), "music", None),
    ];

    for (id, label, path, icon, color) in specs {
        if path.exists() {
            places.push(PlaceDto {
                id: (*id).into(),
                label: (*label).into(),
                path: local_path_string(path),
                icon: (*icon).into(),
                badge: None,
                color: color.map(String::from),
            });
        }
    }

    places.push(PlaceDto {
        id: "loc-trash".into(),
        label: "Recycle Bin".into(),
        path: "trash://".into(),
        icon: "recycleBin".into(),
        badge: None,
        color: Some("#ef4444".into()),
    });

    places
}

type EventCallback = Arc<dyn Fn(&str, serde_json::Value) + Send + Sync>;
type ActiveWatchMap = HashMap<String, (u64, String, Box<dyn DirectoryWatcher>)>;

/// Manages active `WindowsDirectoryWatcher` streams keyed by pane ID and forwards
/// coalesced `watch.changed` notifications to the JSON-RPC event callback.
pub struct WatchManager {
    factory: WindowsDirectoryWatchFactory,
    active: Mutex<ActiveWatchMap>,
    next_gen: std::sync::atomic::AtomicU64,
}

impl Default for WatchManager {
    fn default() -> Self {
        Self::new()
    }
}

impl WatchManager {
    pub fn new() -> Self {
        Self {
            factory: WindowsDirectoryWatchFactory,
            active: Mutex::new(HashMap::new()),
            next_gen: std::sync::atomic::AtomicU64::new(1),
        }
    }

    pub fn watch_pane(&self, pane_id: String, raw_path: String, emit: EventCallback) {
        let is_virtual = raw_path.starts_with("trash://")
            || raw_path.starts_with("archive://")
            || crate::remote::is_remote_url(&raw_path)
            || raw_path.starts_with("search://");
        let norm = if is_virtual {
            String::new()
        } else {
            local_path_string(&normalize_local_path(&raw_path))
        };

        // Detach any prior watcher under lock, then stop it OUTSIDE the lock so
        // blocking CancelIoEx/join never stalls other panes or risks deadlock.
        let prev_to_stop = {
            let mut guard = self
                .active
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some((prev_gen, prev_path, prev_watcher)) = guard.remove(&pane_id) {
                if !is_virtual && prev_path.eq_ignore_ascii_case(&norm) {
                    guard.insert(pane_id, (prev_gen, prev_path, prev_watcher));
                    return;
                }
                Some(prev_watcher)
            } else {
                None
            }
        };
        if let Some(prev_watcher) = prev_to_stop {
            let _ = prev_watcher.stop();
        }
        if is_virtual {
            return;
        }
        let gen_id = self
            .next_gen
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let Ok(thread_loc) = Location::file(&norm) else {
            return;
        };
        let Ok(thread_watcher) = self.factory.watch(thread_loc) else {
            return;
        };
        let (stop_tx, stop_rx) = std::sync::mpsc::channel::<()>();
        let pane_clone = pane_id.clone();
        let path_clone = norm.clone();
        let spawned = std::thread::Builder::new()
            .name(format!("owl-watch-{pane_id}"))
            .spawn(move || {
                let mut last_rev = 0u64;
                loop {
                    if stop_rx.try_recv().is_ok() {
                        break;
                    }
                    match thread_watcher
                        .events()
                        .recv_timeout(std::time::Duration::from_millis(250))
                    {
                        Ok(ev) => {
                            let mut latest_rev = match ev {
                                PlatformWatchEvent::Changed { revision, .. }
                                | PlatformWatchEvent::RefreshRequired { revision, .. } => revision,
                            };
                            // Properly coalesce burst events (e.g. large copy/paste) for 100ms
                            // while staying responsive to stop signals.
                            let deadline =
                                std::time::Instant::now() + std::time::Duration::from_millis(100);
                            let mut stopped = false;
                            loop {
                                if stop_rx.try_recv().is_ok() {
                                    stopped = true;
                                    break;
                                }
                                let now = std::time::Instant::now();
                                if now >= deadline {
                                    break;
                                }
                                let rem =
                                    (deadline - now).min(std::time::Duration::from_millis(25));
                                match thread_watcher.events().recv_timeout(rem) {
                                    Ok(next_ev) => {
                                        latest_rev = match next_ev {
                                            PlatformWatchEvent::Changed { revision, .. }
                                            | PlatformWatchEvent::RefreshRequired {
                                                revision,
                                                ..
                                            } => revision,
                                        };
                                    }
                                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                                        stopped = true;
                                        break;
                                    }
                                }
                            }
                            if stopped {
                                break;
                            }
                            if latest_rev != last_rev {
                                last_rev = latest_rev;
                                let emit_res =
                                    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                                        emit(
                                            "watch.changed",
                                            serde_json::json!({
                                                "paneId": pane_clone,
                                                "path": path_clone,
                                                "revision": latest_rev,
                                            }),
                                        );
                                    }));
                                if let Err(payload) = emit_res {
                                    let msg = crate::server::panic_message(payload.as_ref());
                                    log::error!("owl-watch: emit panicked: {msg}");
                                    crate::crash_log::record_caught_panic("owl-watch", &msg);
                                }
                            }
                        }
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                }
                let _ = thread_watcher.stop();
            });
        if spawned.is_err() {
            return;
        }

        // Store a sentinel watcher that sends stop_tx on Drop/stop.
        let replaced = {
            let mut guard = self
                .active
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some((existing_gen, _, _)) = guard.get(&pane_id)
                && *existing_gen > gen_id
            {
                // A newer watch_pane call already superseded us; tear down our thread.
                let _ = stop_tx.send(());
                return;
            }
            guard.insert(
                pane_id,
                (gen_id, norm, Box::new(StopSignalWatcher { stop_tx })),
            )
        };
        if let Some((_, _, old_watcher)) = replaced {
            let _ = old_watcher.stop();
        }
    }

    /// Stop every active directory watcher (called on `Bridge::shutdown`).
    pub fn stop_all(&self) {
        let watchers: Vec<Box<dyn DirectoryWatcher>> = {
            let mut guard = self
                .active
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.drain().map(|(_, (_, _, w))| w).collect()
        };
        for w in watchers {
            let _ = w.stop();
        }
    }

    /// Stop any active pane watcher whose directory sits on `letter:` and
    /// return `true` if at least one watcher was removed.
    pub fn unwatch_drive(&self, letter: char) -> bool {
        let target = letter.to_ascii_uppercase();
        let to_stop: Vec<Box<dyn DirectoryWatcher>> = {
            let mut guard = self
                .active
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let keys: Vec<String> = guard
                .iter()
                .filter_map(|(pane_id, (_, path, _))| {
                    let mut chars = path.trim().chars();
                    match (chars.next(), chars.next()) {
                        (Some(c), Some(':')) if c.to_ascii_uppercase() == target => {
                            Some(pane_id.clone())
                        }
                        _ => None,
                    }
                })
                .collect();
            let mut removed = Vec::with_capacity(keys.len());
            for key in keys {
                if let Some((_, _, watcher)) = guard.remove(&key) {
                    removed.push(watcher);
                }
            }
            removed
        };
        let removed = !to_stop.is_empty();
        for watcher in to_stop {
            let _ = watcher.stop();
        }
        removed
    }
}

struct StopSignalWatcher {
    stop_tx: std::sync::mpsc::Sender<()>,
}

impl DirectoryWatcher for StopSignalWatcher {
    fn events(&self) -> &std::sync::mpsc::Receiver<PlatformWatchEvent> {
        unreachable!("StopSignalWatcher does not expose events")
    }

    fn stop(self: Box<Self>) -> Result<(), yazi_gui_platform::PlatformExecutionError> {
        let _ = self.stop_tx.send(());
        Ok(())
    }
}

impl Drop for StopSignalWatcher {
    fn drop(&mut self) {
        let _ = self.stop_tx.send(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn list_local_dir_4000_files_fast_and_accurate() {
        let dir = std::env::temp_dir().join(format!(
            "owl-fs-list-4k-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for i in 0..4_000usize {
            let p = dir.join(format!("item_{i:04}.txt"));
            let _ = std::fs::File::create(&p).unwrap();
        }

        let shell = WindowsShellExecutor::start().expect("STA shell");
        let started = Instant::now();
        let listed = list_local_dir(&dir.to_string_lossy(), &shell).expect("list 4000 files");
        let elapsed = started.elapsed();
        assert_eq!(listed.entries.len(), 4_000);
        assert_eq!(listed.entries[0].name, "item_0000.txt");
        assert_eq!(listed.entries[3_999].name, "item_3999.txt");
        assert!(listed.entries[0].modified.starts_with("Today "));
        println!(
            "[fs.list 4,000 files] {:.2} ms",
            elapsed.as_secs_f64() * 1000.0
        );
        // Generous ceiling even under debug unoptimized build + Defender.
        assert!(
            elapsed.as_millis() < 2_000,
            "list_local_dir(4000) regressed: {:?}",
            elapsed
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
