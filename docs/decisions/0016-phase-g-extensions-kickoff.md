# 0016: Phase G — Yazi extension completeness, kickoff scope

Date: 2026-09-18

## Status

**G0 in progress**. Phase F in [0015](0015-phase-f-preview-acceptance.md).

## Goal (whole phase)

Per `delivery-plan` / `yazi-compatibility.md`: config/keymap/theme import, Lua host, GuiView IR, DDS/chooser, plugin manifest and contract tests.

## G0 must deliver (this slice)

No full `yazi-config` / mlua integration. This slice only delivers:

1. **Command palette**: opens on `Ctrl+Shift+K`; filters by label; Enter runs an already-wired shell command (covering the existing Command registry and common file operations).
2. **Read-only keymap browser**: opens on `Ctrl+Shift+M`; shows `[mgr]` entries from the embedded upstream `keymap-default.toml`; overlays and marks source when a user `%APPDATA%\yazi\config\keymap.toml` exists; labels each entry "wired / unwired".
3. **Docs**: this file + the F exit [0015]; `delivery-plan` F/G rows updated.

## Later slices (G1+, not required in this commit)

* Full `KeyboardProfile::Yazi` → GPUI Action registration and user overlay hot-reload
* `yazi.toml` / theme import and settings UI
* Lua host (mlua) + a minimal functional plugin
* GuiView IR, DDS, chooser, plugin manifest and contract tests

## Constraints

* `--locked --offline`; do not touch `vendor/`
* Do not pull in the full `yazi-config` / `yazi-plugin` workspace members (unless a separate decision opens that)
* Unwired Yazi `run`s are displayed only — never pretend they executed
* clippy `-D warnings`; hand the build to Villa when done

## Acceptance manual test

1. `Ctrl+Shift+K` → type `preview` → Enter toggles the preview panel
2. `Ctrl+Shift+K` → `copy` → yanks the selection
3. Esc closes the palette
4. `Ctrl+Shift+M` → default keymap list with wiring markers; marks `user` when a user file exists

## G0 manual check

Villa confirmed (2026-09-18): both the command palette and the keymap browser open. Purpose review deferred; continue in [0017](0017-phase-g1-keymap-wiring.md).
