//! Elevation for the `$MFT` disk scanner (decision 0064).
//!
//! * [`is_elevated`] — `TokenElevation` of the current process.
//! * [`ElevationBroker`] — parent side of **handle donation**: on an explicit
//!   user action it starts `owl-bridge.exe --elevated-worker` with the UAC
//!   `runas` verb and asks it, over a PID-verified named pipe, for read-only
//!   `\\.\X:` handles duplicated into this process.
//! * [`run_worker`] — the hidden elevated worker itself (closed verb set:
//!   `ping`, `open_volume`, `shutdown`).
//! * [`relaunch_elevated`] — the packaged single-EXE fallback: a hidden,
//!   non-elevated waiter restarts the host app with `runas` once the current
//!   instance has exited (NSH `singleInstance` would otherwise swallow it).
//!
//! Nothing here ever prompts for elevation on its own; every prompt follows
//! an explicit user command. No handle object or COM pointer crosses threads
//! except plain kernel handle values, which have no thread affinity.

#![allow(unsafe_code)]

use anyhow::{Context as _, Result, anyhow, bail};
use serde_json::{Value, json};
use std::ffi::c_void;
use std::fs::File;
use std::io::{self, Read, Write};
use std::os::windows::io::{FromRawHandle as _, IntoRawHandle as _};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

type RawHandle = isize;

pub const WORKER_FLAG: &str = "--elevated-worker";
const PIPE_PREFIX: &str = r"\\.\pipe\OwlCommander-elev-";
const MAX_FRAME: usize = 64 * 1024;
const IDLE_EXIT: Duration = Duration::from_secs(600);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);

const ERROR_CANCELLED: u32 = 1223;
const ERROR_PIPE_CONNECTED: u32 = 535;
const SEE_MASK_NOCLOSEPROCESS: u32 = 0x40;
const SEE_MASK_NOASYNC: u32 = 0x100;
const SW_HIDE: i32 = 0;
const SYNCHRONIZE: u32 = 0x0010_0000;
const PROCESS_DUP_HANDLE: u32 = 0x40;
const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
const PIPE_ACCESS_DUPLEX: u32 = 0x3;
const FILE_FLAG_FIRST_PIPE_INSTANCE: u32 = 0x0008_0000;
const PIPE_REJECT_REMOTE_CLIENTS: u32 = 0x8;
const DUPLICATE_CLOSE_SOURCE: u32 = 0x1;
const DUPLICATE_SAME_ACCESS: u32 = 0x2;
const TOKEN_QUERY: u32 = 0x8;
const TOKEN_USER_CLASS: u32 = 1;
const TOKEN_ELEVATION_CLASS: u32 = 20;
const WAIT_OBJECT_0: u32 = 0;

#[repr(C)]
struct ShellExecuteInfoW {
    cb_size: u32,
    mask: u32,
    hwnd: isize,
    verb: *const u16,
    file: *const u16,
    params: *const u16,
    dir: *const u16,
    show: i32,
    inst_app: isize,
    id_list: *mut c_void,
    class: *const u16,
    hkey_class: isize,
    hot_key: u32,
    icon: isize,
    process: RawHandle,
}

#[repr(C)]
struct SecurityAttributes {
    length: u32,
    descriptor: *mut c_void,
    inherit: i32,
}

#[link(name = "kernel32", kind = "raw-dylib")]
unsafe extern "system" {
    fn CreateNamedPipeW(
        name: *const u16,
        open_mode: u32,
        pipe_mode: u32,
        max_instances: u32,
        out_size: u32,
        in_size: u32,
        timeout: u32,
        sa: *const SecurityAttributes,
    ) -> RawHandle;
    fn ConnectNamedPipe(pipe: RawHandle, overlapped: *mut c_void) -> i32;
    fn DisconnectNamedPipe(pipe: RawHandle) -> i32;
    fn GetNamedPipeClientProcessId(pipe: RawHandle, pid: *mut u32) -> i32;
    fn GetNamedPipeServerProcessId(pipe: RawHandle, pid: *mut u32) -> i32;
    fn DuplicateHandle(
        src_process: RawHandle,
        src: RawHandle,
        target_process: RawHandle,
        target: *mut RawHandle,
        access: u32,
        inherit: i32,
        options: u32,
    ) -> i32;
    fn GetCurrentProcess() -> RawHandle;
    fn GetProcessId(process: RawHandle) -> u32;
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> RawHandle;
    fn CloseHandle(h: RawHandle) -> i32;
    fn WaitForSingleObject(h: RawHandle, ms: u32) -> u32;
    fn GetExitCodeProcess(process: RawHandle, code: *mut u32) -> i32;
    fn GetLastError() -> u32;
    fn LocalFree(mem: *mut c_void) -> *mut c_void;
}

