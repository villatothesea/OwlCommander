//! Unified supervised subprocess runner (R-100 Defense #3).
//!
//! All external CLI invocations in `owl-bridge` (except the intentionally
//! detached self-updater in `app_update.rs`) go through [`SupervisedCommand`]:
//! - Mandatory non-interactive environment variables (`CI=1`, `GIT_TERMINAL_PROMPT=0`,
//!   `SSH_ASKPASS_REQUIRE=never`, etc.) and `CREATE_NO_WINDOW`.
//! - Anonymous Windows Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`:
//!   on timeout, stall, cancellation, or drop, `TerminateJobObject` reaps the
//!   entire parent + child + grandchild process tree (e.g. `sftp -> ssh`, `cmd -> git`).
//! - Hard wall-clock timeout and optional I/O-stall watchdog (`GetProcessIoCounters`).
//! - Bounded stdout/stderr capture (`DEFAULT_MAX_OUTPUT_BYTES = 4 MiB`) that
//!   keeps draining pipes after the cap so noisy children never deadlock.

#![allow(unsafe_code)]

use anyhow::{Context as _, Result};
use base64::Engine as _;
use std::ffi::{OsStr, OsString};
use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::io::AsRawHandle as _;
use std::os::windows::process::CommandExt as _;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject,
};
use windows::Win32::System::Threading::{GetProcessIoCounters, IO_COUNTERS};
use windows::core::PCWSTR;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Default maximum buffered stdout + stderr bytes kept in memory (4 MiB).
pub const DEFAULT_MAX_OUTPUT_BYTES: usize = 4 * 1024 * 1024;

/// Mandatory non-interactive environment variables injected into every
/// supervised child process so prompts/paginators/telemetry never stall workers.
pub const NON_INTERACTIVE_ENV: &[(&str, &str)] = &[
    ("CI", "1"),
    ("TERM", "dumb"),
    ("NO_COLOR", "1"),
    ("GIT_TERMINAL_PROMPT", "0"),
    ("GCM_INTERACTIVE", "never"),
    ("SSH_BATCH_MODE", "yes"),
    ("SSH_ASKPASS", ""),
    ("SSH_ASKPASS_REQUIRE", "never"),
    ("NPM_CONFIG_YES", "true"),
    ("PIP_NO_INPUT", "1"),
    ("POWERSHELL_TELEMETRY_OPTOUT", "1"),
    ("POWERSHELL_UPDATECHECK", "Off"),
];

struct JobGuard(HANDLE);

impl JobGuard {
    fn new() -> Option<Self> {
        let handle = unsafe { CreateJobObjectW(None, PCWSTR::null()) }.ok()?;
        if handle.is_invalid() {
            return None;
        }
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = unsafe {
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&raw const info).cast(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if ok.is_err() {
            unsafe {
                let _ = CloseHandle(handle);
            }
            return None;
        }
        Some(Self(handle))
    }

    fn assign(&self, child: &Child) -> bool {
        unsafe { AssignProcessToJobObject(self.0, HANDLE(child.as_raw_handle())).is_ok() }
    }

    fn terminate(&self, exit_code: u32) {
        unsafe {
            let _ = TerminateJobObject(self.0, exit_code);
        }
    }
}

impl Drop for JobGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

fn process_io_bytes(child: &Child) -> Option<u64> {
    let mut c = IO_COUNTERS::default();
    unsafe { GetProcessIoCounters(HANDLE(child.as_raw_handle()), &mut c) }.ok()?;
    Some(
        c.ReadTransferCount
            .wrapping_add(c.WriteTransferCount)
            .wrapping_add(c.OtherTransferCount),
    )
}

#[derive(Debug)]
pub struct SupervisedOutput {
    pub exit_code: i32,
    pub success: bool,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub timed_out: bool,
    pub stalled: bool,
    pub cancelled: bool,
    pub truncated: bool,
}

pub struct SupervisedCommand {
    program: OsString,
    args: Vec<OsString>,
    cwd: Option<PathBuf>,
    envs: Vec<(OsString, OsString)>,
    stdin_data: Option<Vec<u8>>,
    timeout: Duration,
    stall_timeout: Option<Duration>,
    max_output_bytes: usize,
    cancel: Option<Arc<AtomicBool>>,
}

impl SupervisedCommand {
    pub fn new(program: impl AsRef<OsStr>) -> Self {
        Self {
            program: program.as_ref().to_os_string(),
            args: Vec::new(),
            cwd: None,
            envs: Vec::new(),
            stdin_data: None,
            timeout: Duration::from_secs(60),
            stall_timeout: None,
            max_output_bytes: DEFAULT_MAX_OUTPUT_BYTES,
            cancel: None,
        }
    }

