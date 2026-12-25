//! Startup transition guard (ADR 0073).
//!
//! NSH 0.8.0 shows a main window asked to open maximized in two steps on
//! the UI thread: `ShowWindow(SW_SHOW)` at its restored size, then, one
//! frame later, `ShowWindow(SW_MAXIMIZE)` (`window::show` →
//! `window_state::enter_held_mode`). Since the window keeps `WS_CAPTION`
//! (ADR 0060 §4), DWM animates both: the open transition and, ~30 ms later,
//! the maximize transition. On screen that reads as the window popping up
//! twice. NSH offers no hook between the two calls, and its vendored source
//! is not patched.
//!
//! The guard keeps the launch to one transition without touching NSH's
//! state: a thread-scoped `WH_CBT` hook on NSH's UI thread sees
//! `HCBT_MINMAX` synchronously *before* the startup maximize runs and turns
//! `DWMWA_TRANSITIONS_FORCEDISABLED` on for that window, so the open
//! transition plays and the maximize happens without a second animation.
//! A supervisor thread turns transitions back on shortly after and removes
//! the hook, so later minimize / maximize / restore transitions animate as
//! usual. It is one-shot and stands down by itself when no startup maximize
//! arrives within [`GUARD_LIFETIME`].
//!
//! It only acts in the process that owns the `NshWindow`s, i.e. the
//! in-process (`owl-native`) bridge of the packaged single exe. In the
//! `owl-bridge.exe` sidecar there are no such windows and it stands down.

#![allow(unsafe_code)]

use serde_json::{Value, json};
use std::collections::HashSet;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, EnumWindows, GetClassNameW, GetCursorPos, GetForegroundWindow,
    GetWindowThreadProcessId, HCBT_MINMAX, HHOOK, HTCLIENT, IsWindowVisible, MA_NOACTIVATE,
    PostMessageW, SW_MAXIMIZE, SetForegroundWindow, SetWindowsHookExW, UnhookWindowsHookEx, WH_CBT,
    WH_GETMESSAGE, WM_ACTIVATE, WM_CANCELMODE, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEACTIVATE,
    WM_NULL, WindowFromPoint,
};
use windows_core::BOOL;

/// Window class of every NSH top-level window.
pub const NSH_WINDOW_CLASS: &str = "NshWindow";
/// TitleBar height (logical DIPs) where clicks activate at once for caption/tabs.
pub const TITLEBAR_ACTIVATE_DIP: i32 = 48;
/// Subclass ID for non-activating drag-out on `NshWindow`.
const DRAG_NOACTIVATE_SUBCLASS_ID: usize = 0x4F57_4C31;
/// Custom posted message that runs an OLE drag job synchronously on `NshWindow`'s UI thread.
const WM_APP_UI_RUN: u32 = 0x8000 + 0x4F1;
/// Sent when mouse capture moves away from the window (e.g. Alt+Tab or system dialog).
const WM_CAPTURECHANGED: u32 = 0x0215;
/// Sent when a window is being destroyed.
const WM_NCDESTROY: u32 = 0x0082;
/// The guard stands down when no startup maximize arrives within this time.
pub const GUARD_LIFETIME: Duration = Duration::from_secs(15);
/// How long the guard waits for NSH's UI thread (its first `NshWindow`).
pub const FIND_UI_THREAD_TIMEOUT: Duration = Duration::from_secs(5);
/// Transitions stay off this long after the startup maximize: longer than
/// DWM's maximize animation, short enough that nobody minimizes before.
pub const RESTORE_TRANSITIONS_AFTER: Duration = Duration::from_millis(500);
/// `DWMWA_TRANSITIONS_FORCEDISABLED`.
const DWMWA_TRANSITIONS_FORCEDISABLED: u32 = 3;
const POLL: Duration = Duration::from_millis(2);

type SubclassProc = unsafe extern "system" fn(
    hwnd: *mut c_void,
    msg: u32,
    wparam: usize,
    lparam: isize,
    uid_subclass: usize,
    ref_data: usize,
) -> isize;

#[link(name = "dwmapi")]
unsafe extern "system" {
    fn DwmSetWindowAttribute(hwnd: *mut c_void, attr: u32, value: *const c_void, size: u32) -> i32;
}

#[link(name = "user32")]
unsafe extern "system" {
    fn GetDpiForWindow(hwnd: *mut c_void) -> u32;
    fn ReleaseCapture() -> i32;
    fn IsWindow(hwnd: *mut c_void) -> i32;
}

#[link(name = "comctl32")]
unsafe extern "system" {
    fn SetWindowSubclass(
        hwnd: *mut c_void,
        pfn_subclass: SubclassProc,
        uid_subclass: usize,
        ref_data: usize,
    ) -> i32;
    fn DefSubclassProc(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> isize;
}

/// What the hook does with one `HCBT_MINMAX`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    /// The startup maximize of a shown NSH window: maximize without a transition.
    Suppress,
    /// Anything else (minimize, restore, another window class, a hidden window).
    Ignore,
    /// The guard outlived [`GUARD_LIFETIME`]: let everything through and unhook.
    StandDown,
}

