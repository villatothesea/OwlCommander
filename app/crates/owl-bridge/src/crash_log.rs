//! Persistent crash diagnostics (`crash.log`) for OwlCommander.
//!
//! Captures:
//! 1. Uncaught Rust panics via `std::panic::set_hook` (chaining the previous hook),
//!    including UTC timestamp, version, PID, thread name, location, redacted
//!    payload, and backtrace.
//! 2. Caught-but-recovered panics (`record_caught_panic`) from RPC handlers,
//!    the OLE STA broker, and directory watchers.
//! 3. Native Windows SEH unhandled exceptions (e.g. `0xC0000005` access violation,
//!    `0xC0000374` heap corruption) via `SetUnhandledExceptionFilter`, written
//!    directly with Win32 `CreateFileW`/`WriteFile` using a pre-resolved path and
//!    stack buffer so logging succeeds even if the Rust heap is corrupted.
#![allow(unsafe_code)]

use std::backtrace::Backtrace;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, Once, OnceLock};

use chrono::Utc;

const MAX_CRASH_LOG_BYTES: u64 = 2 * 1024 * 1024;
static INSTALL_ONCE: Once = Once::new();
static LOG_WRITE_LOCK: Mutex<()> = Mutex::new(());
static SEH_LOG_PATH_WIDE: OnceLock<Vec<u16>> = OnceLock::new();

#[cfg(windows)]
mod win_seh {
    use std::ffi::c_void;

    #[repr(C)]
    pub struct ExceptionRecord {
        pub exception_code: u32,
        pub exception_flags: u32,
        pub exception_record: *const ExceptionRecord,
        pub exception_address: *const c_void,
        pub number_parameters: u32,
        pub exception_information: [usize; 15],
    }

    #[repr(C)]
    pub struct ExceptionPointers {
        pub exception_record: *const ExceptionRecord,
        pub context_record: *const c_void,
    }

    pub const EXCEPTION_CONTINUE_SEARCH: i32 = 0;

    pub type UnhandledExceptionFilter =
        unsafe extern "system" fn(exception_info: *const ExceptionPointers) -> i32;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        pub fn SetUnhandledExceptionFilter(
            lp_top_level_exception_filter: Option<UnhandledExceptionFilter>,
        ) -> Option<UnhandledExceptionFilter>;
    }
}

/// Resolved path to `crash.log`: `<config_dir>/logs/crash.log`
/// (`<exe_dir>\Data\logs\crash.log` in portable mode, `%APPDATA%\OwlCommander\logs\crash.log`
/// in per-user mode).
pub fn crash_log_path() -> PathBuf {
    if cfg!(test) {
        std::env::temp_dir()
            .join(format!("owl-crash-log-test-{}", std::process::id()))
            .join("crash.log")
    } else {
        crate::data_paths::config_dir()
            .join("logs")
            .join("crash.log")
    }
}

/// Install the process-wide panic hook and Windows unhandled exception filter.
/// Safe to call multiple times; executes once per process.
pub fn install() {
    INSTALL_ONCE.call_once(|| {
        let log_path = crash_log_path();
        if let Some(parent) = log_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let wide: Vec<u16> = log_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let _ = SEH_LOG_PATH_WIDE.set(wide);

        // Chain Rust panic hook.
        let prev = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
                (*s).to_string()
            } else if let Some(s) = info.payload().downcast_ref::<String>() {
                s.clone()
            } else {
                "non-string panic payload".to_string()
            };
            let loc = info
                .location()
                .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
                .unwrap_or_else(|| "unknown".to_string());
            let thread_name = std::thread::current()
                .name()
                .unwrap_or("unnamed")
                .to_string();
            let bt = Backtrace::force_capture();
            let entry = format_crash_entry(
                "PANIC",
                &thread_name,
                &loc,
                &redact(&payload),
                Some(&bt.to_string()),
            );
            let _ = append_entry_to(&crash_log_path(), &entry);
            prev(info);
        }));

        #[cfg(windows)]
        if !cfg!(test) {
            unsafe {
                win_seh::SetUnhandledExceptionFilter(Some(seh_exception_filter));
            }
        }
    });
}

