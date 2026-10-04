//! File ops helpers (UI-free).
use std::path::{Path, PathBuf};

pub fn unique_child_path(directory: &Path, preferred_name: &str) -> PathBuf {
    let direct = directory.join(preferred_name);
    if !direct.exists() {
        return direct;
    }
    let path = Path::new(preferred_name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(preferred_name);
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{s}"))
        .unwrap_or_default();
    for index in 1..10_000 {
        let candidate = if index == 1 {
            directory.join(format!("{stem} - Copy{ext}"))
        } else {
            directory.join(format!("{stem} - Copy ({index}){ext}"))
        };
        if !candidate.exists() {
            return candidate;
        }
    }
    directory.join(format!("{stem} - Copy-{}.tmp{ext}", std::process::id()))
}

/// Bulk rename pattern:
/// `{name}` full filename, `{stem}` / `{ext}`, `{index}` / `{i}`,
/// `{index:03}` / `{i:03}` zero-padded width.
pub fn apply_bulk_rename_pattern(original: &str, pattern: &str, index: usize) -> String {
    let path = Path::new(original);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(original);
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
    let mut out = pattern
        .replace("{name}", original)
        .replace("{stem}", stem)
        .replace("{ext}", ext);

    // {index:NN} / {i:NN}
    out = replace_padded(&out, "{index:", index);
    out = replace_padded(&out, "{i:", index);
    out = out
        .replace("{index}", &index.to_string())
        .replace("{i}", &index.to_string());
    out
}

fn replace_padded(s: &str, prefix: &str, index: usize) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(idx) = rest.find(prefix) {
        out.push_str(&rest[..idx]);
        let after = &rest[idx + prefix.len()..];
        if let Some(end) = after.find('}') {
            let width_str = &after[..end];
            if let Ok(width) = width_str.parse::<usize>() {
                out.push_str(&format!("{index:0width$}"));
                rest = &after[end + 1..];
                continue;
            }
        }
        // Not a valid padded form — keep prefix literally and advance one char
        out.push_str(prefix);
        rest = &rest[idx + prefix.len()..];
    }
    out.push_str(rest);
    out
}

/// Preview table rows: (old_name, new_name) without applying.
pub fn preview_bulk_rename(names: &[String], pattern: &str) -> Vec<(String, String)> {
    names
        .iter()
        .enumerate()
        .map(|(i, n)| (n.clone(), apply_bulk_rename_pattern(n, pattern, i + 1)))
        .collect()
}

/// Soft-delete into app trash (undoable). Returns staged path under app trash.
pub fn recycle_path(path: &Path) -> Result<PathBuf, String> {
    if !path.exists() {
        return Err("path does not exist".into());
    }
    let trash_root = app_trash_root()?;
    let id = format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );
    let slot = trash_root.join(&id);
    std::fs::create_dir_all(&slot).map_err(|e| e.to_string())?;
    let name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_else(|| std::ffi::OsString::from("item"));
    let staged = slot.join(&name);
    std::fs::rename(path, &staged).or_else(|_| {
        if path.is_dir() {
            copy_dir_recursive_ops(path, &staged)?;
            std::fs::remove_dir_all(path).map_err(|e| e.to_string())?;
        } else {
            std::fs::copy(path, &staged).map_err(|e| e.to_string())?;
            std::fs::remove_file(path).map_err(|e| e.to_string())?;
        }
        Ok::<(), String>(())
    })?;
    let meta = slot.join("original_path.txt");
    let _ = std::fs::write(&meta, path.to_string_lossy().as_bytes());
    Ok(staged)
}

pub fn restore_from_trash(staged: &Path, original: &Path) -> Result<(), String> {
    if let Some(parent) = original.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if original.exists() {
        return Err(format!("target already exists: {}", original.display()));
    }
    std::fs::rename(staged, original).or_else(|_| {
        if staged.is_dir() {
            copy_dir_recursive_ops(staged, original)?;
            std::fs::remove_dir_all(staged).map_err(|e| e.to_string())?;
        } else {
            std::fs::copy(staged, original).map_err(|e| e.to_string())?;
            std::fs::remove_file(staged).map_err(|e| e.to_string())?;
        }
        Ok::<(), String>(())
    })?;
    if let Some(slot) = staged.parent() {
        let _ = std::fs::remove_dir_all(slot);
    }
    Ok(())
}

