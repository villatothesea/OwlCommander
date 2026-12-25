//! `owl-native`: OwlCommander's Rust backend (`owl_bridge::Bridge`) inside the
//! NSH runner, replacing the `owl-bridge.exe` sidecar (decision 0059/0060).
//!
//! The JS contract mirrors the sidecar's NDJSON pipe one-to-one, so
//! `app-nsh/src/backend.ts` keeps a single line protocol:
//!
//! ```ts
//! import * as owlNative from "owl-native";
//! owlNative.start((line) => handleLine(line)); // true once started
//! void owlNative.pump(); // delivers lines on the JS thread until shutdown
//! owlNative.send(JSON.stringify({ id, method, params })); // true if queued
//! owlNative.shutdown(); // pump() resolves
//! ```
//!
//! Every line passed to `onLine` is exactly what `owl-bridge.exe` writes to
//! stdout: `{"id":..,"ok":..,"result"|"error":..}` responses and
//! `{"event":..,"data":..}` pushes.
//!
//! Threading (verified under `nsh test`): `Callback` is `!Send` and may only
//! be used on the engine (JS) thread, and a *synchronous* module call runs
//! outside the core's task runtime (`nsh_core::spawn` panics there with "no
//! reactive runtime"). So `start` only starts the bridge and parks the
//! callback in an engine-thread `thread_local`; `pump` is an `async fn`, which
//! nsh runs as a core task, and is the single place lines reach JS. Requests
//! run on worker threads (one per request, like the sidecar) and events come
//! from bridge threads; both only push strings into a `Send` mailbox and wake
//! its `Waker` ("wakers may fire on any thread: they wake the engine").

use nsh_core::prelude::*;
use owl_bridge::{
    Bridge, EventSink, RpcEvent, RpcRequest, error_line, panic_message, parse_request_line,
};
use serde_json::Value;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::future::poll_fn;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::task::{Poll, Waker};

const WORKER_POOL_SIZE: usize = 8;

struct WorkerQueue {
    jobs: VecDeque<(Arc<Bridge>, Mailbox, RpcRequest)>,
    closed: bool,
}

struct WorkerPool {
    state: Arc<(Mutex<WorkerQueue>, Condvar)>,
}

impl WorkerPool {
    fn start(size: usize) -> Self {
        let state = Arc::new((
            Mutex::new(WorkerQueue {
                jobs: VecDeque::new(),
                closed: false,
            }),
            Condvar::new(),
        ));
        for i in 0..size {
            let st = Arc::clone(&state);
            let _ = std::thread::Builder::new()
                .name(format!("owl-native-io-{i}"))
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
                        if let Some((bridge, mailbox, req)) = job {
                            mailbox.push(guarded_response_line(&bridge, &req));
                        }
                    }
                });
        }
        Self { state }
    }

    fn submit(&self, bridge: Arc<Bridge>, mailbox: Mailbox, req: RpcRequest) {
        let (lock, cv) = &*self.state;
        let mut q = lock.lock().unwrap_or_else(|p| p.into_inner());
        if q.closed {
            return;
        }
        q.jobs.push_back((bridge, mailbox, req));
        cv.notify_one();
    }

    fn close(&self) {
        let (lock, cv) = &*self.state;
        let mut q = lock.lock().unwrap_or_else(|p| p.into_inner());
        q.closed = true;
        q.jobs.clear();
        cv.notify_all();
    }
}

/// What the nshm exports to TSX, imported from `owl-native`.
#[native_module("owl-native")]
fn native(registry: &mut Registry) {
    registry.module::<OwlNativeBridge>();
}

/// Lines waiting for the engine thread, plus the pump task's waker.
#[derive(Default)]
struct Outbox {
    lines: VecDeque<String>,
    waker: Option<Waker>,
    closed: bool,
}

/// A `Send` queue of NDJSON lines from any thread to the engine thread.
#[derive(Clone, Default)]
struct Mailbox(Arc<Mutex<Outbox>>);

