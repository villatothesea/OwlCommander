# OwlCommander

A native Windows file manager (and companion Android edition) built with [Native Shell (NSH)](https://nsh.dev) and a Rust system bridge (`owl-bridge`).

## Download

- **[owlcommander.pages.dev](https://owlcommander.pages.dev)** — homepage, interactive WebAssembly guide, and download links:
  - **Windows Setup Installer** (`OwlCommander-setup.exe`) — Inno Setup installer with Start Menu & optional desktop shortcut.
  - **Green Portable ZIP** (`OwlCommander-portable.zip`) — extract and run `OwlCommander.exe`; settings, workspaces, and caches stay beside the executable in `Data\`.
  - **Android Edition (`v0.1.0`, arm64-v8a)** (`OwlCommander.apk`) — phone & foldable dual-pane file manager with USB OTG/SSD/SD support, built-in media/PDF/ZIP previewers, 1280p live QR pairing, and multi-mirror in-app updates.
- **[GitHub Releases](../../releases)** — Windows (`v0.2.03`) and Android (`android-v0.1.0`) release archives and checksums.

The app checks `https://owlcommander.pages.dev/dl/latest.json` on startup (and via **Settings → About**); when an update is available, the title-bar Owl turns green and downloads the matching installer or portable ZIP with SHA-256 verification.

## Features

- Dual-pane and split-pane local browsing with workspace tabs, drag-to-reorder tabs, tab pinning/coloring, persistent inline tab rename, Details/Tree/Grid views, and inline F2 stem rename
- Instant NTFS `$MFT` file-name search across all drives (`Ctrl+F`) plus live-progress file-content search, multi-word token queries, duplicate file detection, size/date filters, and deduplicated clickable `RECENT:` history
- Explorer integration: Recycle Bin browse/restore/empty, Shift+Delete permanent confirmation, Win32 STA COM shell context menus (`IContextMenu`), bidirectional OLE drag & drop (Explorer, Telegram, WeChat, browsers), clipboard parity (`Preferred DropEffect`, virtual `.zip` paste), marquee selection, and undo
- Built-in system tools in any pane: Process/Task Manager tree with process Inspector, `$MFT`-fast heat-coloured Disk Scanner treemap, and live CPU/RAM/disk/network telemetry in the status bar
- Previews & Quick Look (`Space`): rendered/source Markdown, syntax/text preview, WIC large-image (> 6 MB) & extended-format downsampled preview, direct image preview inside `archive://`, inline text editor, checksum manifests (`SHA-256` / `MD5`), split/combine, file diff, directory sync, and multi-rename
- Remote & peer transfer: browse and copy/move across SFTP, FTP/FTPS/FTPES, WebDAV(S), SMB, `OwlPeer` (`owlpeer://`, Ed25519 + ChaCha20-Poly1305 direct TCP or self-hosted token-gated relay, UDP `19428` LAN auto-discovery, 6-digit single-use PIN, ISO/IEC 18004 QR pairing, and bidirectional phone/PC reverse registration), and `tailcat` peer shares, plus ZIP/TAR archive virtual browsing, packing, and extraction
- 7 curated Base Surface themes + custom HSL/RGB color palette, Square or Rounded corners (5–12 px radius stepper), unified Quick Access collapsible sidebar with free custom groups & lock-aware Safe Eject for removable drives, Owl Companion 2.0, and 8 UI languages (English, 简体中文, 繁體中文, 日本語, 한국어, Español, Deutsch, Français)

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
- `app-android/` — Native Shell Android edition (`v0.1.0`) with NDK/JNI Rust native extension (`native/owl-android-native/`), Camera2 1280p QR scanner, and multi-mirror signed OTA/APK updater
- `ext/owl-native/` — in-process NSH native module embedding `owl-bridge` directly into `OwlCommander.exe`
- `app/crates/owl-bridge/` — Rust system bridge (local VFS, Windows shell COM & OLE, NTFS `$MFT` search & disk scan, archives, SFTP/FTP/WebDAV/SMB/OwlPeer/`tailcat`, self-updater, and headless `--host` / `--peer` CLI)
- `app/crates/yazi-gui-*` — shared Rust engine, platform, dispatcher, bridge, and storage crates
- `relay/` — optional self-hosted, token-gated Cloudflare Workers / Pages E2EE relay for `OwlPeer` (`relay/owl-relay`, `relay/owl-relay-pages`)
- `Homepage/` & `web-demo/` — product landing page and live WebAssembly tour
- `docs/` — architecture, user guides, and decision records (`docs/decisions/`)
- `vendor/{yazi,gpui-component,zed}` — pinned upstream audit/reference sources (`UPSTREAM_LOCK.json`)

## License

Released under the [MIT License](LICENSE). Vendored components and third-party crates retain their own licenses; see `THIRD_PARTY_NOTICES.md`.
