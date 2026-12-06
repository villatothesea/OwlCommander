# File operations

All write operations flow through a task queue — you can watch progress and
cancel running jobs from the status-bar **Tasks** button (bottom dock).

## Basics

| Action | How |
|---|---|
| Copy / Cut / Paste | Toolbar buttons or `Ctrl+C` / `Ctrl+X` / `Ctrl+V` |
| Delete | `Delete` — moves items to the Windows Recycle Bin |
| Delete permanently | `Shift+Delete` — always asks first |
| Rename | `F2` or context menu → Rename (edits the name in place) |
| New folder | `Ctrl+Shift+N`, or the toolbar **New File, Bulk Create, Links** menu |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` for recent operations |
| Select all / invert | `Ctrl+A`, or context menu → Invert selection |

Copy between panes: select in one pane, paste in another — the destination
is always the active pane's folder.

**Settings → Behavior → Safety → Delete key** can make `Delete` ask before
recycling.

## Conflicts

Pasting over existing names opens a conflict dialog — **Skip**,
**Rename New** (auto-suffix), **Replace**, or **Cancel**.

## Links

The toolbar **New File, Bulk Create, Links** menu offers **Symlink** and
**Hard Link** creation for the selected item (admin/developer-mode rights
may be required for symlinks).

## Bulk operations

- **Bulk create** — generate N files/folders from a numbered pattern.
- **Bulk rename** — map many names at once with a preview table before
  applying (`Ctrl+K` → **Open Bulk Rename**).

## Path helpers

Context menu → **Copy Path** / **Copy Name** copy the full path or the
file name; the toolbar menu also has **Copy Full Path**.
