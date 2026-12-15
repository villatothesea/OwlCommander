//! Windows Shell integration:
//! - Explorer-delegated detached launch (`IShellWindows` -> `SWC_DESKTOP` ->
//!   `IServiceProvider` -> `IShellBrowser` -> `IShellView` -> `IShellFolderViewDual`
//!   -> `IShellDispatch2::ShellExecute`) so launched apps are parented to
//!   `explorer.exe` with zero job/handle inheritance, falling back to detached
//!   process launch (`DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP`).
//! - Authentic "Open with" enumeration & invocation via `SHAssocEnumHandlers`,
//!   `IApplicationAssociationRegistration::QueryCurrentDefault`, `IObjectWithProgID`,
//!   `ExtractIconExW`, and `IAssocHandler::Invoke` / `MakeDefault` on isolated STA threads.
//! - Reveal in Explorer, Properties dialog, Terminal launch, Removable drive Eject,
//!   Windows `AppsUseLightTheme` detection, OS clipboard interop, and HWND icon branding.
#![allow(unsafe_code, non_snake_case)]

use crate::fs_provider::{local_path_string, normalize_local_path};
use crate::protocol::OpenWithAppDto;
use crate::win_icon::hicon_to_png_data_uri;
use anyhow::{Context as _, Result, bail};
use std::ffi::{OsStr, c_void};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, KEY_READ, REG_VALUE_TYPE, RegCloseKey, RegOpenKeyExW, RegQueryValueExW,
};
use windows::Win32::UI::Shell::{
    SEE_MASK_INVOKEIDLIST, SHELLEXECUTEINFOW, ShellExecuteExW, ShellExecuteW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    ASFW_ANY, AllowSetForegroundWindow, EnumWindows, GCLP_HICON, GCLP_HICONSM, GetWindowTextW,
    ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_DEFAULTSIZE, LR_LOADFROMFILE, LoadImageW, SW_SHOWNORMAL,
    SendMessageW, SetClassLongPtrW, WM_SETICON,
};
use windows::core::PCWSTR;
use windows_core::{BOOL, GUID};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DETACHED_PROCESS: u32 = 0x0000_0008;
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;

const CLSCTX_INPROC_SERVER: u32 = 0x1;
const CLSCTX_LOCAL_SERVER: u32 = 0x4;
const ASSOC_FILTER_RECOMMENDED: u32 = 1;
const AT_FILEEXTENSION: u32 = 0;
const AL_EFFECTIVE: u32 = 1;
const SWC_DESKTOP: i32 = 8;
const SWFO_NEEDDISPATCH: i32 = 1;
const SVGIO_BACKGROUND: u32 = 0;
const VT_EMPTY: u16 = 0;
const VT_I4: u16 = 3;
const VT_BSTR: u16 = 8;

const CLSID_SHELL_WINDOWS: GUID = GUID::from_u128(0x9ba05972_f6a8_11cf_a442_00a0c90a8f39);
const IID_ISHELL_WINDOWS: GUID = GUID::from_u128(0x85cb6900_4d95_11cf_960c_0080c7f4ee85);
const IID_ISERVICE_PROVIDER: GUID = GUID::from_u128(0x6d5140c1_7436_11ce_8034_00aa006009fa);
const SID_STOP_LEVEL_BROWSER: GUID = GUID::from_u128(0x4c96be40_915c_11cf_99d3_00aa004ae837);
const IID_ISHELL_BROWSER: GUID = GUID::from_u128(0x000214e2_0000_0000_c000_000000000046);
const IID_IDISPATCH: GUID = GUID::from_u128(0x00020400_0000_0000_c000_000000000046);
const IID_ISHELL_FOLDER_VIEW_DUAL: GUID = GUID::from_u128(0xe7a1af80_4d96_11cf_960c_0080c7f4ee85);
const IID_ISHELL_DISPATCH2: GUID = GUID::from_u128(0xa4c6892c_3ba9_11d2_9dea_00c04fb16162);

const IID_IOBJECT_WITH_PROGID: GUID = GUID::from_u128(0x71e560fb_ee24_4ebd_af46_30e10f1f5e85);
const CLSID_ASSOC_REGISTRATION: GUID = GUID::from_u128(0x591209c7_767b_42b2_9fba_44ee4615f2c7);
const IID_ASSOC_REGISTRATION: GUID = GUID::from_u128(0x4e530b0a_e611_4c77_a2ac_9031d0222813);
const IID_ISHELL_ITEM: GUID = GUID::from_u128(0x43826d1e_e718_42ee_bc55_a1e261c37bfe);
const IID_ISHELL_FOLDER: GUID = GUID::from_u128(0x000214e6_0000_0000_c000_000000000046);
const IID_ICONTEXT_MENU: GUID = GUID::from_u128(0x000214e4_0000_0000_c000_000000000046);
const IID_ICONTEXT_MENU2: GUID = GUID::from_u128(0x000214f4_0000_0000_c000_000000000046);
const IID_ICONTEXT_MENU3: GUID = GUID::from_u128(0xbcfce0a0_ec17_11d0_8d10_00a0c90f2719);
const IID_IDATA_OBJECT: GUID = GUID::from_u128(0x0000010e_0000_0000_c000_000000000046);
const BHID_DATA_OBJECT: GUID = GUID::from_u128(0x3981e226_f559_11d3_8e3a_00c04f6837d5);
const BHID_SF_OBJECT: GUID = GUID::from_u128(0x3981e224_f559_11d3_8e3a_00c04f6837d5);

const CMF_NORMAL: u32 = 0x0000_0000;
const CMF_EXPLORE: u32 = 0x0000_0004;
const CMIC_MASK_UNICODE: u32 = 0x0000_4000;
const CMIC_MASK_PTINVOKE: u32 = 0x2000_0000;
const TPM_LEFTALIGN: u32 = 0x0000;
const TPM_TOPALIGN: u32 = 0x0000;
const TPM_RIGHTBUTTON: u32 = 0x0002;
const TPM_RETURNCMD: u32 = 0x0100;
const WS_POPUP: u32 = 0x8000_0000;
const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
const WM_NULL: u32 = 0x0000;
const WM_MEASUREITEM: u32 = 0x002C;
const WM_DRAWITEM: u32 = 0x002B;
const WM_INITMENUPOPUP: u32 = 0x0117;
const WM_MENUCHAR: u32 = 0x0120;

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct WinPoint {
    x: i32,
    y: i32,
}

#[repr(C)]
struct WndClassExW {
    cbSize: u32,
    style: u32,
    lpfnWndProc: unsafe extern "system" fn(isize, u32, usize, isize) -> isize,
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

#[repr(C)]
struct CmInvokeCommandInfoEx {
    cbSize: u32,
    fMask: u32,
    hwnd: isize,
    lpVerb: *const u8,
    lpParameters: *const u8,
    lpDirectory: *const u8,
    nShow: i32,
    dwHotKey: u32,
    hIcon: isize,
    lpTitle: *const u8,
    lpVerbW: *const u16,
    lpParametersW: *const u16,
    lpDirectoryW: *const u16,
    lpTitleW: *const u16,
    ptInvoke: WinPoint,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct RawVariant {
    vt: u16,
    r1: u16,
    r2: u16,
    r3: u16,
    val1: usize,
    val2: usize,
}

impl RawVariant {
    const fn empty() -> Self {
        Self {
            vt: VT_EMPTY,
            r1: 0,
            r2: 0,
            r3: 0,
            val1: 0,
            val2: 0,
        }
    }

    const fn i4(v: i32) -> Self {
        Self {
            vt: VT_I4,
            r1: 0,
            r2: 0,
            r3: 0,
            val1: v as usize,
            val2: 0,
        }
    }