fn app_trash_root() -> Result<PathBuf, String> {
    let base = std::env::temp_dir().join("duckcommander-app-trash");
    std::fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    Ok(base)
}

fn copy_dir_recursive_ops(src: &Path, dest: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for ent in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let ent = ent.map_err(|e| e.to_string())?;
        let to = dest.join(ent.file_name());
        if ent.path().is_dir() {
            copy_dir_recursive_ops(&ent.path(), &to)?;
        } else {
            std::fs::copy(ent.path(), &to).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn padded_index() {
        assert_eq!(
            apply_bulk_rename_pattern("a.txt", "{stem}_{index:03}.{ext}", 7),
            "a_007.txt"
        );
        assert_eq!(
            apply_bulk_rename_pattern("photo.JPG", "{stem}-{i:02}.{ext}", 3),
            "photo-03.JPG"
        );
        assert_eq!(
            apply_bulk_rename_pattern("x.tar.gz", "{name}", 1),
            "x.tar.gz"
        );
    }
}

// ============ Operation dispatch queue (decision 0027) ============
//
// Local filesystem writes go through `submit` -> a single worker thread
// executes ops serially -> `OpEvent`s are drained on the UI tick. This keeps
// the UI thread free of blocking I/O and gives every write a uniform
// queue/cancel/progress surface. Per 0027, one op executes on exactly one
// executor: this queue owns plain-fs ops; Shell paste and SFTP keep theirs.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex, OnceLock, mpsc};

/// A unit of filesystem work run by the dispatch worker.
pub enum FileOp {
    /// Soft-delete each path into the app trash. Success payload lines:
    /// `orig\u{1f}staged` so the UI can build an undo entry.
    TrashBatch(Vec<PathBuf>),
    /// Permanent delete -- NOT recoverable, never reported as recycling.
    /// Error lines are prefixed `!`.
    PurgeBatch(Vec<PathBuf>),
    /// Restore an app-trash entry. Payload: original path.
    RestoreSlot {
        staged: PathBuf,
        original: PathBuf,
    },
    /// Delete a whole app-trash slot directory.
    PurgeSlot(PathBuf),
    /// Payload: `from\u{1f}to` for undo.
    Rename {
        from: PathBuf,
        to: PathBuf,
    },
    /// Batch rename (bulk rename). Payload lines: `from\u{1f}to`, `!err`.
    RenameBatch(Vec<(PathBuf, PathBuf)>),
    Mkdir(PathBuf),
    /// Create an empty file. Payload: path.
    Touch(PathBuf),
    /// Recursive copy fallback (paste when the shell executor declines).
    #[allow(dead_code)]
    CopyTree {
        src: PathBuf,
        dst: PathBuf,
    },
    #[allow(dead_code)]
    MoveTree {
        src: PathBuf,
        dst: PathBuf,
    },
}

pub enum OpEventKind {
    Progress {
        done: u64,
        total: u64,
    },
    Finished {
        /// Joined payload lines (`\n` separated); error lines start with `!`.
        result: Result<String, String>,
        cancelled: bool,
    },
}

pub struct OpEvent {
    pub id: u64,
    #[allow(dead_code)]
    pub label: String,
    pub kind: OpEventKind,
}

struct Job {
    id: u64,
    label: String,
    op: FileOp,
    cancel: Arc<AtomicBool>,
}

struct Dispatcher {
    inbox: mpsc::Sender<Job>,
    events: Arc<Mutex<VecDeque<OpEvent>>>,
    next_id: AtomicU64,
}

fn dispatcher() -> &'static Dispatcher {
    static D: OnceLock<Dispatcher> = OnceLock::new();
    D.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<Job>();
        let events = Arc::new(Mutex::new(VecDeque::<OpEvent>::new()));
        let ev_worker = events.clone();
        let _ = std::thread::Builder::new()
            .name("owl-op-dispatch".into())
            .spawn(move || {
                while let Ok(job) = rx.recv() {
                    let ev = ev_worker.clone();
                    let id = job.id;
                    let label = job.label.clone();
                    let push = move |kind: OpEventKind| {
                        if let Ok(mut q) = ev.lock() {
                            if q.len() > 256 {
                                q.pop_front();
                            }
                            q.push_back(OpEvent {
                                id,
                                label: label.clone(),
                                kind,
                            });
                        }
                    };
                    let (result, cancelled) = run_op(&job.op, &job.cancel, &push);
                    push(OpEventKind::Finished { result, cancelled });
                }
            });
        Dispatcher {
            inbox: tx,
            events,
            next_id: AtomicU64::new(1),
        }
    })
}

