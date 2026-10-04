# Phases, acceptance and risks

## 1. Phase principles

Phases only split the delivery order; they never cut final functionality. Before each phase merges, existing functionality must keep running, and no "do it later" interface may be left as an unverified placeholder.

## 2. Phases and milestones

| Phase | Deliverable | Exit criteria |
|---|---|---|
| A. Frozen, compilable baseline | Root workspace, vendor, Cargo.lock, `.cargo/config.toml`, offline build, Yazi actor/action inventory, license NOTICE, `UPSTREAM_LOCK.json` | Windows CI `--locked --offline`; `scripts/bootstrap.ps1 -VerifyOnly` passes; provably uses the `gpui-pre 0.3.5` GPUI ABI. |
| B. Engine boundary | `yazi-gui-engine`, bridge DTOs, mock platform, Location/VFS, scheduler/task event bridge | Done: GPUI-free engine/bridge/platform/testkit boundaries, local/VFS batched listing, propagating cancellation, folder session/snapshot and stable-key selection reducer, unified task state machine, explicit PlanId dispatcher, watcher reconciliation/platform watcher DTO and the Windows Shell STA executor all have automated verification. The frozen Yazi runtime relay and real remote providers remain separate later integration/manual-service gates and cannot be replaced by a contract. |
| C. Desktop shell | Multi-window, tabs, sidebar, address bar, layout persistence, theme, command registry | Done: the standalone `yazi-gui-app` has multi-window, tabs, sidebar, address input, navigation, watcher refresh, cross-restart layout saving, light/dark themes and Windows shortcuts; [0010](decisions/0010-desktop-shell-phase-c-acceptance.md) records automated evidence plus manual Windows IME/DPI/mouse acceptance. |
| D. FileViewport | details/list/grid, virtualization, columns, selection, band-select, D&D, Windows external drop | Implementation complete: details/list/grid, stable selection, band-select, visible-row virtualization, a bounded 128-item async thumbnail cache and bidirectional Explorer transfer are all wired; device exit done (2026-09-18): see [0011](decisions/0011-file-viewport-phase-d-acceptance.md) for target-device and data-scale acceptance. |
| E. Full file operations | Operation plans, clipboard/yank, conflicts, task Dock, Recycle Bin, links, rename/bulk, shell | **Conditional exit (2026-09-18)**: see [0013](decisions/0013-phase-e-operations-acceptance.md). copy/cut/paste, recycle delete, permanent delete with second confirmation, rename, hard links, open, Explorer drop-in and the Task Dock passed manual testing; follow-ups: system clipboard, bulk rename, in-flight cancellation, in-app recycle restore, conflict dialogs. |
| F. Preview and search | Yazi preview adapter, image/PDF/video/archive/font/text presenters, search provider | **Conditional exit (2026-09-18)**: text/image, recursive search and PDF/media/archive metadata accepted; page/video rasterization, fonts and the Yazi preview adapter deferred. See [0015](decisions/0015-phase-f-preview-acceptance.md). |
| G. Yazi extension completeness | config/keymap/theme import, Lua host, GuiView IR, DDS/chooser, plugin inventory | **Closing out everything except H**: see [0021](decisions/0021-tabs-panes-yazi-adaptation.md) / [0022](decisions/0022-epic-except-h.md). |
| H. Release hardening | settings, accessibility, Windows installer/signing, crash/log, migration, perf regression | Full matrix, offline release, upgrade/downgrade, long-path/UNC/permission/Recycle-Bin manual tests pass. |

## 3. Mandatory POCs (completed before phase A)

1. `gpui-pre 0.3.5 + gpui-component 0.6.1` launching on the target Windows machine, GPU driver and high-DPI setup.
2. OLE `IDataObject` external drop-in and dragging from a GPUI view to Explorer, including Ctrl/Shift/Alt effects.
3. Windows IME: the address bar, bulk-rename Editor, search, Chinese/emoji/RTL file names.
4. 100k-item virtual list: scrolling, Ctrl/Shift multi-select, sorting, watcher edits, no missed selections or mis-clicks.
5. 5000-image grid: memory cap, thumbnail cancellation, rapid directory switching, GPU texture recycling.
6. A minimal Yazi Lua plugin and a GuiView plugin: start, events, cancel, errors, permissions.

