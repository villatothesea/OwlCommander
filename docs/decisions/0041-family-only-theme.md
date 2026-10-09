# 0041: Theme family is the single theme system

Status: accepted (2026-10-15, Windows 11, user machine `tx_vi`)

## Context

The app shipped with two parallel theme mechanisms that disagreed with each
other:

- The family engine (`owl_theme::resolve` → token palette per family ×
  light/dark) pushed resolved tokens into GPUI's `Theme` via
  `sync_chrome_surfaces`.
- The legacy named-theme system (`active_theme` + `settings.colors`, e.g.
  "Kami" dark blue) was still read directly by titlebar / toolbar / status
  bar painting and by `ThemeColors` helpers.

Result: a user could select the `pure` family yet keep Kami's `#234775`
blue chrome — the visibly mixed palette that prompted this change. Named
theme application (`apply_named_theme` in `set_appearance_mode`, custom
theme cards on the Appearance page, the "New from current" preset button)
kept the second system alive.

## Decision

The family engine is now the only theme source. `settings.colors` became a
derived cache, not a source of truth:

- `sync_chrome_surfaces` takes `&mut AppSettings` and rewrites
  `settings.colors` from the resolved family tokens on every call
  (titlebar←chrome, toolbar←toolbar, divider/border←border,
  background←bg, foreground←text, accent←accent, selection←sel). Every
  settings mutation that re-syncs (family change, appearance change,
  token override, startup) therefore also repairs `colors`.
- `set_appearance_mode` no longer applies the Kami/Kami Light or
  Default Dark/Light named pairs; it only switches `appearance` and
  re-syncs.
- `reconcile_chrome_with_appearance` (which inferred appearance and
  rewrote `colors`/`active_theme` from stale color data) was removed —
  appearance is authoritative, never derived from colors.
- Registry base selection (`select_registry_kami`) is unconditional on
  the light/dark mode; it no longer depends on `active_theme` since all
  visible surfaces are family-driven.
- Appearance page shows only family cards. The custom named-theme card,
  `apply_settings_theme`, the "New from current" preset button,
  `AppSettings::apply_named_theme`, and `add_theme_from_current` were
  removed. Legacy `active_theme`/`themes` fields remain in
  `app-settings.json` for deserialization compatibility but are ignored
  by all rendering paths.

User customization survives through the family layer only:
`theme_overrides` (`fam:mode` → token → hex) is honored because
`resolve` applies overrides before `colors` is derived, so per-token
edits also reach the titlebar/toolbar cache.

## Consequences

- Selecting any family or flipping light/dark now repaints the entire
  window — chrome included — in one coherent palette. No Kami blue can
  linger.
- Configs that carry `active_theme: "Kami"` or hand-edited `colors` lose
  those colors at first sync; `appearance` and `theme_family` drive
  everything. The per-named-theme color-picker page
  (`settings_named_theme_page`) is unreachable UI kept for compatibility
  and can be deleted in a later cleanup.
- `settings.colors` may still be mutated directly by dormant code paths,
  but any later `sync_chrome_surfaces` call restores the derived values.

## Validation

- `cargo +1.98.0 check --locked --offline` — clean
- `cargo +1.98.0 clippy --locked --offline -- -D warnings` — clean
- `cargo +1.98.0 test --locked --offline` — 82 tests pass, including the
  new `hsla_hex` round-trip regression test (which caught a truncation
  bug fixed by rounding instead of `as u32`)
- `cargo +1.98.0 fmt` + `git diff --check` — clean
- Manual: switch families and light/dark in a running build; verify
  titlebar, toolbar, status bar, panes, lists, tabs, and popups all
  follow the selected family.
