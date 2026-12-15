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
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError},
    thread::{self, JoinHandle},
    time::Duration,
};
use windows::{
    Win32::{
        Foundation::{CloseHandle, ERROR_IO_PENDING, ERROR_NOTIFY_ENUM_DIR, WAIT_OBJECT_0},
        Storage::FileSystem::{
            CreateFileW, CreateSymbolicLinkW, FILE_ACTION_ADDED, FILE_ACTION_MODIFIED,
            FILE_ACTION_REMOVED, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OVERLAPPED,
            FILE_LIST_DIRECTORY, FILE_NOTIFY_CHANGE_DIR_NAME, FILE_NOTIFY_CHANGE_FILE_NAME,
            FILE_NOTIFY_CHANGE_LAST_WRITE, FILE_NOTIFY_INFORMATION, FILE_SHARE_DELETE,
            FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING, ReadDirectoryChangesW,
            SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE, SYMBOLIC_LINK_FLAG_DIRECTORY,
        },
        System::Com::{
            CLSCTX_ALL, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
        },
        System::{
            IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED},
            Threading::{CreateEventW, ResetEvent, WaitForSingleObject},
        },
        UI::{
            Shell::{
                FOF_NOCONFIRMATION, FOF_NOCONFIRMMKDIR, FOF_NOERRORUI, FOF_RENAMEONCOLLISION,
                FOF_SILENT, FOFX_RECYCLEONDELETE, FileOperation, IFileOperation, IShellItem,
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
    DeleteCapability, DirectoryWatchFactory, DirectoryWatcher, LocalShellCapability,
    LocationCapabilities, OperationCapabilities, PlatformExecutionError, PlatformOperation,
    PlatformOperationExecutor, PlatformWatchEvent, PlatformWatchKind,
};

mod clipboard_os;
mod explorer_drag;
pub use clipboard_os::{
    clipboard_get_hdrop, clipboard_set_hdrop, locations_to_paths, paths_to_locations,
};
pub use explorer_drag::drag_location_to_explorer;

/// Opens a local `file://` location with the Windows shell default handler.
pub fn shell_open_location(location: &Location) -> anyhow::Result<()> {
    let path = location.file_path()?;
    let status = std::process::Command::new("cmd")
        .arg("/C")
        .arg("start")
        .arg("")
        .arg(path.as_os_str())
        .status()
        .context("spawn shell open")?;
    if status.success() {
        Ok(())
    } else {
        anyhow::bail!("shell open exited with {status}");
    }
}

/// Opens the Windows Recycle Bin folder in Explorer (restore UI lives there).
pub fn shell_open_recycle_bin() -> anyhow::Result<()> {
    let status = std::process::Command::new("explorer")
        .arg("shell:RecycleBinFolder")
        .status()
        .context("open Recycle Bin")?;
    if status.success() {
        Ok(())
    } else {
        anyhow::bail!("explorer Recycle Bin exited with {status}");
    }
}

const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const OPERATION_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const PUMP_INTERVAL: Duration = Duration::from_millis(16);
const WATCH_BUFFER_BYTES: usize = 64 * 1024;
const WATCH_POLL_INTERVAL: u32 = 50;
const FILE_NOTIFY_HEADER_BYTES: usize = 12;

/// A worker-owned, non-recursive local directory watcher. It sends only
/// platform DTOs; no native handle can escape to bridge/UI code.
pub struct WindowsDirectoryWatcher {
    stop: Sender<()>,
    worker: Option<JoinHandle<()>>,
    events: Receiver<PlatformWatchEvent>,
}

impl WindowsDirectoryWatcher {
    pub fn start(directory: Location) -> Result<Self> {
        let directory = directory.file_path()?;
        let (stop, stop_rx) = mpsc::channel();
        let (events, event_rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        let worker = thread::Builder::new()
            .name("yazi-windows-directory-watcher".into())
            .spawn(move || watch_directory(directory, stop_rx, events, ready_tx))?;
        ready_rx
            .recv_timeout(REQUEST_TIMEOUT)
            .context("Windows directory watcher did not become ready")??;
        Ok(Self {
            stop,
            worker: Some(worker),
            events: event_rx,
        })
    }

    pub fn stop(mut self) -> Result<()> {
        self.stop_inner()
    }

    fn stop_inner(&mut self) -> Result<()> {
        if let Some(worker) = self.worker.take() {
            let _ = self.stop.send(());
            worker
                .join()
                .map_err(|_| anyhow::anyhow!("Windows directory watcher panicked"))?;
        }
        Ok(())
    }
}

impl DirectoryWatcher for WindowsDirectoryWatcher {
    fn events(&self) -> &Receiver<PlatformWatchEvent> {
        &self.events
    }

    fn stop(self: Box<Self>) -> Result<(), PlatformExecutionError> {
        (*self)
            .stop()
            .map_err(|error| PlatformExecutionError(error.to_string()))
    }
}

#[derive(Default)]
pub struct WindowsDirectoryWatchFactory;

impl DirectoryWatchFactory for WindowsDirectoryWatchFactory {
    fn watch(
        &self,
        directory: Location,
    ) -> Result<Box<dyn DirectoryWatcher>, PlatformExecutionError> {
        WindowsDirectoryWatcher::start(directory)
            .map(|watcher| Box::new(watcher) as Box<dyn DirectoryWatcher>)
            .map_err(|error| PlatformExecutionError(error.to_string()))
    }
}

impl Drop for WindowsDirectoryWatcher {
    fn drop(&mut self) {
        let _ = self.stop_inner();
    }
}

fn watch_directory(
    directory: std::path::PathBuf,
    stop: Receiver<()>,
    events: Sender<PlatformWatchEvent>,
    ready: mpsc::SyncSender<Result<()>>,
) {
    let root = match Location::file(directory.to_string_lossy()) {
        Ok(location) => location,
        Err(error) => {
            let _ = ready.send(Err(anyhow::anyhow!(error.to_string())));
            let _ = events.send(PlatformWatchEvent::RefreshRequired {
                revision: 1,
                reason: format!("watch directory is not a local location: {error}"),
            });
            return;
        }
    };
    let wide = wide_null(directory.as_os_str());
    let handle = match unsafe {
        CreateFileW(
            PCWSTR(wide.as_ptr()),
            FILE_LIST_DIRECTORY.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED,
            None,
        )
    } {
        Ok(handle) => handle,
        Err(error) => {
            let _ = ready.send(Err(anyhow::anyhow!(error.to_string())));
            let _ = events.send(PlatformWatchEvent::RefreshRequired {
                revision: 1,
                reason: format!("open directory watcher: {error}"),
            });
            return;
        }
    };
    let completion = match unsafe { CreateEventW(None, true, false, None) } {
        Ok(event) => event,
        Err(error) => {
            let _ = unsafe { CloseHandle(handle) };
            let _ = ready.send(Err(anyhow::anyhow!(error.to_string())));
            let _ = events.send(PlatformWatchEvent::RefreshRequired {
                revision: 1,
                reason: format!("create watcher completion event: {error}"),
            });
            return;
        }
    };
    let mut revision = 0;
    let mut ready = Some(ready);
    let mut buffer = vec![0_u8; WATCH_BUFFER_BYTES];
    loop {
        let _ = unsafe { ResetEvent(completion) };
        let mut overlapped = OVERLAPPED {
            hEvent: completion,
            ..Default::default()
        };
        let pending = unsafe {
            ReadDirectoryChangesW(
                handle,
                buffer.as_mut_ptr().cast(),
                buffer.len() as u32,
                false,
                FILE_NOTIFY_CHANGE_FILE_NAME
                    | FILE_NOTIFY_CHANGE_DIR_NAME
                    | FILE_NOTIFY_CHANGE_LAST_WRITE,
                None,
                Some(&mut overlapped),
                None,
            )
        };
        if let Err(error) = pending
            && error.code() != ERROR_IO_PENDING.to_hresult()
        {
            revision += 1;
            let _ = events.send(PlatformWatchEvent::RefreshRequired {
                revision,
                reason: format!("request directory notification: {error}"),
            });
            break;
        }
        if let Some(ready) = ready.take() {
            let _ = ready.send(Ok(()));
        }
        let mut cancelled = false;
        loop {
            match stop.try_recv() {
                Ok(()) | Err(TryRecvError::Disconnected) => {
                    // CancelIoEx is asynchronous: we MUST wait for the IRP to
                    // finish via GetOverlappedResult(..., true) before dropping
                    // `overlapped` (stack) and `buffer` (heap) to prevent kernel UAF.
                    let _ = unsafe { CancelIoEx(handle, Some(&overlapped)) };
                    let mut drained = 0u32;
                    let _ = unsafe { GetOverlappedResult(handle, &overlapped, &mut drained, true) };
                    cancelled = true;
                    break;
                }
                Err(TryRecvError::Empty) => {}
            }
            if unsafe { WaitForSingleObject(completion, WATCH_POLL_INTERVAL) } == WAIT_OBJECT_0 {
                break;
            }
        }
        if cancelled {
            break;
        }
        let mut bytes = 0;
        if let Err(error) = unsafe { GetOverlappedResult(handle, &overlapped, &mut bytes, false) } {
            revision += 1;
            let _ = events.send(PlatformWatchEvent::RefreshRequired {
                revision,
                reason: format!("read directory notification: {error}"),
            });
            if error.code() == ERROR_NOTIFY_ENUM_DIR.to_hresult() {
                continue;
            }
            break;
        }
        revision += 1;
        if bytes == 0 {
            let _ = events.send(PlatformWatchEvent::RefreshRequired {
                revision,
                reason: "directory notification buffer overflow".into(),
            });
            continue;
        }
        let byte_len = (bytes as usize).min(buffer.len());
        for event in parse_notify_buffer(&root, &buffer[..byte_len], revision) {
            let _ = events.send(event);
        }
    }
    let _ = unsafe { CloseHandle(completion) };
    let _ = unsafe { CloseHandle(handle) };
}

fn parse_notify_buffer(root: &Location, buffer: &[u8], revision: u64) -> Vec<PlatformWatchEvent> {
    let mut events = Vec::new();
    let mut offset = 0_usize;
    while offset < buffer.len() {
        if buffer.len().saturating_sub(offset) < FILE_NOTIFY_HEADER_BYTES {
            events.push(PlatformWatchEvent::RefreshRequired {
                revision,
                reason: "truncated directory notification header".into(),
            });
            break;
        }
        let info = unsafe {
            std::ptr::read_unaligned(buffer[offset..].as_ptr().cast::<FILE_NOTIFY_INFORMATION>())
        };
        let name_length = info.FileNameLength as usize;
        let name_start = offset + FILE_NOTIFY_HEADER_BYTES;
        let name_end = name_start.saturating_add(name_length);
        let kind = match info.Action {
            FILE_ACTION_ADDED => Some(PlatformWatchKind::Created),
            FILE_ACTION_REMOVED => Some(PlatformWatchKind::Removed),
            FILE_ACTION_MODIFIED => Some(PlatformWatchKind::Modified),
            _ => None,
        };
        if let Some(kind) = kind {
            if !name_length.is_multiple_of(2) || name_end > buffer.len() {
                events.push(PlatformWatchEvent::RefreshRequired {
                    revision,
                    reason: "malformed directory notification name".into(),
                });
            } else {
                let units = unsafe {
                    std::slice::from_raw_parts(
                        buffer[name_start..name_end].as_ptr().cast(),
                        name_length / 2,
                    )
                };
                match String::from_utf16(units).ok().and_then(|name| {
                    Location::parse(format!("{}/{}", root.as_str(), name.replace('\\', "/"))).ok()
                }) {
                    Some(location) => events.push(PlatformWatchEvent::Changed {
                        location,
                        kind,
                        revision,
                    }),
                    None => events.push(PlatformWatchEvent::RefreshRequired {
                        revision,
                        reason: "directory notification has an invalid name".into(),
                    }),
                }
            }
        } else {
            events.push(PlatformWatchEvent::RefreshRequired {
                revision,
                reason: "unrecognized directory notification".into(),
            });
        }
        let next = info.NextEntryOffset as usize;
        if next == 0 {
            break;
        }
        if next < FILE_NOTIFY_HEADER_BYTES || offset.saturating_add(next) > buffer.len() {
            events.push(PlatformWatchEvent::RefreshRequired {
                revision,
                reason: "malformed directory notification offset".into(),
            });
            break;
        }
        offset = offset.saturating_add(next);
    }
    events
}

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
            .recv_timeout(OPERATION_TIMEOUT)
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
                let outcome = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    execute_sta(operation)
                })) {
                    Ok(res) => res,
                    Err(payload) => {
                        let msg = payload
                            .downcast_ref::<&str>()
                            .copied()
                            .or_else(|| payload.downcast_ref::<String>().map(String::as_str))
                            .unwrap_or("non-string panic");
                        Err(anyhow::anyhow!("Windows Shell STA panicked: {msg}"))
                    }
                };
                let _ = reply.send(outcome);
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
        }
        | PlatformOperation::HardLink {
            source,
            destination,
        }
        | PlatformOperation::Symlink {
            source,
            destination,
        } => vec![source, destination],
        PlatformOperation::Recycle { sources }
        | PlatformOperation::DeletePermanently { sources } => sources.iter().collect(),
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
        | PlatformOperation::DeletePermanently { sources }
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
            perform(
                FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT,
                |operation| {
                    unsafe { operation.RenameItem(&source, PCWSTR(name.as_ptr()), None) }
                        .context("queue IFileOperation rename")
                },
            )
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
        PlatformOperation::DeletePermanently { sources } => perform(
            FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT,
            |operation| {
                for source in sources {
                    let source = shell_item(&source.file_path()?)?;
                    unsafe { operation.DeleteItem(&source, None)? };
                }
                Ok(())
            },
        ),
        PlatformOperation::HardLink {
            source,
            destination,
        } => {
            let source = source.file_path()?;
            let destination = destination.file_path()?;
            std::fs::hard_link(&source, &destination).with_context(|| {
                format!(
                    "create hard link {} -> {}",
                    destination.display(),
                    source.display()
                )
            })
        }
        PlatformOperation::Symlink {
            source,
            destination,
        } => {
            let source = source.file_path()?;
            let destination = destination.file_path()?;
            create_symbolic_link(&source, &destination)
        }
    }
}

