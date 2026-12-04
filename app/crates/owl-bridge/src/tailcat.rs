//! `tailcat` peer transfer (ADR 0054 → 0063).
//!
//! tailcat is driven as a hidden child process — never linked:
//! * **share**: `tailcat serve --files=<dir>:ro|:rw files` → `tc…` address;
//! * **connect**: `tailcat forward --bind=127.0.0.1 <tc…> 0:22` → a loopback
//!   port that the bridge exposes as `sftp://tailcat@127.0.0.1:PORT/`.
//!
//! Every child is owned by a [`TailcatProc`] that kills it on drop, so stopping
//! a session, dropping the manager, or `Bridge::shutdown()` tears it down.
//! `tc…` addresses are bearer credentials: [`redact`] scrubs them from every
//! diagnostic string.

use anyhow::{Context as _, Result, bail};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::io::{BufRead, BufReader, Read};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
pub const EXE_NAME: &str = "tailcat.exe";
pub const DEFAULT_STARTUP_TIMEOUT: Duration = Duration::from_secs(30);
const REDACTED: &str = "tc…[redacted]";
/// Minimum characters after `tc` for a token to count as an address.
const MIN_ADDRESS_TAIL: usize = 16;

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

/// Search order: `<exe dir>\tools\tailcat.exe`, `<exe dir>\Data\runtime\tailcat.exe`,
/// then each `PATH` entry.
pub fn candidate_paths(exe_dir: Option<&Path>, path_var: Option<&OsStr>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(dir) = exe_dir {
        out.push(dir.join("tools").join(EXE_NAME));
        out.push(dir.join("Data").join("runtime").join(EXE_NAME));
    }
    if let Some(var) = path_var {
        for entry in std::env::split_paths(var) {
            if !entry.as_os_str().is_empty() {
                out.push(entry.join(EXE_NAME));
            }
        }
    }
    out
}

pub fn discover_in(candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates.iter().find(|p| p.is_file()).cloned()
}

fn default_candidates() -> Vec<PathBuf> {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));
    let path_var = std::env::var_os("PATH");
    candidate_paths(exe_dir.as_deref(), path_var.as_deref())
}

// ---------------------------------------------------------------------------
// Output parsing & redaction
// ---------------------------------------------------------------------------

fn is_address_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '+' | '/' | '=')
}

/// A plausible `tc…` address: `tc` + ≥16 address characters, nothing else.
pub fn is_tailcat_address(s: &str) -> bool {
    let s = s.trim();
    s.starts_with("tc")
        && s.len() >= 2 + MIN_ADDRESS_TAIL
        && s.len() <= 4096
        && s.chars().all(is_address_char)
}

/// `# Server listening with new address: tc…` → `tc…`.
pub fn parse_share_address(line: &str) -> Option<String> {
    let (_, tail) = line.split_once("new address:")?;
    let addr = tail.split_whitespace().next()?;
    is_tailcat_address(addr).then(|| addr.to_string())
}

/// `# forwarding 127.0.0.1:PORT -> …` → `PORT`.
pub fn parse_forward_port(line: &str) -> Option<u16> {
    let idx = line.find("forwarding")?;
    let rest = line[idx + "forwarding".len()..].trim_start();
    let endpoint = rest.split_whitespace().next()?;
    let (_, port) = endpoint.rsplit_once(':')?;
    port.parse::<u16>().ok().filter(|p| *p != 0)
}

/// Replaces every `tc…` bearer address in `text` with `tc…[redacted]`.
pub fn redact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut i = 0;
    while i < chars.len() {
        let (pos, c) = chars[i];
        let boundary = i == 0 || !is_address_char(chars[i - 1].1);
        if boundary && c == 't' && text[pos..].starts_with("tc") {
            let mut j = i + 2;
            while j < chars.len() && is_address_char(chars[j].1) {
                j += 1;
            }
            if j - (i + 2) >= MIN_ADDRESS_TAIL {
                out.push_str(REDACTED);
                i = j;
                continue;
            }
        }
        out.push(c);
        i += 1;
    }
    out
}

