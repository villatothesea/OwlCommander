use crate::content_search::{self, CandidateSource as _};
use crate::dispatcher::BridgeDispatcher;
use crate::elevate::ElevationBroker;
use crate::fs_provider::{WatchManager, normalize_local_path};
use crate::mft_scan::{self, MftCache};
use crate::ntfs_index::{self, SearchIndexService};
use crate::protocol::{
    RemoteBookmarkDto, RpcEvent, RpcRequest, RpcResponse, TaskUpdateDto, YaziMgrConfigDto,
};
use crate::remote::{RemoteScheme, RemoteTarget};
use crate::sysmon::{self, SysMonitor};
use crate::{
    app_update, archive, fs_provider, owlpeer, preview, recycle, remote, shell_win, storage, tools,
    win_icon,
};
use anyhow::{Context as _, Result, bail};
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use yazi_gui_platform_windows::WindowsShellExecutor;

/// Destination for unsolicited bridge push events (`watch.changed`,
/// `task.update`, `shell.output`, `search.batch`, `drives.changed`,
/// `search.index_progress`, `search.index_status`).
///
/// The stdio binary serialises events as NDJSON lines; an in-process host
/// (e.g. an NSH `#[native_module]`) forwards them to its own event stream.
pub trait EventSink: Send + Sync {
    fn emit(&self, event: &str, data: Value);
}

/// NDJSON sink writing `{"event":..,"data":..}` lines to a shared writer.
pub struct NdjsonSink<W: Write + Send> {
    out: Arc<Mutex<W>>,
}

impl<W: Write + Send> NdjsonSink<W> {
    pub fn new(out: Arc<Mutex<W>>) -> Self {
        Self { out }
    }
}

impl<W: Write + Send> EventSink for NdjsonSink<W> {
    fn emit(&self, event: &str, data: Value) {
        let msg = RpcEvent {
            event: event.to_string(),
            data,
        };
        if let Ok(line) = serde_json::to_string(&msg) {
            write_line(&self.out, &line);
        }
    }
}

fn write_line<W: Write>(out: &Mutex<W>, line: &str) {
    let mut out = out.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let _ = writeln!(out, "{line}");
    let _ = out.flush();
}

/// Three-tier RPC scheduling lane (R-100 Defense #2):
/// prevents heavy background tasks from starving interactive directory listing
/// or instant cancellation requests.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RpcLane {
    /// Microsecond lock-free inline execution (zero thread hop, zero queueing).
    FastPath,
    /// Interactive UI lane (4 dedicated worker threads).
    Interactive,
    /// Heavy background lane (6 bounded worker threads).
    Heavy,
}

pub const INTERACTIVE_LANE_THREADS: usize = 4;
pub const HEAVY_LANE_THREADS: usize = 6;

type BoxedJob = Box<dyn FnOnce() + Send + 'static>;

struct LaneQueue {
    jobs: VecDeque<BoxedJob>,
    closed: bool,
}

struct WorkerLane {
    state: Arc<(Mutex<LaneQueue>, Condvar)>,
    handles: Mutex<Vec<std::thread::JoinHandle<()>>>,
}

impl WorkerLane {
    fn start(name_prefix: &str, size: usize) -> Self {
        let state = Arc::new((
            Mutex::new(LaneQueue {
                jobs: VecDeque::new(),
                closed: false,
            }),
            Condvar::new(),
        ));
        let mut handles = Vec::with_capacity(size);
        for i in 0..size {
            let st = Arc::clone(&state);
            if let Ok(h) = std::thread::Builder::new()
                .name(format!("{name_prefix}-{i}"))
                .spawn(move || {
                    loop {
                        let job = {
                            let (lock, cv) = &*st;
                            let mut q = lock.lock().unwrap_or_else(|p| p.into_inner());
                            while q.jobs.is_empty() && !q.closed {
                                q = cv.wait(q).unwrap_or_else(|p| p.into_inner());
                            }
                            if q.closed && q.jobs.is_empty() {
                                return;
                            }
                            q.jobs.pop_front()
                        };
                        if let Some(f) = job {
                            f();
                        }
                    }
                })
            {
                handles.push(h);
            }
        }
        Self {
            state,
            handles: Mutex::new(handles),
        }
    }

    fn submit(&self, job: BoxedJob) -> bool {
        let (lock, cv) = &*self.state;
        let mut q = lock.lock().unwrap_or_else(|p| p.into_inner());
        if q.closed {
            return false;
        }
        q.jobs.push_back(job);
        cv.notify_one();
        true
    }

    fn close_and_join(&self, drop_pending: bool) {
        {
            let (lock, cv) = &*self.state;
            let mut q = lock.lock().unwrap_or_else(|p| p.into_inner());
            q.closed = true;
            if drop_pending {
                q.jobs.clear();
            }
            cv.notify_all();
        }
        let handles = std::mem::take(&mut *self.handles.lock().unwrap_or_else(|p| p.into_inner()));
        for h in handles {
            let _ = h.join();
        }
    }
}

/// Bounded dual-lane worker pool shared by `owl-bridge.exe` stdio and `owl-native`.
pub struct RpcWorkerPool {
    interactive: WorkerLane,
    heavy: WorkerLane,
}

impl RpcWorkerPool {
    pub fn start(name_prefix: &str) -> Self {
        Self {
            interactive: WorkerLane::start(&format!("{name_prefix}-ui"), INTERACTIVE_LANE_THREADS),
            heavy: WorkerLane::start(&format!("{name_prefix}-bg"), HEAVY_LANE_THREADS),
        }
    }

    pub fn submit(&self, lane: RpcLane, job: impl FnOnce() + Send + 'static) -> bool {
        match lane {
            RpcLane::FastPath => {
                job();
                true
            }
            RpcLane::Interactive => self.interactive.submit(Box::new(job)),
            RpcLane::Heavy => self.heavy.submit(Box::new(job)),
        }
    }

    pub fn shutdown_and_join(&self, drop_pending: bool) {
        self.interactive.close_and_join(drop_pending);
        self.heavy.close_and_join(drop_pending);
    }
}

static ACTIVE_BRIDGES: AtomicUsize = AtomicUsize::new(0);

/// Cached static metadata returned by Fast-Path `bridge.ping` (zero per-call OS syscalls).
struct PingStaticInfo {
    pid: u32,
    cwd: Option<String>,
    home: Option<String>,
    config_dir: String,
    yazi_toml_path: String,
    keymap_path: String,
}

impl PingStaticInfo {
    fn capture() -> Self {
        Self {
            pid: std::process::id(),
            cwd: std::env::current_dir()
                .ok()
                .map(|d| d.to_string_lossy().into_owned()),
            home: std::env::var("USERPROFILE").ok(),
            config_dir: storage::config_dir().to_string_lossy().into_owned(),
            yazi_toml_path: storage::yazi_toml_path().to_string_lossy().into_owned(),
            keymap_path: storage::keymap_toml_path().to_string_lossy().into_owned(),
        }
    }
}

/// Transport-agnostic backend instance.
///
/// Owns the single STA COM shell broker (`WindowsShellExecutor`), the
/// `BridgeDispatcher` write authority, the directory watcher, and the drive
/// monitor thread. Every write requested through [`Bridge::handle`] still flows
/// `Intent → OperationPlan → DispatchRouter → executor`; this type only replaces
/// the transport, never the dispatch path.
pub struct Bridge {
    shell: Arc<WindowsShellExecutor>,
    dispatcher: Arc<BridgeDispatcher>,
    watcher: Arc<WatchManager>,
    dir_size_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    sink: Arc<dyn EventSink>,
    search_index: Arc<SearchIndexService>,
    sysmon: SysMonitor,
    /// UAC handle-donation worker for `$MFT` scans and the search index
    /// (decision 0064); shared with the index as its volume-handle donor.
    elevation: Arc<ElevationBroker>,
    /// Last whole-volume `$MFT` snapshot for instant drill-down.
    mft_cache: MftCache,
    /// Cached static paths + periodically refreshed theme for zero-syscall `bridge.ping`.
    ping_static: PingStaticInfo,
    prefers_dark: Arc<AtomicBool>,
    shutdown: Arc<AtomicBool>,
    drive_monitor: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl Bridge {
    /// Start the STA broker, dispatcher, watcher and drive monitor.
    pub fn start(sink: Arc<dyn EventSink>) -> Result<Arc<Self>> {
        crate::crash_log::install();
        if !cfg!(test) {
            crate::app_update::cleanup_stale_update_artifacts(&crate::app_update::detect_app_dir());
        }
        let shell =
            Arc::new(WindowsShellExecutor::start().context("Start WindowsShellExecutor STA")?);
        let dispatcher = Arc::new(BridgeDispatcher::new(Arc::clone(&shell)));
        let index_sink = Arc::clone(&sink);
        let win_sink = Arc::clone(&sink);
        crate::startup_window::set_event_sink(Arc::new(move |ev, data| win_sink.emit(ev, data)));
        let search_index = SearchIndexService::new(
            search_index_dir(),
            Arc::new(move |ev, data| index_sink.emit(ev, data)),
        );
        let elevation = Arc::new(ElevationBroker::new());
        let donor_broker = Arc::clone(&elevation);
        search_index.set_donor(Arc::new(move |letter| donor_broker.open_volume(letter)));
        let bridge = Arc::new(Self {
            shell,
            dispatcher,
            watcher: Arc::new(WatchManager::new()),
            dir_size_cancels: Mutex::new(HashMap::new()),
            sink,
            search_index,
            sysmon: SysMonitor::new(),
            elevation,
            mft_cache: Mutex::new(None),
            ping_static: PingStaticInfo::capture(),
            prefers_dark: Arc::new(AtomicBool::new(shell_win::windows_prefers_dark())),
            shutdown: Arc::new(AtomicBool::new(false)),
            drive_monitor: Mutex::new(None),
        });
        ACTIVE_BRIDGES.fetch_add(1, Ordering::SeqCst);
        let monitor = spawn_drive_monitor(&bridge);
        *bridge
            .drive_monitor
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = monitor;
        // Low-priority index warm-up of MFT-readable drives (decision 0061);
        // off under `OWL_SEARCH_AUTO_INDEX=0` and in unit tests.
        bridge.search_index.boot_warm();
        // OwlPeer host auto-start (ADR 0079, `settings.peerHostAutoStart`).
        if !cfg!(test) {
            owlpeer::autostart_from_settings(&peer_settings());
        }
        Ok(bridge)
    }

    /// Execute one request synchronously on the calling thread.
    pub fn handle(self: &Arc<Self>, req: &RpcRequest) -> Result<Value> {
        handle_request(self, req)
    }

    /// Execute one request and wrap the outcome in an [`RpcResponse`].
    ///
    /// A panic inside a handler never escapes: it becomes an
    /// `{"ok":false,"error":"internal panic: ..."}` response for the same id,
    /// so the caller is answered instead of waiting forever.
    pub fn respond(self: &Arc<Self>, req: &RpcRequest) -> RpcResponse {
        respond_guarded(req.id, || self.handle(req))
    }

    /// Execute one request and serialise the response as one NDJSON line
    /// (without the trailing newline), exactly as `owl-bridge.exe` writes it.
    pub fn respond_line(self: &Arc<Self>, req: &RpcRequest) -> String {
        response_to_line(&self.respond(req))
    }

    /// True when `req` is guaranteed to finish in microseconds purely in memory
    /// (never triggering disk walk, content I/O, or cold index loading).
    pub fn is_fast_path_request(&self, req: &RpcRequest) -> bool {
        self.rpc_lane(req) == RpcLane::FastPath
    }

    /// Classify an RPC request into Fast-Path, Interactive, or Heavy Background lane.
    pub fn rpc_lane(&self, req: &RpcRequest) -> RpcLane {
        match req.method.as_str() {
            "bridge.ping" | "task.cancel" | "sys.disk_scan_cancel" | "clipboard.setText" => {
                RpcLane::FastPath
            }
            "search.index_status" => {
                if self.search_index.is_loaded() {
                    RpcLane::FastPath
                } else {
                    RpcLane::Interactive
                }
            }
            "search.run" => {
                let p = &req.params;
                let search_content = p
                    .get("searchContent")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let use_index = p.get("useIndex").and_then(|v| v.as_bool()).unwrap_or(true);
                if !search_content && use_index {
                    let mut roots = str_vec(p, "roots");
                    if roots.is_empty()
                        && let Some(single) = str_opt(p, "root")
                    {
                        roots.push(single);
                    }
                    if self.search_index.has_hot_v3_coverage(&roots) {
                        return RpcLane::FastPath;
                    }
                }
                RpcLane::Heavy
            }
            "icon.batch"
            | "icon.get"
            | "fs.dirSize"
            | "sys.disk_scan_start"
            | "search.reindex"
            | "dupes.find"
            | "checksums.compute"
            | "checksums.verify"
            | "archive.pack"
            | "archive.extract"
            | "sync.compare"
            | "sync.execute"
            | "diff.compare"
            | "split.split"
            | "split.combine"
            | "shell.exec"
            | "remote.test"
            | "remote.connect"
            | "remote.disconnect"
            | "deps.check"
            | "update.check"
            | "update.apply"
            | "dnd.dragOut"
            | "peer.firewall.check"
            | "peer.firewall.allow"
            | "peer.relay.probe"
            | "peer.paired.pair"
            | "peer.paired.connect"
            | "peer.paired.disconnect"
            | "peer.paired.remove"
            | "peer.paired.rename" => RpcLane::Heavy,
            _ => RpcLane::Interactive,
        }
    }

    /// Stop background threads, elevation worker, and OwlPeer listeners (idempotent, BE-05).
    pub fn shutdown(&self) {
        let first_shutdown = !self.shutdown.swap(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.dir_size_cancels.lock() {
            for (_, flag) in guard.drain() {
                flag.store(true, Ordering::Relaxed);
            }
        }
        // Stop all active ReadDirectoryChangesW watchers cleanly.
        self.watcher.stop_all();
        // Cancel and join background index builds / warm-ups (ADR 0061).
        self.search_index.shutdown();
        // Release elevated volume-handle donor worker.
        self.elevation.stop();
        // Only tear down the process-wide OwlPeer node when the last live Bridge exits.
        if first_shutdown && ACTIVE_BRIDGES.fetch_sub(1, Ordering::SeqCst) == 1 {
            owlpeer::PeerNode::shutdown_global();
        }
        let handle = self
            .drive_monitor
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        if let Some(h) = handle {
            let _ = h.join();
        }
    }

    fn emit_event(&self, event: &str, data: Value) {
        self.sink.emit(event, data);
    }

    fn emit_task(&self, task: TaskUpdateDto) {
        if let Ok(v) = serde_json::to_value(task) {
            self.emit_event("task.update", v);
        }
    }
}

type IconResult = Option<(String, Option<String>)>;

/// Resolve `(key, path, is_dir, size)` icon requests on up to 4 threads.
fn icon_batch_parallel(reqs: &[(String, String, bool, u32)]) -> Vec<(String, IconResult)> {
    let workers = reqs.len().clamp(1, 4);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let out = Mutex::new(Vec::with_capacity(reqs.len()));
    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| {
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    let Some((key, path, is_dir, size)) = reqs.get(i) else {
                        break;
                    };
                    let res = win_icon::get_icon_with_accent(path, *is_dir, *size);
                    out.lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .push((key.clone(), res));
                }
            });
        }
    });
    out.into_inner().unwrap_or_else(|p| p.into_inner())
}

