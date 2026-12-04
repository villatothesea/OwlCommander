# 0067: Disktree Browse Model, Single-Click Treemap Drill with Zoom, and "Quick Access" Sidebar Title

## Status

Accepted (v0.2.1 polish, no version bump). Up above the returned root and
re-rooting drills are amended by 0072: one Up moves one folder, and the old
map stays up while the parent loads. UI-only:

- `app-nsh/src/state.ts`, `components/SystemPanes.tsx`, `LeftDock.tsx`,
  `FilePane.tsx`, `ToolDialogs.tsx`, `Overlays.tsx` and `lang.ts`.
- One ignored benchmark in `owl-bridge/src/mft_scan.rs` gained reply
  timings.

No bridge protocol, manifest, lockfile, `UPSTREAM_LOCK.json` or vendor
change. Recycle and Delete still go through `deleteDiskScanNode` →
`backend.deleteItems` → `ops.delete` (dispatcher), always behind the toolbar
confirmation from ADR 0066.

## Context

After ADR 0066, the user still found the Disk Scanner slow and asked us to
learn from `huacnlee/disktree`, the NSH author's disk explorer.

**Reference sources.** Both were consulted read-only:

- disktree was cloned into `%TEMP%\disktree-ref`, outside this repository.
- `DumpingGround` (`internal/disk/mft_windows.go`,
  `internal/app/map_motion.go`) was read in place.

**What the comparison showed:**

- **Raw `$MFT` speed is already at par.** disktree's scanner is macOS/Linux
  only (a directory walk), so it has no NTFS path to copy. DumpingGround's
  `$MFT` reader uses the same structure as ours: 4 MiB chunks, a fixed
  buffer pool, at most 16 decode workers and an ordered merge. Release
  timing of `bench_synthetic_decode_throughput`:
  - 400k records decode in about 100 ms, so a 2M-record C: costs roughly
    0.5 s of CPU;
  - the depth-2 reply builds in 2–3 ms (about 270 KiB).

  So a cold C: scan is bound by disk I/O. No CPU change can bring it below
  the drive's sequential read time.
- **The real gap is the browse model.** disktree keeps the scan index in
  Rust. Every later view (enter, back, page, map preview) reads from it,
  bounded to `PAGE_SIZE` = 80 rows and `MAP_BUDGET` = 240 map tiles. Only
  an explicit rescan touches the disk.

  OwlCommander did the opposite in several places. Each of these cost a
  full `$MFT` re-read, seconds every time:
  - **Up above the returned root** started a fresh scan with `useCache`
    unset.
  - **Every Recycle or Delete** re-scanned the root.
- **Map cost scaled with the folder.** The treemap drew every top-level tile
  plus every nested sub-tile, up to about 1,640 views for 40 × 40, with no
  budget.
- **Tiles were keyed by index.** Any change re-created every tile.
- **Interaction:**
  - disktree uses LayoutAnimation on keyed tiles and "click to select,
    click a selected folder again to enter".
  - DumpingGround zooms: the new folder's map grows out of the rectangle
    its tile had, and Up shrinks back into it, over 320 ms.
  - The user asked for single-click drill-down with animation.
- **Sidebar title.** The header read "LeftDock", which is developer wording.

## Decision

### 1. Browse the `$MFT` index; read the disk only on Rescan

`diskScanFromIndex(result)` is true for `ntfs-mft` results. The volume
stays in the bridge's `MftCache` (ADR 0064/0066), and the actions below
are served from it, with no volume read:

| Action | Source |
| --- | --- |
| Drill into an unloaded folder | `useCache: true` (as before) |
| Tree expand beyond depth 2 | `expandDiskScanNode` (ADR 0066) |
| **Up above the returned root** | `useCache: true` (new) |

When the cache does not hold the path, the bridge falls through to a fresh
scan exactly as before. **Rescan** and **Elevate** always read fresh.

**Deletes against an index result** are pruned in place:

- `applyDiskScanRemovals` drops the item wherever it is loaded.
- It subtracts the item's size, allocation, files and folders from every
  loaded ancestor, even when the item itself lies deeper than the loaded
  tree.
