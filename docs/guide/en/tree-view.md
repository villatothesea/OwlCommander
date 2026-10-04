# File tree view

Every pane can switch between two display modes:

- **List** — the classic flat listing of the current folder (default).
- **Tree** — a hierarchical, expandable view of folders, inspired by
  code-editor file trees.

![Tree view](../images/tree-view.png)

## Switching modes

- Click the tree/list icon at the right end of the pane's column header.
- Or use the **Layout** menu → **File tree / list view**.
- Or the command palette (Ctrl+P) → **Toggle file tree view**.

Tree mode is per-pane: one pane can stay a list while another shows a tree.
The mode is not persisted — new panes start in list mode.

## Using the tree

- Click a folder's chevron (or its row) to expand/collapse it.
- Double-click a folder to navigate into it; double-click a file to open it.
- `j`/`k` or `↑`/`↓` move the selection through visible rows.
- `l`/`Enter` expands a folder; `h` collapses it or jumps to its parent row.
- `Shift`+click/keys extend a range selection; `Ctrl+A` selects all visible.

Children are loaded lazily on first expand and cached until you refresh.
Very large trees are capped (depth 32 / 20k rows) to keep scrolling smooth.

## Scope

Tree view is available for local folders only. Remote (`sftp://`), archive
(`archive://`), and search (`search://`) panes keep the list mode — the
toggle is greyed out there.