/// Persistent index cache (decision 0061). Unit tests use a private
/// per-process directory so they never read or clobber the user's index.
fn search_index_dir() -> std::path::PathBuf {
    if cfg!(test) {
        std::env::temp_dir().join(format!("owl-search-index-test-{}", std::process::id()))
    } else {
        ntfs_index::default_index_dir()
    }
}

fn spawn_drive_monitor(bridge: &Arc<Bridge>) -> Option<std::thread::JoinHandle<()>> {
    // Hold only a weak reference so dropping the last external `Arc<Bridge>`
    // is never blocked by the monitor thread.
    // BE-03: poll only `GetLogicalDrives()` kernel bitmask (< 2 µs, zero disk/SMB wake-up)
    // and enumerate volumes ONLY when the drive bitmask actually changes.
    let weak = Arc::downgrade(bridge);
    let stop = Arc::clone(&bridge.shutdown);
    let prefers_dark = Arc::clone(&bridge.prefers_dark);
    std::thread::Builder::new()
        .name("owl-drive-monitor".into())
        .spawn(move || {
            let mut last_mask = fs_provider::logical_drives_bitmask();
            let mut ticks = 0u32;
            while !stop.load(Ordering::Relaxed) {
                for _ in 0..15 {
                    if stop.load(Ordering::Relaxed) {
                        return;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
                let mask = fs_provider::logical_drives_bitmask();
                if mask != last_mask {
                    last_mask = mask;
                    let next_drives = fs_provider::list_windows_drives();
                    let Some(bridge) = weak.upgrade() else { return };
                    if let Ok(val) = serde_json::to_value(&next_drives) {
                        bridge.emit_event("drives.changed", json!({ "drives": val }));
                    }
                }
                ticks = ticks.wrapping_add(1);
                if ticks.is_multiple_of(2) {
                    prefers_dark.store(shell_win::windows_prefers_dark(), Ordering::Relaxed);
                }
            }
        })
        .ok()
}

/// Text of a caught panic payload (`&str` / `String`, else a placeholder).
pub fn panic_message(payload: &(dyn std::any::Any + Send)) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "non-string panic payload".to_string()
    }
}

/// Runs `f` for request `id`, turning `Err` and panics into error responses.
fn respond_guarded(id: u64, f: impl FnOnce() -> Result<Value>) -> RpcResponse {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(Ok(result)) => RpcResponse {
            id,
            ok: true,
            result: Some(result),
            error: None,
        },
        Ok(Err(e)) => RpcResponse {
            id,
            ok: false,
            result: None,
            // `tc…` peer addresses are bearer credentials (ADR 0063).
            error: Some(crate::crash_log::redact(&format!("{e:#}"))),
        },
        Err(payload) => {
            let msg = crate::crash_log::redact(&panic_message(payload.as_ref()));
            log::error!("owl-bridge: request {id} panicked: {msg}");
            crate::crash_log::record_caught_panic(&format!("rpc-{id}"), &msg);
            RpcResponse {
                id,
                ok: false,
                result: None,
                error: Some(format!("internal panic: {msg}")),
            }
        }
    }
}

/// Error response line for request `id` (used by hosts' last-resort guards).
pub fn error_line(id: u64, error: &str) -> String {
    response_to_line(&RpcResponse {
        id,
        ok: false,
        result: None,
        error: Some(error.to_string()),
    })
}

fn response_to_line(resp: &RpcResponse) -> String {
    serde_json::to_string(resp).unwrap_or_else(|e| {
        format!(
            r#"{{"id":{},"ok":false,"error":"response serialisation failed: {}"}}"#,
            resp.id,
            e.to_string().replace('"', "'")
        )
    })
}

/// Parse one NDJSON request line shared by every transport.
///
/// Returns `Ok(None)` for a blank line, and `Err(line)` with the ready-to-send
/// `{"id":0,"ok":false,...}` error response for malformed JSON.
pub fn parse_request_line(line: &str) -> std::result::Result<Option<RpcRequest>, String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    serde_json::from_str(trimmed).map(Some).map_err(|e| {
        response_to_line(&RpcResponse {
            id: 0,
            ok: false,
            result: None,
            error: Some(format!("Malformed JSON request: {e}")),
        })
    })
}

/// Run the NDJSON stdin/stdout transport used by `owl-bridge.exe`.
///
/// Uses the same three-tier RPC lane pool (Fast-Path inline, 4 Interactive threads,
/// and 6 Heavy Background threads) as `owl-native`, eliminating unbounded per-request
/// thread creation and preventing heavy jobs from starving `fs.list` or `task.cancel`.
pub fn run_stdio() -> Result<()> {
    let stdout = Arc::new(Mutex::new(io::stdout()));
    let bridge = Bridge::start(Arc::new(NdjsonSink::new(Arc::clone(&stdout))))?;
    let pool = RpcWorkerPool::start("owl-stdio");

    let stdin = io::stdin();
    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else { break };
        let req = match parse_request_line(&line) {
            Ok(Some(req)) => req,
            Ok(None) => continue,
            Err(error_line) => {
                write_line(&stdout, &error_line);
                continue;
            }
        };

        let lane = bridge.rpc_lane(&req);
        if lane == RpcLane::FastPath {
            write_line(&stdout, &bridge.respond_line(&req));
            continue;
        }
        let bridge_bg = Arc::clone(&bridge);
        let out_bg = Arc::clone(&stdout);
        let req_id = req.id;
        if !pool.submit(lane, move || {
            write_line(&out_bg, &bridge_bg.respond_line(&req));
        }) {
            write_line(
                &stdout,
                &error_line(req_id, "bridge worker pool is shutting down"),
            );
        }
    }
    bridge.shutdown();
    pool.shutdown_and_join(false);
    Ok(())
}

fn str_param(p: &Value, key: &str) -> Result<String> {
    p.get(key)
        .and_then(|v| v.as_str())
        .map(String::from)
        .with_context(|| format!("Missing string parameter '{key}'"))
}

/// `{scheme, host, port, user, remotePath, keyPath}` → target (scheme defaults to sftp).
fn remote_target_param(p: &Value) -> Result<RemoteTarget> {
    let scheme_raw = str_opt(p, "scheme").unwrap_or_else(|| "sftp".into());
    let scheme = RemoteScheme::parse(&scheme_raw)
        .with_context(|| format!("Unsupported remote scheme: {scheme_raw}"))?;
    let host = str_param(p, "host")?;
    let user = str_opt(p, "user").unwrap_or_default();
    if user.trim().is_empty() && scheme == RemoteScheme::Sftp {
        bail!("SFTP requires a user name");
    }
    let port = p.get("port").and_then(Value::as_u64).unwrap_or(0);
    let port = u16::try_from(port).context("Port out of range")?;
    let path = str_opt(p, "remotePath").unwrap_or_else(|| "/".into());
    let mut t = RemoteTarget::new(scheme, &user, &host, port, &path);
    t.key_path = str_opt(p, "keyPath").filter(|k| !k.trim().is_empty());
    Ok(t)
}

/// URL the pane opens for a target (UNC for SMB).
fn remote_open_url(t: &RemoteTarget) -> Result<String> {
    if t.scheme == RemoteScheme::Smb {
        remote::smb_unc(t)
    } else {
        Ok(remote::format_remote_url(t))
    }
}

fn str_opt(p: &Value, key: &str) -> Option<String> {
    p.get(key).and_then(|v| v.as_str()).map(String::from)
}