    fn bstr(ptr: *mut u16) -> Self {
        Self {
            vt: VT_BSTR,
            r1: 0,
            r2: 0,
            r3: 0,
            val1: ptr as usize,
            val2: 0,
        }
    }
}

#[link(name = "shell32")]
unsafe extern "system" {
    fn SHAssocEnumHandlers(
        pszExtra: *const u16,
        afFilter: u32,
        ppEnumHandler: *mut *mut c_void,
    ) -> i32;
    fn SHCreateItemFromParsingName(
        pszPath: *const u16,
        pbc: *mut c_void,
        riid: *const GUID,
        ppv: *mut *mut c_void,
    ) -> i32;
    fn SHParseDisplayName(
        pszName: *const u16,
        pbc: *mut c_void,
        ppidl: *mut *mut c_void,
        sfgaoIn: u32,
        psfgaoOut: *mut u32,
    ) -> i32;
    fn SHBindToParent(
        pidl: *const c_void,
        riid: *const GUID,
        ppv: *mut *mut c_void,
        ppidlLast: *mut *const c_void,
    ) -> i32;
    fn ExtractIconExW(
        lpszFile: *const u16,
        nIconIndex: i32,
        phiconLarge: *mut isize,
        phiconSmall: *mut isize,
        nIcons: u32,
    ) -> u32;
}

#[link(name = "ole32")]
unsafe extern "system" {
    fn CoCreateInstance(
        rclsid: *const GUID,
        pUnkOuter: *mut c_void,
        dwClsContext: u32,
        riid: *const GUID,
        ppv: *mut *mut c_void,
    ) -> i32;
    fn CoTaskMemFree(pv: *mut u8);
    fn OleInitialize(pvReserved: *mut c_void) -> i32;
    fn OleUninitialize();
}

#[link(name = "oleaut32")]
unsafe extern "system" {
    fn SysAllocString(psz: *const u16) -> *mut u16;
    fn SysFreeString(bstr: *mut u16);
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn ExpandEnvironmentStringsW(lpSrc: *const u16, lpDst: *mut u16, nSize: u32) -> u32;
    fn GetModuleHandleW(lpModuleName: *const u16) -> isize;
}

#[link(name = "user32")]
unsafe extern "system" {
    fn DestroyIcon(hIcon: isize) -> i32;
    fn RegisterClassExW(lpwcx: *const WndClassExW) -> u16;
    fn CreateWindowExW(
        dwExStyle: u32,
        lpClassName: *const u16,
        lpWindowName: *const u16,
        dwStyle: u32,
        x: i32,
        y: i32,
        nWidth: i32,
        nHeight: i32,
        hWndParent: isize,
        hMenu: isize,
        hInstance: isize,
        lpParam: *mut c_void,
    ) -> isize;
    fn DestroyWindow(hWnd: isize) -> i32;
    fn DefWindowProcW(hWnd: isize, msg: u32, wParam: usize, lParam: isize) -> isize;
    fn CreatePopupMenu() -> isize;
    fn DestroyMenu(hMenu: isize) -> i32;
    fn GetCursorPos(lpPoint: *mut WinPoint) -> i32;
    fn SetForegroundWindow(hWnd: isize) -> i32;
    fn PostMessageW(hWnd: isize, msg: u32, wParam: usize, lParam: isize) -> i32;
    fn TrackPopupMenuEx(
        hMenu: isize,
        uFlags: u32,
        x: i32,
        y: i32,
        hwnd: isize,
        lptpm: *const c_void,
    ) -> u32;
}

fn wide_null(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(std::iter::once(0)).collect()
}

unsafe fn com_release(obj: *mut c_void) {
    if obj.is_null() {
        return;
    }
    type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> u32;
    let vt = unsafe { *(obj as *const *const *const c_void) };
    let release: ReleaseFn = unsafe { std::mem::transmute(*vt.add(2)) };
    unsafe { release(obj) };
}

unsafe fn com_qi(obj: *mut c_void, iid: &GUID) -> *mut c_void {
    if obj.is_null() {
        return std::ptr::null_mut();
    }
    type QiFn = unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32;
    let vt = unsafe { *(obj as *const *const *const c_void) };
    let qi: QiFn = unsafe { std::mem::transmute(*vt) };
    let mut out: *mut c_void = std::ptr::null_mut();
    let hr = unsafe { qi(obj, iid, &mut out) };
    if hr < 0 { std::ptr::null_mut() } else { out }
}

unsafe fn take_pwstr(p: *mut u16) -> Option<String> {
    if p.is_null() {
        return None;
    }
    let mut len = 0usize;
    while unsafe { *p.add(len) } != 0 {
        len += 1;
    }
    let s = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, len) });
    unsafe { CoTaskMemFree(p.cast()) };
    Some(s)
}

struct OwnedBstr(*mut u16);

impl OwnedBstr {
    fn new(s: &str) -> Self {
        let w = wide_null(s);
        let ptr = unsafe { SysAllocString(w.as_ptr()) };
        Self(ptr)
    }

    fn as_ptr(&self) -> *mut u16 {
        self.0
    }
}

impl Drop for OwnedBstr {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { SysFreeString(self.0) };
        }
    }
}

/// Ask the desktop `explorer.exe` shell to execute `file` with optional `args`,
/// `dir`, and `verb` via `IShellWindows` -> `SWC_DESKTOP` -> `IServiceProvider`
/// -> `IShellBrowser` -> `IShellView` -> `IShellFolderViewDual` -> `IShellDispatch2::ShellExecute`.
/// Processes launched this way are parented to `explorer.exe` with zero job/handle inheritance.
fn explorer_shell_execute(
    file: &str,
    args: Option<&str>,
    dir: Option<&str>,
    verb: Option<&str>,
    show: i32,
) -> Result<()> {
    let file = file.to_string();
    let args = args.map(String::from);
    let dir = dir.map(String::from);
    let verb = verb.map(String::from);

    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("owl-explorer-exec".into())
        .spawn(move || {
            let res = explorer_shell_execute_sta(
                &file,
                args.as_deref(),
                dir.as_deref(),
                verb.as_deref(),
                show,
            );
            let _ = tx.send(res);
        })
        .context("Spawn STA Explorer launcher thread")?;

    rx.recv_timeout(std::time::Duration::from_millis(1800))
        .unwrap_or_else(|_| Err(anyhow::anyhow!("Explorer ShellExecute timed out")))
}