/// The guard's decision for one `HCBT_MINMAX` (`show_cmd` is its
/// `LOWORD(lParam)`), `elapsed` since the guard was armed.
pub fn startup_maximize_verdict(
    show_cmd: i32,
    is_nsh_window: bool,
    visible: bool,
    already_fired: bool,
    elapsed: Duration,
) -> Verdict {
    if already_fired {
        return Verdict::Ignore;
    }
    if elapsed > GUARD_LIFETIME {
        return Verdict::StandDown;
    }
    // SW_MAXIMIZE == SW_SHOWMAXIMIZED == 3.
    if show_cmd == SW_MAXIMIZE.0 && is_nsh_window && visible {
        Verdict::Suppress
    } else {
        Verdict::Ignore
    }
}

/// Where the guard is in its one run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GuardOutcome {
    /// The startup maximize ran without a transition; transitions are back on.
    Suppressed,
    /// No startup maximize within [`GUARD_LIFETIME`].
    NoMaximize,
    /// No `NshWindow` in this process (the sidecar, or a headless host).
    NoUiThread,
    /// `SetWindowsHookExW` failed.
    HookFailed,
}

static ARMED: AtomicBool = AtomicBool::new(false);
static FIRED: AtomicBool = AtomicBool::new(false);
static FIRED_COUNT: AtomicUsize = AtomicUsize::new(0);
static SUPPRESSED_HWND: AtomicIsize = AtomicIsize::new(0);
static ARMED_AT: Mutex<Option<Instant>> = Mutex::new(None);
static STAND_DOWN: AtomicBool = AtomicBool::new(false);
static PENDING_ACTIVATE_HWND: AtomicIsize = AtomicIsize::new(0);
static PRIMARY_NSH_HWND: AtomicIsize = AtomicIsize::new(0);
static SUBCLASSED_HWNDS: Mutex<Option<HashSet<isize>>> = Mutex::new(None);
static SUBCLASS_ATTACHED: AtomicBool = AtomicBool::new(false);

type WindowEventCallback = Arc<dyn Fn(&str, Value) + Send + Sync>;
static WINDOW_EVENT_SINK: Mutex<Option<WindowEventCallback>> = Mutex::new(None);

/// Registers the bridge event callback so Win32 deactivation / capture loss
/// can immediately clear any in-progress frontend drag state.
pub fn set_event_sink(sink: WindowEventCallback) {
    *WINDOW_EVENT_SINK.lock().unwrap_or_else(|p| p.into_inner()) = Some(sink);
}

fn emit_window_event(event: &str, reason: &str) {
    let cb = WINDOW_EVENT_SINK
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .clone();
    if let Some(cb) = cb {
        cb(event, json!({ "reason": reason }));
    }
}

/// Pure policy mapping Win32 focus/capture messages to bridge lifecycle events.
pub fn window_focus_event(msg: u32, wparam: usize) -> Option<(&'static str, &'static str)> {
    match msg {
        WM_ACTIVATE => {
            if (wparam & 0xFFFF) == 0 {
                Some(("window.deactivated", "inactive"))
            } else {
                Some(("window.activated", "active"))
            }
        }
        WM_CAPTURECHANGED => Some(("window.deactivated", "captureChanged")),
        WM_CANCELMODE => Some(("window.deactivated", "cancelMode")),
        _ => None,
    }
}

struct UiThreadJob(Box<dyn FnOnce() + Send>);

fn active_subclassed_hwnd() -> Option<HWND> {
    let raw = PRIMARY_NSH_HWND.load(Ordering::SeqCst);
    if raw != 0 && unsafe { IsWindow(raw as *mut c_void) } != 0 {
        return Some(HWND(raw as *mut c_void));
    }
    let guard = SUBCLASSED_HWNDS.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(set) = guard.as_ref() {
        for &candidate in set {
            if candidate != 0 && unsafe { IsWindow(candidate as *mut c_void) } != 0 {
                PRIMARY_NSH_HWND.store(candidate, Ordering::SeqCst);
                return Some(HWND(candidate as *mut c_void));
            }
        }
    }
    None
}

/// How long a drag-out waits for the UI-thread subclass to attach lazily.
const LAZY_SUBCLASS_TIMEOUT: Duration = Duration::from_millis(750);

/// Attaches the drag subclass to this process's `NshWindow`s when the
/// startup guard did not: the guard installs it only during its one run
/// (it can miss a window that showed late, and a recreated window has none).
/// A thread-scoped `WH_GETMESSAGE` hook runs the install on the UI thread,
/// then is removed. `None` when the process has no `NshWindow`.
fn ensure_drag_subclass(timeout: Duration) -> Option<HWND> {
    if let Some(hwnd) = active_subclassed_hwnd() {
        return Some(hwnd);
    }
    let pid = std::process::id();
    let tid = find_ui_thread(pid)?;
    SUBCLASS_ATTACHED.store(false, Ordering::SeqCst);
    // SAFETY: a thread-scoped hook on a thread of this process whose
    // procedure lives in this module; removed below.
    let hook = unsafe { SetWindowsHookExW(WH_GETMESSAGE, Some(getmsg_proc), None, tid) }.ok()?;
    let start = Instant::now();
    while !SUBCLASS_ATTACHED.load(Ordering::SeqCst) && start.elapsed() < timeout {
        // Wake the UI thread's `GetMessage` so the hook runs.
        for hwnd in find_nsh_windows(pid) {
            let _ = unsafe { PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0)) };
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    // SAFETY: the hook installed above, removed once.
    let _ = unsafe { UnhookWindowsHookEx(hook) };
    active_subclassed_hwnd()
}

