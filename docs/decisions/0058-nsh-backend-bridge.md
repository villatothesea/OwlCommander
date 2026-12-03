# 0058: NSH Frontend ↔ Headless Rust Backend Bridge (`owl-bridge`)

## Status

Accepted

## Context

OwlCommander has an NSH desktop frontend under `app-nsh/` running on `nsh-windows-host.exe` (GPUI-backed runtime) and a frozen, offline-locked Rust workspace under `app/crates/` (`yazi-gui-engine`, `yazi-gui-bridge`, `yazi-gui-platform`, `yazi-gui-platform-windows`, `yazi-gui-application`, `yazi-gui-storage`).

`AGENTS.md`, `docs/architecture.md`, and `docs/platform-operation-contract.md` establish strict boundaries:

1. Dependencies flow downward only (`UI → application/client → bridge → engine → platform`). The GUI must never perform direct ad-hoc filesystem writes or bypass safety rules.
2. All file mutations follow `Intent → OperationPlan → OperationDispatcher → executor`, binding exactly one executor (`WindowsShellExecutor` via STA COM `IFileOperation` for local `file://` locations, or `VfsOperationExecutor` for `trash://` / `sftp://`, with explicit read-only rejection for `archive://`). The same write must never run through both Shell and VFS.
3. Delete safety semantics (`DeleteCapability`) must be preserved end-to-end: default `Delete` on local `file://` routes to the Windows Recycle Bin (`FOFX_RECYCLEONDELETE`), while `PermanentDelete` (`Shift+Delete`, purging inside `trash://`, or non-recyclable locations) requires explicit user confirmation (`Confirmation::Confirmed`).
4. `.cargo/config.toml` replaces crates.io with `.cargo/vendor`. The backend must compile strictly offline with `cargo +1.98.0 --locked --offline` using only already-vendored crates and must never depend on `nsh-core` or GPUI UI crates, and must leave `vendor/yazi`, `vendor/gpui-component`, and `vendor/zed` untouched.

## Decision

### 1. Headless Rust NDJSON Bridge Binary (`app/crates/owl-bridge`)

Add a dedicated, UI-free workspace member `app/crates/owl-bridge` producing `owl-bridge.exe` with zero GPUI dependency and only vendored dependencies (`anyhow`, `base64`, `chrono`, `crc32fast`, `embed-resource`, `flate2`, `ignore`, `log`, `md-5`, `regex`, `serde`, `serde_json`, `sha1`, `sha2`, `walkdir`, `windows`, `windows-core`, plus internal crates `yazi-gui-engine`, `yazi-gui-bridge`, `yazi-gui-platform`, `yazi-gui-platform-windows`).

Communication between `app-nsh/src/backend.ts` and `owl-bridge.exe` uses newline-delimited JSON (NDJSON) over stdin/stdout pipes (`process.spawn(..., { stdin: "pipe", lines: true })`):

- Requests: `{"id": <u64>, "method": "<namespace.action>", "params": { ... }}`
- Responses: `{"id": <u64>, "ok": true, "result": ...}` or `{"id": <u64>, "ok": false, "error": "..."}`
- Unsolicited server events: `{"event": "<watch.changed|task.update|shell.output|search.batch>", "data": ...}`

### 2. Single Write Authority & Dispatcher Discipline

All filesystem mutations inside `owl-bridge` route through `BridgeDispatcher` backed by `yazi_gui_bridge::DispatchRouter`, `yazi_gui_platform_windows::WindowsShellExecutor` (dedicated STA COM thread with message pump), and provider-specific `VfsOperationExecutor` implementations:

- **Local `file://` copy/move/rename/recycle/permanent-delete/hardlink/symlink**: planned via `DispatchRouter::plan`, confirmed via `DispatchRouter::confirm` when `OperationKind::PermanentDelete`, and executed via `DispatchRouter::execute_windows_plan` against `WindowsShellExecutor` (`IFileOperation`).
- **Pre-flight conflict detection**: before dispatching copy/move batches, destination collisions are detected and returned to the UI so the user chooses `Replace`, `Skip`, `RenameNew`, or `Cancel` (with `Apply to all`), rather than silently overwriting.
- **`trash://`**: listing, restore (`undelete`), purge (`delete`), and empty (`SHEmptyRecycleBinW` on STA thread) go exclusively through the Recycle Bin provider (`TrashVfsExecutor`).
- **`archive://`**: read-only browsing and extraction/preview via native central-directory + `flate2` inflation; write mutations inside `archive://` are explicitly rejected with `Unsupported`. Packing creates new `.zip` / `.tar.gz` archives at local `file://` destinations.
- **`sftp://`**: OpenSSH (`ssh` / `sftp` / `scp`, `CREATE_NO_WINDOW`) test connection, directory listing, remote preview/download, upload, mkdir, and permanent-confirmed delete via `SftpVfsExecutor`.
- **Directory watching**: `WindowsDirectoryWatcher` (`ReadDirectoryChangesW`) emits coalesced `watch.changed` notifications keyed by directory path and monotonic revision.

### 3. Official App, Taskbar, Tray & Process Branding

- Copy official `owl-logo.png` (`512x512`) and `owl-logo.ico` into `app-nsh/assets/`.
- Configure `app-nsh/nsh.json` with `"name": "OwlCommander"`, `"id": "com.owlcommander.app"`, `"icon": "assets/owl-logo.png"`, `"singleInstance": true`, omitting `"capabilities"` so the standalone desktop runtime grants process spawn and full desktop APIs.
- Set System Tray icon & menu via `Tray.set(...)` (guarded for desktop-only so headless `nsh test` stays clean).
- Expose `window.applyIcon` on `owl-bridge` using Win32 `LoadImageW(IMAGE_ICON)` + `SendMessageW(WM_SETICON, ICON_BIG | ICON_SMALL)` + `SetClassLongPtrW(GCLP_HICON | GCLP_HICONSM)` on the host `OwlCommander` HWND so dev (`nsh run`) and standalone runs display the OwlCommander icon on the Windows taskbar, Alt-Tab switcher, and titlebar.
- Embed `owl-logo.ico` as the Windows executable icon resource in `owl-bridge.exe` via `embed-resource` in `app/crates/owl-bridge/build.rs`, and verify `nsh package app-nsh --target windows` embeds the icon into `OwlCommander.exe` for Explorer and Task Manager.

### 4. Deterministic Test Fallback Mode

`app-nsh/src/backend.ts` detects headless test environments (when `nsh/test` runs without child process spawn or when `OWL_MOCK=1`) and falls back transparently to the in-memory mock filesystem so `nsh test app-nsh` remains fast, deterministic, and offline-safe, while real desktop sessions use `owl-bridge.exe`.

## Consequences

- `app-nsh` becomes a true thin UI client obeying all layer rules in `docs/architecture.md` and `docs/platform-operation-contract.md`.
- `Cargo.lock` and `UPSTREAM_LOCK.json`'s `cargo_lock_sha256` are updated offline via `cargo +1.98.0 generate-lockfile --offline` using only existing crates in `.cargo/vendor`.
- All vendor trees remain completely unmodified.
