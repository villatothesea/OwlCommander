//! Live, throttled progress of a running search (ADR 0066).
//!
//! Walkers and content scanners call [`SearchProgress::dir`] / [`file`] /
//! [`hit`] from any worker thread. Counting is a relaxed atomic add; the
//! current path is only formatted when an event is actually due, so the hot
//! loop stays cheap. At most one `search.progress` event leaves per
//! interval, plus a final one with `done: true` from [`finish`].
//!
//! [`file`]: SearchProgress::file
//! [`hit`]: SearchProgress::hit
//! [`finish`]: SearchProgress::finish

use serde_json::{Value, json};
use std::fmt;
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Instant;

/// Event name sent to the UI.
pub const SEARCH_PROGRESS_EVENT: &str = "search.progress";
/// Default gap between two progress events.
pub const SEARCH_PROGRESS_INTERVAL_MS: u64 = 120;

type Emit = Box<dyn Fn(Value) + Send + Sync>;

pub struct SearchProgress {
    task_id: String,
    phase: Mutex<&'static str>,
    started: Instant,
    interval_ms: u64,
    dirs: AtomicU64,
    files: AtomicU64,
    hits: AtomicU64,
    /// Known candidate total (index-backed content search); 0 = unknown.
    total: AtomicU64,
    /// Milliseconds since `started` of the last event (+1, so 0 = never).
    last_emit: AtomicU64,
    finished: AtomicBool,
    current: Mutex<String>,
    emit: Emit,
}

impl fmt::Debug for SearchProgress {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SearchProgress")
            .field("task_id", &self.task_id)
            .field("dirs", &self.dirs.load(Ordering::Relaxed))
            .field("files", &self.files.load(Ordering::Relaxed))
            .field("hits", &self.hits.load(Ordering::Relaxed))
            .finish()
    }
}

impl SearchProgress {
    pub fn new(
        task_id: impl Into<String>,
        phase: &'static str,
        interval_ms: u64,
        emit: Emit,
    ) -> Self {
        Self {
            task_id: task_id.into(),
            phase: Mutex::new(phase),
            started: Instant::now(),
            interval_ms,
            dirs: AtomicU64::new(0),
            files: AtomicU64::new(0),
            hits: AtomicU64::new(0),
            total: AtomicU64::new(0),
            last_emit: AtomicU64::new(0),
            finished: AtomicBool::new(false),
            current: Mutex::new(String::new()),
            emit,
        }
    }

    /// Switch the reported phase (`walk`, `content`, `hash`, ...).
    pub fn set_phase(&self, phase: &'static str) {
        if let Ok(mut p) = self.phase.lock() {
            *p = phase;
        }
    }

    /// Known number of items to check (enables a determinate bar).
    pub fn set_total(&self, total: u64) {
        self.total.store(total, Ordering::Relaxed);
    }

    pub fn dir(&self, path: &Path) {
        self.dirs.fetch_add(1, Ordering::Relaxed);
        self.maybe_emit(path);
    }

    pub fn file(&self, path: &Path) {
        self.files.fetch_add(1, Ordering::Relaxed);
        self.maybe_emit(path);
    }

    pub fn hit(&self) {
        self.hits.fetch_add(1, Ordering::Relaxed);
    }

    pub fn counts(&self) -> (u64, u64, u64) {
        (
            self.dirs.load(Ordering::Relaxed),
            self.files.load(Ordering::Relaxed),
            self.hits.load(Ordering::Relaxed),
        )
    }

    fn elapsed_ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    /// Emit if the interval passed; only the thread that wins the slot
    /// formats the path.
    fn maybe_emit(&self, path: &Path) {
        let now = self.elapsed_ms() + 1;
        let last = self.last_emit.load(Ordering::Relaxed);
        if last != 0 && now.saturating_sub(last) < self.interval_ms {
            return;
        }
        if self
            .last_emit
            .compare_exchange(last, now, Ordering::AcqRel, Ordering::Relaxed)
            .is_err()
        {
            return;
        }
        if let Ok(mut cur) = self.current.lock() {
            *cur = path.to_string_lossy().into_owned();
        }
        (self.emit)(self.snapshot(false));
    }

    /// Current state as the `search.progress` payload.
    pub fn snapshot(&self, done: bool) -> Value {
        let (dirs, files, hits) = self.counts();
        let total = self.total.load(Ordering::Relaxed);
        json!({
            "taskId": self.task_id,
            "phase": *self.phase.lock().unwrap_or_else(|p| p.into_inner()),
            "dirs": dirs,
            "files": files,
            "hits": hits,
            "total": (total > 0).then_some(total),
            "current": self.current.lock().map(|c| c.clone()).unwrap_or_default(),
            "elapsedMs": self.elapsed_ms(),
            "done": done,
        })
    }

    /// Final event (once).
    pub fn finish(&self) {
        if !self.finished.swap(true, Ordering::AcqRel) {
            (self.emit)(self.snapshot(true));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn collector(interval: u64) -> (Arc<SearchProgress>, Arc<Mutex<Vec<Value>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&seen);
        let p = SearchProgress::new(
            "t1",
            "walk",
            interval,
            Box::new(move |v| sink.lock().unwrap().push(v)),
        );
        (Arc::new(p), seen)
    }

    #[test]
    fn throttles_and_reports_counts() {
        let (p, seen) = collector(60_000);
        for i in 0..1000 {
            p.file(Path::new(&format!("C:\\x\\f{i}.txt")));
        }
        p.dir(Path::new("C:\\x"));
        p.hit();
        // The first call emits; the rest fall inside the interval.
        assert_eq!(seen.lock().unwrap().len(), 1);
        let first = seen.lock().unwrap()[0].clone();
        assert_eq!(first["taskId"], "t1");
        assert_eq!(first["files"], 1);
        assert_eq!(first["current"], "C:\\x\\f0.txt");
        assert_eq!(first["done"], false);
        p.finish();
        p.finish();
        let all = seen.lock().unwrap();
        assert_eq!(all.len(), 2, "finish emits exactly once");
        let last = &all[1];
        assert_eq!(last["files"], 1000);
        assert_eq!(last["dirs"], 1);
        assert_eq!(last["hits"], 1);
        assert_eq!(last["done"], true);
        assert!(last["total"].is_null());
    }

    #[test]
    fn zero_interval_emits_every_item_and_total_is_reported() {
        let (p, seen) = collector(0);
        p.set_total(3);
        p.set_phase("content");
        for i in 0..3 {
            p.file(Path::new(&format!("f{i}")));
        }
        let all = seen.lock().unwrap();
        assert_eq!(all.len(), 3);
        assert_eq!(all[2]["total"], 3);
        assert_eq!(all[2]["phase"], "content");
    }

    #[test]
    fn concurrent_updates_are_counted() {
        let (p, _seen) = collector(5);
        std::thread::scope(|s| {
            for t in 0..8 {
                let p = Arc::clone(&p);
                s.spawn(move || {
                    for i in 0..500 {
                        p.file(Path::new(&format!("t{t}-{i}")));
                    }
                });
            }
        });
        assert_eq!(p.counts().1, 4000);
    }
}