/// Submit an op. Returns `(op_id, cancel_flag)` -- wire the flag to a
/// `BgTask.cancel` so the task panel can cancel between batch items.
pub fn submit(op: FileOp, label: impl Into<String>) -> (u64, Arc<AtomicBool>) {
    let d = dispatcher();
    let id = d.next_id.fetch_add(1, AtomicOrdering::Relaxed);
    let cancel = Arc::new(AtomicBool::new(false));
    let _ = d.inbox.send(Job {
        id,
        label: label.into(),
        op,
        cancel: cancel.clone(),
    });
    (id, cancel)
}

/// Drain pending events (call from the UI tick alongside `poll_dds`).
pub fn drain_events() -> Vec<OpEvent> {
    dispatcher()
        .events
        .lock()
        .map(|mut q| q.drain(..).collect())
        .unwrap_or_default()
}

/// Drain only events for one op id, leaving others queued (test-safe).
#[cfg(test)]
fn drain_events_for(id: u64) -> Vec<OpEvent> {
    if let Ok(mut q) = dispatcher().events.lock() {
        let mut mine = Vec::new();
        let mut rest = VecDeque::new();
        for ev in q.drain(..) {
            if ev.id == id {
                mine.push(ev);
            } else {
                rest.push_back(ev);
            }
        }
        *q = rest;
        mine
    } else {
        Vec::new()
    }
}

fn is_cancelled(cancel: &AtomicBool) -> bool {
    cancel.load(AtomicOrdering::Relaxed)
}

