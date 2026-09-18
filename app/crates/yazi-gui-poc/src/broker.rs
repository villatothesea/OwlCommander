//! Minimal lifecycle probe for the future Windows Shell/OLE broker.
//!
//! The broker owns its STA.  Only serializable requests and replies cross the
//! channel; no COM interface is ever sent to the GPUI or Tokio side.
#![allow(unsafe_code)] // Windows COM and its message pump are inherently FFI.

use std::{
    ffi::OsStr,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    thread::{self, JoinHandle},
    time::Duration,
};
use windows::Win32::{
    System::Com::{
        CLSCTX_ALL, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
    },
    UI::Shell::{
        FOF_NOCONFIRMATION, FOF_NOCONFIRMMKDIR, FOF_NOERRORUI, FOF_SILENT, FOFX_RECYCLEONDELETE,
        FileOperation, IFileOperation, IShellItem, SHCreateItemFromParsingName,
    },
    UI::WindowsAndMessaging::{DispatchMessageW, MSG, PM_REMOVE, PeekMessageW, TranslateMessage},
};

const STARTUP_TIMEOUT: Duration = Duration::from_secs(5);
const PUMP_INTERVAL: Duration = Duration::from_millis(16);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BrokerReply {
    Pong,
    Completed,
}

// The executable currently exercises lifecycle only; Shell requests are
// invoked by the Windows integration tests below and become application API in
// phase B.
#[allow(dead_code)]
#[derive(Debug)]
enum BrokerRequest {
    Ping(Sender<BrokerReply>),
    Copy {
        source: PathBuf,
        destination: PathBuf,
        reply: Sender<anyhow::Result<BrokerReply>>,
    },
    Rename {
        source: PathBuf,
        name: String,
        reply: Sender<anyhow::Result<BrokerReply>>,
    },
    Recycle {
        source: PathBuf,
        reply: Sender<anyhow::Result<BrokerReply>>,
    },
    Shutdown,
}

/// A dedicated STA that can later own IFileOperation, Shell dialogs and OLE.
pub struct WindowsComBroker {
    requests: Sender<BrokerRequest>,
    worker: Option<JoinHandle<()>>,
}

impl WindowsComBroker {
    pub fn start() -> anyhow::Result<Self> {
        let (requests, receiver) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        let worker = thread::Builder::new()
            .name("yazi-windows-com-broker".into())
            .spawn(move || broker_main(receiver, ready_tx))?;

        match ready_rx.recv_timeout(STARTUP_TIMEOUT) {
            Ok(Ok(())) => Ok(Self {
                requests,
                worker: Some(worker),
            }),
            Ok(Err(error)) => {
                let _ = worker.join();
                anyhow::bail!("Windows COM broker failed to initialize: {error}")
            }
            Err(error) => {
                let _ = worker.join();
                anyhow::bail!("Windows COM broker did not become ready: {error}")
            }
        }
    }

    pub fn ping(&self) -> anyhow::Result<()> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.requests.send(BrokerRequest::Ping(reply_tx))?;
        match reply_rx.recv_timeout(STARTUP_TIMEOUT)? {
            BrokerReply::Pong => Ok(()),
            BrokerReply::Completed => anyhow::bail!("unexpected broker reply for ping"),
        }
    }

    /// Queues a local Shell copy. Both paths are data-only DTOs; the broker
    /// constructs and releases all Shell interfaces on its STA.
    #[allow(dead_code)]
    pub fn copy(&self, source: PathBuf, destination: PathBuf) -> anyhow::Result<()> {
        self.request_operation(|reply| BrokerRequest::Copy {
            source,
            destination,
            reply,
        })
    }

    #[allow(dead_code)]
    pub fn rename(&self, source: PathBuf, name: String) -> anyhow::Result<()> {
        self.request_operation(|reply| BrokerRequest::Rename {
            source,
            name,
            reply,
        })
    }

    #[allow(dead_code)]
    pub fn recycle(&self, source: PathBuf) -> anyhow::Result<()> {
        self.request_operation(|reply| BrokerRequest::Recycle { source, reply })
    }

    #[allow(dead_code)]
    fn request_operation(
        &self,
        make_request: impl FnOnce(Sender<anyhow::Result<BrokerReply>>) -> BrokerRequest,
    ) -> anyhow::Result<()> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.requests.send(make_request(reply_tx))?;
        match reply_rx.recv_timeout(STARTUP_TIMEOUT)?? {
            BrokerReply::Completed => Ok(()),
            BrokerReply::Pong => anyhow::bail!("unexpected broker reply for Shell operation"),
        }
    }

    pub fn shutdown(mut self) -> anyhow::Result<()> {
        self.stop()
    }

    fn stop(&mut self) -> anyhow::Result<()> {
        if let Some(worker) = self.worker.take() {
            // The receiver may already have gone away after an unexpected COM
            // failure. Joining still makes lifecycle completion deterministic.
            let _ = self.requests.send(BrokerRequest::Shutdown);
            worker
                .join()
                .map_err(|_| anyhow::anyhow!("Windows COM broker panicked"))?;
        }
        Ok(())
    }
}

