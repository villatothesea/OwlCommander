//! Windows CF_HDROP clipboard helpers.
#![allow(non_snake_case)]
use std::path::{Path, PathBuf};

pub fn set_files_on_clipboard(paths: &[PathBuf], cut: bool) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (paths, cut);
        Err("system clipboard files are only supported on Windows".into())
    }
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        if paths.is_empty() {
            return Err("no path".into());
        }
        // Build DROPFILES + double-null wide path list
        #[repr(C)]
        struct DROPFILES {
            pFiles: u32,
            pt_x: i32,
            pt_y: i32,
            fNC: i32,
            fWide: i32,
        }
        let mut wide: Vec<u16> = Vec::new();
        for p in paths {
            wide.extend(OsStr::new(p.as_os_str()).encode_wide());
            wide.push(0);
        }
        wide.push(0);
        let header_size = std::mem::size_of::<DROPFILES>();
        let bytes_len = header_size + wide.len() * 2;
        let mut buf = vec![0u8; bytes_len];
        let df = DROPFILES {
            pFiles: header_size as u32,
            pt_x: 0,
            pt_y: 0,
            fNC: 0,
            fWide: 1,
        };
        unsafe {
            std::ptr::copy_nonoverlapping(
                &df as *const _ as *const u8,
                buf.as_mut_ptr(),
                header_size,
            );
            std::ptr::copy_nonoverlapping(
                wide.as_ptr() as *const u8,
                buf.as_mut_ptr().add(header_size),
                wide.len() * 2,
            );
        }
        unsafe extern "system" {
            fn OpenClipboard(h: isize) -> i32;
            fn CloseClipboard() -> i32;
            fn EmptyClipboard() -> i32;
            fn SetClipboardData(format: u32, mem: isize) -> isize;
            fn GlobalAlloc(flags: u32, bytes: usize) -> isize;
            fn GlobalLock(mem: isize) -> *mut u8;
            fn GlobalUnlock(mem: isize) -> i32;
            fn RegisterClipboardFormatW(name: *const u16) -> u32;
        }
        const CF_HDROP: u32 = 15;
        const GMEM_MOVEABLE: u32 = 0x0002;
        unsafe {
            if OpenClipboard(0) == 0 {
                return Err("OpenClipboard failed".into());
            }
            EmptyClipboard();
            let h = GlobalAlloc(GMEM_MOVEABLE, buf.len());
            if h == 0 {
                CloseClipboard();
                return Err("GlobalAlloc failed".into());
            }
            let ptr = GlobalLock(h);
            if ptr.is_null() {
                CloseClipboard();
                return Err("GlobalLock failed".into());
            }
            std::ptr::copy_nonoverlapping(buf.as_ptr(), ptr, buf.len());
            GlobalUnlock(h);
            if SetClipboardData(CF_HDROP, h) == 0 {
                CloseClipboard();
                return Err("SetClipboardData CF_HDROP failed".into());
            }
            // Preferred DropEffect: 1=copy 2=move
            let name: Vec<u16> = OsStr::new("Preferred DropEffect")
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let fmt = RegisterClipboardFormatW(name.as_ptr());
            if fmt != 0 {
                let effect: u32 = if cut { 2 } else { 1 };
                let he = GlobalAlloc(GMEM_MOVEABLE, 4);
                if he != 0 {
                    let p = GlobalLock(he);
                    if !p.is_null() {
                        std::ptr::copy_nonoverlapping(&effect as *const u32 as *const u8, p, 4);
                        GlobalUnlock(he);
                        let _ = SetClipboardData(fmt, he);
                    }
                }
            }
            CloseClipboard();
        }
        let _ = Path::new(".");
        Ok(())
    }
}

