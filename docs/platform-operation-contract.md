# Platform operations, delete and threading decisions

This document takes effect before any file write, drag & drop or TaskCenter implementation. It fixes three decisions that must be settled first: the single operation executor, delete semantics for non-local locations, and the Windows COM/OLE threading model.

## 1. The single `OperationDispatcher`

`yazi-gui-application` converts user intent into an immutable `OperationPlan` but never executes it. `yazi-gui-bridge::OperationDispatcher` is the only object allowed to start a write task; a plan binds exactly one executor and produces exactly one `TaskId`.

```text
UI intent
  → PlanBuilder (preflight, capabilities, conflicts, user resolution)
  → OperationDispatcher::dispatch(plan)
  → WindowsShellExecutor | YaziVfsExecutor | PluginExecutor
  → NormalizedTaskEvent stream
  → TaskCenter + watcher reconciliation
```

Forbidden: the UI calling `IFileOperation` directly; a Yazi actor writing files and then asking the Shell; the same copy/move/delete submitted to both the scheduler and COM. Yazi's operation/task model still provides the plan, progress, cancel, retry, error and watcher-coordination abstractions; the executor is chosen solely by location/provider.

### 1.1 Executor routing

| `Location` / capability | Executor | Rationale |
|---|---|---|
| Local NTFS/FAT/exFAT path resolvable by the Windows Shell namespace | `WindowsShellExecutor` | `IFileOperation` gives the Recycle Bin, system conflicts, ACL/Shell behavior and Explorer consistency. |
| UNC, mapped drives | Probe Shell capability first; `WindowsShellExecutor` if supported, else `YaziVfsExecutor` | Never assume a network location has a Recycle Bin or usable Shell. |
| `trash://` | `TrashExecutor` | restore, empty and permanent cleanup only go through the trash provider API. |
| `remote://`, SFTP, other Yazi VFS | `YaziVfsExecutor` | The provider is the filesystem authority; keep its copy/upload/download/rename semantics. |
| archive/disk image or read-only VFS | no write executor | PlanBuilder returns `Unsupported`; the UI disables the action and shows why. |
| plugin provider explicitly allowing writes | `PluginExecutor` | Only the operation capabilities the provider declares. |

`NormalizedTaskEvent` unifies `Queued/Running/Progress/WaitingForConflict/Cancelled/Succeeded/Failed`. COM progress, Yazi `Transmit` and plugin progress are all mapped inside their adapters; the UI never depends on an executor's raw events.

### 1.2 Operation plan

```rust
struct OperationPlan {
    id: PlanId,
    kind: OperationKind,
    sources: Vec<Location>,
    destination: Option<Location>,
    executor: ExecutorKind,
    capabilities: PlanCapabilities,
    conflict_policy: ConflictPolicy,
    deletion: Option<DeletionDisposition>,
    cancellation: CancellationPolicy,
    confirmation: ConfirmationRequirement,
    expected_effects: Vec<WatchExpectation>,
}
```

PlanBuilder must fix the executor and `DeletionDisposition` and show them to the user before submission. Conflicts resolvable before execution are resolved up front; conflicts discovered mid-run become `WaitingForConflict`, resumed from the same TaskCenter dialog. Cancellation semantics are declared by the executor: cancel immediately, cancel after the current file finishes, or unsafe to cancel; the UI must not pretend an instant stop.

## 2. Delete, Recycle Bin and unrecoverable operations

"Delete goes to the Recycle Bin by default" only holds when the plan's `DeletionDisposition::Recycle` was confirmed by the capability probe. Every provider must explicitly return:

```rust
enum DeleteCapability {
    Recycle { restore: bool, empty: bool },
    Permanent { supported: bool },
    Unsupported { reason: SharedString },
}
```