/// Execute one op on the worker. Returns `(payload_or_err, cancelled)`.
fn run_op(
    op: &FileOp,
    cancel: &AtomicBool,
    push: &dyn Fn(OpEventKind),
) -> (Result<String, String>, bool) {
    match op {
        FileOp::TrashBatch(paths) => {
            let total = paths.len() as u64;
            let mut lines = Vec::new();
            let mut ok = true;
            for (i, p) in paths.iter().enumerate() {
                if is_cancelled(cancel) {
                    return (Ok(lines.join("\n")), true);
                }
                match recycle_path(p) {
                    Ok(staged) => lines.push(format!("{}\u{1f}{}", p.display(), staged.display())),
                    Err(e) => {
                        ok = false;
                        lines.push(format!("!{}\u{1f}{e}", p.display()));
                    }
                }
                push(OpEventKind::Progress {
                    done: i as u64 + 1,
                    total,
                });
            }
            (
                if ok || !lines.is_empty() {
                    Ok(lines.join("\n"))
                } else {
                    Err("no items".into())
                },
                false,
            )
        }
        FileOp::PurgeBatch(paths) => {
            let total = paths.len() as u64;
            let mut errs = Vec::new();
            for (i, p) in paths.iter().enumerate() {
                if is_cancelled(cancel) {
                    return (Ok(errs.join("\n")), true);
                }
                let r = if p.is_dir() {
                    std::fs::remove_dir_all(p)
                } else {
                    std::fs::remove_file(p)
                };
                if let Err(e) = r {
                    errs.push(format!("!{}\u{1f}{e}", p.display()));
                }
                push(OpEventKind::Progress {
                    done: i as u64 + 1,
                    total,
                });
            }
            (Ok(errs.join("\n")), false)
        }
        FileOp::RestoreSlot { staged, original } => (
            restore_from_trash(staged, original).map(|()| original.display().to_string()),
            false,
        ),
        FileOp::PurgeSlot(slot) => (
            std::fs::remove_dir_all(slot)
                .map(|()| slot.display().to_string())
                .map_err(|e| e.to_string()),
            false,
        ),
        FileOp::Rename { from, to } => (
            std::fs::rename(from, to)
                .map(|()| format!("{}\u{1f}{}", from.display(), to.display()))
                .map_err(|e| e.to_string()),
            false,
        ),
        FileOp::RenameBatch(pairs) => {
            let total = pairs.len() as u64;
            let mut lines = Vec::new();
            for (i, (from, to)) in pairs.iter().enumerate() {
                if is_cancelled(cancel) {
                    return (Ok(lines.join("\n")), true);
                }
                match std::fs::rename(from, to) {
                    Ok(()) => lines.push(format!("{}\u{1f}{}", from.display(), to.display())),
                    Err(e) => lines.push(format!("!{}\u{1f}{e}", from.display())),
                }
                push(OpEventKind::Progress {
                    done: i as u64 + 1,
                    total,
                });
            }
            (Ok(lines.join("\n")), false)
        }
        FileOp::Touch(p) => (
            std::fs::write(p, b"")
                .map(|()| p.display().to_string())
                .map_err(|e| e.to_string()),
            false,
        ),
        FileOp::Mkdir(p) => (
            std::fs::create_dir_all(p)
                .map(|()| p.display().to_string())
                .map_err(|e| e.to_string()),
            false,
        ),
        FileOp::CopyTree { src, dst } => (
            (if src.is_dir() {
                copy_dir_recursive_ops(src, dst)
            } else {
                std::fs::copy(src, dst)
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            })
            .map(|()| dst.display().to_string()),
            false,
        ),
        FileOp::MoveTree { src, dst } => (
            std::fs::rename(src, dst)
                .map_err(|e| e.to_string())
                .or_else(|_| {
                    if src.is_dir() {
                        copy_dir_recursive_ops(src, dst)
                            .and_then(|_| std::fs::remove_dir_all(src).map_err(|e| e.to_string()))
                    } else {
                        std::fs::copy(src, dst)
                            .map_err(|e| e.to_string())
                            .and_then(|_| std::fs::remove_file(src).map_err(|e| e.to_string()))
                    }
                })
                .map(|()| format!("{}\u{1f}{}", src.display(), dst.display())),
            false,
        ),
    }
}

#[cfg(test)]
mod queue_tests {
    use super::*;

    #[test]
    fn rename_roundtrip_through_queue() {
        let dir = std::env::temp_dir().join(format!("owl-opq-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let from = dir.join("a.txt");
        let to = dir.join("b.txt");
        std::fs::write(&from, b"x").unwrap();
        let (id, _cancel) = submit(
            FileOp::Rename {
                from: from.clone(),
                to: to.clone(),
            },
            "test",
        );
        // Wait for the Finished event.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            for ev in drain_events_for(id) {
                if ev.id == id {
                    if let OpEventKind::Finished { result, .. } = ev.kind {
                        assert!(result.is_ok(), "{:?}", result);
                        assert!(to.exists());
                        assert!(!from.exists());
                        let _ = std::fs::remove_dir_all(&dir);
                        return;
                    }
                }
            }
            assert!(std::time::Instant::now() < deadline, "op timed out");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }

    #[test]
    fn purge_batch_reports_errors_as_lines() {
        let missing = std::env::temp_dir().join(format!("owl-opq-miss-{}", std::process::id()));
        let (id, _cancel) = submit(FileOp::PurgeBatch(vec![missing]), "test");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            for ev in drain_events_for(id) {
                if ev.id == id {
                    if let OpEventKind::Finished { result, .. } = ev.kind {
                        let payload = result.unwrap();
                        assert!(payload.starts_with('!'), "{payload}");
                        return;
                    }
                }
            }
            assert!(std::time::Instant::now() < deadline, "op timed out");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }
}

/// Execute a bounded micro-op inline through the same executor semantics
/// (rename/mkdir/touch complete in bounded time; they don't need the queue).
/// Per decision 0027 this is the documented inline-dispatch path — the op is
/// still executed exactly once, by the plain-fs executor.
pub fn run_sync(op: &FileOp) -> Result<String, String> {
    let noop_cancel = AtomicBool::new(false);
    let (result, _) = run_op(op, &noop_cancel, &|_| {});
    result
}
