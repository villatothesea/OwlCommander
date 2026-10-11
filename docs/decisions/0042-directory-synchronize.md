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
other side), `LeftToRight`, `RightToLeft`. `copy_pairs` turns the plan
into pairs; per-row exclusion lets the user untick individual items
before executing.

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

Write path: execution submits one `yazi_ops::FileOp::CopyList` through
the existing dispatcher — `Intent → OperationPlan →
OperationDispatcher → executor` is unchanged. `CopyList` creates
missing parent dirs, copies via `std::fs::copy` (CopyFileExW on
Windows, which preserves the last-write stamp so a re-compare reports
`Equal`), reports per-item progress, and collects per-item failures as
`!path` lines instead of aborting the batch. Cancellation between items
returns the partial result.

Scope limits: only local folder panes are eligible — archives and
remote providers stay read-only and the dialog refuses non-local
locations, so provider capabilities are preserved rather than flattened
into `PathBuf`s. Same-folder panes are rejected; a plan with no
actionable rows does not submit an operation.

## Consequences

- Synchronize never deletes — it is copy-only in all three modes, so a
  wrong direction cannot empty a tree. Deletion/mirror semantics would
  be a separate decision.
- Conflicts are visible but inert: the run skips them and the user
  resolves by hand (rename, delete, or copy from a pane).
- The dialog is review-first: nothing writes until Execute, and every
  row can be excluded.
- Re-running compare right after a sync shows the copied rows `Equal`
  because the copy preserves mtimes — the dialog is self-verifying.

## Verification

- `cargo +1.98.0 test -p example-dock --locked --offline` — 100/101
  pass (1 ignored), including focused tests: classification of
  only/newer/equal, mode-directed pair building, byte-compare catching
  same-stamp differences, side-only dir folding, `CopyList` parent
  creation + mtime preservation.
- `cargo +1.98.0 clippy -p example-dock --locked --offline -- -D warnings`
  clean; `cargo fmt` clean; `git diff --check` clean.
- `.\scripts\bootstrap.ps1 -VerifyOnly` clean against submodule commit
  `4a9c1b45096bb8a60e34872a269d25b3b4dd576b`.
- Manual Windows validation: pending user run of the debug build —
  two local folders, both-ways/one-way modes, recursion toggle, row
  exclusion, cancel, and post-sync re-compare.