/// Runs `f` on the active in-process `NshWindow` UI thread after calling `ReleaseCapture()`.
///
/// Windows `DoDragDrop` requires running on the same STA thread that owns `SetCapture` from
/// `WM_LBUTTONDOWN`; calling it on a separate worker thread stalls capture hand-off and fails
/// to drop onto Explorer, WeChat, Telegram, or browsers. Returns `Ok(None)` in sidecar mode
/// (no `NshWindow` in this process). In-process, a window the subclass cannot reach is an
/// error rather than a silent fallback to a thread whose drag can never take the capture.
pub fn run_on_ui_thread_for_drag<T, F>(f: F) -> anyhow::Result<Option<T>>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    let Some(hwnd) = ensure_drag_subclass(LAZY_SUBCLASS_TIMEOUT) else {
        if find_nsh_windows(std::process::id()).is_empty() {
            return Ok(None);
        }
        anyhow::bail!("OwlCommander's window could not take over the drag; try again");
    };
    let (tx, rx) = std::sync::mpsc::sync_channel::<T>(1);
    let raw = Box::into_raw(Box::new(UiThreadJob(Box::new(move || {
        let _ = tx.send(f());
    }))));
    let posted =
        unsafe { PostMessageW(Some(hwnd), WM_APP_UI_RUN, WPARAM(0), LPARAM(raw as isize)) };
    if posted.is_err() {
        // SAFETY: `PostMessageW` rejected the message, so ownership never moved to `WndProc`.
        unsafe { drop(Box::from_raw(raw)) };
        anyhow::bail!("PostMessageW to NshWindow UI thread failed");
    }
    Ok(Some(rx.recv().map_err(|_| {
        anyhow::anyhow!("NshWindow UI drag job ended without a result")
    })?))
}

/// How `WM_MOUSEACTIVATE` behaves on a background `NshWindow` click.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MouseActivateVerdict {
    /// Activate at once (already foreground, non-client area, right/middle button, or TitleBar).
    PassThrough,
    /// Return `MA_NOACTIVATE` and only bring OwlCommander forward on `WM_LBUTTONUP` if no `dnd.dragOut` ran.
    DeferToMouseUp,
}

/// Pure policy decision for `WM_MOUSEACTIVATE` on an `NshWindow` client-area click.
pub fn mouse_activate_verdict(
    already_foreground: bool,
    hit_test: u16,
    mouse_msg: u32,
    client_y_px: i32,
    dpi: u32,
) -> MouseActivateVerdict {
    if already_foreground || u32::from(hit_test) != HTCLIENT || mouse_msg != WM_LBUTTONDOWN {
        return MouseActivateVerdict::PassThrough;
    }
    let scale_dpi = dpi.max(96) as i32;
    let threshold_px = (TITLEBAR_ACTIVATE_DIP * scale_dpi) / 96;
    if client_y_px < threshold_px {
        MouseActivateVerdict::PassThrough
    } else {
        MouseActivateVerdict::DeferToMouseUp
    }
}

/// Clears any deferred foreground activation (called when outbound `DoDragDrop` begins/ends).
pub fn cancel_pending_mouse_activate() {
    PENDING_ACTIVATE_HWND.store(0, Ordering::SeqCst);
}

/// Returns `true` when the OS cursor currently sits over a window owned by a different process
/// (e.g. a floating Telegram/WeChat/Chrome window sitting in front of a maximized OwlCommander).
pub fn cursor_over_other_window() -> bool {
    let mut pt = POINT::default();
    if unsafe { GetCursorPos(&mut pt) }.is_err() {
        return false;
    }
    let hit = unsafe { WindowFromPoint(pt) };
    if hit.0.is_null() {
        return false;
    }
    let mut owner_pid = 0u32;
    let _ = unsafe { GetWindowThreadProcessId(hit, Some(&mut owner_pid)) };
    owner_pid != 0 && owner_pid != std::process::id()
}

fn find_nsh_windows(pid: u32) -> Vec<HWND> {
    struct Ctx {
        pid: u32,
        hwnds: Vec<HWND>,
    }
    unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = unsafe { &mut *(lparam.0 as *mut Ctx) };
        let mut owner = 0u32;
        let _ = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut owner)) };
        if owner == ctx.pid && class_is_nsh(hwnd) {
            ctx.hwnds.push(hwnd);
        }
        BOOL(1)
    }
    let mut ctx = Ctx {
        pid,
        hwnds: Vec::new(),
    };
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&mut ctx as *mut Ctx as isize)) };
    ctx.hwnds
}