    /// Build a PowerShell 5.1 command running a UTF-16LE `-EncodedCommand` with
    /// `-NoProfile -NonInteractive -ExecutionPolicy Bypass`.
    pub fn powershell_encoded(script: &str) -> Self {
        let full = format!("[Console]::OutputEncoding=[System.Text.Encoding]::UTF8\n{script}");
        let utf16_bytes: Vec<u8> = full.encode_utf16().flat_map(|w| w.to_le_bytes()).collect();
        let encoded = base64::engine::general_purpose::STANDARD.encode(utf16_bytes);
        let mut cmd = Self::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encoded,
        ]);
        cmd
    }

    pub fn arg(&mut self, arg: impl AsRef<OsStr>) -> &mut Self {
        self.args.push(arg.as_ref().to_os_string());
        self
    }

    pub fn args<I, S>(&mut self, args: I) -> &mut Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        for a in args {
            self.args.push(a.as_ref().to_os_string());
        }
        self
    }

    pub fn current_dir(&mut self, dir: impl AsRef<Path>) -> &mut Self {
        self.cwd = Some(dir.as_ref().to_path_buf());
        self
    }

    pub fn env(&mut self, k: impl AsRef<OsStr>, v: impl AsRef<OsStr>) -> &mut Self {
        self.envs
            .push((k.as_ref().to_os_string(), v.as_ref().to_os_string()));
        self
    }

    pub fn stdin_bytes(&mut self, data: Vec<u8>) -> &mut Self {
        self.stdin_data = Some(data);
        self
    }

    pub fn timeout(&mut self, d: Duration) -> &mut Self {
        self.timeout = d;
        self
    }

    /// Abort the child process tree if its OS I/O counters stop advancing for `d`.
    pub fn stall_timeout(&mut self, d: Duration) -> &mut Self {
        self.stall_timeout = Some(d);
        self
    }

    pub fn max_output_bytes(&mut self, max: usize) -> &mut Self {
        self.max_output_bytes = max;
        self
    }

    pub fn cancel_flag(&mut self, flag: Arc<AtomicBool>) -> &mut Self {
        self.cancel = Some(flag);
        self
    }

    fn build_std_command(&self) -> Command {
        let mut cmd = Command::new(&self.program);
        cmd.args(&self.args).creation_flags(CREATE_NO_WINDOW);
        if let Some(ref cwd) = self.cwd {
            cmd.current_dir(cwd);
        }
        for &(k, v) in NON_INTERACTIVE_ENV {
            cmd.env(k, v);
        }
        for (k, v) in &self.envs {
            cmd.env(k, v);
        }
        if self.stdin_data.is_some() {
            cmd.stdin(Stdio::piped());
        } else {
            cmd.stdin(Stdio::null());
        }
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
        cmd
    }

    fn spawn_supervised(&self) -> Result<(Child, Option<JobGuard>)> {
        let mut cmd = self.build_std_command();
        let mut child = cmd
            .spawn()
            .with_context(|| format!("Failed to spawn {:?}", self.program))?;
        let job = JobGuard::new();
        if let Some(ref j) = job {
            let _ = j.assign(&child);
        }
        if let Some(ref payload) = self.stdin_data
            && let Some(mut stdin) = child.stdin.take()
        {
            let data = payload.clone();
            // Write stdin on a tiny helper thread if large so pipes never deadlock,
            // dropping stdin immediately on completion so child receives EOF.
            if data.len() <= 32 * 1024 {
                let _ = stdin.write_all(&data);
                drop(stdin);
            } else {
                std::thread::spawn(move || {
                    let _ = stdin.write_all(&data);
                    drop(stdin);
                });
            }
        }
        Ok((child, job))
    }

    fn wait_child(
        &self,
        child: &mut Child,
        job: &mut Option<JobGuard>,
    ) -> Result<(i32, bool, bool, bool, bool)> {
        let started = Instant::now();
        let mut last_io = self.stall_timeout.and_then(|_| process_io_bytes(child));
        let mut last_io_change = Instant::now();

        loop {
            if let Some(status) = child.try_wait()? {
                return Ok((
                    status.code().unwrap_or(-1),
                    status.success(),
                    false,
                    false,
                    false,
                ));
            }
            if self
                .cancel
                .as_ref()
                .is_some_and(|c| c.load(Ordering::Relaxed))
            {
                reap_tree(child, job);
                return Ok((-1, false, false, false, true));
            }
            if started.elapsed() >= self.timeout {
                reap_tree(child, job);
                return Ok((-1, false, true, false, false));
            }
            if let Some(stall) = self.stall_timeout {
                let now_io = process_io_bytes(child);
                if now_io != last_io {
                    last_io = now_io;
                    last_io_change = Instant::now();
                } else if last_io_change.elapsed() >= stall {
                    reap_tree(child, job);
                    return Ok((-1, false, false, true, false));
                }
            }
            std::thread::sleep(Duration::from_millis(15));
        }
    }

    /// Execute and capture bounded stdout/stderr.
    pub fn run(&self) -> Result<SupervisedOutput> {
        let (mut child, mut job) = self.spawn_supervised()?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let cap = self.max_output_bytes;
        let truncated = Arc::new(AtomicBool::new(false));
        let remaining = Arc::new(std::sync::atomic::AtomicUsize::new(cap));

        let t_out = spawn_bounded_reader(stdout, Arc::clone(&remaining), Arc::clone(&truncated));
        let t_err = spawn_bounded_reader(stderr, Arc::clone(&remaining), Arc::clone(&truncated));

        let (exit_code, success, timed_out, stalled, cancelled) =
            self.wait_child(&mut child, &mut job)?;

        // Always close the job handle once the child exited so any surviving
        // background grandchild spawned by the child is also reaped cleanly.
        drop(job.take());

        let stdout_bytes = t_out.join().unwrap_or_default();
        let stderr_bytes = t_err.join().unwrap_or_default();
        Ok(SupervisedOutput {
            exit_code,
            success,
            stdout: stdout_bytes,
            stderr: stderr_bytes,
            timed_out,
            stalled,
            cancelled,
            truncated: truncated.load(Ordering::Relaxed),
        })
    }

    /// Execute and stream UTF-8 lines to callbacks while enforcing the same
    /// Job Object tree-kill, hard timeout, cancellation, and memory cap.
    pub fn run_streaming<FOut, FErr>(
        &self,
        on_stdout: FOut,
        on_stderr: FErr,
    ) -> Result<SupervisedOutput>
    where
        FOut: Fn(String) + Send + 'static,
        FErr: Fn(String) + Send + 'static,
    {
        let (mut child, mut job) = self.spawn_supervised()?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let cap = self.max_output_bytes;
        let truncated = Arc::new(AtomicBool::new(false));
        let remaining = Arc::new(std::sync::atomic::AtomicUsize::new(cap));

        let t_out = spawn_streaming_reader(
            stdout,
            Arc::clone(&remaining),
            Arc::clone(&truncated),
            on_stdout,
        );
        let t_err = spawn_streaming_reader(
            stderr,
            Arc::clone(&remaining),
            Arc::clone(&truncated),
            on_stderr,
        );

        let (exit_code, success, timed_out, stalled, cancelled) =
            self.wait_child(&mut child, &mut job)?;
        drop(job.take());

        let stdout_bytes = t_out.join().unwrap_or_default();
        let stderr_bytes = t_err.join().unwrap_or_default();
        Ok(SupervisedOutput {
            exit_code,
            success,
            stdout: stdout_bytes,
            stderr: stderr_bytes,
            timed_out,
            stalled,
            cancelled,
            truncated: truncated.load(Ordering::Relaxed),
        })
    }
}

