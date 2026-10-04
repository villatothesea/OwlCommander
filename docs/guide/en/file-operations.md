# File operations

All write operations flow through a task queue — you can watch progress and
cancel running jobs from the status-bar task button.

## Basics

| Action | How |
|---|---|
| Copy / Cut / Paste | Toolbar buttons or `Ctrl+C` / `Ctrl+X` / `Ctrl+V` |
| Delete | `Delete` — goes to the app recycle bin |
| Rename | `F2` or context menu → Rename |
| New file / folder | Context menu on empty space → New |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` for recent operations |
| Select all / invert | `Ctrl+A`, or context menu → Invert selection |

Copy between panes: select in one pane, paste in another — the destination
is always the active pane's folder.

## Conflicts

Pasting over existing names opens a conflict dialog — **Skip**,
**Overwrite**, or **Rename** (auto-suffix). Your choice applies per item.

## Links

The toolbar offers **hard link**, **symbolic link**, and **relative symlink**
creation for selected items (admin/developer-mode rights may be required
for symlinks).

## Bulk operations

- **Bulk create** — generate N files/folders from a numbered pattern.
- **Bulk rename** — map many names at once with a preview table before
  applying.

## Path helpers

Context menu → Copy path copies the full path. The command palette also
offers Copy parent path / file name / `file://` URL variants.
