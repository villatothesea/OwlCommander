# 0065: Unified LeftDock — Ordered Blocks, One Right-Edge Line, Context-Menu Routing

## Status

Accepted (v0.2.1 polish, no version bump). UI-only: `app-nsh` (`LeftDock.tsx`,
`state.ts`, `FilePane.tsx`, `ToolDialogs.tsx`, `lang.ts`). No bridge, Rust,
manifest, lockfile or vendor change. All mutations here are app settings /
session state (persisted through the bridge storage RPC); no filesystem
writes, so the `Intent → OperationPlan → OperationDispatcher` rule is
untouched.

## Context

The LeftDock had three tabs: `Places | File | Apps`. Pinned files and launch
groups were one click away from the folders and drives, so the dock never
showed everything at once. Within a card, the right-side elements did not
line up. Header counts sat 4 px inside the card. Row badges, drive
free/total figures and file sizes sat 6 px inside. Blocks could not be
reordered. The context menu still said "Send to File Dock" / "Send to Apps
Dock", and its toasts named tabs that are now gone.

## Decision

### 1. One scroll of peer blocks

The tab strip is removed. The 36 px `left-dock-header` stays, because it is
part of the shared header baseline with the pane path bars and the Preview
header. It now holds the title plus two buttons: **New group** and
**Collapse / Expand all**.

Below the header, a single scroll renders **blocks**:

* the built-in Places sections — `pinned`, `locations`, `drives`, `remote`;
* every file group, as `file:<group id>`;
* every app group, as `apps:<group id>`.

Each block is the same `RailSection` card, with the same folding (block id =
collapse key, unchanged from before), accent colour and header menu. A single
borderless **+ New group** footer, and the header button, open one dialog
with a **Files / Apps** kind picker.

### 2. Persisted order and migration

`leftDockOrder` (settings snapshot key `leftDockOrder`) stores the resolved
block ids. `resolveDockOrder(saved, fileIds, appIds)` is pure:

* Unknown and duplicate ids are dropped, e.g. deleted groups or junk.
* A block missing from the saved order is inserted right after its
  **default-order predecessor**. The default order is Places, then file
  groups, then app groups. This covers new groups, first run, and settings
  written before this decision, which have no key at all and therefore get
  the default order.
* A new file group therefore appears below the last file group, wherever the
  user has moved things.

Existing `pinnedFileGroups`, `appGroups`, `collapsedDockSections` and
`dockSectionColors` keep their shapes and keys. Saved context-menu schemes
keep their order, enabled state and shortcuts. Only the labels of the three
renamed built-in verbs (`pin-places`, `send-file-dock`, `send-apps-dock`) are
refreshed.

### 3. Drag to reorder

The section header is the drag handle. A `PanResponder` claims the gesture
only after **4 px of mostly vertical** travel, so a click still folds the
section and a horizontal wiggle does nothing.

While dragging:

* the block follows the pointer (`translateY`, 0.85 opacity);
* an accent **drop line** is drawn in the 4 px gap where the block will land;
* no-op slots show no line.

The slot comes from `dockDropSlot`, which compares the dragged header's
midline with the other blocks' centres. Using the header rather than the
block's own centre means a tall block such as DRIVES moves as easily as a
one-line block. The block layouts are snapshotted when the drag starts.

On release, `reorderDockBlock` commits the new order and persists it. A press
delivered as part of the same release is swallowed, so the drop does not
toggle collapse.

### 4. One right-edge alignment line

`DOCK_ROW_PAD_X = 6` is the right padding of every row and every section
header. The following elements therefore all end on one vertical line,
6 px inside the right edge of a highlighted row:

* header counts;
* header `+` buttons (to the left of the count);
* Recycle Bin, SSH and ZIP badges;
* drive free/total figures;
* file sizes.

### 5. "Add to LeftDock" routing

| Entry | Menu item (verb id) | Target |
| --- | --- | --- |
| Folder | Pin to LeftDock (`pin-places`) | PINNED |
| `.exe .lnk .bat .cmd .com .msc .ps1 .appref-ms .url` | Add to LeftDock Apps (`send-apps-dock`) | topmost app group |
| Any file | Add to LeftDock Files (`send-file-dock`) | topmost file group |

"Topmost" follows the user's current block order. If no group of that kind
exists, "Pinned Files" or "Quick Launch" is created.

The path is the row's real full path. Search hits therefore pin their
target, not `search://`. Adding a file that is already in the group shows a
toast and changes nothing. Each group header menu also offers **Add Selected
File Here** to choose a specific group.

## Verification

`app-nsh/App.test.tsx`:

* **Pure helper tests:** default, migration and junk handling; move and slot
  maths; settings snapshot round trip; routing; menu-label migration.
* **Unified dock:** Places, file and app cards in one scroll; the alignment
  line checked at the pixel level.
* **Drag:**
  * the click guard;
  * the drop line;
  * moving up and down, including a group to the top;
  * the release not toggling collapse.
* **Context menus:**
  * file → topmost file group, which follows reordering;
  * duplicate add is a no-op;
  * Add Selected File Here;
  * folder → PINNED;
  * `.lnk` → app group.

All run headless under `nsh test`. Manual drag feel on a real Windows desktop
has **not** been validated yet.
