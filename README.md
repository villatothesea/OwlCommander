# OwlCommander

A native Windows file manager built with [Native Shell (NSH)](https://nsh.dev) and a Rust system bridge (`owl-bridge`).

## Download

- **[owlcommander.pages.dev](https://owlcommander.pages.dev)** — homepage, interactive WebAssembly guide, and download links:
  - **Windows Setup Installer** (`OwlCommander-setup.exe`) — Inno Setup installer with Start Menu & optional desktop shortcut.
  - **Green Portable ZIP** (`OwlCommander-portable.zip`) — extract and run `OwlCommander.exe`; settings, workspaces, and caches stay beside the executable in `Data\`.
- **[GitHub Releases](../../releases)** — release archives and checksums.

The app checks `https://owlcommander.pages.dev/dl/latest.json` on startup (and via **Settings → About**); when an update is available, the title-bar Owl turns green and downloads the matching installer or portable ZIP with SHA-256 verification.

## Features

- Dual-pane and split-pane local browsing with workspace tabs, drag-to-reorder tabs, tab pinning/coloring, Details/Tree/Grid views, and inline F2 stem rename
- Fast multi-threaded parallel file name & content search (`Ctrl+F`) with debounced typing, multi-word token queries, duplicate file detection, size/date filters, and deduplicated clickable `RECENT:` history
- Explorer integration: Recycle Bin browse/restore/empty, Shift+Delete permanent confirmation, Win32 STA COM shell context menus (`IContextMenu`), drag & drop, clipboard ops, and undo
- Previews & Quick Look (`Space`): rendered/source Markdown, syntax/text preview, image inspection, inline text editor, checksum generator (`SHA-256` / `MD5`), split/combine, file diff, and batch rename/create
- ZIP archive virtual browsing & extraction, plus SFTP / tailcat peer browsing (optional `tailcat.exe` downloaded on demand)
- 7 curated Base Surface themes + custom HSL/RGB color palette, Square or Rounded corners, configurable `Places` / `File` / `Apps` sidebar cards, optional Owl mascot, and 8 UI languages (English, 简体中文, 繁體中文, 日本語, 한국어, Español, Deutsch, Français)

## Build & Verify

```powershell
# Rust bridge & workspace checks (Rust 1.98.0 offline locked)
cargo +1.98.0 fmt --check
cargo +1.98.0 clippy --locked --offline -- -D warnings
cargo +1.98.0 test --locked --offline
cargo +1.98.0 build --release --locked --offline -p owl-bridge

# NSH frontend check, test & Windows package
nsh check app-nsh
nsh test app-nsh
nsh package app-nsh --target windows -o app-nsh\.nsh\out
```

## Layout

- `app-nsh/` — Native Shell desktop frontend (`App.tsx`, `src/`, `App.test.tsx`, `nsh.json`)
- `app/crates/owl-bridge/` — Rust native bridge executable (local VFS, Windows shell COM, parallel search, archives, SFTP, self-updater)
- `app/crates/yazi-gui-*` — shared Rust engine, platform, dispatcher, bridge, and storage crates
- `Homepage/` & `web-demo/` — product landing page and live WebAssembly tour
- `docs/` — architecture and decision records (`docs/decisions/`)
- `vendor/{yazi,gpui-component,zed}` — pinned upstream audit/reference sources (`UPSTREAM_LOCK.json`)

## License

Released under the [MIT License](LICENSE). Vendored components and third-party crates retain their own licenses; see `THIRD_PARTY_NOTICES.md`.