fn explorer_shell_execute_sta(
    file: &str,
    args: Option<&str>,
    dir: Option<&str>,
    verb: Option<&str>,
    show: i32,
) -> Result<()> {
    unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = init.0 == 0 || init.0 == 1;

        let res = (|| -> Result<()> {
            let mut shell_windows: *mut c_void = std::ptr::null_mut();
            let hr = CoCreateInstance(
                &CLSID_SHELL_WINDOWS,
                std::ptr::null_mut(),
                CLSCTX_LOCAL_SERVER,
                &IID_ISHELL_WINDOWS,
                &mut shell_windows,
            );
            if hr < 0 || shell_windows.is_null() {
                bail!("IShellWindows unavailable ({hr:#x})");
            }

            // IShellWindows::FindWindowSW is vtable slot 15.
            type FindWindowSwFn = unsafe extern "system" fn(
                *mut c_void,
                *const RawVariant,
                *const RawVariant,
                i32,
                *mut i32,
                i32,
                *mut *mut c_void,
            ) -> i32;
            let sw_vt = *(shell_windows as *const *const *const c_void);
            let find_sw: FindWindowSwFn = std::mem::transmute(*sw_vt.add(15));
            let empty = RawVariant::empty();
            let mut hwnd: i32 = 0;
            let mut desktop_disp: *mut c_void = std::ptr::null_mut();
            let hr = find_sw(
                shell_windows,
                &empty,
                &empty,
                SWC_DESKTOP,
                &mut hwnd,
                SWFO_NEEDDISPATCH,
                &mut desktop_disp,
            );
            com_release(shell_windows);
            if hr < 0 || desktop_disp.is_null() {
                bail!("SWC_DESKTOP dispatch unavailable ({hr:#x})");
            }

            let sp = com_qi(desktop_disp, &IID_ISERVICE_PROVIDER);
            com_release(desktop_disp);
            if sp.is_null() {
                bail!("IServiceProvider unavailable");
            }

            // IServiceProvider::QueryService is slot 3.
            type QueryServiceFn = unsafe extern "system" fn(
                *mut c_void,
                *const GUID,
                *const GUID,
                *mut *mut c_void,
            ) -> i32;
            let sp_vt = *(sp as *const *const *const c_void);
            let query_service: QueryServiceFn = std::mem::transmute(*sp_vt.add(3));
            let mut browser: *mut c_void = std::ptr::null_mut();
            let hr = query_service(
                sp,
                &SID_STOP_LEVEL_BROWSER,
                &IID_ISHELL_BROWSER,
                &mut browser,
            );
            com_release(sp);
            if hr < 0 || browser.is_null() {
                bail!("IShellBrowser unavailable ({hr:#x})");
            }

            // IShellBrowser::QueryActiveShellView is slot 15.
            type QueryViewFn = unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32;
            let br_vt = *(browser as *const *const *const c_void);
            let query_view: QueryViewFn = std::mem::transmute(*br_vt.add(15));
            let mut view: *mut c_void = std::ptr::null_mut();
            let hr = query_view(browser, &mut view);
            com_release(browser);
            if hr < 0 || view.is_null() {
                bail!("IShellView unavailable ({hr:#x})");
            }

            // IShellView::GetItemObject is slot 15.
            type GetItemObjFn =
                unsafe extern "system" fn(*mut c_void, u32, *const GUID, *mut *mut c_void) -> i32;
            let vw_vt = *(view as *const *const *const c_void);
            let get_item_obj: GetItemObjFn = std::mem::transmute(*vw_vt.add(15));
            let mut bg_disp: *mut c_void = std::ptr::null_mut();
            let hr = get_item_obj(view, SVGIO_BACKGROUND, &IID_IDISPATCH, &mut bg_disp);
            com_release(view);
            if hr < 0 || bg_disp.is_null() {
                bail!("Background IDispatch unavailable ({hr:#x})");
            }

            let folder_view = com_qi(bg_disp, &IID_ISHELL_FOLDER_VIEW_DUAL);
            com_release(bg_disp);
            if folder_view.is_null() {
                bail!("IShellFolderViewDual unavailable");
            }

            // IShellFolderViewDual::Application is slot 7.
            type GetAppFn = unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32;
            let fv_vt = *(folder_view as *const *const *const c_void);
            let get_app: GetAppFn = std::mem::transmute(*fv_vt.add(7));
            let mut app_disp: *mut c_void = std::ptr::null_mut();
            let hr = get_app(folder_view, &mut app_disp);
            com_release(folder_view);
            if hr < 0 || app_disp.is_null() {
                bail!("Shell Application dispatch unavailable ({hr:#x})");
            }

            let shell_disp2 = com_qi(app_disp, &IID_ISHELL_DISPATCH2);
            com_release(app_disp);
            if shell_disp2.is_null() {
                bail!("IShellDispatch2 unavailable");
            }

            // IShellDispatch2::ShellExecute is slot 31.
            type ShellExecFn = unsafe extern "system" fn(
                *mut c_void,
                *mut u16,
                RawVariant,
                RawVariant,
                RawVariant,
                RawVariant,
            ) -> i32;
            let sd_vt = *(shell_disp2 as *const *const *const c_void);
            let shell_exec: ShellExecFn = std::mem::transmute(*sd_vt.add(31));

            let b_file = OwnedBstr::new(file);
            let b_args = args.map(OwnedBstr::new);
            let b_dir = dir.map(OwnedBstr::new);
            let b_verb = verb.map(OwnedBstr::new);

            let v_args = b_args
                .as_ref()
                .map(|b| RawVariant::bstr(b.as_ptr()))
                .unwrap_or_else(RawVariant::empty);
            let v_dir = b_dir
                .as_ref()
                .map(|b| RawVariant::bstr(b.as_ptr()))
                .unwrap_or_else(RawVariant::empty);
            let v_verb = b_verb
                .as_ref()
                .map(|b| RawVariant::bstr(b.as_ptr()))
                .unwrap_or_else(RawVariant::empty);
            let v_show = RawVariant::i4(show);

            let hr = shell_exec(shell_disp2, b_file.as_ptr(), v_args, v_dir, v_verb, v_show);
            com_release(shell_disp2);
            if hr < 0 {
                bail!("IShellDispatch2::ShellExecute failed ({hr:#x})");
            }
            Ok(())
        })();

        if should_uninit {
            CoUninitialize();
        }
        res
    }
}

/// Spawn an executable completely detached from `owl-bridge` (no inherited stdio,
/// new process group, attempting `CREATE_BREAKAWAY_FROM_JOB` first with safe fallback).
fn spawn_detached_command(exe: &OsStr, args: &[String], cwd: Option<&Path>) -> Result<()> {
    let try_spawn = |flags: u32| {
        let mut cmd = Command::new(exe);
        cmd.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(flags);
        if let Some(d) = cwd {
            cmd.current_dir(d);
        }
        cmd.spawn()
    };

    let base_flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
    try_spawn(base_flags | CREATE_BREAKAWAY_FROM_JOB)
        .or_else(|_| try_spawn(base_flags))
        .with_context(|| {
            format!(
                "Failed to launch detached process {}",
                exe.to_string_lossy()
            )
        })?;
    Ok(())
}

/// Hands our foreground activation right to the app we are about to launch
/// (or to `explorer.exe` when delegating via `IShellDispatch2::ShellExecute`),
/// so double-clicked files, terminals, Open With handlers, and Explorer windows
/// pop straight to the front instead of flashing behind OwlCommander.
#[inline]
fn grant_foreground_activation() {
    let _ = unsafe { AllowSetForegroundWindow(ASFW_ANY) };
}

pub fn shell_open(raw_path: &str) -> Result<()> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        bail!("Empty launch path");
    }
    grant_foreground_activation();

    // Bare command names (e.g. "wt.exe", "notepad.exe") or local filesystem paths.
    let path = normalize_local_path(trimmed);
    let target_str = if path.exists() || trimmed.contains('\\') || trimmed.contains('/') {
        local_path_string(&path)
    } else {
        trimmed.to_string()
    };
    let work_dir = path.parent().filter(|p| p.exists()).map(local_path_string);

    // 1. Primary path: Explorer-delegated ShellExecute (parent = explorer.exe, fully detached).
    if explorer_shell_execute(
        &target_str,
        None,
        work_dir.as_deref(),
        Some("open"),
        SW_SHOWNORMAL.0,
    )
    .is_ok()
    {
        return Ok(());
    }

    // 2. Detached process fallback for direct executables.
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if matches!(ext.as_str(), "exe" | "com") && path.exists() {
        return spawn_detached_command(path.as_os_str(), &[], path.parent());
    }

    // 3. Fallback STA ShellExecuteW.
    let file_w = wide_null(&target_str);
    let verb_w = wide_null("open");
    let dir_w = work_dir.as_deref().map(wide_null);
    let dir_ptr = dir_w
        .as_ref()
        .map(|w| PCWSTR(w.as_ptr()))
        .unwrap_or(PCWSTR::null());

    let h = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb_w.as_ptr()),
            PCWSTR(file_w.as_ptr()),
            PCWSTR::null(),
            dir_ptr,
            SW_SHOWNORMAL,
        )
    };
    if (h.0 as isize) <= 32 {
        bail!("ShellExecuteW open failed (code {})", h.0 as isize);
    }
    Ok(())
}

