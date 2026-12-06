# 0076: File drag-drop, clipboard parity, marquee selection and the OLE STA broker

## Status

Accepted (2026-12-05) for v0.2.02 Batch 3. This implements the parity gaps
audited in decision 0074, in the order the user asked for. No version bump, no
release. No `Cargo.lock`, `UPSTREAM_LOCK.json` or vendor changes: everything
needed is already in the locked `windows 0.61.3` / `windows-core 0.61.2`
(the workspace already enables `Win32_System_Ole`, `Win32_UI_Shell` and
`Win32_System_DataExchange`).

## Context

Decision 0074 found these gaps:

* No in-app or cross-pane file drag.
* No outbound OLE drag.
* No inbound drop.
* `CF_HDROP`-only clipboard: no `Preferred DropEffect`, no virtual files, no
  sequence ownership.
* No marquee selection.

It also said NSH 0.8.0 had no drag/drop API. Re-reading the 0.8.0 type
surface (`.nsh/types/nsh/types.d.ts`) shows that this is only half true:

* Views get `onFileDragEnter` / `onFileDragLeave` / `onFileDrop` with
  `file:` URLs and a window `pagePosition` on Windows. The test harness can
  drive them through `app.dropFiles`.
* NSH still has **no drag-source API**. A drag out of the window has to be
  started by the bridge.

## Decision

### Boundaries

1. **Inbound drop uses NSH's `onFileDrop`, not a second `IDropTarget`.** The
   NSH host already registers the window as a drop target. Registering
   another one from the bridge process would fight it. URLs become local
   paths in the frontend (`fileUrlToPath`), and the drop becomes an ordinary
   transfer intent.
2. **Every drop is a transfer intent.** In-app drags, external drops and
   paste all end in the existing `runWithSources(move, sources, target)` →
   `fs.copy` / `fs.move` → `BridgeDispatcher` → executor path. Nothing new
   writes files from the GUI. The dispatcher still picks exactly one
   executor.
3. **Effect rules.**
   * In-app drag:
     * Shift forces move and Ctrl forces copy.
     * Otherwise, with the `crossPaneDragMode` setting at `auto`, a drag
       within the same volume moves and a drag across volumes copies,
       like Explorer.
     * Drags out of read-only sources (`archive://`, `trash://`,
       `search://`) always copy (extract).
   * External drop: always copies. We cannot know what the source app
     expects, and copy is the non-destructive default.
   * A drop onto a folder row targets that folder. A drop anywhere else in a
     pane targets the pane's directory.
   * Dropping an item onto itself, onto its own parent with move, or a
     folder into its own subtree is refused before any intent is built.
4. **Outbound drag runs on one documented OLE STA broker thread.**
   * `owl-bridge` gets `ole_interop.rs` with a single long-lived thread,
     `owl-ole-sta`. It is `OleInitialize`d, owns every OLE call (clipboard
     data objects, `DoDragDrop`) and runs jobs from a channel. No COM
     interface pointer leaves that thread: jobs carry and return only paths,
     strings and numbers.
   * Outbound drag is `dnd.dragOut {paths}`. It builds the data object with
     the Shell (`SHCreateDataObject` over the items' PIDLs, so targets get
     `CF_HDROP` plus the Shell formats Explorer, Telegram, WeChat and
     browsers understand). It calls `DoDragDrop` with a bridge-owned
     `IDropSource`.
   * That `IDropSource` decides drop or continue from the physical button
     state (`GetAsyncKeyState`), because the button was pressed in the NSH
     window, which is another process.
   * The frontend starts the outbound drag when a row drag leaves the
     window bounds.
   * **Allowed effects are `COPY | LINK` only.** A target can never perform
     an optimized move that deletes our source behind the dispatcher's back.
