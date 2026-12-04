# 0066: One-Row Module Toolbars, Process Inspector, Heat Treemap, Search Progress and `$MFT` Scan Speed

## Status

Accepted (v0.2.1 polish, no version bump). Touches `app-nsh`
(`SystemPanes.tsx`, `PreviewPane.tsx`, `StatusBar.tsx`, `Overlays.tsx`,
`state.ts`, `processTree.ts`, `backend.ts`, `lang.ts`) and `owl-bridge`
(`mft_scan.rs`, `ntfs_index.rs`, `search_progress.rs` (new), `tools.rs`,
`content_search.rs`, `server.rs`). No manifest, lockfile, `UPSTREAM_LOCK.json`
or vendor change.

Deletes and recycles started from the Disk Scanner, and End Task / End
Process Tree, keep their existing paths (`ops.delete` through the
dispatcher; `sys.kill_process`). Only the place where they are confirmed
moves. The GUI still performs no filesystem write.

## Context

- **Task Manager and Disk Scanner were too tall.** Each had a toolbar, a
  second filter/options row, and a bottom bar holding the selected item, its
  actions and its confirmations. The process filter took the whole row.
- **Tree mode was hard to survey.** It had no way to fold every tree at
  once.
- **Selection had no detail view.** A selected process showed nothing in
  the right-hand Preview/Inspector dock.
- **Treemap colour carried no information.** Every tile was the same olive
  tone, so size could not be read from colour.
- **Search gave no feedback.** It showed only a spinner until results
  arrived.
- **The status bar ended loosely.** Its right edge had a separator plus a
  fixed 46 px owl perch, even when the owl was elsewhere.
- **C: scanned in ~6.8 s via `$MFT`; the DumpingGround reference does it
  in under 5 s.** Its scan core is essentially the same algorithm.
  Comparing the two found no single bug. The extra time came from work
  around the read:
  1. **A second `$MFT` reader.** The search index's low-priority warm-up
     (`boot_warm` / `warm`, ADR 0061) could be reading the same `$MFT` at
     the same time, fighting over disk and cores.
  2. **An oversized reply.** It inlined depth 4 × 40 children as a
     `serde_json::Value`, roughly tens of thousands of nodes. Building it
     counted inside `elapsedMs`, and it was then serialised over IPC.
  3. **Per-record decode overhead.** Each of ~2M records decoded data runs
     nobody used, decoded DOS 8.3 names that were then discarded, and
     allocated a temporary `Vec<u16>` and a hard-link de-dup `Vec`.
  4. **A stable sort** of child lists, which needs no stability.

## Decision

### 1. Single-row module toolbars

Both modules now use one 36 px toolbar row. Buttons are 24 px high
(`ToolBtn`). Below 900 px (Task Manager) or 1100 px (Disk Scanner) of
measured width, labelled buttons collapse to icon-only. The label stays
both as the accessibility label and as the tooltip.

**Task Manager row, in order:**
- Tree/List segments
- **Collapse All / Expand All** (Tree mode only; one click folds or
  unfolds every parent)
- a 180 px filter
- process count
- selected process path
- Reveal, End Task, End Process Tree
- Refresh

**Disk Scanner row, in order:**
- root menu
- **Up** (always an up-arrow icon)
- path
- method badge
- view and metric segments
- filter
- Elevate (`$MFT`)
- Drill, Open, Recycle, Delete
- Rescan / Cancel

**Confirmations and the bottom bars.** Confirmations (End Task / Tree,
Delete, Relaunch elevated) take over the same row in danger or accent tone
and keep their test IDs. Both bottom bars are removed. Disk Scanner tile
details now appear in a floating chip at the bottom-right of the body,
shown only on hover or selection.

### 2. Process Inspector

Selection is stored per pane (`taskSelectedPids`). When the active pane is
in Task Manager mode and a process is selected, the Preview dock renders
`ProcessInspector` instead of the file preview. It shows:

- **Header:** shell icon, name, PID and status.
- **Metrics:** CPU %, Working Set, Private Bytes, Threads.
- **Process tree:** subtree totals when the process has descendants, plus a
  clickable list of child processes.
- **Details:** PID, parent, start time, status, access, executable and
  directory.
- **Actions:** Reveal, Copy path, End Task. End Task routes into the
  toolbar confirmation.

