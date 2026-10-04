# Interaction and component specification

## 1. Component principles

`gpui-component` provides generic, stable desktop components; every part touching file semantics, 100k-item performance, band selection or operation feedback is custom-built in `yazi-gui-viewport` / `yazi-gui-ui`. Just because the library ships `Table`, `Tree` or `List` does not make them usable for the main file view: that view needs stable keys, async row updates, a rubber band, multi-select, D&D, a thumbnail cache and cross-directory selection.

| Scenario | Component / implementation | Notes |
|---|---|---|
| Window root | `Root`, `WindowExt`, `TitleBar`, `WindowBorder` | After `gpui_component::init`, assemble theme, root and borderless window behavior uniformly. |
| App menu | `AppMenuBar`; Windows native menu adapter | Mouse menu and shortcuts share `AppAction`. |
| Left navigation | `Sidebar`, `SidebarGroup`, `SidebarMenu` | Home, favorites, history, devices, mounts, VFS providers. |
| Path bar | `Breadcrumb` + `InputGroup` + `Input` + history/combobox | Clickable segments when not editing; clicking the address area switches to URI/path editing and completion. |
| Tabs | `TabBar` / `Tab` | Middle-click close, drag reorder, tab context menu, dirty-task close confirmation. |
| Split panes | `ResizablePanelGroup` + `ResizablePanel` | Left nav, main view, preview; layout persists per window. |
| Main file area | custom `FileViewport` over `VirtualList` / `v_virtual_list` | `DataTable` is not a substitute. |
| Directory tree | custom lazy `LocationTree`, reusing `Tree`'s input/theme patterns | Async expand; needs VFS capability, loading and error nodes. |
| Context menu | `ContextMenuExt` / `ContextMenu` | Content generated live from selection, MIME, capability and plugin actions. |
| Tool dropdowns | `DropdownMenu`, `Popover`, `Select`, `Combobox` | Sort, view, filters, Open With. |
| Search & commands | `Command` / `CommandState` + `Input` | Three scopes: `Ctrl+P` commands, `Ctrl+F` current-directory find, global search. |
| Dialogs | `Dialog`, `AlertDialog`, `Sheet` | New, rename, conflict, delete, properties, permissions, settings. |
| Text input | `Input` / `Editor` | Address, rename, bulk create, shell; IME must be POC-tested. |
| Tasks | `Dock` (bottom-dockable) + `List` + `Progress` + `StatusBar` | Queue, details, output, cancel, retry. |
| Notifications | `Notification` | Non-blocking success/failure/recovery notices; dangerous actions must not rely on a toast alone. |
| Preview | custom `PreviewPane` + `Scroll` + `SyntaxHighlighter` | Media/archive/PDF produce GUI resources via presenters. |
| Settings | `Setting`, `Form`, `Switch`, `Select`, `Slider`, `Radio` | Maps GUI preferences and importable Yazi config. |
| Loading/empty | `Skeleton`, `Spinner`, `Empty`, `Alert` | Progressive loading must never be replaced by a blocking blank window. |

## 2. Main window layout

```text
┌ AppMenu / TitleBar ──────────────────────────────────────────────┐
├ [Back][Forward][Up] [Breadcrumb / address input] [Search] [View][Sort] ┤
│ Sidebar        │ TabBar                                            │
│ favorites,     │ ┌ FileViewport ─────────────────┐ ┌ PreviewPane ┐ │
│ history,       │ │ details / list / thumbnail grid │ │ dockable/   │ │
│ drives, tree,  │ │ band-select, D&D, hover, keys   │ │ closable,   │ │
│ VFS            │ └────────────────────────────────┘ │ hover/pin   │ │
│                │                                    └─────────────┘ │
├ StatusBar: location, selection, capacity, background-task summary ─┤
└ Bottom Dock: TaskCenter / Search results / Log (expand on demand) ──┘
```

Three columns by default, but preview, navigation and the task Dock can each be closed, resized by drag or reset. Default mouse usage does not depend on Vim keys; Yazi bindings are an opt-in `KeyboardProfile::Yazi` coexisting with standard Windows shortcuts.

## 3. FileViewport: final behavior