impl Mailbox {
    fn lock(&self) -> MutexGuard<'_, Outbox> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Queue a line and wake the pump (from any thread). Dropped once closed.
    fn push(&self, line: String) {
        let waker = {
            let mut outbox = self.lock();
            if outbox.closed {
                return;
            }
            outbox.lines.push_back(line);
            outbox.waker.take()
        };
        if let Some(waker) = waker {
            waker.wake();
        }
    }

    fn close(&self) {
        let waker = {
            let mut outbox = self.lock();
            outbox.closed = true;
            outbox.waker.take()
        };
        if let Some(waker) = waker {
            waker.wake();
        }
    }

    /// The next batch in arrival order; `None` once closed and drained.
    async fn next_batch(&self) -> Option<Vec<String>> {
        poll_fn(|cx| {
            let mut outbox = self.lock();
            if !outbox.lines.is_empty() {
                return Poll::Ready(Some(outbox.lines.drain(..).collect()));
            }
            if outbox.closed {
                return Poll::Ready(None);
            }
            outbox.waker = Some(cx.waker().clone());
            Poll::Pending
        })
        .await
    }
}

/// Bridge push events, serialised exactly like the sidecar's stdout lines.
struct MailboxSink(Mailbox);

impl EventSink for MailboxSink {
    fn emit(&self, event: &str, data: Value) {
        let msg = RpcEvent {
            event: event.to_string(),
            data,
        };
        if let Ok(line) = serde_json::to_string(&msg) {
            self.0.push(line);
        }
    }
}

struct Running {
    bridge: Arc<Bridge>,
    mailbox: Mailbox,
    pool: Arc<WorkerPool>,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

thread_local! {
    /// `onLine` between `start` and `pump`, on the engine thread only.
    static ON_LINE: RefCell<Option<Callback<String>>> = const { RefCell::new(None) };
}

fn running() -> MutexGuard<'static, Option<Running>> {
    RUNNING
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// One request's response line, never a dead worker: `Bridge::respond`
/// already turns handler panics into error responses; this also covers a
/// panic anywhere else on the way (serialisation, the bridge itself), so the
/// JS caller always gets `{"id":..,"ok":false,"error":"internal panic: .."}`.
fn guarded_response_line(bridge: &Arc<Bridge>, req: &RpcRequest) -> String {
    guard_line(req.id, || bridge.respond_line(req))
}

fn guard_line(id: u64, f: impl FnOnce() -> String) -> String {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(line) => line,
        Err(payload) => {
            let msg = panic_message(payload.as_ref());
            log::error!("owl-native: request {id} panicked: {msg}");
            owl_bridge::crash_log::record_caught_panic(&format!("owl-native-rpc-{id}"), &msg);
            error_line(id, &format!("internal panic: {msg}"))
        }
    }
}

/// OwlCommander's in-process backend: the `owl-bridge.exe` NDJSON protocol
/// without a child process. Lines delivered to `onLine` are the sidecar's
/// stdout lines (responses `{"id",...}` and events `{"event",...}`).
#[module]
pub struct OwlNativeBridge;

#[module(flat)]
impl OwlNativeBridge {
    /// Starts the backend (STA shell broker, dispatcher, watchers). Its
    /// response and event lines go to `onLine`, on the JS thread, once
    /// `pump()` runs. `false` if it is already running or failed to start
    /// (logged).
    pub fn start(#[args(line)] on_line: Callback<String>) -> bool {
        let mut slot = running();
        if slot.is_some() {
            return false;
        }
        let mailbox = Mailbox::default();
        let bridge = match Bridge::start(Arc::new(MailboxSink(mailbox.clone()))) {
            Ok(bridge) => bridge,
            Err(e) => {
                log::error!("owl-native: backend failed to start: {e:#}");
                return false;
            }
        };
        ON_LINE.with(|cell| *cell.borrow_mut() = Some(on_line));
        let pool = Arc::new(WorkerPool::start(WORKER_POOL_SIZE));
        *slot = Some(Running {
            bridge,
            mailbox,
            pool,
        });
        true
    }

