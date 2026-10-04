# 0010: Desktop Shell (phase C) wiring and acceptance

Date: 2026-09-18

## Decision

The product entry point is `yazi-gui-app`, not phase A's `yazi-gui-poc`. The app only converts
GPUI input into `yazi-gui-application::AppAction`; directory enumeration and the watcher
are still done by `Bridge` / `WatchedFolderSession`. The window layer never calls file-write
APIs directly; the existing Shell executor only supplies local provider capability facts in this phase.

Each tab carries an independent Location, back/forward history, filter and view-mode state. Navigation
replaces that tab's watcher; all delivered watcher notifications re-enumerate through the bridge's
reconciliation path. Layout toggles (navigation, preview, task Dock) are window state in the reducer;
cross-restart persistence is future work for the storage crate and is not claimed here.

## Working desktop paths

* `cargo run --locked --offline -p yazi-gui-app` launches the product shell.
* The address input accepts absolute local paths or full provider URIs; Enter navigates.
* The local folder list enters directories; back, forward, up, refresh, and new/close/switch tab
  all go through the application reducer.
* Current-directory filter and the nav/preview/task-Dock visibility toggles are wired to the state
  machine, and layout persists under `%APPDATA%\OwlCommander\` (reads the legacy
  `%APPDATA%\DuckCommander\` too); corrupt config safely falls back to defaults.
* Windows directory watcher changes re-enumerate the current tab through the bridge.
* `Ctrl+N` new window, `Ctrl+T/W` tabs, `Alt+←/→/↑` navigation, `F5` refresh, `Ctrl+L`
  focuses the address bar, `Ctrl+Shift+S/P` and `Ctrl+J` control regions, `Ctrl+1/2/3` switches
  view state. `Ctrl+Shift+T` or the toolbar "theme" button toggles light/dark.

## Automated evidence

`cargo +1.98.0 test --locked --offline` covers tab history, URI parent computation, the command
registry, bridge request/revision and watcher lifecycle; workspace-wide Clippy passes with
`-D warnings`.

## Manual gates still requiring this machine

The following cannot be inferred from compilation or unit tests — an operator must confirm them on
the target display:

1. Launch `cargo run --locked --offline -p yazi-gui-app`, enter a directory with the mouse, switch
   between two tabs, go back/forward and close one tab; confirm the other tab's history is unchanged.
2. Type a local absolute path with a Chinese IME in the address bar; confirm composed text, the
   candidate window and Enter navigation all work; then enter an emoji and a full remote URI and
   confirm no crash and a visible error.
3. At 100% / 150% / 200% DPI, confirm the toolbar, address bar and scroll regions are clickable
   with no clipping.
4. Create/rename a file in the current directory via Explorer, return to the app and confirm the
   list refreshes automatically.

## Device evidence obtained

2026-09-18: after creating, deleting and renaming a plain text file in Windows Explorer inside the
current directory, the app list updated immediately — this item passes. The previously observed
delete/rename delay disappeared after the watcher wiring fix. Typing `D:\\` in the address bar was
also verified to navigate to the `D:` root.

2026-09-18: the operator completed the remaining device acceptance — the two tabs keep independent
history; Chinese IME, emoji and remote-URI input cause no crash and errors are visible; at
100% / 150% / 200% DPI the toolbar, address bar and scroll regions are unclipped and clickable. All
phase C device acceptance items pass.

Phase C code delivery is complete: multi-window, tabs, sidebar, editable address bar, layout
persistence, theme and the command registry are all wired. Native window automation in this
environment could not enumerate the GPUI window, so the four device items above still had to be
executed on the target machine before being marked "passed".

Phase D implements FileViewport virtualization, row/grid selection, rubber-band select, thumbnails
and drag & drop; phase E presents write plans, conflict dialogs and the full TaskCenter. None of
those capabilities are claimed available in this record.