fn str_vec(p: &Value, key: &str) -> Vec<String> {
    p.get(key)
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

/// Throttled `search.progress` reporter for one search / dupes task (ADR 0066).
fn search_progress_for(
    state: &Arc<Bridge>,
    task_id: &str,
    phase: &'static str,
) -> Arc<crate::search_progress::SearchProgress> {
    let sink = Arc::clone(state);
    Arc::new(crate::search_progress::SearchProgress::new(
        task_id,
        phase,
        crate::search_progress::SEARCH_PROGRESS_INTERVAL_MS,
        Box::new(move |data| sink.emit_event(crate::search_progress::SEARCH_PROGRESS_EVENT, data)),
    ))
}

/// Sends the final `done: true` progress event when the request scope ends.
struct FinishOnDrop(Arc<crate::search_progress::SearchProgress>);

impl Drop for FinishOnDrop {
    fn drop(&mut self) {
        self.0.finish();
    }
}

fn handle_request(state: &Arc<Bridge>, req: &RpcRequest) -> Result<Value> {
    let p = &req.params;
    match req.method.as_str() {
        "bridge.ping" => Ok(json!({
            "version": env!("CARGO_PKG_VERSION"),
            "appVersion": app_update::APP_DISPLAY_VERSION,
            "pid": state.ping_static.pid,
            "arch": std::env::consts::ARCH,
            "os": std::env::consts::OS,
            "staBroker": "active",
            "systemColorMode": if state.prefers_dark.load(Ordering::Relaxed) { "dark" } else { "light" },
            "cwd": state.ping_static.cwd,
            "home": state.ping_static.home,
            "configDir": state.ping_static.config_dir,
            "yaziTomlPath": state.ping_static.yazi_toml_path,
            "keymapPath": state.ping_static.keymap_path,
        })),
        "system.theme" => {
            let dark = shell_win::windows_prefers_dark();
            state.prefers_dark.store(dark, Ordering::Relaxed);
            Ok(json!({
                "mode": if dark { "dark" } else { "light" },
            }))
        }

        // --- Navigation & Providers ---
        "fs.drives" => Ok(serde_json::to_value(fs_provider::list_windows_drives())?),
        "fs.places" => Ok(serde_json::to_value(fs_provider::list_system_places())?),
        "fs.dirSize" => {
            let scope = str_opt(p, "scope").unwrap_or_else(|| "folder".to_string());
            let mut raw_paths = str_vec(p, "paths");
            if raw_paths.is_empty()
                && let Some(single) = str_opt(p, "path")
            {
                raw_paths.push(single);
            }
            let max_entries = p
                .get("maxEntries")
                .and_then(|v| v.as_u64())
                .unwrap_or(500_000)
                .clamp(1_000, 1_000_000);
            let cancel = Arc::new(AtomicBool::new(false));
            if let Ok(mut guard) = state.dir_size_cancels.lock()
                && let Some(prev) = guard.insert(scope, Arc::clone(&cancel))
            {
                prev.store(true, Ordering::Relaxed);
            }
            let local_paths: Vec<std::path::PathBuf> = raw_paths
                .into_iter()
                .filter(|s| {
                    let t = s.trim();
                    !t.is_empty()
                        && !t.starts_with("trash://")
                        && !t.starts_with("archive://")
                        && !remote::is_remote_url(t)
                        && !t.starts_with("search://")
                })
                .map(|s| normalize_local_path(&s))
                .collect();
            let out = fs_provider::compute_paths_size(&local_paths, &cancel, max_entries);
            Ok(json!({
                "bytes": out.bytes,
                "files": out.files,
                "truncated": out.truncated,
                "cancelled": out.cancelled,
            }))
        }
        "fs.list" => {
            let path = str_param(p, "path")?;
            let res = if path.starts_with("trash://") {
                recycle::list_recycle_bin()?
            } else if path.starts_with("archive://") {
                archive::list_archive_dir(&path)?
            } else if remote::is_remote_url(&path) {
                remote::list_remote_dir(&path, str_opt(p, "keyPath"))?
            } else if let Some(unc) = remote::smb_url_to_unc(&path) {
                fs_provider::list_local_dir(&unc, state.shell.as_ref())?
            } else {
                fs_provider::list_local_dir(&path, state.shell.as_ref())?
            };
            Ok(serde_json::to_value(res)?)
        }
        "fs.subdirs" => {
            let path = str_param(p, "path")?;
            let dirs = fs_provider::list_subdirs(&path)?;
            let items: Vec<Value> = dirs
                .into_iter()
                .map(|(name, full)| json!({ "name": name, "path": full }))
                .collect();
            Ok(json!({ "items": items }))
        }
        "fs.watch" => {
            let pane_id = str_param(p, "paneId")?;
            let path = str_param(p, "path")?;
            let state_ev = Arc::clone(state);
            state.watcher.watch_pane(
                pane_id,
                path,
                Arc::new(move |ev, data| {
                    // Keep fast-scan (non-elevated) indexes fresh for watched folders.
                    if ev == "watch.changed"
                        && let Some(dir) = data.get("path").and_then(|v| v.as_str())
                    {
                        state_ev.search_index.refresh_dir(dir);
                    }
                    state_ev.emit_event(ev, data)
                }),
            );
            Ok(json!({ "watching": true }))
        }

        // --- Recycle Bin ---
        "trash.restore" => {
            let bin_paths = str_vec(p, "binPaths");
            let count = recycle::restore_items(&bin_paths)?;
            Ok(json!({ "restored": count }))
        }
        "trash.purge" => {
            let bin_paths = str_vec(p, "binPaths");
            let confirmed = p
                .get("confirmed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if !confirmed {
                bail!("Purging items from Recycle Bin requires explicit confirmation");
            }
            let sources: Vec<String> = bin_paths
                .into_iter()
                .map(|bp| format!("trash://{bp}"))
                .collect();
            let task_id = state.dispatcher.dispatch_delete(&sources, true, true)?;
            Ok(json!({ "taskId": task_id, "purged": sources.len() }))
        }
        "trash.empty" => {
            let confirmed = p
                .get("confirmed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if !confirmed {
                bail!("Emptying Recycle Bin requires explicit confirmation");
            }
            recycle::empty_recycle_bin()?;
            Ok(json!({ "emptied": true }))
        }

        // --- Dispatched File Operations ---
        "ops.checkConflicts" => {
            let sources = str_vec(p, "sources");
            let dest_dir = str_param(p, "destDir")?;
            let conflicts = state.dispatcher.check_conflicts(&sources, &dest_dir)?;
            Ok(serde_json::to_value(conflicts)?)
        }
        "ops.copy" | "ops.move" => {
            let is_move = req.method == "ops.move";
            let sources = str_vec(p, "sources");
            let dest_dir = str_param(p, "destDir")?;
            let conflict_policy = str_opt(p, "conflictPolicy").unwrap_or_else(|| "rename".into());
            let task_key = format!("op-{}", req.id);
            let remote_xfer = crate::remote_transfer::involves_remote(&sources, &dest_dir);
            state.emit_task(TaskUpdateDto {
                id: task_key.clone(),
                title: format!(
                    "{} {} item(s)",
                    if is_move { "Moving" } else { "Copying" },
                    sources.len()
                ),
                detail: dest_dir.clone(),
                progress: if remote_xfer { 0 } else { 25 },
                speed: if remote_xfer {
                    "Remote transfer".into()
                } else {
                    "IFileOperation".into()
                },
                eta: "working".into(),
                status: "running".into(),
            });
            // Remote transfers (ADR 0077) honour `task.cancel` for this task
            // id between files and report files/bytes as they go.
            let cancel = state.dispatcher.register_cancel(&task_key);
            let progress: Option<crate::remote_transfer::ProgressFn> = if remote_xfer {
                let st = Arc::clone(state);
                let id = task_key.clone();
                let verb = if is_move { "Moving" } else { "Copying" };
                Some(Arc::new(
                    move |pr: &crate::remote_transfer::TransferProgress| {
                        st.emit_task(TaskUpdateDto {
                            id: id.clone(),
                            title: format!("{verb} {}/{} file(s)", pr.files_done, pr.files_total),
                            detail: pr.current.clone(),
                            progress: pr.percent().min(99),
                            speed: format!(
                                "{} / {}",
                                crate::fs_provider::format_bytes(pr.bytes_done),
                                crate::fs_provider::format_bytes(pr.bytes_total)
                            ),
                            eta: "working".into(),
                            status: "running".into(),
                        });
                    },
                ))
            } else {
                None
            };
            let res = state.dispatcher.dispatch_copy_or_move_with_progress(
                is_move,
                &sources,
                &dest_dir,
                &conflict_policy,
                Some(Arc::clone(&cancel)),
                progress,
            );
            state.dispatcher.unregister_cancel(&task_key);
            let was_cancelled = cancel.load(std::sync::atomic::Ordering::SeqCst);
            match res {
                Ok((task_id, count)) => {
                    state.emit_task(TaskUpdateDto {
                        id: task_key,
                        title: format!(
                            "{} {count} item(s)",
                            if is_move { "Moved" } else { "Copied" }
                        ),
                        detail: dest_dir,
                        progress: 100,
                        speed: "Done".into(),
                        eta: "0s".into(),
                        status: "done".into(),
                    });
                    let (u, r) = state.dispatcher.undo_redo_counts();
                    Ok(
                        json!({ "taskId": task_id, "count": count, "canUndo": u > 0, "canRedo": r > 0 }),
                    )
                }
                Err(e) => {
                    state.emit_task(TaskUpdateDto {
                        id: task_key,
                        title: if was_cancelled {
                            format!("{} cancelled", if is_move { "Move" } else { "Copy" })
                        } else {
                            format!("{} failed", if is_move { "Move" } else { "Copy" })
                        },
                        detail: e.to_string(),
                        progress: 100,
                        speed: if was_cancelled { "Cancelled" } else { "Error" }.into(),
                        eta: "—".into(),
                        status: if was_cancelled { "cancelled" } else { "failed" }.into(),
                    });
                    Err(e)
                }
            }
        }
        "ops.rename" => {
            let source = str_param(p, "source")?;
            let new_name = str_param(p, "newName")?;
            let task_id = state.dispatcher.dispatch_rename(&source, &new_name)?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "taskId": task_id, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.bulkRename" => {
            let pairs = p
                .get("pairs")
                .and_then(|v| v.as_array())
                .context("Missing 'pairs' array")?;
            let mut renamed = 0usize;
            for item in pairs {
                let src = item.get("source").and_then(|v| v.as_str()).unwrap_or("");
                let dst = item.get("newName").and_then(|v| v.as_str()).unwrap_or("");
                if !src.is_empty() && !dst.is_empty() {
                    state.dispatcher.dispatch_rename(src, dst)?;
                    renamed += 1;
                }
            }
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "renamed": renamed, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.delete" => {
            let sources = str_vec(p, "sources");
            let permanent = p
                .get("permanent")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let confirmed = p
                .get("confirmed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let task_id = state
                .dispatcher
                .dispatch_delete(&sources, permanent, confirmed)?;
            Ok(json!({ "taskId": task_id, "count": sources.len(), "permanent": permanent }))
        }
        "ops.create" => {
            let dir_path = str_param(p, "dirPath")?;
            let names = str_vec(p, "names");
            let is_folder = p.get("isFolder").and_then(|v| v.as_bool()).unwrap_or(false);
            let created = state
                .dispatcher
                .create_items(&dir_path, &names, is_folder)?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "created": created, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.createFromTemplate" => {
            let dir_path = str_param(p, "dirPath")?;
            let ext = str_param(p, "ext")?;
            let name = str_opt(p, "name");
            let created =
                state
                    .dispatcher
                    .create_from_template(&dir_path, &ext, name.as_deref())?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({
                "path": fs_provider::local_path_string(&created.path),
                "name": created.name,
                "source": created.source,
                "canUndo": u > 0,
                "canRedo": r > 0,
            }))
        }
        "ops.link" => {
            let source = str_param(p, "source")?;
            let dest_dir = str_param(p, "destDir")?;
            let link_name = str_param(p, "linkName")?;
            let kind = str_opt(p, "kind").unwrap_or_else(|| "symlink".into());
            let task_id = state
                .dispatcher
                .dispatch_link(&source, &dest_dir, &link_name, &kind)?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "taskId": task_id, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.undo" => {
            let msg = state.dispatcher.undo()?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "message": msg, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.redo" => {
            let msg = state.dispatcher.redo()?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "message": msg, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "task.cancel" => {
            let task_id = str_param(p, "taskId")?;
            let cancelled = state.dispatcher.cancel_task(&task_id);
            Ok(json!({ "cancelled": cancelled }))
        }

        // --- Archives ---
        "archive.pack" => {
            let sources: Vec<_> = str_vec(p, "sources")
                .into_iter()
                .map(|s| normalize_local_path(&s))
                .collect();
            let output_path = normalize_local_path(&str_param(p, "outputPath")?);
            let format = str_opt(p, "format").unwrap_or_else(|| "ZIP".into());
            let count = archive::pack_files(&sources, &output_path, &format)?;
            Ok(json!({ "packed": count, "outputPath": output_path.to_string_lossy() }))
        }
        "archive.extract" => {
            let archive_path = normalize_local_path(&str_param(p, "archivePath")?);
            let dest_dir = normalize_local_path(&str_param(p, "destDir")?);
            let count = archive::extract_zip(&archive_path, &dest_dir)?;
            Ok(json!({ "extracted": count, "destDir": dest_dir.to_string_lossy() }))
        }

        // --- Previews & Editor ---
        "preview.read" => {
            let path = str_param(p, "path")?;
            let limit_kb = p.get("limitKb").and_then(|v| v.as_u64()).unwrap_or(256) as usize;
            let include_full = p
                .get("includeFullText")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let res = preview::read_preview(&path, limit_kb, include_full)?;
            Ok(serde_json::to_value(res)?)
        }
        "preview.save" => {
            let path = str_param(p, "path")?;
            let content = str_param(p, "content")?;
            let bytes = preview::save_text_file(&path, &content)?;
            Ok(json!({ "saved": true, "bytes": bytes }))
        }

        // --- Native Shell & OS Clipboard & Icon Branding ---
        "shell.open" => {
            shell_win::shell_open(&str_param(p, "path")?)?;
            Ok(json!({ "opened": true }))
        }
        "shell.run_admin" => {
            shell_win::shell_run_as_admin(&str_param(p, "path")?)?;
            Ok(json!({ "opened": true }))
        }
        "shell.reveal" => {
            shell_win::reveal_in_explorer(&str_param(p, "path")?)?;
            Ok(json!({ "revealed": true }))
        }
        "shell.properties" => {
            shell_win::show_properties(&str_param(p, "path")?)?;
            Ok(json!({ "opened": true }))
        }
        "shell.contextMenu" => {
            let background = p
                .get("background")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            shell_win::show_shell_context_menu(&str_param(p, "path")?, background)?;
            Ok(json!({ "opened": true, "background": background }))
        }
        "shell.newTemplates" => {
            let templates = crate::shell_new::list_new_templates();
            Ok(serde_json::to_value(templates)?)
        }
        "update.check" => {
            let info = app_update::check_for_update()?;
            Ok(serde_json::to_value(info)?)
        }
        "update.apply" => {
            let res = app_update::apply_update()?;
            Ok(serde_json::to_value(res)?)
        }
        // Native "Choose Folder" dialog; `{path}` is absolute, or null on Cancel.
        "shell.pickFolder" => {
            let path = shell_win::pick_folder(
                str_opt(p, "initial"),
                str_opt(p, "title").unwrap_or_default(),
            )?;
            Ok(json!({ "path": path }))
        }
        "shell.openWithList" => {
            let apps = shell_win::list_open_with_apps(&str_param(p, "path")?);
            Ok(serde_json::to_value(apps)?)
        }
        "shell.openWithInvoke" => {
            let path = str_param(p, "path")?;
            let prog_id = str_opt(p, "progId");
            let invoke_name = str_opt(p, "invokeName").unwrap_or_default();
            let make_default = p
                .get("makeDefault")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if p.get("systemDialog")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
            {
                shell_win::open_with_system_dialog(&path)?;
            } else {
                shell_win::invoke_open_with(&path, prog_id.as_deref(), &invoke_name, make_default)?;
            }
            Ok(json!({ "invoked": true }))
        }
        "shell.openTerminal" => {
            let dir = str_param(p, "dir")?;
            let kind = str_opt(p, "kind").unwrap_or_else(|| "powershell".into());
            shell_win::open_terminal_at(&dir, &kind)?;
            Ok(json!({ "opened": true }))
        }
        "shell.ejectDrive" => {
            // Lock-aware since ADR 0075 §7: release any OwlCommander watcher on
            // the target drive first, then run safe_eject.
            let path = str_param(p, "path")?;
            if let Ok(letter) = crate::volume_eject::drive_letter(&path)
                && state.watcher.unwatch_drive(letter)
            {
                std::thread::sleep(std::time::Duration::from_millis(300));
            }
            let out = crate::volume_eject::safe_eject(&path)?;
            Ok(serde_json::to_value(out)?)
        }
        "drive.lockers" => {
            let path = str_param(p, "path")?;
            let report =
                crate::volume_eject::find_volume_lockers(&path, std::time::Duration::from_secs(8))?;
            Ok(serde_json::to_value(report)?)
        }
        "drive.releaseLockers" => {
            let pids: Vec<u32> = p
                .get("pids")
                .and_then(|v| v.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_u64())
                        .map(|x| x as u32)
                        .collect()
                })
                .unwrap_or_default();
            let force = p.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
            let confirmed = p
                .get("confirmed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if force && !confirmed {
                anyhow::bail!("Ending processes requires confirmation");
            }
            let report = crate::volume_eject::release_lockers(&pids, force)?;
            Ok(serde_json::to_value(report)?)
        }
        "clipboard.setFiles" => {
            // CF_HDROP + Preferred DropEffect in one session (ADR 0076 §5).
            let effect = str_opt(p, "effect").unwrap_or_else(|| "copy".into());
            let sequence =
                crate::ole_interop::set_clipboard_files_with_effect(&str_vec(p, "paths"), &effect)?;
            Ok(json!({ "ok": true, "sequence": sequence }))
        }
        "clipboard.info" => Ok(serde_json::to_value(crate::ole_interop::clipboard_info())?),
        "clipboard.materializeVirtual" => Ok(serde_json::to_value(
            crate::ole_interop::materialize_virtual()?,
        )?),
        // Outbound OLE drag on the OLE STA broker (ADR 0076 §4); answers when the drag ends.
        "dnd.dragOut" => Ok(serde_json::to_value(crate::ole_interop::drag_out(
            &str_vec(p, "paths"),
        )?)?),
        "clipboard.getFiles" => {
            let paths = crate::ole_interop::get_clipboard_files();
            Ok(json!({ "paths": paths }))
        }
        "clipboard.setText" => {
            crate::ole_interop::set_clipboard_text(&str_param(p, "text")?)?;
            Ok(json!({ "ok": true }))
        }
        // One clean launch transition (ADR 0073): in-process only, one-shot.
        "window.armStartupGuard" => Ok(json!({ "status": crate::startup_window::arm() })),
        "window.cursorOverOther" => Ok(json!({
            "overOther": crate::startup_window::cursor_over_other_window()
        })),
        "window.applyIcon" => {
            let ico_path = str_param(p, "icoPath")?;
            let title = str_opt(p, "titleContains").unwrap_or_else(|| "OwlCommander".into());
            let matched = shell_win::apply_window_icon(&ico_path, &title)?;
            Ok(json!({ "matched": matched }))
        }

        // --- Remote providers (ADR 0052 / 0063) ---
        "remote.test" => {
            let target = remote_target_param(p)?;
            let password = str_opt(p, "password");
            let msg = remote::test_connection(&target, password.as_deref())?;
            Ok(json!({ "message": msg, "url": remote_open_url(&target)? }))
        }
        "remote.connect" => {
            // Password is kept in the in-process session store only.
            let target = remote_target_param(p)?;
            let password = str_opt(p, "password").unwrap_or_default();
            let url = if target.scheme == RemoteScheme::Smb {
                remote::smb_connect(&target, &password)?
            } else {
                if target.scheme.uses_curl() {
                    remote::remember_password(&target, &password);
                }
                if let Err(e) = remote::test_connection(&target, None) {
                    remote::forget_password(&target);
                    return Err(e);
                }
                remote::format_remote_url(&target)
            };
            Ok(json!({ "url": url, "scheme": target.scheme.name() }))
        }
        "remote.disconnect" => {
            let url = str_param(p, "url")?;
            let target = remote::parse_remote_url(&url)?;
            let forgot = remote::forget_password(&target);
            if target.scheme == RemoteScheme::Smb {
                remote::smb_disconnect(&target)?;
            }
            Ok(json!({ "disconnected": true, "forgotPassword": forgot }))
        }
        "remote.schemes" => Ok(json!(
            RemoteScheme::ALL
                .iter()
                .map(|s| json!({ "scheme": s.name(), "defaultPort": s.default_port() }))
                .collect::<Vec<_>>()
        )),

        // --- OwlPeer v2 paired hosts, Direct TCP + Zero-Knowledge E2EE relay ---
        m if m.starts_with("peer.") => handle_peer(m, p),
        "remote.bookmarks.list" => Ok(serde_json::to_value(storage::load_remote_bookmarks())?),
        "remote.bookmarks.save" => {
            let bookmarks: Vec<RemoteBookmarkDto> =
                serde_json::from_value(p.get("bookmarks").cloned().unwrap_or_else(|| json!([])))?;
            storage::save_remote_bookmarks(&bookmarks)?;
            Ok(json!({ "saved": bookmarks.len() }))
        }

        // --- Tools ---
        "checksums.compute" => {
            let paths = str_vec(p, "paths");
            let algo = str_opt(p, "algo").unwrap_or_else(|| "SHA-256".into());
            let write_dir = str_opt(p, "writeManifestDir");
            let task_id = format!("chk-{}", req.id);
            let cancel = state.dispatcher.register_cancel(&task_id);
            let res = tools::compute_checksums(&paths, &algo, write_dir.as_deref(), &cancel);
            state.dispatcher.unregister_cancel(&task_id);
            let (rows, manifest_path) = res?;
            Ok(json!({ "rows": rows, "manifestPath": manifest_path }))
        }
        "checksums.verify" => {
            let manifest = str_param(p, "manifestPath")?;
            let algo = str_opt(p, "algo");
            let task_id = format!("ver-{}", req.id);
            let cancel = state.dispatcher.register_cancel(&task_id);
            let res = tools::verify_checksum_manifest(&manifest, algo.as_deref(), &cancel);
            state.dispatcher.unregister_cancel(&task_id);
            let rows = res?;
            Ok(json!({ "rows": rows }))
        }
        "sync.compare" => {
            let left = str_param(p, "leftDir")?;
            let right = str_param(p, "rightDir")?;
            let rows = tools::compare_directories(&left, &right)?;
            Ok(json!({ "rows": rows }))
        }
        "sync.execute" => {
            let actions = p
                .get("actions")
                .and_then(|v| v.as_array())
                .context("Missing 'actions' array")?;
            let mut synced = 0usize;
            for act in actions {
                let src = act.get("source").and_then(|v| v.as_str()).unwrap_or("");
                let dst_dir = act.get("destDir").and_then(|v| v.as_str()).unwrap_or("");
                if !src.is_empty() && !dst_dir.is_empty() {
                    let _ = std::fs::create_dir_all(normalize_local_path(dst_dir));
                    state.dispatcher.dispatch_copy_or_move(
                        false,
                        &[src.to_string()],
                        dst_dir,
                        "replace",
                    )?;
                    synced += 1;
                }
            }
            Ok(json!({ "synced": synced }))
        }
        "diff.compare" => {
            let left = str_param(p, "leftPath")?;
            let right = str_param(p, "rightPath")?;
            let lines = tools::diff_files(&left, &right)?;
            Ok(json!({ "lines": lines }))
        }
        "split.split" => {
            let source = str_param(p, "sourcePath")?;
            let part_bytes = p
                .get("partSizeBytes")
                .and_then(|v| v.as_u64())
                .unwrap_or(10 * 1024 * 1024);
            let parts = tools::split_file(&source, part_bytes)?;
            Ok(json!({ "parts": parts }))
        }
        "split.combine" => {
            let first = str_param(p, "firstPartPath")?;
            let (output_path, parts_count, crc_ok) = tools::combine_files(&first)?;
            Ok(json!({ "outputPath": output_path, "partsCount": parts_count, "crcOk": crc_ok }))
        }
        "search.run" => {
            let mut roots = str_vec(p, "roots");
            if roots.is_empty()
                && let Some(single) = str_opt(p, "root")
            {
                roots.push(single);
            }
            if roots.is_empty() {
                bail!("Missing 'root' or 'roots' parameter");
            }
            let query = str_opt(p, "query").unwrap_or_default();
            let search_content = p
                .get("searchContent")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let use_regex = p.get("useRegex").and_then(|v| v.as_bool()).unwrap_or(false);
            let case_sensitive = p
                .get("caseSensitive")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let extensions = str_vec(p, "extensions");
            let min_size_bytes = p.get("minSizeBytes").and_then(|v| v.as_u64());
            let max_size_bytes = p.get("maxSizeBytes").and_then(|v| v.as_u64());
            let modified_within_days = p.get("modifiedWithinDays").and_then(|v| v.as_u64());
            let max_hits = p.get("maxHits").and_then(|v| v.as_u64()).unwrap_or(200) as usize;
            let task_id = str_opt(p, "taskId").unwrap_or_else(|| format!("search-{}", req.id));
            let cancel = state.dispatcher.register_cancel(&task_id);
            let progress = search_progress_for(
                state,
                &task_id,
                if search_content { "content" } else { "walk" },
            );
            let opts = tools::SearchOptions {
                roots,
                query,
                search_content,
                use_regex,
                case_sensitive,
                extensions,
                min_size_bytes,
                max_size_bytes,
                modified_within_days,
                max_hits,
                progress: Some(Arc::clone(&progress)),
            };
            // The final `done` event goes out however this request ends.
            let _progress_done = FinishOnDrop(Arc::clone(&progress));
            let use_index = p.get("useIndex").and_then(|v| v.as_bool()).unwrap_or(true);
            if search_content {
                // Content: index candidates on a worker pool when every root
                // is covered, else the byte-scanning walk (ADR 0061 addendum).
                let started = std::time::Instant::now();
                let cands = if use_index {
                    state.search_index.content_candidates(&opts, &cancel)
                } else {
                    None
                };
                let (res, source, mode) = match &cands {
                    Some(c) => (
                        content_search::search_candidates(&opts, c, &cancel),
                        "index",
                        Some(c.mode.clone()),
                    ),
                    None => (content_search::search_walk(&opts, &cancel), "walk", None),
                };
                state.dispatcher.unregister_cancel(&task_id);
                let (hits, truncated) = res?;
                let warming = cands.is_none() && use_index && state.search_index.warm(&opts.roots);
                let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
                return Ok(json!({
                    "hits": hits,
                    "truncated": truncated,
                    "taskId": task_id,
                    "source": source,
                    "indexMode": mode,
                    "candidates": cands.as_ref().map(|c| c.len()),
                    "warming": warming,
                    "elapsedMs": (elapsed_ms * 100.0).round() / 100.0,
                }));
            }
            if use_index && let Some(indexed) = state.search_index.try_search(&opts, &cancel) {
                state.dispatcher.unregister_cancel(&task_id);
                let r = indexed?;
                return Ok(json!({
                    "hits": r.hits,
                    "truncated": r.truncated,
                    "taskId": task_id,
                    "source": "index",
                    "indexMode": r.mode,
                    "elapsedMs": (r.elapsed_ms * 100.0).round() / 100.0,
                }));
            }
            let started = std::time::Instant::now();
            let res = tools::search_files_advanced(&opts, &cancel);
            state.dispatcher.unregister_cancel(&task_id);
            let (hits, truncated) = res?;
            let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
            state.search_index.record_query(elapsed_ms, "walk");
            // Unindexed scope: warm it in the background so the next
            // keystrokes are answered from the index.
            let warming = use_index && state.search_index.warm(&opts.roots);
            Ok(json!({
                "hits": hits,
                "truncated": truncated,
                "taskId": task_id,
                "source": "walk",
                "warming": warming,
                "elapsedMs": (elapsed_ms * 100.0).round() / 100.0,
            }))
        }
        "search.index_status" => {
            if state.search_index.is_loaded() {
                Ok(state.search_index.status_snapshot())
            } else {
                Ok(state.search_index.status())
            }
        }
        "search.warm" => {
            let roots = str_vec(p, "roots");
            let started = state.search_index.warm(&roots);
            Ok(json!({
                "started": started,
                "status": state.search_index.status(),
            }))
        }

        // --- System modules (decision 0062): read-only probes ---
        "sys.telemetry" => Ok(state.sysmon.telemetry()),
        "sys.processes" => state.sysmon.processes(),
        "sys.kill_process" => {
            let pid = p
                .get("pid")
                .and_then(|v| v.as_u64())
                .context("Missing numeric parameter 'pid'")? as u32;
            let name = str_opt(p, "expectedName").or_else(|| str_opt(p, "name"));
            let confirmed = p
                .get("confirmed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if p.get("tree").and_then(|v| v.as_bool()).unwrap_or(false) {
                let mut out = sysmon::kill_process_tree(pid, name.as_deref(), confirmed)?;
                out["pid"] = json!(pid);
                out["tree"] = json!(true);
                return Ok(out);
            }
            let killed = sysmon::kill_process(pid, name.as_deref(), confirmed)?;
            Ok(json!({ "killed": true, "pid": pid, "name": killed }))
        }
        "sys.disk_scan_start" => {
            let root = str_param(p, "root")?;
            let scan_id = str_opt(p, "scanId").unwrap_or_else(|| format!("disk-scan-{}", req.id));
            let mut opts = sysmon::DiskScanOptions::default();
            if let Some(d) = p.get("maxDepth").and_then(|v| v.as_u64()) {
                opts.max_depth = (d as usize).clamp(1, 12);
            }
            if let Some(c) = p.get("maxChildren").and_then(|v| v.as_u64()) {
                opts.max_children = (c as usize).clamp(4, 200);
            }
            let method = match str_opt(p, "method").as_deref() {
                Some("fast") | Some("fast-scan") => mft_scan::ScanMethod::Fast,
                _ => mft_scan::ScanMethod::Auto,
            };
            let use_cache = p.get("useCache").and_then(|v| v.as_bool()).unwrap_or(false);
            let cancel = state.dispatcher.register_cancel(&scan_id);
            let sid = scan_id.clone();
            // DumpingGround's `openVolume` (ADR 0069): when the volume is
            // refused and the UI asked for it (`autoElevate`, a drive-root
            // Scan the user started), start the elevated worker on demand,
            // which shows the UAC prompt once, then take its donated handle.
            // Declining falls back to the directory walk.
            let auto_elevate = p
                .get("autoElevate")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let elevate_ms = std::sync::atomic::AtomicU64::new(0);
            let donate = |letter: char| {
                if auto_elevate && !state.elevation.connected() {
                    let t = std::time::Instant::now();
                    let started = state.elevation.start_worker();
                    elevate_ms.store(
                        t.elapsed().as_millis() as u64,
                        std::sync::atomic::Ordering::Relaxed,
                    );
                    started?;
                }
                state.elevation.open_volume(letter)
            };
            // A whole-drive scan reads the `$MFT`: keep index warm-ups off it.
            let _fg = (!use_cache && mft_scan::drive_root_letter(&root).is_some())
                .then(|| state.search_index.begin_foreground_scan());
            let res = mft_scan::run_disk_scan(
                &root,
                &opts,
                method,
                use_cache,
                &state.mft_cache,
                &donate,
                &cancel,
                &|mut ev| {
                    ev["scanId"] = json!(sid);
                    state.emit_event("sys.disk_scan_progress", ev);
                },
            );
            state.dispatcher.unregister_cancel(&scan_id);
            let mut out = res?;
            out["scanId"] = json!(scan_id);
            if !out["timings"].is_object() {
                out["timings"] = json!({});
            }
            out["timings"]["elevateMs"] =
                json!(elevate_ms.load(std::sync::atomic::Ordering::Relaxed));
            // Cost of the JSON the reply becomes on the wire (measured on a
            // copy; the real write happens in the transport).
            let t_ser = std::time::Instant::now();
            let bytes = serde_json::to_vec(&out).map(|v| v.len()).unwrap_or(0);
            out["timings"]["ipcSerializeMs"] = json!(t_ser.elapsed().as_millis() as u64);
            out["timings"]["replyBytes"] = json!(bytes);
            Ok(out)
        }
        "sys.elevation_status" => Ok(state.elevation.status()),
        "sys.elevate_worker" => state.elevation.start_worker(),
        "sys.elevate_stop" => {
            state.elevation.stop();
            Ok(state.elevation.status())
        }
        "sys.relaunch_elevated" => {
            let exe = str_opt(p, "exePath");
            let pid = p.get("appPid").and_then(|v| v.as_u64()).map(|v| v as u32);
            crate::elevate::relaunch_elevated(exe.as_deref(), pid)
        }
        "sys.disk_scan_cancel" => {
            let scan_id = str_param(p, "scanId")?;
            Ok(json!({ "cancelled": state.dispatcher.cancel_task(&scan_id) }))
        }
        "search.reindex" => {
            let roots: Vec<String> = str_vec(p, "roots")
                .into_iter()
                .filter(|r| fs_provider::normalize_local_path(r).is_dir())
                .collect();
            if !str_vec(p, "roots").is_empty() && roots.is_empty() {
                bail!("No readable local roots to index");
            }
            let task_id =
                str_opt(p, "taskId").unwrap_or_else(|| format!("search-index-{}", req.id));
            let cancel = state.dispatcher.register_cancel(&task_id);
            let disp = Arc::clone(&state.dispatcher);
            let tid = task_id.clone();
            let started = state.search_index.start_reindex(
                roots,
                cancel,
                Box::new(move || disp.unregister_cancel(&tid)),
            );
            Ok(json!({
                "started": started,
                "alreadyRunning": !started,
                "taskId": task_id,
                "status": state.search_index.status(),
            }))
        }
        "dupes.find" => {
            let root = str_param(p, "root")?;
            let by_name = p.get("byName").and_then(|v| v.as_bool()).unwrap_or(false);
            let by_size = p.get("bySize").and_then(|v| v.as_bool()).unwrap_or(true);
            let by_content = p.get("byContent").and_then(|v| v.as_bool()).unwrap_or(true);
            let task_id = str_opt(p, "taskId").unwrap_or_else(|| format!("dupes-{}", req.id));
            let cancel = state.dispatcher.register_cancel(&task_id);
            let progress = search_progress_for(state, &task_id, "walk");
            let _progress_done = FinishOnDrop(Arc::clone(&progress));
            let res = tools::find_duplicates(
                &root,
                by_name,
                by_size,
                by_content,
                &cancel,
                Some(&progress),
            );
            state.dispatcher.unregister_cancel(&task_id);
            let hits = res?;
            Ok(json!({ "hits": hits, "taskId": task_id }))
        }
        "shell.exec" => {
            let command = str_param(p, "command")?;
            let cwd = str_param(p, "cwd")?;
            let selected = str_vec(p, "selectedPaths");
            let run_id = str_opt(p, "runId").unwrap_or_else(|| format!("sh-{}", req.id));
            let timeout_ms = p
                .get("timeoutMs")
                .and_then(|v| v.as_u64())
                .map(|ms| std::time::Duration::from_millis(ms.clamp(1_000, 600_000)))
                .unwrap_or(std::time::Duration::from_secs(120));
            let cancel = state.dispatcher.register_cancel(&run_id);
            let state_ev = Arc::clone(state);
            let res = tools::run_shell_command_supervised(
                &command,
                &cwd,
                &selected,
                run_id.clone(),
                timeout_ms,
                cancel,
                Arc::new(move |ev, data| state_ev.emit_event(ev, data)),
            );
            state.dispatcher.unregister_cancel(&run_id);
            let out = res?;
            Ok(json!({
                "exitCode": out.exit_code,
                "lines": out.lines,
                "truncated": out.truncated,
                "timedOut": out.timed_out,
                "cancelled": out.cancelled,
                "runId": run_id,
            }))
        }

        // --- Persistence & Config & Environment Probes ---
        "icon.get" => {
            let path = str_param(p, "path")?;
            let is_dir = p.get("isDir").and_then(|v| v.as_bool()).unwrap_or(false);
            let size = p.get("size").and_then(|v| v.as_u64()).unwrap_or(64) as u32;
            let (uri, accent) = match win_icon::get_icon_with_accent(&path, is_dir, size) {
                Some((u, a)) => (Some(u), a),
                None => (None, None),
            };
            Ok(json!({ "uri": uri, "accent": accent }))
        }
        "icon.batch" => {
            let items = p
                .get("items")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let reqs: Vec<(String, String, bool, u32)> = items
                .iter()
                .filter_map(|item| {
                    let path = item.get("path").and_then(|v| v.as_str())?;
                    let is_dir = item.get("isDir").and_then(|v| v.as_bool()).unwrap_or(false);
                    let size = item.get("size").and_then(|v| v.as_u64()).unwrap_or(64) as u32;
                    let key = item
                        .get("key")
                        .and_then(|v| v.as_str())
                        .map(String::from)
                        .unwrap_or_else(|| path.to_string());
                    Some((key, path.to_string(), is_dir, size))
                })
                .collect();
            // Shell extraction is 5-50 ms per uncached `.exe`; spread it over
            // a few threads (each enters its own STA in `win_icon`).
            let results = icon_batch_parallel(&reqs);
            let mut map = serde_json::Map::new();
            let mut accents = serde_json::Map::new();
            for (key, res) in results {
                if let Some((uri, accent)) = res {
                    map.insert(key.clone(), Value::String(uri));
                    if let Some(hex) = accent {
                        accents.insert(key, Value::String(hex));
                    }
                }
            }
            Ok(json!({ "icons": Value::Object(map), "accents": Value::Object(accents) }))
        }
        "deps.check" => {
            let items = tools::probe_dependencies();
            Ok(json!({ "items": items }))
        }
        // Portable `Data\` vs per-user folders and the copy-first migration
        // (ADR 0078); all writes happen here, never in the GUI.
        "data.layout" => Ok(serde_json::to_value(crate::data_paths::layout_info())?),
        "data.migrate" => {
            let include_caches = p
                .get("includeCaches")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            Ok(serde_json::to_value(crate::data_paths::migrate(
                include_caches,
            )?)?)
        }
        "data.dismissMigration" => {
            crate::data_paths::dismiss_migration()?;
            Ok(json!({ "ok": true }))
        }
        "config.openDir" => {
            let dir = storage::config_dir();
            shell_win::shell_open(&dir.to_string_lossy())?;
            Ok(json!({ "opened": true, "path": dir.to_string_lossy() }))
        }
        "config.openKeymap" => {
            let path = storage::ensure_keymap_toml()?;
            let reveal = p.get("reveal").and_then(|v| v.as_bool()).unwrap_or(false);
            if reveal {
                shell_win::reveal_in_explorer(&path.to_string_lossy())?;
            } else {
                shell_win::shell_open(&path.to_string_lossy())?;
            }
            Ok(json!({ "opened": true, "path": path.to_string_lossy() }))
        }
        "config.importLegacy" => {
            let custom = str_opt(p, "path").map(std::path::PathBuf::from);
            let force = p.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
            let payload = storage::import_legacy_config(custom.as_deref(), force)?;
            Ok(serde_json::to_value(payload)?)
        }
        "config.yazi.load" => {
            storage::auto_import_legacy_if_needed();
            let cfg = storage::load_yazi_mgr_config();
            Ok(serde_json::to_value(cfg)?)
        }
        "config.yazi.save" => {
            let cfg: YaziMgrConfigDto = serde_json::from_value(p.clone())?;
            let path = storage::save_yazi_mgr_config(&cfg)?;
            Ok(json!({ "saved": true, "path": path }))
        }
        "storage.load" => {
            let key = str_param(p, "key")?;
            if key == "settings" || key == "session" || key == "searches" {
                storage::auto_import_legacy_if_needed();
            }
            let file = format!("{key}.json");
            let val = storage::load_json(&file).unwrap_or(Value::Null);
            Ok(json!({ "value": val }))
        }
        "storage.save" => {
            let key = str_param(p, "key")?;
            let file = format!("{key}.json");
            let val = p.get("value").cloned().unwrap_or(Value::Null);
            let saved_path = storage::save_json(&file, &val)?;
            Ok(json!({ "saved": true, "path": saved_path }))
        }

        other => bail!("Unknown RPC method: {other}"),
    }
}

