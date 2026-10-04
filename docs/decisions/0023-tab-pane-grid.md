# 0023: Tab × PaneGrid (revises 0021)

Date: 2026-09-19
Status: current (replaces the "ratio three columns only" layout constraint in 0021)

## Motivation

0021's gap: modeling only Yazi's `mgr.ratio` as parent/current/preview forces cross-directory work through tab switching — painful in a GUI.
Needed: **multiple panes inside one tab**, selectable layouts (1×2 / 1×3 / 2×2…), and file drag between panes.

## Model

### Tab

- One workspace session.
- **Owns** its PaneGrid (layout template + pane list).
- Tabs' views are independent of each other.
- Tab capabilities: drag to reorder, pin, per-tab close, double-click close.

### Pane

- Independent: `Location` (cwd), selection, history, list scroll position.
- A tab can hold several panes.
- **Cross-pane drag**: defaults to **copy**; a setting switches it to **cut (move)**.
- Keyboard copy/paste still works (yank → focused pane → paste).

### Layout templates

- At minimum: `1×1`, `1×2`, `1×3`, `2×2` (extensible later).
- "Yazi classic" = `1×1` main list + optional **Parent-mode sidebar** + **Preview** (approximates the old ratio as a preset, not the only layout).

### Left rail (sidebar)

- Sub-tabs: **Favorites (default) | Parent**.
- **Favorites**: quick access to folders/files (Windows Quick Access style).
- **Parent**: navigates the parent directory relative to the **focused pane** (siblings, highlighting the current spot); it is not a second copy-target drive.
- Parent / Preview toggles sit at **both ends of the bottom bar** (product feedback).

### Keeping it distinct from the top tabs

- Top tabs = the workspace list (there can be many).
- Multi-pane = **a layout inside that tab**; left/right cells show **paths** — no second mini tab strip.
- The copy says "side-by-side panes / layout", not "another kind of tab".

## Alignment boundary with Yazi

| Layer | Policy |
|---|---|
| Operation semantics (open, yank/paste, sorting, hidden, keymap habits) | Stay compatible with Yazi where possible |
| Window layout (multi-pane / favorites rail) | **OwlCommander enhancement**; no claim of pixel parity with the terminal |
| DDS / plugins / Lua | Still frozen and phased as before; the layout change does not reopen them |

## Explicitly out of scope (for this decision)

- IDE-style free tiling detached from tabs (orphaned panes with no owning tab).
- Phase H (installer/signing etc.) stays deferred.
