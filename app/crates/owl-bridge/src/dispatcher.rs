//! Single write authority for `owl-bridge`.
//!
//! Every file mutation routes through `yazi_gui_bridge::DispatchRouter` so
//! `WindowsShellExecutor` (STA COM `IFileOperation`) handles local `file://`
//! writes and `VfsOperationExecutor` handles `trash://` / `sftp://` (while
//! `archive://` explicitly rejects writes). No operation ever executes through
//! both Shell and VFS.

use crate::fs_provider::{format_system_time, local_path_string, normalize_local_path};
use crate::protocol::ConflictItemDto;
use crate::remote_transfer::{
    ConflictPolicy, ProgressFn, RealTransport, RemoteTransport, TransferControl, TransferReport,
};
use crate::{recycle, remote, remote_transfer};
use anyhow::{Context as _, Result, bail};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

fn lock_or_recover<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}
use yazi_gui_bridge::{
    DispatchError, DispatchRouter, ExecutorKind, NormalizedTaskEvent, OperationKind, OperationPlan,
    TaskCenter, VfsExecutionError, VfsOperationExecutor,
};
use yazi_gui_engine::Location;
use yazi_gui_platform::{
    DeleteCapability, LocalShellCapability, LocationCapabilities, OperationCapabilities,
};
use yazi_gui_platform_windows::WindowsShellExecutor;

#[derive(Clone, Debug)]
pub enum UndoAction {
    Rename { from: PathBuf, to: PathBuf },
    MoveBack { moved: Vec<(PathBuf, PathBuf)> },
    DeleteCreated { created: Vec<PathBuf> },
}

/// Provider capability oracle covering `file://`, `trash://`, `archive://`, and
/// every remote VFS scheme (`sftp`/`ftp`/`ftps`/`ftpes`/`webdav`/`webdavs`).
struct BridgeCapabilities {
    windows_shell: Arc<WindowsShellExecutor>,
}

impl LocationCapabilities for BridgeCapabilities {
    fn delete_capability(&self, location: &Location) -> DeleteCapability {
        let s = location.as_str();
        if s.starts_with("file://") {
            self.windows_shell.delete_capability(location)
        } else if s.starts_with("trash://") || remote::is_remote_url(s) {
            DeleteCapability::Permanent { supported: true }
        } else if s.starts_with("archive://") {
            DeleteCapability::Unsupported {
                reason: "Archives are read-only containers; extract first.".into(),
            }
        } else {
            DeleteCapability::Unsupported {
                reason: format!("Unsupported delete provider for {s}"),
            }
        }
    }
}

impl OperationCapabilities for BridgeCapabilities {
    fn local_shell_capability(&self, location: &Location) -> LocalShellCapability {
        if location.as_str().starts_with("file://") {
            self.windows_shell.local_shell_capability(location)
        } else {
            LocalShellCapability::Unavailable
        }
    }
}

/// VFS write executor for non-local providers (`trash://` and remote URLs).
/// Never calls Windows `IFileOperation`. Copy/Move touching a remote URL run
/// through the remote transfer executor (ADR 0077).
struct BridgeVfsExecutor {
    transport: Mutex<Arc<dyn RemoteTransport>>,
    /// Policy, cancel flag and progress of the transfer being dispatched.
    control: Mutex<TransferControl>,
    last_report: Mutex<Option<TransferReport>>,
}

impl BridgeVfsExecutor {
    fn new() -> Self {
        Self {
            transport: Mutex::new(Arc::new(RealTransport)),
            control: Mutex::new(TransferControl::default()),
            last_report: Mutex::new(None),
        }
    }

    fn transport(&self) -> Arc<dyn RemoteTransport> {
        Arc::clone(&lock_or_recover(&self.transport))
    }
}