// ---------------------------------------------------------------------------
// Child process ownership
// ---------------------------------------------------------------------------

/// A hidden tailcat child; killed (and reaped) on drop.
pub struct TailcatProc {
    child: Child,
}

impl TailcatProc {
    /// Spawns `exe args…` hidden, streaming stdout+stderr lines into the
    /// returned receiver (reader threads keep draining after it is dropped).
    pub fn spawn(exe: &Path, args: &[String]) -> Result<(Self, Receiver<String>)> {
        let mut child = Command::new(exe)
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .with_context(|| format!("Failed to start {}", exe.display()))?;
        let (tx, rx) = mpsc::channel();
        if let Some(out) = child.stdout.take() {
            pump_lines(out, tx.clone());
        }
        if let Some(err) = child.stderr.take() {
            pump_lines(err, tx);
        }
        Ok((Self { child }, rx))
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn is_running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    pub fn stop(&mut self) {
        if self.is_running() {
            let _ = self.child.kill();
        }
        let _ = self.child.wait();
    }
}

impl Drop for TailcatProc {
    fn drop(&mut self) {
        self.stop();
    }
}

fn pump_lines<R: Read + Send + 'static>(reader: R, tx: Sender<String>) {
    std::thread::Builder::new()
        .name("owl-tailcat-io".into())
        .spawn(move || {
            let mut r = BufReader::new(reader);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match r.read_until(b'\n', &mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let line = String::from_utf8_lossy(&buf).trim_end().to_string();
                        // Receiver may be gone; keep draining so the child never blocks.
                        let _ = tx.send(line);
                    }
                }
            }
        })
        .ok();
}