#[link(name = "advapi32", kind = "raw-dylib")]
unsafe extern "system" {
    fn OpenProcessToken(process: RawHandle, access: u32, token: *mut RawHandle) -> i32;
    fn GetTokenInformation(
        token: RawHandle,
        class: u32,
        buf: *mut c_void,
        len: u32,
        ret: *mut u32,
    ) -> i32;
    fn ConvertSidToStringSidW(sid: *mut c_void, out: *mut *mut u16) -> i32;
    fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
        sddl: *const u16,
        revision: u32,
        sd: *mut *mut c_void,
        size: *mut u32,
    ) -> i32;
}

#[link(name = "shell32", kind = "raw-dylib")]
unsafe extern "system" {
    fn ShellExecuteExW(info: *mut ShellExecuteInfoW) -> i32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Owned kernel handle, closed on drop.
struct Owned(RawHandle);

impl Drop for Owned {
    fn drop(&mut self) {
        if self.0 != 0 && self.0 != -1 {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

// --- Token queries -------------------------------------------------------------

fn query_elevated() -> bool {
    let mut tok: RawHandle = 0;
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut tok) } == 0 {
        return false;
    }
    let tok = Owned(tok);
    let mut elevated = 0u32;
    let mut ret = 0u32;
    let ok = unsafe {
        GetTokenInformation(
            tok.0,
            TOKEN_ELEVATION_CLASS,
            (&mut elevated as *mut u32).cast(),
            4,
            &mut ret,
        )
    } != 0;
    ok && elevated != 0
}

/// Whether this process runs with an elevated (administrator) token.
pub fn is_elevated() -> bool {
    static ELEVATED: OnceLock<bool> = OnceLock::new();
    *ELEVATED.get_or_init(query_elevated)
}

/// String SID of the current user (`S-1-5-21-…`).
fn current_user_sid() -> Option<String> {
    let mut tok: RawHandle = 0;
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut tok) } == 0 {
        return None;
    }
    let tok = Owned(tok);
    let mut buf = vec![0u64; 64]; // 512 bytes, 8-byte aligned
    let mut ret = 0u32;
    if unsafe {
        GetTokenInformation(
            tok.0,
            TOKEN_USER_CLASS,
            buf.as_mut_ptr().cast(),
            (buf.len() * 8) as u32,
            &mut ret,
        )
    } == 0
    {
        return None;
    }
    // TOKEN_USER { SID_AND_ATTRIBUTES { PSID Sid; DWORD Attributes } }
    let sid = buf[0] as *mut c_void;
    let mut out: *mut u16 = std::ptr::null_mut();
    if unsafe { ConvertSidToStringSidW(sid, &mut out) } == 0 || out.is_null() {
        return None;
    }
    let mut len = 0usize;
    while unsafe { *out.add(len) } != 0 {
        len += 1;
    }
    let s = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(out, len) });
    unsafe {
        LocalFree(out.cast());
    }
    Some(s)
}

/// Pipe DACL: SYSTEM and Administrators full, the (same) user read/write.
/// The elevated token's default DACL would otherwise shut out the
/// non-elevated parent.
pub fn pipe_sddl(user_sid: &str) -> String {
    format!("D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GRGW;;;{user_sid})")
}

// --- Framing ---------------------------------------------------------------------