/// Read CF_HDROP file list from the Windows clipboard (copy effect preferred).
pub fn get_files_from_clipboard() -> Result<(Vec<PathBuf>, bool), String> {
    #[cfg(not(windows))]
    {
        Err("system clipboard files are only supported on Windows".into())
    }
    #[cfg(windows)]
    {
        use std::ffi::{OsStr, OsString};
        use std::os::windows::ffi::{OsStrExt, OsStringExt};
        unsafe extern "system" {
            fn OpenClipboard(h: isize) -> i32;
            fn CloseClipboard() -> i32;
            fn GetClipboardData(format: u32) -> isize;
            fn GlobalLock(mem: isize) -> *mut u8;
            fn GlobalUnlock(mem: isize) -> i32;
            fn RegisterClipboardFormatW(name: *const u16) -> u32;
            fn IsClipboardFormatAvailable(format: u32) -> i32;
        }
        const CF_HDROP: u32 = 15;
        unsafe {
            if OpenClipboard(0) == 0 {
                return Err("OpenClipboard failed".into());
            }
            if IsClipboardFormatAvailable(CF_HDROP) == 0 {
                CloseClipboard();
                return Err("no files in clipboard".into());
            }
            let h = GetClipboardData(CF_HDROP);
            if h == 0 {
                CloseClipboard();
                return Err("GetClipboardData CF_HDROP failed".into());
            }
            let ptr = GlobalLock(h);
            if ptr.is_null() {
                CloseClipboard();
                return Err("GlobalLock failed".into());
            }
            // DROPFILES.pFiles is offset to path list
            let p_files =
                u32::from_le_bytes([*ptr, *ptr.add(1), *ptr.add(2), *ptr.add(3)]) as usize;
            let f_wide =
                i32::from_le_bytes([*ptr.add(16), *ptr.add(17), *ptr.add(18), *ptr.add(19)]);
            let mut paths = Vec::new();
            if f_wide != 0 {
                let list = ptr.add(p_files) as *const u16;
                let mut i = 0isize;
                loop {
                    let mut len = 0isize;
                    while *list.offset(i + len) != 0 {
                        len += 1;
                    }
                    if len == 0 {
                        break;
                    }
                    let slice = std::slice::from_raw_parts(list.offset(i), len as usize);
                    let os = OsString::from_wide(slice);
                    paths.push(PathBuf::from(os));
                    i += len + 1;
                }
            } else {
                let list = ptr.add(p_files);
                let mut i = 0usize;
                loop {
                    let mut len = 0usize;
                    while *list.add(i + len) != 0 {
                        len += 1;
                    }
                    if len == 0 {
                        break;
                    }
                    let slice = std::slice::from_raw_parts(list.add(i), len);
                    let s = String::from_utf8_lossy(slice).into_owned();
                    paths.push(PathBuf::from(s));
                    i += len + 1;
                }
            }
            GlobalUnlock(h);

            // Preferred DropEffect: 1=copy 2=move
            let mut cut = false;
            let name: Vec<u16> = OsStr::new("Preferred DropEffect")
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let fmt = RegisterClipboardFormatW(name.as_ptr());
            if fmt != 0 && IsClipboardFormatAvailable(fmt) != 0 {
                let he = GetClipboardData(fmt);
                if he != 0 {
                    let p = GlobalLock(he);
                    if !p.is_null() {
                        let effect = u32::from_le_bytes([*p, *p.add(1), *p.add(2), *p.add(3)]);
                        cut = effect == 2;
                        GlobalUnlock(he);
                    }
                }
            }
            CloseClipboard();
            if paths.is_empty() {
                Err("clipboard file list is empty".into())
            } else {
                Ok((paths, cut))
            }
        }
    }
}

/// Double-null-terminated wide path list for SHFileOperation.
#[cfg(windows)]
fn paths_to_double_null(paths: &[PathBuf]) -> Vec<u16> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    let mut wide: Vec<u16> = Vec::new();
    for p in paths {
        wide.extend(OsStr::new(p.as_os_str()).encode_wide());
        wide.push(0);
    }
    wide.push(0);
    wide
}

/// Copy `paths` into `dest_dir` via `SHFileOperationW` (FO_COPY).
///
/// **Blocks** the calling thread (UAC / progress UI). Never call from the GPUI
/// UI thread — use [`shell_copy_async`] / spawn an STA worker instead.
pub fn shell_copy(paths: &[PathBuf], dest_dir: &Path) -> Result<(), String> {
    shell_file_op(paths, dest_dir, false, None)
}

/// Move `paths` into `dest_dir` via `SHFileOperationW` (FO_MOVE).
///
/// **Blocks** the calling thread. Never call from the GPUI UI thread — use
/// [`shell_move_async`] / spawn an STA worker instead.
pub fn shell_move(paths: &[PathBuf], dest_dir: &Path) -> Result<(), String> {
    shell_file_op(paths, dest_dir, true, None)
}

