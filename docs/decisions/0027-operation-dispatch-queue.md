# 0027 — Converge dock file operations onto a queued dispatcher

## Status

Accepted.

## Context

The dock app (`example-dock`) executes filesystem mutations inline: copy,
move, soft-delete, link creation, and bulk create each spawn their own
thread or run synchronously on the UI path, then report into `BgTask` as a
progress shell only. Upstream yazi routes every operation through a single
scheduler (queued workers, per-task progress, inspect/cancel). AGENTS.md
already mandates `Intent → OperationPlan → OperationDispatcher → executor`
for all writes; the dock had no dispatcher.

Unsequenced concurrent copies contend on IO, a delete racing a copy of the
same path produces undefined results, and cancellation only exists where
each call site remembered to wire an `AtomicBool`.

## Decision

- Introduce a single **operation queue** in the dock application layer:
  a `QueuedOp` enum (copy/move/recycle/hardlink/symlink/bulk create/shell
  command) drained FIFO by a bounded worker pool on background threads.
- Every mutating action must enter the queue through
  `OperationDispatcher::submit`; direct `std::fs` mutation paths in the UI
  layer are migrated to queue submissions. Read-only listing/preview stays
  off-queue.
- Each queued op carries a cancel flag surfaced through the existing
  `BgTask` row (cancel button), a progress callback, and an optional
  output tail for the inspect affordance added in the shell work.
- Executors stay dumb: a queued op is a closure returning
  `Result<String, String>`; retries and conflict prompts are decided by
  the dispatcher/UI before enqueue, not inside the worker.
- Ordering guarantee is per-queue FIFO. Ops on disjoint destination roots
  may run on the pool concurrently; ops touching the same destination
  directory are serialized by a destination-keyed lock.

## Consequences

- `main.rs` mutation call sites move behind the dispatcher; `BgTask`
  remains the render surface but is now fed by queue state rather than
  ad-hoc pushes.
- The app-trash/recycle and shell-command paths migrate first (they
  already have cancel + output plumbing), then copy/move/link.
- This is the seam a future `trash:`/`archive:` VFS provider would also
  submit through.

## Implementation note (landed 2026-09-27)

The landed form is a deliberate simplification of the worker-pool sketch
above:

- `yazi_ops.rs` hosts a single serial `Dispatcher` thread with
  `submit(op) -> (id, cancel_flag)` and `drain_events()` drained on the
  300 ms UI tick alongside `poll_dds`. One worker — not a pool — because
  serializing all fs writes removes same-destination races entirely; the
  destination-keyed-lock refinement can come later if throughput demands.
- `FileOp` covers `TrashBatch`, `PurgeBatch`, `PurgeSlot`, `RestoreSlot`,
  `Rename`, `RenameBatch`, `Mkdir`, `Touch`, `CopyTree`, `MoveTree`;
  events are `Progress`/`Finished` with a line-oriented payload that the
  UI maps back to `EditOp` undo entries.
- **Inline dispatch**: bounded micro-ops (single rename, mkdir, touch)
  run through `yazi_ops::run_sync` — the same executor semantics without
  a queue hop, since they complete in bounded time. Unbounded-latency
  writes (batch delete, purge, restore, copy/move trees) must go through
  the queue.
- Routed so far: `delete_selection`, `permanent_delete_selection`,
  `trash_restore`, `trash_purge_slot`, `trash_empty_all`, bulk rename,
  inline rename commit (via `run_sync`), new file/dir (via `run_sync`),
  and the DDS `trash` event. Paste keeps its existing backgrounded
  Shell/fs executor — per the single-executor rule it is not
  double-submitted.
- Cancel granularity is per-batch-item: the shared `AtomicBool` is
  checked between items, so a `w` cancel stops the batch at the next
  item boundary.