impl Drop for WindowsComBroker {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

fn broker_main(requests: Receiver<BrokerRequest>, ready: mpsc::SyncSender<anyhow::Result<()>>) {
    // SAFETY: this thread owns the COM apartment for its whole lifetime.
    let initialized = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    if let Err(error) = initialized.ok() {
        let _ = ready.send(Err(anyhow::anyhow!(error)));
        return;
    }
    let _ = ready.send(Ok(()));

    loop {
        pump_messages();
        match requests.recv_timeout(PUMP_INTERVAL) {
            Ok(BrokerRequest::Ping(reply)) => {
                let _ = reply.send(BrokerReply::Pong);
            }
            Ok(BrokerRequest::Copy {
                source,
                destination,
                reply,
            }) => {
                let _ =
                    reply.send(copy_local(&source, &destination).map(|_| BrokerReply::Completed));
            }
            Ok(BrokerRequest::Rename {
                source,
                name,
                reply,
            }) => {
                let _ = reply.send(rename_local(&source, &name).map(|_| BrokerReply::Completed));
            }
            Ok(BrokerRequest::Recycle { source, reply }) => {
                let _ = reply.send(recycle_local(&source).map(|_| BrokerReply::Completed));
            }
            Ok(BrokerRequest::Shutdown) | Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }

    // SAFETY: CoInitializeEx succeeded on this same thread above.
    unsafe { CoUninitialize() };
}

fn copy_local(source: &Path, destination: &Path) -> anyhow::Result<()> {
    let source = shell_item(source)?;
    let destination = shell_item(destination)?;
    perform_file_operation(|operation| {
        // SAFETY: both items were created on this STA and stay alive until
        // PerformOperations returns on the same thread.
        unsafe { operation.CopyItem(&source, &destination, None, None) }
    })
}

fn rename_local(source: &Path, name: &str) -> anyhow::Result<()> {
    if name.is_empty() || Path::new(name).components().count() != 1 {
        anyhow::bail!("rename target must be exactly one non-empty path component");
    }
    let source = shell_item(source)?;
    let name = wide_null(name);
    perform_file_operation(|operation| {
        // SAFETY: source and the nul-terminated name live through the call.
        unsafe { operation.RenameItem(&source, windows::core::PCWSTR(name.as_ptr()), None) }
    })
}

fn recycle_local(source: &Path) -> anyhow::Result<()> {
    let source = shell_item(source)?;
    perform_file_operation_with_flags(
        FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOFX_RECYCLEONDELETE,
        |operation| {
            // SAFETY: source was created on this STA and lives through the call.
            unsafe { operation.DeleteItem(&source, None) }
        },
    )
}

fn perform_file_operation(
    queue: impl FnOnce(&IFileOperation) -> windows::core::Result<()>,
) -> anyhow::Result<()> {
    perform_file_operation_with_flags(
        FOF_NOCONFIRMATION | FOF_NOCONFIRMMKDIR | FOF_NOERRORUI,
        queue,
    )
}

fn perform_file_operation_with_flags(
    flags: windows::Win32::UI::Shell::FILEOPERATION_FLAGS,
    queue: impl FnOnce(&IFileOperation) -> windows::core::Result<()>,
) -> anyhow::Result<()> {
    // SAFETY: invoked only from broker_main after it initializes this STA.
    unsafe {
        let operation: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
        operation.SetOperationFlags(flags)?;
        queue(&operation)?;
        operation.PerformOperations()?;
        if operation.GetAnyOperationsAborted()?.as_bool() {
            anyhow::bail!("Windows Shell operation was aborted");
        }
    }
    Ok(())
}

fn shell_item(path: &Path) -> anyhow::Result<IShellItem> {
    let path = wide_null(path.as_os_str());
    // SAFETY: the path buffer is nul-terminated and only borrowed for this call.
    Ok(unsafe { SHCreateItemFromParsingName(windows::core::PCWSTR(path.as_ptr()), None) }?)
}

fn wide_null(value: impl AsRef<OsStr>) -> Vec<u16> {
    value.as_ref().encode_wide().chain(Some(0)).collect()
}

fn pump_messages() {
    // SAFETY: MSG is initialized before each PeekMessageW call and this STA
    // owns the dispatch loop. The POC has no window-specific message handling.
    unsafe {
        let mut message = MSG::default();
        while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::WindowsComBroker;

    #[test]
    fn sta_broker_starts_answers_and_stops() {
        let broker = WindowsComBroker::start().expect("STA broker starts");
        broker
            .ping()
            .expect("STA broker answers while pumping messages");
        broker.shutdown().expect("STA broker shuts down cleanly");
    }

    #[test]
    fn shell_copy_and_rename_stay_on_the_broker_sta() {
        let root = std::env::temp_dir().join(format!("yazi-gui-poc-{}", std::process::id()));
        let source_dir = root.join("source");
        let destination_dir = root.join("destination");
        std::fs::create_dir_all(&source_dir).expect("create source directory");
        std::fs::create_dir_all(&destination_dir).expect("create destination directory");
        let source = source_dir.join("source.txt");
        std::fs::write(&source, b"shell operation probe").expect("write fixture");

        let broker = WindowsComBroker::start().expect("STA broker starts");
        broker
            .copy(source.clone(), destination_dir.clone())
            .expect("Shell copy succeeds");
        let copied = destination_dir.join("source.txt");
        assert_eq!(
            std::fs::read(&copied).expect("read copied fixture"),
            b"shell operation probe"
        );
        broker
            .rename(copied.clone(), "renamed.txt".into())
            .expect("Shell rename succeeds");
        assert!(!copied.exists());
        assert!(destination_dir.join("renamed.txt").exists());
        let recyclable = destination_dir.join("recycle-me.txt");
        std::fs::write(&recyclable, b"temporary recycle probe").expect("write recycle fixture");
        broker
            .recycle(recyclable.clone())
            .expect("Shell recycle succeeds");
        assert!(!recyclable.exists());
        broker.shutdown().expect("STA broker shuts down cleanly");
        std::fs::remove_dir_all(root).expect("remove test fixture");
    }
}
