# OwlCommander

A GPUI-native Windows file manager (inspired by yazi — not a TUI ported through the plugin runtime).

## Features

- Dual-pane local file browsing; copy/move/delete (via the recycle bin), rename, bulk create
- SFTP remote panes (listing / upload / download / remote operations)
- ZIP archives browsed as read-only virtual directories; archive entries preview via a `%TEMP%` cache
- File preview (text/Markdown/images/PDF summaries), folder size totals, details panel
- Recycle Bin browse/restore/empty, shell context menus, drag & drop both ways
- Places/Apps sidebar groups (tintable), tabbed workspace

## Build

Requires Rust 1.98.0 (`rustup toolchain install 1.98.0`) and the pre-fetched vendored dependencies:

```powershell
.\scripts\bootstrap.ps1 -VerifyOnly   # validates vendored lock + offline build
cargo +1.98.0 build --locked --offline --manifest-path vendor\gpui-component\Cargo.toml -p example-dock
# artifact: vendor\gpui-component\target\debug\OwlCommander.exe
```

Development gates: `cargo +1.98.0 test --locked --offline`, `clippy --locked --offline -- -D warnings`, `cargo +1.98.0 fmt`.

## Layout

- `vendor/gpui-component/examples/dock/` — the application itself (binary `OwlCommander`)
- `vendor/{yazi,gpui-component,zed}` — locked upstream source (see `UPSTREAM_LOCK.json`)
- `docs/` — product contract and decision records (`docs/decisions/`)
- `app/` — early GUI crate skeleton (yazi-gui-*)

## Licenses

See `THIRD_PARTY_NOTICES.md`. Vendored components keep their own licenses (yazi MIT, gpui-component Apache-2.0, Zed audit-only).