/// `settings.json` as the UI last saved it (`Null` under unit tests, which
/// must never read or write the real per-user settings).
fn peer_settings() -> Value {
    if cfg!(test) {
        return Value::Null;
    }
    storage::load_json("settings.json").unwrap_or(Value::Null)
}

fn peer_status(node: &owlpeer::PeerNode) -> Value {
    let mut st = node.host_status();
    if let Some(on) = peer_settings()
        .get("peerHostAutoStart")
        .and_then(Value::as_bool)
    {
        st["autoStart"] = json!(on);
    }
    st
}

/// Relay endpoints for a host start / client: explicit `relayUrls` /
/// `relayUrl` params first, then settings, then the built-in fallbacks.
/// Relay URLs for a request: explicit `relays: [{url, token?}]` (tokens
/// go into this PC's token store, never into a response), `relayUrls`,
/// `relayUrl`, then the configured `settings.json` relays. There is no
/// built-in relay.
fn peer_relays(node: &owlpeer::PeerNode, p: &Value, settings: &Value) -> Result<Vec<String>> {
    let mut list: Vec<String> = Vec::new();
    if let Some(arr) = p.get("relays").and_then(Value::as_array) {
        for e in arr {
            let (url, token) = match e {
                Value::String(u) => (u.as_str(), None),
                _ => (
                    e.get("url").and_then(Value::as_str).unwrap_or_default(),
                    e.get("token").and_then(Value::as_str),
                ),
            };
            if url.trim().is_empty() {
                continue;
            }
            owlpeer::ws::WsUrl::parse(url)?;
            // An explicit entry without a token leaves an existing one alone.
            if token.is_some_and(|t| !t.trim().is_empty()) {
                node.set_relay_token(url, token)?;
            }
            list.push(url.to_string());
        }
    }
    if let Some(one) = str_opt(p, "relayUrl") {
        list.push(one);
    }
    if let Some(arr) = p.get("relayUrls").and_then(Value::as_array) {
        list.extend(arr.iter().filter_map(Value::as_str).map(str::to_string));
    }
    if !cfg!(test) {
        list.extend(owlpeer::settings_relays(settings));
    }
    Ok(owlpeer::canonical_relays(&list))
}

