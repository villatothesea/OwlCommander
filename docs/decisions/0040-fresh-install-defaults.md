# 0040: Fresh-install defaults — owl opt-in, English, empty Places, one tab

Status: accepted (2026-10-09, Windows 11, user machine `tx_vi`)

## Context

The first-run experience shipped with assumptions made during development:
the owl companion on, three seeded workspace tabs, and Desktop/Documents/
Downloads seeded into the Places tree. For the first public release the
product owner asked for a minimal, opt-in first run.

## Decision

When no local configuration exists (`app-settings.json` absent / field
absent), the app starts with:

- `owl_companion = false` — the owl renders nothing until the user enables
  it under Settings > Appearance > Owl companion. The serde default is
  `false` (not `default_true_bool`) so configs written before the field
  existed also keep the owl hidden rather than suddenly gaining it.
- `language = "en"` — explicit English instead of the empty string that
  only incidentally resolved to English via `Lang::from_stored`.
- `places_tree = []` — no seeded Desktop/Documents/Downloads shortcuts.
  `default_places_tree()` and `ensure_places_defaults()` were removed
  entirely: auto-refill on load/reload would also resurrect shortcuts a
  user deliberately deleted, so an empty tree now stays empty.
- One workspace tab named `tab1` (`tab_states` seeds only id 1,
  `next_tab_id = 2`). `restore_session` is unchanged: an existing
  `session.json` still restores its tabs verbatim — the single tab only
  applies to first run.

"Unless the user has a config file" is honored per-field through serde
defaults: a config that carries its own values keeps them; only absent
fields fall back to these new defaults.

Keyboard shortcuts are unaffected: `keys_profile` remains `windows_yazi`
and the built-in bindings stay hard-coded — "no shortcuts" here means no
sidebar Places shortcuts, not a blank keymap.

## Consequences

- Portable zip (`portable.flag` → `<exe>/Data/`) gives every download a
  true first run; local AppData users are untouched.
- Version bumped to `0.1.1` so the update channel can distinguish the
  release.
- Users who never open Settings never see the owl; toasts fall back to
  the classic notification cards.

## Verification

- `cargo +1.98.0 check --locked --offline` clean.
- `cargo +1.98.0 clippy -p example-dock --locked --offline -- -D warnings` clean.
- `cargo +1.98.0 test -p example-dock --locked --offline` — 80/80 pass.
- Fresh portable run (`dist/OwlCommander-0.1.1-portable`, no `Data/`
  beforehand): `Data/session.json` shows `tabs: 1`, `next_tab_id: 2`,
  `active_tab: 0`; UI shows single `tab1`, English UI, no owl, empty
  Places. `app-settings.json` is only written on first change.