/// Launches an executable or script elevated via Windows UAC (`runas` verb).
pub fn shell_run_as_admin(raw_path: &str) -> Result<()> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        bail!("Empty launch path");
    }
    grant_foreground_activation();
    let path = normalize_local_path(trimmed);
    let target_str = if path.exists() || trimmed.contains('\\') || trimmed.contains('/') {
        local_path_string(&path)
    } else {
        trimmed.to_string()
    };
    let work_dir = path.parent().filter(|p| p.exists()).map(local_path_string);
    let file_w = wide_null(&target_str);
    let verb_w = wide_null("runas");
    let dir_w = work_dir.as_deref().map(wide_null);
    let dir_ptr = dir_w
        .as_ref()
        .map(|w| PCWSTR(w.as_ptr()))
        .unwrap_or(PCWSTR::null());

    let h = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb_w.as_ptr()),
            PCWSTR(file_w.as_ptr()),
            PCWSTR::null(),
            dir_ptr,
            SW_SHOWNORMAL,
        )
    };
    if (h.0 as isize) <= 32 {
        bail!("ShellExecuteW runas failed (code {})", h.0 as isize);
    }
    Ok(())
}

pub fn open_terminal_at(raw_dir: &str, kind: &str) -> Result<()> {
    grant_foreground_activation();
    let dir = normalize_local_path(raw_dir);
    let dir_str = local_path_string(&dir);
    let use_wt = kind.eq_ignore_ascii_case("terminal") || kind.eq_ignore_ascii_case("wt");

    if use_wt {
        let wt_args = format!("-d \"{dir_str}\"");
        if explorer_shell_execute(
            "wt.exe",
            Some(&wt_args),
            Some(&dir_str),
            Some("open"),
            SW_SHOWNORMAL.0,
        )
        .is_ok()
        {
            return Ok(());
        }
        if spawn_detached_command(
            OsStr::new("wt.exe"),
            &["-d".into(), dir_str.clone()],
            Some(&dir),
        )
        .is_ok()
        {
            return Ok(());
        }
    }

    // Fallback or explicit PowerShell Here
    let ps_args = format!(
        "-NoExit -Command \"Set-Location -LiteralPath '{}'\"",
        dir_str.replace('\'', "''")
    );
    if explorer_shell_execute(
        "powershell.exe",
        Some(&ps_args),
        Some(&dir_str),
        Some("open"),
        SW_SHOWNORMAL.0,
    )
    .is_ok()
    {
        return Ok(());
    }
    spawn_detached_command(
        OsStr::new("powershell.exe"),
        &[
            "-NoExit".into(),
            "-Command".into(),
            format!(
                "Set-Location -LiteralPath '{}'",
                dir_str.replace('\'', "''")
            ),
        ],
        Some(&dir),
    )
}

pub fn eject_drive(raw_path: &str) -> Result<()> {
    let trimmed = raw_path.trim().trim_end_matches(['\\', '/']);
    if trimmed.len() < 2 || !trimmed.ends_with(':') {
        bail!("Invalid drive letter for eject: {raw_path}");
    }
    let drive = trimmed.to_ascii_uppercase();
    let script = format!(
        "$sh = New-Object -ComObject Shell.Application; $item = $sh.Namespace(17).ParseName('{drive}'); if ($null -eq $item) {{ exit 2 }}; $item.InvokeVerb('Eject')"
    );
    let status = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-Command",
            &script,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .context("Failed to run Windows drive Eject verb")?;
    if !status.success() {
        bail!("Windows Shell could not eject {drive}");
    }
    Ok(())
}

pub fn reveal_in_explorer(raw_path: &str) -> Result<()> {
    grant_foreground_activation();
    let path = normalize_local_path(raw_path);
    let arg = format!("/select,\"{}\"", local_path_string(&path));
    if explorer_shell_execute(
        "explorer.exe",
        Some(&arg),
        None,
        Some("open"),
        SW_SHOWNORMAL.0,
    )
    .is_ok()
    {
        return Ok(());
    }
    Command::new("explorer.exe")
        .raw_arg(arg)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP)
        .spawn()
        .context("Failed to launch explorer.exe")?;
    Ok(())
}

pub fn show_properties(raw_path: &str) -> Result<()> {
    grant_foreground_activation();
    let path = normalize_local_path(raw_path);
    let path_owned = path.clone();
    std::thread::Builder::new()
        .name("owl-shell-props".into())
        .spawn(move || {
            let init = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            let verb_w = wide_null("properties");
            let file_w = wide_null(path_owned.as_os_str());
            let mut info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_INVOKEIDLIST,
                lpVerb: PCWSTR(verb_w.as_ptr()),
                lpFile: PCWSTR(file_w.as_ptr()),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            };
            let _ = unsafe { ShellExecuteExW(&mut info) };
            std::thread::sleep(std::time::Duration::from_millis(600));
            if init.0 == 0 || init.0 == 1 {
                unsafe { CoUninitialize() };
            }
        })?;
    Ok(())
}

/// Native "Choose Folder" dialog (`IFileOpenDialog` + `FOS_PICKFOLDERS`),
/// run on the documented OLE STA broker thread (the COM object never leaves
/// it). Owned by this process's foreground window when there is one.
/// Returns an absolute filesystem path, or `None` when the user cancels.
pub fn pick_folder(initial: Option<String>, title: String) -> Result<Option<String>> {
    crate::ole_interop::run_on_ole_sta(None, move || pick_folder_sta(initial.as_deref(), &title))?
}

fn pick_folder_sta(initial: Option<&str>, title: &str) -> Result<Option<String>> {
    use windows::Win32::Foundation::ERROR_CANCELLED;
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoTaskMemFree};
    use windows::Win32::UI::Shell::{
        FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog,
        IShellItem, SHCreateItemFromParsingName, SIGDN_FILESYSPATH,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    use windows::core::HSTRING;
    // SAFETY: COM calls on the STA broker thread (OleInitialize'd); every
    // interface is created, used and released on this thread.
    unsafe {
        let dlg: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
            .context("Folder picker unavailable")?;
        let opts = dlg.GetOptions()?;
        dlg.SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST)?;
        if !title.trim().is_empty() {
            dlg.SetTitle(&HSTRING::from(title))?;
        }
        if let Some(dir) = initial.map(str::trim).filter(|d| Path::new(d).is_dir()) {
            let path = local_path_string(&normalize_local_path(dir));
            if let Ok(item) =
                SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(path), None)
            {
                let _ = dlg.SetFolder(&item);
            }
        }
        let fg = GetForegroundWindow();
        let mut pid = 0u32;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        let owner = (!fg.is_invalid() && pid == std::process::id()).then_some(fg);
        if let Err(e) = dlg.Show(owner) {
            if e.code() == ERROR_CANCELLED.to_hresult() {
                return Ok(None);
            }
            return Err(anyhow::Error::from(e).context("Folder picker failed"));
        }
        let item = dlg.GetResult()?;
        let raw = item.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = raw.to_string();
        CoTaskMemFree(Some(raw.0 as *const c_void));
        let path = path.context("Folder path is not valid Unicode")?;
        Ok(Some(path))
    }
}

pub fn open_with_system_dialog(raw_path: &str) -> Result<()> {
    let path = normalize_local_path(raw_path);
    let arg = format!("shell32.dll,OpenAs_RunDLL {}", local_path_string(&path));
    if explorer_shell_execute(
        "rundll32.exe",
        Some(&arg),
        None,
        Some("open"),
        SW_SHOWNORMAL.0,
    )
    .is_ok()
    {
        return Ok(());
    }
    spawn_detached_command(
        OsStr::new("rundll32.exe"),
        &["shell32.dll,OpenAs_RunDLL".into(), local_path_string(&path)],
        path.parent(),
    )
}

