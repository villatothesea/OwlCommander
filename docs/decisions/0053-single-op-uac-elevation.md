# 0053 — Single-operation UAC elevation ("retry as administrator")

## Context

Total Commander offers, on an access-denied file operation, a
"Retry as administrator" button that elevates *just that operation*.
OwlCommander previously only had whole-app elevation: the settings
toggle that relaunches the entire GUI under `runas`, plus the
long-lived elevated NTFS-index helper (`--indexer`). Relaunching the
GUI to delete one protected file loses window state and prompts UAC
far more often than needed.

## Decision

- **Wire format.** `yazi_ops::OpSpec` is the serializable form of an
  elevatable `FileOp` (`#[serde(tag = "kind", content = "v")]`).
  `spec_of`/`op_of_spec` convert both ways. Elevatable: Trash, Purge,
  Rename, RenameBatch, Mkdir, Touch, CopyList, SplitFile,
  CombineParts, Pack, RestoreSlot, PurgeSlot.
  **Not elevatable:** `WriteFile`/`WriteBatch` (carry raw buffer
  contents — an editor save into a protected directory reports its
  error instead of shipping the buffer through a request file) and
  `CopyTree`/`MoveTree` (unused fallback variants).
- **Request.** Every `enqueue_op` stashes the `OpSpec` for the op id
  in `pending_specs`; it is consumed the moment the op's Finished
  event is drained, so an offer can be made at most once per op.
- **Detection.** A non-cancelled failure on a non-elevated process is
  offered elevation when any `!` error line matches
  `win_adminop::looks_elevatable` — `os error 5` (ACCESS_DENIED),
  `os error 1314` (privilege not held), or `denied`/`privilege`
  wording. Localized OS strings still carry the `(os error N)`
  suffix, so detection is language-safe.
- **Prompt.** The GUI reuses the existing `confirm_prompt`
  (`kind = "elevate_op"`): "N item(s) failed — access denied. Retry
  as administrator (one UAC prompt)?" Declining clears the offer and
  the op stays failed; all three overlay-dismiss paths
  (`resolve_confirm no`, Esc, `close_overlays`) clear
  `elevate_offer`.
- **Helper.** On confirm the GUI writes
  `Data/tmp/admin-op/op-<pid>-<n>.json` and launches
  `OwlCommander.exe --admin-op <request>` via `ShellExecuteExW` with
  the `runas` verb and `SEE_MASK_NOCLOSEPROCESS` — one UAC consent,
  one process, and the returned `hProcess` lets the GUI detect a
  crashed helper and terminate it on task-row cancel.
- **Execution.** The `--admin-op` arm in `main` runs *before* the
  single-instance check and before GPUI init: the helper parses the
  request, rebuilds the `FileOp` via `op_of_spec`, and calls the
  **same** `yazi_ops::run_op` executor the normal queue uses — no
  second implementation of copy/delete/rename semantics, no bypass of
  the `Intent → Plan → Dispatcher → executor` chain (the elevated
  helper *is* the executor; the dispatcher events are synthesized
  back in the GUI). It writes `<req>.progress` lines and finishes by
  writing `<req>.result.json` through a temp+rename so the GUI never
  reads a torn file.
- **Completion.** `poll_elevated_jobs` (called from `poll_ops` each
  tick) reads progress for the "Elevated" task row; on result it
  allocates a synthetic op id, re-registers the original
  `PendingOpKind` and task id, and `inject_finished` pushes a normal
  Finished event — so undo records, trash payloads, pane refreshes
  and status lines run through the identical handler as a normal op.
  The original op already consumed its `pending_specs` entry, so a
  failed elevated retry cannot re-offer itself.
- **Failure model.** UAC declined / launch error →
  `spawn_elevated` `Err` → status message, task row never created.
  Helper exits without a parseable result → process-handle check
  detects death, the result is re-read once after 30 ms (write may
  have just landed), then a synthesized `!elevated helper exited
  without result` failure is injected. Task-row cancel →
  `TerminateProcess` → the dead-helper path injects
  `cancelled = true`.
- **Bugfix folded in.** `poll_ops` previously ran
  `result.unwrap_or_default()`, silently turning a `Finished{Err}`
  into an empty success. `Err(e)` now becomes a `!{e}` line, so
  total failures (and elevated failures) mark the task failed.

## Why not reuse the indexer pipe

The `--indexer` helper is a long-lived resident service with a named
pipe. File ops are bursty and per-user-file; a resident elevated
process holding a pipe open is a larger attack surface and a
privileged lifetime the app does not need. The one-shot helper dies
with the operation.

## Security notes

- The request file contains only paths and op parameters — never
  file contents, never credentials, never remote URLs.
- The helper trusts its request file: it lives in the per-user
  `Data/tmp` directory, and the elevated process executes whatever
  `OpSpec` it parses. A local attacker with write access to that
  directory could craft a request — same risk profile as any
  helper-that-reads-a-file design (the indexer pipe included), and
  mitigated by the helper running only the path-based op set (no
  raw writes, no process exec, no network).
- UAC consent text is Windows' own dialog for the signed/unsigned
  OwlCommander binary — we never render a fake credential prompt.

## Known gaps (vs TC)

- Elevation is per-**op**, not per-**item**: a batch failing on 1 of
  40 items retries the whole batch elevated. TC similarly retries
  the whole operation from its error dialog.
- `WriteFile`/`WriteBatch` are never elevated, so saving a file into
  a protected directory from the F4 editor reports the error rather
  than offering UAC — deliberate, buffers do not go on the wire.
- Elevated ops report progress but cannot pause (the helper's pause
  flag is inert); cancel works via process termination.
- If the GUI exits while a helper runs, its request/result files
  remain under `Data/tmp/admin-op/` until the next cleanup sweep.

## Verification

Automated (`cargo +1.98.0 test --locked --offline`, 161 tests):

- `win_adminop::helper_executes_mkdir` — real `run_helper` end-to-end:
  request JSON → `run_op` → result file round-trip (non-elevated).
- `request_result_roundtrip`, `denied_detection` (os error 5/1314,
  localized strings, non-matches).
- `yazi_ops`: `op_spec_roundtrips_elevatable_ops` (all 12 variants
  through serde), `op_spec_declines_byte_and_tree_ops`,
  `inject_finished_delivers_synthetic_event`.
- `clippy -D warnings` clean; `bootstrap.ps1 -VerifyOnly` clean;
  `git diff --check` clean.

Manual Windows validation is **pending** — compilation and the
non-elevated helper test do not prove the UAC path. Checklist for the
next manual pass: attempt delete/rename/copy into `C:\Windows\Temp`
or another ACL-protected dir → confirm prompt appears once → UAC
consent → op succeeds → undo/refresh behave; decline UAC →
"elevation declined" status; cancel mid-copy → task ends cancelled.
Record machine/OS and result here after the run.