fn create_symbolic_link(source: &Path, destination: &Path) -> Result<()> {
    let dest_w = wide_null(destination.as_os_str());
    let src_w = wide_null(source.as_os_str());
    let mut flags = SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE;
    if source.is_dir() {
        flags |= SYMBOLIC_LINK_FLAG_DIRECTORY;
    }
    // CreateSymbolicLinkW returns a BOOLEAN; false means failure (check GetLastError).
    let ok = unsafe { CreateSymbolicLinkW(PCWSTR(dest_w.as_ptr()), PCWSTR(src_w.as_ptr()), flags) };
    if ok {
        return Ok(());
    }
    let err = std::io::Error::last_os_error();
    // Privilege missing (1314): tell the user how to enable Developer Mode.
    if err.raw_os_error() == Some(1314) {
        bail!(
            "Creating symlinks requires privilege. Enable Developer Mode in Windows Settings → System → For developers and retry, or run as administrator. Target {} -> source {}",
            destination.display(),
            source.display()
        );
    }
    Err(err).with_context(|| {
        format!(
            "create symbolic link {} -> {}",
            destination.display(),
            source.display()
        )
    })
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
        FOF_NOCONFIRMATION
            | FOF_NOCONFIRMMKDIR
            | FOF_NOERRORUI
            | FOF_RENAMEONCOLLISION
            | FOF_SILENT,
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

    fn notification(action: u32, name: &str, next: u32) -> Vec<u8> {
        let name = name.encode_utf16().collect::<Vec<_>>();
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&next.to_ne_bytes());
        bytes.extend_from_slice(&action.to_ne_bytes());
        bytes.extend_from_slice(&((name.len() * 2) as u32).to_ne_bytes());
        for unit in name {
            bytes.extend_from_slice(&unit.to_ne_bytes());
        }
        bytes
    }

    #[test]
    fn watcher_parser_normalizes_child_locations_and_unknown_actions_refresh() {
        let root = Location::file("C:/folder").expect("root");
        let events = parse_notify_buffer(&root, &notification(1, "child\\file.txt", 0), 4);
        assert!(matches!(
            events.as_slice(),
            [PlatformWatchEvent::Changed { location, kind: PlatformWatchKind::Created, revision: 4 }]
                if location.as_str() == "file://C:/folder/child/file.txt"
        ));
        let events = parse_notify_buffer(&root, &notification(99, "ignored.txt", 0), 5);
        assert!(matches!(
            events.as_slice(),
            [PlatformWatchEvent::RefreshRequired { revision: 5, .. }]
        ));
        let events = parse_notify_buffer(&root, &[0, 0, 0], 6);
        assert!(matches!(
            events.as_slice(),
            [PlatformWatchEvent::RefreshRequired { revision: 6, .. }]
        ));
    }

    #[test]
    fn watcher_stops_without_waiting_for_a_filesystem_change() {
        let root =
            std::env::temp_dir().join(format!("yazi-directory-watcher-{}", std::process::id()));
        std::fs::create_dir_all(&root).expect("watch fixture");
        let watcher = WindowsDirectoryWatcher::start(
            Location::file(root.to_string_lossy()).expect("watch location"),
        )
        .expect("start watcher");
        watcher.stop().expect("stop watcher");
        std::fs::remove_dir_all(root).expect("remove fixture");
    }

    #[test]
    fn watcher_emits_a_created_child_for_a_real_directory_change() {
        let root =
            std::env::temp_dir().join(format!("yazi-directory-events-{}", std::process::id()));
        std::fs::create_dir_all(&root).expect("watch fixture");
        let watcher = WindowsDirectoryWatcher::start(
            Location::file(root.to_string_lossy()).expect("watch location"),
        )
        .expect("start watcher");
        let child = root.join("created.txt");
        std::fs::write(&child, "fixture").expect("create watched file");
        let expected = Location::file(child.to_string_lossy()).expect("child location");
        let found = (0..4).filter_map(|_| watcher.events().recv_timeout(Duration::from_secs(1)).ok()).any(|event| {
            matches!(event, PlatformWatchEvent::Changed { location, kind: PlatformWatchKind::Created, .. } if location == expected)
        });
        watcher.stop().expect("stop watcher");
        std::fs::remove_dir_all(root).expect("remove fixture");
        assert!(found, "watcher must report the created child");
    }

    #[test]
    fn watcher_emits_a_removed_child_without_a_multi_second_delay() {
        let root =
            std::env::temp_dir().join(format!("yazi-directory-removals-{}", std::process::id()));
        std::fs::create_dir_all(&root).expect("watch fixture");
        let child = root.join("removed.txt");
        std::fs::write(&child, "fixture").expect("create watched file");
        let watcher = WindowsDirectoryWatcher::start(
            Location::file(root.to_string_lossy()).expect("watch location"),
        )
        .expect("start watcher");
        std::fs::remove_file(&child).expect("remove watched file");
        let expected = Location::file(child.to_string_lossy()).expect("child location");
        let started = std::time::Instant::now();
        let found = watcher
            .events()
            .recv_timeout(Duration::from_secs(1))
            .is_ok_and(|event| {
                matches!(event, PlatformWatchEvent::Changed { location, kind: PlatformWatchKind::Removed, .. } if location == expected)
            });
        watcher.stop().expect("stop watcher");
        std::fs::remove_dir_all(root).expect("remove fixture");
        assert!(
            found,
            "watcher must report the removed child within one second"
        );
        assert!(started.elapsed() < Duration::from_secs(1));
    }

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

    #[test]
    fn watcher_rapid_cancel_during_active_writes_never_crashes() {
        let root =
            std::env::temp_dir().join(format!("yazi-directory-cancel-uaf-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("watch fixture");
        let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let writer_done = std::sync::Arc::clone(&done);
        let writer_root = root.clone();
        let writer = std::thread::spawn(move || {
            let mut i = 0u64;
            while !writer_done.load(std::sync::atomic::Ordering::Relaxed) {
                let p = writer_root.join(format!("f-{}.tmp", i % 16));
                let _ = std::fs::write(&p, b"burst");
                let _ = std::fs::remove_file(&p);
                i = i.wrapping_add(1);
            }
        });
        let loc = Location::file(root.to_string_lossy()).expect("watch location");
        for _ in 0..40 {
            let watcher = WindowsDirectoryWatcher::start(loc.clone()).expect("start watcher");
            std::thread::sleep(Duration::from_millis(2));
            watcher.stop().expect("stop watcher cleanly");
        }
        done.store(true, std::sync::atomic::Ordering::Relaxed);
        writer.join().expect("writer thread");
        let _ = std::fs::remove_dir_all(&root);
    }
}