/// Subclass installed on `NshWindow`s on the UI thread so dragging a file from a background
/// OwlCommander window out to a foreground window (Telegram, Explorer, Chrome) never pulls
/// OwlCommander in front of the destination window.
unsafe extern "system" fn drag_noactivate_subclass_proc(
    hwnd: *mut c_void,
    msg: u32,
    wparam: usize,
    lparam: isize,
    _uid_subclass: usize,
    _ref_data: usize,
) -> isize {
    let win = HWND(hwnd);
    match msg {
        WM_MOUSEACTIVATE => {
            let fg = unsafe { GetForegroundWindow() };
            let hit_test = (lparam & 0xFFFF) as u16;
            let mouse_msg = ((lparam >> 16) & 0xFFFF) as u32;
            let mut pt = POINT::default();
            let _ = unsafe { GetCursorPos(&mut pt) };
            let _ = unsafe { ScreenToClient(win, &mut pt) };
            let dpi = unsafe { GetDpiForWindow(hwnd) };
            if mouse_activate_verdict(fg == win, hit_test, mouse_msg, pt.y, dpi)
                == MouseActivateVerdict::DeferToMouseUp
            {
                PENDING_ACTIVATE_HWND.store(hwnd as isize, Ordering::SeqCst);
                return MA_NOACTIVATE as isize;
            }
            let _ = PENDING_ACTIVATE_HWND.compare_exchange(
                hwnd as isize,
                0,
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
        }
        WM_LBUTTONUP => {
            let ret = unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
            if PENDING_ACTIVATE_HWND.swap(0, Ordering::SeqCst) == hwnd as isize
                && !cursor_over_other_window()
            {
                let _ = unsafe { SetForegroundWindow(win) };
            }
            return ret;
        }
        WM_ACTIVATE => {
            let _ = PENDING_ACTIVATE_HWND.compare_exchange(
                hwnd as isize,
                0,
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
            if let Some((ev, reason)) = window_focus_event(msg, wparam) {
                emit_window_event(ev, reason);
            }
        }
        WM_CAPTURECHANGED | WM_CANCELMODE => {
            let _ = PENDING_ACTIVATE_HWND.compare_exchange(
                hwnd as isize,
                0,
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
            if let Some((ev, reason)) = window_focus_event(msg, wparam) {
                emit_window_event(ev, reason);
            }
        }
        WM_APP_UI_RUN => {
            if lparam != 0 {
                // SAFETY: `raw` was allocated with `Box::into_raw` by `run_on_ui_thread_for_drag`.
                let job = unsafe { Box::from_raw(lparam as *mut UiThreadJob) };
                let _ = unsafe { ReleaseCapture() };
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| (job.0)()));
            }
            return 0;
        }
        WM_NCDESTROY => {
            let key = hwnd as isize;
            let _ = PRIMARY_NSH_HWND.compare_exchange(key, 0, Ordering::SeqCst, Ordering::SeqCst);
            let _ =
                PENDING_ACTIVATE_HWND.compare_exchange(key, 0, Ordering::SeqCst, Ordering::SeqCst);
            let mut guard = SUBCLASSED_HWNDS.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(set) = guard.as_mut() {
                set.remove(&key);
            }
        }
        _ => {}
    }
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

fn ensure_nsh_subclasses_on_ui_thread() {
    let hwnds = find_nsh_windows(std::process::id());
    if hwnds.is_empty() {
        return;
    }
    let mut guard = SUBCLASSED_HWNDS.lock().unwrap_or_else(|p| p.into_inner());
    let set = guard.get_or_insert_with(HashSet::new);
    for hwnd in hwnds {
        let key = hwnd.0 as isize;
        if set.insert(key) {
            let ok = unsafe {
                SetWindowSubclass(
                    hwnd.0,
                    drag_noactivate_subclass_proc,
                    DRAG_NOACTIVATE_SUBCLASS_ID,
                    0,
                )
            };
            if ok != 0 {
                PRIMARY_NSH_HWND.store(key, Ordering::SeqCst);
                SUBCLASS_ATTACHED.store(true, Ordering::SeqCst);
            } else {
                set.remove(&key);
            }
        }
    }
}

/// Runs once on NSH's UI thread via `WH_GETMESSAGE` to install the non-activating subclass.
unsafe extern "system" fn getmsg_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && !SUBCLASS_ATTACHED.load(Ordering::SeqCst) {
        ensure_nsh_subclasses_on_ui_thread();
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

fn armed_elapsed() -> Duration {
    ARMED_AT
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .map(|t| t.elapsed())
        .unwrap_or_default()
}

fn class_is_nsh(hwnd: HWND) -> bool {
    let mut buf = [0u16; 64];
    // SAFETY: a query into a local buffer.
    let len = unsafe { GetClassNameW(hwnd, &mut buf) };
    len > 0 && String::from_utf16_lossy(&buf[..len as usize]) == NSH_WINDOW_CLASS
}

fn set_transitions_disabled(hwnd: isize, disabled: bool) -> bool {
    let value: i32 = i32::from(disabled);
    // SAFETY: a plain attribute call with a local 4-byte BOOL.
    let hr = unsafe {
        DwmSetWindowAttribute(
            hwnd as *mut c_void,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            (&value as *const i32).cast(),
            std::mem::size_of::<i32>() as u32,
        )
    };
    hr >= 0
}

/// The `WH_CBT` procedure; runs on NSH's UI thread, synchronously before
/// each minimize / maximize / restore.
unsafe extern "system" fn cbt_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HCBT_MINMAX as i32 {
        let hwnd = HWND(wparam.0 as *mut c_void);
        let show_cmd = (lparam.0 & 0xFFFF) as i32;
        // SAFETY: a query on the window the hook was handed.
        let visible = unsafe { IsWindowVisible(hwnd) }.as_bool();
        match startup_maximize_verdict(
            show_cmd,
            class_is_nsh(hwnd),
            visible,
            FIRED.load(Ordering::SeqCst),
            armed_elapsed(),
        ) {
            Verdict::Suppress => {
                set_transitions_disabled(hwnd.0 as isize, true);
                SUPPRESSED_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
                FIRED_COUNT.fetch_add(1, Ordering::SeqCst);
                FIRED.store(true, Ordering::SeqCst);
            }
            Verdict::StandDown => STAND_DOWN.store(true, Ordering::SeqCst),
            Verdict::Ignore => {}
        }
    }
    // SAFETY: passes the event on unchanged (the hook never blocks one).
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

/// The thread that owns this process's first `NshWindow`, if any yet.
pub fn find_ui_thread(pid: u32) -> Option<u32> {
    struct Ctx {
        pid: u32,
        tid: Option<u32>,
    }
    unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
        // SAFETY: `lparam` is the `Ctx` below, alive for the enumeration.
        let ctx = unsafe { &mut *(lparam.0 as *mut Ctx) };
        let mut owner = 0u32;
        // SAFETY: a query with a local out value.
        let tid = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut owner)) };
        if owner == ctx.pid && class_is_nsh(hwnd) {
            ctx.tid = Some(tid);
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut ctx = Ctx { pid, tid: None };
    // SAFETY: the callback only touches `ctx`, which outlives the call.
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&mut ctx as *mut Ctx as isize)) };
    ctx.tid
}