fn expand_env(s: &str) -> String {
    if !s.contains('%') {
        return s.to_string();
    }
    let src = wide_null(s);
    let mut buf = vec![0u16; 4096];
    let n = unsafe { ExpandEnvironmentStringsW(src.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) };
    if n == 0 || n as usize > buf.len() {
        return s.to_string();
    }
    String::from_utf16_lossy(&buf[..(n as usize).saturating_sub(1)])
}

fn extract_handler_icon_uri(icon_path: &str, index: i32) -> Option<String> {
    let expanded = expand_env(icon_path);
    if expanded.is_empty() || expanded.starts_with('@') {
        return None;
    }
    let w = wide_null(&expanded);
    let mut large: isize = 0;
    let mut small: isize = 0;
    let got = unsafe { ExtractIconExW(w.as_ptr(), index, &mut large, &mut small, 1) };
    if got == 0 {
        return None;
    }
    let hicon = if large != 0 { large } else { small };
    let uri = hicon_to_png_data_uri(hicon);
    if small != 0 {
        unsafe { DestroyIcon(small) };
    }
    if large != 0 {
        unsafe { DestroyIcon(large) };
    }
    uri
}

struct RawAssocHandler {
    name: String,
    invoke_name: String,
    prog_id: Option<String>,
    icon_path: Option<String>,
    icon_index: i32,
}

unsafe fn read_assoc_handler(h: *mut c_void) -> Option<RawAssocHandler> {
    let vt = unsafe { *(h as *const *const *const c_void) };
    type GetStr = unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> i32;
    type GetIcon = unsafe extern "system" fn(*mut c_void, *mut *mut u16, *mut i32) -> i32;

    let get_name: GetStr = unsafe { std::mem::transmute(*vt.add(3)) };
    let get_uiname: GetStr = unsafe { std::mem::transmute(*vt.add(4)) };
    let get_icon: GetIcon = unsafe { std::mem::transmute(*vt.add(5)) };

    let mut p: *mut u16 = std::ptr::null_mut();
    let invoke_name = if unsafe { get_name(h, &mut p) } >= 0 {
        unsafe { take_pwstr(p) }.unwrap_or_default()
    } else {
        String::new()
    };

    let mut p: *mut u16 = std::ptr::null_mut();
    let name = if unsafe { get_uiname(h, &mut p) } >= 0 {
        unsafe { take_pwstr(p) }.unwrap_or_default()
    } else {
        invoke_name.clone()
    };

    let mut p: *mut u16 = std::ptr::null_mut();
    let mut index: i32 = 0;
    let icon_path = if unsafe { get_icon(h, &mut p, &mut index) } >= 0 {
        unsafe { take_pwstr(p) }
    } else {
        None
    };

    // IObjectWithProgID::GetProgID is vtable slot 4.
    let prog_id = {
        let owp = unsafe { com_qi(h, &IID_IOBJECT_WITH_PROGID) };
        if owp.is_null() {
            None
        } else {
            let ovt = unsafe { *(owp as *const *const *const c_void) };
            type GetProgid = unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> i32;
            let get_progid: GetProgid = unsafe { std::mem::transmute(*ovt.add(4)) };
            let mut p: *mut u16 = std::ptr::null_mut();
            let s = if unsafe { get_progid(owp, &mut p) } >= 0 {
                unsafe { take_pwstr(p) }
            } else {
                None
            };
            unsafe { com_release(owp) };
            s
        }
    };

    Some(RawAssocHandler {
        name,
        invoke_name,
        prog_id,
        icon_path,
        icon_index: index,
    })
}

unsafe fn enum_raw_assoc_handlers(dot_ext: &str) -> Vec<(RawAssocHandler, *mut c_void)> {
    let mut enum_ptr: *mut c_void = std::ptr::null_mut();
    let w = wide_null(dot_ext);
    let hr = unsafe { SHAssocEnumHandlers(w.as_ptr(), ASSOC_FILTER_RECOMMENDED, &mut enum_ptr) };
    if hr < 0 || enum_ptr.is_null() {
        return Vec::new();
    }

    // IEnumAssocHandlers::Next is vtable slot 3.
    let vt = unsafe { *(enum_ptr as *const *const *const c_void) };
    type NextFn = unsafe extern "system" fn(*mut c_void, u32, *mut *mut c_void, *mut u32) -> i32;
    let next: NextFn = unsafe { std::mem::transmute(*vt.add(3)) };

    let mut out = Vec::new();
    loop {
        let mut h: *mut c_void = std::ptr::null_mut();
        let mut fetched: u32 = 0;
        let hr = unsafe { next(enum_ptr, 1, &mut h, &mut fetched) };
        if hr != 0 || fetched == 0 || h.is_null() {
            break;
        }
        if let Some(raw) = unsafe { read_assoc_handler(h) } {
            out.push((raw, h));
        } else {
            unsafe { com_release(h) };
        }
        if out.len() >= 20 {
            break;
        }
    }
    unsafe { com_release(enum_ptr) };
    out
}

unsafe fn query_default_progid(dot_ext: &str) -> Option<String> {
    let mut aar: *mut c_void = std::ptr::null_mut();
    let hr = unsafe {
        CoCreateInstance(
            &CLSID_ASSOC_REGISTRATION,
            std::ptr::null_mut(),
            CLSCTX_INPROC_SERVER,
            &IID_ASSOC_REGISTRATION,
            &mut aar,
        )
    };
    if hr < 0 || aar.is_null() {
        return None;
    }
    // IApplicationAssociationRegistration::QueryCurrentDefault is vtable slot 3.
    let vt = unsafe { *(aar as *const *const *const c_void) };
    type QueryDefault =
        unsafe extern "system" fn(*mut c_void, *const u16, u32, u32, *mut *mut u16) -> i32;
    let q: QueryDefault = unsafe { std::mem::transmute(*vt.add(3)) };
    let w = wide_null(dot_ext);
    let mut p: *mut u16 = std::ptr::null_mut();
    let out = if unsafe { q(aar, w.as_ptr(), AT_FILEEXTENSION, AL_EFFECTIVE, &mut p) } >= 0 {
        unsafe { take_pwstr(p) }
    } else {
        None
    };
    unsafe { com_release(aar) };
    out
}

/// Enumerate recommended "Open with" handlers via `SHAssocEnumHandlers` +
/// `IApplicationAssociationRegistration` + `IObjectWithProgID` on an isolated STA thread.
pub fn list_open_with_apps(raw_path: &str) -> Vec<OpenWithAppDto> {
    let path = normalize_local_path(raw_path);
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return Vec::new();
    };
    if ext.is_empty() {
        return Vec::new();
    }
    let dot_ext = format!(".{ext}");
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = std::thread::Builder::new()
        .name("owl-openwith-enum".into())
        .spawn(move || {
            let _ = tx.send(enum_assoc_handlers_sta(&dot_ext));
        });
    rx.recv_timeout(std::time::Duration::from_millis(4000))
        .unwrap_or_default()
}

fn enum_assoc_handlers_sta(dot_ext: &str) -> Vec<OpenWithAppDto> {
    unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = init.0 == 0 || init.0 == 1;

        let default_pg = query_default_progid(dot_ext);
        let raw = enum_raw_assoc_handlers(dot_ext);
        let mut apps: Vec<OpenWithAppDto> = Vec::new();

        for (h, ptr) in raw {
            let is_default = default_pg
                .as_deref()
                .zip(h.prog_id.as_deref())
                .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b));
            let icon_uri = h
                .icon_path
                .as_deref()
                .and_then(|p| extract_handler_icon_uri(p, h.icon_index));
            com_release(ptr);

            if h.name.is_empty() {
                continue;
            }
            if apps.iter().any(|existing| {
                if let (Some(a), Some(b)) = (existing.prog_id.as_deref(), h.prog_id.as_deref()) {
                    a.eq_ignore_ascii_case(b)
                } else {
                    existing.name.eq_ignore_ascii_case(&h.name)
                }
            }) {
                continue;
            }
            apps.push(OpenWithAppDto {
                name: h.name,
                prog_id: h.prog_id,
                invoke_name: h.invoke_name,
                icon_uri,
                is_default,
            });
        }

        // Default handler first, preserving Windows recommended order for the rest.
        apps.sort_by_key(|a| !a.is_default);

        if should_uninit {
            CoUninitialize();
        }
        apps
    }
}