In any other mode, the dock shows the file preview as before.

### 3. Heat palette

A tile's heat is its share of the current focus, on a log scale over four
decades:

`heat = clamp01(1 + log10(share) / 4)`

Heat is interpolated through the stops green `#22c55e` → cyan → yellow →
orange → red `#ef4444`. Folders are vivid. Files are faded slightly toward
the background, so structure still reads. Borders are a darker (dark
theme) or lighter (light theme) shade of the heat colour. Text is black or
white, chosen by luma. Nested sub-tiles use their own share, so both levels
read. Aggregate "(N more)" tiles stay neutral. The tree's size bars use the
same scale.

### 4. Search progress

`SearchProgress` (bridge) counts folders, files and hits with relaxed
atomics from any walker thread. It emits at most one `search.progress`
event every 120 ms. The event carries `{taskId, phase, dirs, files, hits,
total?, current, elapsedMs, done}`. The current path is formatted only by
the thread that wins the emit slot. A guard always emits a final `done`
event, however the request ends.

| Request | Phases | Total |
| --- | --- | --- |
| `search.run`, name walk | `walk` | none |
| `search.run`, content | `content` | index candidate count, when the index supplies candidates |
| `dupes.find` | `walk`, then `hash` | candidate count during `hash` |

The Search overlay shows only the event for the active task:

- **Bar:** determinate when a total is known, otherwise an indeterminate
  sweep. The sweep position is derived from `elapsedMs`, so no UI timer
  exists.
- **Summary:** "folders · files · hits · elapsed".
- **Current path:** middle-truncated to a fixed width, so the layout never
  jumps.

Mock mode emits nothing, so `nsh test` stays deterministic.

### 5. `$MFT` scan speed

1. **Foreground preemption.** A whole-drive, non-cached Disk Scanner scan
   holds `SearchIndexService::begin_foreground_scan()`.
   - Starting the scan cancels a running low-priority warm-up.
   - While any foreground scan is active, `warm()` refuses to start.
   - When the last guard drops, any preempted warm-up is restarted, with
     its tried-set cleared.
   - User-requested (normal-priority) index builds are not cancelled.
2. **Inline depth 2.** `MFT_INLINE_DEPTH = 2` caps the levels inlined in
   the reply. The volume stays in `MftCache`. Expanding a tree folder
   beyond depth 2 asks the bridge with `useCache: true` and grafts the
   children in place (`expandDiskScanNode`), without moving the treemap
   focus. Drilling also uses the cache, as before.
3. **Lean decode.** The bulk scan calls `decode_record_with(.., false)`, so
   data runs are decoded only for record 0. DOS 8.3 names are decoded only
   when a record has no long name. UTF-16 names are decoded without a
   temporary `Vec`. Hard-link de-duplication uses a 16-slot stack array.
4. **Unstable sort** for child lists.

**Not yet verified.** Whether C: is now under 5 s has **not** been
measured on a real elevated run. The changes above are covered by unit
tests (decode equivalence, DOS-only names, preemption guard), not by a
timing. Record the machine, OS and measured time here after a manual run.

### 6. Status bar

Changes:
- The separator between the Tasks pill and the owl perch is removed.
- The Tasks pill padding drops from 8 px to 6 px.
- The bar's right padding drops from 8 px to 4 px.
- The perch collapses to 0 px when the owl is hidden or perched elsewhere.

Its rect is registered right-anchored, so the owl lands in the same place.

## Consequences

**Benefits:**
- Both modules gain about 60 px of vertical space.
- Every action and its confirmation sits in one predictable row.
- Process details no longer need a tooltip.

**Costs and limits:**
- The `$MFT` reply is smaller. Folders deeper than level 2 need one
  extra round trip, answered from the cache.
- An index warm-up that would have overlapped a disk scan now runs after
  it.

## Verification

- `cargo +1.98.0 test --locked --offline`:
  - `search_progress` unit tests;
  - `search_run_and_dupes_stream_throttled_progress_and_a_final_done_event`;
  - `foreground_disk_scan_preempts_and_holds_off_index_warmups`;
  - updated `mft_scan` decode tests.
- `nsh test app-nsh`:
  - `module toolbars are one row …`
  - `disk heat palette, tree grafting, search progress model and the tight
    status bar`
- **Manual Windows timing of C:** pending (see §5).
