//! Application-facing DTO bridge. It owns request generations and rejects
//! stale/cancelled provider events before any UI reducer can observe them.

use std::{
    collections::{BTreeMap, BTreeSet},
    io::{BufRead, BufReader},
    process::{Child, Command, Stdio},
    sync::Arc,
};
use yazi_gui_engine::{
    CancellationToken, Entry, FileEngine, ListEvent, ListRequest, Location, LocationRevision,
    RequestId,
};
use yazi_gui_platform::{
    DeleteCapability, DirectoryWatchFactory, DirectoryWatcher, LocalShellCapability,
    LocationCapabilities, OperationCapabilities, PlatformOperation, PlatformOperationExecutor,
    PlatformWatchEvent, PlatformWatchKind,
};

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum OperationKind {
    Copy,
    Move,
    Delete,
    PermanentDelete,
    Rename,
    HardLink,
    Symlink,
}

/// What the executor can actually guarantee after a cancel request. UI uses
/// this to describe cancellation honestly instead of always claiming an
/// immediate stop.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CancellationPolicy {
    Immediate,
    AfterCurrentItem,
    NotSupported,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ConflictResolution {
    Replace,
    Skip,
    RenameNew,
    Cancel,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Confirmation {
    NotRequired,
    Required,
    Confirmed,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ExecutorKind {
    WindowsShell,
    YaziVfs,
    Plugin,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OperationPlan {
    pub id: PlanId,
    pub kind: OperationKind,
    pub sources: Vec<Location>,
    pub destination: Option<Location>,
    pub executor: ExecutorKind,
    pub delete_capability: Option<DeleteCapability>,
    pub cancellation: CancellationPolicy,
    pub confirmation: Confirmation,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash)]
pub struct PlanId(pub u64);

pub trait OperationDispatcher: Send + Sync {
    fn dispatch(&self, plan: OperationPlan) -> Result<u64, DispatchError>;
}

/// Provider-side write boundary for plans routed to Yazi/VFS. The provider
/// receives the immutable, already-routed plan and returns only a data error;
/// it cannot invoke the Windows Shell path or mutate UI state.
pub trait VfsOperationExecutor: Send + Sync {
    fn execute(&self, plan: &OperationPlan) -> Result<(), VfsExecutionError>;
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VfsExecutionError(pub String);

/// Plugin-provider write boundary. Plugin execution is deliberately separate
/// from VFS execution so a provider cannot be silently treated as a generic
/// remote filesystem while still sharing the normalized task lifecycle.
pub trait PluginOperationExecutor: Send + Sync {
    fn execute(&self, plan: &OperationPlan) -> Result<(), PluginExecutionError>;
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PluginExecutionError(pub String);

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DispatchError {
    EmptySources,
    DeleteCapabilityRequired,
    UnsupportedDelete(String),
    PermanentDeleteRequiresConfirmation,
    DuplicatePlan,
    InvalidOperation(String),
}

/// Resolves an immutable plan exactly once. Executors receive no UI state and
/// return only the task identity used by the normalized event stream.
pub struct DispatchRouter {
    capabilities: Arc<dyn OperationCapabilities>,
    dispatched: BTreeSet<PlanId>,
    next_plan: u64,
    next_task: u64,
}

impl DispatchRouter {
    pub fn new(capabilities: Arc<dyn OperationCapabilities>) -> Self {
        Self {
            capabilities,
            dispatched: BTreeSet::new(),
            next_plan: 1,
            next_task: 1,
        }
    }

    pub fn plan(
        &mut self,
        kind: OperationKind,
        sources: Vec<Location>,
        destination: Option<Location>,
    ) -> Result<OperationPlan, DispatchError> {
        let source = sources.first().ok_or(DispatchError::EmptySources)?;
        let is_local = is_file_location(source);
        // ADR 0077: a local→remote Copy/Move belongs to the remote (VFS)
        // executor; the Shell only ever sees file:// on both sides.
        let remote_bound_transfer = matches!(kind, OperationKind::Copy | OperationKind::Move)
            && destination
                .as_ref()
                .is_some_and(|location| !is_file_location(location));
        let executor = if is_local
            && !remote_bound_transfer
            && self.capabilities.local_shell_capability(source) == LocalShellCapability::Available
        {
            ExecutorKind::WindowsShell
        } else if source.as_str().starts_with("plugin://") {
            ExecutorKind::Plugin
        } else {
            ExecutorKind::YaziVfs
        };
        let delete_capability =
            if matches!(kind, OperationKind::Delete | OperationKind::PermanentDelete) {
                let capability = self.capabilities.delete_capability(source);
                if kind == OperationKind::Delete {
                    require_recycle_delete(&capability)?;
                } else {
                    require_permanent_delete(&capability)?;
                }
                Some(capability)
            } else {
                None
            };
        if matches!(
            kind,
            OperationKind::Copy
                | OperationKind::Move
                | OperationKind::Rename
                | OperationKind::HardLink
                | OperationKind::Symlink
        ) && destination.is_none()
        {
            return Err(DispatchError::InvalidOperation(
                "operation requires a destination".into(),
            ));
        }
        if kind == OperationKind::Rename && sources.len() != 1 {
            return Err(DispatchError::InvalidOperation(
                "rename requires exactly one source".into(),
            ));
        }
        if executor == ExecutorKind::WindowsShell
            && (!sources.iter().all(is_file_location)
                || destination
                    .as_ref()
                    .is_some_and(|location| !is_file_location(location)))
        {
            return Err(DispatchError::InvalidOperation(
                "Windows Shell operations require file:// sources and destination".into(),
            ));
        }
        if matches!(kind, OperationKind::Copy | OperationKind::Move)
            && executor == ExecutorKind::YaziVfs
            && !sources
                .iter()
                .all(|location| is_file_location(location) == is_local)
        {
            return Err(DispatchError::InvalidOperation(
                "sources from different providers must be transferred separately".into(),
            ));
        }
        let cancellation = match executor {
            ExecutorKind::WindowsShell => CancellationPolicy::AfterCurrentItem,
            ExecutorKind::YaziVfs | ExecutorKind::Plugin => CancellationPolicy::Immediate,
        };
        let confirmation = if kind == OperationKind::PermanentDelete {
            Confirmation::Required
        } else {
            Confirmation::NotRequired
        };
        Ok(OperationPlan {
            id: self.allocate_plan_id(),
            kind,
            sources,
            destination,
            executor,
            delete_capability,
            cancellation,
            confirmation,
        })
    }

    pub fn dispatch(&mut self, plan: OperationPlan) -> Result<TaskId, DispatchError> {
        if plan.confirmation == Confirmation::Required {
            return Err(DispatchError::InvalidOperation(
                "operation requires explicit confirmation".into(),
            ));
        }
        if !self.dispatched.insert(plan.id) {
            return Err(DispatchError::DuplicatePlan);
        }
        let task = TaskId(self.next_task);
        self.next_task += 1;
        Ok(task)
    }

    fn allocate_plan_id(&mut self) -> PlanId {
        let id = PlanId(self.next_plan);
        self.next_plan += 1;
        id
    }

    pub fn confirm(&self, mut plan: OperationPlan) -> Result<OperationPlan, DispatchError> {
        if plan.kind != OperationKind::PermanentDelete {
            return Err(DispatchError::InvalidOperation(
                "only permanent delete requires this confirmation".into(),
            ));
        }
        plan.confirmation = Confirmation::Confirmed;
        Ok(plan)
    }

    /// Creates a fresh immutable plan for retry. A dispatched `PlanId` can
    /// never be reused; dangerous permanent-delete retries must obtain a new
    /// confirmation rather than inheriting a stale dialog decision.
    pub fn retry(&mut self, plan: &OperationPlan) -> OperationPlan {
        let mut retry = plan.clone();
        retry.id = self.allocate_plan_id();
        if retry.kind == OperationKind::PermanentDelete {
            retry.confirmation = Confirmation::Required;
        }
        retry
    }

    /// Dispatches a plan that this router has already accepted. The adapter
    /// cannot reroute it: only `WindowsShell` plans are mapped to a platform
    /// request, and the task always gets a complete normalized event sequence.
    pub fn execute_windows_plan(
        &mut self,
        plan: OperationPlan,
        executor: &dyn PlatformOperationExecutor,
    ) -> Result<(TaskId, Vec<NormalizedTaskEvent>), DispatchError> {
        if plan.executor != ExecutorKind::WindowsShell {
            return Err(DispatchError::InvalidOperation(
                "only a WindowsShell plan may enter the Windows executor".into(),
            ));
        }
        let operation = platform_operation(&plan)?;
        let task = self.dispatch(plan)?;
        let mut events = vec![
            NormalizedTaskEvent::Queued { task },
            NormalizedTaskEvent::Running { task },
        ];
        match executor.execute(operation) {
            Ok(()) => events.push(NormalizedTaskEvent::Succeeded { task }),
            Err(error) => events.push(NormalizedTaskEvent::Failed {
                task,
                message: error.0,
            }),
        }
        Ok((task, events))
    }

    pub fn execute_windows_into_task_center(
        &mut self,
        plan: OperationPlan,
        executor: &dyn PlatformOperationExecutor,
        tasks: &mut TaskCenter,
    ) -> Result<ExecutedTask, DispatchError> {
        let (task, events) = self.execute_windows_plan(plan, executor)?;
        task_center_result(tasks, task, events)
    }

    /// Executes one already-routed VFS plan and normalizes the provider result
    /// to the same task lifecycle used by Windows Shell operations.
    pub fn execute_vfs_plan(
        &mut self,
        plan: OperationPlan,
        executor: &dyn VfsOperationExecutor,
    ) -> Result<(TaskId, Vec<NormalizedTaskEvent>), DispatchError> {
        if plan.executor != ExecutorKind::YaziVfs {
            return Err(DispatchError::InvalidOperation(
                "only a YaziVfs plan may enter a VFS executor".into(),
            ));
        }
        let task = self.dispatch(plan.clone())?;
        let mut events = vec![
            NormalizedTaskEvent::Queued { task },
            NormalizedTaskEvent::Running { task },
        ];
        match executor.execute(&plan) {
            Ok(()) => events.push(NormalizedTaskEvent::Succeeded { task }),
            Err(error) => events.push(NormalizedTaskEvent::Failed {
                task,
                message: error.0,
            }),
        }
        Ok((task, events))
    }

    pub fn execute_vfs_into_task_center(
        &mut self,
        plan: OperationPlan,
        executor: &dyn VfsOperationExecutor,
        tasks: &mut TaskCenter,
    ) -> Result<ExecutedTask, DispatchError> {
        let (task, events) = self.execute_vfs_plan(plan, executor)?;
        task_center_result(tasks, task, events)
    }

    /// Executes one already-routed plugin plan. As with VFS, the plugin
    /// receives only the immutable plan and cannot reroute or bypass the
    /// dispatcher.
    pub fn execute_plugin_plan(
        &mut self,
        plan: OperationPlan,
        executor: &dyn PluginOperationExecutor,
    ) -> Result<(TaskId, Vec<NormalizedTaskEvent>), DispatchError> {
        if plan.executor != ExecutorKind::Plugin {
            return Err(DispatchError::InvalidOperation(
                "only a Plugin plan may enter a plugin executor".into(),
            ));
        }
        let task = self.dispatch(plan.clone())?;
        let mut events = vec![
            NormalizedTaskEvent::Queued { task },
            NormalizedTaskEvent::Running { task },
        ];
        match executor.execute(&plan) {
            Ok(()) => events.push(NormalizedTaskEvent::Succeeded { task }),
            Err(error) => events.push(NormalizedTaskEvent::Failed {
                task,
                message: error.0,
            }),
        }
        Ok((task, events))
    }

    pub fn execute_plugin_into_task_center(
        &mut self,
        plan: OperationPlan,
        executor: &dyn PluginOperationExecutor,
        tasks: &mut TaskCenter,
    ) -> Result<ExecutedTask, DispatchError> {
        let (task, events) = self.execute_plugin_plan(plan, executor)?;
        task_center_result(tasks, task, events)
    }
}

fn task_center_result(
    tasks: &mut TaskCenter,
    task: TaskId,
    events: Vec<NormalizedTaskEvent>,
) -> Result<ExecutedTask, DispatchError> {
    if !tasks.apply_all(&events) {
        return Err(DispatchError::InvalidOperation(
            "executor emitted an invalid task event sequence".into(),
        ));
    }
    let snapshot = tasks.snapshot(task).cloned().ok_or_else(|| {
        DispatchError::InvalidOperation("task center lost dispatched task".into())
    })?;
    Ok(ExecutedTask {
        task,
        events,
        snapshot,
    })
}

fn is_file_location(location: &Location) -> bool {
    location.as_str().starts_with("file://")
}

/// Default Delete is recycle-only. A provider which exposes only permanent
/// deletion must use a future explicitly-confirmed plan, never the recycle
/// executor by implication.
fn require_recycle_delete(capability: &DeleteCapability) -> Result<(), DispatchError> {
    match capability {
        DeleteCapability::Recycle { .. } => Ok(()),
        DeleteCapability::Permanent { supported: true } => {
            Err(DispatchError::PermanentDeleteRequiresConfirmation)
        }
        DeleteCapability::Permanent { supported: false } => Err(DispatchError::UnsupportedDelete(
            "provider does not support permanent deletion".into(),
        )),
        DeleteCapability::Unsupported { reason } => {
            Err(DispatchError::UnsupportedDelete(reason.clone()))
        }
    }
}

fn require_permanent_delete(capability: &DeleteCapability) -> Result<(), DispatchError> {
    match capability {
        DeleteCapability::Recycle { .. } | DeleteCapability::Permanent { supported: true } => {
            Ok(())
        }
        DeleteCapability::Permanent { supported: false } => Err(DispatchError::UnsupportedDelete(
            "provider does not support permanent deletion".into(),
        )),
        DeleteCapability::Unsupported { reason } => {
            Err(DispatchError::UnsupportedDelete(reason.clone()))
        }
    }
}

fn platform_operation(plan: &OperationPlan) -> Result<PlatformOperation, DispatchError> {
    let source = || {
        plan.sources
            .first()
            .cloned()
            .ok_or(DispatchError::EmptySources)
    };
    let destination = || {
        plan.destination.clone().ok_or_else(|| {
            DispatchError::InvalidOperation("Windows Shell operation requires a destination".into())
        })
    };
    match plan.kind {
        OperationKind::Copy => Ok(PlatformOperation::Copy {
            sources: plan.sources.clone(),
            destination: destination()?,
        }),
        OperationKind::Move => Ok(PlatformOperation::Move {
            sources: plan.sources.clone(),
            destination: destination()?,
        }),
        OperationKind::Rename => Ok(PlatformOperation::Rename {
            source: source()?,
            destination: destination()?,
        }),
        OperationKind::Delete => Ok(PlatformOperation::Recycle {
            sources: plan.sources.clone(),
        }),
        OperationKind::PermanentDelete => Ok(PlatformOperation::DeletePermanently {
            sources: plan.sources.clone(),
        }),
        OperationKind::HardLink => Ok(PlatformOperation::HardLink {
            source: source()?,
            destination: destination()?,
        }),
        OperationKind::Symlink => Ok(PlatformOperation::Symlink {
            source: source()?,
            destination: destination()?,
        }),
    }
}

/// Filesystem change observed by a provider watcher. The monotonically
/// increasing revision is provider-owned; it replaces wall-clock comparisons
/// so reconciliation is deterministic in tests and across machines.
#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum WatchKind {
    Created,
    Modified,
    Removed,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WatchEvent {
    pub location: Location,
    pub kind: WatchKind,
    pub revision: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum WatchDisposition {
    ConsumedExpected { task: TaskId },
    RefreshExternal,
}

/// Maps a platform notification into bridge reconciliation input. A platform
/// overflow/error never gets mistaken for an expected write: it requires a
/// complete folder refresh instead.
pub fn platform_watch_disposition(
    reconciler: &mut WatchReconciler,
    event: PlatformWatchEvent,
) -> WatchDisposition {
    match event {
        PlatformWatchEvent::Changed {
            location,
            kind,
            revision,
        } => reconciler.observe(WatchEvent {
            location,
            kind: match kind {
                PlatformWatchKind::Created => WatchKind::Created,
                PlatformWatchKind::Modified => WatchKind::Modified,
                PlatformWatchKind::Removed => WatchKind::Removed,
            },
            revision,
        }),
        PlatformWatchEvent::RefreshRequired { .. } => WatchDisposition::RefreshExternal,
    }
}

#[derive(Clone, Debug)]
struct ExpectedEffect {
    task: TaskId,
    events: BTreeSet<(Location, WatchKind)>,
    expires_after_revision: u64,
}

/// Matches only the specific locations expected from a dispatched plan, for a
/// bounded watcher-revision window. Anything else forces a refresh: this avoids
/// hiding unrelated Explorer edits or partial operation failures.
#[derive(Default)]
pub struct WatchReconciler {
    expected: Vec<ExpectedEffect>,
}

impl WatchReconciler {
    pub fn expect(&mut self, task: TaskId, plan: &OperationPlan, current_revision: u64) {
        let events = expected_watch_events(plan);
        self.expected.push(ExpectedEffect {
            task,
            events,
            expires_after_revision: current_revision.saturating_add(8),
        });
    }

    pub fn observe(&mut self, event: WatchEvent) -> WatchDisposition {
        self.expected
            .retain(|effect| effect.expires_after_revision >= event.revision);
        let Some(index) = self.expected.iter().position(|effect| {
            effect
                .events
                .contains(&(event.location.clone(), event.kind.clone()))
                && effect.expires_after_revision >= event.revision
        }) else {
            return WatchDisposition::RefreshExternal;
        };
        let task = self.expected[index].task;
        self.expected.remove(index);
        WatchDisposition::ConsumedExpected { task }
    }
}

/// Derives concrete file events instead of suppressing broad directory
/// notifications. A watcher update for an unrelated child of the destination
/// directory therefore remains an external refresh.
fn expected_watch_events(plan: &OperationPlan) -> BTreeSet<(Location, WatchKind)> {
    let mut events = BTreeSet::new();
    match plan.kind {
        OperationKind::Copy | OperationKind::Move => {
            let Some(destination) = plan.destination.as_ref() else {
                return events;
            };
            for source in &plan.sources {
                if let Some(created) = child_location(destination, source) {
                    events.insert((created, WatchKind::Created));
                }
                if plan.kind == OperationKind::Move {
                    events.insert((source.clone(), WatchKind::Removed));
                }
            }
        }
        OperationKind::Delete | OperationKind::PermanentDelete => {
            for source in &plan.sources {
                events.insert((source.clone(), WatchKind::Removed));
            }
        }
        OperationKind::Rename | OperationKind::HardLink | OperationKind::Symlink => {
            if matches!(plan.kind, OperationKind::Rename)
                && let Some(source) = plan.sources.first()
            {
                events.insert((source.clone(), WatchKind::Removed));
            }
            if let Some(destination) = plan.destination.as_ref() {
                events.insert((destination.clone(), WatchKind::Created));
            }
        }
    }
    events
}

fn child_location(directory: &Location, source: &Location) -> Option<Location> {
    let name = source.as_str().rsplit('/').next()?;
    if name.is_empty() {
        return None;
    }
    Location::parse(format!(
        "{}/{}",
        directory.as_str().trim_end_matches('/'),
        name
    ))
    .ok()
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash)]
pub struct TaskId(pub u64);

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum TaskState {
    Queued,
    Running,
    WaitingForConflict,
    Cancelled,
    Succeeded,
    Failed { message: String },
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum NormalizedTaskEvent {
    Queued {
        task: TaskId,
    },
    Running {
        task: TaskId,
    },
    Progress {
        task: TaskId,
        completed: u64,
        total: Option<u64>,
    },
    WaitingForConflict {
        task: TaskId,
    },
    Cancelled {
        task: TaskId,
    },
    Succeeded {
        task: TaskId,
    },
    Failed {
        task: TaskId,
        message: String,
    },
}

/// Per-task continuation state for executor conflicts. The resolver does not
/// execute writes; it only validates and normalizes the user's decision so
/// the owning executor can resume the same task.
#[derive(Default)]
pub struct ConflictCenter {
    waiting: BTreeSet<TaskId>,
}

impl ConflictCenter {
    pub fn apply(&mut self, event: &NormalizedTaskEvent) {
        match event {
            NormalizedTaskEvent::WaitingForConflict { task } => {
                self.waiting.insert(*task);
            }
            NormalizedTaskEvent::Cancelled { task }
            | NormalizedTaskEvent::Succeeded { task }
            | NormalizedTaskEvent::Failed { task, .. } => {
                self.waiting.remove(task);
            }
            _ => {}
        }
    }

    pub fn resolve(
        &mut self,
        task: TaskId,
        resolution: ConflictResolution,
    ) -> Option<NormalizedTaskEvent> {
        if !self.waiting.remove(&task) {
            return None;
        }
        Some(match resolution {
            ConflictResolution::Cancel => NormalizedTaskEvent::Cancelled { task },
            ConflictResolution::Replace
            | ConflictResolution::Skip
            | ConflictResolution::RenameNew => NormalizedTaskEvent::Running { task },
        })
    }
}

/// Serializable projection of the frozen Yazi scheduler task lifecycle.
/// This avoids importing the scheduler's independent workspace into the GUI
/// workspace while preserving its observable state semantics.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum YaziTaskStatus {
    Pending,
    Started,
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct YaziTaskSnapshot {
    pub scheduler_task_id: u64,
    pub status: YaziTaskStatus,
    pub completed: Option<u64>,
    pub total: Option<u64>,
    pub message: Option<String>,
}

/// Process boundary to a relay built against the frozen Yazi runtime. The
/// relay writes one JSON object per line and never shares Rust/Yazi runtime
/// types with this workspace.
pub struct YaziRuntimeSidecar {
    child: Child,
    output: BufReader<std::process::ChildStdout>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct YaziRuntimeProtocolError(pub String);

impl std::fmt::Display for YaziRuntimeProtocolError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for YaziRuntimeProtocolError {}

impl YaziRuntimeSidecar {
    /// Starts a frozen-runtime relay. Its stdout is reserved for JSONL task
    /// snapshots; diagnostics must use stderr so they cannot corrupt the
    /// bridge protocol.
    pub fn start(
        program: impl AsRef<std::ffi::OsStr>,
        args: &[String],
    ) -> Result<Self, YaziRuntimeProtocolError> {
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|error| {
                YaziRuntimeProtocolError(format!("start Yazi runtime relay: {error}"))
            })?;
        let output = child.stdout.take().ok_or_else(|| {
            YaziRuntimeProtocolError("Yazi runtime relay did not expose stdout".into())
        })?;
        Ok(Self {
            child,
            output: BufReader::new(output),
        })
    }

    /// Blocks only the caller's worker thread until one relay line arrives.
    /// UI code must consume this from its application/runtime worker.
    pub fn next_snapshot(&mut self) -> Result<Option<YaziTaskSnapshot>, YaziRuntimeProtocolError> {
        let mut line = String::new();
        let read = self.output.read_line(&mut line).map_err(|error| {
            YaziRuntimeProtocolError(format!("read Yazi runtime relay: {error}"))
        })?;
        if read == 0 {
            let status = self.child.try_wait().map_err(|error| {
                YaziRuntimeProtocolError(format!("query Yazi runtime relay: {error}"))
            })?;
            return match status {
                Some(status) => Err(YaziRuntimeProtocolError(format!(
                    "Yazi runtime relay exited with {status}"
                ))),
                None => Ok(None),
            };
        }
        parse_yazi_runtime_snapshot(line.trim()).map(Some)
    }

    pub fn stop(mut self) -> Result<(), YaziRuntimeProtocolError> {
        self.child.kill().map_err(|error| {
            YaziRuntimeProtocolError(format!("stop Yazi runtime relay: {error}"))
        })?;
        self.child.wait().map_err(|error| {
            YaziRuntimeProtocolError(format!("wait for Yazi runtime relay: {error}"))
        })?;
        Ok(())
    }
}

fn parse_yazi_runtime_snapshot(line: &str) -> Result<YaziTaskSnapshot, YaziRuntimeProtocolError> {
    let id = json_u64(line, "scheduler_task_id")?;
    let status = match json_string(line, "status")?.as_str() {
        "pending" => YaziTaskStatus::Pending,
        "started" => YaziTaskStatus::Started,
        "succeeded" => YaziTaskStatus::Succeeded,
        "failed" => YaziTaskStatus::Failed,
        "cancelled" => YaziTaskStatus::Cancelled,
        value => {
            return Err(YaziRuntimeProtocolError(format!(
                "unknown Yazi task status: {value}"
            )));
        }
    };
    Ok(YaziTaskSnapshot {
        scheduler_task_id: id,
        status,
        completed: json_optional_u64(line, "completed")?,
        total: json_optional_u64(line, "total")?,
        message: json_optional_string(line, "message")?,
    })
}

fn json_u64(line: &str, field: &str) -> Result<u64, YaziRuntimeProtocolError> {
    json_value(line, field)?
        .parse()
        .map_err(|_| YaziRuntimeProtocolError(format!("{field} must be an unsigned integer")))
}

fn json_optional_u64(line: &str, field: &str) -> Result<Option<u64>, YaziRuntimeProtocolError> {
    let value = json_value(line, field)?;
    if value == "null" {
        Ok(None)
    } else {
        value.parse().map(Some).map_err(|_| {
            YaziRuntimeProtocolError(format!("{field} must be an unsigned integer or null"))
        })
    }
}

fn json_string(line: &str, field: &str) -> Result<String, YaziRuntimeProtocolError> {
    let value = json_value(line, field)?;
    value
        .strip_prefix('"')
        .and_then(|value| value.strip_suffix('"'))
        .map(|value| value.replace("\\\"", "\"").replace("\\\\", "\\"))
        .ok_or_else(|| YaziRuntimeProtocolError(format!("{field} must be a JSON string")))
}

fn json_optional_string(
    line: &str,
    field: &str,
) -> Result<Option<String>, YaziRuntimeProtocolError> {
    let value = json_value(line, field)?;
    if value == "null" {
        Ok(None)
    } else {
        json_string(&format!("{{\"{field}\":{value}}}"), field).map(Some)
    }
}

fn json_value<'a>(line: &'a str, field: &str) -> Result<&'a str, YaziRuntimeProtocolError> {
    let needle = format!("\"{field}\":");
    let start = line
        .find(&needle)
        .ok_or_else(|| YaziRuntimeProtocolError(format!("Yazi runtime relay omitted {field}")))?
        + needle.len();
    let value = &line[start..];
    if value.starts_with('"') {
        let mut escaped = false;
        for (index, character) in value.char_indices().skip(1) {
            if character == '"' && !escaped {
                return Ok(&value[..=index]);
            }
            escaped = character == '\\' && !escaped;
            if character != '\\' {
                escaped = false;
            }
        }
        return Err(YaziRuntimeProtocolError(format!(
            "unterminated JSON string for {field}"
        )));
    }
    Ok(value.split([',', '}']).next().unwrap_or(value).trim())
}

/// Maintains the one-to-one relation between an external Yazi task and the
/// bridge task identity. An unknown terminal snapshot is still introduced with
/// `Queued` first, keeping TaskCenter's transition rules intact.
#[derive(Default)]
pub struct YaziSchedulerAdapter {
    tasks: BTreeMap<u64, TaskId>,
    announced: BTreeSet<u64>,
    next_task: u64,
}

impl YaziSchedulerAdapter {
    pub fn apply(&mut self, snapshot: YaziTaskSnapshot) -> Vec<NormalizedTaskEvent> {
        let task = *self
            .tasks
            .entry(snapshot.scheduler_task_id)
            .or_insert_with(|| {
                let task = TaskId(self.next_task);
                self.next_task += 1;
                task
            });
        let first_snapshot = self.announced.insert(snapshot.scheduler_task_id);
        let mut events = if first_snapshot {
            vec![NormalizedTaskEvent::Queued { task }]
        } else {
            Vec::new()
        };
        if matches!(snapshot.status, YaziTaskStatus::Pending) {
            return events;
        }
        if first_snapshot {
            events.push(NormalizedTaskEvent::Running { task });
        }
        if let Some(completed) = snapshot.completed {
            events.push(NormalizedTaskEvent::Progress {
                task,
                completed,
                total: snapshot.total,
            });
        }
        events.push(match snapshot.status {
            YaziTaskStatus::Pending => unreachable!("pending returns above"),
            YaziTaskStatus::Started if first_snapshot => return events,
            YaziTaskStatus::Started => NormalizedTaskEvent::Running { task },
            YaziTaskStatus::Succeeded => NormalizedTaskEvent::Succeeded { task },
            YaziTaskStatus::Cancelled => NormalizedTaskEvent::Cancelled { task },
            YaziTaskStatus::Failed => NormalizedTaskEvent::Failed {
                task,
                message: snapshot
                    .message
                    .unwrap_or_else(|| "Yazi scheduler task failed".into()),
            },
        });
        events
    }

    /// Applies one scheduler DTO and immediately projects every emitted event
    /// into the shared task state machine. The frozen scheduler remains an
    /// external source; its snapshots cannot bypass TaskCenter invariants.
    pub fn apply_into_task_center(
        &mut self,
        snapshot: YaziTaskSnapshot,
        tasks: &mut TaskCenter,
    ) -> Result<Option<ExecutedTask>, DispatchError> {
        let events = self.apply(snapshot);
        let Some(task) = events.first().map(NormalizedTaskEvent::task) else {
            return Ok(None);
        };
        task_center_result(tasks, task, events).map(Some)
    }
}

impl NormalizedTaskEvent {
    fn task(&self) -> TaskId {
        match self {
            Self::Queued { task }
            | Self::Running { task }
            | Self::Progress { task, .. }
            | Self::WaitingForConflict { task }
            | Self::Cancelled { task }
            | Self::Succeeded { task }
            | Self::Failed { task, .. } => *task,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TaskSnapshot {
    pub state: TaskState,
    pub completed: u64,
    pub total: Option<u64>,
}

#[derive(Default)]
pub struct TaskCenter {
    tasks: BTreeMap<TaskId, TaskSnapshot>,
}

impl TaskCenter {
    /// Applies one normalized event. Invalid or late events are ignored rather
    /// than resurrecting a task after it has reached a terminal state.
    pub fn apply(&mut self, event: NormalizedTaskEvent) -> bool {
        let task = event.task();
        let current = self.tasks.get(&task).map(|snapshot| &snapshot.state);
        let accepted = matches!(
            (current, &event),
            (None, NormalizedTaskEvent::Queued { .. })
                | (Some(TaskState::Queued), NormalizedTaskEvent::Running { .. })
                | (
                    Some(TaskState::Queued),
                    NormalizedTaskEvent::Cancelled { .. }
                )
                | (
                    Some(TaskState::Running),
                    NormalizedTaskEvent::Progress { .. }
                )
                | (
                    Some(TaskState::Running),
                    NormalizedTaskEvent::WaitingForConflict { .. }
                )
                | (
                    Some(TaskState::Running),
                    NormalizedTaskEvent::Cancelled { .. }
                )
                | (
                    Some(TaskState::Running),
                    NormalizedTaskEvent::Succeeded { .. }
                )
                | (Some(TaskState::Running), NormalizedTaskEvent::Failed { .. })
                | (
                    Some(TaskState::WaitingForConflict),
                    NormalizedTaskEvent::Running { .. }
                )
                | (
                    Some(TaskState::WaitingForConflict),
                    NormalizedTaskEvent::Cancelled { .. }
                )
                | (
                    Some(TaskState::WaitingForConflict),
                    NormalizedTaskEvent::Failed { .. }
                )
        );
        if !accepted {
            return false;
        }
        let snapshot = self.tasks.entry(task).or_insert(TaskSnapshot {
            state: TaskState::Queued,
            completed: 0,
            total: None,
        });
        match event {
            NormalizedTaskEvent::Queued { .. } => {}
            NormalizedTaskEvent::Running { .. } => snapshot.state = TaskState::Running,
            NormalizedTaskEvent::Progress {
                completed, total, ..
            } => {
                snapshot.completed = completed;
                snapshot.total = total;
            }
            NormalizedTaskEvent::WaitingForConflict { .. } => {
                snapshot.state = TaskState::WaitingForConflict
            }
            NormalizedTaskEvent::Cancelled { .. } => snapshot.state = TaskState::Cancelled,
            NormalizedTaskEvent::Succeeded { .. } => snapshot.state = TaskState::Succeeded,
            NormalizedTaskEvent::Failed { message, .. } => {
                snapshot.state = TaskState::Failed { message }
            }
        }
        true
    }

    pub fn snapshot(&self, task: TaskId) -> Option<&TaskSnapshot> {
        self.tasks.get(&task)
    }

    /// Applies a complete executor emission in order. Returning false means a
    /// malformed/late sequence was rejected; callers can surface that as a
    /// bridge fault instead of showing an invented task state.
    pub fn apply_all(&mut self, events: &[NormalizedTaskEvent]) -> bool {
        events.iter().all(|event| self.apply(event.clone()))
    }
}

/// One execution result plus its authoritative TaskCenter projection.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExecutedTask {
    pub task: TaskId,
    pub events: Vec<NormalizedTaskEvent>,
    pub snapshot: TaskSnapshot,
}

pub struct Bridge {
    engine: Arc<dyn FileEngine>,
    capabilities: Arc<dyn LocationCapabilities>,
    next_request: u64,
    active_revision: LocationRevision,
    cancelled: BTreeSet<RequestId>,
    requests: BTreeMap<RequestId, CancellationToken>,
}

impl Bridge {
    pub fn new(engine: Arc<dyn FileEngine>, capabilities: Arc<dyn LocationCapabilities>) -> Self {
        Self {
            engine,
            capabilities,
            next_request: 1,
            active_revision: LocationRevision(0),
            cancelled: BTreeSet::new(),
            requests: BTreeMap::new(),
        }
    }

    pub fn begin_list(&mut self, location: Location) -> ListRequest {
        self.active_revision = LocationRevision(self.active_revision.0 + 1);
        let request = ListRequest {
            id: RequestId(self.next_request),
            location,
            revision: self.active_revision,
            cancellation: CancellationToken::default(),
        };
        self.requests
            .insert(request.id, request.cancellation.clone());
        self.next_request += 1;
        request
    }

    pub fn cancel(&mut self, request: RequestId) {
        self.cancelled.insert(request);
        if let Some(token) = self.requests.get(&request) {
            token.cancel();
        }
    }

    pub fn list(&self, request: ListRequest) -> Vec<ListEvent> {
        self.engine
            .list(request)
            .into_iter()
            .filter(|event| self.accepts(event))
            .collect()
    }

    /// Starts a local/remote provider request through the same generation gate
    /// used by every later engine implementation.
    pub fn list_current(&mut self, location: Location) -> Vec<ListEvent> {
        let request = self.begin_list(location);
        self.list(request)
    }

    pub fn build_delete_plan(
        &self,
        sources: Vec<Location>,
    ) -> Result<OperationPlan, DispatchError> {
        let source = sources.first().ok_or(DispatchError::EmptySources)?;
        let capability = self.capabilities.delete_capability(source);
        require_recycle_delete(&capability)?;
        Ok(OperationPlan {
            id: PlanId(0),
            kind: OperationKind::Delete,
            sources,
            destination: None,
            executor: ExecutorKind::YaziVfs,
            delete_capability: Some(capability),
            cancellation: CancellationPolicy::Immediate,
            confirmation: Confirmation::NotRequired,
        })
    }

    fn accepts(&self, event: &ListEvent) -> bool {
        let request = match event {
            ListEvent::Started { request }
            | ListEvent::Entries { request, .. }
            | ListEvent::Finished { request }
            | ListEvent::Cancelled { request }
            | ListEvent::Failed { request, .. } => request,
        };
        request.revision == self.active_revision && !self.cancelled.contains(&request.id)
    }
}

pub fn entries(events: &[ListEvent]) -> Vec<Entry> {
    events
        .iter()
        .flat_map(|event| match event {
            ListEvent::Entries { entries, .. } => entries.clone(),
            _ => Vec::new(),
        })
        .collect()
}

/// UI-independent folder reducer. It owns the current request identity and
/// stable entry keys, so a viewport can render snapshots without having to
/// interpret provider event ordering or duplicate pages.
#[derive(Clone, Debug)]
pub struct FolderSnapshot {
    request: ListRequest,
    entries: BTreeMap<String, Entry>,
    loading: bool,
    error: Option<String>,
}

impl FolderSnapshot {
    pub fn new(request: ListRequest) -> Self {
        Self {
            request,
            entries: BTreeMap::new(),
            loading: false,
            error: None,
        }
    }

    /// Returns false for an event from another request/revision. A cancelled
    /// request never receives rows after its terminal state.
    pub fn apply(&mut self, event: ListEvent) -> bool {
        let request = event_request(&event);
        if request.id != self.request.id || request.revision != self.request.revision {
            return false;
        }
        match event {
            ListEvent::Started { .. } => self.loading = true,
            ListEvent::Entries { entries, .. } if self.loading => {
                for entry in entries {
                    self.entries.insert(entry.stable_key.clone(), entry);
                }
            }
            ListEvent::Entries { .. } => return false,
            ListEvent::Finished { .. } => self.loading = false,
            ListEvent::Cancelled { .. } => self.loading = false,
            ListEvent::Failed { message, .. } => {
                self.loading = false;
                self.error = Some(message);
            }
        }
        true
    }

    pub fn loading(&self) -> bool {
        self.loading
    }

    pub fn error(&self) -> Option<&str> {
        self.error.as_deref()
    }

    /// Total entries accepted for the current request, before a UI filter is
    /// applied. This is a DTO-level diagnostic and test seam: a viewport must
    /// never silently confuse a rendering limit with a provider listing limit.
    pub fn entry_count(&self) -> usize {
        self.entries.len()
    }

    /// Snapshot values remain sorted by directory-first, then a Unicode
    /// case-insensitive display name, with the stable key as a tie breaker.
    pub fn entries(&self) -> Vec<&Entry> {
        self.filtered_entries("")
    }

    /// A deliberately simple case-insensitive name filter. Regex/smart-case
    /// Yazi semantics stay provider-owned and will replace this UI reducer
    /// filter when the frozen runtime integration decision is made.
    pub fn filtered_entries(&self, needle: &str) -> Vec<&Entry> {
        let needle = needle.to_lowercase();
        let mut values = self
            .entries
            .values()
            .filter(|entry| {
                needle.is_empty() || entry.display_name.to_lowercase().contains(&needle)
            })
            .collect::<Vec<_>>();
        values.sort_by(|left, right| {
            right
                .is_directory
                .cmp(&left.is_directory)
                .then_with(|| {
                    left.display_name
                        .to_lowercase()
                        .cmp(&right.display_name.to_lowercase())
                })
                .then_with(|| left.stable_key.cmp(&right.stable_key))
        });
        values
    }
}

/// Owns one viewport's folder request and reducer.  A caller can navigate or
/// cancel through this type without manually coordinating `ListEvent`s with
/// the bridge generation gate.  Providers may still stream events by calling
/// `apply`; synchronous providers can use `load` as a convenience.
#[derive(Default)]
pub struct FolderSession {
    snapshot: Option<FolderSnapshot>,
}

impl FolderSession {
    /// Begins a new location request, cancelling this session's prior request
    /// first so a late provider page cannot update the next location.
    pub fn begin(&mut self, bridge: &mut Bridge, location: Location) -> &FolderSnapshot {
        self.cancel(bridge);
        let request = bridge.begin_list(location);
        self.snapshot = Some(FolderSnapshot::new(request));
        self.snapshot.as_ref().expect("folder snapshot was created")
    }

    /// Loads the current request through the bridge and reduces all accepted
    /// events. This is suitable for the current synchronous engine contract;
    /// async adapters use `begin` followed by `apply` instead.
    pub fn load(&mut self, bridge: &Bridge) -> Option<&FolderSnapshot> {
        let request = self.snapshot.as_ref()?.request.clone();
        for event in bridge.list(request) {
            self.apply(bridge, event);
        }
        self.snapshot.as_ref()
    }

    /// Reduces an event only when both the bridge and this session still
    /// accept its request identity.
    pub fn apply(&mut self, bridge: &Bridge, event: ListEvent) -> bool {
        if !bridge.accepts(&event) {
            return false;
        }
        self.snapshot
            .as_mut()
            .is_some_and(|snapshot| snapshot.apply(event))
    }

    /// Applies watcher reconciliation and then relists the session's current
    /// directory for every notification outcome. Even an expected operation
    /// must refresh: the watcher proves only one effect, not that a batched
    /// copy/move completed without unrelated concurrent changes.
    pub fn observe_platform_watch(
        &mut self,
        bridge: &mut Bridge,
        reconciler: &mut WatchReconciler,
        event: PlatformWatchEvent,
    ) -> Option<WatchDisposition> {
        let location = self.snapshot.as_ref()?.request.location.clone();
        let disposition = platform_watch_disposition(reconciler, event);
        self.begin(bridge, location);
        let _ = self.load(bridge);
        Some(disposition)
    }

    /// Cancels the active request and immediately settles this session's
    /// loading state. The bridge deliberately filters the provider's later
    /// cancellation event, so the reducer receives this local terminal event.
    pub fn cancel(&mut self, bridge: &mut Bridge) {
        let Some(snapshot) = self.snapshot.as_mut() else {
            return;
        };
        let request = snapshot.request.clone();
        bridge.cancel(request.id);
        let _ = snapshot.apply(ListEvent::Cancelled { request });
    }

    pub fn snapshot(&self) -> Option<&FolderSnapshot> {
        self.snapshot.as_ref()
    }
}

/// Application/tab-owned folder state. It manages watcher replacement on
/// navigation but exposes only snapshots and DTO dispositions to a future
/// desktop shell; platform handles remain hidden behind `DirectoryWatcher`.
#[derive(Default)]
pub struct WatchedFolderSession {
    folder: FolderSession,
    watcher: Option<Box<dyn DirectoryWatcher>>,
}

impl WatchedFolderSession {
    pub fn navigate(
        &mut self,
        bridge: &mut Bridge,
        factory: &dyn DirectoryWatchFactory,
        location: Location,
    ) -> Result<&FolderSnapshot, DispatchError> {
        self.stop_watcher()?;
        let watcher = factory
            .watch(location.clone())
            .map_err(|error| DispatchError::InvalidOperation(error.0))?;
        self.watcher = Some(watcher);
        self.folder.begin(bridge, location);
        let _ = self.folder.load(bridge);
        self.folder
            .snapshot()
            .ok_or_else(|| DispatchError::InvalidOperation("folder session did not start".into()))
    }

    /// Drains notifications already available without blocking the caller.
    pub fn pump(
        &mut self,
        bridge: &mut Bridge,
        reconciler: &mut WatchReconciler,
    ) -> Vec<WatchDisposition> {
        let dispositions = self.poll(reconciler);
        if !dispositions.is_empty() {
            let _ = self.refresh(bridge);
        }
        dispositions
    }

    /// Drains already-arrived watcher notifications without listing. Desktop
    /// shells use this phase to coalesce a burst such as Windows' create plus
    /// rename notifications before a single refresh on their scheduler tick.
    pub fn poll(&mut self, reconciler: &mut WatchReconciler) -> Vec<WatchDisposition> {
        let mut dispositions = Vec::new();
        while let Some(Ok(event)) = self
            .watcher
            .as_ref()
            .map(|watcher| watcher.events().try_recv())
        {
            dispositions.push(platform_watch_disposition(reconciler, event));
        }
        dispositions
    }

    /// Re-lists the current location after a coalesced set of notifications.
    /// This remains bridge-owned I/O; UI callers receive only success/failure.
    pub fn refresh(&mut self, bridge: &mut Bridge) -> bool {
        let Some(location) = self
            .folder
            .snapshot()
            .map(|snapshot| snapshot.request.location.clone())
        else {
            return false;
        };
        self.folder.begin(bridge, location);
        self.folder.load(bridge).is_some()
    }

    pub fn snapshot(&self) -> Option<&FolderSnapshot> {
        self.folder.snapshot()
    }

    pub fn stop(&mut self) -> Result<(), DispatchError> {
        self.stop_watcher()
    }

    fn stop_watcher(&mut self) -> Result<(), DispatchError> {
        if let Some(watcher) = self.watcher.take() {
            watcher
                .stop()
                .map_err(|error| DispatchError::InvalidOperation(error.0))?;
        }
        Ok(())
    }
}

/// UI-free, per-folder selection state. Keys intentionally outlive a sort or
/// filter; each range operation receives the viewport's current visible order
/// and rebuilds the interval from the stable anchor key.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct SelectionModel {
    selected: BTreeSet<String>,
    anchor: Option<String>,
}

impl SelectionModel {
    pub fn selected(&self) -> &BTreeSet<String> {
        &self.selected
    }

    pub fn anchor(&self) -> Option<&str> {
        self.anchor.as_deref()
    }

    pub fn is_selected(&self, stable_key: &str) -> bool {
        self.selected.contains(stable_key)
    }

    pub fn clear(&mut self) {
        self.selected.clear();
        self.anchor = None;
    }

    /// Selects all currently visible entries. Filtered-out entries are not
    /// included; callers pass the viewport's ordered keys explicitly.
    pub fn select_all_visible(&mut self, visible_keys: &[String]) {
        self.selected = visible_keys.iter().cloned().collect();
        self.anchor = visible_keys.first().cloned();
    }

    /// Applies a geometric viewport hit-test result. Without Ctrl it replaces
    /// the selection; with Ctrl it merges the hit entries with the existing
    /// selection. Only caller-supplied visible keys may enter the model.
    pub fn select_hit_keys(&mut self, hit_keys: &[String], additive: bool) {
        let hits = hit_keys.iter().cloned().collect::<BTreeSet<_>>();
        if additive {
            self.selected.extend(hits);
        } else {
            self.selected = hits;
        }
        self.anchor = hit_keys.first().cloned();
    }

    /// Reconciles selection after a completed directory snapshot, not after a
    /// temporary filter. Entries which no longer exist are removed; filtered
    /// but still-present entries remain selected. The anchor is cleared only
    /// if that underlying entry disappeared.
    pub fn reconcile_directory_keys(&mut self, directory_keys: &[String]) {
        let present = directory_keys.iter().collect::<BTreeSet<_>>();
        self.selected.retain(|key| present.contains(key));
        if self
            .anchor
            .as_ref()
            .is_some_and(|anchor| !present.contains(anchor))
        {
            self.anchor = None;
        }
    }

    /// Replaces the selection with one visible item and establishes the range
    /// anchor. Returns false when a hit-test result is no longer visible.
    pub fn select_only(&mut self, stable_key: &str, visible_keys: &[String]) -> bool {
        if !visible_keys.iter().any(|key| key == stable_key) {
            return false;
        }
        self.selected.clear();
        self.selected.insert(stable_key.into());
        self.anchor = Some(stable_key.into());
        true
    }

    /// Ctrl-click toggles one visible item without affecting the other keys.
    /// The clicked item becomes the next Shift range anchor, including when it
    /// was removed, matching Windows file-view focus behavior.
    pub fn toggle(&mut self, stable_key: &str, visible_keys: &[String]) -> bool {
        if !visible_keys.iter().any(|key| key == stable_key) {
            return false;
        }
        if !self.selected.remove(stable_key) {
            self.selected.insert(stable_key.into());
        }
        self.anchor = Some(stable_key.into());
        true
    }

    /// Replaces selection with the inclusive interval from the stable anchor
    /// to `stable_key` in the current sort/filter order. If that anchor was
    /// filtered out, the target safely becomes the new single selection.
    pub fn select_range(&mut self, stable_key: &str, visible_keys: &[String]) -> bool {
        let Some(target_index) = visible_keys.iter().position(|key| key == stable_key) else {
            return false;
        };
        let anchor_index = self
            .anchor
            .as_ref()
            .and_then(|anchor| visible_keys.iter().position(|key| key == anchor));
        let Some(anchor_index) = anchor_index else {
            return self.select_only(stable_key, visible_keys);
        };
        let (start, end) = if anchor_index <= target_index {
            (anchor_index, target_index)
        } else {
            (target_index, anchor_index)
        };
        self.selected = visible_keys[start..=end].iter().cloned().collect();
        true
    }

    /// Right-clicking an unselected row selects just that row before a context
    /// menu is built; right-clicking an existing selection preserves it.
    pub fn select_context_target(&mut self, stable_key: &str, visible_keys: &[String]) -> bool {
        if self.is_selected(stable_key) {
            return visible_keys.iter().any(|key| key == stable_key);
        }
        self.select_only(stable_key, visible_keys)
    }
}

fn event_request(event: &ListEvent) -> &ListRequest {
    match event {
        ListEvent::Started { request }
        | ListEvent::Entries { request, .. }
        | ListEvent::Finished { request }
        | ListEvent::Cancelled { request }
        | ListEvent::Failed { request, .. } => request,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use yazi_gui_engine::{LocalFileEngine, MemoryEngine, SharedEngine};

    struct FakeCapabilities;
    impl LocationCapabilities for FakeCapabilities {
        fn delete_capability(&self, _: &Location) -> DeleteCapability {
            DeleteCapability::Recycle {
                restore: true,
                empty: true,
            }
        }
    }

    struct FakeWatcher {
        events: std::sync::mpsc::Receiver<PlatformWatchEvent>,
        stopped: Arc<std::sync::atomic::AtomicBool>,
    }
    impl DirectoryWatcher for FakeWatcher {
        fn events(&self) -> &std::sync::mpsc::Receiver<PlatformWatchEvent> {
            &self.events
        }
        fn stop(self: Box<Self>) -> Result<(), yazi_gui_platform::PlatformExecutionError> {
            self.stopped
                .store(true, std::sync::atomic::Ordering::Release);
            Ok(())
        }
    }

    struct FakeWatchFactory {
        senders: std::sync::Mutex<Vec<std::sync::mpsc::Sender<PlatformWatchEvent>>>,
        stops: std::sync::Mutex<Vec<Arc<std::sync::atomic::AtomicBool>>>,
    }
    impl FakeWatchFactory {
        fn send(&self, index: usize, event: PlatformWatchEvent) {
            self.senders.lock().expect("watch senders")[index]
                .send(event)
                .expect("send watcher event");
        }
    }
    impl DirectoryWatchFactory for FakeWatchFactory {
        fn watch(
            &self,
            _: Location,
        ) -> Result<Box<dyn DirectoryWatcher>, yazi_gui_platform::PlatformExecutionError> {
            let (sender, events) = std::sync::mpsc::channel();
            let stopped = Arc::new(std::sync::atomic::AtomicBool::new(false));
            self.senders.lock().expect("watch senders").push(sender);
            self.stops
                .lock()
                .expect("watch stops")
                .push(stopped.clone());
            Ok(Box::new(FakeWatcher { events, stopped }))
        }
    }

    #[test]
    fn stale_and_cancelled_folder_results_are_discarded() {
        let first = Location::file("C:/first").expect("location");
        let second = Location::file("C:/second").expect("location");
        let engine: SharedEngine = Arc::new(
            MemoryEngine::default()
                .with_folder(first.clone(), Vec::new())
                .with_folder(second.clone(), Vec::new()),
        );
        let mut bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        let old = bridge.begin_list(first);
        let current = bridge.begin_list(second);
        assert!(
            bridge.list(old.clone()).is_empty(),
            "old revision cannot update current view"
        );
        bridge.cancel(current.id);
        assert!(
            bridge.list(current).is_empty(),
            "cancelled request cannot update current view"
        );
    }

    #[test]
    fn delete_plan_requires_a_provider_capability() {
        let location = Location::file("C:/fixture").expect("location");
        let engine: SharedEngine = Arc::new(MemoryEngine::default());
        let bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        let plan = bridge
            .build_delete_plan(vec![location])
            .expect("capability-backed plan");
        assert_eq!(
            plan.delete_capability,
            Some(DeleteCapability::Recycle {
                restore: true,
                empty: true
            })
        );
    }

    #[test]
    fn current_request_is_visible_through_the_bridge() {
        let location = Location::file("C:/fixture").expect("location");
        let engine: SharedEngine =
            Arc::new(MemoryEngine::default().with_folder(location.clone(), Vec::new()));
        let mut bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        assert!(!bridge.list_current(location).is_empty());
    }

    #[test]
    fn task_center_rejects_late_events_after_a_terminal_state() {
        let task = TaskId(9);
        let mut center = TaskCenter::default();
        assert!(center.apply(NormalizedTaskEvent::Queued { task }));
        assert!(center.apply(NormalizedTaskEvent::Running { task }));
        assert!(center.apply(NormalizedTaskEvent::Progress {
            task,
            completed: 4,
            total: Some(10)
        }));
        assert!(center.apply(NormalizedTaskEvent::Succeeded { task }));
        assert!(!center.apply(NormalizedTaskEvent::Progress {
            task,
            completed: 10,
            total: Some(10)
        }));
        assert_eq!(
            center.snapshot(task).expect("task snapshot").state,
            TaskState::Succeeded
        );
    }

    #[test]
    fn task_center_allows_conflict_resolution_to_resume_the_same_task() {
        let task = TaskId(10);
        let mut center = TaskCenter::default();
        for event in [
            NormalizedTaskEvent::Queued { task },
            NormalizedTaskEvent::Running { task },
            NormalizedTaskEvent::WaitingForConflict { task },
            NormalizedTaskEvent::Running { task },
            NormalizedTaskEvent::Cancelled { task },
        ] {
            assert!(center.apply(event));
        }
        assert_eq!(
            center.snapshot(task).expect("task snapshot").state,
            TaskState::Cancelled
        );
    }

    #[test]
    fn conflict_center_resolves_or_cancels_only_waiting_tasks() {
        let task = TaskId(14);
        let mut conflicts = ConflictCenter::default();
        conflicts.apply(&NormalizedTaskEvent::WaitingForConflict { task });
        assert_eq!(
            conflicts.resolve(task, ConflictResolution::RenameNew),
            Some(NormalizedTaskEvent::Running { task })
        );
        assert_eq!(conflicts.resolve(task, ConflictResolution::Skip), None);
        conflicts.apply(&NormalizedTaskEvent::WaitingForConflict { task });
        assert_eq!(
            conflicts.resolve(task, ConflictResolution::Cancel),
            Some(NormalizedTaskEvent::Cancelled { task })
        );
    }

    #[test]
    fn local_to_remote_transfers_route_to_the_remote_executor_only() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        for kind in [OperationKind::Copy, OperationKind::Move] {
            let up = router
                .plan(
                    kind.clone(),
                    vec![Location::file("C:/local").expect("local")],
                    Some(Location::parse("sftp://u@host/dest").expect("remote")),
                )
                .expect("upload plan");
            assert_eq!(up.executor, ExecutorKind::YaziVfs);
            let down = router
                .plan(
                    kind,
                    vec![Location::parse("sftp://u@host/src").expect("remote")],
                    Some(Location::file("C:/dest").expect("local")),
                )
                .expect("download plan");
            assert_eq!(down.executor, ExecutorKind::YaziVfs);
        }
        let local = router
            .plan(
                OperationKind::Copy,
                vec![Location::file("C:/a").expect("a")],
                Some(Location::file("D:/b").expect("b")),
            )
            .expect("local plan");
        assert_eq!(local.executor, ExecutorKind::WindowsShell);
        assert!(matches!(
            router.plan(
                OperationKind::Copy,
                vec![
                    Location::file("C:/local").expect("local"),
                    Location::parse("sftp://u@host/x").expect("remote"),
                ],
                Some(Location::parse("ftp://h/dest").expect("remote")),
            ),
            Err(DispatchError::InvalidOperation(message))
                if message == "sources from different providers must be transferred separately"
        ));
    }

    #[test]
    fn plans_expose_executor_cancellation_guarantees() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let shell = router
            .plan(
                OperationKind::Copy,
                vec![Location::file("C:/source").expect("source")],
                Some(Location::file("C:/destination").expect("destination")),
            )
            .expect("shell plan");
        let remote = router
            .plan(
                OperationKind::Copy,
                vec![Location::parse("remote://server/source").expect("source")],
                Some(Location::parse("remote://server/destination").expect("destination")),
            )
            .expect("remote plan");
        assert_eq!(shell.cancellation, CancellationPolicy::AfterCurrentItem);
        assert_eq!(remote.cancellation, CancellationPolicy::Immediate);
    }

    #[test]
    fn permanent_delete_requires_confirmation_and_never_maps_to_recycle() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let plan = router
            .plan(
                OperationKind::PermanentDelete,
                vec![Location::file("C:/source").expect("source")],
                None,
            )
            .expect("permanent delete plan");
        assert_eq!(plan.confirmation, Confirmation::Required);
        assert!(matches!(
            router.dispatch(plan.clone()),
            Err(DispatchError::InvalidOperation(message)) if message == "operation requires explicit confirmation"
        ));
        let confirmed = router.confirm(plan).expect("confirm permanent deletion");
        assert_eq!(confirmed.confirmation, Confirmation::Confirmed);
        assert!(matches!(
            platform_operation(&confirmed),
            Ok(PlatformOperation::DeletePermanently { .. })
        ));
    }

    #[test]
    fn retry_uses_a_new_plan_id_and_renews_dangerous_confirmation() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let copy = router
            .plan(
                OperationKind::Copy,
                vec![Location::file("C:/source").expect("source")],
                Some(Location::file("C:/destination").expect("destination")),
            )
            .expect("copy plan");
        assert!(router.dispatch(copy.clone()).is_ok());
        let retry = router.retry(&copy);
        assert_ne!(retry.id, copy.id);
        assert!(router.dispatch(retry).is_ok());

        let dangerous = router
            .plan(
                OperationKind::PermanentDelete,
                vec![Location::file("C:/source").expect("source")],
                None,
            )
            .expect("dangerous plan");
        let confirmed = router.confirm(dangerous).expect("confirmation");
        let retry = router.retry(&confirmed);
        assert_eq!(retry.confirmation, Confirmation::Required);
    }

    struct RoutingCapabilities;
    impl LocationCapabilities for RoutingCapabilities {
        fn delete_capability(&self, location: &Location) -> DeleteCapability {
            if location.as_str().starts_with("readonly://") {
                DeleteCapability::Unsupported {
                    reason: "read-only provider".into(),
                }
            } else if location.as_str().starts_with("permanent://") {
                DeleteCapability::Permanent { supported: true }
            } else {
                DeleteCapability::Recycle {
                    restore: true,
                    empty: true,
                }
            }
        }
    }
    impl OperationCapabilities for RoutingCapabilities {
        fn local_shell_capability(&self, location: &Location) -> LocalShellCapability {
            if location.as_str().contains("no-shell") {
                LocalShellCapability::Unavailable
            } else {
                LocalShellCapability::Available
            }
        }
    }

    #[test]
    fn dispatcher_routes_local_remote_and_plugin_plans_once() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let local = router
            .plan(
                OperationKind::Copy,
                vec![Location::file("C:/source").expect("location")],
                Some(Location::file("C:/destination").expect("location")),
            )
            .expect("local plan");
        assert_eq!(local.executor, ExecutorKind::WindowsShell);
        let remote = router
            .plan(
                OperationKind::Move,
                vec![Location::parse("remote://server/source").expect("location")],
                Some(Location::parse("remote://server/destination").expect("location")),
            )
            .expect("remote plan");
        assert_eq!(remote.executor, ExecutorKind::YaziVfs);
        let plugin = router
            .plan(
                OperationKind::Rename,
                vec![Location::parse("plugin://provider/source").expect("location")],
                Some(Location::parse("plugin://provider/destination").expect("location")),
            )
            .expect("plugin plan");
        assert_eq!(plugin.executor, ExecutorKind::Plugin);
        assert!(router.dispatch(local.clone()).is_ok());
        assert_eq!(router.dispatch(local), Err(DispatchError::DuplicatePlan));
    }

    #[test]
    fn dispatcher_allows_a_new_plan_with_the_same_operation_content() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let first = router
            .plan(
                OperationKind::Copy,
                vec![Location::file("C:/source").expect("source")],
                Some(Location::file("C:/destination").expect("destination")),
            )
            .expect("first plan");
        let second = router
            .plan(
                OperationKind::Copy,
                vec![Location::file("C:/source").expect("source")],
                Some(Location::file("C:/destination").expect("destination")),
            )
            .expect("second plan");
        assert_ne!(first.id, second.id);
        assert!(router.dispatch(first).is_ok());
        assert!(router.dispatch(second).is_ok());
    }

    #[test]
    fn dispatcher_requires_destination_and_delete_capability() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        assert!(matches!(
            router.plan(
                OperationKind::Move,
                vec![Location::file("C:/source").expect("location")],
                None,
            ),
            Err(DispatchError::InvalidOperation(_))
        ));
        assert_eq!(
            router.plan(
                OperationKind::Delete,
                vec![Location::parse("readonly://provider/item").expect("location")],
                None,
            ),
            Err(DispatchError::UnsupportedDelete(
                "read-only provider".into()
            ))
        );
        assert_eq!(
            router.plan(
                OperationKind::Delete,
                vec![Location::parse("permanent://provider/item").expect("location")],
                None,
            ),
            Err(DispatchError::PermanentDeleteRequiresConfirmation)
        );
        assert!(matches!(
            router.plan(
                OperationKind::Rename,
                vec![
                    Location::file("C:/one").expect("one"),
                    Location::file("C:/two").expect("two"),
                ],
                Some(Location::file("C:/renamed").expect("target")),
            ),
            Err(DispatchError::InvalidOperation(message)) if message == "rename requires exactly one source"
        ));
        assert!(matches!(
            router.plan(
                OperationKind::Copy,
                vec![
                    Location::file("C:/local").expect("local"),
                    Location::parse("remote://server/item").expect("remote"),
                ],
                Some(Location::file("C:/destination").expect("destination")),
            ),
            Err(DispatchError::InvalidOperation(message))
                if message == "Windows Shell operations require file:// sources and destination"
        ));
    }

    struct RecordingExecutor {
        outcome: Result<(), yazi_gui_platform::PlatformExecutionError>,
        received: std::sync::Mutex<Vec<PlatformOperation>>,
    }

    struct RecordingVfsExecutor {
        outcome: Result<(), VfsExecutionError>,
        received: std::sync::Mutex<Vec<OperationPlan>>,
    }
    impl VfsOperationExecutor for RecordingVfsExecutor {
        fn execute(&self, plan: &OperationPlan) -> Result<(), VfsExecutionError> {
            self.received
                .lock()
                .expect("recording VFS executor lock")
                .push(plan.clone());
            self.outcome.clone()
        }
    }

    struct RecordingPluginExecutor {
        outcome: Result<(), PluginExecutionError>,
        received: std::sync::Mutex<Vec<OperationPlan>>,
    }
    impl PluginOperationExecutor for RecordingPluginExecutor {
        fn execute(&self, plan: &OperationPlan) -> Result<(), PluginExecutionError> {
            self.received
                .lock()
                .expect("recording plugin executor lock")
                .push(plan.clone());
            self.outcome.clone()
        }
    }
    impl PlatformOperationExecutor for RecordingExecutor {
        fn execute(
            &self,
            operation: PlatformOperation,
        ) -> Result<(), yazi_gui_platform::PlatformExecutionError> {
            self.received
                .lock()
                .expect("recording executor lock")
                .push(operation);
            self.outcome.clone()
        }
    }

    #[test]
    fn accepted_shell_plan_is_executed_once_and_normalized_to_events() {
        let capabilities = Arc::new(RoutingCapabilities);
        let mut router = DispatchRouter::new(capabilities);
        let plan = router
            .plan(
                OperationKind::Copy,
                vec![Location::file("C:/source").expect("source")],
                Some(Location::file("C:/destination").expect("destination")),
            )
            .expect("Shell plan");
        let executor = RecordingExecutor {
            outcome: Ok(()),
            received: std::sync::Mutex::new(Vec::new()),
        };
        let (task, events) = router
            .execute_windows_plan(plan, &executor)
            .expect("execute plan");
        assert_eq!(
            events,
            vec![
                NormalizedTaskEvent::Queued { task },
                NormalizedTaskEvent::Running { task },
                NormalizedTaskEvent::Succeeded { task },
            ]
        );
        assert!(matches!(
            executor
                .received
                .lock()
                .expect("recording executor lock")
                .as_slice(),
            [PlatformOperation::Copy { .. }]
        ));
    }

    #[test]
    fn execution_into_task_center_returns_the_authoritative_terminal_snapshot() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let plan = router
            .plan(
                OperationKind::Copy,
                vec![Location::file("C:/source").expect("source")],
                Some(Location::file("C:/destination").expect("destination")),
            )
            .expect("Shell plan");
        let executor = RecordingExecutor {
            outcome: Ok(()),
            received: std::sync::Mutex::new(Vec::new()),
        };
        let mut tasks = TaskCenter::default();
        let executed = router
            .execute_windows_into_task_center(plan, &executor, &mut tasks)
            .expect("execute Shell plan");
        assert_eq!(executed.snapshot.state, TaskState::Succeeded);
        assert_eq!(tasks.snapshot(executed.task), Some(&executed.snapshot));
        assert_eq!(executed.events.len(), 3);
    }

    #[test]
    fn vfs_and_plugin_execution_write_failures_to_task_center() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let vfs = router
            .plan(
                OperationKind::Copy,
                vec![Location::parse("remote://server/source").expect("source")],
                Some(Location::parse("remote://server/destination").expect("destination")),
            )
            .expect("VFS plan");
        let plugin = router
            .plan(
                OperationKind::Copy,
                vec![Location::parse("plugin://provider/source").expect("source")],
                Some(Location::parse("plugin://provider/destination").expect("destination")),
            )
            .expect("plugin plan");
        let vfs_executor = RecordingVfsExecutor {
            outcome: Err(VfsExecutionError("offline".into())),
            received: std::sync::Mutex::new(Vec::new()),
        };
        let plugin_executor = RecordingPluginExecutor {
            outcome: Err(PluginExecutionError("denied".into())),
            received: std::sync::Mutex::new(Vec::new()),
        };
        let mut tasks = TaskCenter::default();
        let vfs = router
            .execute_vfs_into_task_center(vfs, &vfs_executor, &mut tasks)
            .expect("execute VFS");
        let plugin = router
            .execute_plugin_into_task_center(plugin, &plugin_executor, &mut tasks)
            .expect("execute plugin");
        assert_eq!(
            vfs.snapshot.state,
            TaskState::Failed {
                message: "offline".into()
            }
        );
        assert_eq!(
            plugin.snapshot.state,
            TaskState::Failed {
                message: "denied".into()
            }
        );
    }

    #[test]
    fn shell_copy_forwards_every_source_to_one_platform_operation() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let plan = router
            .plan(
                OperationKind::Copy,
                vec![
                    Location::file("C:/source-one").expect("first"),
                    Location::file("C:/source-two").expect("second"),
                ],
                Some(Location::file("C:/destination").expect("destination")),
            )
            .expect("Shell plan");
        let executor = RecordingExecutor {
            outcome: Ok(()),
            received: std::sync::Mutex::new(Vec::new()),
        };
        router
            .execute_windows_plan(plan, &executor)
            .expect("execute batch");
        assert!(matches!(
            executor
                .received
                .lock()
                .expect("recording executor lock")
                .as_slice(),
            [PlatformOperation::Copy { sources, .. }] if sources.len() == 2
        ));
    }

    #[test]
    fn failed_platform_execution_stays_a_failed_task_event() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let plan = router
            .plan(
                OperationKind::Delete,
                vec![Location::file("C:/source").expect("source")],
                None,
            )
            .expect("Shell plan");
        let executor = RecordingExecutor {
            outcome: Err(yazi_gui_platform::PlatformExecutionError(
                "access denied".into(),
            )),
            received: std::sync::Mutex::new(Vec::new()),
        };
        let (_, events) = router
            .execute_windows_plan(plan, &executor)
            .expect("dispatch succeeds");
        assert!(
            matches!(events.last(), Some(NormalizedTaskEvent::Failed { message, .. }) if message == "access denied")
        );
    }

    #[test]
    fn vfs_plan_is_executed_once_and_normalized_to_events() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let plan = router
            .plan(
                OperationKind::Move,
                vec![Location::parse("remote://server/source").expect("source")],
                Some(Location::parse("remote://server/destination").expect("destination")),
            )
            .expect("VFS plan");
        let executor = RecordingVfsExecutor {
            outcome: Ok(()),
            received: std::sync::Mutex::new(Vec::new()),
        };
        let (task, events) = router
            .execute_vfs_plan(plan, &executor)
            .expect("execute VFS plan");
        assert_eq!(
            events,
            vec![
                NormalizedTaskEvent::Queued { task },
                NormalizedTaskEvent::Running { task },
                NormalizedTaskEvent::Succeeded { task },
            ]
        );
        assert_eq!(
            executor
                .received
                .lock()
                .expect("recording VFS executor lock")
                .len(),
            1
        );
    }

    #[test]
    fn vfs_failure_is_a_failed_task_event_and_shell_plans_are_rejected() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let vfs_plan = router
            .plan(
                OperationKind::Copy,
                vec![Location::parse("remote://server/source").expect("source")],
                Some(Location::parse("remote://server/destination").expect("destination")),
            )
            .expect("VFS plan");
        let executor = RecordingVfsExecutor {
            outcome: Err(VfsExecutionError("remote connection lost".into())),
            received: std::sync::Mutex::new(Vec::new()),
        };
        let (_, events) = router
            .execute_vfs_plan(vfs_plan, &executor)
            .expect("dispatch VFS plan");
        assert!(
            matches!(events.last(), Some(NormalizedTaskEvent::Failed { message, .. }) if message == "remote connection lost")
        );

        let shell_plan = router
            .plan(
                OperationKind::Copy,
                vec![Location::file("C:/source").expect("source")],
                Some(Location::file("C:/destination").expect("destination")),
            )
            .expect("Shell plan");
        assert!(matches!(
            router.execute_vfs_plan(shell_plan, &executor),
            Err(DispatchError::InvalidOperation(message))
                if message == "only a YaziVfs plan may enter a VFS executor"
        ));
    }

    #[test]
    fn plugin_plan_is_executed_once_and_normalized_to_events() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let plan = router
            .plan(
                OperationKind::Rename,
                vec![Location::parse("plugin://provider/old").expect("source")],
                Some(Location::parse("plugin://provider/new").expect("destination")),
            )
            .expect("plugin plan");
        let executor = RecordingPluginExecutor {
            outcome: Ok(()),
            received: std::sync::Mutex::new(Vec::new()),
        };
        let (task, events) = router
            .execute_plugin_plan(plan, &executor)
            .expect("execute plugin plan");
        assert_eq!(
            events.last(),
            Some(&NormalizedTaskEvent::Succeeded { task })
        );
        assert_eq!(
            executor
                .received
                .lock()
                .expect("recording plugin executor lock")
                .len(),
            1
        );
    }

    #[test]
    fn plugin_failure_is_normalized_and_vfs_plans_are_rejected() {
        let mut router = DispatchRouter::new(Arc::new(RoutingCapabilities));
        let plugin_plan = router
            .plan(
                OperationKind::Move,
                vec![Location::parse("plugin://provider/source").expect("source")],
                Some(Location::parse("plugin://provider/destination").expect("destination")),
            )
            .expect("plugin plan");
        let executor = RecordingPluginExecutor {
            outcome: Err(PluginExecutionError("plugin permission denied".into())),
            received: std::sync::Mutex::new(Vec::new()),
        };
        let (_, events) = router
            .execute_plugin_plan(plugin_plan, &executor)
            .expect("dispatch plugin plan");
        assert!(
            matches!(events.last(), Some(NormalizedTaskEvent::Failed { message, .. }) if message == "plugin permission denied")
        );

        let vfs_plan = router
            .plan(
                OperationKind::Copy,
                vec![Location::parse("remote://server/source").expect("source")],
                Some(Location::parse("remote://server/destination").expect("destination")),
            )
            .expect("VFS plan");
        assert!(matches!(
            router.execute_plugin_plan(vfs_plan, &executor),
            Err(DispatchError::InvalidOperation(message))
                if message == "only a Plugin plan may enter a plugin executor"
        ));
    }

    #[test]
    fn yazi_scheduler_snapshots_map_to_one_normalized_task() {
        let mut adapter = YaziSchedulerAdapter::default();
        let started = adapter.apply(YaziTaskSnapshot {
            scheduler_task_id: 42,
            status: YaziTaskStatus::Started,
            completed: Some(5),
            total: Some(10),
            message: None,
        });
        let completed = adapter.apply(YaziTaskSnapshot {
            scheduler_task_id: 42,
            status: YaziTaskStatus::Succeeded,
            completed: Some(10),
            total: Some(10),
            message: None,
        });
        let started_task = match started.first() {
            Some(NormalizedTaskEvent::Queued { task }) => *task,
            _ => panic!("starts queued"),
        };
        let completed_task = match completed.last() {
            Some(NormalizedTaskEvent::Succeeded { task }) => *task,
            _ => panic!("completes succeeded"),
        };
        assert_eq!(started_task, completed_task);
        assert!(matches!(
            completed.last(),
            Some(NormalizedTaskEvent::Succeeded { .. })
        ));
    }

    #[test]
    fn yazi_scheduler_failure_preserves_its_message() {
        let mut adapter = YaziSchedulerAdapter::default();
        let events = adapter.apply(YaziTaskSnapshot {
            scheduler_task_id: 5,
            status: YaziTaskStatus::Failed,
            completed: None,
            total: None,
            message: Some("remote connection lost".into()),
        });
        assert!(
            matches!(events.last(), Some(NormalizedTaskEvent::Failed { message, .. }) if message == "remote connection lost")
        );
    }

    #[test]
    fn scheduler_snapshots_project_into_the_shared_task_center() {
        let mut adapter = YaziSchedulerAdapter::default();
        let mut tasks = TaskCenter::default();
        let running = adapter
            .apply_into_task_center(
                YaziTaskSnapshot {
                    scheduler_task_id: 90,
                    status: YaziTaskStatus::Started,
                    completed: Some(1),
                    total: Some(2),
                    message: None,
                },
                &mut tasks,
            )
            .expect("project start")
            .expect("events");
        assert_eq!(running.snapshot.state, TaskState::Running);
        assert_eq!(running.snapshot.completed, 1);
        let complete = adapter
            .apply_into_task_center(
                YaziTaskSnapshot {
                    scheduler_task_id: 90,
                    status: YaziTaskStatus::Succeeded,
                    completed: Some(2),
                    total: Some(2),
                    message: None,
                },
                &mut tasks,
            )
            .expect("project completion")
            .expect("events");
        assert_eq!(complete.task, running.task);
        assert_eq!(complete.snapshot.state, TaskState::Succeeded);
        assert_eq!(complete.snapshot.completed, 2);
    }

    #[test]
    fn frozen_runtime_jsonl_snapshots_preserve_scheduler_semantics() {
        let snapshot = parse_yazi_runtime_snapshot(
            r#"{"scheduler_task_id":7,"status":"failed","completed":3,"total":10,"message":"remote \"denied\""}"#,
        )
        .expect("valid relay snapshot");
        assert_eq!(snapshot.scheduler_task_id, 7);
        assert_eq!(snapshot.status, YaziTaskStatus::Failed);
        assert_eq!(snapshot.completed, Some(3));
        assert_eq!(snapshot.total, Some(10));
        assert_eq!(snapshot.message.as_deref(), Some("remote \"denied\""));
        assert!(parse_yazi_runtime_snapshot(
            r#"{"scheduler_task_id":7,"status":"mystery","completed":null,"total":null,"message":null}"#
        )
        .is_err());
    }

    #[test]
    fn watcher_consumes_only_matching_effects_inside_the_revision_window() {
        let mut reconciler = WatchReconciler::default();
        let source = Location::file("C:/source.txt").expect("source");
        let destination = Location::file("C:/destination").expect("destination");
        let plan = OperationPlan {
            id: PlanId(1),
            kind: OperationKind::Copy,
            sources: vec![source.clone()],
            destination: Some(destination.clone()),
            executor: ExecutorKind::WindowsShell,
            delete_capability: None,
            cancellation: CancellationPolicy::AfterCurrentItem,
            confirmation: Confirmation::NotRequired,
        };
        reconciler.expect(TaskId(7), &plan, 10);
        assert_eq!(
            reconciler.observe(WatchEvent {
                location: Location::file("C:/destination/source.txt").expect("created"),
                kind: WatchKind::Created,
                revision: 12,
            }),
            WatchDisposition::ConsumedExpected { task: TaskId(7) }
        );
        assert_eq!(
            reconciler.observe(WatchEvent {
                location: source,
                kind: WatchKind::Removed,
                revision: 12,
            }),
            WatchDisposition::RefreshExternal,
            "one expected event does not silence later unrelated/partial changes"
        );
    }

    #[test]
    fn watcher_does_not_consume_an_unrelated_destination_directory_change() {
        let mut reconciler = WatchReconciler::default();
        let source = Location::file("C:/source.txt").expect("source");
        let destination = Location::file("C:/destination").expect("destination");
        reconciler.expect(
            TaskId(11),
            &OperationPlan {
                id: PlanId(2),
                kind: OperationKind::Copy,
                sources: vec![source],
                destination: Some(destination.clone()),
                executor: ExecutorKind::WindowsShell,
                delete_capability: None,
                cancellation: CancellationPolicy::AfterCurrentItem,
                confirmation: Confirmation::NotRequired,
            },
            5,
        );
        assert_eq!(
            reconciler.observe(WatchEvent {
                location: destination,
                kind: WatchKind::Modified,
                revision: 6,
            }),
            WatchDisposition::RefreshExternal
        );
    }

    #[test]
    fn platform_watcher_overflow_always_requires_a_refresh() {
        let mut reconciler = WatchReconciler::default();
        assert_eq!(
            platform_watch_disposition(
                &mut reconciler,
                PlatformWatchEvent::RefreshRequired {
                    revision: 7,
                    reason: "notification buffer overflow".into(),
                },
            ),
            WatchDisposition::RefreshExternal
        );
    }

    #[test]
    fn platform_watcher_events_enter_the_same_reconciliation_path() {
        let mut reconciler = WatchReconciler::default();
        let source = Location::file("C:/source.txt").expect("source");
        reconciler.expect(
            TaskId(12),
            &OperationPlan {
                id: PlanId(12),
                kind: OperationKind::Delete,
                sources: vec![source.clone()],
                destination: None,
                executor: ExecutorKind::WindowsShell,
                delete_capability: Some(DeleteCapability::Recycle {
                    restore: true,
                    empty: true,
                }),
                cancellation: CancellationPolicy::AfterCurrentItem,
                confirmation: Confirmation::NotRequired,
            },
            3,
        );
        assert_eq!(
            platform_watch_disposition(
                &mut reconciler,
                PlatformWatchEvent::Changed {
                    location: source,
                    kind: PlatformWatchKind::Removed,
                    revision: 4,
                },
            ),
            WatchDisposition::ConsumedExpected { task: TaskId(12) }
        );
    }

    #[test]
    fn watcher_refreshes_unmatched_and_expired_events() {
        let mut reconciler = WatchReconciler::default();
        let source = Location::file("C:/source.txt").expect("source");
        reconciler.expect(
            TaskId(8),
            &OperationPlan {
                id: PlanId(3),
                kind: OperationKind::Delete,
                sources: vec![source.clone()],
                destination: None,
                executor: ExecutorKind::WindowsShell,
                delete_capability: Some(DeleteCapability::Recycle {
                    restore: true,
                    empty: true,
                }),
                cancellation: CancellationPolicy::AfterCurrentItem,
                confirmation: Confirmation::NotRequired,
            },
            1,
        );
        assert_eq!(
            reconciler.observe(WatchEvent {
                location: Location::file("C:/other.txt").expect("other"),
                kind: WatchKind::Created,
                revision: 2,
            }),
            WatchDisposition::RefreshExternal
        );
        assert_eq!(
            reconciler.observe(WatchEvent {
                location: source,
                kind: WatchKind::Removed,
                revision: 10,
            }),
            WatchDisposition::RefreshExternal
        );
    }

    fn request(id: u64, revision: u64) -> ListRequest {
        ListRequest {
            id: RequestId(id),
            location: Location::file("C:/folder").expect("location"),
            revision: LocationRevision(revision),
            cancellation: CancellationToken::default(),
        }
    }

    fn entry(key: &str, name: &str, is_directory: bool) -> Entry {
        Entry {
            stable_key: key.into(),
            location: Location::file(format!("C:/folder/{name}")).expect("entry location"),
            display_name: name.into(),
            is_directory,
            size_bytes: None,
        }
    }

    #[test]
    fn folder_snapshot_merges_pages_by_stable_key_and_sorts_directories_first() {
        let request = request(1, 1);
        let mut snapshot = FolderSnapshot::new(request.clone());
        assert!(snapshot.apply(ListEvent::Started {
            request: request.clone()
        }));
        assert!(snapshot.apply(ListEvent::Entries {
            request: request.clone(),
            entries: vec![
                entry("file-a", "alpha.txt", false),
                entry("dir-z", "Zoo", true)
            ],
        }));
        assert!(snapshot.apply(ListEvent::Entries {
            request: request.clone(),
            entries: vec![
                entry("file-a", "ALPHA.txt", false),
                entry("dir-a", "apps", true)
            ],
        }));
        assert!(snapshot.apply(ListEvent::Finished { request }));
        assert!(!snapshot.loading());
        assert_eq!(
            snapshot
                .entries()
                .into_iter()
                .map(|entry| entry.display_name.as_str())
                .collect::<Vec<_>>(),
            ["apps", "Zoo", "ALPHA.txt"]
        );
    }

    #[test]
    fn folder_snapshot_retains_every_entry_across_multiple_pages() {
        let request = request(9, 1);
        let mut snapshot = FolderSnapshot::new(request.clone());
        assert!(snapshot.apply(ListEvent::Started {
            request: request.clone()
        }));
        for page in 0..3 {
            assert!(
                snapshot.apply(ListEvent::Entries {
                    request: request.clone(),
                    entries: (0..128)
                        .map(|index| entry(
                            &format!("{page}-{index}"),
                            &format!("{page}-{index}"),
                            false
                        ))
                        .collect(),
                })
            );
        }
        assert!(snapshot.apply(ListEvent::Finished { request }));
        assert_eq!(snapshot.entry_count(), 384);
        assert_eq!(snapshot.entries().len(), 384);
    }

    #[test]
    fn folder_snapshot_rejects_stale_and_post_cancel_rows_and_filters_names() {
        let current = request(2, 2);
        let stale = request(1, 1);
        let mut snapshot = FolderSnapshot::new(current.clone());
        assert!(!snapshot.apply(ListEvent::Started { request: stale }));
        assert!(snapshot.apply(ListEvent::Started {
            request: current.clone()
        }));
        assert!(snapshot.apply(ListEvent::Entries {
            request: current.clone(),
            entries: vec![
                entry("a", "alpha.txt", false),
                entry("b", "beta.txt", false)
            ],
        }));
        assert!(snapshot.apply(ListEvent::Cancelled {
            request: current.clone()
        }));
        assert!(!snapshot.apply(ListEvent::Entries {
            request: current,
            entries: vec![entry("c", "gamma.txt", false)]
        }));
        assert_eq!(
            snapshot
                .filtered_entries("ph")
                .into_iter()
                .map(|entry| entry.display_name.as_str())
                .collect::<Vec<_>>(),
            ["alpha.txt"]
        );
    }

    #[test]
    fn folder_session_reduces_a_current_bridge_request() {
        let location = Location::file("C:/folder").expect("location");
        let engine: SharedEngine = Arc::new(
            MemoryEngine::default()
                .with_folder(location.clone(), vec![entry("first", "first.txt", false)]),
        );
        let mut bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        let mut session = FolderSession::default();

        session.begin(&mut bridge, location);
        let snapshot = session.load(&bridge).expect("loaded snapshot");
        assert!(!snapshot.loading());
        assert_eq!(
            snapshot
                .entries()
                .into_iter()
                .map(|entry| entry.stable_key.as_str())
                .collect::<Vec<_>>(),
            ["first"]
        );
    }

    #[test]
    fn folder_session_navigation_cancels_the_previous_request() {
        let first = Location::file("C:/first").expect("first");
        let second = Location::file("C:/second").expect("second");
        let engine: SharedEngine = Arc::new(
            MemoryEngine::default()
                .with_folder(first.clone(), vec![entry("first", "first.txt", false)])
                .with_folder(second.clone(), vec![entry("second", "second.txt", false)]),
        );
        let mut bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        let mut session = FolderSession::default();

        session.begin(&mut bridge, first);
        let stale = request(1, 1);
        session.begin(&mut bridge, second);
        assert!(!session.apply(
            &bridge,
            ListEvent::Entries {
                request: stale,
                entries: vec![entry("stale", "stale.txt", false)],
            }
        ));
        let snapshot = session.load(&bridge).expect("second snapshot");
        assert_eq!(
            snapshot
                .entries()
                .into_iter()
                .map(|entry| entry.stable_key.as_str())
                .collect::<Vec<_>>(),
            ["second"]
        );
    }

    #[test]
    fn folder_session_relists_current_location_for_expected_and_external_watcher_events() {
        let location = Location::file("C:/folder").expect("location");
        let child = Location::file("C:/folder/item.txt").expect("child");
        let engine: SharedEngine = Arc::new(
            MemoryEngine::default()
                .with_folder(location.clone(), vec![entry("item", "item.txt", false)]),
        );
        let mut bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        let mut session = FolderSession::default();
        let mut reconciler = WatchReconciler::default();
        session.begin(&mut bridge, location.clone());
        let _ = session.load(&bridge);
        let first_request = session.snapshot().expect("first snapshot").request.id;
        reconciler.expect(
            TaskId(20),
            &OperationPlan {
                id: PlanId(20),
                kind: OperationKind::Delete,
                sources: vec![child.clone()],
                destination: None,
                executor: ExecutorKind::WindowsShell,
                delete_capability: Some(DeleteCapability::Recycle {
                    restore: true,
                    empty: true,
                }),
                cancellation: CancellationPolicy::AfterCurrentItem,
                confirmation: Confirmation::NotRequired,
            },
            1,
        );
        assert_eq!(
            session.observe_platform_watch(
                &mut bridge,
                &mut reconciler,
                PlatformWatchEvent::Changed {
                    location: child,
                    kind: PlatformWatchKind::Removed,
                    revision: 2,
                },
            ),
            Some(WatchDisposition::ConsumedExpected { task: TaskId(20) })
        );
        let second_request = session.snapshot().expect("second snapshot").request.id;
        assert!(second_request > first_request);
        assert_eq!(
            session.observe_platform_watch(
                &mut bridge,
                &mut reconciler,
                PlatformWatchEvent::RefreshRequired {
                    revision: 3,
                    reason: "overflow".into(),
                },
            ),
            Some(WatchDisposition::RefreshExternal)
        );
        assert!(session.snapshot().expect("third snapshot").request.id > second_request);
        assert_eq!(
            session
                .snapshot()
                .expect("settled snapshot")
                .entries()
                .into_iter()
                .map(|entry| entry.stable_key.as_str())
                .collect::<Vec<_>>(),
            ["item"]
        );
    }

    #[test]
    fn watched_folder_session_replaces_watchers_and_pumps_external_events() {
        let first = Location::file("C:/first").expect("first");
        let second = Location::file("C:/second").expect("second");
        let engine: SharedEngine = Arc::new(
            MemoryEngine::default()
                .with_folder(first.clone(), vec![entry("one", "one.txt", false)])
                .with_folder(second.clone(), vec![entry("two", "two.txt", false)]),
        );
        let mut bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        let factory = FakeWatchFactory {
            senders: std::sync::Mutex::new(Vec::new()),
            stops: std::sync::Mutex::new(Vec::new()),
        };
        let mut session = WatchedFolderSession::default();
        let mut reconciler = WatchReconciler::default();
        session
            .navigate(&mut bridge, &factory, first)
            .expect("navigate first");
        session
            .navigate(&mut bridge, &factory, second.clone())
            .expect("navigate second");
        assert!(
            factory.stops.lock().expect("watch stops")[0]
                .load(std::sync::atomic::Ordering::Acquire)
        );
        factory.send(
            1,
            PlatformWatchEvent::Changed {
                location: Location::file("C:/second/external.txt").expect("external"),
                kind: PlatformWatchKind::Created,
                revision: 1,
            },
        );
        assert_eq!(
            session.pump(&mut bridge, &mut reconciler),
            vec![WatchDisposition::RefreshExternal]
        );
        assert_eq!(
            session
                .snapshot()
                .expect("snapshot")
                .entries()
                .into_iter()
                .map(|entry| entry.stable_key.as_str())
                .collect::<Vec<_>>(),
            ["two"]
        );
        session.stop().expect("stop watcher");
        assert!(
            factory.stops.lock().expect("watch stops")[1]
                .load(std::sync::atomic::Ordering::Acquire)
        );
    }

    #[test]
    fn watched_folder_session_coalesces_notifications_before_one_refresh() {
        let location = Location::file("C:/watched").expect("location");
        let engine: SharedEngine = Arc::new(
            MemoryEngine::default()
                .with_folder(location.clone(), vec![entry("item", "item.txt", false)]),
        );
        let mut bridge = Bridge::new(engine, Arc::new(FakeCapabilities));
        let factory = FakeWatchFactory {
            senders: std::sync::Mutex::new(Vec::new()),
            stops: std::sync::Mutex::new(Vec::new()),
        };
        let mut session = WatchedFolderSession::default();
        let mut reconciler = WatchReconciler::default();
        session
            .navigate(&mut bridge, &factory, location.clone())
            .expect("navigate");
        let initial_request = session.snapshot().expect("snapshot").request.id;
        for (name, kind) in [
            ("draft.txt", PlatformWatchKind::Created),
            ("draft.txt", PlatformWatchKind::Modified),
            ("final.txt", PlatformWatchKind::Created),
        ] {
            factory.send(
                0,
                PlatformWatchEvent::Changed {
                    location: Location::file(format!("C:/watched/{name}")).expect("child"),
                    kind,
                    revision: 1,
                },
            );
        }
        assert_eq!(session.poll(&mut reconciler).len(), 3);
        assert_eq!(
            session.snapshot().expect("not refreshed yet").request.id,
            initial_request
        );
        assert!(session.refresh(&mut bridge));
        assert!(session.snapshot().expect("one refresh").request.id > initial_request);
    }

    fn keys(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).into()).collect()
    }

    #[test]
    fn selection_model_supports_single_toggle_and_context_selection() {
        let visible = keys(&["a", "b", "c"]);
        let mut selection = SelectionModel::default();
        assert!(selection.select_only("b", &visible));
        assert_eq!(selection.selected(), &BTreeSet::from(["b".into()]));
        assert!(selection.toggle("c", &visible));
        assert_eq!(
            selection.selected(),
            &BTreeSet::from(["b".into(), "c".into()])
        );
        assert!(selection.select_context_target("c", &visible));
        assert_eq!(
            selection.selected(),
            &BTreeSet::from(["b".into(), "c".into()])
        );
        assert!(selection.select_context_target("a", &visible));
        assert_eq!(selection.selected(), &BTreeSet::from(["a".into()]));
        assert_eq!(selection.anchor(), Some("a"));
    }

    #[test]
    fn selection_model_selects_only_the_currently_visible_entries() {
        let visible = keys(&["a", "c"]);
        let mut selection = SelectionModel::default();
        assert!(selection.select_only("b", &keys(&["a", "b", "c"])));

        selection.select_all_visible(&visible);

        assert_eq!(
            selection.selected(),
            &BTreeSet::from(["a".into(), "c".into()])
        );
        assert_eq!(selection.anchor(), Some("a"));
    }

    #[test]
    fn selection_model_replaces_or_merges_geometric_hit_results() {
        let mut selection = SelectionModel::default();
        selection.select_only("a", &keys(&["a", "b", "c", "d"]));

        selection.select_hit_keys(&keys(&["b", "c"]), false);
        assert_eq!(
            selection.selected(),
            &BTreeSet::from(["b".into(), "c".into()])
        );
        assert_eq!(selection.anchor(), Some("b"));

        selection.select_hit_keys(&keys(&["a", "d"]), true);
        assert_eq!(
            selection.selected(),
            &BTreeSet::from(["a".into(), "b".into(), "c".into(), "d".into()])
        );
        assert_eq!(selection.anchor(), Some("a"));
    }

    #[test]
    fn selection_model_rebuilds_ranges_from_stable_anchor_after_resort() {
        let initial = keys(&["a", "b", "c", "d"]);
        let sorted_and_filtered = keys(&["d", "b", "a"]);
        let mut selection = SelectionModel::default();
        assert!(selection.select_only("b", &initial));
        assert!(selection.select_range("d", &initial));
        assert_eq!(
            selection.selected(),
            &BTreeSet::from(["b".into(), "c".into(), "d".into()])
        );

        assert!(selection.select_range("a", &sorted_and_filtered));
        assert_eq!(
            selection.selected(),
            &BTreeSet::from(["a".into(), "b".into()])
        );
        assert_eq!(selection.anchor(), Some("b"));
    }

    #[test]
    fn selection_model_uses_target_when_its_anchor_is_filtered_out() {
        let initial = keys(&["a", "b", "c"]);
        let filtered = keys(&["a", "c"]);
        let mut selection = SelectionModel::default();
        assert!(selection.select_only("b", &initial));
        assert!(selection.select_range("c", &filtered));
        assert_eq!(selection.selected(), &BTreeSet::from(["c".into()]));
        assert_eq!(selection.anchor(), Some("c"));
        assert!(!selection.toggle("missing", &filtered));
        assert_eq!(selection.selected(), &BTreeSet::from(["c".into()]));
    }

    #[test]
    fn selection_model_reconciles_removed_entries_without_treating_filter_as_removal() {
        let complete = keys(&["a", "b", "c"]);
        let after_refresh = keys(&["a", "c"]);
        let mut selection = SelectionModel::default();
        assert!(selection.select_only("b", &complete));
        assert!(selection.toggle("c", &complete));

        selection.reconcile_directory_keys(&complete);
        assert_eq!(
            selection.selected(),
            &BTreeSet::from(["b".into(), "c".into()])
        );
        assert_eq!(selection.anchor(), Some("c"));

        // A filter never calls `reconcile_directory_keys`; only a completed
        // directory snapshot may remove keys from selection.
        selection.reconcile_directory_keys(&after_refresh);
        assert_eq!(selection.selected(), &BTreeSet::from(["c".into()]));
        assert_eq!(selection.anchor(), Some("c"));
    }

    #[test]
    fn folder_session_lists_all_four_local_fixture_entries() {
        let fixture =
            std::env::temp_dir().join(format!("yazi-gui-bridge-four-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&fixture);
        std::fs::create_dir_all(&fixture).expect("fixture dir");
        for name in ["delta.txt", "alpha.txt", "charlie.txt", "bravo.txt"] {
            std::fs::write(fixture.join(name), name).expect("fixture file");
        }
        let location = Location::file(fixture.to_string_lossy()).expect("location");
        let mut bridge = Bridge::new(Arc::new(LocalFileEngine), Arc::new(FakeCapabilities));
        let mut session = FolderSession::default();
        session.begin(&mut bridge, location);
        let snapshot = session.load(&bridge).expect("snapshot");
        assert_eq!(snapshot.entry_count(), 4);
        assert_eq!(
            snapshot
                .entries()
                .into_iter()
                .map(|entry| entry.display_name.as_str())
                .collect::<Vec<_>>(),
            ["alpha.txt", "bravo.txt", "charlie.txt", "delta.txt"]
        );
        let _ = std::fs::remove_dir_all(&fixture);
    }
}
