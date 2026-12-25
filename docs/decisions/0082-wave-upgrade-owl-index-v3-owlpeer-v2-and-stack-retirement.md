# ADR 0082: Wave Upgrade — Multi-Column Focus-Switch Fix, Fake-Entry Cleanup, OwlIndex v3, OwlPeer v2 Blind E2EE Relay, and Legacy Stack Retirement

- **Status**: Accepted
- **Date**: 2026-12-25
- **Supersedes / Retires**: ADR 0054 / ADR 0063 (`tailcat` secondary remote transfer stack); legacy GPUI v0.1 empty shell crates (`yazi-gui-poc`, `yazi-gui-application`, `yazi-gui-storage`, `yazi-gui-testkit`).

## Context

The read-only audit of DuckCommander / OwlCommander (`[C-002]`) identified four structural gaps:

1. **Vertical multi-column focus-switch collapse**: Missing `WM_CAPTURECHANGED` / window-deactivation notifications left `activeDrag` dangling across Alt-Tab/window switches, causing a return click via `MA_NOACTIVATE` to drive `updateDrag` and collapse nested panes / `LeftDock` to ~25–35 px and persist the corrupted layout ratios.
2. **Unwired fake settings & monolithic frontend bundle**: Five fake/unwired controls (`keymapProfile`/custom bindings, `workerCount`, `iconStroke`/`iconCap`, fake `7Z` pack silently writing ZIP32 and rejecting >4 GiB, and unimplemented multi-column Compact List), dev `owl-bridge.exe` binary drift, and an unsplit frontend bundle shipping all 7 locales and `mockFs` eagerly.
3. **Linear search index scan latency**: On 3,672,135 real local files, v1 `VolumeIndex` held ~195–206 MB of private heap RAM, took ~150–259 ms to deserialize on cold start, and linearly scanned records per keystroke (~1.4–11.0 ms P50) with synchronous `symlink_metadata()` calls on the hot path and per-RPC OS thread spawning in `owl-native`.
4. **OwlPeer v1 plaintext handshake metadata & lack of self-hosted blind relay**: v1 sent `cpub`/`name`/`tok` in plaintext JSON prior to X25519 key agreement, reopened source files on every 256 KiB read (`CreateFileW` per chunk), deleted `.part` files on disconnect (`SessionState::drop`), and lacked a standalone self-hosted zero-knowledge blind relay (`owl-relayd`). Meanwhile, legacy GPUI v0.1 shell crates, stale `sync/owlcommander-src/`, `poc/index-bench/`, and the duplicate `tailcat` remote stack carried ~49k lines of dead maintenance burden.

## Decision

### 1. Multi-Column Focus-Switch & Layout Invariants (Wave A1)
- Emit `window.deactivated` / `window.activated` from `startup_window.rs` on `WM_ACTIVATE(WA_INACTIVE)`, `WM_CAPTURECHANGED`, and `WM_CANCELMODE`, wired to `Bridge::start`.
- Hard-isolate drag sessions in `state.ts` (`dragEpoch`, `dragLastMoveTs` 500 ms staleness guard, focus/mode change cancellation), enforce cumulative leaf minimums (`MIN_PANE_W = 180`, `MIN_PANE_H = 120`, `MIN_SIDEBAR_W = 176`, `MAX_SIDEBAR_W = 380`), auto-equalize on split/close, clamp/self-heal persisted layout ratios, and harden `usePanelSlide` with wall-clock deadline + focus snap.

### 2. Real Capabilities & Split Frontend Bundle (Wave A2)
- Wire reactive keybinding profiles (`windows`, `yazi`, Total Commander `tc` with `F3/F4/F5/F6/F7/F8/Shift+F6/Shift+F8/Insert/Ctrl+U/Ctrl+R`, plus user `customKeybindings`) via `app-nsh/src/keybindings.ts`.
- Remove dead settings (`workerCount`, `iconStroke`, `iconCap`, `7Z`), implement genuine streaming ZIP64 read/write in `archive.rs`, implement multi-column Compact List in `FilePane.tsx`, and prioritize fresh `target/{release,debug}/owl-bridge.exe` ahead of stale `app-nsh/bin/owl-bridge.exe` in dev runs while keeping portable `execDir/owl-bridge.exe` first.
- Split locales (`zh-CN`, `zh-TW`, `de`, `fr`, `ja`, `ko`), `mockFs.ts`, `Overlays`, `ToolDialogs`, `SystemPanes`, `BottomDock`, `PreviewPane`, and auxiliary controls into on-demand chunks via `nsh build --release --split`, reducing entry `bundle.js` to **205.6 KB** (`≤ 260 KB`; shared `state.js` chunk is `155.9 KB`, 19 chunks total).

### 3. `OwlIndex v3` Microsecond Zero-Copy Mmap Search Engine (Wave B)
- Introduce `OWLIDX03` (`app/crates/owl-bridge/src/owl_index_v3.rs`) using read-only `memmap2::Mmap` columnar layout:
  - DFS Euler pre-order numbering (`rec_idx == tin`) + `dir_tout` for `O(log D)` contiguous subtree slicing `[dir+1..=tout]`.
  - 12-byte `RecV3` + 8-byte `MetaV3` (with `>= 4 GiB` overflow table) + single original-case UTF-8 `name_arena`.
  - `lex_order` + 65,536-entry 2-byte `prefix2` jump table for `O(log N)` prefix/exact/path lookup (ASCII & CJK).
  - Delta-varint extension postings (`u16 ext_id`) and 65,536-bucket 3-gram (`38^3 = 54,872` collision-free ASCII) + CJK 1-gram/2-gram inverted index.
  - Lock-free `arc_swap::ArcSwap` snapshot reads with zero `RwLock::write()`, zero disk `stat()`, zero per-query thread spawn, and zero-chrono integer timestamp formatting.