5. **Clipboard parity** (bridge side, on the same broker thread):
   * `clipboard.setFiles {paths, effect}` writes `CF_HDROP` and also
     `Preferred DropEffect` (`DROPEFFECT_MOVE` for Cut, `DROPEFFECT_COPY`
     for Copy). It returns the clipboard sequence number after the write.
   * `clipboard.info` returns:
     * `sequence` (`GetClipboardSequenceNumber`)
     * the `CF_HDROP` paths
     * `effect` read from `Preferred DropEffect`
     * whether virtual files (`FileGroupDescriptorW`) are present, and
       their top-level names
   * `clipboard.materializeVirtual {}` reads `FileGroupDescriptorW` +
     `FileContents` (stream or HGLOBAL) and writes the files into a
     bridge-private staging directory, `%TEMP%\OwlCommander\clip-staging\<n>`.
     * This is not a user-visible write. It is the same class as preview
       temp downloads. Names are sanitized, and `..`/absolute components
       are refused.
     * It returns the staged top-level paths.
     * The frontend then copies them into the target **through the
       dispatcher**, like any other paste.
   * **Sequence ownership** (0057 semantics):
     * The frontend remembers the sequence number its own copy/cut
       produced.
     * On paste, a different current sequence means the system clipboard is
       newer, so it wins over the in-app staging.
     * An external Cut (`Preferred DropEffect` = move) pastes as a move
       through the dispatcher.
     * After a cut is pasted, the in-app staging is cleared (cut-consume).
6. **Marquee selection** is frontend-only.
   * A press on blank list or grid space arms a rubber band, which turns
     into a band after a small threshold. A press on a row still selects
     or drags that row, which keeps marquee and row drag apart.
   * Rows are hit-tested against the band from their laid-out geometry.
   * Plain marquee replaces the selection. Ctrl adds to it (toggling items
     newly covered).
   * Near the top or bottom edge, the list auto-scrolls.

### Not done

* **Dragging onto a `.zip` to add to it.** Updating an existing archive in
  place has no executor yet. A drop onto an archive row opens the existing
  Pack dialog prefilled instead of writing into it.
* **Outbound virtual files.** Copy or drag of `archive://` entries to
  external apps is not offered. Those entries can be dragged into a local
  pane (extract through the dispatcher) and then shared.

* **Tree view.** It keeps single selection, so it gets no marquee and no row
  drag. The details and grid views have both.
* **Starting a band in details view.** Explorer starts a band from the
  whitespace beside a name. Here, a press on a row always drags that row.
  A band starts from blank list space instead, and the list keeps a 40 px
  strip below the last row so that space always exists.

### Implementation notes

* **Pure helpers** (`app-nsh/src/fileDrag.ts`):
  * `fileUrlToPath`
  * band geometry: `rowsInBand`, `gridCellsInBand`, `itemIndexAt`
  * `applyMarquee`, `autoScrollStep`
  * `resolveDropEffect`, `dropRefusal`, `outsideWindow`
  * `chooseClipboardSource` (sequence ownership)
* **State** (`state.ts`):
  * `fileDrag`, `transferIntoDir` (one path for drag, drop and paste),
    `finishFileDrag`, `startOutboundDrag`, `dropExternalFiles`
  * paste picks its source through `chooseClipboardSource`, and an older
    bridge without `clipboard.info` falls back to the previous behaviour
  * `crossPaneDragMode` gains `auto`, which is the new default; persisted
    `copy`/`move` are kept
* **FilePane:**
  * Every pane registers its list viewport as a drop zone, measured in
    window coordinates.
  * Hit-testing uses the fixed row height or the grid card geometry plus
    the scroll offset.
  * Rows and grid cards carry the drag responder. The list wrapper carries
    the marquee responder and NSH's `onFileDrop`.
* **Bridge** (`ole_interop.rs`):
  * The `owl-ole-sta` broker. A job that panics is caught, and the broker
    keeps running.
  * `drag_out`: `SHParseDisplayName` → `SHCreateDataObject` → `DoDragDrop`
    with an `#[implement]`ed `IDropSource`.
  * `set_clipboard_files_with_effect` writes `CF_HDROP` and
    `Preferred DropEffect` in one clipboard session. Reopening the
    clipboard to add the second format is unreliable without an owner
    window.
  * `clipboard_info` and `materialize_virtual`. Staging directories older
    than 24 h are pruned.
  * `owl-bridge` enables one more feature flag of the locked `windows`
    crate, `Win32_Graphics_Gdi` (needed for `STGMEDIUM`). It adds no
    packages.
* **RPCs:**
  * `clipboard.setFiles {paths, effect?}` → `{ok, sequence}`
  * `clipboard.info` → `{sequence, paths, effect, hasVirtual, virtualNames}`
  * `clipboard.materializeVirtual` → `{stagingDir, paths, skipped}`
  * `dnd.dragOut {paths}` → `{effect, started}`. Requests run on their own
    worker threads, so a modal drag does not block other RPCs.

## Evidence (automated)

