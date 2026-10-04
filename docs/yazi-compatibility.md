# Yazi capability compatibility matrix

## 1. Precise definition of the compatibility promise

The goal: **every built-in user-reachable capability** of the frozen Yazi baseline `a228e69…` is usable in the GUI, and Yazi config, Lua functional plugins, VFS and the task protocol get controlled GUI adaptations. It is *not* a claim that any third-party plugin's terminal drawing code can appear unmodified inside GPUI.

Every added or migrated capability must register an implementation entry, automated tests and manual Windows acceptance in this matrix; without an entry it does not count as "compatible".

Status definitions: `reuse` = call frozen Yazi logic directly; `extract` = move logic out of terminal coupling in the Yazi fork then call it; `adapt` = keep the protocol but drive it with a GUI presenter; `new` = a new layer required by the GUI/Windows; `fallback` = explicitly handed to the original Yazi TUI or an external program, reachable from the GUI.

## 2. Core browsing and selection

| Yazi capability | GUI behavior | Engine path | Status |
|---|---|---|---|
| Folder, paging, async load, watch | streaming FileViewport, loading/error nodes, auto directory refresh | `yazi-fs`, `yazi-vfs`, watcher, scheduler | reuse + adapt |
| URL, local/trash/remote/VFS location | address bar, breadcrumb, sidebar providers, tab history | `Url`/`UrlBuf`, VFS engine | reuse + adapt |
| back / forward / leave / enter / cd / follow | toolbar, mouse double-click, breadcrumb, shortcuts | `Tab`, `Backstack`, `History`, `follow` | extract |
| multi-tab, rename, sort, swap, close | GPUI TabBar, independent session and persistence | `Tabs`, `Tab` | extract |
| hover, cursor, visual mode, cross-directory selection | mouse hover, single/range/band select, Yanked clipboard | `Selected`, `Visual`, `Yanked` | extract + new |
| hidden, symlink, linemode, sort | toolbar view popover, column/metadata settings | `FilesSorter`, `Filter`, sort preferences | reuse + adapt |
| filter, find, find next/previous | filter input, find bar and highlight | `Filter`, `Finder` | extract + adapt |
| `copy path/url/name` | context menu and command palette | Yazi copy actors, platform clipboard | extract + new |

## 3. File operations and tasks

| Yazi capability | GUI behavior | Engine path | Status |
|---|---|---|---|
| yank / unyank / paste / force paste | Windows clipboard + GUI yank state, conflict dialog (skip/overwrite/rename); `unyank`/`paste --force`/invert-selection/clear wired | `Yanked`, VFS copy/rename | extract + adapt |
| copy / move / progress / cancel / retry | TaskCenter Dock, cancellable tasks, error recovery | scheduler, `Transmit`, task actors | reuse + adapt |
| create / bulk create | Dialog / Sheet | create actor, VFS create | extract + adapt |
| rename / bulk rename | inline input / rename sheet preview | rename, bulk_rename actors | extract + adapt |
| symlink / relative symlink / hardlink | link dialog with admin/permission notes | VFS symlink/hard_link | reuse + adapt |
| trash / restore / empty / permanent remove | Recycle Bin / trash location / dangerous confirm | Yazi trash protocol + Windows Shell adapter | adapt + new |
| open / interactive open / opener rules | double click, Open With popover | `[open]`, `[opener]`, runner | reuse + adapt |
| reveal / external shell / shell block | `--reveal` argv/DDS positioning, `;`/`:` command line (`$0..$9`/`$@` placeholders, blocking-mode output into the task pane), Explorer reveal | runner / Windows Shell | reuse + adapt |
| archive extract, download / upload | context menu + task plan, driven by provider capabilities | runner, VFS/provider, plugin action | adapt |
| task inspect / output / cancel | task pane inline output tail + per-task cancel (`w`) | scheduler / task actors | extract + adapt |

## 4. Preview and media

| Yazi capability | GUI counterpart | Implementation |
|---|---|---|
| preload / peek / seek / spot | hover-delayed prefetch, PreviewPane, pinned Spot sheet, media/PDF/text scrolling | keep the preload/preview plugin job protocol; a GUI presenter emits resources |
| image decode, cache, bound, allocation | GPU texture cache + disk thumbnail cache honoring `tasks.image_alloc`/`image_bound` | reuse Yazi's image-decode policy or the same-version decoder; the GUI owns texture lifetime |
| text/code/json preview | syntax highlighter, giant-file chunking, find | Yazi preview rules + gpui-component highlighter |
| video / PDF / font / archive preview | key frame/PDF raster/glyph/archive virtual folder | Yazi plugin/preloader protocol + Windows/GUI presenters |
| terminal graphics protocols | no direct UI; the original TUI fallback may use the original protocol | GUI uploads GPU textures directly — functional replacement, not protocol emulation |

## 5. Config, theme, input and interaction layer