- Replace per-RPC thread spawning in `ext/owl-native/src/lib.rs` with an inline fast-path for `bridge.ping` / indexed `search.run` and a bounded 8-thread `WorkerPool`.
- Upgrade `MultiSearchOverlay` to 0 ms immediate name search (including single CJK chars) and virtualized `<List>` rendering (`maxHits: 60`).
- **Verified real 3,672,135-file benchmark (release)**: cold mount `149.97 ms → 1.80 ms` (83×), private heap `195.2 MB → ~0.3 MB` (mmap file `227.2 MB`), overall median P50 **`66.8 µs`** across all 7 query classes (`ntdll .dll`: `13.0 µs`, `owl_bridge`: `15.6 µs`, `package.json`: `52.5 µs`, CJK 2-gram `文档`: `66.8 µs`, Euler subdir `System32 .dll`: `68.9 µs`, CJK 1-gram `图`: `77.0 µs`, `kernel32`: `84.1 µs`).

### 4. `OwlPeer v2` & Self-Hosted Zero-Knowledge Blind Relay `owl-relayd` (Wave C1)
- Add standalone Rust workspace crate `app/crates/owl-relayd` (plus `relay/owl-relayd/{Dockerfile,docker-compose.yml,owl-relayd.service,README.md}`):
  - Blind v2 routing `/v2/ws?role=...&room=<hex(SHA-256("owlpeer-v2-room" || host_pub))>` — the relay never sees Ed25519 host/client public keys, pairing codes, device names, filenames, or file content.
  - Time-windowed `X-Owl-Auth` HMAC-SHA256 admission (`±5 min` window) with constant-time Bearer fallback, zero disk persistence, optional TLS 1.3 (`tokio-rustls`), and built-in HTTP `/stun` + UDP reflexive STUN echo.
- Upgrade `OwlPeer` handshake (`owlpeer/crypto.rs`) to zero-metadata-leak ephemeral-first `X25519` + AEAD encrypted identity/token exchange (`0x02` binary framing) with 6-digit SAS verification fingerprint and legacy v1 inbound auto-detection.
- Add per-transfer `HKDF-SHA256` AEAD streaming (`owlpeer/v2_transfer.rs`, `AES-256-GCM` & `ChaCha20-Poly1305`), 4 KiB-padded `EncryptedManifest` (`seq = 0`), 1 MiB binary AEAD chunk frames (`WINDOW_V2 = 16`), `OpenReadPool` (`1 CreateFileW / file`), and anonymous `.owlpeer-staging/<tid>.{owlpart,owlresume}` 24-hour chunk-bitmap breakpoint resume preserved across disconnects (`v2_put_abort` cleans up on explicit user cancel).
- Tighten 3-tier routing (`DIRECT_TIMEOUT = 800 ms`, `RELAY_HEAD_START = 900 ms`, `Via::HolePunch`, `peerForceRelay` UI toggle).
- **Verified**: wire-capture zero-knowledge test (0 leaks), 1-bit tamper rejection (100% AEAD reject, 0 corrupt files), blocked P2P → `owl-relayd` fallback (`< 2.0 s`), 50% disconnect & resume (only remaining chunks resent), and release 16 MiB loopback E2EE throughput **288.2 MB/s** direct (1 file open) / **188.2 MB/s** via `owl-relayd`.

### 5. Legacy Stack Retirement & Dependency Lock Update (Wave C2)
- Retire legacy GPUI v0.1 empty shell crates (`yazi-gui-poc`, `yazi-gui-application`, `yazi-gui-storage`, `yazi-gui-testkit`), remove `gpui-kit` from root `Cargo.toml`, and delete stale snapshots `sync/owlcommander-src/` and `poc/index-bench/`.
- Retain active engine/platform crates (`yazi-gui-engine`, `yazi-gui-platform`, `yazi-gui-platform-windows`, `yazi-gui-bridge`) used by `owl-bridge`, and leave `vendor/*` untouched per repository discipline.
- Completely retire the redundant `tailcat` remote stack (`tailcat.rs`, `tailcat.*` RPCs, frontend Tailcat state/UI/settings/mocks) in favor of `OwlPeer v2`.
- Update `scripts/bootstrap.ps1`, regenerate `Cargo.lock` offline using exclusively already-vendored crates (`arc-swap = 1.9.2`, `memchr = 2.8.3`, `memmap2 = 0.9.11`, plus `owl-relayd` workspace member), and update `UPSTREAM_LOCK.json` `cargo_lock_sha256`.

## Consequences
- Net repository reduction of ~24,200 lines (`33,214+ / 57,429-` across 108 files; 57.4k lines retired/split out while adding `OwlIndex v3`, `OwlPeer v2`, `owl-relayd`, split locale chunks, and regression suites).
- All local file mutations continue to flow strictly through `Intent → OperationPlan → DispatchRouter → executor` via `yazi-gui-bridge` + `WindowsShellExecutor`.
