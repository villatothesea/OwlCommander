# 0059: Single-EXE In-Process Native Bridge, Transparent Disk Icon, and Native Window Transitions (`v0.2.01`)

## Status

Proposed (Target: `v0.2.01`; `v0.3.00` reserved for future major milestone)

## Context

In `v0.2.00`, OwlCommander ships cleanly as two cooperating executables (`OwlCommander.exe` NSH host + `owl-bridge.exe` headless Rust sidecar communicating over NDJSON stdin/stdout pipes per [0058-nsh-backend-bridge](0058-nsh-backend-bridge.md)). While functional and verified, three user-reported UX and packaging refinements are queued starting in **`v0.2.01`** (with `v0.3.00` held until explicit major-release approval):

1. **Merge into a Single `.exe` (`合并成一个 exe`)**: Eliminate the separate `owl-bridge.exe` child process by compiling the Rust backend as an in-process NSH mixed native module (`ext/owl-native/` via `nsh.json` `"dependencies"`, `#[native_module("owl-native")]`), so the entire application ships as a single self-contained `OwlCommander.exe` (preserving `yazi-gui-*` crate boundaries, STA COM thread isolation, `OperationDispatcher`, and `MockBackend` fallback in `nsh test`).
2. **Transparent-Background On-Disk Logo (`磁盘上 LOGO 也要透明背景`)**: Audit and regenerate the multi-resolution Windows `.ico` / PE icon resource (`16×16`, `32×32`, `48×48`, `256×256` 32-bit ARGB PNG/BMP layers) embedded into `OwlCommander.exe`, `OwlCommander-setup.exe`, taskbar, and Start Menu / Desktop shortcuts so Explorer file tiles and shortcuts render crisp Owl artwork with full alpha transparency and no opaque backing box.
3. **Native Windows Open / Minimize / Maximize Animations (`原生启动淡入淡出与最大化最小化动画`)**: Resolve the abrupt window appear/disappear and snap maximize/minimize transitions on the frameless custom-titlebar window:
   - Ensure native Windows DWM transitions (`WS_THICKFRAME | WS_CAPTION` / `WS_MINIMIZEBOX | WS_MAXIMIZEBOX` frame styles combined with `WM_NCCALCSIZE` custom client chrome and `DwmSetWindowAttribute` `DWMWA_TRANSITIONS_FORCEDISABLED = FALSE`) work properly so Windows applies its standard fade/zoom open, close, minimize, and maximize animations.
   - Smooth first-frame presentation (create window ready/painted or apply clean fade-in entrance rather than flashing an unstyled surface).

## Planned Implementation Phases (`v0.2.01`)

1. **Toolchain & Offline Runner Check**:
   - Diagnose why `nsh package --target windows` previously fell back to the prebuilt runner (`building the release runner for Windows failed`) and verify compiling a `#[native_module]` crate offline against our Rust toolchain (`--locked` / `.cargo/vendor` compatibility vs `nsh-core = "0.8.0"`).
2. **In-Process Bridge Extraction (`ext/owl-native/`)**:
   - Extract shared backend logic (`fs_provider`, `dispatcher`, `archive`, `tools` parallel search, `shell_win` STA COM context menu/shell ops, `recycle`, `remote`, `storage`, `app_update`) into a reusable Rust library crate shared with `ext/owl-native` (`#[module]` / `#[class]` async methods and push event streams replacing NDJSON stdio pipes).
   - Keep `app-nsh/src/backend.ts` dispatching cleanly through `owl-native` in desktop builds while preserving the deterministic `MockFs` path for headless `nsh test` and WebAssembly (`web-demo`).
3. **PE / Explorer Transparent Icon Audit & Fix**:
   - Audit `app-nsh/assets/owl-logo.png`, `app-nsh/assets/owl-logo.ico`, and the compiled PE `RT_GROUP_ICON` layers inside `OwlCommander.exe` across light/dark Explorer views (`Large Icons`, `Extra Large Icons`, `Details`, desktop shortcut), ensuring zero opaque frame/circle artifacts on the executable icon.
4. **Native Window Chrome & DWM Transition Fix**:
   - Inspect NSH Windows runner / Win32 window styles applied when custom titlebar (`decorations: false` / borderless chrome) is active, restore required DWM transition styles (`WS_MINIMIZEBOX`, `WS_MAXIMIZEBOX`, `WS_THICKFRAME`, non-disabled DWM transitions), and add manual Windows visual verification on launch, close, minimize, restore, and maximize.

## Consequences

- `v0.2.00` remains untouched as the stable release baseline on GitHub and Cloudflare Pages until `v0.2.01` completes all checks (`v0.3.00` waits for explicit user instruction; see [v0.2.01 & v0.3.00 Product Roadmap](../plans/2026-12-03-v0.2.01-v0.3-roadmap.md)).
- No code changes are introduced by this record alone; implementation begins once `v0.2.01` kicks off.