impl VfsOperationExecutor for BridgeVfsExecutor {
    fn execute(&self, plan: &OperationPlan) -> std::result::Result<(), VfsExecutionError> {
        let Some(first) = plan.sources.first() else {
            return Err(VfsExecutionError("empty sources".into()));
        };
        let scheme_str = first.as_str();
        if matches!(plan.kind, OperationKind::Copy | OperationKind::Move) {
            let dest = plan
                .destination
                .as_ref()
                .ok_or_else(|| VfsExecutionError("transfer requires destination".into()))?;
            let sources: Vec<String> = plan
                .sources
                .iter()
                .map(|l| l.as_str().to_string())
                .collect();
            if remote_transfer::involves_remote(&sources, dest.as_str()) {
                let ctl = lock_or_recover(&self.control).clone();
                let transport = self.transport();
                let report = remote_transfer::transfer(
                    transport.as_ref(),
                    plan.kind == OperationKind::Move,
                    &sources,
                    dest.as_str(),
                    &ctl,
                )
                .map_err(|e| VfsExecutionError(format!("{e:#}")))?;
                *lock_or_recover(&self.last_report) = Some(report);
                return Ok(());
            }
        }
        if scheme_str.starts_with("archive://") {
            return Err(VfsExecutionError(
                "Archives are read-only; extract files to modify them.".into(),
            ));
        }
        if scheme_str.starts_with("trash://") {
            return match plan.kind {
                OperationKind::PermanentDelete => {
                    let bins: Vec<String> = plan
                        .sources
                        .iter()
                        .filter_map(|l| l.as_str().strip_prefix("trash://").map(String::from))
                        .collect();
                    recycle::purge_items(&bins)
                        .map(|_| ())
                        .map_err(|e| VfsExecutionError(e.to_string()))
                }
                _ => Err(VfsExecutionError(
                    "Only restore, permanent delete, and empty are supported in trash://".into(),
                )),
            };
        }
        if remote::is_remote_url(scheme_str) {
            return match plan.kind {
                OperationKind::PermanentDelete => {
                    for src in &plan.sources {
                        remote::delete_remote(src.as_str(), None)
                            .map_err(|e| VfsExecutionError(e.to_string()))?;
                    }
                    Ok(())
                }
                OperationKind::Rename => {
                    let dst = plan
                        .destination
                        .as_ref()
                        .ok_or_else(|| VfsExecutionError("rename requires destination".into()))?;
                    remote::rename_remote(first.as_str(), dst.as_str(), None)
                        .map_err(|e| VfsExecutionError(e.to_string()))
                }
                _ => Err(VfsExecutionError(format!(
                    "Remote VFS operation {:?} not supported directly",
                    plan.kind
                ))),
            };
        }
        Err(VfsExecutionError(format!(
            "No VFS executor for location: {scheme_str}"
        )))
    }
}

pub fn to_location(raw: &str) -> Result<Location> {
    let trimmed = raw.trim();
    if trimmed.contains("://") {
        Location::parse(trimmed).map_err(|e| anyhow::anyhow!(e.to_string()))
    } else {
        let norm = local_path_string(&normalize_local_path(trimmed));
        Location::file(&norm).map_err(|e| anyhow::anyhow!(e.to_string()))
    }
}