/// Waits for the first line `parse` accepts. On exit/timeout the error carries
/// the (redacted) tail of the output.
fn wait_for<T>(
    rx: &Receiver<String>,
    timeout: Duration,
    what: &str,
    parse: impl Fn(&str) -> Option<T>,
) -> Result<T> {
    let deadline = Instant::now() + timeout;
    let mut tail: Vec<String> = Vec::new();
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(left) {
            Ok(line) => {
                if let Some(v) = parse(&line) {
                    return Ok(v);
                }
                if !line.trim().is_empty() {
                    tail.push(redact(line.trim()));
                    if tail.len() > 4 {
                        tail.remove(0);
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {
                bail!("tailcat {what} timed out after {}s", timeout.as_secs());
            }
            Err(RecvTimeoutError::Disconnected) => {
                bail!(
                    "tailcat {what} exited early: {}",
                    if tail.is_empty() {
                        "no output".to_string()
                    } else {
                        tail.join(" | ")
                    }
                );
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

struct ShareSession {
    proc: TailcatProc,
    dir: String,
    read_write: bool,
    address: String,
}

struct PeerSession {
    proc: TailcatProc,
    port: u16,
    url: String,
}

#[derive(Default)]
struct Sessions {
    shares: BTreeMap<u64, ShareSession>,
    peers: BTreeMap<u64, PeerSession>,
}

pub struct TailcatManager {
    exe_override: Option<PathBuf>,
    sessions: Mutex<Sessions>,
    next_id: AtomicU64,
    timeout: Duration,
}

impl Default for TailcatManager {
    fn default() -> Self {
        Self::new()
    }
}

impl TailcatManager {
    pub fn new() -> Self {
        Self {
            exe_override: std::env::var_os("OWL_TAILCAT_EXE").map(PathBuf::from),
            sessions: Mutex::new(Sessions::default()),
            next_id: AtomicU64::new(1),
            timeout: DEFAULT_STARTUP_TIMEOUT,
        }
    }

    /// Uses an explicit executable (tests / stand-in scripts).
    pub fn with_exe(exe: PathBuf, timeout: Duration) -> Self {
        Self {
            exe_override: Some(exe),
            sessions: Mutex::new(Sessions::default()),
            next_id: AtomicU64::new(1),
            timeout,
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Sessions> {
        self.sessions.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn exe(&self) -> Option<PathBuf> {
        match &self.exe_override {
            Some(p) => p.is_file().then(|| p.clone()),
            None => discover_in(&default_candidates()),
        }
    }

    fn require_exe(&self) -> Result<PathBuf> {
        self.exe().context(
            "tailcat.exe not found (looked in tools\\, Data\\runtime\\ and PATH). \
             Place tailcat.exe in the tools folder next to OwlCommander.",
        )
    }

    pub fn status(&self) -> Value {
        let searched: Vec<String> = match &self.exe_override {
            Some(p) => vec![p.to_string_lossy().into_owned()],
            None => default_candidates()
                .iter()
                .take(3)
                .map(|p| p.to_string_lossy().into_owned())
                .collect(),
        };
        let exe = self.exe();
        json!({
            "available": exe.is_some(),
            "path": exe.map(|p| p.to_string_lossy().into_owned()),
            "searched": searched,
            "sessions": self.sessions(),
        })
    }

    pub fn sessions(&self) -> Value {
        let mut s = self.lock();
        let shares: Vec<Value> = s
            .shares
            .iter_mut()
            .map(|(id, sh)| {
                json!({
                    "id": id,
                    "dir": sh.dir,
                    "readWrite": sh.read_write,
                    "address": sh.address,
                    "running": sh.proc.is_running(),
                })
            })
            .collect();
        let peers: Vec<Value> = s
            .peers
            .iter_mut()
            .map(|(id, p)| {
                json!({
                    "id": id,
                    "port": p.port,
                    "url": p.url,
                    "running": p.proc.is_running(),
                })
            })
            .collect();
        json!({ "shares": shares, "peers": peers })
    }

    /// Starts `tailcat serve --files=<dir>:ro|:rw files` and returns the address.
    pub fn share_start(&self, dir: &str, read_write: bool) -> Result<Value> {
        let exe = self.require_exe()?;
        let dir_path = Path::new(dir.trim());
        if !dir_path.is_dir() {
            bail!("Share folder does not exist: {}", dir_path.display());
        }
        let dir_str = dir_path.to_string_lossy().into_owned();
        let mode = if read_write { "rw" } else { "ro" };
        let args = vec![
            "serve".to_string(),
            format!("--files={dir_str}:{mode}"),
            "files".to_string(),
        ];
        let (proc, rx) = TailcatProc::spawn(&exe, &args)?;
        // On failure `proc` drops here and the child is killed.
        let address = wait_for(&rx, self.timeout, "share", parse_share_address)?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.lock().shares.insert(
            id,
            ShareSession {
                proc,
                dir: dir_str.clone(),
                read_write,
                address: address.clone(),
            },
        );
        log::info!("tailcat share {id} started ({mode}) address={REDACTED}");
        Ok(json!({ "id": id, "address": address, "dir": dir_str, "readWrite": read_write }))
    }

    pub fn share_stop(&self, id: u64) -> bool {
        let removed = self.lock().shares.remove(&id);
        match removed {
            Some(mut s) => {
                s.proc.stop();
                true
            }
            None => false,
        }
    }

    /// Starts `tailcat forward --bind=127.0.0.1 <addr> 0:22`; returns the
    /// loopback SFTP URL for the peer.
    pub fn connect(&self, address: &str) -> Result<Value> {
        let address = address.trim();
        if !is_tailcat_address(address) {
            bail!("Not a tailcat address (expected tc… from the sharing peer)");
        }
        let exe = self.require_exe()?;
        let args = vec![
            "forward".to_string(),
            "--bind=127.0.0.1".to_string(),
            address.to_string(),
            "0:22".to_string(),
        ];
        let (proc, rx) = TailcatProc::spawn(&exe, &args)?;
        let port = wait_for(&rx, self.timeout, "connect", parse_forward_port)?;
        let url = format!("sftp://tailcat@127.0.0.1:{port}/");
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.lock().peers.insert(
            id,
            PeerSession {
                proc,
                port,
                url: url.clone(),
            },
        );
        log::info!("tailcat peer {id} forwarding 127.0.0.1:{port} -> {REDACTED}");
        Ok(json!({ "id": id, "port": port, "url": url }))
    }

    pub fn disconnect(&self, id: u64) -> bool {
        let removed = self.lock().peers.remove(&id);
        match removed {
            Some(mut p) => {
                p.proc.stop();
                true
            }
            None => false,
        }
    }

    /// Kills every child. Called from `Bridge::shutdown()` and on drop.
    pub fn shutdown(&self) {
        let taken = std::mem::take(&mut *self.lock());
        drop(taken);
    }
}

impl Drop for TailcatManager {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Shared handle used by the bridge.
pub type SharedTailcat = Arc<TailcatManager>;

#[cfg(test)]
mod tests {
    use super::*;

    const FAKE_ADDR: &str = "tcAbCdEf0123456789_secret-bearer-token";

    fn scratch(name: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("owl-tailcat-{name}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Stand-in tailcat: prints the real line shapes, then stays alive.
    fn fake_tailcat(dir: &Path) -> PathBuf {
        let script = dir.join("tailcat.cmd");
        std::fs::write(
            &script,
            format!(
                "@echo off\r\n\
                 if \"%1\"==\"serve\" echo # Server listening with new address: {FAKE_ADDR}\r\n\
                 if \"%1\"==\"forward\" echo # forwarding 127.0.0.1:50123 -^> {FAKE_ADDR}:22\r\n\
                 ping -n 20 127.0.0.1 >nul\r\n"
            ),
        )
        .unwrap();
        script
    }

    fn failing_tailcat(dir: &Path) -> PathBuf {
        let script = dir.join("broken.cmd");
        std::fs::write(
            &script,
            format!("@echo off\r\necho error: cannot reach {FAKE_ADDR} 1>&2\r\nexit /b 3\r\n"),
        )
        .unwrap();
        script
    }

    fn pid_alive(pid: u32) -> bool {
        let out = Command::new("tasklist")
            .args(["/NH", "/FI", &format!("PID eq {pid}")])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .expect("tasklist");
        String::from_utf8_lossy(&out.stdout).contains(&pid.to_string())
    }

    #[test]
    fn discovery_order_is_tools_then_data_runtime_then_path() {
        let root = scratch("disc");
        let app = root.join("app");
        let path_dir = root.join("bin");
        std::fs::create_dir_all(app.join("tools")).unwrap();
        std::fs::create_dir_all(app.join("Data").join("runtime")).unwrap();
        std::fs::create_dir_all(&path_dir).unwrap();
        let path_var = std::env::join_paths([path_dir.clone()]).unwrap();
        let cands = candidate_paths(Some(&app), Some(&path_var));
        assert_eq!(cands[0], app.join("tools").join(EXE_NAME));
        assert_eq!(cands[1], app.join("Data").join("runtime").join(EXE_NAME));
        assert_eq!(cands[2], path_dir.join(EXE_NAME));
        assert_eq!(discover_in(&cands), None);

        std::fs::write(path_dir.join(EXE_NAME), b"x").unwrap();
        assert_eq!(discover_in(&cands), Some(path_dir.join(EXE_NAME)));
        std::fs::write(app.join("Data").join("runtime").join(EXE_NAME), b"x").unwrap();
        assert_eq!(discover_in(&cands), Some(cands[1].clone()));
        std::fs::write(app.join("tools").join(EXE_NAME), b"x").unwrap();
        assert_eq!(discover_in(&cands), Some(cands[0].clone()));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn parses_share_address_and_forward_port() {
        assert_eq!(
            parse_share_address(&format!("# Server listening with new address: {FAKE_ADDR}"))
                .as_deref(),
            Some(FAKE_ADDR)
        );
        assert_eq!(
            parse_share_address("# Server listening with new address: tcp"),
            None
        );
        assert_eq!(parse_share_address("# starting"), None);
        assert_eq!(
            parse_forward_port("# forwarding 127.0.0.1:50123 -> tcXYZ:22"),
            Some(50123)
        );
        assert_eq!(parse_forward_port("# forwarding 127.0.0.1:0 -> x"), None);
        assert_eq!(parse_forward_port("listening"), None);
    }

    #[test]
    fn redacts_bearer_addresses_but_not_ordinary_words() {
        let s = format!("dial {FAKE_ADDR}: timeout; tcp reset; ({FAKE_ADDR})");
        let r = redact(&s);
        assert!(!r.contains("secret-bearer-token"));
        assert_eq!(r.matches(REDACTED).count(), 2);
        assert!(r.contains("tcp reset"));
        assert_eq!(redact("attach tcshort"), "attach tcshort");
        assert_eq!(redact("matcher tc"), "matcher tc");
        assert!(!is_tailcat_address("tc short"));
        assert!(!is_tailcat_address("--bind=1.2.3.4xxxxxxxxxxxxxxxxx"));
    }

    #[test]
    fn share_and_connect_lifecycle_with_stand_in_process() {
        let root = scratch("life");
        let exe = fake_tailcat(&root);
        let shared = root.join("shared");
        std::fs::create_dir_all(&shared).unwrap();
        let mgr = TailcatManager::with_exe(exe, Duration::from_secs(15));

        let share = mgr
            .share_start(&shared.to_string_lossy(), false)
            .expect("share");
        assert_eq!(share["address"], FAKE_ADDR);
        assert_eq!(share["readWrite"], false);
        let share_id = share["id"].as_u64().unwrap();
        let share_pid = mgr.lock().shares[&share_id].proc.pid();
        assert!(pid_alive(share_pid));

        let peer = mgr.connect(FAKE_ADDR).expect("connect");
        assert_eq!(peer["port"], 50123);
        assert_eq!(peer["url"], "sftp://tailcat@127.0.0.1:50123/");
        let peer_id = peer["id"].as_u64().unwrap();
        let peer_pid = mgr.lock().peers[&peer_id].proc.pid();

        let sessions = mgr.sessions();
        assert_eq!(sessions["shares"].as_array().unwrap().len(), 1);
        assert_eq!(sessions["peers"].as_array().unwrap().len(), 1);

        assert!(mgr.share_stop(share_id));
        assert!(!mgr.share_stop(share_id));
        assert!(!pid_alive(share_pid), "share child killed on stop");

        // Remaining peer is killed when the manager shuts down / drops.
        drop(mgr);
        assert!(!pid_alive(peer_pid), "peer child killed on drop");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn startup_failures_are_reported_redacted_and_invalid_input_rejected() {
        let root = scratch("fail");
        let mgr = TailcatManager::with_exe(failing_tailcat(&root), Duration::from_secs(15));
        let err = mgr
            .share_start(&root.to_string_lossy(), true)
            .unwrap_err()
            .to_string();
        assert!(err.contains("exited early"), "{err}");
        assert!(!err.contains("secret-bearer-token"), "{err}");
        assert!(err.contains(REDACTED), "{err}");
        assert!(mgr.connect("not-an-address").is_err());
        assert!(
            mgr.share_start(r"C:\definitely\missing\dir", false)
                .is_err()
        );

        let missing = TailcatManager::with_exe(root.join("nope.exe"), Duration::from_secs(1));
        assert_eq!(missing.status()["available"], false);
        assert!(
            missing
                .connect(FAKE_ADDR)
                .unwrap_err()
                .to_string()
                .contains("not found")
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