* `owl-bridge` `ole_interop` tests: 9 run and pass, and 1 is ignored. They
  cover:
  * the `FILEDESCRIPTORW` size (592 bytes)
  * parsing group descriptors, including truncated ones
  * name sanitizing (absolute, UNC, drive, `..`, reserved characters,
    device names, trailing dot or space)
  * top-level names
  * staging expiry and pruning
  * effect parsing
  * drag-out refusing non-local and missing paths
  * the broker running every job on one named thread and surviving a
    panicking job
  * the `CF_HDROP` layout
* `clipboard_round_trips_cut_effect_and_sequence` is `#[ignore]`d. It
  touches the shared desktop clipboard. In this automation session every
  clipboard call (PowerShell `Set-Clipboard` too) fails with "clipboard
  busy", so it **has not passed yet**.
* `app-nsh/V0202.test.tsx`:
  * `item 6 (ADR 0076): … helpers`: the pure rules above.
  * `item 6: a band …`: a band from blank space selects the 6 covered rows,
    shows the overlay, and the overlay clears on release.
  * `item 6: dragging rows …`: a cross-pane same-drive drag moves, with the
    pane highlight and the "Move 1 item(s) to app-nsh" hint. A drop onto a
    folder row targets that folder and not the pane.
  * `item 6: a drag that leaves the window …`: nothing is dropped in-app.
  * `item 6: files dropped from another app …`: NSH `onFileDrop` →
    copy into the pane. Non-file URLs never become a transfer.

## Manual Windows validation — pending

None of this has been done on a desktop session yet:

* **Drag out** from a pane to Explorer, Telegram, WeChat, a browser upload
  field and a browser-based agent page.
  * The open question is whether `DoDragDrop` started by the bridge process
    keeps tracking while the button was pressed in the NSH window. That
    should be checked first.
  * Confirm the source file is never moved away by the target.
* **Drop from Explorer** onto a pane, and onto a folder row.
* **Clipboard parity:**
  * Explorer Cut → Ctrl+V here moves the file.
  * OwlCommander Cut → Ctrl+V in Explorer moves the file.
  * A newer Explorer copy wins over an older in-app copy.
  * Copy from an opened `.zip` in Explorer → Ctrl+V here materializes and
    copies.
* Run `cargo +1.98.0 test -p owl-bridge -- --ignored clipboard_round_trips`
  on an interactive session.
* Marquee with Ctrl held, and auto-scroll in a long folder. Row drag in the
  grid view.

## Addendum (2026-12-05): Floating drag ghost & background drag-out Z-order

* **Floating cursor ghost (`FileDragGhostOverlay`)**: `app-nsh` renders a
  cursor-following ghost pill at `(x + 16, y + 16)` (clamped to the viewport,
  `pointerEvents: "none"`) showing the active effect badge (`+` Copy vs `→` Move),
  up to 3 dragged item chips + overflow count, and `"Move / Copy N item(s) to <dest>"`
  when hovering a valid drop target, plus folder row/card border & fill highlight.
  The in-app ghost hides automatically once `outbound` becomes true.
* **Foreground preservation when dragging from background OwlCommander (`startup_window.rs`)**:
  `gpui-pre-windows` returns `MA_ACTIVATE` on every `WM_MOUSEACTIVATE`, which would
  raise OwlCommander in front of a foreground app (e.g. Telegram, WeChat, Explorer)
  before a drag leaves OwlCommander. Because `vendor/` stays clean, `owl-bridge`
  subclasses `NshWindow` on its UI thread (`SetWindowSubclass`) to return
  `MA_NOACTIVATE` for client-area left clicks below the custom TitleBar (`48` DIP)
  when OwlCommander is not foreground, deferring `SetForegroundWindow` to
  `WM_LBUTTONUP` only if `dnd.dragOut` never ran and the pointer did not end over
  another app. During an in-app drag, `FilePane` also polls `window.cursorOverOther`
  (`WindowFromPoint` owner PID check) so dragging into an overlapping foreground
  window starts OLE `DoDragDrop` without needing to reach the outer monitor/window
  edge.

## Addendum 2 (2026-12-05): live-desktop fixes on v0.2.1

Five problems came out of hands-on testing of `0.2.1` on Windows 11. Two of
the fixes below change rules this record set, so they are recorded here
before the changes ship.

### Changed boundary: outbound `DoDragDrop` runs on NSH's UI thread

