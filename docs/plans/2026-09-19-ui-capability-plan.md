# DuckCommander UI/capability plan (Villa HTML feedback · incl. 0023)

Date: 2026-09-19

## Ground rules

1. **Finalize the HTML first, then port to GPUI.**
2. **0021's layout clauses are void; 0023 (Tab × PaneGrid) governs.**
3. Where system or open-source capability already exists, don't invent our own stack (shell menus, rclone, eject-occupancy, etc.).
4. Phase H stays deferred. Disk scanning is done **last**, per your request.

---

## Filter vs search (item 3)

- **Drop the standalone "filter" box.**
- One search box in the title bar: default = name match in the current directory; a "recursive" switch on its right = subtree search.

---

## Requirement mapping

| # | Requirement | Plan |
|---|---|---|
| 1 | Remove the rename/recursive-search row, merge into the row above; delete the magnifier | P0 HTML + P1 GPUI |
| 2 | Search moves into the title bar; recursive switch on the right | same as above |
| 3 | Filter vs search: if no difference, delete filter | accepted: filter deleted |
| 4 | Parent/Preview toggles → both ends of the bottom bar | P0 / P1 |
| 5 | Tabs: drag reorder, pin, ×, double-click close | P0 mock / P1 |
| 6 | Multi-pane layouts 1×2/1×3/2×2…; several panes per tab | **0023**; P0 mock / P2 implement |
| 6+ | Drag between panes, copy by default, setting switches to cut | written into 0023; P2 |
| 7 | Top row of the list is always `…` + up icon = parent | P0 / P1 |
| 8 | Settings: theme, single/double-click open | P0 / P1 |
| 9 | Right-click: use the system menu when ours isn't built | P1: Windows Shell menu |
| 10 | Favorites sidebar; the Parent area's sub-tab defaults to Favorites | P0 / P1 |
| 11 | Removable drives + safe eject + occupancy viewer | P3 |
| 12 | Show size in the main list | P0 / P1 |
| 13 | Disk-space scan | **P5, last** |
| 14 | FTP, mapped drives | P4: rclone + WinFsp |

---

## Open-source / system capabilities

| Capability | Approach |
|---|---|
| System context menu | Shell `IContextMenu` |
| Safe eject + occupancy | eject API + Restart Manager / occupying-process list |
| FTP/SFTP/WebDAV/drive-letter mounts | **rclone** + **WinFsp** (external dependencies; prompt if not installed) |
| Icons | Tabler SVG (MIT) |
| Space scan | custom async walk + proportion UI (cf. WinDirStat/WizTree; P5) |
| Favorites | custom config file; optionally import Quick Access later |

---

## Phases

### P0 — HTML finalization (do immediately next)
- Single-row toolbar; title-bar search + recursive switch; no filter, no permanent rename box
- Bottom bar: favorites/Parent-related on the left, Preview on the right
- Tab interaction mock; `…` up row; size column
- Left rail "Favorites | Parent"
- **PaneGrid layout switching** + cross-pane drag mock (copy by default)
- Settings drawer: theme, open gesture, drag = copy/cut

### P1 — GPUI shell (no remote/scan)
Toolbar, search, bottom bar, `…`, size, settings, favorites, system context menu, tab drag/pin/close

### P2 — PaneGrid
Layout templates; focused pane; cross-pane copy/drag; Yazi classic as one preset

### P3 — Volumes & safe eject
### P4 — rclone remotes/mounts
### P5 — Disk scan (last)

### Deferred
H; full mlua / cross-instance DDS / real PDF rasterization

---

## Suggested defaults (changeable)

- Open: single-click selects, double-click opens (setting can switch to single-click open)
- Cross-pane drag: copy by default (setting can switch to cut)
- Remote: rclone client mounts only — no in-app FTP server