/// Invoke the chosen "Open with" handler via genuine COM `IAssocHandler::Invoke(IDataObject)`
/// (works for Win32 apps, UWP/MSIX apps, Store handlers, and ProgIDs).
pub fn invoke_open_with(
    raw_path: &str,
    prog_id: Option<&str>,
    invoke_name: &str,
    make_default: bool,
) -> Result<()> {
    let path = normalize_local_path(raw_path);
    if prog_id.is_none() && invoke_name.is_empty() {
        return shell_open(raw_path);
    }
    grant_foreground_activation();
    let path_str = local_path_string(&path);
    let prog_owned = prog_id.map(String::from);
    let name_owned = invoke_name.to_string();

    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("owl-openwith-invoke".into())
        .spawn(move || {
            let res =
                invoke_open_with_sta(&path_str, prog_owned.as_deref(), &name_owned, make_default);
            let _ = tx.send(res);
        })
        .context("Spawn STA Open With invoke thread")?;

    match rx.recv_timeout(std::time::Duration::from_millis(2500)) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(e)) => {
            // If COM handler lookup failed for a direct executable path, launch detached.
            let exe = Path::new(invoke_name);
            if exe.exists() {
                return spawn_detached_command(
                    exe.as_os_str(),
                    &[local_path_string(&path)],
                    path.parent(),
                );
            }
            Err(e)
        }
        Err(_) => Ok(()),
    }
}

fn invoke_open_with_sta(
    path: &str,
    prog_id: Option<&str>,
    name: &str,
    make_default: bool,
) -> Result<()> {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| !e.is_empty())
        .map(|e| format!(".{e}"))
        .context("File has no extension for SHAssocEnumHandlers")?;

    unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = init.0 == 0 || init.0 == 1;

        let res = (|| -> Result<()> {
            let raw = enum_raw_assoc_handlers(&ext);
            let found = raw.iter().find(|(h, _)| {
                if let (Some(a), Some(b)) = (prog_id, h.prog_id.as_deref()) {
                    return a.eq_ignore_ascii_case(b);
                }
                h.invoke_name.eq_ignore_ascii_case(name) || h.name.eq_ignore_ascii_case(name)
            });

            let Some((meta, handler)) = found else {
                for (_, ptr) in raw {
                    com_release(ptr);
                }
                bail!("Open With handler not found for {ext}");
            };
            let handler = *handler;
            let desc = meta.name.clone();

            // IShellItem -> BindToHandler(BHID_DataObject) -> IDataObject
            let mut item: *mut c_void = std::ptr::null_mut();
            let w = wide_null(path);
            let hr = SHCreateItemFromParsingName(
                w.as_ptr(),
                std::ptr::null_mut(),
                &IID_ISHELL_ITEM,
                &mut item,
            );
            if hr < 0 || item.is_null() {
                for (_, ptr) in raw {
                    com_release(ptr);
                }
                bail!("SHCreateItemFromParsingName failed ({hr:#x})");
            }

            let ivt = *(item as *const *const *const c_void);
            type BindFn = unsafe extern "system" fn(
                *mut c_void,
                *mut c_void,
                *const GUID,
                *const GUID,
                *mut *mut c_void,
            ) -> i32;
            let bind: BindFn = std::mem::transmute(*ivt.add(3));
            let mut pdo: *mut c_void = std::ptr::null_mut();
            let hr = bind(
                item,
                std::ptr::null_mut(),
                &BHID_DATA_OBJECT,
                &IID_IDATA_OBJECT,
                &mut pdo,
            );
            com_release(item);
            if hr < 0 || pdo.is_null() {
                for (_, ptr) in raw {
                    com_release(ptr);
                }
                bail!("IShellItem::BindToHandler(IDataObject) failed ({hr:#x})");
            }

            let hvt = *(handler as *const *const *const c_void);
            if make_default {
                // IAssocHandler::MakeDefault is vtable slot 7.
                type MakeDefaultFn = unsafe extern "system" fn(*mut c_void, *const u16) -> i32;
                let make_def: MakeDefaultFn = std::mem::transmute(*hvt.add(7));
                let desc_w = wide_null(&desc);
                let _ = make_def(handler, desc_w.as_ptr());
            }

            // IAssocHandler::Invoke is vtable slot 8.
            type InvokeFn = unsafe extern "system" fn(*mut c_void, *mut c_void) -> i32;
            let invoke: InvokeFn = std::mem::transmute(*hvt.add(8));
            let hr = invoke(handler, pdo);

            com_release(pdo);
            for (_, ptr) in raw {
                com_release(ptr);
            }
            if hr < 0 {
                bail!("IAssocHandler::Invoke failed ({hr:#x})");
            }
            Ok(())
        })();

        if should_uninit {
            CoUninitialize();
        }
        res
    }
}

pub fn set_clipboard_files(paths: &[String]) -> Result<()> {
    crate::ole_interop::set_clipboard_files_with_effect(paths, "copy").map(|_| ())
}

pub fn get_clipboard_files() -> Vec<String> {
    crate::ole_interop::get_clipboard_files()
}

pub fn set_clipboard_text(text: &str) -> Result<()> {
    crate::ole_interop::set_clipboard_text(text)
}

/// Apply `owl-logo.ico` onto the running OwlCommander window (`WM_SETICON` +
/// `SetClassLongPtrW`) so the Windows taskbar, Alt-Tab switcher, and titlebar
/// show the official OwlCommander icon even in `nsh run` dev mode.
pub fn apply_window_icon(ico_path: &str, title_contains: &str) -> Result<usize> {
    let path = normalize_local_path(ico_path);
    if !path.exists() {
        bail!("Icon file not found: {}", path.display());
    }
    let path_w = wide_null(path.as_os_str());
    let big_icon = unsafe {
        LoadImageW(
            None,
            PCWSTR(path_w.as_ptr()),
            IMAGE_ICON,
            256,
            256,
            LR_LOADFROMFILE | LR_DEFAULTSIZE,
        )
    }
    .context("LoadImageW ICON_BIG failed")?;
    let small_icon = unsafe {
        LoadImageW(
            None,
            PCWSTR(path_w.as_ptr()),
            IMAGE_ICON,
            32,
            32,
            LR_LOADFROMFILE,
        )
    }
    .unwrap_or(big_icon);

    struct EnumCtx {
        needle: String,
        big: isize,
        small: isize,
        matched: usize,
    }

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = unsafe { &mut *(lparam.0 as *mut EnumCtx) };
        let mut buf = [0u16; 256];
        let len = unsafe { GetWindowTextW(hwnd, &mut buf) } as usize;
        if len > 0 {
            let title = String::from_utf16_lossy(&buf[..len]);
            if title.to_ascii_lowercase().contains(&ctx.needle) {
                unsafe {
                    SendMessageW(
                        hwnd,
                        WM_SETICON,
                        Some(WPARAM(ICON_BIG as usize)),
                        Some(LPARAM(ctx.big)),
                    );
                    SendMessageW(
                        hwnd,
                        WM_SETICON,
                        Some(WPARAM(ICON_SMALL as usize)),
                        Some(LPARAM(ctx.small)),
                    );
                    SetClassLongPtrW(hwnd, GCLP_HICON, ctx.big);
                    SetClassLongPtrW(hwnd, GCLP_HICONSM, ctx.small);
                }
                ctx.matched += 1;
            }
        }
        BOOL(1)
    }

    let mut ctx = EnumCtx {
        needle: title_contains.to_ascii_lowercase(),
        big: big_icon.0 as isize,
        small: small_icon.0 as isize,
        matched: 0,
    };
    unsafe {
        let _ = EnumWindows(
            Some(enum_cb),
            LPARAM(&mut ctx as *mut EnumCtx as *mut c_void as isize),
        );
    }
    Ok(ctx.matched)
}

