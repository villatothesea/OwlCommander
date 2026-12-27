//! OwlCommander headless backend library (`owl-bridge`).
//!
//! The crate is transport-agnostic: [`server::Bridge`] owns the STA COM shell
//! broker, the `BridgeDispatcher` single write authority, and the watchers,
//! and answers `{method, params}` requests. Two hosts sit on top of it:
//!
//! * `owl-bridge.exe` (`src/main.rs`) — the NDJSON stdin/stdout sidecar from
//!   decision 0058, via [`server::run_stdio`].
//! * an in-process NSH `#[native_module]` crate (decision 0059), which calls
//!   [`server::Bridge::handle`] directly and forwards [`server::EventSink`]
//!   events to the UI without an extra process or pipe marshalling.
//!
//! All file writes still flow `Intent → OperationPlan → DispatchRouter →
//! executor` through [`dispatcher::BridgeDispatcher`]; no host may bypass it.

pub mod app_update;
pub mod archive;
pub mod content_search;
pub mod crash_log;
pub mod data_paths;
pub mod dispatcher;
pub mod elevate;
pub mod fs_provider;
pub mod image_preview;
pub mod mft_scan;
pub mod ntfs_index;
pub mod ole_interop;
pub mod owl_index_v3;
pub mod owlpeer;
pub mod preview;
pub mod proc_supervisor;
pub mod protocol;
pub mod recycle;
pub mod remote;
pub mod remote_transfer;
pub mod search_progress;
pub mod server;
pub mod shell_new;
pub mod shell_win;
pub mod startup_window;
pub mod storage;
pub mod sysmon;
pub mod tools;
pub mod volume_eject;
pub mod win_icon;

pub use protocol::{RpcEvent, RpcRequest, RpcResponse};
pub use server::{
    Bridge, EventSink, NdjsonSink, RpcLane, RpcWorkerPool, error_line, panic_message,
    parse_request_line, run_stdio,
};
