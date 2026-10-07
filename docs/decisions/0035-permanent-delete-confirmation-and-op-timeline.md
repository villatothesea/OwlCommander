# 0035 — Confirm permanent delete and surface an operations timeline

## Status

Accepted.

## Context

Two gaps were reported during manual Windows validation:

1. `Shift+Delete` (`PermanentDeleteFiles`) enqueued `FileOp::PurgeBatch`
   immediately — no confirmation, no visible record. A purge bypasses
   both the system recycle bin and the app trash and is never undoable,
   so a stray keypress silently destroyed files. The user could not tell
   whether the keypress had even fired.
2. Undo (Ctrl+Z) and redo (Ctrl+Y) already existed but were invisible:
   the stacks lived in memory with no UI, so an undo's effect could only
   be verified by watching the listing change.

Overlay hit-testing also allowed pointer events to leak: GPUI scroll
handlers accept the event when their hitbox appears anywhere in the
mouse hit chain, and plain hitboxes do not occlude, so wheel-scroll on a
modal also scrolled the pane behind it (and clicks/hover/right-click
leaked the same way).

## Decision

- **`permanent_delete` confirmation.** `permanent_delete_selection` no
  longer enqueues directly; it stashes the selection in
  `pending_purge_paths` and opens the shared `ConfirmPrompt` with kind
  `permanent_delete`. `resolve_confirm(true)` runs
  `permanent_delete_confirmed`; cancel clears the pending paths. The
  dialog body names the first three items. Local purge and remote SFTP
  delete share the gate (remote has no recycle bin at all); archives
  remain read-only. Destructive confirm kinds render a danger-styled
  confirm button (`run_as_admin_*` stays primary).
- **Operations timeline in the tasks popover.** A chronological
  `op_history` (`OpRecord`: seq, `HH:MM`, label, outcome, undoable,
  undone) is appended in `poll_ops` when a queued op finishes and when
  an undo/redo action runs. The records render under the task list in
  the bottom-right clock popover; the undo/redo stacks now carry the
  record seq so the stack-top rows show inline `Undo`/`Redo` buttons.
  The clock button opens the panel whenever tasks *or* history exist;
  `Clear history` clears both views (stacks are unaffected — clearing
  display state must not break undo).
- **Overlay event isolation.** Every overlay layer and panel calls
  `.occlude()` (`HitboxBehavior::BlockMouse`), which truncates the hit
  chain so wheel/click/hover/right/middle events never reach the pane
  behind. Layers additionally stop scroll/right/middle propagation.
  Popovers (tasks, trash) have no scrim by design; the panel occludes
  only its own bounds so the pane outside stays interactive.

## Consequences

- Shift+Delete now always shows a destructive-styled confirmation
  listing target names; nothing is deleted on a bare keypress.
- The timeline is display state, not a journal: it is cleared on app
  restart and by `Clear history`, and caps at 128 rows (stacks cap at 64).
- Undo/redo remain strictly stack-ordered — the inline buttons act on the
  stack top only, never on an arbitrary older row.
- Overlay scroll/click isolation now applies to all 19 surfaces via the
  shared `ui_overlay` helpers plus the two hand-rolled float scrims
  (settings, remote).

## Manual validation (Windows 11, release build, PID 117856)

Deployed `target/release/OwlCommander.exe`. Pending user confirmation of:

- wheel/click/right-click on any modal no longer reaching the pane behind
- Shift+Delete confirm → OK deletes, Cancel keeps files, selection
  survives until confirmed
- timeline rows appear after ops; inline Undo/Redo on stack-top rows
- workspace tab vertical inset reduced 2px → 1px