/// Detect Windows user preference from HKCU `AppsUseLightTheme` (0 = dark, 1 = light).
pub fn windows_prefers_dark() -> bool {
    let subkey = wide_null("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");
    let value_name = wide_null("AppsUseLightTheme");
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            Some(0),
            KEY_READ,
            &mut hkey,
        )
    };
    if status.is_err() {
        return false;
    }
    let mut data: u32 = 1;
    let mut data_len = std::mem::size_of::<u32>() as u32;
    let mut reg_type = REG_VALUE_TYPE::default();
    let q = unsafe {
        RegQueryValueExW(
            hkey,
            PCWSTR(value_name.as_ptr()),
            None,
            Some(&mut reg_type),
            Some(&mut data as *mut u32 as *mut u8),
            Some(&mut data_len),
        )
    };
    unsafe {
        let _ = RegCloseKey(hkey);
    }
    q.is_ok() && data == 0
}

thread_local! {
    static ACTIVE_CTX_MENU2: std::cell::Cell<*mut c_void> = const { std::cell::Cell::new(std::ptr::null_mut()) };
    static ACTIVE_CTX_MENU3: std::cell::Cell<*mut c_void> = const { std::cell::Cell::new(std::ptr::null_mut()) };
}

unsafe extern "system" fn shell_ctx_wnd_proc(
    hwnd: isize,
    msg: u32,
    wparam: usize,
    lparam: isize,
) -> isize {
    if matches!(
        msg,
        WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM | WM_MENUCHAR
    ) {
        let cm3 = ACTIVE_CTX_MENU3.with(|c| c.get());
        if !cm3.is_null() {
            // IContextMenu3::HandleMenuMsg2 is vtable slot 7.
            type HandleMenuMsg2Fn =
                unsafe extern "system" fn(*mut c_void, u32, usize, isize, *mut isize) -> i32;
            let vt = unsafe { *(cm3 as *const *const *const c_void) };
            let handle2: HandleMenuMsg2Fn = unsafe { std::mem::transmute(*vt.add(7)) };
            let mut lres: isize = 0;
            if unsafe { handle2(cm3, msg, wparam, lparam, &mut lres) } >= 0 {
                return lres;
            }
        }
        let cm2 = ACTIVE_CTX_MENU2.with(|c| c.get());
        if !cm2.is_null() && msg != WM_MENUCHAR {
            // IContextMenu2::HandleMenuMsg is vtable slot 6.
            type HandleMenuMsgFn = unsafe extern "system" fn(*mut c_void, u32, usize, isize) -> i32;
            let vt = unsafe { *(cm2 as *const *const *const c_void) };
            let handle: HandleMenuMsgFn = unsafe { std::mem::transmute(*vt.add(6)) };
            if unsafe { handle(cm2, msg, wparam, lparam) } >= 0 {
                return 0;
            }
        }
    }
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

/// Validates and normalizes a local filesystem path before opening a Windows Shell context menu.
pub fn validate_context_menu_path(raw_path: &str) -> Result<PathBuf> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        bail!("Shell context menu requires a non-empty local path");
    }
    if trimmed.starts_with("trash://")
        || trimmed.starts_with("archive://")
        || crate::remote::is_remote_url(trimmed)
        || trimmed.starts_with("search://")
    {
        bail!("Windows Shell context menu is only available for local paths: {trimmed}");
    }
    let normalized = normalize_local_path(trimmed);
    if !normalized.exists() {
        bail!("Path does not exist: {}", normalized.display());
    }
    Ok(normalized)
}

/// Display the real Windows Explorer native `IContextMenu` at the current cursor position
/// on a dedicated STA thread (non-blocking for `owl-bridge` JSON-RPC stdin/stdout).
///
/// When `background` is `true` and `raw_path` is a directory, binds the folder's
/// `IShellFolder` and calls `CreateViewObject(IID_IContextMenu)` to obtain the
/// genuine folder-background context menu (View, Sort, Refresh, New >, Paste, Properties).
pub fn show_shell_context_menu(raw_path: &str, background: bool) -> Result<()> {
    let target = validate_context_menu_path(raw_path)?;
    let use_background = background && target.is_dir();
    let target_str = local_path_string(&target);

    std::thread::Builder::new()
        .name("owl-shell-ctxmenu".into())
        .spawn(move || {
            let _ = show_shell_context_menu_sta(&target_str, use_background);
        })
        .context("Spawn STA Windows Shell context menu thread")?;

    Ok(())
}

/// Bind `path_str` to its folder `IShellFolder` and call `CreateViewObject(IID_IContextMenu)`
/// to obtain the real Windows Explorer folder background context menu.
unsafe fn query_folder_background_context_menu(hwnd: isize, path_str: &str) -> *mut c_void {
    unsafe {
        let wide_path = wide_null(path_str);
        let mut item: *mut c_void = std::ptr::null_mut();
        let hr = SHCreateItemFromParsingName(
            wide_path.as_ptr(),
            std::ptr::null_mut(),
            &IID_ISHELL_ITEM,
            &mut item,
        );
        if hr < 0 || item.is_null() {
            return std::ptr::null_mut();
        }
        // IShellItem::BindToHandler is vtable slot 3.
        type BindToHandlerFn = unsafe extern "system" fn(
            *mut c_void,
            *mut c_void,
            *const GUID,
            *const GUID,
            *mut *mut c_void,
        ) -> i32;
        let ivt = *(item as *const *const *const c_void);
        let bind_to_handler: BindToHandlerFn = std::mem::transmute(*ivt.add(3));
        let mut folder: *mut c_void = std::ptr::null_mut();
        let bind_hr = bind_to_handler(
            item,
            std::ptr::null_mut(),
            &BHID_SF_OBJECT,
            &IID_ISHELL_FOLDER,
            &mut folder,
        );
        com_release(item);
        if bind_hr < 0 || folder.is_null() {
            return std::ptr::null_mut();
        }

        // IShellFolder::CreateViewObject is vtable slot 8.
        type CreateViewObjectFn =
            unsafe extern "system" fn(*mut c_void, isize, *const GUID, *mut *mut c_void) -> i32;
        let sf_vt = *(folder as *const *const *const c_void);
        let create_view_obj: CreateViewObjectFn = std::mem::transmute(*sf_vt.add(8));
        let mut ctx_menu: *mut c_void = std::ptr::null_mut();
        let vo_hr = create_view_obj(folder, hwnd, &IID_ICONTEXT_MENU, &mut ctx_menu);
        com_release(folder);
        if vo_hr < 0 {
            std::ptr::null_mut()
        } else {
            ctx_menu
        }
    }
}