/// Copy single source to an exact destination path (dest may include filename).
pub fn shell_copy_to(paths: &[PathBuf], dest: &Path) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        if paths.len() == 1 {
            // FO_COPY with pTo = full dest path works for single file when FOF_RENAMEONCOLLISION off
            return shell_file_op(paths, parent, false, Some(dest));
        }
    }
    shell_copy(paths, dest.parent().unwrap_or(dest))
}

/// Move single source to an exact destination path.
pub fn shell_move_to(paths: &[PathBuf], dest: &Path) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        if paths.len() == 1 {
            return shell_file_op(paths, parent, true, Some(dest));
        }
    }
    shell_move(paths, dest.parent().unwrap_or(dest))
}

/// Run `shell_copy` on a background STA thread. Returns a receiver for the result.
/// UAC / confirm dialogs appear on the worker (not GPUI); cancel -> Err("operation cancelled").
pub fn shell_copy_async(
    paths: Vec<PathBuf>,
    dest_dir: PathBuf,
) -> std::sync::mpsc::Receiver<Result<(), String>> {
    shell_op_async(paths, dest_dir, false, None)
}

/// Run `shell_move` on a background STA thread. Returns a receiver for the result.
pub fn shell_move_async(
    paths: Vec<PathBuf>,
    dest_dir: PathBuf,
) -> std::sync::mpsc::Receiver<Result<(), String>> {
    shell_op_async(paths, dest_dir, true, None)
}

/// True if the current user can create a file in `dest_dir` without elevation.
fn dest_dir_writable(dest_dir: &Path) -> bool {
    let probe = dest_dir.join(".duckcommander-write-probe");
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// Async variant of [`shell_copy_to`].
#[allow(dead_code)]
pub fn shell_copy_to_async(
    paths: Vec<PathBuf>,
    dest: PathBuf,
) -> std::sync::mpsc::Receiver<Result<(), String>> {
    let parent = dest
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| dest.clone());
    let exact = if paths.len() == 1 { Some(dest) } else { None };
    shell_op_async(paths, parent, false, exact)
}

/// Async variant of [`shell_move_to`].
#[allow(dead_code)]
pub fn shell_move_to_async(
    paths: Vec<PathBuf>,
    dest: PathBuf,
) -> std::sync::mpsc::Receiver<Result<(), String>> {
    let parent = dest
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| dest.clone());
    let exact = if paths.len() == 1 { Some(dest) } else { None };
    shell_op_async(paths, parent, true, exact)
}

fn shell_op_async(
    paths: Vec<PathBuf>,
    dest_dir: PathBuf,
    is_move: bool,
    exact_dest: Option<PathBuf>,
) -> std::sync::mpsc::Receiver<Result<(), String>> {
    let (tx, rx) = std::sync::mpsc::channel();
    let name = if is_move { "shell-move" } else { "shell-copy" };
    let _ = std::thread::Builder::new()
        .name(name.into())
        .spawn(move || {
            #[cfg(windows)]
            {
                #[link(name = "ole32")]
                unsafe extern "system" {
                    fn CoInitializeEx(pv: *mut u8, dw: u32) -> i32;
                    fn CoUninitialize();
                }
                const COINIT_APARTMENTTHREADED: u32 = 0x2;
                const S_OK: i32 = 0;
                const S_FALSE: i32 = 1;
                const RPC_E_CHANGED_MODE: i32 = -2147417850;
                let hr = unsafe { CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED) };
                let need_uninit = hr == S_OK || hr == S_FALSE;
                if hr < 0 && hr != RPC_E_CHANGED_MODE {
                    let _ = tx.send(Err(format!("CoInitializeEx failed: {hr:#x}")));
                    return;
                }
                let result = if let Some(ref d) = exact_dest {
                    shell_file_op(&paths, &dest_dir, is_move, Some(d.as_path()))
                } else {
                    shell_file_op(&paths, &dest_dir, is_move, None)
                };
                let _ = tx.send(result);
                if need_uninit {
                    unsafe { CoUninitialize() };
                }
            }
            #[cfg(not(windows))]
            {
                let _ = (paths, dest_dir, is_move, exact_dest);
                let _ = tx.send(Err("SHFileOperation is Windows-only".into()));
            }
        });
    rx
}