* **Why the broker thread could not work.** GPUI (`gpui-pre-windows`) calls
  `OleInitialize` on the `NshWindow` UI thread and `SetCapture(nsh_hwnd)` on
  `WM_LBUTTONDOWN`. A `DoDragDrop` on `owl-ole-sta` cannot take the mouse
  capture from another thread's window. The modal loop never tracks the
  pointer, so Explorer, WeChat, Telegram and browsers never get
  `IDropTarget` calls. This settles the open question under "Manual Windows
  validation" above: the broker-thread design does not work in-process.
* **What runs where now.**
  * In-process (the packaged single exe):
    * `dnd.dragOut` posts its job to the `NshWindow` (`WM_APP_UI_RUN`).
    * The subclass procedure runs it on the UI thread: it calls
      `ReleaseCapture()`, then `DoDragDrop`.
    * That is the thread that owns the capture and is already
      OLE-initialized.
    * The RPC worker thread waits for the result.
  * Sidecar (`owl-bridge.exe`): there is no `NshWindow` in the process, so
    the job stays on `owl-ole-sta`.
  * Clipboard work stays on `owl-ole-sta`.
* **What is unchanged.**
  * No COM pointer crosses threads: the data object and the drop source
    are created and released inside the job.
  * The allowed effects are still `COPY | LINK`.
  * `IDropSource` still decides from the physical primary button.
    `SM_SWAPBUTTON` is honoured for left-handed mouse setups.
* **The subclass is attached lazily.** The startup guard (ADR 0073) only
  attaches the UI-thread subclass during its one 15 s run. It could miss a
  window that showed late, and a recreated window has none.
  * `dnd.dragOut` now attaches it on demand: a thread-scoped `WH_GETMESSAGE`
    hook for up to 750 ms, then the hook is removed.
  * In-process, a window it still cannot reach is reported as an error.
    Before, it silently fell back to a thread whose drag could never take
    the capture.

### Changed rule: dropping onto a folder moves

* Settings → *Drag between panes* (`auto` / `copy` / `move`) now applies
  only to drops on a pane's blank area. The Settings description now says
  so.
* A drop onto a folder row or card **moves** when source and destination
  have the same provider:
  * local → local, on any drive;
  * within one remote server.
* Ctrl still forces a copy, and read-only sources (`archive://`, `trash://`,
  `search://`) still copy.
* Folder drops from local to remote, or between different servers, follow
  the setting. A plain drag never deletes local files after an upload.
* Before this change, `crossPaneDragMode = "copy"`, as in the reporter's
  `settings.json`, made folder drops copy.

### Other fixes (no boundary change)

* **New Folder renames inline** from every entry point: the toolbar,
  Ctrl+Shift+N, the pane and entry context menus, and the Command Palette.
  * It creates `New folder` / `New folder (n)` at once, selects it, scrolls
    its row into view and starts inline rename.
  * New File and Bulk Create keep their dialogs.
  * **Safety fix in `BridgeDispatcher::create_items`.** It used to call
    `create_dir_all` and record the target for undo even when the folder
    already existed. Undo could then delete a pre-existing folder with its
    contents, for example a hidden `New folder` that the listing did not
    show.
    * An existing folder is now never reported as created, and no undo
      entry is recorded for it.
    * The frontend refreshes the listing and tries the next free name once.
* **Rename inputs open with the name highlighted.**
  * This covers the file inline rename, folder rename, New Folder and dock
    group rename.
  * The inputs now use `selectTextOnFocus`, the platform's own
    select-on-focus that workspace tabs already rely on.
  * The `inputSelection.ts` keeper then reapplies the stem selection (for
    files, Explorer's rule) on short timers and on focus, and stops as soon
    as the user types.
  * A blur within 200 ms of mount is treated as the focus settling, not the
    user leaving.
* **Dock double-click rename.** On a renamable dock header, a single click
  now waits 260 ms before it collapses the block.
  * Before, click 1 of a double-click collapsed the block and click 2
    reopened it. The reflow could move the header out from under the
    pointer.
  * Headers that cannot be renamed still collapse at once.
* **Settings → Menus layout.**
  * The page no longer sits in the settings scroll view.
  * These stay pinned: the page header, the source switch, the scheme
    header, the table's column header, and the Live Menu Preview.
  * Only the item rows scroll. The preview scrolls on its own when it is
    taller than the space.

### Evidence (automated, this session)

* `startup_window` tests: 8 pass. New ones cover:
  * the drag job running on the synthetic `NshWindow`'s own thread
  * lazy subclass attachment when the guard never ran
  * the sidecar stand-down
* `server::tests::create_folder_never_claims_an_existing_folder_for_undo`.
* `app-nsh/V0202LiveFixes.test.tsx`: 7 tests.
  * The folder-drop rule table.
  * A real row drag onto the `docs` row while Settings is set to Copy
    moves the file. A blank-pane drop copies.
  * New Folder from the toolbar, Ctrl+Shift+N (twice, giving
    `New folder (2)`) and the pane menu, with no dialog. New File still
    opens its dialog.
  * The selection keeper's retry and stop rules.
  * A dock double-click renames without collapsing, and a single click
    still collapses.
  * The Menus page geometry before and after scrolling the rows.
  * Rename inputs replace the highlighted name when typing.
* **Limit of the headless agent:** it applies focus and select-on-focus,
  but not `setSelection`. Narrowing a file's selection to its stem (so
  typing gives `Build.toml`) can therefore only be checked on GPUI.

