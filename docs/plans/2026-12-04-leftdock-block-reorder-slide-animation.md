# LeftDock block-reorder "make-room" slide animation — design & test plan

Requested: *"拖动左侧 pane 里的块上下移动，其他块有让位滑动的动效，和 tab 一样的。"*

Goal: when a Quick Access block (LeftDock) is dragged up/down, the **other**
blocks slide out of the way with a smooth 165 ms cubic-out animation — the same
feel as the workspace-tab reorder in `TitleBar.tsx` — instead of today's
behaviour where only the dragged block moves (`translateY(dy)`) and the
neighbours snap into place only after release.

## Current behaviour (baseline)

`app-nsh/src/components/LeftDock.tsx`:

- Drag state: `const drag = signal<{ id, dy, slot } | null>(null)` (line 611);
  `trackDrag` snapshots `leftDockBlocks()` + `blockBoxes` and computes `slot`
  via the pure `dockDropSlot(...)` (line 569).
- The dragged block wrapper only (line 1355–1367):
  `zIndex: dragging()?10:0`, `opacity: dragging()?0.85:1`,
  `transform: [{ translateY: dragging() ? drag()!.dy : 0 }]`.
- Neighbours are **static**; the sole cue is `DockDropLine` (line 1370).
- Commit (`finishDrag(true)` → `reorderDockBlock(id, slot)`, line 621/629)
  rewrites `leftDockOrder` (`state.ts:1862`) and the list reflows **instantly**.

## Reference behaviour to mirror

`app-nsh/src/components/TitleBar.tsx` (tabs):

- Each tab computes `neighborShiftTarget()` (line ~490): `±step` when its index
  sits between `fromIndex` and `targetIndex`, else `0`.
- `const shiftX = createAnimatedValue(0)` + an `effect()` watching the target
  animates it: `shiftX.timing(nextTarget, { duration: 165, easing: Easing.out(Easing.cubic) })` (line 507–526).
- Slot style applies `transform: [{ translateX: shiftX }]` and fades the
  dragged source to `opacity: 0` (line 583–586).

Key idea: neighbours are animated **to the make-room position during the
drag**, so on commit they are already where they end up — no post-drop FLIP is
needed to match the "tab" feel.

## Proposed design

Adapt the tab pattern to the vertical, variable-height LeftDock list.

1. **Pure helper** `dockBlockShiftTarget(order, boxes, id, slot): number`
   (sibling to `dockDropSlot`, `LeftDock.tsx`): returns, for the *neighbour*
   block `id`, the `translateY` it should assume while `id`'s block is dragged
   to `slot`:
   - `from = order.indexOf(id)`, `step = boxes.get(id).h + DOCK_GAP` (4 px),
     direction `dir = slot <= from ? +1 : -1` (block below the gap shifts down,
     block above the gap shifts up).
   - `+dir * step` when `id` sits in `[slot, from)` (slot above) or `(from, slot]`
     (slot below); `0` otherwise (including the no-op slot `from`/`from+1`).
   - Uses the **dragged block's actual height** (`blockBoxes`), so a tall
     DRIVES block vacates its full footprint.

2. **Animated offset per block.** Replace the static neighbour layout with a
   per-block `AnimatedValue` (`createAnimatedValue(0)`), driven by an `effect`
   that watches `drag()` + `dockBlockShiftTarget(...)` and calls
   `timing(target, { duration: 165, easing: Easing.out(Easing.cubic) })` — the
   same call as `TitleBar.tsx:521`. Apply `transform: [{ translateY: shift }]`
   to the neighbour wrapper (dragged block keeps its own
   `translateY: drag().dy`).

3. **Settle on commit.** On `finishDrag(true)` the order changes, indices
   recompute, `dockBlockShiftTarget` returns `0`, and the `effect` animates
   each neighbour back to `0` — but because the list now lays out at those
   positions, the reset is visually a no-op (same seamless drop as tabs). On
   `finishDrag(false)` the same reset restores the original order.

4. **Reduced motion.** Respect `prefers-reduced-motion` by setting the offset
   directly (no `timing`) — confirm whether `AnimatedValue.timing` already
   honours the system setting (as `demo-host.js` does for the loading dot) and
   gate the `effect` accordingly.

5. **Keep the rest.** `DockDropLine`, `dockDropSlot`, `consumePress`, the
   drag-threshold `PanResponder`, and `reorderDockBlock` persistence are
   unchanged.

## Test plan

Unit (`app-nsh/App.test.tsx` — pure helpers first):

- `dockBlockShiftTarget`: dragging `id` from index 0 → slot 3 returns `-step`
  for blocks 1..3 and `0` for others; slot 0 → 1 (no-op) returns `0` for all;
  a tall block yields `step = h + 4`.
- Invariant: `dockDropSlot` slot and `dockBlockShiftTarget` signs agree (a
  block shifted "down" is the one whose drop line appears above it).
- `moveDockBlock`/`reorderDockBlock` still pass; a reorder of a tall DRIVES
  block persists the order once (no duplicate `schedulePersistSettings`).

Manual (Windows 11, `app-nsh` debug build):

- Drag DRIVES above PINNED: neighbours slide up ~165 ms to make room; the
  accent drop line tracks the slot; release commits with no jump.
- Drag PINNED below REMOTE; then a no-op drag (release at the same slot) and
  confirm neighbours settle back without reordering.
- Scroll the dock mid-drag, and `onPanResponderTerminate` (scroll steals the
  gesture) → no commit, neighbours settle.
- Toggle `prefers-reduced-motion: reduce` → offsets apply instantly.
- Accessibility: neighbour wrappers expose a shifting state in
  `accessibilityValue` for automated assertion (mirroring
  `workspace-tab-slot-*` which reports `neighborShiftTarget`).

Automated (optional): extend `web-demo/tools/headless-check.mjs` to simulate a
pan on a block header and assert the neighbour's computed `translateY`
converges to `±(draggedHeight + 4)` before release.

## Files touched (when implemented)

- `app-nsh/src/components/LeftDock.tsx` (helper + animated neighbour offsets).
- `app-nsh/src/state.ts` (no change expected; `reorderDockBlock` already
  persists).
- `app-nsh/App.test.tsx` (new unit tests).
- Decision note in `docs/decisions/0074` is unaffected; this is a frontend
  polish item and needs no bridge change.