### 3.1 View modes

| Mode | Presentation | Interaction |
|---|---|---|
| Details | custom header + virtualized equal-height `FileRow`; name, date, type, size, permission, owner, Git/status columns | header click sorts; column widths drag; column menu picks visible columns; double-click opens. |
| List | single/compact multi-column file names, icons, secondary metadata | high-density browsing; type-ahead and range select supported. |
| Grid | custom 2-D virtual grid; each cell is thumbnail, name, status marks | adjustable cell size; thumbnails requested only for the viewport + prefetch range; stacked preview while dragging. |

`VirtualList` only does viewport clipping and scroll anchoring; `FileViewport` itself owns row/grid geometry, stable entry keys, hit-testing, selection, the drag session and thumbnail leases. Details supports a pinned header; the grid recomputes column counts on resize without re-scanning the directory.

### 3.2 Mouse and touchpad

| Input | Behavior |
|---|---|
| Single click on blank | clears this directory's selection; keeps the cross-directory yank clipboard. |
| Single click on item | selects it and sets hover/focus; requests preview asynchronously. |
| Ctrl + click | toggles that item's selection; others unchanged. |
| Shift + click | contiguous range select from the selection anchor to the item; range rebuilt by stable key after sort/filter. |
| Double-click file | resolves the opener via Yazi `open.rules`; folders navigate; VFS routes by provider capability. |
| Right click | selects the target first if unselected, then opens the context menu; blank area shows the directory menu. |
| Press-drag on blank | rubber-band select; row rectangles for details/list, cell intersection for grid; Ctrl merges with the existing selection. |
| Drag selected items | produces `DragPayload::Entries`; a float shows count/primary icon; droppable onto folders, breadcrumb, sidebar, tabs, external Explorer. |
| External files dragged in | `IDataObject` converts into an operation plan; droppable onto the main area, folder rows, navigation locations, tabs. |
| Wheel/touchpad | smooth scrolling; throttled hover preview; never steals scrolling from the address input or dialogs. |
| Side buttons | back/forward honoring navigation history. |

Modifier mapping for drop effects: no modifier = platform default (same-volume move / cross-volume copy); Ctrl forces copy; Shift forces move; Alt forces a link. A target that cannot accept the operation shows a reject style — never guess after the drop.

### 3.3 Keyboard compatibility

Standard Windows shortcuts always work: `Ctrl+C/X/V/A`, `F2`, `Delete`, `Shift+Delete`, `Alt+Enter`, `Ctrl+L`, `Alt+Left/Right/Up`, `F5`, `Esc`, `Enter`, arrow keys and type-ahead. The Yazi profile additionally maps `h/j/k/l`, the `g` prefix, `y/x/p`, visual, find, filter, sort, tab, task, help and shell commands onto the same `AppAction`; no feature is reachable only by keyboard.

## 4. Menus and commands

### 4.1 File-item context menu

`ContextMenu` is built by `ContextMenuBuilder` from a `SelectionContext`, in this order:

1. `Open` (default, bold), `Open with…` (`Combobox` + opener history), `Preview` (pin/close).
2. `Cut`, `Copy`, `Paste into…`, `Copy path`, `Copy URL`, `Copy filename`.
3. `Rename`, `Bulk rename…`, `Create link…` (absolute / relative / hardlink).
4. `Add to favorites`, `Share / Send to` (shown only once provider/Windows Shell implements it).
5. `Archive`, `Extract here…`, `Mount / Unmount`, `Download`, decided by MIME and VFS/plugin capability.
6. `Move to Recycle Bin`, `Delete permanently…`.
7. `Properties`, `Reveal in Explorer`, plugin-injected actions.

Every item shows its shortcut, disabled reason or availability. On multi-select, "Open" batches per the Yazi opener rules; dangerous actions first show an operation-plan summary.

### 4.2 Address, search and commands

