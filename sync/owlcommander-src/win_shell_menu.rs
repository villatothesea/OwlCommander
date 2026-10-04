//! Windows Explorer-style shell context menu via IContextMenu / TrackPopupMenu.
//! Must NOT run on the GPUI UI thread — TrackPopupMenu nests a Win32 message
//! loop and will deadlock / freeze the app. Always spawn an STA helper thread.
#![allow(non_snake_case, dead_code, clippy::too_many_arguments)]

use std::path::{Path, PathBuf};

/// Show the native shell context menu for `paths` at screen coords `(x, y)`.
/// If `x == 0 && y == 0`, uses `GetCursorPos`.
/// Returns immediately; the menu runs on a background STA thread.
pub fn show_shell_context_menu(paths: &[PathBuf], x: i32, y: i32) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (paths, x, y);
        Err("system menu is only available on Windows".into())
    }
    #[cfg(windows)]
    {
        if paths.is_empty() {
            return Err("no path".into());
        }
        let paths: Vec<PathBuf> = paths.to_vec();
        let (x, y) = if x == 0 && y == 0 {
            cursor_pos()
        } else {
            (x, y)
        };
        std::thread::Builder::new()
            .name("shell-ctx-menu".into())
            .spawn(move || {
                // When invoked from a GPUI menu item the popup only dismisses on
                // the next frame — give it a few frames or TrackPopupMenu opens
                // underneath the still-painted custom menu.
                std::thread::sleep(std::time::Duration::from_millis(90));
                if let Err(e) = show_shell_context_menu_win(&paths, x, y) {
                    eprintln!("[win_shell_menu] {e}");
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// Show the Explorer *folder background* context menu for `dir` at screen `(x, y)`.
/// Obtains IContextMenu via `IShellFolder::CreateViewObject` for the folder itself.
/// Falls back to `show_shell_context_menu(&[dir], …)` if CreateViewObject fails.
pub fn show_shell_background_menu(dir: &Path, x: i32, y: i32) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (dir, x, y);
        Err("system menu is only available on Windows".into())
    }
    #[cfg(windows)]
    {
        let dir = dir.to_path_buf();
        if !dir.exists() {
            return Err(format!("directory does not exist: {}", dir.display()));
        }
        let (x, y) = if x == 0 && y == 0 {
            cursor_pos()
        } else {
            (x, y)
        };
        std::thread::Builder::new()
            .name("shell-bg-menu".into())
            .spawn(move || {
                // Same GPUI-popup dismiss race as show_shell_context_menu.
                std::thread::sleep(std::time::Duration::from_millis(90));
                if let Err(e) = show_shell_background_menu_win(&dir, x, y) {
                    eprintln!("[win_shell_menu] background CreateViewObject failed: {e}; fallback");
                    if let Err(e2) = show_shell_context_menu_win(&[dir], x, y) {
                        eprintln!("[win_shell_menu] background fallback: {e2}");
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// Current cursor position in screen coordinates.
pub fn cursor_pos() -> (i32, i32) {
    #[cfg(not(windows))]
    {
        (0, 0)
    }
    #[cfg(windows)]
    {
        #[repr(C)]
        struct POINT {
            x: i32,
            y: i32,
        }
        #[link(name = "user32")]
        unsafe extern "system" {
            fn GetCursorPos(pt: *mut POINT) -> i32;
        }
        let mut pt = POINT { x: 0, y: 0 };
        unsafe {
            if GetCursorPos(&mut pt) != 0 {
                (pt.x, pt.y)
            } else {
                (0, 0)
            }
        }
    }
}

/// Open the Windows Properties dialog for `path` (absolute preferred).
///
/// Known-working pattern: `ShellExecuteExW` with `SEE_MASK_INVOKEIDLIST` +
/// **path string in `lpFile`** (`lpIDList` left NULL). Manually creating a PIDL
/// then freeing it under ASYNC commonly yields "properties unknown for this item".
/// Always runs on an STA background thread so the GPUI UI thread never blocks.
pub fn invoke_shell_properties(path: &Path) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("properties dialog is only available on Windows".into())
    }
    #[cfg(windows)]
    {
        if path.as_os_str().is_empty() {
            return Err("empty path".into());
        }
        let path = path.to_path_buf();
        std::thread::Builder::new()
            .name("shell-properties".into())
            .spawn(move || {
                if let Err(e) = invoke_shell_properties_win(&path) {
                    eprintln!("[invoke_shell_properties] {e}");
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// Invoke a single Explorer verb (`runas`, `edit`, `print`, …) without opening
/// the full system context menu.
pub fn invoke_shell_verb(path: &Path, verb: &str) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (path, verb);
        Err("system verbs are only supported on Windows".into())
    }
    #[cfg(windows)]
    {
        if path.as_os_str().is_empty() || verb.is_empty() {
            return Err("empty path or verb".into());
        }
        let path = path.to_path_buf();
        let verb = verb.to_string();
        std::thread::Builder::new()
            .name("shell-verb".into())
            .spawn(move || {
                if let Err(e) = invoke_shell_verb_win(&path, &verb) {
                    eprintln!("[invoke_shell_verb] {verb} {}: {e}", path.display());
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[cfg(windows)]
fn invoke_shell_verb_win(path: &Path, verb: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[repr(C)]
    struct SHELLEXECUTEINFOW {
        cbSize: u32,
        fMask: u32,
        hwnd: isize,
        lpVerb: *const u16,
        lpFile: *const u16,
        lpParameters: *const u16,
        lpDirectory: *const u16,
        nShow: i32,
        hInstApp: isize,
        lpIDList: *mut u8,
        lpClass: *const u16,
        hkeyClass: isize,
        dwHotKey: u32,
        hIconOrMonitor: isize,
        hProcess: isize,
    }

    const SEE_MASK_INVOKEIDLIST: u32 = 0x0000_000C;
    const SEE_MASK_NOASYNC: u32 = 0x0000_0100;
    const SW_SHOW: i32 = 5;

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteExW(pExecInfo: *mut SHELLEXECUTEINFOW) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLastError() -> u32;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetDesktopWindow() -> isize;
    }

    let hwnd = {
        let fg = unsafe { GetForegroundWindow() };
        if fg != 0 {
            fg
        } else {
            unsafe { GetDesktopWindow() }
        }
    };
    let file_w: Vec<u16> = OsStr::new(path.as_os_str())
        .encode_wide()
        .chain(Some(0))
        .collect();
    let verb_w: Vec<u16> = OsStr::new(verb).encode_wide().chain(Some(0)).collect();
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_INVOKEIDLIST | SEE_MASK_NOASYNC,
        hwnd,
        lpVerb: verb_w.as_ptr(),
        lpFile: file_w.as_ptr(),
        lpParameters: ptr::null(),
        lpDirectory: ptr::null(),
        nShow: SW_SHOW,
        hInstApp: 0,
        lpIDList: ptr::null_mut(),
        lpClass: ptr::null(),
        hkeyClass: 0,
        dwHotKey: 0,
        hIconOrMonitor: 0,
        hProcess: 0,
    };
    let ok = unsafe { ShellExecuteExW(&mut info) };
    if ok == 0 {
        let err = unsafe { GetLastError() };
        return Err(format!(
            "ShellExecuteExW({verb}) failed for {} GetLastError={err}",
            path.display()
        ));
    }
    Ok(())
}

#[cfg(windows)]
fn canonicalize_shell_path_variants(path: &Path) -> Vec<PathBuf> {
    use std::ffi::{OsStr, OsString};
    use std::os::windows::ffi::{OsStrExt, OsStringExt};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetFullPathNameW(
            lpFileName: *const u16,
            nBufferLength: u32,
            lpBuffer: *mut u16,
            lpFilePart: *mut *mut u16,
        ) -> u32;
    }

    let wide: Vec<u16> = OsStr::new(path.as_os_str())
        .encode_wide()
        .chain(Some(0))
        .collect();
    let mut buf = vec![0u16; 1024];
    let n = unsafe {
        GetFullPathNameW(
            wide.as_ptr(),
            buf.len() as u32,
            buf.as_mut_ptr(),
            std::ptr::null_mut(),
        )
    };
    let abs = if n > 0 && (n as usize) < buf.len() {
        PathBuf::from(OsString::from_wide(&buf[..n as usize]))
    } else if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map(|c| c.join(path))
            .unwrap_or_else(|_| path.to_path_buf())
    };

    let meta = std::fs::metadata(&abs).ok();
    let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
    let is_file = meta.as_ref().map(|m| m.is_file()).unwrap_or(false);
    let s = abs.to_string_lossy().replace('/', "\\");

    // Drive root? e.g. "C:" or "C:\"
    let drive_root = {
        let b = s.as_bytes();
        (b.len() == 2 && b[1] == b':')
            || (b.len() == 3 && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/'))
    };

    let mut out: Vec<PathBuf> = Vec::new();
    let push_unique = |v: &mut Vec<PathBuf>, p: PathBuf| {
        if !v.iter().any(|x| x == &p) {
            v.push(p);
        }
    };

    if drive_root {
        // Explorer expects "C:\"
        let root = if s.len() >= 2 {
            format!("{}:\\", &s[..1])
        } else {
            s.clone()
        };
        push_unique(&mut out, PathBuf::from(root));
    } else if is_file {
        // Files: never trailing '\'
        let trimmed = s.trim_end_matches(['\\', '/']).to_string();
        push_unique(&mut out, PathBuf::from(trimmed));
    } else if is_dir {
        // Directories: try without trailing '\' first, then with.
        let trimmed = s.trim_end_matches(['\\', '/']).to_string();
        push_unique(&mut out, PathBuf::from(&trimmed));
        push_unique(&mut out, PathBuf::from(format!("{trimmed}\\")));
    } else {
        // Unknown — try as-is, trimmed, and with '\'
        push_unique(&mut out, PathBuf::from(&s));
        let trimmed = s.trim_end_matches(['\\', '/']).to_string();
        push_unique(&mut out, PathBuf::from(&trimmed));
        push_unique(&mut out, PathBuf::from(format!("{trimmed}\\")));
    }
    out
}

#[cfg(windows)]
fn pump_messages_briefly_ms(ms: u64) {
    use std::time::{Duration, Instant};

    #[repr(C)]
    struct POINT {
        x: i32,
        y: i32,
    }
    #[repr(C)]
    struct MSG {
        hwnd: isize,
        message: u32,
        wParam: usize,
        lParam: isize,
        time: u32,
        pt: POINT,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn PeekMessageW(
            lpMsg: *mut MSG,
            hWnd: isize,
            wMsgFilterMin: u32,
            wMsgFilterMax: u32,
            wRemoveMsg: u32,
        ) -> i32;
        fn TranslateMessage(lpMsg: *const MSG) -> i32;
        fn DispatchMessageW(lpMsg: *const MSG) -> isize;
        fn MsgWaitForMultipleObjects(
            nCount: u32,
            pHandles: *const isize,
            bWaitAll: i32,
            dwMilliseconds: u32,
            dwWakeMask: u32,
        ) -> u32;
    }
    const QS_ALLINPUT: u32 = 0x04FF;
    const PM_REMOVE: u32 = 0x0001;
    const WAIT_TIMEOUT: u32 = 0x0000_0102;

    let deadline = Instant::now() + Duration::from_millis(ms);
    unsafe {
        while Instant::now() < deadline {
            let mut msg: MSG = std::mem::zeroed();
            while PeekMessageW(&mut msg, 0, 0, 0, PM_REMOVE) != 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            let remain = deadline.saturating_duration_since(Instant::now());
            if remain.is_zero() {
                break;
            }
            let slice = remain.as_millis().min(20) as u32;
            let r = MsgWaitForMultipleObjects(0, std::ptr::null(), 0, slice, QS_ALLINPUT);
            if r == WAIT_TIMEOUT {
                // keep looping until deadline
            }
        }
    }
}

#[cfg(windows)]
fn shell_execute_properties_path(path: &Path, hwnd: isize) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[repr(C)]
    struct SHELLEXECUTEINFOW {
        cbSize: u32,
        fMask: u32,
        hwnd: isize,
        lpVerb: *const u16,
        lpFile: *const u16,
        lpParameters: *const u16,
        lpDirectory: *const u16,
        nShow: i32,
        hInstApp: isize,
        lpIDList: *mut u8,
        lpClass: *const u16,
        hkeyClass: isize,
        dwHotKey: u32,
        hIconOrMonitor: isize,
        hProcess: isize,
    }

    const SEE_MASK_INVOKEIDLIST: u32 = 0x0000_000C;
    const SEE_MASK_NOASYNC: u32 = 0x0000_0100;
    const SW_SHOW: i32 = 5;

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteExW(pExecInfo: *mut SHELLEXECUTEINFOW) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLastError() -> u32;
    }

    let file_w: Vec<u16> = OsStr::new(path.as_os_str())
        .encode_wide()
        .chain(Some(0))
        .collect();
    let verb_w: Vec<u16> = OsStr::new("properties")
        .encode_wide()
        .chain(Some(0))
        .collect();

    // CRITICAL: lpFile = path string, lpIDList = NULL (no manual PIDL).
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_INVOKEIDLIST | SEE_MASK_NOASYNC,
        hwnd,
        lpVerb: verb_w.as_ptr(),
        lpFile: file_w.as_ptr(),
        lpParameters: ptr::null(),
        lpDirectory: ptr::null(),
        nShow: SW_SHOW,
        hInstApp: 0,
        lpIDList: ptr::null_mut(),
        lpClass: ptr::null(),
        hkeyClass: 0,
        dwHotKey: 0,
        hIconOrMonitor: 0,
        hProcess: 0,
    };
    let ok = unsafe { ShellExecuteExW(&mut info) };
    if ok == 0 {
        let err = unsafe { GetLastError() };
        return Err(format!(
            "ShellExecuteExW(SEE_MASK_INVOKEIDLIST|NOASYNC, lpFile) failed for {} GetLastError={err}",
            path.display()
        ));
    }
    Ok(())
}

#[cfg(windows)]
fn rundll32_properties_fallback(path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let path_str = path.to_string_lossy().replace('"', "");
    // ShellExec_RunDLL: rundll32 shell32.dll,ShellExec_RunDLL properties <path>
    let status = std::process::Command::new("rundll32")
        .arg("shell32.dll,ShellExec_RunDLL")
        .arg("properties")
        .arg(path_str.as_str())
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| format!("rundll32 spawn failed: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!(
            "rundll32 ShellExec_RunDLL properties failed: {status}"
        ))
    }
}

#[cfg(windows)]
fn invoke_shell_properties_win(path: &Path) -> Result<(), String> {
    use std::ptr;

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const S_OK: i32 = 0;
    const S_FALSE: i32 = 1;
    const RPC_E_CHANGED_MODE: i32 = -2147417850;

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(pv: *mut u8, dw: u32) -> i32;
        fn CoUninitialize();
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetDesktopWindow() -> isize;
        fn GetForegroundWindow() -> isize;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLastError() -> u32;
    }

    let variants = canonicalize_shell_path_variants(path);
    if variants.is_empty() {
        return Err(format!("cannot canonicalize path: {}", path.display()));
    }

    unsafe {
        let hr_init = CoInitializeEx(ptr::null_mut(), COINIT_APARTMENTTHREADED);
        let need_uninit = hr_init == S_OK || hr_init == S_FALSE;
        if hr_init < 0 && hr_init != RPC_E_CHANGED_MODE {
            return Err(format!("CoInitializeEx failed: {hr_init:#x}"));
        }

        let desktop = GetDesktopWindow();
        let fg = GetForegroundWindow();
        let hwnd = if desktop != 0 {
            desktop
        } else if fg != 0 {
            fg
        } else {
            0
        };

        let mut last_err = String::new();
        let mut ok = false;

        // --- Primary: ShellExecuteExW path-string + SEE_MASK_INVOKEIDLIST|NOASYNC ---
        for cand in &variants {
            match shell_execute_properties_path(cand, hwnd) {
                Ok(()) => {
                    ok = true;
                    eprintln!(
                        "[invoke_shell_properties] ShellExecuteExW OK path={}",
                        cand.display()
                    );
                    break;
                }
                Err(e) => {
                    eprintln!("[invoke_shell_properties] {e}");
                    last_err = e;
                }
            }
        }

        // --- Secondary: rundll32 shell32 ShellExec_RunDLL properties ---
        if !ok {
            for cand in &variants {
                match rundll32_properties_fallback(cand) {
                    Ok(()) => {
                        ok = true;
                        eprintln!(
                            "[invoke_shell_properties] rundll32 OK path={}",
                            cand.display()
                        );
                        break;
                    }
                    Err(e) => {
                        eprintln!("[invoke_shell_properties] {e}");
                        last_err = e;
                    }
                }
            }
        }

        // Keep STA message pump briefly so the properties dialog can spawn.
        pump_messages_briefly_ms(120);

        if need_uninit {
            CoUninitialize();
        }

        if ok {
            Ok(())
        } else {
            let gle = GetLastError();
            Err(format!(
                "properties failed for {} ({last_err}; GetLastError={gle})",
                path.display()
            ))
        }
    }
}

#[cfg(windows)]
use std::sync::atomic::{AtomicI32, Ordering as AtomicOrdering};
#[cfg(windows)]
static SHELL_MENU_CHOSEN: AtomicI32 = AtomicI32::new(0);

#[cfg(windows)]
fn show_shell_context_menu_win(paths: &[PathBuf], x: i32, y: i32) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::ptr;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct GUID {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    type PIDLIST = *mut u8;

    #[repr(C)]
    struct CMINVOKECOMMANDINFO {
        cbSize: u32,
        fMask: u32,
        hwnd: isize,
        lpVerb: *const i8,
        lpParameters: *const i8,
        lpDirectory: *const i8,
        nShow: i32,
        dwHotKey: u32,
        hIcon: isize,
    }

    #[repr(C)]
    struct WNDCLASSEXW {
        cbSize: u32,
        style: u32,
        lpfnWndProc: Option<unsafe extern "system" fn(isize, u32, usize, isize) -> isize>,
        cbClsExtra: i32,
        cbWndExtra: i32,
        hInstance: isize,
        hIcon: isize,
        hCursor: isize,
        hbrBackground: isize,
        lpszMenuName: *const u16,
        lpszClassName: *const u16,
        hIconSm: isize,
    }

    const IID_ISHELL_FOLDER: GUID = GUID {
        data1: 0x0002_14E6,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    const IID_ICONTEXT_MENU: GUID = GUID {
        data1: 0x0002_14E4,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    // {000214F4-0000-0000-C000-000000000046}
    const IID_ICONTEXT_MENU2: GUID = GUID {
        data1: 0x0002_14F4,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    // {BCFCE0A0-EC17-11D0-8D10-00A0C90F2719}
    const IID_ICONTEXT_MENU3: GUID = GUID {
        data1: 0xBCFC_E0A0,
        data2: 0xEC17,
        data3: 0x11D0,
        data4: [0x8D, 0x10, 0x00, 0xA0, 0xC9, 0x0F, 0x27, 0x19],
    };

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const CMF_NORMAL: u32 = 0x0000_0000;
    const CMF_EXPLORE: u32 = 0x0000_0004;
    const CMF_CANRENAME: u32 = 0x0000_0010;
    const CMF_EXTENDEDVERBS: u32 = 0x0000_0100;
    const TPM_RETURNCMD: u32 = 0x0100;
    const WM_COMMAND: u32 = 0x0111;
    const WM_QUIT: u32 = 0x0012;
    const TPM_LEFTALIGN: u32 = 0x0000;
    const TPM_RIGHTBUTTON: u32 = 0x0002;
    const TPM_LEFTBUTTON: u32 = 0x0000;
    const SW_SHOWNORMAL: i32 = 1;
    const S_OK: i32 = 0;
    const S_FALSE: i32 = 1;
    const RPC_E_CHANGED_MODE: i32 = -2147417850;
    const HWND_MESSAGE: isize = -3; // (HWND)-3
    const WS_POPUP: u32 = 0x8000_0000;
    const WM_NULL: u32 = 0x0000;
    const WM_INITMENUPOPUP: u32 = 0x0117;
    const WM_DRAWITEM: u32 = 0x002B;
    const WM_MEASUREITEM: u32 = 0x002C;
    const WM_MENUCHAR: u32 = 0x0120;
    const GWLP_USERDATA: i32 = -21;

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(pv: *mut u8, dw: u32) -> i32;
        fn CoUninitialize();
        fn CoTaskMemFree(pv: *mut u8);
    }
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHParseDisplayName(
            pszName: *const u16,
            pbc: *mut u8,
            ppidl: *mut PIDLIST,
            sfgaoIn: u32,
            psfgaoOut: *mut u32,
        ) -> i32;
        fn SHBindToParent(
            pidl: PIDLIST,
            riid: *const GUID,
            ppv: *mut *mut u8,
            ppidlLast: *mut PIDLIST,
        ) -> i32;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn CreatePopupMenu() -> isize;
        fn DestroyMenu(h: isize) -> i32;
        fn TrackPopupMenu(
            hMenu: isize,
            uFlags: u32,
            x: i32,
            y: i32,
            nReserved: i32,
            hWnd: isize,
            prc: *const u8,
        ) -> u32;
        fn DefWindowProcW(h: isize, m: u32, w: usize, l: isize) -> isize;
        fn RegisterClassExW(c: *const WNDCLASSEXW) -> u16;
        fn CreateWindowExW(
            ex: u32,
            class: *const u16,
            name: *const u16,
            style: u32,
            x: i32,
            y: i32,
            w: i32,
            h: i32,
            parent: isize,
            menu: isize,
            inst: isize,
            param: *mut u8,
        ) -> isize;
        fn DestroyWindow(h: isize) -> i32;
        fn SetForegroundWindow(h: isize) -> i32;
        fn GetModuleHandleW(n: *const u16) -> isize;
        fn PostMessageW(h: isize, m: u32, w: usize, l: isize) -> i32;
        fn SetWindowLongPtrW(h: isize, idx: i32, val: isize) -> isize;
        fn GetWindowLongPtrW(h: isize, idx: i32) -> isize;
    }

    type ReleaseFn = unsafe extern "system" fn(*mut u8) -> u32;
    type GetUIObjectOfFn = unsafe extern "system" fn(
        *mut u8,
        isize,
        u32,
        *const PIDLIST,
        *const GUID,
        *mut u32,
        *mut *mut u8,
    ) -> i32;
    type QueryContextMenuFn = unsafe extern "system" fn(*mut u8, isize, u32, u32, u32, u32) -> i32;
    type InvokeCommandFn = unsafe extern "system" fn(*mut u8, *const CMINVOKECOMMANDINFO) -> i32;
    type QueryInterfaceFn = unsafe extern "system" fn(*mut u8, *const GUID, *mut *mut u8) -> i32;
    type HandleMenuMsgFn = unsafe extern "system" fn(*mut u8, u32, usize, isize) -> i32;
    type HandleMenuMsg2Fn =
        unsafe extern "system" fn(*mut u8, u32, usize, isize, *mut isize) -> i32;

    struct MenuHostData {
        /// IContextMenu2 or IContextMenu3 pointer (may be null).
        menu: *mut u8,
        is_v3: bool,
    }

    unsafe fn vtable(this: *mut u8) -> *const *const u8 {
        unsafe { *(this as *const *const *const u8) }
    }
    unsafe fn release(this: *mut u8) {
        unsafe {
            if this.is_null() {
                return;
            }
            let vt = vtable(this);
            let f: ReleaseFn = std::mem::transmute(*vt.add(2));
            f(this);
        }
    }

    unsafe extern "system" fn wnd_proc(h: isize, m: u32, w: usize, l: isize) -> isize {
        unsafe {
            if m == WM_COMMAND {
                SHELL_MENU_CHOSEN.store((w & 0xFFFF) as i32, AtomicOrdering::SeqCst);
                return 0;
            }
            if matches!(
                m,
                WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM | WM_MENUCHAR
            ) {
                let data = GetWindowLongPtrW(h, GWLP_USERDATA) as *mut MenuHostData;
                if !data.is_null() {
                    let host = &*data;
                    if !host.menu.is_null() {
                        let vt = vtable(host.menu);
                        if host.is_v3 {
                            let mut result: isize = 0;
                            let f: HandleMenuMsg2Fn = std::mem::transmute(*vt.add(7));
                            let hr = f(host.menu, m, w, l, &mut result);
                            if hr >= 0 {
                                return result;
                            }
                        } else {
                            let f: HandleMenuMsgFn = std::mem::transmute(*vt.add(6));
                            let hr = f(host.menu, m, w, l);
                            if hr >= 0 {
                                return 0;
                            }
                        }
                    }
                }
            }
            DefWindowProcW(h, m, w, l)
        }
    }

    fn to_wide(p: &Path) -> Vec<u16> {
        OsStr::new(p.as_os_str())
            .encode_wide()
            .chain(Some(0))
            .collect()
    }

    unsafe {
        let hr_init = CoInitializeEx(ptr::null_mut(), COINIT_APARTMENTTHREADED);
        let need_uninit = hr_init == S_OK || hr_init == S_FALSE;
        if hr_init < 0 && hr_init != RPC_E_CHANGED_MODE {
            return Err(format!("CoInitializeEx failed: {hr_init:#x}"));
        }

        let result = (|| -> Result<(), String> {
            // Message-only owner window so TrackPopupMenu has a valid hwnd
            // without touching the GPUI window / message loop.
            let class_name: Vec<u16> = OsStr::new("OwlCommanderShellCtxMenuHostICM3")
                .encode_wide()
                .chain(Some(0))
                .collect();
            let hinst = GetModuleHandleW(ptr::null());
            let wc = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: 0,
                lpfnWndProc: Some(wnd_proc),
                cbClsExtra: 0,
                cbWndExtra: 0,
                hInstance: hinst,
                hIcon: 0,
                hCursor: 0,
                hbrBackground: 0,
                lpszMenuName: ptr::null(),
                lpszClassName: class_name.as_ptr(),
                hIconSm: 0,
            };
            let _ = RegisterClassExW(&wc);
            // Message-only host (HWND_MESSAGE): works with TPM_RETURNCMD + HandleMenuMsg
            // forwarding; avoids focus-steal orphans after screenshot / Alt-Tab.
            let hwnd = CreateWindowExW(
                0,
                class_name.as_ptr(),
                class_name.as_ptr(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                0,
                hinst,
                ptr::null_mut(),
            );
            if hwnd == 0 {
                return Err("CreateWindowExW(message-only) failed".into());
            }

            let mut abs_pidls: Vec<PIDLIST> = Vec::new();
            for p in paths {
                let wide = to_wide(p);
                let mut pidl: PIDLIST = ptr::null_mut();
                let hr = SHParseDisplayName(
                    wide.as_ptr(),
                    ptr::null_mut(),
                    &mut pidl,
                    0,
                    ptr::null_mut(),
                );
                if hr < 0 || pidl.is_null() {
                    for q in &abs_pidls {
                        CoTaskMemFree(*q);
                    }
                    DestroyWindow(hwnd);
                    return Err(format!(
                        "SHParseDisplayName failed for {}: {hr:#x}",
                        p.display()
                    ));
                }
                abs_pidls.push(pidl);
            }

            let mut folder: *mut u8 = ptr::null_mut();
            let mut child0: PIDLIST = ptr::null_mut();
            let hr = SHBindToParent(abs_pidls[0], &IID_ISHELL_FOLDER, &mut folder, &mut child0);
            if hr < 0 || folder.is_null() || child0.is_null() {
                for q in &abs_pidls {
                    CoTaskMemFree(*q);
                }
                DestroyWindow(hwnd);
                return Err(format!("SHBindToParent failed: {hr:#x}"));
            }

            let mut children: Vec<PIDLIST> = Vec::with_capacity(abs_pidls.len());
            children.push(child0);
            for abs in abs_pidls.iter().skip(1) {
                let mut f2: *mut u8 = ptr::null_mut();
                let mut ch: PIDLIST = ptr::null_mut();
                let hr2 = SHBindToParent(*abs, &IID_ISHELL_FOLDER, &mut f2, &mut ch);
                if hr2 >= 0 && !ch.is_null() {
                    children.push(ch);
                }
                if !f2.is_null() {
                    release(f2);
                }
            }

            let mut menu_obj: *mut u8 = ptr::null_mut();
            let vt_folder = vtable(folder);
            // IShellFolder: QueryInterface=0 AddRef=1 Release=2 ParseDisplayName=3
            // EnumObjects=4 BindToObject=5 BindToStorage=6 CompareIDs=7 CreateViewObject=8
            // GetAttributesOf=9 GetUIObjectOf=10
            let get_ui: GetUIObjectOfFn = std::mem::transmute(*vt_folder.add(10));
            // Owner hwnd for GetUIObjectOf: NULL — HWND_MESSAGE breaks many verbs later.
            let hr = get_ui(
                folder,
                0,
                children.len() as u32,
                children.as_ptr(),
                &IID_ICONTEXT_MENU,
                ptr::null_mut(),
                &mut menu_obj,
            );
            if hr < 0 || menu_obj.is_null() {
                release(folder);
                for q in &abs_pidls {
                    CoTaskMemFree(*q);
                }
                DestroyWindow(hwnd);
                return Err(format!("GetUIObjectOf(IContextMenu) failed: {hr:#x}"));
            }

            // Prefer IContextMenu3, else IContextMenu2 — needed so owner-draw /
            // shell extension submenus (e.g. "Grant access") initialize correctly.
            let mut handler: *mut u8 = ptr::null_mut();
            let mut is_v3 = false;
            {
                let qi: QueryInterfaceFn = std::mem::transmute(*vtable(menu_obj).add(0));
                let mut menu3: *mut u8 = ptr::null_mut();
                if qi(menu_obj, &IID_ICONTEXT_MENU3, &mut menu3) >= 0 && !menu3.is_null() {
                    handler = menu3;
                    is_v3 = true;
                } else {
                    let mut menu2: *mut u8 = ptr::null_mut();
                    if qi(menu_obj, &IID_ICONTEXT_MENU2, &mut menu2) >= 0 && !menu2.is_null() {
                        handler = menu2;
                        is_v3 = false;
                    }
                }
            }
            let host_data = Box::new(MenuHostData {
                menu: handler,
                is_v3,
            });
            let host_ptr = Box::into_raw(host_data);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, host_ptr as isize);

            let hmenu = CreatePopupMenu();
            if hmenu == 0 {
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                let _ = Box::from_raw(host_ptr);
                if !handler.is_null() {
                    release(handler);
                }
                release(menu_obj);
                release(folder);
                for q in &abs_pidls {
                    CoTaskMemFree(*q);
                }
                DestroyWindow(hwnd);
                return Err("CreatePopupMenu failed".into());
            }

            let vt_menu = vtable(menu_obj);
            let qcm: QueryContextMenuFn = std::mem::transmute(*vt_menu.add(3));
            // Stable flags every time: CMF_NORMAL | CMF_EXPLORE | CMF_CANRENAME only.
            // CMF_EXTENDEDVERBS solely when VK_SHIFT is down *at QueryContextMenu time*
            // (same for files and folders) — keeps consecutive right-clicks consistent.
            let mut cmf = CMF_NORMAL | CMF_EXPLORE | CMF_CANRENAME;
            #[link(name = "user32")]
            unsafe extern "system" {
                fn GetKeyState(vk: i32) -> i16;
            }
            const VK_SHIFT: i32 = 0x10;
            if GetKeyState(VK_SHIFT) < 0 {
                cmf |= CMF_EXTENDEDVERBS;
            }
            let hr = qcm(menu_obj, hmenu, 0, 1, 0x7FFF, cmf);
            if hr < 0 {
                DestroyMenu(hmenu);
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                let _ = Box::from_raw(host_ptr);
                if !handler.is_null() {
                    release(handler);
                }
                release(menu_obj);
                release(folder);
                for q in &abs_pidls {
                    CoTaskMemFree(*q);
                }
                DestroyWindow(hwnd);
                return Err(format!("QueryContextMenu failed: {hr:#x}"));
            }

            // Required so the popup dismisses correctly when clicking outside.
            SetForegroundWindow(hwnd);

            // Explorer pattern: TPM_RETURNCMD so the menu always ends and returns cmd
            // (outside click / Alt-Tab / screenshot → 0). Cascading still works via
            // WndProc HandleMenuMsg during TrackPopupMenu's internal loop.
            let chosen_cmd = TrackPopupMenu(
                hmenu,
                TPM_RETURNCMD | TPM_LEFTALIGN | TPM_RIGHTBUTTON | TPM_LEFTBUTTON,
                x,
                y,
                0,
                hwnd,
                ptr::null(),
            );
            PostMessageW(hwnd, WM_NULL, 0, 0);

            if chosen_cmd > 0 {
                // idCmdFirst was 1 → MAKEINTRESOURCEA(chosen_cmd - 1).
                // Plain CMINVOKECOMMANDINFO only — never CMIC_MASK_UNICODE with null lpVerbW.
                // Prefer sync invoke (no ASYNCOK): ASYNC + early COM free -> "properties unknown".
                // Invoke hwnd: GetForegroundWindow / GetDesktopWindow / 0 (never HWND_MESSAGE).
                #[link(name = "user32")]
                unsafe extern "system" {
                    fn GetForegroundWindow() -> isize;
                    fn GetDesktopWindow() -> isize;
                }
                const CMIC_MASK_ASYNCOK: u32 = 0x0010_0000;
                let fg = GetForegroundWindow();
                let desk = GetDesktopWindow();
                let invoke_hwnd = if fg != 0 && fg != hwnd {
                    fg
                } else if desk != 0 {
                    desk
                } else {
                    0
                };
                // MAKEINTRESOURCEA: (LPSTR)(ULONG_PTR)(WORD)(id)
                let verb = ((chosen_cmd as u32).wrapping_sub(1) as u16 as usize) as *const i8;
                let invoke_a: InvokeCommandFn = std::mem::transmute(*vt_menu.add(4));
                // Invoke WHILE menu_obj is still alive (before DestroyMenu / Release).
                // Try sync first (critical for properties), then ASYNCOK fallback.
                let info_sync = CMINVOKECOMMANDINFO {
                    cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
                    fMask: 0,
                    hwnd: invoke_hwnd,
                    lpVerb: verb,
                    lpParameters: ptr::null(),
                    lpDirectory: ptr::null(),
                    nShow: SW_SHOWNORMAL,
                    dwHotKey: 0,
                    hIcon: 0,
                };
                let hr2 = invoke_a(menu_obj, &info_sync);
                if hr2 < 0 {
                    let info_b = CMINVOKECOMMANDINFO {
                        cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
                        fMask: 0,
                        hwnd: 0,
                        lpVerb: verb,
                        lpParameters: ptr::null(),
                        lpDirectory: ptr::null(),
                        nShow: SW_SHOWNORMAL,
                        dwHotKey: 0,
                        hIcon: 0,
                    };
                    let hr3 = invoke_a(menu_obj, &info_b);
                    if hr3 < 0 {
                        let info_c = CMINVOKECOMMANDINFO {
                            cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
                            fMask: CMIC_MASK_ASYNCOK,
                            hwnd: invoke_hwnd,
                            lpVerb: verb,
                            lpParameters: ptr::null(),
                            lpDirectory: ptr::null(),
                            nShow: SW_SHOWNORMAL,
                            dwHotKey: 0,
                            hIcon: 0,
                        };
                        let hr4 = invoke_a(menu_obj, &info_c);
                        if hr4 < 0 {
                            eprintln!(
                                "[win_shell_menu] InvokeCommand failed: {hr2:#x}/{hr3:#x}/{hr4:#x} cmd={chosen_cmd}"
                            );
                        }
                    }
                }
                // Brief pump so modal dialogs (properties) can spawn before COM release.
                pump_messages_briefly_ms(100);
            }

            DestroyMenu(hmenu);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            let _ = Box::from_raw(host_ptr);
            if !handler.is_null() {
                release(handler);
            }
            release(menu_obj);
            release(folder);
            for q in &abs_pidls {
                CoTaskMemFree(*q);
            }
            DestroyWindow(hwnd);
            Ok(())
        })();

        if need_uninit {
            CoUninitialize();
        }
        result
    }
}

#[cfg(windows)]
fn show_shell_background_menu_win(dir: &Path, x: i32, y: i32) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct GUID {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    type PIDLIST = *mut u8;

    #[repr(C)]
    struct CMINVOKECOMMANDINFO {
        cbSize: u32,
        fMask: u32,
        hwnd: isize,
        lpVerb: *const i8,
        lpParameters: *const i8,
        lpDirectory: *const i8,
        nShow: i32,
        dwHotKey: u32,
        hIcon: isize,
    }

    #[repr(C)]
    struct WNDCLASSEXW {
        cbSize: u32,
        style: u32,
        lpfnWndProc: Option<unsafe extern "system" fn(isize, u32, usize, isize) -> isize>,
        cbClsExtra: i32,
        cbWndExtra: i32,
        hInstance: isize,
        hIcon: isize,
        hCursor: isize,
        hbrBackground: isize,
        lpszMenuName: *const u16,
        lpszClassName: *const u16,
        hIconSm: isize,
    }

    const IID_ISHELL_FOLDER: GUID = GUID {
        data1: 0x0002_14E6,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    const IID_ICONTEXT_MENU: GUID = GUID {
        data1: 0x0002_14E4,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    const IID_ICONTEXT_MENU2: GUID = GUID {
        data1: 0x0002_14F4,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };
    const IID_ICONTEXT_MENU3: GUID = GUID {
        data1: 0xBCFC_E0A0,
        data2: 0xEC17,
        data3: 0x11D0,
        data4: [0x8D, 0x10, 0x00, 0xA0, 0xC9, 0x0F, 0x27, 0x19],
    };

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const CMF_NORMAL: u32 = 0x0000_0000;
    const CMF_EXPLORE: u32 = 0x0000_0004;
    const CMF_CANRENAME: u32 = 0x0000_0010;
    const CMF_EXTENDEDVERBS: u32 = 0x0000_0100;
    const TPM_RETURNCMD: u32 = 0x0100;
    const WM_COMMAND: u32 = 0x0111;
    const WM_QUIT: u32 = 0x0012;
    const TPM_LEFTALIGN: u32 = 0x0000;
    const TPM_RIGHTBUTTON: u32 = 0x0002;
    const TPM_LEFTBUTTON: u32 = 0x0000;
    const SW_SHOWNORMAL: i32 = 1;
    const S_OK: i32 = 0;
    const S_FALSE: i32 = 1;
    const RPC_E_CHANGED_MODE: i32 = -2147417850;
    const HWND_MESSAGE: isize = -3;
    const WS_POPUP: u32 = 0x8000_0000;
    const WM_NULL: u32 = 0x0000;
    const WM_INITMENUPOPUP: u32 = 0x0117;
    const WM_DRAWITEM: u32 = 0x002B;
    const WM_MEASUREITEM: u32 = 0x002C;
    const WM_MENUCHAR: u32 = 0x0120;
    const GWLP_USERDATA: i32 = -21;

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(pv: *mut u8, dw: u32) -> i32;
        fn CoUninitialize();
        fn CoTaskMemFree(pv: *mut u8);
    }
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHParseDisplayName(
            pszName: *const u16,
            pbc: *mut u8,
            ppidl: *mut PIDLIST,
            sfgaoIn: u32,
            psfgaoOut: *mut u32,
        ) -> i32;
        fn SHBindToParent(
            pidl: PIDLIST,
            riid: *const GUID,
            ppv: *mut *mut u8,
            ppidlLast: *mut PIDLIST,
        ) -> i32;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn CreatePopupMenu() -> isize;
        fn DestroyMenu(h: isize) -> i32;
        fn TrackPopupMenu(
            hMenu: isize,
            uFlags: u32,
            x: i32,
            y: i32,
            nReserved: i32,
            hWnd: isize,
            prc: *const u8,
        ) -> u32;
        fn DefWindowProcW(h: isize, m: u32, w: usize, l: isize) -> isize;
        fn RegisterClassExW(c: *const WNDCLASSEXW) -> u16;
        fn CreateWindowExW(
            ex: u32,
            class: *const u16,
            name: *const u16,
            style: u32,
            x: i32,
            y: i32,
            w: i32,
            h: i32,
            parent: isize,
            menu: isize,
            inst: isize,
            param: *mut u8,
        ) -> isize;
        fn DestroyWindow(h: isize) -> i32;
        fn SetForegroundWindow(h: isize) -> i32;
        fn GetModuleHandleW(n: *const u16) -> isize;
        fn PostMessageW(h: isize, m: u32, w: usize, l: isize) -> i32;
        fn SetWindowLongPtrW(h: isize, idx: i32, val: isize) -> isize;
        fn GetWindowLongPtrW(h: isize, idx: i32) -> isize;
    }

    type ReleaseFn = unsafe extern "system" fn(*mut u8) -> u32;
    type BindToObjectFn =
        unsafe extern "system" fn(*mut u8, PIDLIST, *mut u8, *const GUID, *mut *mut u8) -> i32;
    type CreateViewObjectFn =
        unsafe extern "system" fn(*mut u8, isize, *const GUID, *mut *mut u8) -> i32;
    type QueryContextMenuFn = unsafe extern "system" fn(*mut u8, isize, u32, u32, u32, u32) -> i32;
    type InvokeCommandFn = unsafe extern "system" fn(*mut u8, *const CMINVOKECOMMANDINFO) -> i32;
    type QueryInterfaceFn = unsafe extern "system" fn(*mut u8, *const GUID, *mut *mut u8) -> i32;
    type HandleMenuMsgFn = unsafe extern "system" fn(*mut u8, u32, usize, isize) -> i32;
    type HandleMenuMsg2Fn =
        unsafe extern "system" fn(*mut u8, u32, usize, isize, *mut isize) -> i32;

    struct MenuHostData {
        menu: *mut u8,
        is_v3: bool,
    }

    unsafe fn vtable(this: *mut u8) -> *const *const u8 {
        unsafe { *(this as *const *const *const u8) }
    }
    unsafe fn release(this: *mut u8) {
        unsafe {
            if this.is_null() {
                return;
            }
            let vt = vtable(this);
            let f: ReleaseFn = std::mem::transmute(*vt.add(2));
            f(this);
        }
    }

    unsafe extern "system" fn wnd_proc(h: isize, m: u32, w: usize, l: isize) -> isize {
        unsafe {
            if m == WM_COMMAND {
                SHELL_MENU_CHOSEN.store((w & 0xFFFF) as i32, AtomicOrdering::SeqCst);
                return 0;
            }
            if matches!(
                m,
                WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM | WM_MENUCHAR
            ) {
                let data = GetWindowLongPtrW(h, GWLP_USERDATA) as *mut MenuHostData;
                if !data.is_null() {
                    let host = &*data;
                    if !host.menu.is_null() {
                        let vt = vtable(host.menu);
                        if host.is_v3 {
                            let mut result: isize = 0;
                            let f: HandleMenuMsg2Fn = std::mem::transmute(*vt.add(7));
                            let hr = f(host.menu, m, w, l, &mut result);
                            if hr >= 0 {
                                return result;
                            }
                        } else {
                            let f: HandleMenuMsgFn = std::mem::transmute(*vt.add(6));
                            let hr = f(host.menu, m, w, l);
                            if hr >= 0 {
                                return 0;
                            }
                        }
                    }
                }
            }
            DefWindowProcW(h, m, w, l)
        }
    }

    fn to_wide(p: &Path) -> Vec<u16> {
        OsStr::new(p.as_os_str())
            .encode_wide()
            .chain(Some(0))
            .collect()
    }

    unsafe {
        let hr_init = CoInitializeEx(ptr::null_mut(), COINIT_APARTMENTTHREADED);
        let need_uninit = hr_init == S_OK || hr_init == S_FALSE;
        if hr_init < 0 && hr_init != RPC_E_CHANGED_MODE {
            return Err(format!("CoInitializeEx failed: {hr_init:#x}"));
        }

        let result = (|| -> Result<(), String> {
            let class_name: Vec<u16> = OsStr::new("OwlCommanderShellBgMenuHostICM3")
                .encode_wide()
                .chain(Some(0))
                .collect();
            let hinst = GetModuleHandleW(ptr::null());
            let wc = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: 0,
                lpfnWndProc: Some(wnd_proc),
                cbClsExtra: 0,
                cbWndExtra: 0,
                hInstance: hinst,
                hIcon: 0,
                hCursor: 0,
                hbrBackground: 0,
                lpszMenuName: ptr::null(),
                lpszClassName: class_name.as_ptr(),
                hIconSm: 0,
            };
            let _ = RegisterClassExW(&wc);
            // Message-only host (HWND_MESSAGE): works with TPM_RETURNCMD + HandleMenuMsg
            // forwarding; avoids focus-steal orphans after screenshot / Alt-Tab.
            let hwnd = CreateWindowExW(
                0,
                class_name.as_ptr(),
                class_name.as_ptr(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                0,
                hinst,
                ptr::null_mut(),
            );
            if hwnd == 0 {
                return Err("CreateWindowExW(message-only) failed".into());
            }

            let wide = to_wide(dir);
            let mut abs_pidl: PIDLIST = ptr::null_mut();
            let hr = SHParseDisplayName(
                wide.as_ptr(),
                ptr::null_mut(),
                &mut abs_pidl,
                0,
                ptr::null_mut(),
            );
            if hr < 0 || abs_pidl.is_null() {
                DestroyWindow(hwnd);
                return Err(format!(
                    "SHParseDisplayName failed for {}: {hr:#x}",
                    dir.display()
                ));
            }

            // Parent folder + relative child PIDL for `dir`.
            let mut parent_folder: *mut u8 = ptr::null_mut();
            let mut child: PIDLIST = ptr::null_mut();
            let hr = SHBindToParent(abs_pidl, &IID_ISHELL_FOLDER, &mut parent_folder, &mut child);
            if hr < 0 || parent_folder.is_null() || child.is_null() {
                CoTaskMemFree(abs_pidl);
                DestroyWindow(hwnd);
                return Err(format!("SHBindToParent failed: {hr:#x}"));
            }

            // BindToObject → IShellFolder for the directory itself.
            let mut folder: *mut u8 = ptr::null_mut();
            let vt_parent = vtable(parent_folder);
            // BindToObject = vtable index 5
            let bind: BindToObjectFn = std::mem::transmute(*vt_parent.add(5));
            let hr = bind(
                parent_folder,
                child,
                ptr::null_mut(),
                &IID_ISHELL_FOLDER,
                &mut folder,
            );
            release(parent_folder);
            if hr < 0 || folder.is_null() {
                CoTaskMemFree(abs_pidl);
                DestroyWindow(hwnd);
                return Err(format!("BindToObject(IShellFolder) failed: {hr:#x}"));
            }

            // CreateViewObject → IContextMenu (folder background).
            let mut menu_obj: *mut u8 = ptr::null_mut();
            let vt_folder = vtable(folder);
            // CreateViewObject = vtable index 8
            let create_view: CreateViewObjectFn = std::mem::transmute(*vt_folder.add(8));
            // Owner hwnd for CreateViewObject: NULL — not HWND_MESSAGE.
            let hr = create_view(folder, 0, &IID_ICONTEXT_MENU, &mut menu_obj);
            if hr < 0 || menu_obj.is_null() {
                release(folder);
                CoTaskMemFree(abs_pidl);
                DestroyWindow(hwnd);
                return Err(format!("CreateViewObject(IContextMenu) failed: {hr:#x}"));
            }

            let mut handler: *mut u8 = ptr::null_mut();
            let mut is_v3 = false;
            {
                let qi: QueryInterfaceFn = std::mem::transmute(*vtable(menu_obj).add(0));
                let mut menu3: *mut u8 = ptr::null_mut();
                if qi(menu_obj, &IID_ICONTEXT_MENU3, &mut menu3) >= 0 && !menu3.is_null() {
                    handler = menu3;
                    is_v3 = true;
                } else {
                    let mut menu2: *mut u8 = ptr::null_mut();
                    if qi(menu_obj, &IID_ICONTEXT_MENU2, &mut menu2) >= 0 && !menu2.is_null() {
                        handler = menu2;
                        is_v3 = false;
                    }
                }
            }
            let host_data = Box::new(MenuHostData {
                menu: handler,
                is_v3,
            });
            let host_ptr = Box::into_raw(host_data);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, host_ptr as isize);

            let hmenu = CreatePopupMenu();
            if hmenu == 0 {
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                let _ = Box::from_raw(host_ptr);
                if !handler.is_null() {
                    release(handler);
                }
                release(menu_obj);
                release(folder);
                CoTaskMemFree(abs_pidl);
                DestroyWindow(hwnd);
                return Err("CreatePopupMenu failed".into());
            }

            let vt_menu = vtable(menu_obj);
            let qcm: QueryContextMenuFn = std::mem::transmute(*vt_menu.add(3));
            // Stable flags every time: CMF_NORMAL | CMF_EXPLORE | CMF_CANRENAME only.
            // CMF_EXTENDEDVERBS solely when VK_SHIFT is down *at QueryContextMenu time*
            // (same for files and folders) — keeps consecutive right-clicks consistent.
            let mut cmf = CMF_NORMAL | CMF_EXPLORE | CMF_CANRENAME;
            #[link(name = "user32")]
            unsafe extern "system" {
                fn GetKeyState(vk: i32) -> i16;
            }
            const VK_SHIFT: i32 = 0x10;
            if GetKeyState(VK_SHIFT) < 0 {
                cmf |= CMF_EXTENDEDVERBS;
            }
            let hr = qcm(menu_obj, hmenu, 0, 1, 0x7FFF, cmf);
            if hr < 0 {
                DestroyMenu(hmenu);
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                let _ = Box::from_raw(host_ptr);
                if !handler.is_null() {
                    release(handler);
                }
                release(menu_obj);
                release(folder);
                CoTaskMemFree(abs_pidl);
                DestroyWindow(hwnd);
                return Err(format!("QueryContextMenu failed: {hr:#x}"));
            }

            SetForegroundWindow(hwnd);
            // Explorer pattern: TPM_RETURNCMD — always dismisses; outside click returns 0.
            let chosen_cmd = TrackPopupMenu(
                hmenu,
                TPM_RETURNCMD | TPM_LEFTALIGN | TPM_RIGHTBUTTON | TPM_LEFTBUTTON,
                x,
                y,
                0,
                hwnd,
                ptr::null(),
            );
            PostMessageW(hwnd, WM_NULL, 0, 0);
            if chosen_cmd > 0 {
                // idCmdFirst was 1 → MAKEINTRESOURCEA(chosen_cmd - 1).
                // Prefer sync invoke (no ASYNCOK) — same as file context menu.
                #[link(name = "user32")]
                unsafe extern "system" {
                    fn GetForegroundWindow() -> isize;
                    fn GetDesktopWindow() -> isize;
                }
                const CMIC_MASK_ASYNCOK: u32 = 0x0010_0000;
                let fg = GetForegroundWindow();
                let desk = GetDesktopWindow();
                let invoke_hwnd = if fg != 0 && fg != hwnd {
                    fg
                } else if desk != 0 {
                    desk
                } else {
                    0
                };
                let verb = ((chosen_cmd as u32).wrapping_sub(1) as u16 as usize) as *const i8;
                let invoke_a: InvokeCommandFn = std::mem::transmute(*vt_menu.add(4));
                let info_sync = CMINVOKECOMMANDINFO {
                    cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
                    fMask: 0,
                    hwnd: invoke_hwnd,
                    lpVerb: verb,
                    lpParameters: ptr::null(),
                    lpDirectory: ptr::null(),
                    nShow: SW_SHOWNORMAL,
                    dwHotKey: 0,
                    hIcon: 0,
                };
                let hr2 = invoke_a(menu_obj, &info_sync);
                if hr2 < 0 {
                    let info_b = CMINVOKECOMMANDINFO {
                        cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
                        fMask: 0,
                        hwnd: 0,
                        lpVerb: verb,
                        lpParameters: ptr::null(),
                        lpDirectory: ptr::null(),
                        nShow: SW_SHOWNORMAL,
                        dwHotKey: 0,
                        hIcon: 0,
                    };
                    let hr3 = invoke_a(menu_obj, &info_b);
                    if hr3 < 0 {
                        let info_c = CMINVOKECOMMANDINFO {
                            cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
                            fMask: CMIC_MASK_ASYNCOK,
                            hwnd: invoke_hwnd,
                            lpVerb: verb,
                            lpParameters: ptr::null(),
                            lpDirectory: ptr::null(),
                            nShow: SW_SHOWNORMAL,
                            dwHotKey: 0,
                            hIcon: 0,
                        };
                        let hr4 = invoke_a(menu_obj, &info_c);
                        if hr4 < 0 {
                            eprintln!(
                                "[win_shell_menu] bg InvokeCommand failed: {hr2:#x}/{hr3:#x}/{hr4:#x} cmd={chosen_cmd}"
                            );
                        }
                    }
                }
                pump_messages_briefly_ms(100);
            }

            DestroyMenu(hmenu);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            let _ = Box::from_raw(host_ptr);
            if !handler.is_null() {
                release(handler);
            }
            release(menu_obj);
            release(folder);
            CoTaskMemFree(abs_pidl);
            DestroyWindow(hwnd);
            Ok(())
        })();

        if need_uninit {
            CoUninitialize();
        }
        result
    }
}