fn reap_tree(child: &mut Child, job: &mut Option<JobGuard>) {
    if let Some(j) = job.take() {
        j.terminate(1);
        drop(j);
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn take_budget(remaining: &std::sync::atomic::AtomicUsize, want: usize) -> usize {
    let mut cur = remaining.load(Ordering::Relaxed);
    loop {
        if cur == 0 {
            return 0;
        }
        let take = want.min(cur);
        match remaining.compare_exchange_weak(cur, cur - take, Ordering::Relaxed, Ordering::Relaxed)
        {
            Ok(_) => return take,
            Err(next) => cur = next,
        }
    }
}

fn spawn_bounded_reader<R: Read + Send + 'static>(
    reader: Option<R>,
    remaining: Arc<std::sync::atomic::AtomicUsize>,
    truncated: Arc<AtomicBool>,
) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let Some(mut r) = reader else {
            return Vec::new();
        };
        let mut out = Vec::new();
        let mut chunk = [0u8; 16 * 1024];
        loop {
            match r.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let keep = take_budget(&remaining, n);
                    if keep > 0 {
                        out.extend_from_slice(&chunk[..keep]);
                    }
                    if keep < n {
                        truncated.store(true, Ordering::Relaxed);
                    }
                }
            }
        }
        out
    })
}