/// 4-byte little-endian length + JSON.
pub fn write_frame<W: Write>(w: &mut W, v: &Value) -> io::Result<()> {
    let body = serde_json::to_vec(v).map_err(io::Error::other)?;
    if body.len() > MAX_FRAME {
        return Err(io::Error::other("frame too large"));
    }
    let mut buf = Vec::with_capacity(4 + body.len());
    buf.extend_from_slice(&(body.len() as u32).to_le_bytes());
    buf.extend_from_slice(&body);
    w.write_all(&buf)?;
    w.flush()
}

pub fn read_frame<R: Read>(r: &mut R) -> io::Result<Value> {
    let mut len = [0u8; 4];
    r.read_exact(&mut len)?;
    let len = u32::from_le_bytes(len) as usize;
    if len == 0 || len > MAX_FRAME {
        return Err(io::Error::other("invalid frame length"));
    }
    let mut body = vec![0u8; len];
    r.read_exact(&mut body)?;
    serde_json::from_slice(&body).map_err(io::Error::other)
}

// --- Worker ------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorkerArgs {
    pub parent: u32,
    pub pipe: String,
}

/// Parse `--elevated-worker --elev-parent=PID --elev-pipe=NAME`.
///
/// The pipe name must be `\\.\pipe\OwlCommander-elev-<PID>-<32 hex nonce>`
/// for the same PID, so the worker can only ever serve the parent that
/// launched it.
pub fn parse_worker_args<I: IntoIterator<Item = String>>(args: I) -> Option<WorkerArgs> {
    let mut is_worker = false;
    let mut parent = None;
    let mut pipe = None;
    for a in args {
        if a == WORKER_FLAG {
            is_worker = true;
        } else if let Some(v) = a.strip_prefix("--elev-parent=") {
            parent = v.parse::<u32>().ok().filter(|p| *p != 0);
        } else if let Some(v) = a.strip_prefix("--elev-pipe=") {
            pipe = Some(v.to_string());
        }
    }
    let (parent, pipe) = (parent?, pipe?);
    let nonce = pipe.strip_prefix(&format!("{PIPE_PREFIX}{parent}-"))?;
    let valid_nonce = nonce.len() == 32 && nonce.chars().all(|c| c.is_ascii_hexdigit());
    (is_worker && valid_nonce).then_some(WorkerArgs { parent, pipe })
}

fn volume_letter(req: &Value) -> Option<char> {
    let s = req["letter"].as_str()?;
    let mut c = s.chars();
    let l = c.next()?;
    (c.next().is_none() && l.is_ascii_alphabetic()).then(|| l.to_ascii_uppercase())
}

/// Answer one request. `parent` is the verified parent process handle
/// (with `PROCESS_DUP_HANDLE`).
fn handle_worker_op(req: &Value, parent: RawHandle) -> (Value, bool) {
    match req["op"].as_str() {
        Some("ping") => (
            json!({ "ok": true, "pid": std::process::id(), "elevated": is_elevated() }),
            false,
        ),
        Some("open_volume") => {
            let Some(letter) = volume_letter(req) else {
                return (
                    json!({ "ok": false, "error": "invalid volume letter" }),
                    false,
                );
            };
            match crate::ntfs_index::open_volume_file(letter) {
                Ok(file) => {
                    let src = file.into_raw_handle() as RawHandle;
                    let mut out: RawHandle = 0;
                    // DUPLICATE_CLOSE_SOURCE closes our copy even on failure.
                    let ok = unsafe {
                        DuplicateHandle(
                            GetCurrentProcess(),
                            src,
                            parent,
                            &mut out,
                            0,
                            0,
                            DUPLICATE_SAME_ACCESS | DUPLICATE_CLOSE_SOURCE,
                        )
                    } != 0;
                    if ok {
                        (json!({ "ok": true, "handle": out as u64 }), false)
                    } else {
                        let code = unsafe { GetLastError() };
                        (
                            json!({ "ok": false, "error": format!("DuplicateHandle failed ({code})") }),
                            false,
                        )
                    }
                }
                Err(e) => (
                    json!({ "ok": false, "error": format!("open \\\\.\\{letter}: {e:?}") }),
                    false,
                ),
            }
        }
        Some("shutdown") => (json!({ "ok": true }), true),
        _ => (json!({ "ok": false, "error": "unknown op" }), false),
    }
}

