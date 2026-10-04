# 0018: Phase G2 — thin import of yazi.toml / theme

Date: 2026-09-18

## Status

**G2 in progress**. G1 conditionally accepted (Villa): single-key wiring works; **the unified shortcut list is deferred** — do not expand the keymap in this phase.

## This slice must deliver

1. Embed a default `yazi-default.toml`, layered under `%APPDATA%\yazi\config\yazi.toml` (if present).
2. Read and display `[mgr]` / `[preview]` summaries; the `[flavor]` dark/light names from `theme.toml` (full token→GPUI mapping deferred).
3. **Apply** `show_hidden`: when false, the list hides items starting with `.` (the Windows hidden attribute is deferred).
4. Settings panel `Ctrl+Shift+,`: view the summary, toggle show_hidden, reload, switch light/dark (reusing the existing Theme).
5. Add the corresponding entries to the command palette.

## Explicitly out of scope

* Full `yazi-config` / sort algorithm parity / opener rule execution
* Full mapping of theme semantic colors to GPUI
* Keymap table expansion (Villa: revisit after the unified list)

## Manual test

1. `Ctrl+Shift+,` opens the settings panel showing show_hidden / sort etc.
2. Toggling "show hidden" shows/hides `.`-prefixed items (create `.hidden-test` in a test directory)
3. "Reload" refreshes the summary after editing the user yazi.toml
4. The light/dark button still works
