# Executable baseline status

Captured: 2026-09-18, Asia/Shanghai.

## Completed

* The repository is initialized at `D:\MyWords\VibeCoding\DuckCommander`.
* `vendor/yazi`, `vendor/gpui-component`, and sparse audit-only `vendor/zed` are detached at the commits recorded in `UPSTREAM_LOCK.json`.
* Rust `1.98.0-x86_64-pc-windows-msvc` is installed and selected by `rust-toolchain.toml`.
* Root Cargo workspace and `app/crates/yazi-gui-poc` exist. The POC is a
  phase-A probe only; it contains no product filesystem workflow.
* Cargo dependency resolution is locked in the root `Cargo.lock`; 852 resolved crates are copied into `.cargo/vendor`; `.cargo/config.toml` replaces crates.io with that directory.
* `cargo +1.98.0 build --locked --offline -p yazi-gui-poc` has completed successfully.
* The first platform POC now starts a dedicated STA COM broker, verifies a
  request/reply round trip while the broker pumps messages, and joins it
  deterministically. `cargo +1.98.0 test --locked --offline -p yazi-gui-poc`
  and Clippy pass.
* The second platform POC queues local `IFileOperation` copy, rename and
  recycle work exclusively through that broker. Its Windows test verifies the
  filesystem effects and the broker's normalized completion result.
* The third platform POC wires the frozen GPUI Windows backend's inbound
  `CF_HDROP` handling to `ExternalPaths` and uses a project-owned Shell
  adapter for outbound POC-to-Explorer drag. The frozen backend's missing
  outbound hooks are bypassed with `SHCreateDataObject`/`SHDoDragDrop`; the
  actual Explorer round-trip remains a documented manual gate.
* The fourth platform POC exposes native component inputs for address, search,
  and bulk rename; the manual Windows IME composition matrix remains a gate.
* The fifth platform POC renders 100,000 deterministic rows through the
  frozen component library's range-based virtual list. Real filesystem and
  frame-budget measurements remain benchmark gates.
* The sixth platform POC supplies a bounded 5,000-image thumbnail residency
  model and deterministic `flat-100k`/`images-5k` fixture generators. Live
  decoder/GPU measurements remain benchmark gates.
* Frozen built-in Lua plugins are enumerated by a network-free generator into
  `docs/compatibility/builtin-plugin-inventory.md`; no compatibility is
  claimed until each row has a runtime contract result.
* `scripts/bootstrap.ps1 -VerifyOnly` has completed successfully.

## Integrity values

| Artifact | SHA-256 |
|---|---|
| `Cargo.lock` | `1ee2510e37085b106daf933cd6956415d7bd171c0fff9ab7f517bf11a058dcb7` |
| normalized `.cargo/vendor` file manifest | `89f85d89b23d7550919b4f8b6f943c4fead08516df7f440cd0867754ed73a38c` |

The same values are stored in `UPSTREAM_LOCK.json`; rerun bootstrap only when intentionally creating a new baseline. Normal verification is network-free.

## Still deliberately blocked

The automated baseline now proves source resolution, the broker/Shell probes,
native input/drag wiring, virtual-list wiring, thumbnail budget policy and
fixture/inventory generators. It does not prove a GUI runtime or filesystem
product. Before phase B begins, every row in `docs/phase-a-acceptance.md` must
have a recorded device/runtime result.
