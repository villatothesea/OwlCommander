# Upstream freeze and dependency policy

## Decision

This project absorbs upstream sources once at initialization, then freezes the source, Cargo.lock, toolchain and external program versions; afterwards it does not track `main`, does not use Git dependencies without a commit hash, and does not accept unreviewed `cargo update`s.

Baseline captured: 2026-09-18 (Asia/Shanghai).

| Project | Purpose | Frozen identity | License | Usage |
|---|---|---|---|---|
| Yazi | File-management engine, VFS, tasks, config, Lua runtime, preview protocol | `a228e69df26b9b9a68de6805099c471af5a86719` | MIT | vendored fork |
| Zed / GPUI | Audit reference for the GPUI API, Windows platform implementation and rendering behavior | `68ec865bfd13752328b781c376429e6c4ef29fa5` | Apache-2.0 | API/implementation audit source only; never mixed directly with the component library |
| gpui-component | Components, theme, virtual list, menus, command palette, Dock | `27ab8e76bba409d969accdb9dc1cf9875ccda81f` | Apache-2.0 | vendored fork |
| `gpui-pre` | The actual ABI dependency of gpui-component 0.6.1 | crates.io `0.3.5`; checksum `2a9ca98fdcad06276de623c2f48ebd710f1e7724eebef2f2673c583e85dc8335` | Apache-2.0 | pinned by the lockfile and vendor dir |

## GPUI versions that must not be mixed

The crate in Zed's current source is `gpui 0.2.2`; gpui-component's current workspace instead depends on package `gpui-pre 0.3.5`. These are not a pair you can assume ABI/API-compatible.

The real GUI combination for this project is therefore:

The application depends on published `gpui-kit = "=0.6.1"`, the component library's single public entry point, which pins the matching `gpui-pre 0.3.5` dependency graph. `vendor/gpui-component/crates/kit` cannot be used directly as a nested path dependency: Cargo would treat the outer project as that crate's workspace root and break its inherited `workspace.dependencies`. The local source snapshot is retained for audits, patch comparisons and a future controlled fork; the published crate actually used for builds is written into `.cargo/vendor` after bootstrap.

Do not also pull in Zed HEAD's `crates/gpui`. Zed source exists only to study GPUI's window, drag & drop, rendering and performance patterns; upgrading GPUI means upgrading the whole gpui-component dependency graph and re-running compatibility verification.

## Initial repository layout

```text
OwlCommander/
├─ app/                         # workspace members; root Cargo.toml is the workspace root
├─ vendor/
│  ├─ yazi/                     # exact checkout of a228e69…, may carry project patches
│  ├─ gpui-component/           # exact checkout of 27ab8e…, only necessary local patches
│  └─ zed/                      # audit-only sparse Zed source
├─ .cargo/
│  ├─ config.toml               # crates.io source replacement
│  └─ vendor/                   # cargo-vendored third-party crate snapshot
├─ docs/
├─ Cargo.lock                   # the only acceptable dependency resolution
├─ rust-toolchain.toml          # pins Rust 1.98.0 (the Yazi baseline's MSRV)
└─ THIRD_PARTY_NOTICES.md
```

`vendor/yazi` and `vendor/gpui-component` keep their `.git` metadata or record `origin`, commit, license summary and SHA-256 in `UPSTREAM_LOCK.json`; neither may be depended on via a floating branch. After the first resolution, run `cargo vendor .cargo/vendor` and point `.cargo/config.toml` at that directory. CI builds with `cargo build --locked --offline`, guaranteeing that future network or registry changes cannot alter the artifact.

## Update policy

No updates by default. If an update is ever decided, it must be an explicit "upgrade project" requiring:

1. A new branch and a new `UPSTREAM_LOCK.json`; never overwrite the existing frozen baseline.
2. Upgrading GPUI and gpui-component as a compatible pair — never swapping just one.
3. A regression matrix over all of Yazi's public commands, config schema, Lua API, VFS providers and official plugins.
4. Acceptance runs over Windows drag & drop, IME, the Recycle Bin, paths, preview, a 100k-item directory and GPU regressions.
5. Reviewing all new dependency licenses and updating NOTICE.

## Yazi source usage policy

The Yazi workspace's default programs today are `yazi-fm` (TUI) and `yazi-cli`. `yazi-core`, `yazi-actor`, `yazi-plugin`, `yazi-runner` and `yazi-vfs` still carry coupling aimed at a terminal app; `yazi-fm` cannot simply be embedded as a normal library inside GPUI.

The project uses a **frozen fork + explicit extraction boundary** rather than copy-paste or shelling out to `yazi.exe`:

* Keep and reuse: logic in `yazi-fs`, `yazi-vfs`, `yazi-scheduler`, `yazi-watcher`, `yazi-config`, `yazi-plugin`, `yazi-runner`, `yazi-dds`, `yazi-shared` that does not depend on the terminal renderer.
* Extract or mirror from `yazi-core` / `yazi-actor`: Tab, History, Folder, Sort, Filter, Finder, Yanked, Visual, operation commands and the task state machine.
* Forbidden to link: `yazi-tui`, `yazi-term`, `yazi-tty`, `yazi-emulator`, the Ratatui renderer. These belong to the original TUI program and stay in vendored Yazi for comparison and the terminal fallback; they never enter the GUI dependency graph.
* New `yazi-gui-bridge`: exposes only stable serialized DTOs, commands and events to the GUI — never Yazi's internal global state, Ratatui `Buffer` or Lua userdata.

That boundary lets the GUI use Yazi capabilities while GPUI rendering, mouse interaction and Windows platform code never pollute the upstream engine.
