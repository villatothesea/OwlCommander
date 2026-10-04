# 0019: Phase G3 — apply yazi.toml sorting to the list

Date: 2026-09-18

## Status

**G3 conditionally accepted (2026-09-18 Villa)**. Continue in [0020](0020-phase-g4-chooser.md).

History: **G3 in progress**. G2 in [0018](0018-phase-g2-config-theme.md). The unified shortcut list remains deferred.

## This slice must deliver

1. The list honors the loaded config's sort_dir_first and sort_reverse (plus sort_by = alphabetical; other sort_by values still sort by name in this slice, noted in the status bar).
2. Toggling "reverse" in the settings panel applies for this session (like show_hidden, writing back to toml is deferred).
3. With no user config file, the status bar stays clean — only the show_hidden/sort summary.

## Not in scope

* mtime/size and other sort_by implementations
* A permanent engine-layer sort contract change (this slice re-sorts in the GUI viewport)
* keymap / Lua

## Manual test

1. After launch, the status bar shows no "cannot read … path not found"
2. Directories sort first by default; clicking "reverse" in the settings panel reverses name order
3. Clicking the "dirs first" toggle (if present) disables directory pinning
