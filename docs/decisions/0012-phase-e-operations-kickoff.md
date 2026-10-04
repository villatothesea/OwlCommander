# 0012: Phase E — full file operations (whole-phase scope)

Date: 2026-09-18

## Status

**Closed.** Whole-phase scope below; device acceptance and follow-ups in [0013](0013-phase-e-operations-acceptance.md) (conditionally accepted by Villa 2026-09-18).

Exit criteria in `docs/delivery-plan.md`.

## Must deliver

1. **OperationPlan as the only write path**: all UI intents go through `DispatchRouter`; UI must never call `IFileOperation` directly.
2. **Rename** (single file + a reasonable batch/sequential rename entry).
3. **Copy / Move**: including same-directory conflict policy (at least: cancel / replace / keep-both as testable behavior); external drag-in may become a Copy plan in E (no longer hint-only).
4. **Delete → recycle bin** (default) and **permanent delete** (second confirmation); **Restore** from recycle if Shell capability allows.
5. **Hard link / symbolic link** (disabled with a stated reason when capability disallows).
6. **Clipboard / Yank**: copy and cut semantics; paste into the current directory produces a plan.
7. **Task Dock**: Queued/Running/Progress/WaitingForConflict/Cancelled/Succeeded/Failed; cancel and retry supported (per the executor's declared cancel semantics).
8. **Shell open**: open the selection with the system default app (read-only shell execute may bypass OperationPlan writes, but must go through the platform adapter).

## Constraints

* `--locked --offline`; do not touch `vendor/`.
* Dangerous operations form a displayable plan first; delete defaults to the recycle bin.
* Automated tests cover plan routing plus at least one copy/rename/recycle effect on a temp dir (reuse the WindowsShellExecutor test style).
* Each logical slice may be committed on completion; the final state needs clippy `-D warnings`, the relevant tests, `git diff --check`, and a launched build for Villa's acceptance.

## Reuse

* `yazi-gui-bridge`: `DispatchRouter`, `TaskCenter`, `NormalizedTaskEvent`
* `yazi-gui-platform-windows`: `WindowsShellExecutor` (copy/rename/recycle already exists)
* `docs/platform-operation-contract.md`