fn shell_file_op(
    paths: &[PathBuf],
    dest_dir: &Path,
    is_move: bool,
    exact_dest: Option<&Path>,
) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (paths, dest_dir, is_move, exact_dest);
        Err("SHFileOperation is Windows-only".into())
    }
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        if paths.is_empty() {
            return Err("no path".into());
        }
        // Avoid the Windows UAC "administrator permission required" prompt when the dest is not writable
        // for the current user (e.g. C:\ or System32). Fail fast in-app.
        let check_dir = exact_dest.and_then(|p| p.parent()).unwrap_or(dest_dir);
        if !dest_dir_writable(check_dir) {
            return Err(format!(
                "Destination folder is not writable (admin rights may be required): {}. Copy/move into a user directory instead.",
                check_dir.display()
            ));
        }
        let from = paths_to_double_null(paths);
        let to = if let Some(d) = exact_dest {
            let mut w: Vec<u16> = OsStr::new(d.as_os_str()).encode_wide().collect();
            w.push(0);
            w.push(0);
            w
        } else {
            let mut w: Vec<u16> = OsStr::new(dest_dir.as_os_str()).encode_wide().collect();
            w.push(0);
            w.push(0);
            w
        };
        #[repr(C)]
        struct SHFILEOPSTRUCTW {
            hwnd: isize,
            wFunc: u32,
            pFrom: *const u16,
            pTo: *const u16,
            fFlags: u16,
            fAnyOperationsAborted: i32,
            hNameMappings: *mut u8,
            lpszProgressTitle: *const u16,
        }
        const FO_MOVE: u32 = 0x0001;
        const FO_COPY: u32 = 0x0002;
        const FOF_NOCONFIRMMKDIR: u16 = 0x0200;
        const FOF_ALLOWUNDO: u16 = 0x0040;
        const FOF_NOCOPYSECURITYATTRIBS: u16 = 0x0800;
        #[link(name = "shell32")]
        unsafe extern "system" {
            fn SHFileOperationW(lpFileOp: *mut SHFILEOPSTRUCTW) -> i32;
        }
        let mut op = SHFILEOPSTRUCTW {
            hwnd: 0,
            wFunc: if is_move { FO_MOVE } else { FO_COPY },
            pFrom: from.as_ptr(),
            pTo: to.as_ptr(),
            fFlags: FOF_NOCONFIRMMKDIR | FOF_ALLOWUNDO | FOF_NOCOPYSECURITYATTRIBS,
            fAnyOperationsAborted: 0,
            hNameMappings: std::ptr::null_mut(),
            lpszProgressTitle: std::ptr::null(),
        };
        let code = unsafe { SHFileOperationW(&mut op) };
        if code != 0 {
            return Err(format!(
                "SHFileOperationW failed: {code:#x} aborted={}",
                op.fAnyOperationsAborted
            ));
        }
        if op.fAnyOperationsAborted != 0 {
            return Err("operation cancelled".into());
        }
        Ok(())
    }
}

/// Copy Unicode text to the Windows clipboard (CF_UNICODETEXT).
pub fn set_text(text: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        const CF_UNICODETEXT: u32 = 13;
        const GMEM_MOVEABLE: u32 = 0x0002;
        let wide: Vec<u16> = std::ffi::OsStr::new(text)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let bytes = wide.len() * 2;
        #[link(name = "user32")]
        unsafe extern "system" {
            fn OpenClipboard(h: isize) -> i32;
            fn CloseClipboard() -> i32;
            fn EmptyClipboard() -> i32;
            fn SetClipboardData(format: u32, mem: isize) -> isize;
        }
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GlobalAlloc(flags: u32, bytes: usize) -> isize;
            fn GlobalLock(mem: isize) -> *mut u8;
            fn GlobalUnlock(mem: isize) -> i32;
        }
        unsafe {
            if OpenClipboard(0) == 0 {
                return Err("OpenClipboard failed".into());
            }
            EmptyClipboard();
            let mem = GlobalAlloc(GMEM_MOVEABLE, bytes);
            if mem == 0 {
                CloseClipboard();
                return Err("GlobalAlloc failed".into());
            }
            let ptr = GlobalLock(mem);
            if ptr.is_null() {
                CloseClipboard();
                return Err("GlobalLock failed".into());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr() as *const u8, ptr, bytes);
            GlobalUnlock(mem);
            if SetClipboardData(CF_UNICODETEXT, mem) == 0 {
                CloseClipboard();
                return Err("SetClipboardData failed".into());
            }
            CloseClipboard();
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = text;
        // Non-Windows stub so Linux box edits still type-check when modules are scanned.
        Ok(())
    }
}