* Address bar: each `Breadcrumb` segment navigates on click; double-click or `Ctrl+L` switches to `InputGroup`; paste path/URI, `~` expansion, history and `cd` completion come from the engine.
* Current-directory filter: toolbar funnel button + `Input`, live-applies Yazi Filter semantics (smart/case/regex) and highlights row names; closing restores the original snapshot.
* find: `Ctrl+F` is a repeatable find inside the current folder, highlighting matches with `n/N` navigation; it does not replace filter.
* search: a separate `Dock` results page; providers use `fd`, `rg`, a Yazi custom search engine or VFS search capability; the scope is shown explicitly.
* command palette: `Command`, searching all `AppAction`s, plugin commands, recent locations and openers; parameterized commands open a `Sheet` or `Dialog`.

## 5. File operation UI

All writes follow `Intent → OperationPlan → ConflictResolution → Task`. The UI never writes files directly.

| Operation | Component and flow |
|---|---|
| New | toolbar `Button` / blank-area context menu; `Dialog` with `Input` + file/folder radio; a trailing `/` keeps Yazi semantics. |
| Bulk create | `Sheet` + multi-line `Editor`; shows normalized targets and conflict counts live. |
| Rename | single item uses inline `Input`; multiple items use a `Sheet` with pattern/preview `DataTable`, confirmed before applying. |
| Copy/Cut/Paste | `ClipboardState` maintains both the Windows clipboard and Yazi `Yanked`; paste plans first, then tasks. |
| Move/copy conflicts | `Dialog`: source/target, same-name items, replace/skip/keep-both/rename/apply-to-all; unavailable policies explain why. |
| Delete | default `AlertDialog` → Recycle Bin; permanent delete requires a second dangerous confirmation showing count, total size and the unrecoverable notice. |
| Link | `Dialog` picks absolute/relative/symbolic/hard, making Windows reparse/permission outcomes explicit. |
| Shell | `Editor` in a `Sheet` with cwd/selection token hints; non-blocking commands enter the TaskCenter; blocking commands occupy a task instead of freezing the window. |
| Tasks | `List` inside the `Dock`; each row has `Progress`, speed, remaining, source/target; expandable output/error; `Button` cancel/retry/skip. |

## 6. PreviewPane

Preview requests fire only after the mouse hover is stable for 150 ms, selection changes, or the user pins; stale `generation` results are discarded. Type-to-presenter mapping is decided jointly by Yazi previewer/preloader rules and GUI capabilities.

| Type | GUI presenter | Components |
|---|---|---|
| Folder | file stats, tree, recent items, permissions/capacity | `Scroll` + custom metadata grid + `Progress` (recursive stats) |
| Text/code/JSON | truncation, wrapping, search, highlight, scroll | `Scroll` + `SyntaxHighlighter`; huge text reads streamed |
| Image/SVG | full image or pre-decoded thumbnail, zoom, pixels/EXIF | custom GPU image canvas + `Scroll` + metadata popover |
| Video/audio | key frame, duration, cover, waveform/metadata; can invoke system playback | custom media presenter; `Button` plays via the default opener |
| PDF | first page and paging, zoom, page numbers | PDF raster presenter + `Scroll`; adjacent pages prefetched in background |
| archive/disk image | read-only directory table, sizes, extract action | custom virtual `FileViewport`; Yazi archive provider |
| font | glyph specimen, metadata | custom font specimen presenter |
| symlink/VFS/trash/error | target, status, action buttons or diagnostics | `Alert` / `DescriptionList` / `Button` |

Yazi's terminal image protocols (Kitty/Sixel/iTerm/Chafa/Überzug) are not migrated because GPUI uploads textures directly; the user sees an equal or better preview, not a terminal-protocol simulation.

## 7. Settings, help and accessibility

The settings window uses a `Sidebar` of categories: Appearance, Navigation & Views, Preview & Cache, File Operations, Search, Extensions, Keybindings, Yazi Import, Advanced. Each `Form` / `Setting` item shows its immediate effect, default value and a restore button. Yazi `yazi.toml`, `keymap.toml` and `theme.toml` are handled through an "import and preview the diff" `Dialog` — original config is never silently rewritten.

The help page uses a `Command`-searchable action registry plus `DataTable`; it shows both Windows and Yazi profile keys. Every clickable control must carry AccessKit names/states; keyboard focus, screen readers, zoom, light/dark theme, high contrast and Chinese IME are release gates.