### Manual Windows validation — pending

Not yet run on a desktop session:

* Drag a file out to WeChat, Telegram, Chrome/Edge upload fields and
  Explorer, both from a foreground OwlCommander and from a background one.
  * The target must stay in front.
  * The source file must remain.
  * The pane must not be left in a stuck drag.
* With `crossPaneDragMode = "copy"`, drag onto a folder row in details and
  grid view and confirm it moves.
* Check that F2 on `Cargo.toml` selects `Cargo` only, that New Folder
  highlights `New folder`, and that a dock group double-click highlights the
  whole title.
* Scroll a long Settings → Menus list at a small window height.

## Addendum 3 (2026-12-05): a row drag after switching workspace tabs

### Symptom

On v0.2.1 for Windows (12:54 build), dragging a row onto a folder in the
same pane sometimes did nothing. No ghost appeared, no hint was shown, and
the file did not move. The user's `app.log` recorded:

```
cannot read property 'first' of undefined
  at measure … at onPanResponderGrant
```

### Cause

Each mounted pane registers a drop zone in a module-level map keyed by
pane id. Only the active workspace tab's panes are mounted, but a pane
that unmounted (on a tab switch, or a closed split) stayed in the map.

At the start of a drag, the grant handler re-measured every registered
zone. On nsh-platform-windows, `ViewRef.measure()` on a disposed view
throws synchronously rather than rejecting, so the existing `.catch()` did
not catch it. The throw aborted the grant before `fileDrag` was set, which
is why no ghost appeared and the drop did nothing.

### Decision

* `measureView(ref)` (`app-nsh/src/measureView.ts`) wraps every
  `ViewRef.measure()` in the app (the pane drop zone, the pane, drives,
  title bar and status bar perches, and tab drag bounds). A missing,
  disposed or failing view resolves to `null`.
* A FilePane removes its zone from the registry on `cleanup`. Registering
  keeps a single key per zone, so a single-mode body that switches pane ids
  does not leave its old key pointing at the new pane.
* The grant sets `fileDrag` first and then re-measures only live pane ids,
  each one guarded on its own. A failing zone can no longer cancel the
  drag.

This changes no safety semantic. Drops still dispatch through the same
`Intent → OperationPlan → OperationDispatcher` path.

### Evidence

* Tests in `V0202LiveFixes.test.tsx`:
  * A disposed or rejecting view resolves to `null`.
  * A throwing stale zone neither throws nor stops a live zone from being
    re-measured. Unregistering and re-keying both work.
  * After switching workspace tabs and back, an `app.drag` of a row onto
    the `docs` row in the same pane moves it. This passes headless and
    with `nsh test --target windows`.
* Real window, packaged exe, isolated `APPDATA` with a mirror of the
  user's six-pane session (Windows 11 Home China 10.0.26300, 96 dpi):
  * Before the fix: Work tab, then Personal tab, then drag `AGENTS.md`
    onto `docs` with a physical `SendInput` drag. A plain hover tooltip
    appeared, there was no ghost, and the file did not move.
  * After the fix (portable zip `c8abbc89…`): the same sequence showed the
    ghost "Move 1 item(s) to docs" and moved `AGENTS.md` into `docs`.
  * A second round (VideoCoding tab, then Personal) moved `zeta.txt` into
    `docs` the same way.
  * `app.log` recorded no errors.
* Still needed: the user's own desktop run on their real folders.
