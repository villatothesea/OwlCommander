//! Windows Shell executor.
//!
//! COM interfaces are created, used and dropped exclusively on a dedicated
//! STA. Callers submit `Location` DTOs and receive only data-only outcomes.
#![allow(unsafe_code)] // This module is the isolated Windows COM boundary.

use anyhow::{Context as _, Result, bail};
use std::{
    ffi::OsStr,
    os::windows::ffi::OsStrExt as _,
    path::Path,
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    thread::{self, JoinHandle},
    time::Duration,
};
use windows::{
    Win32::{
        System::Com::{
            CLSCTX_ALL, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
        },
        UI::{
            Shell::{
                FOF_NOCONFIRMATION, FOF_NOCONFIRMMKDIR, FOF_NOERRORUI, FOF_SILENT,
                FOFX_RECYCLEONDELETE, FileOperation, IFileOperation, IShellItem,
                SHCreateItemFromParsingName,
            },
            WindowsAndMessaging::{
                DispatchMessageW, MSG, PM_REMOVE, PeekMessageW, TranslateMessage,
            },
        },
    },
    core::PCWSTR,
};
use yazi_gui_engine::Location;
use yazi_gui_platform::{
    DeleteCapability, LocalShellCapability, LocationCapabilities, OperationCapabilities,
    PlatformExecutionError, PlatformOperation, PlatformOperationExecutor,
};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const PUMP_INTERVAL: Duration = Duration::from_millis(16);

enum Request {
    Execute(PlatformOperation, Sender<Result<()>>),
    Shutdown,
}

/// The only owner of Shell `IFileOperation` instances in the production
/// workspace. The UI and bridge cannot obtain a COM interface from it.
pub struct WindowsShellExecutor {
    requests: Sender<Request>,
    worker: Option<JoinHandle<()>>,
}

impl WindowsShellExecutor {
    pub fn start() -> Result<Self> {
        let (requests, receiver) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        let worker = thread::Builder::new()
            .name("yazi-windows-shell-executor".into())
            .spawn(move || sta_main(receiver, ready_tx))?;
        ready_rx
            .recv_timeout(REQUEST_TIMEOUT)
            .context("Windows Shell STA did not start")??;
        Ok(Self {
            requests,
            worker: Some(worker),
        })
    }

    fn execute_inner(&self, operation: PlatformOperation) -> Result<()> {
        validate_operation(&operation)?;
        let (reply_tx, reply_rx) = mpsc::channel();
        self.requests.send(Request::Execute(operation, reply_tx))?;
        reply_rx
            .recv_timeout(REQUEST_TIMEOUT)
            .context("Windows Shell operation timed out")?
    }

    pub fn shutdown(mut self) -> Result<()> {
        self.stop()
    }

    fn stop(&mut self) -> Result<()> {
        if let Some(worker) = self.worker.take() {
            let _ = self.requests.send(Request::Shutdown);
            worker
                .join()
                .map_err(|_| anyhow::anyhow!("Windows Shell STA panicked"))?;
        }
        Ok(())
    }
}

impl PlatformOperationExecutor for WindowsShellExecutor {
    fn execute(&self, operation: PlatformOperation) -> Result<(), PlatformExecutionError> {
        self.execute_inner(operation)
            .map_err(|error| PlatformExecutionError(format!("{error:#}")))
    }
}

