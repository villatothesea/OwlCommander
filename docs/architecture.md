# Final architecture and product contract

## 1. The final product

OwlCommander is a full graphical file manager, not a TUI skin. The default experience targets the mouse, touchpads and Windows users; Yazi's keyboard commands, Lua automation, async tasks, plugin model, virtual filesystem, preview pipeline and config semantics all remain first-class capabilities.

The final version supports: local disks, UNC paths, Yazi VFS/remote locations, the Recycle Bin, multiple windows and tabs, list/details/thumbnail-grid views, native drag & drop, full file operations, filter/find/global-or-provider search, all built-in preview kinds, task management, external openers, Yazi config import, a Yazi Lua extension host and a terminal-edition fallback.

### Non-goals

* We do not attempt to translate Ratatui pixel buffers into GPUI controls.
* Explorer is not the capability ceiling; Yazi's VFS, Lua, bulk actions, task scheduling and plugin capabilities must be preserved.
* We do not promise that unmodified third-party **terminal UI** plugins repaint in place; see the plugin compatibility contract in `yazi-compatibility.md`. That is an unavoidable boundary of the GUI rewrite, not a problem solvable by wrapping.

## 2. Layers

```text
┌───────────────────────────────────────────────────────────────────────┐
│ gpui-shell                                                            │
│ Window, TitleBar, Menu, Tabs, Sidebar, Dock, Dialog, Notification     │
├───────────────────────────────────────────────────────────────────────┤
│ yazi-gui-ui                                                           │
│ FileViewport, PreviewPane, Operation UI, Search, Settings, PluginHost │
├───────────────────────────────────────────────────────────────────────┤
│ yazi-gui-application                                                  │
│ Reducer, Action dispatcher, Window session, Command registry, DTO     │
├───────────────────────────────────────────────────────────────────────┤
│ yazi-gui-bridge                                                       │
│ Stable Engine API, event stream, request cancel, Plugin UI IR, ACL    │
├───────────────────────────────────────────────────────────────────────┤
│ yazi-engine (headless core of the frozen Yazi fork)                   │
│ Core/VFS/FS/Scheduler/Watcher/Plugin/Runner/Config/DDS                │
├───────────────────────────────────────────────────────────────────────┤
│ platform-windows                                                      │
│ COM Shell, IFileOperation, Recycle Bin, D&D, thumbnails, apps, IME    │
└───────────────────────────────────────────────────────────────────────┘
```

Dependencies flow downward only. The GUI may never touch `std::fs` or the Windows Shell directly; the engine may never reference GPUI types. Plugins and the GUI exchange only `GuiEvent`, `GuiCommand`, `GuiView` (a restricted serialized UI description) and file DTOs.

## 3. Cargo workspace

```text
app/crates/
├─ yazi-gui-app/                # main, init, window lifecycle, DI
├─ yazi-gui-ui/                 # GPUI Entities, views, theme & component assembly
├─ yazi-gui-viewport/           # high-performance FileViewport: list, grid, band-select, D&D
├─ yazi-gui-preview/            # PreviewController, text/image/media/archive presenters
├─ yazi-gui-application/        # commands, reducers, window/tab session
├─ yazi-gui-bridge/             # engine facade, DTOs, event protocol, cancellation
├─ yazi-gui-engine/             # UI-free engine extracted/wrapped from vendor/yazi
├─ yazi-gui-plugin-host/        # Lua runtime, Yazi plugin adapter, GuiView IR
├─ yazi-gui-storage/            # SQLite: workspace, history, favorites, layout, cache index
├─ yazi-gui-platform/           # platform traits, pure interfaces and test fakes
├─ yazi-gui-platform-windows/   # Windows implementation
└─ yazi-gui-testkit/            # virtual filesystem, time, Shell, D&D and screenshot test doubles
```

## 4. Engine API