/// Body of `owl-bridge.exe --elevated-worker …`. Returns the exit code.
pub fn run_worker(args: &WorkerArgs) -> i32 {
    let parent = unsafe {
        OpenProcess(
            SYNCHRONIZE | PROCESS_DUP_HANDLE | PROCESS_QUERY_LIMITED_INFORMATION,
            0,
            args.parent,
        )
    };
    if parent == 0 || parent == -1 {
        return 2;
    }
    // Holding `parent` pins the PID: it cannot be recycled while we live.
    let parent = Owned(parent);
    let started = Instant::now();
    let last_activity = Arc::new(AtomicU64::new(0));
    {
        let (parent_h, last) = (parent.0, last_activity.clone());
        std::thread::spawn(move || {
            loop {
                if unsafe { WaitForSingleObject(parent_h, 1000) } == WAIT_OBJECT_0 {
                    std::process::exit(0);
                }
                let idle = started.elapsed().as_secs() - last.load(Ordering::Relaxed);
                if idle > IDLE_EXIT.as_secs() {
                    std::process::exit(0);
                }
            }
        });
    }
    let sd = current_user_sid().and_then(|sid| {
        let sddl = wide(&pipe_sddl(&sid));
        let mut sd: *mut c_void = std::ptr::null_mut();
        let ok = unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                1,
                &mut sd,
                std::ptr::null_mut(),
            )
        } != 0;
        (ok && !sd.is_null()).then_some(sd)
    });
    let sa = SecurityAttributes {
        length: std::mem::size_of::<SecurityAttributes>() as u32,
        descriptor: sd.unwrap_or(std::ptr::null_mut()),
        inherit: 0,
    };
    let name = wide(&args.pipe);
    let pipe = unsafe {
        CreateNamedPipeW(
            name.as_ptr(),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_REJECT_REMOTE_CLIENTS, // byte type, byte read mode, blocking
            1,
            65536,
            65536,
            0,
            if sd.is_some() { &sa } else { std::ptr::null() },
        )
    };
    if let Some(sd) = sd {
        unsafe {
            LocalFree(sd);
        }
    }
    if pipe == 0 || pipe == -1 {
        return 2;
    }
    // One client ever, and only the parent's PID (kernel truth).
    loop {
        let ok = unsafe { ConnectNamedPipe(pipe, std::ptr::null_mut()) } != 0;
        if !ok && unsafe { GetLastError() } != ERROR_PIPE_CONNECTED {
            unsafe { CloseHandle(pipe) };
            return 2;
        }
        let mut client = 0u32;
        let got = unsafe { GetNamedPipeClientProcessId(pipe, &mut client) } != 0;
        if got && client == args.parent {
            break;
        }
        unsafe { DisconnectNamedPipe(pipe) };
    }
    // SAFETY: `pipe` is our owned server handle; the File closes it.
    let mut io = unsafe { File::from_raw_handle(pipe as *mut c_void) };
    while let Ok(req) = read_frame(&mut io) {
        last_activity.store(started.elapsed().as_secs(), Ordering::Relaxed);
        let (reply, stop) = handle_worker_op(&req, parent.0);
        if write_frame(&mut io, &reply).is_err() || stop {
            break;
        }
    }
    0
}

// --- Parent-side broker ------------------------------------------------------------

struct WorkerConn {
    /// `None` once the pipe is known broken (no shutdown frame on drop).
    pipe: Option<File>,
    _process: Owned,
}

impl Drop for WorkerConn {
    fn drop(&mut self) {
        if let Some(p) = self.pipe.as_mut() {
            let _ = write_frame(p, &json!({ "op": "shutdown" }));
        }
    }
}

#[derive(Default)]
struct BrokerState {
    conn: Option<WorkerConn>,
    declined: bool,
    last_error: Option<String>,
}

/// Parent side of UAC handle donation. Owned by `Bridge`.
#[derive(Default)]
pub struct ElevationBroker {
    state: Mutex<BrokerState>,
    starting: AtomicBool,
}