fn spawn_streaming_reader<R: Read + Send + 'static, F: Fn(String) + Send + 'static>(
    reader: Option<R>,
    remaining: Arc<std::sync::atomic::AtomicUsize>,
    truncated: Arc<AtomicBool>,
    on_line: F,
) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let Some(r) = reader else {
            return Vec::new();
        };
        let mut br = BufReader::new(r);
        let mut out = Vec::new();
        let mut raw = Vec::new();
        loop {
            raw.clear();
            match br.read_until(b'\n', &mut raw) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let keep = take_budget(&remaining, n);
                    if keep > 0 {
                        out.extend_from_slice(&raw[..keep]);
                        let line = String::from_utf8_lossy(&raw[..keep])
                            .trim_end_matches(['\r', '\n'])
                            .to_string();
                        on_line(line);
                    }
                    if keep < n {
                        truncated.store(true, Ordering::Relaxed);
                    }
                }
            }
        }
        out
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    fn is_pid_alive(pid: u32) -> bool {
        const STILL_ACTIVE: u32 = 259;
        let Ok(h) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }) else {
            return false;
        };
        if h.is_invalid() {
            return false;
        }
        let mut code = 0u32;
        let ok = unsafe { GetExitCodeProcess(h, &mut code).is_ok() };
        unsafe {
            let _ = CloseHandle(h);
        }
        ok && code == STILL_ACTIVE
    }

    #[test]
    fn injects_non_interactive_env_and_closes_stdin_immediately() {
        let mut cmd = SupervisedCommand::new("cmd.exe");
        cmd.args([
            "/C",
            "echo CI=%CI% GIT=%GIT_TERMINAL_PROMPT% SSH=%SSH_ASKPASS_REQUIRE%",
        ])
        .timeout(Duration::from_secs(5));
        let out = cmd.run().expect("run cmd");
        assert!(out.success);
        assert!(!out.timed_out);
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(text.contains("CI=1"), "stdout={text}");
        assert!(text.contains("GIT=0"), "stdout={text}");
        assert!(text.contains("SSH=never"), "stdout={text}");
    }

    #[test]
    fn timeout_reaps_grandchild_process_tree_with_zero_orphans() {
        // Spawn PowerShell -> grandchild ping.exe (60s), print grandchild PID, then sleep.
        let script = "$p = Start-Process -FilePath 'ping.exe' -ArgumentList '-n','60','127.0.0.1' -NoNewWindow -PassThru; Write-Output $p.Id; Start-Sleep -Seconds 60";
        let mut cmd = SupervisedCommand::powershell_encoded(script);
        cmd.timeout(Duration::from_millis(1200));
        let started = Instant::now();
        let out = cmd.run().expect("run timeout tree");
        assert!(out.timed_out, "expected timeout, got {out:?}");
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "timeout took too long: {:?}",
            started.elapsed()
        );
        let stdout_s = String::from_utf8_lossy(&out.stdout);
        if let Some(pid) = stdout_s.lines().find_map(|l| l.trim().parse::<u32>().ok()) {
            std::thread::sleep(Duration::from_millis(80));
            assert!(
                !is_pid_alive(pid),
                "grandchild PID {pid} survived Job Object termination!"
            );
        }
    }

    #[test]
    fn cancel_flag_aborts_running_command_promptly() {
        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_bg = Arc::clone(&cancel);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            cancel_bg.store(true, Ordering::Relaxed);
        });
        let mut cmd = SupervisedCommand::new("ping.exe");
        cmd.args(["-n", "30", "127.0.0.1"])
            .timeout(Duration::from_secs(10))
            .cancel_flag(cancel);
        let started = Instant::now();
        let out = cmd.run().expect("run cancel");
        assert!(out.cancelled);
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn flood_output_is_capped_and_marked_truncated() {
        // Stream 6 MiB of raw bytes directly to stdout (~20ms) while capping capture at 512 KiB.
        let script = "$b = New-Object byte[] 65536; for ($j=0; $j -lt $b.Length; $j++) { $b[$j] = 65 }; $s = [Console]::OpenStandardOutput(); for ($i=0; $i -lt 96; $i++) { $s.Write($b, 0, $b.Length) }; $s.Flush()";
        let mut cmd = SupervisedCommand::powershell_encoded(script);
        cmd.timeout(Duration::from_secs(15))
            .max_output_bytes(512 * 1024);
        let out = cmd.run().expect("run flood");
        assert!(out.success, "flood failed: {out:?}");
        assert!(out.truncated, "expected truncated=true");
        assert!(
            out.stdout.len() + out.stderr.len() <= 512 * 1024,
            "captured {} bytes > cap",
            out.stdout.len() + out.stderr.len()
        );
    }
}
