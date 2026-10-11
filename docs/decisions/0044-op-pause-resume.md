# 0044 — Pause/resume for dispatcher file operations

## Context

Total Commander's Background Transfer Manager lets the user pause a
running copy/move and resume it later, while queued operations wait
serially behind it. Our dispatcher already ran ops serially on one
worker thread but only supported cancellation — and `std::fs::copy`
(CopyFileExW) is atomic from the caller's view, so even cancel could
not interrupt a multi-gigabyte file.

## Decision

Every `Job` now carries a `pause: Arc<AtomicBool>` next to `cancel`.

- **Gate points**: the worker blocks in `pause_gate` (25 ms poll that
  still watches cancel) before dequeued jobs start, at every batch-item
  boundary (trash/purge/rename/copy lists), and inside file copies.
- **Chunked copy**: file copies in `CopyList`/`CopyTree`/`MoveTree` go
  through `copy_file_ctl` — a 1 MiB read/write loop instead of
  `fs::copy` — so pause and cancel respond within one chunk. The
  source mtime is restored via `File::set_modified` afterwards,
  preserving the re-compare-equals-Equal contract CopyFileExW gave us.
- **Mid-file cancel deletes the partial destination.** Pause never
  aborts the file — resuming continues writing at the next chunk — but
  a cancelled copy removes the half-written target so a re-run cannot
  silently "resume" into corruption. This is intentionally simpler than
  TC's keep-partial-and-prompt: no resume state is persisted.
- **Queue semantics**: a paused job holds the serial queue — ops
  submitted behind it wait, matching the BTM. Pausing is per-task, not
  global; pausing the running op is the way to stall the queue.
- **UI**: task rows for dispatcher ops gain a Pause/Resume button and
  the `paused` state label; cancelling a paused task clears the flag
  so the gate cannot wedge the worker.

## Consequences

- All dispatcher writes are now interruptible at ≤1 MiB granularity.
- `copy_dir_recursive_ops` remains for trash staging/restore (no
  pause points needed there — bounded micro-ops).
- `run_sync` micro-ops pass a no-op pause flag; unchanged semantics.

## Verification

- `pause_blocks_then_resume_finishes`: paused `CopyList` does not run,
  resumes to a byte-identical copy.
- `cancel_during_pause_still_exits`: cancel observed inside the pause
  gate exits promptly and leaves no partial dst.
- `copy_list_creates_parents_and_preserves_mtime` still passes under
  the chunked copy (mtime contract verified).
- Suite: 112/113 green (1 ignored), clippy `-D warnings`, fmt, diff-check.

## Manual validation — pending

- Copy a large folder → Pause mid-copy → progress stalls, queued ops
  wait → Resume → completes.
- Cancel while paused → task exits, no partial files.
- Post-copy sync re-compare reports Equal (mtime preserved).
