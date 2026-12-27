//! `owl-native`: OwlCommander's Rust backend (`owl_bridge::Bridge`) inside the
//! NSH runner, replacing the `owl-bridge.exe` sidecar (decision 0059/0060).
//!
//! The JS contract mirrors the sidecar's NDJSON pipe one-to-one, so
//! `app-nsh/src/backend.ts` keeps a single line protocol:
//!
//! ```ts
//! import * as owlNative from "owl-native";
//! owlNative.start((line) => handleLine(line)); // true once started (idempotent hot takeover)
//! void owlNative.pump(); // delivers lines on the JS thread until shutdown/takeover
//! owlNative.send(JSON.stringify({ id, method, params })); // true if queued
//! owlNative.shutdown(); // pump() resolves & worker threads join cleanly
//! ```
//!
//! Scheduling (R-100 Defenses #2 & #4):
//! - Three-tier RPC lanes via `owl_bridge::RpcWorkerPool`:
//!   Fast-Path inline (zero queueing for ping, cancel, hot v3 search, index status, clipboard)
//!   + Interactive Lane (4 dedicated threads) + Heavy Background Lane (6 bounded threads).
//! - Idempotent hot-restart takeover: calling `start()` while already running closes the old
//!   mailbox (waking and ending the previous `pump()`) and rebinds the healthy `Bridge` +
//!   `RpcWorkerPool` to the new callback without refusing service or leaking threads/handles.

use nsh_core::prelude::*;
use owl_bridge::{
    Bridge, EventSink, RpcEvent, RpcLane, RpcRequest, RpcWorkerPool, error_line, panic_message,
    parse_request_line,
};
use serde_json::Value;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::future::poll_fn;
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{Poll, Waker};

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

/// Hot-swappable push event sink so `OwlNativeBridge::start` can take over
/// an existing healthy `Bridge` on NSH hot reload without leaking watchers or sockets.
#[derive(Clone)]
struct SwappableMailboxSink(Arc<Mutex<Mailbox>>);

impl SwappableMailboxSink {
    fn new(mailbox: Mailbox) -> Self {
        Self(Arc::new(Mutex::new(mailbox)))
    }

    fn swap(&self, next: Mailbox) -> Mailbox {
        let mut guard = self.0.lock().unwrap_or_else(|p| p.into_inner());
        std::mem::replace(&mut *guard, next)
    }

    fn current(&self) -> Mailbox {
        self.0.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }
}

impl EventSink for SwappableMailboxSink {
    fn emit(&self, event: &str, data: Value) {
        let msg = RpcEvent {
            event: event.to_string(),
            data,
        };
        if let Ok(line) = serde_json::to_string(&msg) {
            self.current().push(line);
        }
    }
}

struct Running {
    bridge: Arc<Bridge>,
    sink: SwappableMailboxSink,
    mailbox: Mailbox,
    pool: Arc<RpcWorkerPool>,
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

/// Start or hot-takeover the backend state without touching JS `Callback` (testable headless).
fn start_or_takeover_inner() -> Option<Mailbox> {
    let mut slot = running();
    let next_mailbox = Mailbox::default();
    if let Some(existing) = slot.as_mut() {
        let prev = existing.sink.swap(next_mailbox.clone());
        existing.mailbox = next_mailbox.clone();
        prev.close();
        return Some(next_mailbox);
    }
    let sink = SwappableMailboxSink::new(next_mailbox.clone());
    let bridge = match Bridge::start(Arc::new(sink.clone())) {
        Ok(bridge) => bridge,
        Err(e) => {
            log::error!("owl-native: backend failed to start: {e:#}");
            return None;
        }
    };
    let pool = Arc::new(RpcWorkerPool::start("owl-native"));
    *slot = Some(Running {
        bridge,
        sink,
        mailbox: next_mailbox.clone(),
        pool,
    });
    Some(next_mailbox)
}

/// OwlCommander's in-process backend: the `owl-bridge.exe` NDJSON protocol
/// without a child process. Lines delivered to `onLine` are the sidecar's
/// stdout lines (responses `{"id",...}` and events `{"event",...}`).
#[module]
pub struct OwlNativeBridge;

#[module(flat)]
impl OwlNativeBridge {
    /// Starts the backend (STA shell broker, dispatcher, watchers), or takes
    /// over an already-running instance cleanly on hot reload. Its response
    /// and event lines go to `onLine`, on the JS thread, once `pump()` runs.
    pub fn start(#[args(line)] on_line: Callback<String>) -> bool {
        if start_or_takeover_inner().is_none() {
            return false;
        }
        ON_LINE.with(|cell| *cell.borrow_mut() = Some(on_line));
        true
    }

    /// Delivers the started backend's lines to `onLine` in arrival order,
    /// on the JS thread, until `shutdown()` or a hot-restart takeover; then it
    /// resolves. Resolves at once when nothing was started or another `pump()`
    /// is delivering.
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
        let lane = bridge.rpc_lane(&req);
        if lane == RpcLane::FastPath {
            mailbox.push(guarded_response_line(&bridge, &req));
            return true;
        }
        pool.submit(lane, move || {
            mailbox.push(guarded_response_line(&bridge, &req));
        })
    }

    /// Stops the backend's background threads, joins the worker lanes, and
    /// ends `pump()`. Idempotent.
    pub fn shutdown() {
        ON_LINE.with(|cell| cell.borrow_mut().take());
        let taken = running().take();
        if let Some(r) = taken {
            r.mailbox.close();
            r.bridge.shutdown();
            r.pool.shutdown_and_join(true);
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

    #[test]
    fn hot_restart_takeover_and_repeated_shutdown_cycles_succeed() {
        let flag = Arc::new(Flag(Default::default()));
        let waker = Waker::from(flag.clone());
        let mut cx = Context::from_waker(&waker);

        for round in 0..10u64 {
            let mb = start_or_takeover_inner().expect("start/takeover must succeed");
            assert!(OwlNativeBridge::send(format!(
                r#"{{"id":{},"method":"bridge.ping","params":{{}}}}"#,
                round + 1
            )));
            let mut next = Box::pin(mb.next_batch());
            match next.as_mut().poll(&mut cx) {
                Poll::Ready(Some(lines)) => {
                    assert!(!lines.is_empty());
                    assert!(lines[0].contains(r#""ok":true"#));
                }
                other => panic!("round {round}: expected ping response, got {other:?}"),
            }
            if round % 2 == 1 {
                OwlNativeBridge::shutdown();
            }
        }
        OwlNativeBridge::shutdown();
    }
}