/// Redacts bearer tokens and auth credentials before logging or returning errors.
pub fn redact(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i..].starts_with(b"Bearer ") {
            out.push_str("Bearer [redacted]");
            i += 7;
            while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            continue;
        }
        if bytes[i..].starts_with(b"tc") && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric()) {
            let mut j = i + 2;
            while j < bytes.len()
                && (bytes[j].is_ascii_alphanumeric() || matches!(bytes[j], b'-' | b'_'))
            {
                j += 1;
            }
            if j - i >= 16 {
                out.push_str("[redacted]");
                i = j;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Record a panic caught by `catch_unwind` (e.g. RPC handler, STA broker,
/// watcher thread) so recovered faults still leave a forensic trace on disk.
pub fn record_caught_panic(context: &str, message: &str) {
    let thread_name = std::thread::current()
        .name()
        .unwrap_or("unnamed")
        .to_string();
    let bt = Backtrace::force_capture();
    let entry = format_crash_entry(
        "CAUGHT_PANIC",
        &thread_name,
        context,
        &redact(message),
        Some(&bt.to_string()),
    );
    let _ = append_entry_to(&crash_log_path(), &entry);
}

pub fn format_crash_entry(
    kind: &str,
    thread: &str,
    location: &str,
    message: &str,
    backtrace: Option<&str>,
) -> String {
    let ts = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let pid = std::process::id();
    let ver = crate::app_update::APP_DISPLAY_VERSION;
    let mut out = format!(
        "=== [{ts}] {kind} v{ver} pid={pid} thread={thread} at={location} ===\n{message}\n"
    );
    if let Some(bt) = backtrace {
        let trimmed = bt.trim();
        if !trimmed.is_empty() {
            out.push_str(trimmed);
            out.push('\n');
        }
    }
    out.push('\n');
    out
}

pub fn append_entry_to(path: &Path, entry: &str) -> std::io::Result<()> {
    let _guard = LOG_WRITE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    rotate_if_needed(path, MAX_CRASH_LOG_BYTES);
    let mut f = OpenOptions::new().create(true).append(true).open(path)?;
    f.write_all(entry.as_bytes())?;
    f.flush()
}

fn rotate_if_needed(path: &Path, max_bytes: u64) {
    let Ok(meta) = fs::metadata(path) else {
        return;
    };
    if meta.len() < max_bytes {
        return;
    }
    let backup = path.with_extension("log.1");
    let _ = fs::remove_file(&backup);
    let _ = fs::rename(path, &backup);
}

#[cfg(windows)]
unsafe extern "system" fn seh_exception_filter(info: *const win_seh::ExceptionPointers) -> i32 {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_APPEND_DATA, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE,
        OPEN_ALWAYS, WriteFile,
    };
    use windows::Win32::System::Threading::{GetCurrentProcessId, GetCurrentThreadId};
    use windows::core::PCWSTR;

    if let Some(wide_path) = SEH_LOG_PATH_WIDE.get() {
        let (code, addr) = if !info.is_null() {
            let rec = unsafe { (*info).exception_record };
            if !rec.is_null() {
                unsafe { ((*rec).exception_code, (*rec).exception_address as usize) }
            } else {
                (0, 0)
            }
        } else {
            (0, 0)
        };
        let pid = unsafe { GetCurrentProcessId() };
        let tid = unsafe { GetCurrentThreadId() };
        let mut buf = [0u8; 256];
        let len = format_seh_line(&mut buf, code, addr, pid, tid);
        if let Ok(handle) = unsafe {
            CreateFileW(
                PCWSTR(wide_path.as_ptr()),
                FILE_APPEND_DATA.0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_ALWAYS,
                FILE_ATTRIBUTE_NORMAL,
                None,
            )
        } {
            let mut written = 0u32;
            unsafe {
                let _ = WriteFile(handle, Some(&buf[..len]), Some(&mut written), None);
                let _ = CloseHandle(handle);
            }
        }
    }
    win_seh::EXCEPTION_CONTINUE_SEARCH
}

/// Heap-free ASCII formatter for SEH crash records.
fn format_seh_line(buf: &mut [u8], code: u32, addr: usize, pid: u32, tid: u32) -> usize {
    struct SliceWriter<'a> {
        buf: &'a mut [u8],
        pos: usize,
    }
    impl std::fmt::Write for SliceWriter<'_> {
        fn write_str(&mut self, s: &str) -> std::fmt::Result {
            let bytes = s.as_bytes();
            let avail = self.buf.len().saturating_sub(self.pos);
            let n = bytes.len().min(avail);
            self.buf[self.pos..self.pos + n].copy_from_slice(&bytes[..n]);
            self.pos += n;
            Ok(())
        }
    }
    let mut w = SliceWriter { buf, pos: 0 };
    let _ = std::fmt::Write::write_fmt(
        &mut w,
        format_args!(
            "=== [SEH_CRASH] v{} pid={} tid={} code=0x{:08X} addr=0x{:016X} ===\n\n",
            crate::app_update::APP_DISPLAY_VERSION,
            pid,
            tid,
            code,
            addr
        ),
    );
    w.pos
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_formatted_crash_entry_and_rotates_oversized_log() {
        let dir = std::env::temp_dir().join(format!("owl-crash-log-unit-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let log = dir.join("crash.log");

        let entry = format_crash_entry("PANIC", "worker-1", "test.rs:10:1", "boom", Some("bt"));
        assert!(entry.contains("PANIC"));
        assert!(entry.contains("worker-1"));
        assert!(entry.contains("boom"));
        append_entry_to(&log, &entry).expect("write crash entry");
        let content = fs::read_to_string(&log).expect("read crash log");
        assert!(content.contains("boom"));

        // Exercise rotation helper with a tiny threshold.
        rotate_if_needed(&log, 10);
        assert!(dir.join("crash.log.1").is_file());
        assert!(!log.exists());

        // Exercise heap-free SEH formatter.
        let mut buf = [0u8; 256];
        let n = format_seh_line(&mut buf, 0xC000_0005, 0x1234, 42, 99);
        let text = std::str::from_utf8(&buf[..n]).unwrap();
        assert!(text.contains("0xC0000005"));
        assert!(text.contains("pid=42"));
        assert!(text.contains("tid=99"));

        let _ = fs::remove_dir_all(&dir);
    }
}