/// Timing of one guard run (tests shorten it).
#[derive(Clone, Copy, Debug)]
pub struct GuardTiming {
    pub find_ui_thread: Duration,
    pub lifetime: Duration,
    pub restore_after: Duration,
}

impl Default for GuardTiming {
    fn default() -> Self {
        Self {
            find_ui_thread: FIND_UI_THREAD_TIMEOUT,
            lifetime: GUARD_LIFETIME,
            restore_after: RESTORE_TRANSITIONS_AFTER,
        }
    }
}

/// One guard run, blocking (call it on its own thread): finds NSH's UI
/// thread in `pid`, hooks it, waits for the startup maximize, turns
/// transitions back on after `restore_after` and unhooks.
pub fn supervise(pid: u32, timing: GuardTiming) -> GuardOutcome {
    *ARMED_AT.lock().unwrap_or_else(|p| p.into_inner()) = Some(Instant::now());
    FIRED.store(false, Ordering::SeqCst);
    STAND_DOWN.store(false, Ordering::SeqCst);
    SUPPRESSED_HWND.store(0, Ordering::SeqCst);

    let start = Instant::now();
    let tid = loop {
        if let Some(tid) = find_ui_thread(pid) {
            break tid;
        }
        if start.elapsed() > timing.find_ui_thread {
            return GuardOutcome::NoUiThread;
        }
        std::thread::sleep(POLL);
    };
    // SAFETY: a thread-scoped hook on a thread of this process whose
    // procedure lives in this module (so no module handle is needed).
    let hook: HHOOK = match unsafe { SetWindowsHookExW(WH_CBT, Some(cbt_proc), None, tid) } {
        Ok(h) => h,
        Err(e) => {
            log::warn!("startup guard: SetWindowsHookExW failed: {e}");
            return GuardOutcome::HookFailed;
        }
    };
    SUBCLASS_ATTACHED.store(false, Ordering::SeqCst);
    let getmsg_hook =
        unsafe { SetWindowsHookExW(WH_GETMESSAGE, Some(getmsg_proc), None, tid) }.ok();
    for hwnd in find_nsh_windows(pid) {
        let _ = unsafe { PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0)) };
    }
    let outcome = loop {
        if let Some(gh) = getmsg_hook
            && SUBCLASS_ATTACHED.load(Ordering::SeqCst)
        {
            let _ = unsafe { UnhookWindowsHookEx(gh) };
        }
        if FIRED.load(Ordering::SeqCst) {
            std::thread::sleep(timing.restore_after);
            set_transitions_disabled(SUPPRESSED_HWND.load(Ordering::SeqCst), false);
            break GuardOutcome::Suppressed;
        }
        if STAND_DOWN.load(Ordering::SeqCst) || start.elapsed() > timing.lifetime {
            break GuardOutcome::NoMaximize;
        }
        std::thread::sleep(POLL);
    };
    if let Some(gh) = getmsg_hook {
        let _ = unsafe { UnhookWindowsHookEx(gh) };
    }
    // SAFETY: the hook this run installed, removed once.
    let _ = unsafe { UnhookWindowsHookEx(hook) };
    outcome
}

/// Arms the guard once per process on a background thread and returns at
/// once: `"watching"` the first time, `"already-armed"` afterwards.
pub fn arm() -> &'static str {
    if ARMED.swap(true, Ordering::SeqCst) {
        return "already-armed";
    }
    let pid = std::process::id();
    let spawned = std::thread::Builder::new()
        .name("owl-startup-guard".into())
        .spawn(move || {
            let outcome = supervise(pid, GuardTiming::default());
            log::info!("startup guard: {outcome:?}");
        });
    if spawned.is_err() {
        return "spawn-failed";
    }
    "watching"
}

