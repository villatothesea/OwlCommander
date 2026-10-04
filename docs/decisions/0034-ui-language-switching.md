# 0034: UI language switching via English-keyed dictionary

## Context

The UI was hard-coded English literals after the source translation pass.
Users need Simplified/Traditional Chinese without a rebuild, and the app
must keep falling back to English for anything not yet translated.

## Decision

- `examples/dock/src/owl_lang.rs` holds a static dictionary keyed on the
  English source string; `t("...")` looks the key up in the active
  language and falls back to the key itself when absent. No message IDs —
  the English literal is the key, so untranslated strings degrade to
  English automatically.
- `Lang::{En, ZhCn, ZhTw}`; selection persists as
  `AppSettings.language` ("en" | "zh-CN" | "zh-TW", empty = en) and is
  applied at startup via `owl_lang::set_lang` plus live via the Settings
  → Behavior language selector.
- `t()` returns `SharedString`, so call sites keep `.child(t("X"))`
  ergonomics. Dynamic text (`format!`, variable content) stays
  un-translated or composes `t()` fragments only for stable labels.

## Consequences

- New UI strings must go through `t()` and get dictionary entries to be
  translatable; missing entries are a cosmetic fallback, not a failure.
- Persisted/user-provided strings (menu scheme labels, group names,
  session tab names) bypass `t()` by design — they render as stored.
- gpui-component's own `rust-i18n` locales are untouched; this dictionary
  covers only the app layer (`examples/dock`).

## Verification

- `cargo +1.98.0 test` (example-dock): `lang_round_trip`,
  `english_passthrough_and_missing_keys` pass; 52 total, 0 failed.
- Manual (this machine, Win11 x64, release build): `language=zh-CN` and
  `zh-TW` in `app-settings.json` render localized labels (tab bar, dock
  sections, column headers); restart keeps the choice.