fn show_shell_context_menu_sta(path_str: &str, background: bool) -> Result<()> {
    unsafe {
        let ole_hr = OleInitialize(std::ptr::null_mut());
        let should_uninit_ole = ole_hr == 0 || ole_hr == 1;
        let should_uninit_co = if !should_uninit_ole {
            let co = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            co.0 == 0 || co.0 == 1
        } else {
            false
        };

        let result = (|| -> Result<()> {
            let class_name = wide_null("OwlShellContextMenuHost");
            let hinst = GetModuleHandleW(std::ptr::null());
            let wc = WndClassExW {
                cbSize: std::mem::size_of::<WndClassExW>() as u32,
                style: 0,
                lpfnWndProc: shell_ctx_wnd_proc,
                cbClsExtra: 0,
                cbWndExtra: 0,
                hInstance: hinst,
                hIcon: 0,
                hCursor: 0,
                hbrBackground: 0,
                lpszMenuName: std::ptr::null(),
                lpszClassName: class_name.as_ptr(),
                hIconSm: 0,
            };
            let _ = RegisterClassExW(&wc);

            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW,
                class_name.as_ptr(),
                std::ptr::null(),
                WS_POPUP,
                0,
                0,
                1,
                1,
                0,
                0,
                hinst,
                std::ptr::null_mut(),
            );
            if hwnd == 0 {
                bail!("CreateWindowExW failed for Shell context menu host");
            }

            let inner = (|| -> Result<()> {
                let mut ctx_menu: *mut c_void = if background {
                    query_folder_background_context_menu(hwnd, path_str)
                } else {
                    std::ptr::null_mut()
                };

                if ctx_menu.is_null() {
                    let wide_path = wide_null(path_str);
                    let mut pidl: *mut c_void = std::ptr::null_mut();
                    let hr = SHParseDisplayName(
                        wide_path.as_ptr(),
                        std::ptr::null_mut(),
                        &mut pidl,
                        0,
                        std::ptr::null_mut(),
                    );
                    if hr < 0 || pidl.is_null() {
                        bail!("SHParseDisplayName failed ({hr:#x}) for {path_str}");
                    }

                    let mut parent_folder: *mut c_void = std::ptr::null_mut();
                    let mut child_pidl: *const c_void = std::ptr::null();
                    let bind_hr = SHBindToParent(
                        pidl,
                        &IID_ISHELL_FOLDER,
                        &mut parent_folder,
                        &mut child_pidl,
                    );
                    if bind_hr < 0 || parent_folder.is_null() || child_pidl.is_null() {
                        CoTaskMemFree(pidl.cast());
                        bail!("SHBindToParent failed ({bind_hr:#x})");
                    }

                    // IShellFolder::GetUIObjectOf is vtable slot 10.
                    type GetUiObjectOfFn = unsafe extern "system" fn(
                        *mut c_void,
                        isize,
                        u32,
                        *const *const c_void,
                        *const GUID,
                        *mut u32,
                        *mut *mut c_void,
                    ) -> i32;
                    let sf_vt = *(parent_folder as *const *const *const c_void);
                    let get_ui_obj: GetUiObjectOfFn = std::mem::transmute(*sf_vt.add(10));
                    let ui_hr = get_ui_obj(
                        parent_folder,
                        hwnd,
                        1,
                        &child_pidl,
                        &IID_ICONTEXT_MENU,
                        std::ptr::null_mut(),
                        &mut ctx_menu,
                    );
                    com_release(parent_folder);
                    CoTaskMemFree(pidl.cast());

                    if ui_hr < 0 || ctx_menu.is_null() {
                        bail!("IShellFolder::GetUIObjectOf(IContextMenu) failed ({ui_hr:#x})");
                    }
                }

                let hmenu = CreatePopupMenu();
                if hmenu == 0 {
                    com_release(ctx_menu);
                    bail!("CreatePopupMenu failed");
                }

                // IContextMenu::QueryContextMenu is vtable slot 3.
                type QueryContextMenuFn =
                    unsafe extern "system" fn(*mut c_void, isize, u32, u32, u32, u32) -> i32;
                let cm_vt = *(ctx_menu as *const *const *const c_void);
                let query_menu: QueryContextMenuFn = std::mem::transmute(*cm_vt.add(3));
                let q_hr = query_menu(ctx_menu, hmenu, 0, 1, 0x7FFF, CMF_NORMAL | CMF_EXPLORE);

                if q_hr >= 0 {
                    let cm3 = com_qi(ctx_menu, &IID_ICONTEXT_MENU3);
                    let cm2 = if cm3.is_null() {
                        com_qi(ctx_menu, &IID_ICONTEXT_MENU2)
                    } else {
                        std::ptr::null_mut()
                    };
                    ACTIVE_CTX_MENU3.with(|c| c.set(cm3));
                    ACTIVE_CTX_MENU2.with(|c| c.set(cm2));

                    let mut pt = WinPoint::default();
                    let _ = GetCursorPos(&mut pt);
                    let _ = SetForegroundWindow(hwnd);
                    let cmd = TrackPopupMenuEx(
                        hmenu,
                        TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_LEFTALIGN | TPM_TOPALIGN,
                        pt.x,
                        pt.y,
                        hwnd,
                        std::ptr::null(),
                    );
                    let _ = PostMessageW(hwnd, WM_NULL, 0, 0);

                    ACTIVE_CTX_MENU3.with(|c| c.set(std::ptr::null_mut()));
                    ACTIVE_CTX_MENU2.with(|c| c.set(std::ptr::null_mut()));
                    com_release(cm3);
                    com_release(cm2);

                    if cmd > 0 {
                        let offset = (cmd - 1) as usize;
                        let dir_w = background.then(|| wide_null(path_str));
                        let dir_a = background
                            .then(|| std::ffi::CString::new(path_str).ok())
                            .flatten();
                        let info = CmInvokeCommandInfoEx {
                            cbSize: std::mem::size_of::<CmInvokeCommandInfoEx>() as u32,
                            fMask: CMIC_MASK_UNICODE | CMIC_MASK_PTINVOKE,
                            hwnd,
                            lpVerb: offset as *const u8,
                            lpParameters: std::ptr::null(),
                            lpDirectory: dir_a
                                .as_ref()
                                .map(|c| c.as_ptr().cast())
                                .unwrap_or(std::ptr::null()),
                            nShow: SW_SHOWNORMAL.0,
                            dwHotKey: 0,
                            hIcon: 0,
                            lpTitle: std::ptr::null(),
                            lpVerbW: offset as *const u16,
                            lpParametersW: std::ptr::null(),
                            lpDirectoryW: dir_w
                                .as_ref()
                                .map(|w| w.as_ptr())
                                .unwrap_or(std::ptr::null()),
                            lpTitleW: std::ptr::null(),
                            ptInvoke: pt,
                        };
                        // IContextMenu::InvokeCommand is vtable slot 4.
                        type InvokeCommandFn =
                            unsafe extern "system" fn(*mut c_void, *const c_void) -> i32;
                        let invoke_cmd: InvokeCommandFn = std::mem::transmute(*cm_vt.add(4));
                        let _ = invoke_cmd(ctx_menu, &info as *const _ as *const c_void);
                    }
                }

                let _ = DestroyMenu(hmenu);
                com_release(ctx_menu);
                Ok(())
            })();

            let _ = DestroyWindow(hwnd);
            inner
        })();

        if should_uninit_ole {
            OleUninitialize();
        } else if should_uninit_co {
            CoUninitialize();
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn context_menu_struct_size_matches_win64_abi() {
        #[cfg(target_pointer_width = "64")]
        assert_eq!(std::mem::size_of::<CmInvokeCommandInfoEx>(), 104);
    }

    #[test]
    fn validate_context_menu_path_rejects_empty_virtual_and_missing_paths() {
        assert!(validate_context_menu_path("").is_err());
        assert!(validate_context_menu_path("   ").is_err());
        assert!(validate_context_menu_path("trash://item").is_err());
        assert!(validate_context_menu_path("sftp://host/var").is_err());
        assert!(validate_context_menu_path("archive://foo.zip").is_err());
        assert!(
            validate_context_menu_path("C:\\__owl_nonexistent_path_for_ctx_menu_test_999999__")
                .is_err()
        );
    }

    #[test]
    fn validate_context_menu_path_accepts_existing_local_dir() {
        let tmp = std::env::temp_dir();
        let resolved = validate_context_menu_path(&tmp.to_string_lossy())
            .expect("temp dir should validate for shell context menu");
        assert!(resolved.exists());
    }
}