impl Drop for WindowsShellExecutor {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

impl LocationCapabilities for WindowsShellExecutor {
    fn delete_capability(&self, location: &Location) -> DeleteCapability {
        if location.file_path().is_ok() {
            DeleteCapability::Recycle {
                restore: true,
                empty: true,
            }
        } else {
            DeleteCapability::Unsupported {
                reason: "Windows Shell only owns file:// locations".into(),
            }
        }
    }
}

impl OperationCapabilities for WindowsShellExecutor {
    fn local_shell_capability(&self, location: &Location) -> LocalShellCapability {
        if location.file_path().is_ok() {
            LocalShellCapability::Available
        } else {
            LocalShellCapability::Unavailable
        }
    }
}

fn sta_main(requests: Receiver<Request>, ready: mpsc::SyncSender<Result<()>>) {
    let initialized = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    if let Err(error) = initialized.ok() {
        let _ = ready.send(Err(error.into()));
        return;
    }
    let _ = ready.send(Ok(()));
    loop {
        pump_messages();
        match requests.recv_timeout(PUMP_INTERVAL) {
            Ok(Request::Execute(operation, reply)) => {
                let _ = reply.send(execute_sta(operation));
            }
            Ok(Request::Shutdown) | Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
    unsafe { CoUninitialize() };
}

fn validate_operation(operation: &PlatformOperation) -> Result<()> {
    let locations: Vec<&Location> = match operation {
        PlatformOperation::Copy {
            sources,
            destination,
        }
        | PlatformOperation::Move {
            sources,
            destination,
        } => sources.iter().chain(std::iter::once(destination)).collect(),
        PlatformOperation::Rename {
            source,
            destination,
        } => vec![source, destination],
        PlatformOperation::Recycle { sources } => sources.iter().collect(),
    };
    for location in locations {
        location
            .file_path()
            .map_err(|error| anyhow::anyhow!(error))?;
    }
    match operation {
        PlatformOperation::Copy { sources, .. }
        | PlatformOperation::Move { sources, .. }
        | PlatformOperation::Recycle { sources }
            if sources.is_empty() =>
        {
            bail!("Windows Shell operation requires at least one source");
        }
        _ => {}
    }
    if let PlatformOperation::Rename { destination, .. } = operation {
        let name = destination
            .file_path()?
            .file_name()
            .map(|value| value.to_os_string());
        if name.is_none_or(|value| value.is_empty() || Path::new(&value).components().count() != 1)
        {
            bail!("rename destination must end with one non-empty file name");
        }
    }
    Ok(())
}

fn execute_sta(operation: PlatformOperation) -> Result<()> {
    match operation {
        PlatformOperation::Copy {
            sources,
            destination,
        } => queue_copy_or_move(sources, destination, false),
        PlatformOperation::Move {
            sources,
            destination,
        } => queue_copy_or_move(sources, destination, true),
        PlatformOperation::Rename {
            source,
            destination,
        } => {
            let source = shell_item(&source.file_path()?)?;
            let name = destination
                .file_path()?
                .file_name()
                .context("rename destination has no file name")?
                .to_os_string();
            let name = wide_null(name);
            perform(FOF_NOCONFIRMATION | FOF_NOERRORUI, |operation| {
                unsafe { operation.RenameItem(&source, PCWSTR(name.as_ptr()), None) }
                    .context("queue IFileOperation rename")
            })
        }
        PlatformOperation::Recycle { sources } => perform(
            FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOFX_RECYCLEONDELETE,
            |operation| {
                for source in sources {
                    let source = shell_item(&source.file_path()?)?;
                    unsafe { operation.DeleteItem(&source, None)? };
                }
                Ok(())
            },
        ),
    }
}

fn queue_copy_or_move(
    sources: Vec<Location>,
    destination: Location,
    move_item: bool,
) -> Result<()> {
    let destination_path = destination.file_path()?;
    let destination = shell_item(&destination_path).with_context(|| {
        format!(
            "create destination Shell item {}",
            destination_path.display()
        )
    })?;
    perform(
        FOF_NOCONFIRMATION | FOF_NOCONFIRMMKDIR | FOF_NOERRORUI,
        |operation| {
            for source in sources {
                let source_path = source.file_path()?;
                let source = shell_item(&source_path).with_context(|| {
                    format!("create source Shell item {}", source_path.display())
                })?;
                unsafe {
                    if move_item {
                        operation.MoveItem(&source, &destination, None, None)?;
                    } else {
                        operation.CopyItem(&source, &destination, None, None)?;
                    }
                }
            }
            Ok(())
        },
    )
    .with_context(|| {
        format!(
            "queue {} items to {}",
            if move_item { "move" } else { "copy" },
            destination_path.display()
        )
    })
}

fn perform(
    flags: windows::Win32::UI::Shell::FILEOPERATION_FLAGS,
    queue: impl FnOnce(&IFileOperation) -> Result<()>,
) -> Result<()> {
    unsafe {
        let operation: IFileOperation =
            CoCreateInstance(&FileOperation, None, CLSCTX_ALL).context("create IFileOperation")?;
        operation
            .SetOperationFlags(flags)
            .context("set IFileOperation flags")?;
        queue(&operation)?;
        operation
            .PerformOperations()
            .context("perform IFileOperation queue")?;
        if operation
            .GetAnyOperationsAborted()
            .context("query IFileOperation abort state")?
            .as_bool()
        {
            bail!("Windows Shell operation was aborted");
        }
    }
    Ok(())
}

fn shell_item(path: &Path) -> Result<IShellItem> {
    // Do not use `canonicalize`: it may produce an extended `\\?\\` path which
    // `SHCreateItemFromParsingName` rejects for normal filesystem items.
    let wide = wide_null(path.as_os_str());
    Ok(unsafe { SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None) }?)
}

fn wide_null(value: impl AsRef<OsStr>) -> Vec<u16> {
    value.as_ref().encode_wide().chain(Some(0)).collect()
}

fn pump_messages() {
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
    use super::*;

    #[test]
    fn shell_executor_copy_move_and_rename_run_on_its_sta() {
        let root = std::env::temp_dir().join(format!("yazi-shell-executor-{}", std::process::id()));
        let source_dir = root.join("source");
        let destination_dir = root.join("destination");
        std::fs::create_dir_all(&source_dir).expect("source fixture");
        std::fs::create_dir_all(&destination_dir).expect("destination fixture");
        let source = source_dir.join("source.txt");
        let second_source = source_dir.join("second.txt");
        std::fs::write(&source, "fixture").expect("write fixture");
        std::fs::write(&second_source, "second fixture").expect("write second fixture");
        let executor = WindowsShellExecutor::start().expect("start STA");
        executor
            .execute_inner(PlatformOperation::Copy {
                sources: vec![
                    Location::file(source.to_string_lossy()).expect("source"),
                    Location::file(second_source.to_string_lossy()).expect("second source"),
                ],
                destination: Location::file(destination_dir.to_string_lossy())
                    .expect("destination"),
            })
            .expect("copy");
        let copied = destination_dir.join("source.txt");
        assert!(destination_dir.join("second.txt").exists());
        executor
            .execute_inner(PlatformOperation::Rename {
                source: Location::file(copied.to_string_lossy()).expect("copy"),
                destination: Location::file(destination_dir.join("renamed.txt").to_string_lossy())
                    .expect("rename target"),
            })
            .expect("rename");
        let renamed = destination_dir.join("renamed.txt");
        executor
            .execute_inner(PlatformOperation::Move {
                sources: vec![Location::file(renamed.to_string_lossy()).expect("rename")],
                destination: Location::file(source_dir.to_string_lossy()).expect("source dir"),
            })
            .expect("move");
        assert!(source_dir.join("renamed.txt").exists());
        executor.shutdown().expect("shutdown STA");
        std::fs::remove_dir_all(root).expect("remove fixture");
    }

    #[test]
    fn executor_rejects_non_file_locations_before_the_sta_request() {
        let executor = WindowsShellExecutor::start().expect("start STA");
        let result = executor.execute_inner(PlatformOperation::Recycle {
            sources: vec![Location::parse("remote://host/item").expect("remote")],
        });
        assert!(result.is_err());
        executor.shutdown().expect("shutdown STA");
    }

    #[test]
    fn executor_rejects_empty_batch_before_the_sta_request() {
        let executor = WindowsShellExecutor::start().expect("start STA");
        let result = executor.execute_inner(PlatformOperation::Recycle { sources: vec![] });
        assert!(result.is_err());
        executor.shutdown().expect("shutdown STA");
    }
}