- The pane remembers the removal (`DiskScanPaneState.removed`). Every later
  cache-served reply, including tree expands, is pruned with it, so
  browsing the index never brings a deleted item back.
- A fresh scan clears the list.

Fast-scan (directory walk) results keep the old re-scan after a delete.

### 2. Bounded treemap frames

`planTreemapTiles` draws at most `TREEMAP_TILE_BUDGET = 240` views per
frame (disktree's `MAP_BUDGET`), nested sub-tiles included:

- Top-level tiles always draw.
- Sub-tiles are granted largest-folder-first until the budget is spent.
- Slivers under 3 px are skipped.

Tiles and sub-tiles are keyed by path, so a change updates them instead of
re-creating them.

### 3. Single-click drill with a zoom transition

| Gesture | Target | Result |
| --- | --- | --- |
| Left click | Folder tile | Drills in at once, with a zoom |
| Left click | File or "(N more)" tile | Selects it |
| Right-click | Any tile | Selects it without drilling |
| Single click | Tree row | Selects it |
| Double-click | Tree row | Drills in |
| Drill In button | Selected folder | Drills in |

A right-click is how a folder is selected for Open, Recycle or Delete.
Folder tiles use the `zoom-in` cursor and carry an accessibility hint.
**No click deletes anything.** Recycle and Delete still need the toolbar
confirmation.

The motion follows DumpingGround `map_motion.go`. It is a camera transform
on the treemap canvas, driven by one `AnimatedValue`. That runs on the
native animation driver, with no JS frame loop or timer.

- **Enter** (`treemapZoomFrom(anchor, box, "enter")`): the new folder's map
  starts scaled into the rectangle the clicked tile occupied, then grows to
  the full canvas.
- **Exit** (Up): the parent's map starts magnified so the folder we came
  from fills the canvas, then shrinks back into place. The scale is clamped
  to ×12 for slivers.
- **Timing:** 320 ms, cubic ease-out, with an opacity rise from 0.45 to 1.
- **Async drills:** a drill served by the bridge plays its zoom when the
  target becomes the focus. An unknown anchor zooms from the centre.
- **Observability:** the canvas exposes the live state as `motion` and the
  last transition as `lastZoom`, for tests and diagnostics.

### 4. Sidebar title "Quick Access"

The visible "LeftDock" wording becomes **Quick Access**, Windows' own term
for a sidebar of pinned places, in all six languages. That covers:

- the header title;
- "Pin to / Add to Quick Access Files / Apps";
- the "Added to Quick Access · {group}" toast;
- the "New Quick Access Group" dialog;
- the command-palette sidebar toggle.

The context-menu scheme migration from ADR 0065 (`RENAMED_MENU_VERBS`)
refreshes saved labels. Internal identifiers (`LeftDock.tsx`, `left-dock-*`
test IDs, `leftDockOrder`) are unchanged.

## Consequences

**Benefits:**
- After the first `$MFT` read of a volume, drilling, Up, expanding and
  deleting cost no further disk read.
- The treemap paints at most 240 views, whatever the folder.

**Costs and limits:**
- An index result can drift from the disk when other programs write.
  Rescan reads it fresh, and the method badge marks cache-served replies.
- **Live behaviour is unverified.** The zoom's on-screen smoothness, and a
  cold C: time under 5 s, have not been checked on the user's machine. This
  session is not elevated, and the cold read is I/O-bound.
- **A stale-bridge hazard.** In dev, `app-nsh/bin/owl-bridge.exe`, an
  ignored copy from 2026-12-03, sits ahead of `target/release` in the
  bridge search order. It should be refreshed or removed so the live app
  does not run an old bridge.

## Verification

- `nsh test app-nsh`:
  - `sidebar is titled Quick Access …`
  - `treemap: one click drills into a folder with a zoom, Up zooms back
    out, files select, right-click selects folders`
  - `disktree-style browse model: zoom transforms, tile budget, index
    detection and in-place delete pruning`
  - The ADR 0064 test now selects a folder tile with a right-click before
    Delete.
- `cargo +1.98.0 test --release … bench_synthetic_decode_throughput --
  --ignored --nocapture`: 400k records in about 100 ms, reply in 2–3 ms.
