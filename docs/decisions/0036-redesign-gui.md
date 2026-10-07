# 0036 — GUI redesign per `docs/mocks/owlcommander-redesign.html`

Date: 2026-10-01 · Status: accepted (in progress)

## Context

A designer produced a complete visual/interaction spec
(`docs/mocks/owlcommander-redesign.html`, ~2100 lines of tokens, CSS and DOM
specimens). The product requirement is 1:1 implementation — every dimension,
radius, color and component state is specified numerically.

## Decision

Implement the spec in phases, preserving all existing behavior (providers,
op dispatcher, undo timeline, keymaps). The spec is the visual contract; where
it conflicts with existing chrome, the spec wins.

### Theme architecture change (the boundary crossing)

Replace the 8-field `ThemeColors` model with a token engine:

- `owl_theme.rs`: 6 seed colors (`bg, surface, chrome, text, accent, folder`)
  + per-mode `MODE_DEF` statics (danger/ok/warn/ext-*/shadows) → `derive()`
  produces all 45 tokens exactly as the spec's JS `derive()` does
  (same mix/alpha/contrast formulas, srgb space).
- 10 theme families × light/dark, seed data transcribed from the spec.
  A family's `over` map applies **only when no seed is user-overridden**
  (same rule as the spec's `resolve()`).
- `app-settings.json` gains `theme_family`, per-variant `theme_overrides`
  (`"fam:mode" → {token: hex}`), `icon_config`. Legacy `colors` object is
  kept parsed but no longer read (schema stays backward compatible).
- `sync_chrome_surfaces` resolves tokens once and pushes them into both
  `ChromeSurfaces` global and `Theme::global_mut` (kit components keep
  working through `cx.theme()`).

### What the spec explicitly requires that is new behavior

Toasts (new notification stack), Activity center (Running/History tabs),
bottom dock (restore `DockPlacement::Bottom`), side-dock rail mode, Grid
view, responsive breakpoints (≥1440 / 1100 / 900 / 720-min), theme
editor/import/export, which-key sheet, drive usage meters.

## Phasing

See `docs/plans/2026-10-gui-redesign.md`. Each milestone is independently
buildable and committable; visual verification happens per-surface against
the HTML at 1440px.

## Consequences

- `ui_overlay.rs` constants change again (spec: 400/480/640/800 dialogs,
  10px radius, 48px header, 56px footer). The helper layer absorbs the
  change; call sites untouched.
- New i18n keys for every new surface label.
- Manual Windows validation is required per milestone before shipping.