`yazi-gui-bridge` is the only cross-layer entry; every request carries a `RequestId`, `LocationRevision` and `CancellationToken`. Leaving a directory, switching tabs or closing preview cancels low-priority work; late results are discarded by revision. File writes additionally go through the single `OperationDispatcher`, whose provider/capability, COM-thread and delete-degradation rules live in [platform operations, delete & threading decisions](platform-operation-contract.md).

```rust
pub trait FileEngine {
    async fn list(&self, request: ListRequest) -> Result<FolderSnapshot>;
    async fn inspect(&self, location: Location) -> Result<EntryMetadata>;
    async fn execute(&self, plan: OperationPlan) -> Result<TaskId>;
    async fn preview(&self, request: PreviewRequest) -> Result<PreviewHandle>;
    async fn search(&self, request: SearchRequest) -> Result<SearchHandle>;
    async fn open(&self, request: OpenRequest) -> Result<OpenDisposition>;
    fn subscribe(&self) -> EventStream<EngineEvent>;
}
```

`Location` keeps Yazi's `Url` semantics and never degrades to `PathBuf`: `file://`, `trash://`, `remote://`, search providers and archive/VFS URIs must all be expressible. `Entry` must carry a stable key, URL, display name, raw name, file type, MIME, attributes, symlink/VFS capabilities, Git/plugin decorations and a revision.

## 5. State model

Each window has a `WindowSession`; each tab has an independent `TabSession`:

```text
TabSession
├─ Location + BackStack + ForwardStack
├─ FolderSnapshot + sort/filter/find state
├─ SelectionModel (single, range, multi, cross-directory yanked set)
├─ ViewMode (details/list/grid) + viewport scroll anchor
├─ PreviewState (pinned/hovered, seek, generation, error)
├─ OpenWith / dialog / context-menu transient state
└─ Request generations + cancellation handles
```

Globally shared: clipboard/yank, task center, plugin runtime, config, mounts and watchers, DDS, thumbnail in-memory LRU. SQLite persists window layout, each tab's recent locations, favorites, history, view settings, column widths, search history, the preview cache index and task records; it never persists unfinished dangerous file operations.

## 6. Async, tasks and file consistency

* The GPUI thread only handles input, reducers and painting; directory enumeration, MIME, VFS, thumbnails, PDF/video frames, hashing, ripgrep and copy/move all run on Tokio / the Yazi scheduler.
* Reuse Yazi's existing worker classes and priority semantics: fetch/preview for visible items outranks prefetch, operation tasks outrank cache cleaning, plugin workers have their own caps.
* The list streams basic entries first, then fills MIME, size, Git and thumbnails concurrently; sorting updates stably once metadata completes under the current definition, and must never cause the row under the cursor to jump mid-click.
* Watcher events are coalesced/debounced and applied per directory revision; app-originated operations produce tagged events to avoid duplicate refreshes and selection loss.
* Every `OperationPlan` is preflighted before starting: capabilities, same-path conflicts, identical source/target, permissions, disk space and overwrites; `OperationDispatcher` is the only module with write authority. The Yazi scheduler and `IFileOperation` must never each execute the same request once.

## 7. Windows platform contract

`yazi-gui-platform-windows` provides:

* `IFileOperation` / Shell API: executes copy, move, rename, delete, progress, the system conflict UX and the Recycle Bin only for the `WindowsShellLocal` provider; every other provider is always executed by its Yazi VFS executor.
* `IDataObject`, `IDropTarget`, `CF_HDROP`: Explorer ↔ app and in-app drag & drop; copy/move/link effects shown per Ctrl/Shift/Alt.
* Shell item icons, file types, associated apps, Open With, Properties, Reveal in Explorer.
* Windows long paths, drive letters, UNC, reparse points, ACLs, read-only/hidden/system attributes, UAC/permission-failure mapping.
* Windows Search, the Recycle Bin or Shell namespace providers mapped onto `Location` through adapters without leaking COM details into the engine.

All system file dialogs, property pages and "Open with" go through the Windows Shell — we never fake their permission semantics ourselves.