| Location | Default delete | GUI | Permanent delete |
|---|---|---|---|
| Local Shell filesystem | Recycle | `AlertDialog` explains the move to the Windows Recycle Bin; open/restore/empty supported | only via Shift+Delete or the danger menu action; second confirmation |
| UNC / network share | recycle only if the capability probe passes; otherwise the default delete does not run | dialog clearly states "no Recycle Bin here; files will be permanently deleted"; the user must choose `Delete permanently` | only after explicit confirmation |
| `trash://` | n/a | "Restore" and "Empty"; Empty is a danger action | confirm before Empty |
| remote VFS | recycle only if the provider reports it; otherwise show the provider's permanent-delete semantics | never masquerade a remote delete as local recycling | provider supports + confirm |
| archive / read-only VFS | disabled | menu disabled with reason shown | disabled |

The `OperationPlan` stores that disposition, provider, recoverability and confirmation copy. The user must not be able to permanently delete at a non-recyclable location through a "default Delete".

## 3. COM/OLE/GPUI threading model

### 3.1 Thread roles

| Thread/runtime | Apartment | Responsibilities | Forbidden |
|---|---|---|---|
| GPUI UI thread | STA, with a Windows message pump | window, input, GPUI render, `IDropTarget`, drag visuals, dialogs, sending platform requests to the broker | blocking file I/O, waiting on COM operations, synchronous thumbnail/PDF decoding |
| `WindowsComBroker` dedicated thread | STA, `CoInitializeEx(COINIT_APARTMENTTHREADED)`, continuous message pump | `IFileOperation`, Shell items, Recycle Bin, OLE `IDataObject` conversion, Shell dialogs/property UI | touching GPUI entities directly or running on a Tokio worker |
| Tokio/Yazi scheduler | MTA / no COM assumption | VFS, scanning, MIME, preview decode, Yazi tasks, caches, plugin workers | calling STA-bound Shell interfaces or holding UI/COM interface pointers |

`WindowsComBroker` receives serialized `PlatformRequest`s over a request channel and reports back through `NormalizedTaskEvent` / `PlatformEvent`. COM interfaces, `IDataObject` and HWNDs never cross thread boundaries; only paths, serializable PIDL substitutes, drop descriptors, operation plans and result DTOs cross threads.

### 3.2 Drag & drop

* External Explorer → GPUI: the UI thread's `IDropTarget` receives the OLE callback, extracts `CF_HDROP`/Shell descriptors and immediately converts them into an `ExternalDropPayload`; complex Shell data is parsed through the broker so only DTOs come back to the UI.
* GPUI → Explorer: builds a short-lived `IDataObject` from `DragPayload::Entries`; its lifetime is managed by the UI-thread OLE drag loop, and the actual operation still goes through OperationDispatcher.
* Inside GPUI: uses `on_drag` / `drag_over` / `on_drop` for visuals; a drop only submits a plan — it never moves files directly.

### 3.3 Cancellation and the watcher loop

When the COM broker receives a cancel it uses whatever cancel path the executor offers and maps the actual state back to the task. Every plan records `expected_effects` (sources, destination, short revision/time window); the watcher first tries to consume a matching event, then refreshes the folder snapshot normally. Unmatched or out-of-window events are treated as external changes. This way we neither miss failures/partial completion by "ignoring every self-generated watcher event" nor re-apply UI mutations twice.

## 4. POC acceptance

Phase A must complete these minimum experiments and write the logs/results into `docs/decisions/`:

1. GPUI UI thread + broker STA start, shutdown and abnormal teardown without deadlock.
2. `IFileOperation` local copy/move/rename/recycle progress, conflict and cancel mapping.
3. Explorer ↔ GPUI drag & drop including Ctrl/Shift/Alt effects, UNC targets and cancel.
4. `DeleteCapability` and dialog copy for UNC, read-only locations, `trash://` and mock remote/archive providers.
5. Watcher loop: this app's copy/move/delete racing an external Explorer edit ends with the snapshot matching disk and selection unmoved.

Until these POCs pass, phase B may not assume any specific COM, Recycle-Bin or operation-executor implementation as "decided".
