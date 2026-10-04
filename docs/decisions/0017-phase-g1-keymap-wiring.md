# 0017: Phase G1 — wired single-key keymap takes effect

Date: 2026-09-18

## Status

**G1 conditionally accepted (2026-09-18 Villa)**: single-key wiring works; the unified shortcut list is deferred — do not keep expanding the keymap. Continue in [0018](0018-phase-g2-config-theme.md).

History: **G1 in progress**. G0 in [0016](0016-phase-g-extensions-kickoff.md).

## This slice must deliver

1. Build a **single-key** binding table from the embedded default `keymap-default.toml` (plus an optional user `%APPDATA%\yazi\config\keymap.toml`); user entries win.
2. Only active while the **desktop shell has focus** (must not steal keys when the address bar/filter/search/rename/command-palette input is focused).
3. Cover the implemented runs: `leave`/`enter`/`open`/`yank`/`yank --cut`/`paste`/`remove`/`remove --permanently`/`rename`/`refresh`/`escape`/`back`/`forward`/`arrow prev|next|top|bot`/`tab_create`/`tab_close`/`quit`/`close`.
4. Keymap browse panel gains "reload"; the status bar reports the number of active single keys.
5. Multi-key sequences (e.g. `g g`), plugin runs, Yazi chords with Ctrl/Alt: **not in this slice**.

## Constraints

* `--locked --offline`; do not touch `vendor/`; do not pull in the full `yazi-config`
* clippy `-D warnings`; hand the build to Villa

## Manual test

1. Click the file list to take focus (do not leave it in an input)
2. `j` / `k` move selection; `h` goes up; `l` or `Enter` opens
3. `y` copy, `x` cut, `p` paste (with a selection)
4. Click into the filter box and press `j` — it should type the letter, not move the selection
5. `Ctrl+Shift+M` → reload
