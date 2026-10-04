# 0033: Per-pane file-tree view mode

## Status

Accepted (implementation landed in `example-dock`; manual validation pending below).

## Context

Every pane historically rendered a flat, virtualized file list
(`UniformListScrollHandle` + `render_file_row`). Users asked for an
Explorer/VS Code-style hierarchical tree inside each pane, referencing the
Zeron file tree (`zeron-main/crates/ui/src/files/tree.rs` and
`docs/file-tree-interactions.md`) as the interaction model. Zeron's tree is a
full workspace engine with async load states, drag tracking and
workspace/editor synchronization — heavier than this app needs.

## Decision

Each `MidColumnPanel` owns a `view: PaneView` (`List` | `Tree`) toggled
per-pane via the column-header button or the layout menu item
"File tree / list view".

- **Local provider only.** `can_tree()` requires `PaneProvider::Local`;
  remote, archive, and `search://` panes stay list-only and the toggle is
  disabled with an explanatory tooltip. Tree children come from the local
  `list_dir_entries` helper, which preserves the pane's own hidden/sort
  preferences per directory.
- **Flatten-on-expand model.** `tree_expanded: HashSet<String>` holds expanded
  directory paths, `tree_children: HashMap<String, Vec<DirEntry>>` caches one
  level per expanded directory, and `rebuild_tree_rows` DFS-flattens them into
  `tree_rows: Vec<TreeRow>` rendered by a second `uniform_list` tracked to a
  dedicated `tree_scroll` handle. Root rows mirror the live `listed` vec, so
  sort/hidden/filter changes propagate to the root level for free.
- **Caps.** 20_000 rows and depth 32 bound pathological trees; expansion
  loads children synchronously, matching the existing synchronous flat
  listing.
- **Interactions.** Single click selects; the 14px disclosure slot toggles a
  directory without changing the selection; double-click goes through
  `open_path` (dir → `navigate_to` re-roots the tree, file → opener);
  `j`/`k` move over flattened rows with `scrolloff` honored; `l`/Enter
  expands a collapsed dir before opening; `h` collapses the selected dir or
  jumps to its parent row before falling back to `go_up`; Shift-range and
  `Ctrl+A` operate on visible tree rows; `/`-find jumps within tree rows.
- **Invalidation.** `navigate_to` clears all tree state (new root);
  `refresh` additionally drops the subtree cache so expanded dirs re-list;
  `reload_listed` rebuilds rows whenever the live listing changes.
- **No persistence.** The view mode is in-memory per pane; sessions keep
  storing pane paths, not view modes.

## Why not Zeron verbatim

Zeron's tree carries workspace coupling (editor sync, drag sessions,
per-directory load-state UI) that does not exist here. OwlCommander reuses
its ideas — path-keyed expansion, incremental DFS flattening, uniform row
height, disclosure affordance — over the existing `DirEntry`/provider/ops
pipeline instead of importing its engine.

## Consequences

- Mutations keep flowing through the same selection (`SelKey` paths) and the
  same op dispatchers — tree mode introduces no second write path.
- `select_range_to`/`select_all_visible`/`find_arrow`/`move_selection` are
  view-aware; any future selection-driven feature must branch on
  `self.view` the same way.
- Synchronous child loading can stall briefly on very large directories;
  acceptable while flat navigation is equally synchronous.

## Verification

- `cargo +1.98.0 test --offline --locked` (example-dock): 50 passed, 0 failed.
- `cargo +1.98.0 clippy --locked --offline -- -D warnings`: clean.
- `cargo +1.98.0 fmt`: applied.
- Manual Windows validation (this machine, Win11 x64, release build):
  list-mode column headers and data rows re-aligned after restoring the
  left-anchored column geometry (fixed name width, `min_w` 48,
  `flex_shrink_0`, trailing slack before the view toggle). Verified via
  screenshots.
- Still pending manual checks: expand/collapse via disclosure + `h`/`l`,
  navigation into/out of dirs, find jump, refresh propagation, toggle on
  remote/archive/search panes (disabled), and `scrolloff`/`mouse_events`
  interaction in tree mode.
