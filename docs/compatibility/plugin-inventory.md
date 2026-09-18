# Plugin inventory (phase G)

Date: 2026-09-18

## Scope

Offline inventory of Yazi plugin roles. Full mlua / yazi-plugin is not vendored yet; Lua host is frozen pending an explicit dependency decision.

## Roles

| Role | GUI plan | Status |
|---|---|---|
| fetcher | background capability job | deferred (no Lua host) |
| preloader | preview prefetch | deferred |
| previewer | presenter adapters | partial (built-in presenters) |
| spotter | spot sheet | deferred |
| entry | commands via palette / keymap | partial |
| UI / GuiView | IR to GPUI | deferred |
| VFS provider | bridge Location | partial (local file) |

## Decision needed

Adding mlua requires Cargo.lock + vendor update under offline policy. Until then: built-in presenters + palette; third-party plugins unsupported.