/// The `owl-bridge.exe` image used for the worker, if one exists.
pub fn worker_exe() -> Option<PathBuf> {
    for var in ["OWL_BRIDGE_EXE", "OWL_BRIDGE_PATH"] {
        if let Ok(p) = std::env::var(var)
            && Path::new(&p).is_file()
        {
            return Some(PathBuf::from(p));
        }
    }
    let cur = std::env::current_exe().ok()?;
    if cur
        .file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case("owl-bridge.exe"))
    {
        return Some(cur);
    }
    let dir = cur.parent()?;
    let mut cands = vec![
        dir.join("owl-bridge.exe"),
        dir.join("bin").join("owl-bridge.exe"),
    ];
    // Dev layout: the workspace target directory of this checkout.
    let target = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("..")
        .join("target");
    cands.push(target.join("debug").join("owl-bridge.exe"));
    cands.push(target.join("release").join("owl-bridge.exe"));
    cands.into_iter().find(|p| p.is_file())
}

fn nonce_hex() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher as _, Hasher as _};
    let mut out = String::with_capacity(32);
    for salt in 0..2u64 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(salt);
        h.write_u32(std::process::id());
        h.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
        );
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

/// `ShellExecuteExW` with the `runas` verb; returns the process handle.
fn shell_runas(exe: &Path, params: &str) -> std::result::Result<Owned, u32> {
    let verb = wide("runas");
    let file = wide(&exe.to_string_lossy());
    let params = wide(params);
    let mut info = ShellExecuteInfoW {
        cb_size: std::mem::size_of::<ShellExecuteInfoW>() as u32,
        mask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
        hwnd: 0,
        verb: verb.as_ptr(),
        file: file.as_ptr(),
        params: params.as_ptr(),
        dir: std::ptr::null(),
        show: SW_HIDE,
        inst_app: 0,
        id_list: std::ptr::null_mut(),
        class: std::ptr::null(),
        hkey_class: 0,
        hot_key: 0,
        icon: 0,
        process: 0,
    };
    if unsafe { ShellExecuteExW(&mut info) } == 0 {
        return Err(unsafe { GetLastError() });
    }
    Ok(Owned(info.process))
}

/// Runs `exe params` with the UAC `runas` verb (hidden window) and waits up
/// to `timeout` for it to exit; returns its exit code. Shows the UAC prompt:
/// only call from an explicit user action (OwlPeer "Allow Direct", 0079).
pub fn runas_and_wait(exe: &Path, params: &str, timeout: Duration) -> Result<u32> {
    let process = match shell_runas(exe, params) {
        Ok(p) => p,
        Err(ERROR_CANCELLED) => bail!("Cancelled at the UAC prompt"),
        Err(code) => bail!("Could not start {} elevated (error {code})", exe.display()),
    };
    if process.0 == 0 {
        bail!("UAC did not return a process handle");
    }
    let ms = u32::try_from(timeout.as_millis()).unwrap_or(u32::MAX - 1);
    if unsafe { WaitForSingleObject(process.0, ms) } != WAIT_OBJECT_0 {
        bail!(
            "The elevated helper did not finish within {} s",
            timeout.as_secs()
        );
    }
    let mut code = 0u32;
    if unsafe { GetExitCodeProcess(process.0, &mut code) } == 0 {
        bail!("Could not read the elevated helper's exit code");
    }
    Ok(code)
}