    /// Delivers the started backend's lines to `onLine` in arrival order,
    /// on the JS thread, until `shutdown()`; then it resolves. Resolves at
    /// once when nothing was started or another `pump()` is delivering.
    pub async fn pump() {
        let Some(on_line) = ON_LINE.with(|cell| cell.borrow_mut().take()) else {
            return;
        };
        let Some(mailbox) = running().as_ref().map(|r| r.mailbox.clone()) else {
            return;
        };
        while let Some(batch) = mailbox.next_batch().await {
            for line in batch {
                on_line.post(line);
            }
        }
    }

    /// Queues one NDJSON request line (`{"id":..,"method":..,"params":..}`);
    /// its response arrives on `onLine`. `false` if the backend is not
    /// running or the line is malformed (an `{"id":0,"ok":false}` error line
    /// is still delivered for malformed JSON, as the sidecar does).
    pub fn send(request_json: String) -> bool {
        let (bridge, mailbox, pool) = match running().as_ref() {
            Some(r) => (
                Arc::clone(&r.bridge),
                r.mailbox.clone(),
                Arc::clone(&r.pool),
            ),
            None => return false,
        };
        let req = match parse_request_line(&request_json) {
            Ok(Some(req)) => req,
            Ok(None) => return false,
            Err(error_line) => {
                mailbox.push(error_line);
                return false;
            }
        };
        // Fast path: lock-free hot in-memory RPCs (ping, hot-v3 indexed name search) run inline with zero thread spawn.
        if bridge.is_fast_path_request(&req) {
            mailbox.push(guarded_response_line(&bridge, &req));
            return true;
        }
        // Long-running shell / disk I/O runs on the bounded persistent worker pool (zero per-RPC OS thread spawn).
        pool.submit(bridge, mailbox, req);
        true
    }

    /// Stops the backend's background threads and ends `pump()`. Requests
    /// still running finish, but their responses are dropped. Idempotent.
    pub fn shutdown() {
        ON_LINE.with(|cell| cell.borrow_mut().take());
        if let Some(r) = running().take() {
            r.pool.close();
            r.bridge.shutdown();
            r.mailbox.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::future::Future;
    use std::task::{Context, Wake};

    struct Flag(std::sync::atomic::AtomicBool);
    impl Wake for Flag {
        fn wake(self: Arc<Self>) {
            self.0.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    }

    #[test]
    fn worker_panics_still_answer_the_request_id() {
        let line = guard_line(5, || panic!("boom in worker"));
        let v: serde_json::Value = serde_json::from_str(&line).unwrap();
        assert_eq!(v["id"], 5);
        assert_eq!(v["ok"], false);
        assert_eq!(v["error"], "internal panic: boom in worker");
        assert_eq!(guard_line(6, || "ok-line".into()), "ok-line");
    }

    #[test]
    fn mailbox_keeps_order_wakes_from_other_threads_and_ends_when_closed() {
        let mailbox = Mailbox::default();
        let flag = Arc::new(Flag(Default::default()));
        let waker = Waker::from(flag.clone());
        let mut cx = Context::from_waker(&waker);
        let mut next = Box::pin(mailbox.next_batch());
        assert!(next.as_mut().poll(&mut cx).is_pending());

        let producer = mailbox.clone();
        std::thread::spawn(move || {
            producer.push("a".into());
            producer.push("b".into());
        })
        .join()
        .unwrap();
        assert!(flag.0.load(std::sync::atomic::Ordering::SeqCst));
        match next.as_mut().poll(&mut cx) {
            Poll::Ready(Some(batch)) => assert_eq!(batch, vec!["a", "b"]),
            other => panic!("expected a batch, got {other:?}"),
        }

        mailbox.close();
        mailbox.push("dropped".into());
        let mut last = Box::pin(mailbox.next_batch());
        assert!(matches!(last.as_mut().poll(&mut cx), Poll::Ready(None)));
    }
}
