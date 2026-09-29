# 0031: release binary size reduction (opt-level z, panic abort, resvg dedup)

## Context

`OwlCommander.exe` release measured ~37 MB. Linker-map attribution showed
`.text` ~21 MB and `.rdata` ~14.6 MB, of which ~8.9 MB is the embedded
`fd.exe` + `rg.exe` payload. Two avoidable contributors remained: duplicate
SVG codec stacks (gpui-component pinned `resvg 0.45` while gpui-pre uses
`resvg 0.46`) and unwind machinery nobody catches.

## Decision

In `vendor/gpui-component` (fork branch `owl-app`):

1. `crates/component/Cargo.toml`: `resvg` 0.45.1 → 0.46.0, matching the
   gpui-pre snapshot. Removes resvg/usvg 0.45, zune-jpeg/zune-core 0.4,
   roxmltree 0.20, svgtypes 0.15, gif, imagesize and kurbo from the Windows
   dependency graph. `usvg::Tree::from_data` / `resvg::render` call sites in
   `native_menu/windows.rs` are source-compatible.
2. `[profile.release]`: `opt-level = "z"` and `panic = "abort"`.

`panic = "abort"` is safe for this binary: the only production
`catch_unwind` sites are debug-only wndproc guarding
(`gpui-pre-windows/src/platform.rs`, aborts anyway) and catch-then-rethrow
cleanup (`crates/base/src/text_selection.rs`). No code recovers from a
panic, so abort vs unwind is not user-visible; a bug still terminates the
process either way.

## Result (same tree, release build)

| section | before | after |
|---|---:|---:|
| .text  | 22.26 MB | 8.68 MB |
| .rdata | 15.31 MB | 12.03 MB |
| .pdata | 0.80 MB  | 0.38 MB |
| total  | ~37.6 MB | **21.6 MB** |

## Remaining levers (not taken)

- Embedded fd/rg (~8.9 MB of .rdata) — needs a distribution-format change.
- `gpui_base::input` (~1 MB of .text) — the rename/address-bar Input is real
  product surface; replacing it with a minimal widget is a refactor, not a
  free win.
- windows 0.58 vs 0.62 duplication — declaration-only crates, near-zero
  binary cost; an upstream-wide version bump is not worth the patch churn.

## Validation

- `cargo +1.98.0 check -p gpui-component`, `test -p example-dock` (37 pass),
  `clippy -D warnings` all green on Rust 1.98.0, Windows 11 x64.
- Release exe built with the new profile launches and stays responsive
  (manual smoke test, PID observed ~173 MB working set on this machine).