fn handle_peer(method: &str, p: &Value) -> Result<Value> {
    let node = owlpeer::PeerNode::global()?;
    let settings = peer_settings();
    if !cfg!(test) {
        owlpeer::apply_settings(&node, &settings);
    }
    if let Some(on) = p.get("useSystemProxy").and_then(Value::as_bool) {
        owlpeer::proxy::set_enabled(on);
    }
    let host_id = || str_param(p, "hostId");
    match method {
        "peer.host.status" => Ok(peer_status(&node)),
        "peer.host.start" => {
            let relays = peer_relays(&node, p, &settings)?;
            let relay_on = p.get("relay").and_then(Value::as_bool).unwrap_or(true);
            let port = p
                .get("port")
                .and_then(Value::as_u64)
                .map(|n| u16::try_from(n).context("Port out of range"))
                .transpose()?
                .unwrap_or(owlpeer::DEFAULT_PORT);
            node.host_start(owlpeer::HostConfig {
                port,
                relays: if relay_on { relays } else { Vec::new() },
                share_root: str_opt(p, "shareRoot")
                    .filter(|s| !s.trim().is_empty())
                    .map(PathBuf::from),
                advertise: None,
                // Tests never open a LAN listener (no firewall prompt).
                loopback_only: cfg!(test),
            })?;
            Ok(peer_status(&node))
        }
        "peer.host.stop" => {
            node.host_stop();
            Ok(peer_status(&node))
        }
        "peer.host.offer" => {
            let offer = node.host_offer(str_opt(p, "name").as_deref())?;
            Ok(json!({
                "uri": offer.to_uri(),
                "pairCode": offer.short_code,
                "expiresAt": owlpeer::now_secs() + owlpeer::PeerNode::offer_ttl().as_secs(),
            }))
        }
        "peer.host.revoke" => {
            let key = str_param(p, "pub")?;
            Ok(json!({ "revoked": node.host_revoke(&key)? }))
        }
        "peer.host.autostart" => {
            let on = p
                .get("enabled")
                .and_then(Value::as_bool)
                .context("Missing enabled")?;
            node.set_auto_start(on);
            if !cfg!(test) {
                let mut settings = match storage::load_json("settings.json") {
                    Some(Value::Object(m)) => Value::Object(m),
                    _ => json!({}),
                };
                settings["peerHostAutoStart"] = json!(on);
                storage::save_json("settings.json", &settings)?;
            }
            Ok(json!({ "autoStart": on }))
        }
        // Windows Firewall for the direct listener (ADR 0079 addendum).
        "peer.firewall.check" => {
            node.firewall_check();
            Ok(peer_status(&node))
        }
        // Explicit user action: shows the UAC prompt.
        "peer.firewall.allow" => {
            node.firewall_allow()?;
            Ok(peer_status(&node))
        }
        // Reachability of each relay endpoint from this network.
        "peer.relay.probe" => {
            let mut urls = peer_relays(&node, p, &settings)?;
            if let Some(h) = str_opt(p, "hostId")
                && let Some(ph) = node
                    .paired_list()
                    .as_array()
                    .and_then(|a| a.iter().find(|x| x["hostId"] == h.as_str()).cloned())
            {
                let mut theirs: Vec<String> = ph["relays"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(Value::as_str)
                            .map(str::to_string)
                            .collect()
                    })
                    .unwrap_or_default();
                theirs.extend(urls);
                urls = owlpeer::canonical_relays(&theirs);
            }
            Ok(json!({ "results": node.probe_relays(&urls), "proxy": owlpeer::proxy::describe() }))
        }
        // Client relay list + proxy + force-relay switches (also read from settings).
        "peer.relay.config" => {
            if p.get("relays").is_some()
                || p.get("relayUrls").is_some()
                || p.get("relayUrl").is_some()
            {
                node.set_client_relays(&peer_relays(&node, p, &settings)?);
            }
            if let Some(force) = p.get("forceRelay").and_then(Value::as_bool) {
                node.set_relay_only(force);
            }
            Ok(json!({
                "relayUrls": node.client_relays(),
                // URL + whether this PC has a token; tokens never leave.
                "relays": node.relay_config(),
                "useSystemProxy": owlpeer::proxy::enabled(),
                "forceRelay": node.relay_only(),
                "proxy": owlpeer::proxy::describe(),
            }))
        }
        "peer.paired.list" => Ok(node.paired_list()),
        "peer.paired.pair" => node.pair(&str_param(p, "offer")?),
        "peer.paired.connect" => node.connect(&host_id()?),
        "peer.paired.disconnect" => Ok(json!({ "disconnected": node.disconnect(&host_id()?) })),
        "peer.paired.remove" => Ok(json!({ "removed": node.remove(&host_id()?)? })),
        "peer.paired.rename" => node.rename(&host_id()?, &str_param(p, "name")?),
        other => bail!("Unknown RPC method: {other}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::AtomicBool;

    #[derive(Default)]
    struct CollectSink(Mutex<Vec<(String, Value)>>);

    impl EventSink for CollectSink {
        fn emit(&self, event: &str, data: Value) {
            self.0.lock().unwrap().push((event.to_string(), data));
        }
    }

    fn rpc(id: u64, method: &str, params: Value) -> RpcRequest {
        RpcRequest {
            id,
            method: method.to_string(),
            params,
        }
    }

    #[test]
    fn in_process_bridge_handles_requests_without_stdio_and_reports_errors() {
        let sink = Arc::new(CollectSink::default());
        let bridge = Bridge::start(sink.clone()).expect("start in-process bridge");

        let ping = bridge
            .handle(&rpc(1, "bridge.ping", Value::Null))
            .expect("ping");
        let ping_line: Value =
            serde_json::from_str(&bridge.respond_line(&rpc(9, "bridge.ping", Value::Null)))
                .expect("respond_line is JSON");
        assert_eq!(ping_line["id"], 9);
        assert_eq!(ping_line["ok"], true);
        assert_eq!(ping["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(ping["staBroker"], "active");

        let unknown = bridge.respond(&rpc(2, "no.such.method", Value::Null));
        assert_eq!(unknown.id, 2);
        assert!(!unknown.ok);
        assert!(unknown.error.unwrap().contains("Unknown RPC method"));

        let missing = bridge.respond(&rpc(3, "fs.list", json!({})));
        assert!(!missing.ok, "missing required params must fail, not panic");

        // A copy through the in-process API still goes through the dispatcher
        // and pushes task.update events to the host-provided sink.
        let dir = temp_fixture("inproc");
        let src = dir.join("a.txt");
        fs::write(&src, "x").expect("write src");
        let dest = dir.join("dest");
        fs::create_dir_all(&dest).expect("mkdir dest");
        let copied = bridge.respond(&rpc(
            4,
            "ops.copy",
            json!({
                "sources": [src.to_string_lossy()],
                "destDir": dest.to_string_lossy(),
                "conflictPolicy": "rename",
            }),
        ));
        assert!(copied.ok, "copy failed: {:?}", copied.error);
        assert!(dest.join("a.txt").exists());
        let events = sink.0.lock().unwrap();
        assert!(
            events.iter().any(|(ev, _)| ev == "task.update"),
            "expected task.update events via sink, got {events:?}"
        );
        drop(events);

        bridge.shutdown();
        bridge.shutdown(); // idempotent
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn request_lines_parse_blank_malformed_and_valid_input_like_the_sidecar() {
        assert!(matches!(parse_request_line("   "), Ok(None)));
        let err = parse_request_line("{not json").unwrap_err();
        let v: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(v["id"], 0);
        assert_eq!(v["ok"], false);
        assert!(
            v["error"]
                .as_str()
                .unwrap()
                .starts_with("Malformed JSON request")
        );
        let req = parse_request_line(r#"{"id":7,"method":"bridge.ping"}"#)
            .unwrap()
            .unwrap();
        assert_eq!(req.id, 7);
        assert_eq!(req.params, Value::Null);
    }

    #[test]
    fn handler_panics_become_error_responses_for_the_same_id() {
        let resp = respond_guarded(42, || {
            let s = String::from("扫描.txt");
            let _ = &s[..4]; // the classify_extension bug class
            Ok(Value::Null)
        });
        assert_eq!(resp.id, 42);
        assert!(!resp.ok);
        let err = resp.error.unwrap();
        assert!(err.starts_with("internal panic: "), "{err}");
        assert!(err.contains("char boundary"), "{err}");

        let ok = respond_guarded(1, || Ok(json!({ "x": 1 })));
        assert!(ok.ok && ok.result.unwrap()["x"] == 1);
        let failed = respond_guarded(2, || bail!("nope"));
        assert_eq!(failed.error.as_deref(), Some("nope"));

        let line: Value = serde_json::from_str(&error_line(7, "boom \"quoted\"")).unwrap();
        assert_eq!(line["id"], 7);
        assert_eq!(line["ok"], false);
        assert_eq!(line["error"], "boom \"quoted\"");
    }

    #[test]
    fn ndjson_sink_writes_one_event_object_per_line() {
        let buf = Arc::new(Mutex::new(Vec::<u8>::new()));
        let sink = NdjsonSink::new(Arc::clone(&buf));
        sink.emit("watch.changed", json!({ "rev": 1 }));
        sink.emit("drives.changed", json!({ "drives": [] }));
        let text = String::from_utf8(buf.lock().unwrap().clone()).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 2);
        let first: Value = serde_json::from_str(lines[0]).unwrap();
        assert_eq!(first["event"], "watch.changed");
        assert_eq!(first["data"]["rev"], 1);
    }

    fn temp_fixture(name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("owl-bridge-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp fixture");
        dir
    }

    #[test]
    fn create_folder_never_claims_an_existing_folder_for_undo() {
        let dir = temp_fixture("create-existing");
        let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));
        let disp = BridgeDispatcher::new(Arc::clone(&shell));
        let existing = dir.join("New folder");
        fs::create_dir_all(&existing).expect("existing folder");
        fs::write(existing.join("keep.txt"), "keep").expect("existing content");

        let created = disp
            .create_items(&dir.to_string_lossy(), &["New folder".into()], true)
            .expect("create over an existing folder");
        assert!(created.is_empty(), "existing folder reported as created");
        assert_eq!(
            disp.undo_redo_counts().0,
            0,
            "no undo entry for an existing folder"
        );
        assert!(existing.join("keep.txt").exists());

        let created = disp
            .create_items(&dir.to_string_lossy(), &["New folder (2)".into()], true)
            .expect("create a new folder");
        assert_eq!(created, vec!["New folder (2)"]);
        assert!(dir.join("New folder (2)").is_dir());
        disp.undo().expect("undo create");
        assert!(!dir.join("New folder (2)").exists());
        assert!(existing.join("keep.txt").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dispatcher_plans_and_executes_local_create_rename_copy_and_undo() {
        let dir = temp_fixture("ops");
        let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));
        let disp = BridgeDispatcher::new(Arc::clone(&shell));

        let created = disp
            .create_items(&dir.to_string_lossy(), &["alpha.txt".into()], false)
            .expect("create alpha");
        assert_eq!(created, vec!["alpha.txt"]);
        let alpha = dir.join("alpha.txt");
        fs::write(&alpha, "hello owl").expect("write alpha");

        disp.dispatch_rename(&alpha.to_string_lossy(), "beta.txt")
            .expect("rename via IFileOperation");
        let beta = dir.join("beta.txt");
        assert!(beta.exists() && !alpha.exists());

        let msg = disp.undo().expect("undo rename");
        assert!(msg.contains("Undid rename"));
        assert!(alpha.exists() && !beta.exists());

        let sub = dir.join("dest");
        fs::create_dir_all(&sub).expect("create dest");
        let (_tid, count) = disp
            .dispatch_copy_or_move(
                false,
                &[alpha.to_string_lossy().into_owned()],
                &sub.to_string_lossy(),
                "rename",
            )
            .expect("copy via IFileOperation");
        assert_eq!(count, 1);
        assert!(sub.join("alpha.txt").exists());

        // Conflict detection sees existing destination file
        let conflicts = disp
            .check_conflicts(
                &[alpha.to_string_lossy().into_owned()],
                &sub.to_string_lossy(),
            )
            .expect("check conflicts");
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].name, "alpha.txt");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dispatcher_routes_remote_copy_and_move_through_the_remote_executor() {
        // ADR 0077: local → remote and remote → local through one plan each,
        // on the remote executor (an in-memory server stands in for SFTP).
        use crate::remote_transfer::fake::FakeRemote;
        let dir = temp_fixture("remote-xfer");
        let local = dir.join("report.txt");
        fs::write(&local, "owl").expect("write source");
        let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));
        let disp = BridgeDispatcher::new(Arc::clone(&shell));
        let fake = Arc::new(FakeRemote::default());
        fake.dir("sftp://me@peer/inbox");
        disp.set_remote_transport(fake.clone());

        let src = local.to_string_lossy().into_owned();
        assert!(
            disp.check_conflicts(std::slice::from_ref(&src), "sftp://me@peer/inbox")
                .unwrap()
                .is_empty()
        );
        let (_t, n) = disp
            .dispatch_copy_or_move(
                false,
                std::slice::from_ref(&src),
                "sftp://me@peer/inbox",
                "rename",
            )
            .expect("upload");
        assert_eq!(n, 1);
        assert_eq!(
            fake.get("sftp://me@peer/inbox/report.txt"),
            Some(Some(b"owl".to_vec()))
        );
        let conflicts = disp
            .check_conflicts(std::slice::from_ref(&src), "sftp://me@peer/inbox")
            .unwrap();
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].target_path, "sftp://me@peer/inbox/report.txt");
        let (undo_before, _) = disp.undo_redo_counts();

        // Remote → local move: arrives, then the remote source is removed.
        let down = dir.join("down");
        fs::create_dir_all(&down).expect("down dir");
        let progress_hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let hits = Arc::clone(&progress_hits);
        disp.dispatch_copy_or_move_with_progress(
            true,
            &["sftp://me@peer/inbox/report.txt".into()],
            &down.to_string_lossy(),
            "rename",
            None,
            Some(Arc::new(
                move |_p: &crate::remote_transfer::TransferProgress| {
                    hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                },
            )),
        )
        .expect("download move");
        assert_eq!(fs::read_to_string(down.join("report.txt")).unwrap(), "owl");
        assert!(!fake.has("sftp://me@peer/inbox/report.txt"));
        assert_eq!(progress_hits.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert_eq!(
            disp.undo_redo_counts().0,
            undo_before,
            "remote transfers push no undo"
        );

        // Sources from different providers in one request are refused.
        let mixed = disp.dispatch_copy_or_move(
            false,
            &[src.clone(), "sftp://me@peer/inbox".into()],
            "ftp://other/x",
            "rename",
        );
        assert!(mixed.is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn listing_a_missing_or_non_directory_path_fails_with_a_reason() {
        // Roadmap v0.2.02 item 9: the pathbar validates through `fs.list`, so a
        // fake location must be an error (never an empty listing).
        let dir = temp_fixture("navcheck");
        let file = dir.join("plain.txt");
        fs::write(&file, "x").expect("write file");
        let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));

        let missing = dir.join("does-not-exist");
        let err = fs_provider::list_local_dir(&missing.to_string_lossy(), &shell).unwrap_err();
        let msg = format!("{err:#}");
        assert!(msg.contains("Cannot read directory"), "{msg}");
        assert!(msg.contains("does-not-exist"), "{msg}");

        assert!(fs_provider::list_local_dir(&file.to_string_lossy(), &shell).is_err());
        assert!(fs_provider::list_local_dir(&dir.to_string_lossy(), &shell).is_ok());
        assert!(archive::list_archive_dir("archive://C:/definitely-missing.zip").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn permanent_delete_requires_confirmation_and_archive_rejects_delete() {
        let dir = temp_fixture("safety");
        let f = dir.join("secret.txt");
        fs::write(&f, "data").expect("write file");
        let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));
        let disp = BridgeDispatcher::new(Arc::clone(&shell));

        // Unconfirmed permanent delete MUST fail
        let err = disp
            .dispatch_delete(&[f.to_string_lossy().into_owned()], true, false)
            .unwrap_err();
        assert!(err.to_string().contains("confirmation"));
        assert!(f.exists());

        // Read-only archive MUST reject delete
        let arc_err = disp
            .dispatch_delete(&["archive://C:/fake.zip!/a.txt".into()], false, false)
            .unwrap_err();
        assert!(arc_err.to_string().contains("read-only"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn zip_pack_browse_preview_and_extract_round_trip() {
        let dir = temp_fixture("zip");
        let src_file = dir.join("hello.txt");
        fs::write(&src_file, "OwlCommander ZIP test\nline 2\n").expect("write source");
        let zip_path = dir.join("bundle.zip");

        let packed = archive::pack_files(&[src_file], &zip_path, "ZIP").expect("pack zip");
        assert_eq!(packed, 1);

        let url = archive::archive_url(&zip_path, "");
        let listed = archive::list_archive_dir(&url).expect("list zip");
        assert_eq!(listed.provider, "archive");
        assert_eq!(listed.delete_capability, "unsupported");
        assert_eq!(listed.entries.len(), 1);
        assert_eq!(listed.entries[0].name, "hello.txt");

        let entry_url = archive::archive_url(&zip_path, "hello.txt");
        let prev = preview::read_preview(&entry_url, 64, true).expect("preview zip entry");
        assert_eq!(prev.kind, "text");
        assert!(prev.full_text.unwrap().contains("OwlCommander ZIP test"));

        let out_dir = dir.join("extracted");
        let n = archive::extract_zip(&zip_path, &out_dir).expect("extract zip");
        assert_eq!(n, 1);
        assert_eq!(
            fs::read_to_string(out_dir.join("hello.txt")).expect("read extracted"),
            "OwlCommander ZIP test\nline 2\n"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn checksums_diff_split_combine_search_and_dupes_work_on_real_files() {
        let dir = temp_fixture("tools");
        let a = dir.join("a.txt");
        let b = dir.join("b.txt");
        let dup = dir.join("a_copy.txt");
        fs::write(&a, "line1\nline2\nline3\n").expect("write a");
        fs::write(&b, "line1\nline2_mod\nline3\n").expect("write b");
        fs::write(&dup, "line1\nline2\nline3\n").expect("write dup");

        let cancel = AtomicBool::new(false);

        // Checksums + verify
        let (rows, manifest) = tools::compute_checksums(
            &[a.to_string_lossy().into_owned()],
            "SHA-256",
            Some(&dir.to_string_lossy()),
            &cancel,
        )
        .expect("compute sha256");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].hash.len(), 64);
        let ver = tools::verify_checksum_manifest(&manifest.expect("manifest"), None, &cancel)
            .expect("verify manifest");
        assert_eq!(ver.len(), 1);
        assert_eq!(ver[0].status, "ok");

        // Diff
        let diff = tools::diff_files(&a.to_string_lossy(), &b.to_string_lossy()).expect("diff");
        assert!(diff.iter().any(|l| l.kind == "del" && l.left == "line2"));
        assert!(
            diff.iter()
                .any(|l| l.kind == "add" && l.right == "line2_mod")
        );

        // Split & Combine
        let big = dir.join("payload.bin");
        fs::write(&big, vec![42u8; 150_000]).expect("write big");
        let parts = tools::split_file(&big.to_string_lossy(), 64 * 1024).expect("split");
        assert!(parts.len() >= 3); // .001, .002, .003, .crc
        fs::remove_file(&big).expect("remove original before combine");
        let (combined_path, count, crc_ok) = tools::combine_files(&parts[0]).expect("combine");
        assert!(count >= 2);
        assert!(crc_ok);
        assert_eq!(fs::metadata(combined_path).expect("meta").len(), 150_000);

        // Search
        let (hits, _) = tools::search_files(
            &dir.to_string_lossy(),
            "line2_mod",
            true,
            false,
            50,
            &cancel,
        )
        .expect("content search");
        assert!(hits.iter().any(|h| h.name == "b.txt"));

        // Duplicates
        let dupes =
            tools::find_duplicates(&dir.to_string_lossy(), false, true, true, &cancel, None)
                .expect("find dupes");
        assert!(dupes.len() >= 2);

        // Shell template expansion
        let expanded =
            tools::expand_shell_template("echo $0 $@", &["C:\\a.txt".into(), "C:\\b.txt".into()]);
        assert_eq!(expanded, "echo \"C:\\a.txt\" \"C:\\a.txt\" \"C:\\b.txt\"");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deps_probe_returns_structured_entries_and_version_is_bumped() {
        assert_eq!(env!("CARGO_PKG_VERSION"), "0.2.2");
        let items = tools::probe_dependencies();
        assert_eq!(items.len(), 3);
        let ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids, vec!["pdftoppm", "ffmpeg", "openssh"]);
        for item in &items {
            assert!(!item.name.is_empty());
            assert!(!item.purpose.is_empty());
            assert!(!item.hint.is_empty());
        }
    }

    fn assert_hidpi_png_uri(uri: &str, min_px: u32, label: &str) {
        use base64::Engine as _;
        let b64 = uri
            .strip_prefix("data:image/png;base64,")
            .unwrap_or_else(|| panic!("{label}: missing PNG data URI prefix"));
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .unwrap_or_else(|e| panic!("{label}: invalid base64 PNG: {e}"));
        assert!(
            bytes.len() >= 24 && bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "{label}: invalid PNG header"
        );
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        assert!(
            w >= min_px && h >= min_px,
            "{label}: expected >= {min_px}x{min_px}, got {w}x{h}"
        );
    }

    #[test]
    fn native_shell_icon_extracts_valid_png_data_uris() {
        let dir_uri = win_icon::get_icon_data_uri("C:\\Windows", true, 64)
            .expect("Windows directory shell icon");
        assert_hidpi_png_uri(&dir_uri, 48, "C:\\Windows (64px bucket)");

        let dir_large_uri = win_icon::get_icon_data_uri("C:\\Windows", true, 128)
            .expect("Windows directory 128px shell icon");
        assert_hidpi_png_uri(&dir_large_uri, 64, "C:\\Windows (128px bucket)");

        let txt_uri = win_icon::get_icon_data_uri("sample.txt", false, 64)
            .expect("text file extension shell icon");
        assert_hidpi_png_uri(&txt_uri, 48, "sample.txt extension fallback");

        let trash_uri = win_icon::get_icon_data_uri("trash://", true, 64)
            .expect("recycle bin stock shell icon");
        assert_hidpi_png_uri(&trash_uri, 48, "trash:// stock icon");

        let dir_16_uri = win_icon::get_icon_data_uri("C:\\Windows", true, 16)
            .expect("Windows directory 16px shell icon");
        assert_hidpi_png_uri(&dir_16_uri, 16, "C:\\Windows (16px 1:1 bucket)");

        assert_eq!(win_icon::icon_bucket(16), 16);
        assert_eq!(win_icon::icon_bucket(20), 20);
        assert_eq!(win_icon::icon_bucket(24), 24);
        assert_eq!(win_icon::icon_bucket(32), 32);
        assert_eq!(win_icon::icon_bucket(48), 48);
        assert_eq!(win_icon::icon_bucket(64), 64);
        assert_eq!(win_icon::icon_bucket(128), 128);
    }

    #[test]
    fn dir_size_recursive_computes_nested_bytes_and_respects_cancel() {
        let dir = temp_fixture("dirsize");
        let sub = dir.join("nested");
        fs::create_dir_all(&sub).expect("create nested dir");
        fs::write(dir.join("a.bin"), vec![1u8; 1024]).expect("write a.bin");
        fs::write(sub.join("b.bin"), vec![2u8; 2048]).expect("write b.bin");

        let cancel = AtomicBool::new(false);
        let out = fs_provider::compute_paths_size(std::slice::from_ref(&dir), &cancel, 50_000);
        assert!(!out.cancelled);
        assert!(!out.truncated);
        assert_eq!(out.files, 2);
        assert_eq!(out.bytes, 3072);

        let cancel_now = AtomicBool::new(true);
        let cancelled =
            fs_provider::compute_paths_size(std::slice::from_ref(&dir), &cancel_now, 50_000);
        assert!(cancelled.cancelled);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn windows_drive_classification_and_open_with_enumeration_work() {
        assert_eq!(fs_provider::classify_win_drive_type(2), "removable");
        assert_eq!(fs_provider::classify_win_drive_type(3), "fixed");
        assert_eq!(fs_provider::classify_win_drive_type(4), "remote");
        assert_eq!(fs_provider::classify_win_drive_type(5), "cdrom");
        assert_eq!(fs_provider::classify_win_drive_type(6), "ramdisk");

        let drives = fs_provider::list_windows_drives();
        assert!(!drives.is_empty(), "Expected at least one Windows drive");
        for d in &drives {
            assert!(
                matches!(
                    d.drive_type.as_str(),
                    "fixed" | "removable" | "cdrom" | "remote" | "ramdisk"
                ),
                "Unexpected drive_type: {}",
                d.drive_type
            );
        }

        let handlers = shell_win::list_open_with_apps("sample.txt");
        assert!(
            !handlers.is_empty(),
            "Expected Windows SHAssocEnumHandlers to return handlers for .txt"
        );
        assert!(
            handlers
                .iter()
                .any(|h| !h.name.is_empty() && !h.invoke_name.is_empty()),
            "Expected populated handler UI & invoke names"
        );
    }

    #[test]
    fn dominant_icon_hex_extracts_saturated_brand_color_and_ignores_neutrals() {
        // 4x4 icon: mostly neutral white/gray background + 6 Android-green (#3ddc84) pixels
        let mut rgba = Vec::with_capacity(16 * 4);
        for i in 0..16 {
            if i < 6 {
                rgba.extend_from_slice(&[0x3d, 0xdc, 0x84, 255]);
            } else if i < 10 {
                rgba.extend_from_slice(&[250, 250, 250, 255]); // white bg
            } else if i < 13 {
                rgba.extend_from_slice(&[128, 128, 128, 255]); // neutral gray
            } else {
                rgba.extend_from_slice(&[255, 0, 0, 32]); // nearly transparent (alpha < 96)
            }
        }
        let hex = win_icon::dominant_icon_hex(&rgba).expect("expected saturated green accent");
        assert_eq!(hex, "#3ddc84");

        // Monochrome gray icon must return None
        let mut gray = Vec::with_capacity(16 * 4);
        for _ in 0..16 {
            gray.extend_from_slice(&[110, 112, 114, 255]);
        }
        assert_eq!(win_icon::dominant_icon_hex(&gray), None);
    }

    #[test]
    fn classify_extension_handles_multibyte_extensions_without_panicking() {
        for (name, tag) in [
            ("报告.测试扩展名", "测试扩展"),
            ("截图.扫", "扫"),
            ("x.ab扫cd", "AB扫C"),
            ("party.🦉🎉🦉🎉🦉", "🦉🎉🦉🎉"),
            ("data.ünïcödé", "üNïC"),
            ("archive.backup", "BACK"),
        ] {
            let (ext, label, cat, short) = fs_provider::classify_extension(name, false);
            assert_eq!(short, tag, "tag for {name}");
            assert!(short.chars().count() <= 4);
            assert_eq!(cat, "other");
            assert!(
                !ext.is_empty() && label.ends_with(" File"),
                "{name}: {label}"
            );
        }
    }

    #[test]
    fn classify_extension_maps_curated_iconic_file_types() {
        assert_eq!(
            fs_provider::classify_extension("app.apk", false),
            (
                "apk".into(),
                "Android Package".into(),
                "app".into(),
                "APK".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("WizTree64.exe", false),
            (
                "exe".into(),
                "Application".into(),
                "app".into(),
                "EXE".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("report.docx", false),
            (
                "docx".into(),
                "Word Document".into(),
                "doc".into(),
                "DOCX".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("budget.xlsx", false),
            (
                "xlsx".into(),
                "Excel Spreadsheet".into(),
                "sheet".into(),
                "XLSX".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("deck.pptx", false),
            (
                "pptx".into(),
                "PowerPoint Deck".into(),
                "slide".into(),
                "PPTX".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("clip.mp4", false),
            (
                "mp4".into(),
                "MP4 Video".into(),
                "video".into(),
                "MP4".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("win11.iso", false),
            (
                "iso".into(),
                "ISO Disk Image".into(),
                "disc".into(),
                "ISO".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("logo.svg", false),
            (
                "svg".into(),
                "SVG Vector".into(),
                "design".into(),
                "SVG".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("font.woff2", false),
            (
                "woff2".into(),
                "Web Font 2".into(),
                "font".into(),
                "WOFF2".into()
            )
        );
    }

    #[test]
    fn fast_parallel_search_handles_tokens_unicode_gitignored_and_cancel() {
        let dir = temp_fixture("fast-search");
        // Simulate a git repository with .gitignore + ignored directory + node_modules junk
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join(".git").join("dumping_ground_git.txt"), "skip me").unwrap();
        fs::write(dir.join(".gitignore"), "*.bak\nignored_dir/\n").unwrap();
        fs::create_dir_all(dir.join("ignored_dir")).unwrap();
        fs::create_dir_all(dir.join("node_modules").join("pkg")).unwrap();
        fs::write(
            dir.join("node_modules")
                .join("pkg")
                .join("dumping_ground.js"),
            "skip me",
        )
        .unwrap();

        fs::write(dir.join("dumping ground.txt"), "a").unwrap();
        fs::write(dir.join("ignored_dir").join("dumping_ground.md"), "b").unwrap();
        fs::write(dir.join("DumpingGround.log"), "0123456789").unwrap();
        fs::write(dir.join("secret_米米.bak"), "cjk").unwrap();
        fs::write(dir.join("über_notes.txt"), "unicode").unwrap();

        let root_s = dir.to_string_lossy().to_string();
        let cancel = AtomicBool::new(false);

        // 1. Multi-word token matching finds space, underscore, and CamelCase variants (including gitignored!)
        let (hits, truncated) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s.clone()],
                query: "dumping ground".into(),
                max_hits: 100,
                ..Default::default()
            },
            &cancel,
        )
        .unwrap();
        assert!(!truncated);
        let mut names: Vec<String> = hits.into_iter().map(|h| h.name).collect();
        names.sort();
        assert_eq!(
            names,
            vec![
                "DumpingGround.log",
                "dumping ground.txt",
                "dumping_ground.md"
            ]
        );

        // 2. CJK and Unicode case-folding work even on .gitignored *.bak files
        let (cjk_hits, _) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s.clone()],
                query: "米米".into(),
                max_hits: 50,
                ..Default::default()
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(cjk_hits.len(), 1);
        assert_eq!(cjk_hits[0].name, "secret_米米.bak");

        let (uni_hits, _) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s.clone()],
                query: "ÜBER".into(),
                max_hits: 50,
                ..Default::default()
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(uni_hits.len(), 1);
        assert_eq!(uni_hits[0].name, "über_notes.txt");

        // 3. Size filter applied cleanly after filename match
        let (sized_hits, _) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s.clone()],
                query: "dumping ground".into(),
                min_size_bytes: Some(5),
                max_hits: 50,
                ..Default::default()
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(sized_hits.len(), 1);
        assert_eq!(sized_hits[0].name, "DumpingGround.log");

        // 4. Cancellation flag via BridgeDispatcher aborts search immediately
        let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));
        let disp = BridgeDispatcher::new(shell);
        let task_cancel = disp.register_cancel("search-cancel-test");
        assert!(disp.cancel_task("search-cancel-test"));
        assert!(task_cancel.load(Ordering::Relaxed));
        let (cancelled_hits, _) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s],
                query: "dumping ground".into(),
                max_hits: 50,
                ..Default::default()
            },
            &task_cancel,
        )
        .unwrap();
        assert!(cancelled_hits.is_empty());
        disp.unregister_cancel("search-cancel-test");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn search_run_and_dupes_stream_throttled_progress_and_a_final_done_event() {
        let sink = Arc::new(CollectSink::default());
        let bridge = Bridge::start(sink.clone()).expect("start bridge");
        let dir = temp_fixture("search-progress");
        for d in 0..3 {
            let sub = dir.join(format!("d{d}"));
            fs::create_dir_all(&sub).unwrap();
            for f in 0..4 {
                fs::write(sub.join(format!("f{f}.txt")), format!("needle {d}-{f}")).unwrap();
            }
        }
        let root = dir.to_string_lossy().into_owned();
        let res = bridge
            .handle(&rpc(
                1,
                "search.run",
                json!({ "root": root, "query": "needle", "searchContent": true, "useIndex": false, "taskId": "prog-1" }),
            ))
            .expect("content search");
        assert_eq!(res["hits"].as_array().unwrap().len(), 12);
        let events: Vec<Value> = sink
            .0
            .lock()
            .unwrap()
            .iter()
            .filter(|(ev, d)| ev == "search.progress" && d["taskId"] == "prog-1")
            .map(|(_, d)| d.clone())
            .collect();
        assert!(!events.is_empty());
        let last = events.last().unwrap();
        assert_eq!(last["done"], true, "the request ends with a done event");
        assert_eq!(last["phase"], "content");
        assert_eq!(last["files"], 12);
        assert_eq!(last["dirs"], 3);
        assert_eq!(last["hits"], 12);
        assert_eq!(events.iter().filter(|e| e["done"] == true).count(), 1);
        // Throttled: far fewer events than files.
        assert!(events.len() <= 3, "{} events", events.len());

        bridge
            .handle(&rpc(
                2,
                "dupes.find",
                json!({ "root": root, "taskId": "prog-2" }),
            ))
            .expect("dupes");
        let dupes_done: Vec<Value> = sink
            .0
            .lock()
            .unwrap()
            .iter()
            .filter(|(ev, d)| {
                ev == "search.progress" && d["taskId"] == "prog-2" && d["done"] == true
            })
            .map(|(_, d)| d.clone())
            .collect();
        assert_eq!(dupes_done.len(), 1);
        assert!(dupes_done[0]["files"].as_u64().unwrap() >= 12);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn search_index_rpcs_reindex_report_status_and_accelerate_search_run() {
        let sink = Arc::new(CollectSink::default());
        let bridge = Bridge::start(sink.clone()).expect("start bridge");
        let dir = temp_fixture("index-rpc");
        fs::create_dir_all(dir.join("nested")).unwrap();
        fs::write(dir.join("nested").join("Owl Index 指南.md"), b"x").unwrap();
        let root = dir.to_string_lossy().into_owned();

        let status = bridge
            .handle(&rpc(1, "search.index_status", Value::Null))
            .expect("index status");
        assert!(status["indexDir"].as_str().is_some());
        assert!(matches!(status["state"].as_str(), Some("empty" | "ready")));

        // Before the scope is indexed, search.run walks and says so, and fast-path is off.
        let cold_req = rpc(2, "search.run", json!({ "root": root, "query": "指南" }));
        assert!(bridge.is_fast_path_request(&rpc(99, "bridge.ping", Value::Null)));
        assert!(!bridge.is_fast_path_request(&cold_req));
        let walked = bridge.handle(&cold_req).expect("walk search");
        assert_eq!(walked["source"], "walk");
        assert_eq!(walked["hits"].as_array().unwrap().len(), 1);

        let started = bridge
            .handle(&rpc(
                3,
                "search.reindex",
                json!({ "roots": [root], "taskId": "index-rpc-test" }),
            ))
            .expect("reindex");
        assert_eq!(started["started"], true);
        assert_eq!(started["taskId"], "index-rpc-test");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        let ready = loop {
            let st = bridge
                .handle(&rpc(4, "search.index_status", Value::Null))
                .expect("status");
            if st["building"] == false || std::time::Instant::now() > deadline {
                break st;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        };
        assert_eq!(ready["state"], "ready");
        assert_eq!(ready["mode"], "fast-scan");
        assert!(ready["entries"].as_u64().unwrap() >= 2);

        // Now the same scope is answered from the index (multi-token, CJK) and eligible for fast-path.
        let hot_req = rpc(
            5,
            "search.run",
            json!({ "root": root, "query": "owl 指南", "taskId": "q1" }),
        );
        assert!(bridge.is_fast_path_request(&hot_req));
        assert!(!bridge.is_fast_path_request(&rpc(
            50,
            "search.run",
            json!({ "root": root, "query": "owl", "searchContent": true }),
        )));
        assert!(!bridge.is_fast_path_request(&rpc(
            51,
            "search.run",
            json!({ "root": root, "query": "owl", "useIndex": false }),
        )));
        let indexed = bridge.handle(&hot_req).expect("indexed search");
        assert_eq!(indexed["source"], "index");
        assert_eq!(indexed["indexMode"], "fast-scan");
        assert!(indexed["elapsedMs"].as_f64().unwrap() < 270.0);
        assert_eq!(indexed["hits"][0]["name"], "Owl Index 指南.md");
        // Opting out forces the walker.
        let forced = bridge
            .handle(&rpc(
                6,
                "search.run",
                json!({ "root": root, "query": "指南", "useIndex": false }),
            ))
            .expect("forced walk");
        assert_eq!(forced["source"], "walk");
        let last = bridge
            .handle(&rpc(7, "search.index_status", Value::Null))
            .unwrap();
        assert_eq!(last["lastQuerySource"], "walk");

        // Unreadable roots are rejected instead of silently indexing nothing.
        assert!(
            bridge
                .handle(&rpc(
                    8,
                    "search.reindex",
                    json!({ "roots": [dir.join("missing").to_string_lossy()] }),
                ))
                .is_err()
        );
        let events = sink.0.lock().unwrap();
        assert!(events.iter().any(|(e, _)| e == "search.index_status"));
        drop(events);

        bridge.shutdown();
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(search_index_dir());
    }

    #[test]
    fn sys_module_rpcs_scan_then_delete_through_dispatcher() {
        let sink = Arc::new(CollectSink::default());
        let bridge = Bridge::start(sink.clone()).expect("start bridge");
        let dir = temp_fixture("sys-rpc");
        fs::create_dir_all(dir.join("junk")).unwrap();
        fs::write(dir.join("junk").join("huge.tmp"), vec![0u8; 50_000]).unwrap();
        fs::write(dir.join("keep.txt"), b"keep").unwrap();
        let root = dir.to_string_lossy().into_owned();

        let tel = bridge
            .handle(&rpc(1, "sys.telemetry", Value::Null))
            .expect("telemetry");
        assert!(tel["memTotalBytes"].as_u64().unwrap() > 0);
        let procs = bridge
            .handle(&rpc(2, "sys.processes", Value::Null))
            .expect("processes");
        assert!(
            procs["processes"]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p["pid"] == std::process::id())
        );
        // Unconfirmed kill is refused at the RPC boundary.
        assert!(
            bridge
                .handle(&rpc(3, "sys.kill_process", json!({ "pid": 4 })))
                .is_err()
        );

        let scan = bridge
            .handle(&rpc(
                4,
                "sys.disk_scan_start",
                json!({ "root": root, "scanId": "scan-rpc" }),
            ))
            .expect("disk scan");
        assert_eq!(scan["scanId"], "scan-rpc");
        assert_eq!(scan["totalBytes"], 50_004);
        let junk = &scan["tree"]["children"][0];
        assert_eq!(junk["name"], "junk");
        let huge = junk["children"][0]["path"].as_str().unwrap().to_string();
        assert!(huge.ends_with("junk\\huge.tmp"));
        assert!(
            sink.0
                .lock()
                .unwrap()
                .iter()
                .any(|(e, d)| e == "sys.disk_scan_progress" && d["scanId"] == "scan-rpc")
        );
        // Cancelling an unknown / finished scan is a clean no-op.
        let c = bridge
            .handle(&rpc(
                5,
                "sys.disk_scan_cancel",
                json!({ "scanId": "scan-rpc" }),
            ))
            .unwrap();
        assert_eq!(c["cancelled"], false);

        // Treemap delete routes through ops.delete (BridgeDispatcher):
        // permanent delete without confirmation is refused, confirmed succeeds.
        assert!(
            bridge
                .handle(&rpc(
                    6,
                    "ops.delete",
                    json!({ "sources": [huge], "permanent": true, "confirmed": false }),
                ))
                .is_err()
        );
        assert!(std::path::Path::new(&huge).exists());
        bridge
            .handle(&rpc(
                7,
                "ops.delete",
                json!({ "sources": [huge], "permanent": true, "confirmed": true }),
            ))
            .expect("confirmed permanent delete via dispatcher");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while std::path::Path::new(&huge).exists() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(!std::path::Path::new(&huge).exists());
        assert!(dir.join("keep.txt").exists());

        bridge.shutdown();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn data_layout_rpcs_report_per_user_in_tests_and_refuse_migration_there() {
        let sink = Arc::new(CollectSink::default());
        let bridge = Bridge::start(sink.clone()).expect("start bridge");
        let info = bridge
            .handle(&rpc(1, "data.layout", Value::Null))
            .expect("layout");
        assert_eq!(info["mode"], "per-user");
        assert_eq!(info["offerMigration"], false);
        assert!(
            info["configDir"]
                .as_str()
                .unwrap()
                .ends_with("OwlCommander")
        );
        let migrate = bridge.respond(&rpc(2, "data.migrate", json!({ "includeCaches": true })));
        assert!(!migrate.ok);
        assert!(
            migrate
                .error
                .unwrap_or_default()
                .contains("only available in portable mode")
        );
        let dismiss = bridge
            .handle(&rpc(3, "data.dismissMigration", Value::Null))
            .expect("dismiss is a no-op in per-user mode");
        assert_eq!(dismiss["ok"], true);
    }

    #[test]
    fn remote_and_tailcat_rpcs_validate_input_and_redact_errors() {
        let sink = Arc::new(CollectSink::default());
        let bridge = Bridge::start(sink.clone()).expect("start bridge");

        let schemes = bridge
            .handle(&rpc(1, "remote.schemes", Value::Null))
            .expect("schemes");
        let schemes = schemes.as_array().unwrap();
        assert_eq!(schemes.len(), 8);
        assert!(
            schemes
                .iter()
                .any(|s| s["scheme"] == "owlpeer" && s["defaultPort"] == 19427)
        );
        assert!(
            schemes
                .iter()
                .any(|s| s["scheme"] == "ftps" && s["defaultPort"] == 990)
        );

        let bad_scheme = bridge.respond(&rpc(
            2,
            "remote.test",
            json!({ "scheme": "gopher", "host": "h" }),
        ));
        assert!(
            bad_scheme
                .error
                .unwrap()
                .contains("Unsupported remote scheme")
        );
        let no_user = bridge.respond(&rpc(3, "remote.test", json!({ "host": "h" })));
        assert!(no_user.error.unwrap().contains("requires a user"));

        // Session-only password is dropped by remote.disconnect.
        let target = RemoteTarget::new(RemoteScheme::WebDavS, "eve", "dav.invalid", 0, "/");
        remote::remember_password(&target, "pw");
        let dis = bridge
            .handle(&rpc(
                4,
                "remote.disconnect",
                json!({ "url": "webdavs://eve@dav.invalid/x" }),
            ))
            .expect("disconnect");
        assert_eq!(dis["forgotPassword"], true);
        assert_eq!(remote::session_password(&target), None);

        // Remote writes go through the dispatcher: a remote location has no
        // recycle bin, so a recycle request is refused at planning time and a
        // permanent delete still needs explicit confirmation.
        for url in [
            "ftp://u@h.invalid/pub/a.txt",
            "webdavs://u@h.invalid/dav/a.txt",
        ] {
            let recycle = bridge.respond(&rpc(
                10,
                "ops.delete",
                json!({ "sources": [url], "permanent": false }),
            ));
            assert!(!recycle.ok, "remote recycle must be refused: {url}");
            let unconfirmed = bridge.respond(&rpc(
                11,
                "ops.delete",
                json!({ "sources": [url], "permanent": true, "confirmed": false }),
            ));
            assert!(
                unconfirmed
                    .error
                    .unwrap()
                    .contains("requires explicit confirmation"),
                "{url}"
            );
        }
        let bad_rename = bridge.respond(&rpc(
            12,
            "ops.rename",
            json!({ "source": "ftp://u@h.invalid/", "newName": "x" }),
        ));
        assert!(!bad_rename.ok, "renaming the remote root is refused");

        // Remote URLs never reach the local size walker.
        let size = bridge
            .handle(&rpc(
                5,
                "fs.dirSize",
                json!({ "paths": ["ftp://h.invalid/pub"] }),
            ))
            .expect("dirSize");
        assert_eq!(size["bytes"], 0);

        // Retired tailcat RPCs are cleanly rejected as unknown methods.
        assert!(!bridge.respond(&rpc(6, "tailcat.status", Value::Null)).ok);

        // Error responses never echo a bearer token.
        let leaked = respond_guarded(9, || {
            bail!("dial tcAbCdEf0123456789_secret-bearer-token: refused")
        });
        let err = leaked.error.unwrap();
        assert!(!err.contains("secret-bearer-token"), "{err}");
        assert!(err.contains("[redacted]"));

        bridge.shutdown();
    }

    #[test]
    fn owlpeer_rpc_surface_starts_host_and_issues_offers() {
        // ADR 0079: the GUI drives the host and paired list over JSON-RPC.
        let sink = Arc::new(CollectSink::default());
        let bridge = Bridge::start(sink.clone()).expect("start bridge");
        let st = bridge
            .handle(&rpc(1, "peer.host.status", Value::Null))
            .expect("status");
        assert!(st["hostId"].as_str().unwrap().starts_with("owl_"));
        assert!(st["authorized"].is_array());
        let no_offer = bridge.respond(&rpc(2, "peer.host.offer", json!({})));
        if st["running"] == false {
            assert!(!no_offer.ok, "offers need a running host");
        }
        let started = bridge
            .handle(&rpc(
                3,
                "peer.host.start",
                json!({ "port": 0, "relay": false }),
            ))
            .expect("start host");
        assert_eq!(started["running"], true);
        assert_eq!(started["relayState"], "notConfigured");
        assert!(started["port"].as_u64().unwrap() > 0);
        let offer = bridge
            .handle(&rpc(4, "peer.host.offer", json!({ "name": "Desk" })))
            .expect("offer");
        let uri = offer["uri"].as_str().unwrap();
        assert!(uri.starts_with("owlpeer://offer?v=1&id=owl_"), "{uri}");
        let code = offer["pairCode"].as_str().unwrap();
        assert_eq!(code.len(), 6, "{code}");
        assert!(code.bytes().all(|b| b.is_ascii_digit()), "{code}");
        assert!(offer["expiresAt"].as_u64().unwrap() > 0);
        assert!(owlpeer::Offer::parse(uri).is_ok());
        // Firewall state is always reported; a loopback test listener needs no rule.
        let fw = bridge
            .handle(&rpc(40, "peer.firewall.check", Value::Null))
            .expect("firewall check");
        assert_eq!(fw["firewall"], "allowed", "{fw}");
        assert!(fw["firewallDetail"].as_str().unwrap().contains("Loopback"));
        // Relay probe names the failing stage per endpoint (no network used):
        // a dead port is "blocked"; a web page where the relay should be
        // (homepage before the relay route is deployed) is "notRelay".
        let site = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let site_url = format!("ws://{}/relay", site.local_addr().unwrap());
        let site_thread = std::thread::spawn(move || {
            use std::io::{Read as _, Write as _};
            let (mut s, _) = site.accept().unwrap();
            let mut head = Vec::new();
            let mut b = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") && s.read(&mut b).unwrap_or(0) == 1 {
                head.push(b[0]);
            }
            let body = "<!doctype html><title>site</title>";
            let _ = write!(
                s,
                "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            );
        });
        let probe = bridge
            .handle(&rpc(
                41,
                "peer.relay.probe",
                json!({ "relayUrls": ["ws://127.0.0.1:1", site_url] }),
            ))
            .expect("probe");
        site_thread.join().unwrap();
        let r0 = &probe["results"][0];
        assert_eq!(
            (
                r0["ok"].as_bool(),
                r0["stage"].as_str(),
                r0["verdict"].as_str()
            ),
            (Some(false), Some("tcp"), Some("blocked")),
            "{probe}"
        );
        let r1 = &probe["results"][1];
        assert_eq!(
            (r1["ok"].as_bool(), r1["verdict"].as_str()),
            (Some(false), Some("notRelay")),
            "{probe}"
        );
        assert!(
            r1["error"]
                .as_str()
                .unwrap()
                .contains("not the OwlPeer relay"),
            "{probe}"
        );
        assert!(
            r0["error"]
                .as_str()
                .unwrap()
                .contains("Relay unreachable from this network")
        );
        let cfg = bridge
            .handle(&rpc(
                42,
                "peer.relay.config",
                json!({ "relayUrls": ["wss://a.example/relay/", "wss://a.example/relay"] }),
            ))
            .expect("relay config");
        assert_eq!(cfg["relayUrls"], json!(["wss://a.example/relay"]));
        // A relay token is stored on this PC but never echoed back.
        let cfg = bridge
            .handle(&rpc(
                43,
                "peer.relay.config",
                json!({ "relays": [{ "url": "wss://b.example/r", "token": "s3cret-relay-token" }] }),
            ))
            .expect("relay config with token");
        assert_eq!(cfg["relayUrls"], json!(["wss://b.example/r"]), "{cfg}");
        assert_eq!(cfg["relays"][0]["hasToken"], true, "{cfg}");
        assert!(!cfg.to_string().contains("s3cret-relay-token"), "{cfg}");
        let st = bridge
            .handle(&rpc(44, "peer.host.status", Value::Null))
            .expect("status");
        assert!(!st.to_string().contains("s3cret-relay-token"), "{st}");
        assert!(
            bridge
                .respond_line(&rpc(
                    45,
                    "peer.relay.config",
                    json!({ "relays": [{ "url": "wss://b.example/r", "token": "has space" }] }),
                ))
                .contains("printable characters")
        );
        // Pairing with our own offer is refused.
        assert!(
            !bridge
                .respond(&rpc(5, "peer.paired.pair", json!({ "offer": uri })))
                .ok
        );
        assert!(
            !bridge
                .respond(&rpc(6, "peer.paired.pair", json!({ "offer": "tc123" })))
                .ok
        );
        assert!(
            bridge
                .handle(&rpc(7, "peer.paired.list", Value::Null))
                .unwrap()
                .is_array()
        );
        assert!(
            !bridge
                .respond(&rpc(
                    8,
                    "peer.paired.connect",
                    json!({ "hostId": "owl_AAAAAAAAAAAAAAAA" })
                ))
                .ok
        );
        assert_eq!(
            bridge
                .handle(&rpc(9, "peer.host.revoke", json!({ "pub": "nobody" })))
                .unwrap()["revoked"],
            false
        );
        assert_eq!(
            bridge
                .handle(&rpc(10, "peer.host.autostart", json!({ "enabled": false })))
                .unwrap()["autoStart"],
            false
        );
        assert!(!bridge.respond(&rpc(11, "peer.nope", Value::Null)).ok);
        let stopped = bridge
            .handle(&rpc(12, "peer.host.stop", Value::Null))
            .expect("stop");
        assert_eq!(stopped["running"], false);
        bridge.shutdown();
    }

    #[test]
    fn rpc_lane_classification_and_dual_lane_isolation() {
        struct NoopSink;
        impl EventSink for NoopSink {
            fn emit(&self, _event: &str, _data: Value) {}
        }
        let bridge = Bridge::start(Arc::new(NoopSink)).expect("bridge");

        assert_eq!(
            bridge.rpc_lane(&rpc(1, "bridge.ping", Value::Null)),
            RpcLane::FastPath
        );
        assert_eq!(
            bridge.rpc_lane(&rpc(2, "task.cancel", json!({"taskId": "t1"}))),
            RpcLane::FastPath
        );
        assert_eq!(
            bridge.rpc_lane(&rpc(3, "sys.disk_scan_cancel", json!({"scanId": "s1"}))),
            RpcLane::FastPath
        );
        assert_eq!(
            bridge.rpc_lane(&rpc(4, "clipboard.setText", json!({"text": "hi"}))),
            RpcLane::FastPath
        );
        assert_eq!(
            bridge.rpc_lane(&rpc(5, "fs.list", json!({"path": "C:\\"}))),
            RpcLane::Interactive
        );
        assert_eq!(
            bridge.rpc_lane(&rpc(6, "icon.batch", json!({"items": []}))),
            RpcLane::Heavy
        );
        assert_eq!(
            bridge.rpc_lane(&rpc(7, "fs.dirSize", json!({"path": "C:\\"}))),
            RpcLane::Heavy
        );
        assert_eq!(
            bridge.rpc_lane(&rpc(
                8,
                "shell.exec",
                json!({"command": "echo hi", "cwd": "."})
            )),
            RpcLane::Heavy
        );

        // Saturate all 6 Heavy lane threads and verify Interactive lane still completes immediately.
        let pool = RpcWorkerPool::start("test-lane");
        let release = Arc::new(AtomicBool::new(false));
        let (entered_tx, entered_rx) = std::sync::mpsc::channel();
        for _ in 0..HEAVY_LANE_THREADS {
            let rel = Arc::clone(&release);
            let tx = entered_tx.clone();
            assert!(pool.submit(RpcLane::Heavy, move || {
                let _ = tx.send(());
                while !rel.load(Ordering::Relaxed) {
                    std::thread::sleep(std::time::Duration::from_millis(10));
                }
            }));
        }
        for _ in 0..HEAVY_LANE_THREADS {
            entered_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .expect("heavy worker entered");
        }

        let (ui_tx, ui_rx) = std::sync::mpsc::channel();
        let t0 = std::time::Instant::now();
        assert!(pool.submit(RpcLane::Interactive, move || {
            let _ = ui_tx.send(());
        }));
        ui_rx
            .recv_timeout(std::time::Duration::from_millis(500))
            .expect("interactive lane must not starve under saturated heavy lane");
        assert!(t0.elapsed().as_millis() < 250);

        release.store(true, Ordering::Relaxed);
        pool.shutdown_and_join(false);
        bridge.shutdown();
    }

    #[test]
    fn bridge_ping_under_8_heavy_threads_is_sub_millisecond() {
        struct NoopSink;
        impl EventSink for NoopSink {
            fn emit(&self, _event: &str, _data: Value) {}
        }
        let bridge = Bridge::start(Arc::new(NoopSink)).expect("bridge");
        let stop = Arc::new(AtomicBool::new(false));
        let mut load_threads = Vec::with_capacity(8);
        for _ in 0..8 {
            let s = Arc::clone(&stop);
            load_threads.push(std::thread::spawn(move || {
                let mut acc = 0u64;
                while !s.load(Ordering::Relaxed) {
                    for k in 0..10_000u64 {
                        acc = acc.wrapping_mul(6364136223846793005).wrapping_add(k);
                    }
                    std::hint::black_box(acc);
                    std::thread::yield_now();
                }
            }));
        }

        // Warm once, then measure 100 fast-path `bridge.ping` responses under 8-thread contention.
        let _ = bridge.respond_line(&rpc(1, "bridge.ping", Value::Null));
        let mut samples_us = Vec::with_capacity(100);
        for i in 0..100u64 {
            let t0 = std::time::Instant::now();
            let line = bridge.respond_line(&rpc(i + 10, "bridge.ping", Value::Null));
            samples_us.push(t0.elapsed().as_secs_f64() * 1_000_000.0);
            assert!(line.contains(r#""ok":true"#));
            assert!(line.contains(r#""systemColorMode""#));
        }

        stop.store(true, Ordering::Relaxed);
        for h in load_threads {
            let _ = h.join();
        }
        bridge.shutdown();

        samples_us.sort_by(|a, b| a.total_cmp(b));
        let p50 = samples_us[samples_us.len() / 2];
        let p99 = samples_us[(samples_us.len() * 99) / 100];
        println!("[bridge.ping under 8 heavy threads] P50={p50:.1} µs, P99={p99:.1} µs");
        assert!(
            p50 < 500.0,
            "bridge.ping P50 {p50:.1} µs exceeded budget under load"
        );
        let p99_budget = if cfg!(debug_assertions) {
            5_000.0
        } else {
            1_000.0
        };
        assert!(
            p99 < p99_budget,
            "bridge.ping P99 {p99:.1} µs exceeded {p99_budget:.0} µs budget under load"
        );
    }
}