/// How many startup maximizes the guard has suppressed (diagnostics).
pub fn suppressed_count() -> usize {
    FIRED_COUNT.load(Ordering::SeqCst)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use windows::Win32::UI::WindowsAndMessaging::{
        CW_USEDEFAULT, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, IsZoomed,
        MSG, PM_REMOVE, PeekMessageW, SW_MINIMIZE, SW_RESTORE, SW_SHOWNOACTIVATE, ShowWindow,
        TranslateMessage, WINDOW_EX_STYLE, WS_OVERLAPPEDWINDOW,
    };
    use windows::core::PCWSTR;

    /// `supervise` owns process-wide hook state: one guard test at a time.
    static SERIAL: Mutex<()> = Mutex::new(());

    #[test]
    fn verdict_suppresses_only_the_first_maximize_of_a_shown_nsh_window() {
        let t = Duration::from_millis(900);
        assert_eq!(
            startup_maximize_verdict(3, true, true, false, t),
            Verdict::Suppress
        );
        // Minimize (6), restore (9), show-normal (1) pass through.
        for cmd in [1, 6, 9] {
            assert_eq!(
                startup_maximize_verdict(cmd, true, true, false, t),
                Verdict::Ignore
            );
        }
        // Another class, a hidden window, or a second maximize pass through.
        assert_eq!(
            startup_maximize_verdict(3, false, true, false, t),
            Verdict::Ignore
        );
        assert_eq!(
            startup_maximize_verdict(3, true, false, false, t),
            Verdict::Ignore
        );
        assert_eq!(
            startup_maximize_verdict(3, true, true, true, t),
            Verdict::Ignore
        );
        // Too late: the guard stands down instead of eating a user's maximize.
        let late = GUARD_LIFETIME + Duration::from_millis(1);
        assert_eq!(
            startup_maximize_verdict(3, true, true, false, late),
            Verdict::StandDown
        );
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn CreateDesktopW(
            name: *const u16,
            device: *const u16,
            devmode: *const c_void,
            flags: u32,
            access: u32,
            sa: *const c_void,
        ) -> isize;
        fn SetThreadDesktop(desk: isize) -> i32;
        fn RegisterClassW(wc: *const RawWndClass) -> u16;
    }

    /// `WNDCLASSW` without the `Win32_Graphics_Gdi` feature (handles as integers).
    #[repr(C)]
    struct RawWndClass {
        style: u32,
        wnd_proc: unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT,
        cls_extra: i32,
        wnd_extra: i32,
        instance: isize,
        icon: isize,
        cursor: isize,
        background: isize,
        menu_name: *const u16,
        class_name: *const u16,
    }

    unsafe extern "system" fn wnd_proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        // SAFETY: forwarding a message for our own window.
        unsafe { DefWindowProcW(h, m, w, l) }
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn pump_for(d: Duration) {
        let end = Instant::now() + d;
        while Instant::now() < end {
            let mut msg = MSG::default();
            // SAFETY: a standard message pump on this thread.
            unsafe {
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    /// Env var that makes the e2e test run its body (in the child process).
    const E2E_CHILD_ENV: &str = "OWL_STARTUP_GUARD_E2E_CHILD";
    const E2E_TEST_NAME: &str =
        "startup_window::tests::guard_hooks_the_ui_thread_and_suppresses_only_the_startup_maximize";
    /// Hard deadline for the child; the body itself needs about one second.
    const E2E_DEADLINE: Duration = Duration::from_secs(30);
    /// Bound for every wait inside the body.
    const STEP: Duration = Duration::from_secs(10);

    /// The whole path on a real window, on a private desktop so nothing
    /// shows on the user's screen: NSH's show → maximize sequence is hooked,
    /// the maximize is suppressed once, the guard unhooks, and a later
    /// minimize / maximize goes through untouched.
    ///
    /// The body runs in its own child process (this test binary re-run with
    /// `--exact`) under a hard deadline. In the shared test process, tearing
    /// the window down could block indefinitely while the in-process bridge
    /// tests run their STA/shell threads concurrently (seen as an 18-minute
    /// hang of the whole suite), so the real-window path is isolated and can
    /// never hang `cargo test`.
    #[test]
    fn guard_hooks_the_ui_thread_and_suppresses_only_the_startup_maximize() {
        if std::env::var_os(E2E_CHILD_ENV).is_some() {
            guard_e2e_body();
            return;
        }
        let exe = std::env::current_exe().expect("test binary path");
        let mut child = std::process::Command::new(exe)
            .args([E2E_TEST_NAME, "--exact", "--nocapture", "--test-threads=1"])
            .env(E2E_CHILD_ENV, "1")
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .expect("spawn the e2e child");
        let started = Instant::now();
        let status = loop {
            if let Some(status) = child.try_wait().expect("poll the e2e child") {
                break Some(status);
            }
            if started.elapsed() > E2E_DEADLINE {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        let out = child.wait_with_output().map(|o| {
            format!(
                "{}{}",
                String::from_utf8_lossy(&o.stdout),
                String::from_utf8_lossy(&o.stderr)
            )
        });
        let out = out.unwrap_or_default();
        let status =
            status.unwrap_or_else(|| panic!("e2e child exceeded {E2E_DEADLINE:?}:\n{out}"));
        assert!(status.success(), "e2e child failed ({status}):\n{out}");
        // The child really ran the body (not "0 tests" from a stale filter).
        assert!(
            out.contains("1 passed"),
            "e2e child did not run the test:\n{out}"
        );
    }

    /// The real-window body; only ever runs in the isolated child process.
    fn guard_e2e_body() {
        let _serial = SERIAL.lock().unwrap_or_else(|p| p.into_inner());
        // SAFETY: a fresh desktop for the test's threads only.
        let desk = unsafe {
            CreateDesktopW(
                wide(&format!("owl-startup-guard-{}", std::process::id())).as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                0x1000_0000, // GENERIC_ALL
                std::ptr::null(),
            )
        };
        assert_ne!(desk, 0, "CreateDesktopW");

        let (ready_tx, ready_rx) = mpsc::channel::<()>();
        let (go_tx, go_rx) = mpsc::channel::<()>();
        let (done_tx, done_rx) = mpsc::channel::<(bool, isize)>();
        let (exit_tx, exit_rx) = mpsc::channel::<()>();
        std::thread::spawn(move || {
            // SAFETY: a new thread with no windows or hooks yet.
            assert_ne!(
                unsafe { SetThreadDesktop(desk) },
                0,
                "SetThreadDesktop (ui)"
            );
            let class = wide(NSH_WINDOW_CLASS);
            let wc = RawWndClass {
                style: 0,
                wnd_proc,
                cls_extra: 0,
                wnd_extra: 0,
                instance: 0,
                icon: 0,
                cursor: 0,
                background: 0,
                menu_name: std::ptr::null(),
                class_name: class.as_ptr(),
            };
            // SAFETY: registering and creating a plain test window.
            let hwnd = unsafe {
                RegisterClassW(&wc);
                CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    PCWSTR(class.as_ptr()),
                    PCWSTR(wide("guard test").as_ptr()),
                    WS_OVERLAPPEDWINDOW,
                    CW_USEDEFAULT,
                    CW_USEDEFAULT,
                    400,
                    300,
                    None,
                    None,
                    None,
                    None,
                )
            }
            .expect("CreateWindowExW");
            let _ = ready_tx.send(());
            // Wait (bounded) for the hook, keeping the queue alive.
            let waited = Instant::now();
            while go_rx.try_recv().is_err() && waited.elapsed() < STEP {
                pump_for(Duration::from_millis(5));
            }
            // NSH's startup sequence: show at the restored size, then maximize.
            // SAFETY: plain calls on our own window.
            unsafe {
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                let _ = ShowWindow(hwnd, SW_MAXIMIZE);
            }
            // SAFETY: a query on our own window.
            let zoomed = unsafe { IsZoomed(hwnd) }.as_bool();
            pump_for(Duration::from_millis(300));
            let _ = done_tx.send((zoomed, hwnd.0 as isize));
            // After the guard: a user's minimize and maximize pass through.
            pump_for(Duration::from_millis(400));
            // SAFETY: plain calls on our own window.
            unsafe {
                let _ = ShowWindow(hwnd, SW_MINIMIZE);
                let _ = ShowWindow(hwnd, SW_RESTORE);
                let _ = ShowWindow(hwnd, SW_MAXIMIZE);
                let _ = DestroyWindow(hwnd);
            }
            let _ = exit_tx.send(());
        });

        ready_rx.recv_timeout(STEP).expect("ui window created");
        let before = suppressed_count();
        let (sup_tx, sup_rx) = mpsc::channel::<GuardOutcome>();
        std::thread::spawn(move || {
            // SAFETY: a new thread with no windows or hooks yet.
            assert_ne!(
                unsafe { SetThreadDesktop(desk) },
                0,
                "SetThreadDesktop (guard)"
            );
            let outcome = supervise(
                std::process::id(),
                GuardTiming {
                    find_ui_thread: Duration::from_secs(2),
                    lifetime: Duration::from_secs(5),
                    restore_after: Duration::from_millis(100),
                },
            );
            let _ = sup_tx.send(outcome);
        });
        // Let the guard find the window and hook its thread.
        std::thread::sleep(Duration::from_millis(150));
        let _ = go_tx.send(());
        let (zoomed, hwnd) = done_rx.recv_timeout(STEP).expect("ui maximized");
        let outcome = sup_rx.recv_timeout(STEP).expect("guard finished");
        exit_rx.recv_timeout(STEP).expect("ui thread finished");

        assert!(zoomed, "the maximize itself still happens");
        assert_eq!(outcome, GuardOutcome::Suppressed);
        assert_eq!(SUPPRESSED_HWND.load(Ordering::SeqCst), hwnd);
        // One-shot: the later minimize / maximize were not suppressed.
        assert_eq!(suppressed_count(), before + 1);
    }

    #[test]
    fn guard_stands_down_without_nsh_windows() {
        let _serial = SERIAL.lock().unwrap_or_else(|p| p.into_inner());
        // A pid with no windows (the sidecar case): nothing is hooked.
        let outcome = supervise(
            u32::MAX - 1,
            GuardTiming {
                find_ui_thread: Duration::from_millis(30),
                lifetime: Duration::from_millis(50),
                restore_after: Duration::from_millis(10),
            },
        );
        assert_eq!(outcome, GuardOutcome::NoUiThread);
    }

    #[test]
    fn mouse_activate_defers_only_background_client_left_clicks_below_titlebar() {
        // Background click in file pane area (96 DPI, below 48 px titlebar) -> defer activation.
        assert_eq!(
            mouse_activate_verdict(false, HTCLIENT as u16, WM_LBUTTONDOWN, 120, 96),
            MouseActivateVerdict::DeferToMouseUp
        );
        // Same click at 150% DPI (144 DPI -> 72 px titlebar): y=60 is inside titlebar, y=80 is below.
        assert_eq!(
            mouse_activate_verdict(false, HTCLIENT as u16, WM_LBUTTONDOWN, 60, 144),
            MouseActivateVerdict::PassThrough
        );
        assert_eq!(
            mouse_activate_verdict(false, HTCLIENT as u16, WM_LBUTTONDOWN, 80, 144),
            MouseActivateVerdict::DeferToMouseUp
        );
        // Already foreground, non-client area, or right-click pass through immediately.
        assert_eq!(
            mouse_activate_verdict(true, HTCLIENT as u16, WM_LBUTTONDOWN, 120, 96),
            MouseActivateVerdict::PassThrough
        );
        assert_eq!(
            mouse_activate_verdict(false, 2 /* HTCAPTION */, WM_LBUTTONDOWN, 120, 96),
            MouseActivateVerdict::PassThrough
        );
        assert_eq!(
            mouse_activate_verdict(
                false,
                HTCLIENT as u16,
                0x0204, /* WM_RBUTTONDOWN */
                120,
                96
            ),
            MouseActivateVerdict::PassThrough
        );
    }

    #[test]
    fn cancel_pending_mouse_activate_clears_deferred_hwnd() {
        let _serial = SERIAL.lock().unwrap_or_else(|p| p.into_inner());
        PENDING_ACTIVATE_HWND.store(0x1234, Ordering::SeqCst);
        cancel_pending_mouse_activate();
        assert_eq!(PENDING_ACTIVATE_HWND.load(Ordering::SeqCst), 0);
    }

    /// A synthetic `NshWindow` on its own pumping thread; `preinstall` puts
    /// the drag subclass on it the way the startup guard does.
    fn drag_runner_on_synthetic_window(preinstall: bool) {
        let (ready_tx, ready_rx) = mpsc::channel::<(isize, std::thread::ThreadId)>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let ui = std::thread::spawn(move || {
            let class = wide(NSH_WINDOW_CLASS);
            let wc = RawWndClass {
                style: 0,
                wnd_proc,
                cls_extra: 0,
                wnd_extra: 0,
                instance: 0,
                icon: 0,
                cursor: 0,
                background: 0,
                menu_name: std::ptr::null(),
                class_name: class.as_ptr(),
            };
            let hwnd = unsafe {
                RegisterClassW(&wc);
                CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    PCWSTR(class.as_ptr()),
                    PCWSTR(wide("drag runner test").as_ptr()),
                    WS_OVERLAPPEDWINDOW,
                    CW_USEDEFAULT,
                    CW_USEDEFAULT,
                    200,
                    120,
                    None,
                    None,
                    None,
                    None,
                )
            }
            .expect("synthetic NshWindow");
            if preinstall {
                let ok = unsafe {
                    SetWindowSubclass(
                        hwnd.0,
                        drag_noactivate_subclass_proc,
                        DRAG_NOACTIVATE_SUBCLASS_ID,
                        0,
                    )
                };
                assert_ne!(ok, 0);
                PRIMARY_NSH_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
            }
            let _ = ready_tx.send((hwnd.0 as isize, std::thread::current().id()));
            while stop_rx.try_recv().is_err() {
                let mut msg = MSG::default();
                while unsafe { PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE) }.as_bool() {
                    unsafe {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
                std::thread::sleep(Duration::from_millis(2));
            }
            unsafe {
                let _ = DestroyWindow(hwnd);
            }
        });
        let (hwnd, ui_tid) = ready_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_ne!(hwnd, 0);
        let ran_tid = run_on_ui_thread_for_drag(|| std::thread::current().id())
            .unwrap()
            .expect("active subclassed window");
        assert_eq!(ran_tid, ui_tid);
        assert_eq!(PRIMARY_NSH_HWND.load(Ordering::SeqCst), hwnd);
        let _ = stop_tx.send(());
        let _ = ui.join();
        // The destroyed window left the registry (WM_NCDESTROY).
        assert_eq!(PRIMARY_NSH_HWND.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn ui_thread_runner_executes_closure_on_nsh_ui_thread() {
        let _serial = SERIAL.lock().unwrap_or_else(|p| p.into_inner());
        drag_runner_on_synthetic_window(true);
    }

    #[test]
    fn ui_thread_runner_attaches_the_subclass_lazily_when_the_guard_missed_the_window() {
        let _serial = SERIAL.lock().unwrap_or_else(|p| p.into_inner());
        PRIMARY_NSH_HWND.store(0, Ordering::SeqCst);
        *SUBCLASSED_HWNDS.lock().unwrap_or_else(|p| p.into_inner()) = None;
        SUBCLASS_ATTACHED.store(true, Ordering::SeqCst); // a guard run that ended long ago
        drag_runner_on_synthetic_window(false);
    }

    #[test]
    fn ui_thread_runner_stands_down_without_nsh_windows() {
        let _serial = SERIAL.lock().unwrap_or_else(|p| p.into_inner());
        PRIMARY_NSH_HWND.store(0, Ordering::SeqCst);
        *SUBCLASSED_HWNDS.lock().unwrap_or_else(|p| p.into_inner()) = None;
        assert!(find_nsh_windows(std::process::id()).is_empty());
        assert!(run_on_ui_thread_for_drag(|| 1).unwrap().is_none());
    }

    #[test]
    fn window_focus_event_emits_deactivated_on_inactive_capture_and_cancel() {
        assert_eq!(
            window_focus_event(WM_ACTIVATE, 0),
            Some(("window.deactivated", "inactive"))
        );
        assert_eq!(
            window_focus_event(WM_ACTIVATE, 1),
            Some(("window.activated", "active"))
        );
        assert_eq!(
            window_focus_event(WM_ACTIVATE, 2),
            Some(("window.activated", "active"))
        );
        assert_eq!(
            window_focus_event(WM_CAPTURECHANGED, 0),
            Some(("window.deactivated", "captureChanged"))
        );
        assert_eq!(
            window_focus_event(WM_CANCELMODE, 0),
            Some(("window.deactivated", "cancelMode"))
        );
        assert_eq!(window_focus_event(WM_LBUTTONDOWN, 0), None);
    }
}