pub struct BridgeDispatcher {
    shell: Arc<WindowsShellExecutor>,
    router: Mutex<DispatchRouter>,
    task_center: Mutex<TaskCenter>,
    vfs: BridgeVfsExecutor,
    undo_stack: Mutex<Vec<UndoAction>>,
    redo_stack: Mutex<Vec<UndoAction>>,
    cancel_flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl BridgeDispatcher {
    pub fn new(shell: Arc<WindowsShellExecutor>) -> Self {
        let caps = Arc::new(BridgeCapabilities {
            windows_shell: Arc::clone(&shell),
        });
        Self {
            shell,
            router: Mutex::new(DispatchRouter::new(caps)),
            task_center: Mutex::new(TaskCenter::default()),
            vfs: BridgeVfsExecutor::new(),
            undo_stack: Mutex::new(Vec::new()),
            redo_stack: Mutex::new(Vec::new()),
            cancel_flags: Mutex::new(HashMap::new()),
        }
    }

    pub fn register_cancel(&self, task_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        lock_or_recover(&self.cancel_flags).insert(task_id.to_string(), Arc::clone(&flag));
        flag
    }

    pub fn unregister_cancel(&self, task_id: &str) {
        lock_or_recover(&self.cancel_flags).remove(task_id);
    }

    pub fn cancel_task(&self, task_id: &str) -> bool {
        if let Some(flag) = lock_or_recover(&self.cancel_flags).get(task_id) {
            flag.store(true, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    pub fn undo_redo_counts(&self) -> (usize, usize) {
        (
            lock_or_recover(&self.undo_stack).len(),
            lock_or_recover(&self.redo_stack).len(),
        )
    }

    fn push_undo(&self, action: UndoAction) {
        let mut u = lock_or_recover(&self.undo_stack);
        u.push(action);
        if u.len() > 24 {
            u.remove(0);
        }
        lock_or_recover(&self.redo_stack).clear();
    }

    /// Swap the remote transport (tests use an in-memory server).
    #[cfg(test)]
    pub(crate) fn set_remote_transport(&self, transport: Arc<dyn RemoteTransport>) {
        *lock_or_recover(&self.vfs.transport) = transport;
    }

    /// Detect destination collisions before dispatching Copy or Move.
    pub fn check_conflicts(
        &self,
        sources: &[String],
        dest_dir: &str,
    ) -> Result<Vec<ConflictItemDto>> {
        if remote_transfer::involves_remote(sources, dest_dir) {
            // ADR 0077: list the remote destination / stat local targets.
            return remote_transfer::find_conflicts(
                self.vfs.transport().as_ref(),
                sources,
                dest_dir,
            );
        }
        if dest_dir.contains("://") && !dest_dir.starts_with("file://") {
            return Ok(Vec::new());
        }
        let dst_root = normalize_local_path(dest_dir);
        let mut conflicts = Vec::new();
        for src_raw in sources {
            let src = normalize_local_path(src_raw);
            let Some(name) = src.file_name() else {
                continue;
            };
            let target = dst_root.join(name);
            if target.exists() && target != src {
                let sm = fs::metadata(&src).ok();
                let tm = fs::metadata(&target).ok();
                let (s_mod, _) = format_system_time(sm.as_ref().and_then(|m| m.modified().ok()));
                let (t_mod, _) = format_system_time(tm.as_ref().and_then(|m| m.modified().ok()));
                conflicts.push(ConflictItemDto {
                    name: name.to_string_lossy().into_owned(),
                    source_path: local_path_string(&src),
                    target_path: local_path_string(&target),
                    source_size: sm.map(|m| m.len()).unwrap_or(0),
                    target_size: tm.map(|m| m.len()).unwrap_or(0),
                    source_modified: s_mod,
                    target_modified: t_mod,
                });
            }
        }
        Ok(conflicts)
    }

    fn execute_plan(&self, plan: OperationPlan) -> Result<u64> {
        let mut router = lock_or_recover(&self.router);
        let mut tc = lock_or_recover(&self.task_center);
        let res = match plan.executor {
            ExecutorKind::WindowsShell => {
                router.execute_windows_into_task_center(plan, self.shell.as_ref(), &mut tc)
            }
            ExecutorKind::YaziVfs => router.execute_vfs_into_task_center(plan, &self.vfs, &mut tc),
            ExecutorKind::Plugin => {
                return Err(anyhow::anyhow!("Plugin executor not configured"));
            }
        };
        let executed = res.map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?;
        for ev in &executed.events {
            if let NormalizedTaskEvent::Failed { message, .. } = ev {
                bail!("{message}");
            }
        }
        Ok(executed.task.0)
    }

    pub fn dispatch_copy_or_move(
        &self,
        is_move: bool,
        sources: &[String],
        dest_dir: &str,
        conflict_policy: &str, // "rename" | "replace" | "skip"
    ) -> Result<(u64, usize)> {
        self.dispatch_copy_or_move_with_progress(
            is_move,
            sources,
            dest_dir,
            conflict_policy,
            None,
            None,
        )
    }

    /// Copy/Move with an optional cancel flag and progress sink. Local plans
    /// go to the Windows Shell; anything touching a remote URL goes to the
    /// remote executor (ADR 0077), which honours both. One executor per plan.
    pub fn dispatch_copy_or_move_with_progress(
        &self,
        is_move: bool,
        sources: &[String],
        dest_dir: &str,
        conflict_policy: &str,
        cancel: Option<Arc<AtomicBool>>,
        progress: Option<ProgressFn>,
    ) -> Result<(u64, usize)> {
        if sources.is_empty() {
            bail!("No source items selected");
        }
        if remote_transfer::involves_remote(sources, dest_dir) {
            return self.dispatch_remote_transfer(
                is_move,
                sources,
                dest_dir,
                TransferControl {
                    policy: ConflictPolicy::parse(conflict_policy),
                    cancel,
                    progress,
                },
            );
        }
        let dst_path = normalize_local_path(dest_dir);
        let mut filtered_sources = Vec::new();
        let mut created_for_undo = Vec::new();
        let mut moved_for_undo = Vec::new();

        for src_raw in sources {
            let src_path = normalize_local_path(src_raw);
            let Some(name) = src_path.file_name() else {
                continue;
            };
            let target_path = dst_path.join(name);
            if target_path.exists() && target_path != src_path {
                match conflict_policy {
                    "skip" => continue,
                    "replace" => {
                        // Recycle/remove existing target via dispatcher before copy/move
                        // so IFileOperation does not create "name (2)" under FOF_RENAMEONCOLLISION.
                        let target_loc = to_location(&local_path_string(&target_path))?;
                        let plan = {
                            let mut router = lock_or_recover(&self.router);
                            router
                                .plan(OperationKind::Delete, vec![target_loc], None)
                                .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
                        };
                        self.execute_plan(plan)?;
                    }
                    _ => {
                        // "rename" — WindowsShellExecutor uses FOF_RENAMEONCOLLISION naturally.
                    }
                }
            }
            filtered_sources.push(to_location(src_raw)?);
            if is_move {
                moved_for_undo.push((src_path, target_path));
            } else {
                created_for_undo.push(target_path);
            }
        }

        if filtered_sources.is_empty() {
            return Ok((0, 0));
        }

        let count = filtered_sources.len();
        let dst_loc = to_location(dest_dir)?;
        let kind = if is_move {
            OperationKind::Move
        } else {
            OperationKind::Copy
        };
        let plan = {
            let mut router = lock_or_recover(&self.router);
            router
                .plan(kind, filtered_sources, Some(dst_loc))
                .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
        };
        let task_id = self.execute_plan(plan)?;

        if is_move && !moved_for_undo.is_empty() {
            self.push_undo(UndoAction::MoveBack {
                moved: moved_for_undo,
            });
        } else if !is_move && !created_for_undo.is_empty() {
            self.push_undo(UndoAction::DeleteCreated {
                created: created_for_undo,
            });
        }
        Ok((task_id, count))
    }

    /// Remote Copy/Move: one plan through the router (→ `YaziVfs`). No undo
    /// entry: undoing would be another transfer or a non-recoverable delete.
    fn dispatch_remote_transfer(
        &self,
        is_move: bool,
        sources: &[String],
        dest_dir: &str,
        control: TransferControl,
    ) -> Result<(u64, usize)> {
        let locations = sources
            .iter()
            .map(|s| to_location(s))
            .collect::<Result<Vec<_>>>()?;
        let dst_loc = to_location(dest_dir)?;
        let kind = if is_move {
            OperationKind::Move
        } else {
            OperationKind::Copy
        };
        let plan = {
            let mut router = lock_or_recover(&self.router);
            router
                .plan(kind, locations, Some(dst_loc))
                .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
        };
        if plan.executor != ExecutorKind::YaziVfs {
            bail!("Remote transfers must run on the remote executor");
        }
        *lock_or_recover(&self.vfs.control) = control;
        *lock_or_recover(&self.vfs.last_report) = None;
        let res = self.execute_plan(plan);
        *lock_or_recover(&self.vfs.control) = TransferControl::default();
        let task_id = res?;
        let count = lock_or_recover(&self.vfs.last_report)
            .take()
            .map(|r| r.items)
            .unwrap_or(0);
        Ok((task_id, count))
    }

    pub fn dispatch_rename(&self, source: &str, new_name: &str) -> Result<u64> {
        let clean = new_name.trim();
        if clean.is_empty() || clean.contains(['\\', '/']) {
            bail!("Invalid target name: {new_name}");
        }
        let src_loc = to_location(source)?;
        let dst_loc = if remote::is_remote_url(source) {
            Location::parse(remote::sibling_url(source, clean)?)
                .map_err(|e| anyhow::anyhow!(e.to_string()))?
        } else {
            let src_path = normalize_local_path(source);
            let parent = src_path
                .parent()
                .context("Cannot determine parent folder for rename")?;
            let dst_path = parent.join(clean);
            to_location(&local_path_string(&dst_path))?
        };

        let plan = {
            let mut router = lock_or_recover(&self.router);
            router
                .plan(
                    OperationKind::Rename,
                    vec![src_loc.clone()],
                    Some(dst_loc.clone()),
                )
                .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
        };
        let task_id = self.execute_plan(plan)?;

        if let (Ok(from), Ok(to)) = (src_loc.file_path(), dst_loc.file_path()) {
            self.push_undo(UndoAction::Rename { from, to });
        }
        Ok(task_id)
    }

    pub fn dispatch_delete(
        &self,
        sources: &[String],
        permanent: bool,
        confirmed: bool,
    ) -> Result<u64> {
        if sources.is_empty() {
            bail!("No items selected to delete");
        }
        let locs: Vec<Location> = sources
            .iter()
            .map(|s| to_location(s))
            .collect::<Result<_>>()?;
        let kind = if permanent {
            OperationKind::PermanentDelete
        } else {
            OperationKind::Delete
        };
        let plan = {
            let mut router = lock_or_recover(&self.router);
            let p = router
                .plan(kind, locs, None)
                .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?;
            if permanent {
                if !confirmed {
                    bail!("Permanent deletion requires explicit confirmation");
                }
                router
                    .confirm(p)
                    .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
            } else {
                p
            }
        };
        self.execute_plan(plan)
    }

    pub fn dispatch_link(
        &self,
        source: &str,
        dest_dir: &str,
        link_name: &str,
        kind: &str, // "symlink" | "hardlink" | "relative"
    ) -> Result<u64> {
        let src_path = normalize_local_path(source);
        let dst_dir = normalize_local_path(dest_dir);
        let dst_path = dst_dir.join(link_name);

        if kind == "relative" {
            // Compute relative target if possible, still routed via WindowsShellExecutor symlink.
            let rel_target = src_path
                .strip_prefix(&dst_dir)
                .map(|r| r.to_path_buf())
                .unwrap_or_else(|_| src_path.clone());
            // For relative symlink creation on Windows we still route through platform symlink when absolute,
            // or create relative link directly if relative path differs.
            if rel_target.is_relative() {
                #[cfg(windows)]
                {
                    if src_path.is_dir() {
                        std::os::windows::fs::symlink_dir(&rel_target, &dst_path).with_context(
                            || format!("Create relative dir symlink {}", dst_path.display()),
                        )?;
                    } else {
                        std::os::windows::fs::symlink_file(&rel_target, &dst_path).with_context(
                            || format!("Create relative file symlink {}", dst_path.display()),
                        )?;
                    }
                    self.push_undo(UndoAction::DeleteCreated {
                        created: vec![dst_path],
                    });
                    return Ok(0);
                }
            }
        }

        let op_kind = if kind == "hardlink" {
            OperationKind::HardLink
        } else {
            OperationKind::Symlink
        };
        let src_loc = to_location(&local_path_string(&src_path))?;
        let dst_loc = to_location(&local_path_string(&dst_path))?;
        let plan = {
            let mut router = lock_or_recover(&self.router);
            router
                .plan(op_kind, vec![src_loc], Some(dst_loc))
                .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
        };
        let task_id = self.execute_plan(plan)?;
        self.push_undo(UndoAction::DeleteCreated {
            created: vec![dst_path],
        });
        Ok(task_id)
    }

    pub fn create_items(
        &self,
        dir_path: &str,
        names: &[String],
        is_folder: bool,
    ) -> Result<Vec<String>> {
        if dir_path.starts_with("archive://") || dir_path.starts_with("trash://") {
            bail!("Cannot create items inside read-only or virtual location: {dir_path}");
        }
        let base = normalize_local_path(dir_path);
        let mut created = Vec::new();
        let mut created_paths = Vec::new();
        for raw in names {
            let clean = raw.trim();
            if clean.is_empty() {
                continue;
            }
            let target = base.join(clean);
            if is_folder {
                // An existing folder is never reported as created: undo would
                // otherwise delete a folder (and its contents) it never made.
                if target.exists() {
                    continue;
                }
                if let Some(p) = target.parent() {
                    fs::create_dir_all(p)?;
                }
                match fs::create_dir(&target) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(e) => {
                        return Err(e)
                            .with_context(|| format!("Create folder {}", target.display()));
                    }
                }
            } else {
                if let Some(p) = target.parent() {
                    fs::create_dir_all(p)?;
                }
                if !target.exists() {
                    fs::write(&target, b"")
                        .with_context(|| format!("Create file {}", target.display()))?;
                }
            }
            created.push(clean.to_string());
            created_paths.push(target);
        }
        if !created_paths.is_empty() {
            self.push_undo(UndoAction::DeleteCreated {
                created: created_paths,
            });
        }
        Ok(created)
    }

    /// Create a file from a Windows `ShellNew` or minimal valid OOXML template,
    /// recording it on the undo stack through the single write authority.
    pub fn create_from_template(
        &self,
        dir_path: &str,
        ext: &str,
        requested_name: Option<&str>,
    ) -> Result<crate::shell_new::CreatedTemplateFile> {
        if dir_path.starts_with("archive://")
            || dir_path.starts_with("trash://")
            || dir_path.starts_with("search://")
            || remote::is_remote_url(dir_path)
        {
            bail!("Cannot create template files inside read-only or virtual location: {dir_path}");
        }
        let base = normalize_local_path(dir_path);
        let created = crate::shell_new::create_from_template(&base, ext, requested_name)?;
        self.push_undo(UndoAction::DeleteCreated {
            created: vec![created.path.clone()],
        });
        Ok(created)
    }

    pub fn undo(&self) -> Result<String> {
        let action = {
            let mut u = lock_or_recover(&self.undo_stack);
            u.pop().context("Nothing to undo")?
        };
        match action {
            UndoAction::Rename { from, to } => {
                let to_loc = to_location(&local_path_string(&to))?;
                let from_loc = to_location(&local_path_string(&from))?;
                let plan = {
                    let mut router = lock_or_recover(&self.router);
                    router
                        .plan(OperationKind::Rename, vec![to_loc], Some(from_loc))
                        .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
                };
                self.execute_plan(plan)?;
                lock_or_recover(&self.redo_stack).push(UndoAction::Rename {
                    from: from.clone(),
                    to: to.clone(),
                });
                Ok(format!(
                    "Undid rename: {} -> {}",
                    file_leaf(&to),
                    file_leaf(&from)
                ))
            }
            UndoAction::MoveBack { moved } => {
                for (orig, current) in &moved {
                    if current.exists()
                        && let Some(orig_dir) = orig.parent()
                    {
                        let cur_loc = to_location(&local_path_string(current))?;
                        let dst_loc = to_location(&local_path_string(orig_dir))?;
                        let plan = {
                            let mut router = lock_or_recover(&self.router);
                            router
                                .plan(OperationKind::Move, vec![cur_loc], Some(dst_loc))
                                .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
                        };
                        self.execute_plan(plan)?;
                    }
                }
                let n = moved.len();
                lock_or_recover(&self.redo_stack).push(UndoAction::MoveBack { moved });
                Ok(format!("Moved {n} item(s) back"))
            }
            UndoAction::DeleteCreated { created } => {
                let existing: Vec<Location> = created
                    .iter()
                    .filter(|p| p.exists())
                    .filter_map(|p| to_location(&local_path_string(p)).ok())
                    .collect();
                if !existing.is_empty() {
                    let plan = {
                        let mut router = lock_or_recover(&self.router);
                        router
                            .plan(OperationKind::Delete, existing, None)
                            .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
                    };
                    self.execute_plan(plan)?;
                }
                Ok(format!("Recycled {} newly created item(s)", created.len()))
            }
        }
    }

    pub fn redo(&self) -> Result<String> {
        let action = {
            let mut r = lock_or_recover(&self.redo_stack);
            r.pop().context("Nothing to redo")?
        };
        match action {
            UndoAction::Rename { from, to } => {
                let from_loc = to_location(&local_path_string(&from))?;
                let to_loc = to_location(&local_path_string(&to))?;
                let plan = {
                    let mut router = lock_or_recover(&self.router);
                    router
                        .plan(OperationKind::Rename, vec![from_loc], Some(to_loc))
                        .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
                };
                self.execute_plan(plan)?;
                lock_or_recover(&self.undo_stack).push(UndoAction::Rename {
                    from: from.clone(),
                    to: to.clone(),
                });
                Ok(format!(
                    "Redid rename: {} -> {}",
                    file_leaf(&from),
                    file_leaf(&to)
                ))
            }
            UndoAction::MoveBack { moved } => {
                for (orig, target) in &moved {
                    if orig.exists()
                        && let Some(target_dir) = target.parent()
                    {
                        let src_loc = to_location(&local_path_string(orig))?;
                        let dst_loc = to_location(&local_path_string(target_dir))?;
                        let plan = {
                            let mut router = lock_or_recover(&self.router);
                            router
                                .plan(OperationKind::Move, vec![src_loc], Some(dst_loc))
                                .map_err(|e| anyhow::anyhow!(format_dispatch_error(e)))?
                        };
                        self.execute_plan(plan)?;
                    }
                }
                let n = moved.len();
                lock_or_recover(&self.undo_stack).push(UndoAction::MoveBack { moved });
                Ok(format!("Redid move of {n} item(s)"))
            }
            UndoAction::DeleteCreated { .. } => {
                bail!("Cannot redo deletion of previously created items");
            }
        }
    }
}

fn file_leaf(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| p.to_string_lossy().into_owned())
}

fn format_dispatch_error(err: DispatchError) -> String {
    match err {
        DispatchError::EmptySources => "No source items provided".into(),
        DispatchError::DeleteCapabilityRequired => "Delete capability check required".into(),
        DispatchError::UnsupportedDelete(r) => r,
        DispatchError::PermanentDeleteRequiresConfirmation => {
            "PERMANENT_DELETE_REQUIRES_CONFIRMATION: This location has no Recycle Bin; permanent deletion requires confirmation.".into()
        }
        DispatchError::DuplicatePlan => "Duplicate operation plan rejected".into(),
        DispatchError::InvalidOperation(m) => m,
    }
}