impl ElevationBroker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn status(&self) -> Value {
        let st = self.state.lock().unwrap_or_else(|p| p.into_inner());
        let exe = worker_exe();
        json!({
            "elevated": is_elevated(),
            "workerAvailable": exe.is_some(),
            "workerConnected": st.conn.is_some(),
            "declined": st.declined,
            "workerPath": exe.as_deref().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().to_string()),
            "lastError": st.last_error,
        })
    }

    pub fn connected(&self) -> bool {
        self.state.lock().map(|s| s.conn.is_some()).unwrap_or(false)
    }

    /// Start (or reuse) the elevated worker. Shows the UAC prompt; only call
    /// from an explicit user action.
    pub fn start_worker(&self) -> Result<Value> {
        if self.connected() && self.ping().is_ok() {
            return Ok(self.status());
        }
        if self.starting.swap(true, Ordering::SeqCst) {
            bail!("Elevation is already in progress");
        }
        let res = self.start_worker_inner();
        self.starting.store(false, Ordering::SeqCst);
        let mut st = self.state.lock().unwrap_or_else(|p| p.into_inner());
        match res {
            Ok(conn) => {
                st.conn = Some(conn);
                st.declined = false;
                st.last_error = None;
                drop(st);
                Ok(self.status())
            }
            Err(e) => {
                st.last_error = Some(e.to_string());
                Err(e)
            }
        }
    }

    fn start_worker_inner(&self) -> Result<WorkerConn> {
        if is_elevated() {
            bail!("Already elevated: the volume opens directly");
        }
        let exe = worker_exe().ok_or_else(|| {
            anyhow!("Elevated worker unavailable in this build (single-EXE); use Scan as Admin")
        })?;
        let me = std::process::id();
        let pipe_name = format!("{PIPE_PREFIX}{me}-{}", nonce_hex());
        let params = format!("{WORKER_FLAG} --elev-parent={me} --elev-pipe={pipe_name}");
        let process = match shell_runas(&exe, &params) {
            Ok(p) => p,
            Err(ERROR_CANCELLED) => {
                self.state
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .declined = true;
                bail!("Elevation was cancelled at the UAC prompt");
            }
            Err(code) => bail!("Could not start the elevated worker (error {code})"),
        };
        let worker_pid = unsafe { GetProcessId(process.0) };
        let deadline = Instant::now() + CONNECT_TIMEOUT;
        let pipe = loop {
            match std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&pipe_name)
            {
                Ok(f) => break f,
                Err(_) if Instant::now() < deadline => {
                    if process.0 != 0
                        && unsafe { WaitForSingleObject(process.0, 0) } == WAIT_OBJECT_0
                    {
                        bail!("Elevated worker exited before connecting");
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) => bail!("Elevated worker did not answer: {e}"),
            }
        };
        // The pipe server must be the process we just launched.
        let mut server = 0u32;
        let raw = std::os::windows::io::AsRawHandle::as_raw_handle(&pipe) as RawHandle;
        if unsafe { GetNamedPipeServerProcessId(raw, &mut server) } == 0
            || (worker_pid != 0 && server != worker_pid)
        {
            bail!("Elevation pipe is not served by the launched worker");
        }
        let mut conn = WorkerConn {
            pipe: Some(pipe),
            _process: process,
        };
        let p = conn.pipe.as_mut().context("pipe")?;
        write_frame(p, &json!({ "op": "ping" }))?;
        let pong = read_frame(p)?;
        if pong["ok"] != true || pong["elevated"] != true {
            bail!("Elevated worker is not elevated");
        }
        Ok(conn)
    }

    fn round_trip(&self, req: &Value) -> Result<Value> {
        let mut st = self.state.lock().unwrap_or_else(|p| p.into_inner());
        let conn = st
            .conn
            .as_mut()
            .ok_or_else(|| anyhow!("elevated worker not running"))?;
        let pipe = conn
            .pipe
            .as_mut()
            .ok_or_else(|| anyhow!("elevated worker not running"))?;
        let res = write_frame(pipe, req).and_then(|_| read_frame(pipe));
        match res {
            Ok(v) => Ok(v),
            Err(e) => {
                // Broken pipe: the worker died; forget it and fall back.
                if let Some(mut c) = st.conn.take() {
                    c.pipe = None;
                }
                bail!("elevated worker connection lost: {e}")
            }
        }
    }

    fn ping(&self) -> Result<()> {
        let v = self.round_trip(&json!({ "op": "ping" }))?;
        (v["ok"] == true)
            .then_some(())
            .context("worker ping failed")
    }

    /// Ask the worker for a read-only `\\.\X:` handle (no UAC prompt).
    pub fn open_volume(&self, letter: char) -> Result<File> {
        let v = self.round_trip(&json!({ "op": "open_volume", "letter": letter.to_string() }))?;
        if v["ok"] != true {
            bail!(
                "{}",
                v["error"]
                    .as_str()
                    .unwrap_or("worker could not open the volume")
            );
        }
        let h = v["handle"]
            .as_u64()
            .filter(|h| *h != 0)
            .context("worker returned no handle")?;
        // SAFETY: the worker duplicated an owned volume handle into *this*
        // process; the value is ours to own and close.
        Ok(unsafe { File::from_raw_handle(h as usize as *mut c_void) })
    }

    pub fn stop(&self) {
        let conn = self
            .state
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .conn
            .take();
        drop(conn);
    }
}

