# 0042: Directory synchronize — compare semantics and write path

Status: accepted (2026-10-11, Windows 11, user machine `tx_vi`)

## Context

Total Commander parity roadmap item P1-1. OwlCommander already has two
file panes and an operation queue; the missing piece was a TC-style
"Synchronize dirs" that compares the two pane folders, shows the diff,
and copies newer/missing files — without inventing a second write path
or blocking the UI on large trees.

## Decision

Comparison is a pure engine (`yazi_sync.rs`): it walks both trees
entry-by-entry, classifies each relative path, and turns a direction
choice into `(src, dst)` pairs. It owns no threads and no GPUI types;
the dialog runs it on a worker and applies results back on the UI
thread, rejecting stale results with a generation counter and honouring
`AtomicBool` cancellation.

Classification (`compare_dirs`):

- `LeftOnly` / `RightOnly` — the relative path exists on one side.
- `NewerLeft` / `NewerRight` — both files, size or content differ, and
  one mtime is newer by more than the tolerance window.
- `Conflict` — file-vs-dir, equal stamps with different content, or a
  size clash where neither stamp is clearly newer. Conflicts are never
  copied automatically; the user resolves them manually.
- `Equal` — nothing to do.

Direction (`SyncMode`): `Both` (TC default: newer/missing flows to the
other side), `LeftToRight`, `RightToLeft`, and `Asymmetric` — TC's
"asymmetric" mirror: the left tree is the master, every left file
overwrites its right counterpart, and right-only paths are **deleted**
through `FileOp::TrashBatch` (app trash → recoverable, undo entry
recorded like any recycle). Asymmetric is an explicit user toggle with
a visible ⌦ count in the preview footer before execution; it is never
the default. Per-row exclusion lets the user untick items, and per-row
overrides (context menu "Copy left → right" / "Copy right → left")
force a direction — an override on a right-only row in asymmetric mode
rescues it back to the left instead of deleting it.

Compare flags (`SyncOpts`, mirroring TC's SyncFlags): `recursive`
(subdirs), `by_content` (streaming byte compare on same-size files),
`ignore_date` (timestamps play no role — same-size files count equal
unless byte-checking, and every difference becomes a conflict with no
auto direction), `empty_dirs` (include fileless side-only directories;
off by default so empty shells are not synced).

Safety rules baked into the engine:

- Symlinks/junctions are never followed or synced (cycle hazard) —
  `symlink_metadata` only.
- A directory present on one side only is reported as a single row and
  copied wholesale; its children fold into the parent row so the list
  stays honest about what one copy covers.
- 2-second mtime tolerance absorbs FAT32's whole-second*2 granularity
  against NTFS.
- Hard caps (`MAX_VISITS` 200k entries, `MAX_ITEMS` 50k rows) keep a
  giant tree from wedging the dialog; a truncated plan is flagged.
- Relative paths are keyed lowercase — Windows volumes are
  case-insensitive, so `Readme.TXT` and `readme.txt` are one item.
- Optional `by_content` compare: same-size files are byte-compared so
  same-name/different-content pairs cannot slip through on a copied
  stamp. Without it, equal stamps on equal sizes read `Equal`; with it
  they surface as `Conflict`.
- Same-size files with differing stamps are always byte-compared (the
  flag only relaxes the same-stamp case): identical bytes read `Equal`,
  different bytes take `stamp_direction`.

Write path: execution submits `yazi_ops::FileOp::CopyList` for copies
and `FileOp::TrashBatch` for asymmetric deletes through the existing
dispatcher — `Intent → OperationPlan → OperationDispatcher → executor`
is unchanged, and deletes are recoverable through the app trash plus
the Ctrl+Z undo entry (`PendingOpKind::SyncDelete` mirrors `Recycle`
semantics but refreshes every pane). `CopyList` creates missing parent
dirs, copies via `std::fs::copy` (CopyFileExW on Windows, which
preserves the last-write stamp so a re-compare reports `Equal`),
reports per-item progress, and collects per-item failures as `!path`
lines instead of aborting the batch. Cancellation between items
returns the partial result.

Scope limits: only local folder panes are eligible — archives and
remote providers stay read-only and the dialog refuses non-local
locations, so provider capabilities are preserved rather than flattened
into `PathBuf`s. Same-folder panes are rejected; a plan with no
actionable rows does not submit an operation.

## Consequences

- Three modes are copy-only; only the explicit **Asymmetric** toggle
  deletes, and only into the app trash (recoverable, undoable, counted
  in the preview before anything runs).
- Conflicts are visible and resolvable: right-click a row to force a
  direction, exclude it, or reset — the same `row_action` the executor
  consults drives both the footer counts and the displayed arrow.
- The dialog is review-first: nothing writes until Execute; every row
  can be excluded or redirected.
- Display filters mirror TC's six buttons on two axes (presence ×
  result); sorting follows the clicked column.
- Re-running compare right after a sync shows the copied rows `Equal`
  because the copy preserves mtimes — the dialog is self-verifying.

## Verification

- `cargo +1.98.0 test -p example-dock --locked --offline` — 104/105
  pass (1 ignored), including focused tests: classification of
  only/newer/equal, mode-directed pair building, byte-compare catching
  same-stamp differences, side-only dir folding, ignore-date
  conflict marking, empty-dir filtering, asymmetric copy+delete plans,
  infeasible-override rejection, and two-axis visibility.
- `cargo +1.98.0 clippy -p example-dock --locked --offline -- -D warnings`
  clean; `cargo fmt` clean; `git diff --check` clean.
- `.\scripts\bootstrap.ps1 -VerifyOnly` clean against submodule commit
  `68c5b3a8e1b028fdf13e9f8857419094655b04cb`.
- Manual Windows validation: pending user run of the debug build —
  two local folders, both-ways/one-way/asymmetric modes, all compare
  flags, row exclusion + direction overrides, filters, sort, cancel,
  and post-sync re-compare.