On any failure, fix bridge/platform/component adapter first; do not implement large amounts of UI and then gamble on the underlying behavior.

## 4. Test matrix

| Layer | Automated tests | Manual/device tests |
|---|---|---|
| Engine | temp dirs, fake VFS, sort/filter, operation plans, race/cancel, Yazi config/Lua contract | real remote/VFS services and offline recovery |
| UI reducer | action → state snapshot, actor coverage diff, selection invariants, stale-event discard | mouse, touchpad, keyboard, touch (if supported) |
| Viewport | compute/hit-test/band-select/drag unit tests, screenshot goldens | high DPI, zoom, huge directories, GPU stress |
| Windows | operation contract behind mock COM, path/ACL mapping | Explorer D&D, Recycle Bin, UNC, long paths, UAC, shell menu, default apps |
| Preview | decoder/cache quota, MIME fallback, generation cancellation | image/video/PDF/archive/font formats and corrupt files |
| Plugin/VFS | Lua fixtures, permissions, GuiView schema, provider conformance | official/common plugins and real remote endpoints |
| Release | `--locked --offline`, SBOM/license, installer smoke | clean Windows VM install, upgrade, uninstall, file associations (if enabled) |

## 5. Performance budget

The budget is a release gate, not an optimization suggestion; the benchmark machine is recorded in `benchmarks/README.md`.

The benchmark machine, Windows build, GPU driver, resolution/DPI, background services, test-data inventory, warmup rules, sample counts and the P95 method are fixed in `benchmarks/README.md`; that file plus generatable datasets/runners is a phase A deliverable. Without that benchmark contract, performance cannot be claimed.

* Launch to interactive shell: P95 < 1.5 s (not waiting for directory thumbnails).
* Cached ordinary directory switch: P95 < 100 ms; first visible batch < 200 ms.
* 100,000-row details list: UI frames never blocked by enumeration/MIME/thumbnails during scrolling; only the visible buffer renders.
* 5,000-image grid: memory and GPU textures constrained by the `image_alloc` mapping budget; non-visible work cancelled after leaving the directory.
* File-operation progress: a task appears within 250 ms; a cancel request is accepted by the task within 250 ms (uninterruptible underlying syscalls must be called out).
* No synchronous file IO, image decoding, PDF/video rasterization, SQLite full-table scans or shell process waits inside GPUI render/update callbacks.

## 6. Major risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| GPUI/component ABI evolves quickly | Builds become unreproducible or upgrades expensive | Triple freeze: version/lock/vendor; never track upstream; POC first. |
| Yazi core coupled to TUI actors | Direct reuse fails or pollutes the GUI | Extract an engine facade from the fork; keep automated actor-coverage comparison. |
| Terminal-UI plugins | Cannot repaint in place | GuiView IR + manifest + explicit TUI fallback; never fake compatibility. |
| Windows Shell/D&D/Recycle-Bin differences | The most likely data risk for mainstream users | Centralized platform adapter, real Explorer matrix, provider capabilities and the single OperationDispatcher. |
| Thumbnail/media dependencies or safety | Memory, crashes, hostile files | Process isolation/cancellable workers, size/time budgets, content-type fallback, cache quotas. |
| VFS mixed with local paths | Remote/archive features regress | API centered on `Location`; the UI is forbidden to assume `PathBuf`. |

## 7. Definition of Done

Final completion requires all of:

1. Every built-in action and config field of the frozen Yazi baseline has an implementation entry, tests, and a GUI or an explicit reachable fallback.
2. File browsing, preview, operations, VFS, tasks, Lua, DDS, chooser and package/theme/keymap import all work from a single installer.
3. Every destructive action first produces a displayable `OperationPlan`; delete defaults to the Recycle Bin and permanent delete has an explicit confirmation.
4. Component boundaries hold: the engine has zero GPUI, the GUI performs zero direct file writes, platform APIs do not leak, and plugins get no arbitrary GUI memory access.
5. The Windows manual matrix, performance budget, accessibility/IME, offline locked build and license audit all pass.