// --- Packaged single-EXE relaunch ----------------------------------------------------

fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 {
            T[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if c.len() > 2 {
            T[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

/// PowerShell for the waiter: wait for `pid`, then `runas` the app; a UAC
/// cancel relaunches it non-elevated so the user keeps a window.
pub fn relaunch_script(pid: u32, exe: &str) -> String {
    let q = exe.replace('\'', "''");
    format!(
        "try {{ Wait-Process -Id {pid} -Timeout 60 -ErrorAction Stop }} catch {{ }}; \
         try {{ Start-Process -FilePath '{q}' -Verb RunAs -ErrorAction Stop }} \
         catch {{ Start-Process -FilePath '{q}' }}"
    )
}

/// `-EncodedCommand` payload (UTF-16LE, base64).
pub fn encode_ps_command(script: &str) -> String {
    let bytes: Vec<u8> = script
        .encode_utf16()
        .flat_map(|u| u.to_le_bytes())
        .collect();
    base64(&bytes)
}

/// Start the hidden waiter that relaunches `exe` elevated after `pid` exits.
/// The UI quits right after this returns.
pub fn relaunch_elevated(exe: Option<&str>, pid: Option<u32>) -> Result<Value> {
    use std::os::windows::process::CommandExt as _;
    let exe = match exe.filter(|e| !e.trim().is_empty()) {
        Some(e) => PathBuf::from(e),
        None => std::env::current_exe().context("current exe unknown")?,
    };
    let is_exe = exe
        .extension()
        .is_some_and(|x| x.eq_ignore_ascii_case("exe"));
    if !is_exe || !exe.is_file() {
        bail!("Cannot relaunch: {} is not an executable", exe.display());
    }
    if exe
        .file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case("owl-bridge.exe"))
    {
        bail!("Cannot relaunch the bridge sidecar; pass the app executable");
    }
    let pid = pid.unwrap_or_else(std::process::id);
    let encoded = encode_ps_command(&relaunch_script(pid, &exe.to_string_lossy()));
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    let spawn = |flags: u32| {
        std::process::Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded,
            ])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .creation_flags(flags)
            .spawn()
    };
    let child = spawn(CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB)
        .or_else(|_| spawn(CREATE_NO_WINDOW))
        .context("Could not start the relaunch helper")?;
    Ok(json!({
        "launched": true,
        "waiterPid": child.id(),
        "waitsForPid": pid,
        "exe": exe.file_name().map(|n| n.to_string_lossy().to_string()),
        "quitRequired": true,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ffi_layouts_match_win32_headers() {
        assert_eq!(std::mem::size_of::<ShellExecuteInfoW>(), 112);
        assert_eq!(std::mem::offset_of!(ShellExecuteInfoW, show), 48);
        assert_eq!(std::mem::offset_of!(ShellExecuteInfoW, process), 104);
        assert_eq!(std::mem::size_of::<SecurityAttributes>(), 24);
    }

    #[test]
    fn worker_args_require_flag_parent_and_matching_nonce_pipe() {
        let nonce = "0123456789abcdef0123456789ABCDEF";
        let ok = parse_worker_args([
            WORKER_FLAG.to_string(),
            "--elev-parent=4242".into(),
            format!(r"--elev-pipe=\\.\pipe\OwlCommander-elev-4242-{nonce}"),
        ]);
        assert_eq!(
            ok,
            Some(WorkerArgs {
                parent: 4242,
                pipe: format!(r"\\.\pipe\OwlCommander-elev-4242-{nonce}"),
            })
        );
        // Wrong PID in the pipe name, short nonce, missing flag, PID 0.
        for bad in [
            vec![
                WORKER_FLAG.into(),
                "--elev-parent=4242".into(),
                format!(r"--elev-pipe=\\.\pipe\OwlCommander-elev-1-{nonce}"),
            ],
            vec![
                WORKER_FLAG.into(),
                "--elev-parent=4242".into(),
                r"--elev-pipe=\\.\pipe\OwlCommander-elev-4242-abc".into(),
            ],
            vec![
                "--elev-parent=4242".into(),
                format!(r"--elev-pipe=\\.\pipe\OwlCommander-elev-4242-{nonce}"),
            ],
            vec![
                WORKER_FLAG.into(),
                "--elev-parent=0".into(),
                format!(r"--elev-pipe=\\.\pipe\OwlCommander-elev-0-{nonce}"),
            ],
            vec![
                WORKER_FLAG.into(),
                "--elev-parent=4242".into(),
                format!(r"--elev-pipe=\\.\pipe\Other-4242-{nonce}"),
            ],
        ] {
            assert_eq!(parse_worker_args(bad.clone()), None, "{bad:?}");
        }
        assert_eq!(nonce_hex().len(), 32);
        assert_ne!(nonce_hex(), nonce_hex());
    }

    #[test]
    fn frames_round_trip_and_reject_oversize() {
        let mut buf = Vec::new();
        write_frame(&mut buf, &json!({ "op": "open_volume", "letter": "C" })).unwrap();
        assert_eq!(
            u32::from_le_bytes(buf[..4].try_into().unwrap()) as usize,
            buf.len() - 4
        );
        let v = read_frame(&mut buf.as_slice()).unwrap();
        assert_eq!(v["letter"], "C");
        let mut huge = (MAX_FRAME as u32 + 1).to_le_bytes().to_vec();
        huge.extend_from_slice(b"{}");
        assert!(read_frame(&mut huge.as_slice()).is_err());
        assert!(read_frame(&mut [0u8, 0, 0, 0].as_slice()).is_err());
        assert!(write_frame(&mut Vec::new(), &json!("x".repeat(MAX_FRAME))).is_err());
    }

    #[test]
    fn worker_ops_are_a_closed_set() {
        let (v, stop) = handle_worker_op(&json!({ "op": "ping" }), 0);
        assert_eq!(v["ok"], true);
        assert!(!stop);
        let (v, _) = handle_worker_op(&json!({ "op": "open_volume", "letter": "C:\\Windows" }), 0);
        assert_eq!(v["error"], "invalid volume letter");
        let (v, _) = handle_worker_op(&json!({ "op": "delete", "path": "C:\\x" }), 0);
        assert_eq!(v["error"], "unknown op");
        let (_, stop) = handle_worker_op(&json!({ "op": "shutdown" }), 0);
        assert!(stop);
    }

    #[test]
    fn relaunch_script_quotes_paths_and_encodes_utf16() {
        let s = relaunch_script(77, r"C:\Program Files\Owl's\OwlCommander.exe");
        assert!(s.contains("Wait-Process -Id 77"));
        assert!(s.contains(r"'C:\Program Files\Owl''s\OwlCommander.exe' -Verb RunAs"));
        assert!(
            s.contains("catch { Start-Process -FilePath"),
            "UAC cancel relaunches normally"
        );
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(base64(b"M"), "TQ==");
        assert_eq!(encode_ps_command("A"), "QQA=");
        assert!(relaunch_elevated(Some(r"C:\definitely\missing\app.exe"), None).is_err());
        assert!(relaunch_elevated(Some(r"C:\Windows\win.ini"), None).is_err());
    }

    #[test]
    fn pipe_dacl_grants_only_system_admins_and_the_user() {
        let sddl = pipe_sddl("S-1-5-21-1-2-3-1001");
        assert_eq!(
            sddl,
            "D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GRGW;;;S-1-5-21-1-2-3-1001)"
        );
        assert!(current_user_sid().is_some_and(|s| s.starts_with("S-1-")));
    }
}
