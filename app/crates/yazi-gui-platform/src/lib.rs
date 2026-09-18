//! Pure platform interfaces. Windows COM types never cross this boundary.

use std::sync::mpsc::Receiver;
use yazi_gui_engine::Location;

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DeleteCapability {
    Recycle { restore: bool, empty: bool },
    Permanent { supported: bool },
    Unsupported { reason: String },
}

pub trait LocationCapabilities: Send + Sync {
    fn delete_capability(&self, location: &Location) -> DeleteCapability;
}

/// Platform-level routing facts. This remains data-only so neither COM nor a
/// platform executor leaks into the engine/application boundary.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LocalShellCapability {
    Available,
    Unavailable,
}

pub trait OperationCapabilities: LocationCapabilities {
    fn local_shell_capability(&self, location: &Location) -> LocalShellCapability;
}

/// A platform-bound operation expressed entirely with bridge-safe DTOs.
/// Implementors must not receive UI entities, COM pointers or filesystem paths.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PlatformOperation {
    Copy {
        sources: Vec<Location>,
        destination: Location,
    },
    Move {
        sources: Vec<Location>,
        destination: Location,
    },
    Rename {
        source: Location,
        destination: Location,
    },
    Recycle {
        sources: Vec<Location>,
    },
    DeletePermanently {
        sources: Vec<Location>,
    },
    HardLink {
        source: Location,
        destination: Location,
    },
    Symlink {
        source: Location,
        destination: Location,
    },
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlatformExecutionError(pub String);

pub trait PlatformOperationExecutor: Send + Sync {
    fn execute(&self, operation: PlatformOperation) -> Result<(), PlatformExecutionError>;
}

/// Data-only directory notification boundary. Platform watchers never expose
/// native handles or callbacks to the bridge/UI.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PlatformWatchEvent {
    Changed {
        location: Location,
        kind: PlatformWatchKind,
        revision: u64,
    },
    RefreshRequired {
        revision: u64,
        reason: String,
    },
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PlatformWatchKind {
    Created,
    Modified,
    Removed,
}

/// Platform lifecycle owner for one local directory notification stream. A
/// desktop tab keeps only this data boundary and never a native watcher handle.
pub trait DirectoryWatcher: Send {
    fn events(&self) -> &Receiver<PlatformWatchEvent>;
    fn stop(self: Box<Self>) -> Result<(), PlatformExecutionError>;
}

pub trait DirectoryWatchFactory: Send + Sync {
    fn watch(
        &self,
        directory: Location,
    ) -> Result<Box<dyn DirectoryWatcher>, PlatformExecutionError>;
}
