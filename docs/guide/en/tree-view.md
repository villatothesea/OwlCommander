# File tree view

Every file pane can switch between display modes:

- **Details** — the flat listing of the current folder with columns
  (default).
- **Compact List** — a denser list.
- **Grid** — thumbnails.
- **File tree** — a hierarchical, expandable view of folders, inspired by
  code-editor file trees.

![Tree view](../images/tree-view.png)

## Switching modes

- Use the toolbar view buttons (**Details View**, **Compact List**,
  **Thumbnail Grid**, **File Tree View**).
- Or open the pane's **…** menu in the path bar and pick **File tree**.
- Or right-click blank space in the pane → **View: File Tree**.

The mode is per-pane: one pane can stay in Details while another shows a
tree.

## Using the tree

- Click a folder's chevron (or its row) to expand/collapse it.
- Double-click a folder to navigate into it; double-click a file to open it.
- `↑` / `↓` move the selection through visible rows.
- `→` expands the selected folder; `←` collapses it or jumps to its parent
  row.
- `Ctrl+A` selects all visible rows.

Children are loaded lazily on first expand and cached until you refresh
(`F5`).