| Yazi capability | GUI counterpart | Status |
|---|---|---|
| `yazi.toml` manager/preview/tasks/open/opener/plugin | Importer shows a field-level diff; the engine reads the original semantics while GUI settings store independent overrides | reuse + adapt |
| `keymap.toml` | `KeyboardProfile::Yazi` parser registered onto GPUI Actions; the Windows profile stays separate | extract + new |
| `theme.toml` | semantic tokens mapped onto the GPUI Theme, never terminal color escapes | adapt |
| input / confirm / pick / which / notify / help / cmp | `Input`/`Dialog`/`Combobox`/`Command`/`Notification`/help view | new, keeping action and config semantics |
| mouse / DnD | GPUI pointer events + Windows OLE drop; full source/target semantics | new + platform adapt |
| DDS / pubsub / IPC | UDP `{kind,path}` event bus + `--emit`/single-instance argv forwarding + `reveal`/`cd` events; no `ya` CLI suite (0026) | reuse + adapt |
| file chooser mode / cwd-file | `yazi-gui --chooser-*`, the caller receives the selection; CLI/TUI-compatible entry retained | extract + new |

## 6. Lua, plugins, package manager and VFS

> **Status update (see `docs/decisions/0026`)**: embedding a Lua plugin runtime is **deferred / not wired this round**. The user-perceptible value of upstream plugins (fd/rg/fzf/zoxide search, preview, jump) is already implemented natively in Rust; sections 6.1/6.3 below remain as the design path *if* plugins are ever adopted — not a current compatibility promise. The provider seam (search sources/previewers/spotter sources/VFS domains) is kept internally; future extensibility should prefer an external-process plugin model (manifest + JSON stdio) over embedding mlua.

### 6.1 Plugin tiers (deferred, see 0026)

1. **Functional plugins**: fetcher, preloader, previewer, spotter, entry, background tasks, pubsub, file operations, VFS providers. Keep the existing `mlua`, `yazi-plugin`, `yazi-runner` protocols; the compatibility promise only covers plugins that pass capability detection and never call TUI-only APIs. At freeze time, generate a plugin inventory recording per-plugin status: pass, needs GUI entry, TUI fallback, or unsupported.
2. **UI-requesting plugins**: no Ratatui buffer. Provide a `GuiView` IR: list, form, text, image, progress, buttons, menu, dialog, sheet, notification, WebView (isolated and explicitly permitted). Lua returns a UI tree and action ids; Rust maps them onto GPUI components and calls events back into Lua.
3. **Terminal-UI plugins**: plugins that depend directly on `ya.render`, TUI cells/positions or ANSI terminal behavior cannot automatically become native GUI. The adapter detects capabilities at install/load time and offers three outcomes: compatible IR, a plugin-author-provided `gui` entry, or an explicit "open this location in the original Yazi TUI" fallback. No silent failure and no false compatibility claims.

The GUI edition's plugin manifest adds:

```toml
[gui]
api = 1
entry = "main"
surfaces = ["context_menu", "preview", "sheet"]
permissions = ["filesystem.read", "filesystem.write", "process.spawn"]
```

This makes "all Yazi capabilities" achievable on an explicit, evolvable runtime contract rather than disguising a TUI renderer as a GUI API.

### 6.2 VFS

Every Yazi VFS provider enters the GUI as `Location`, capabilities, async `read_dir`, metadata, copy/create/remove/rename, download/upload, stamp and error. The main view, preview, operation plans and search must never assume a local `Path`. Network loss, expired auth and stale/absent files appear as actionable error nodes in the FileViewport; downloads/uploads join the same TaskCenter.

**Implementation status (0028)**: `sftp://` is now a pane-level provider — `MidColumnPanel.remote` holds a `RemoteSession`, and address bar/breadcrumb/history/cd/up all route through the scheme branch of `navigate_to`; listings fill asynchronously without blocking render; mkdir/rename/delete/upload/download run through the remote executor (a dedicated thread, not the local `FileOp` queue); remote delete is permanent with no undo. Not implemented: remote preview fetch caching, remote→remote transfers, remote drop targets, and the unified `yazi_vfs.rs` trait abstraction (the pane holds the session directly).

### 6.3 Official/common extension acceptance

At freeze time, collect the plugin/theme inventory installable from Yazi's official package manager into `docs/compatibility/plugin-inventory.md`, categorized per the three tiers above. Functional plugins like Git integration, mount manager, search engines, trash, archive and previewers must have GUI acceptance; every pure functional plugin must pass the Lua contract test without GUI changes. Theme conversion and Yazi keymap import should ship screenshot/action golden tests.

## 7. Yazi command surface that must not be dropped

Every public operation under `yazi-actor/src/mgr` maps to an `AppAction`, including: arrow, back, bulk create/rename, cd, close, copy, create, displace, download, enter, escape, filter, find, follow, forward, hardlink, hidden, hover, leave, linemode, link, open, paste, peek, refresh, remove, rename, reveal, seek, shell, sort, spot, stash, tab create/close/rename/swap/switch, toggle/toggle_all, unyank, upload, visual mode/arrow, watch, yank, and the update-class events. The input, confirm, pick, spot, tasks, help, which, notify and cmp actors must likewise be implemented via a GUI surface or action mapping.

At implementation time a script enumerates actor names from the frozen source and diffs them against the `AppAction` registry; any difference fails CI. This prevents quietly dropping obscure capabilities as implementation proceeds.
