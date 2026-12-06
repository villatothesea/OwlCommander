# 0073: One Launch Transition, and the v0.2.01 Experience Area

## Status

Accepted. This is v0.2.01 polish with no version bump. It amends ADR 0060 §4a.

Files touched:

- Bridge:
  - `app/crates/owl-bridge/src/startup_window.rs` (new)
  - `app/crates/owl-bridge/src/lib.rs`
  - `app/crates/owl-bridge/src/server.rs`
- App:
  - `app-nsh/src/backend.ts`
  - `app-nsh/src/state.ts`
  - `app-nsh/src/components/Overlays.tsx`
  - `app-nsh/src/components/ToolDialogs.tsx`
  - `app-nsh/src/lang.ts`
  - `app-nsh/App.test.tsx`
- Web demo:
  - `web-demo/build.mjs`
  - `web-demo/src/demo/Storyboard.tsx`
  - `web-demo/tools/headless-check.mjs`
- Homepage:
  - `Homepage/index.html`
  - `Homepage/js/demo-host.js`
  - the regenerated `Homepage/demo/`

There are no lock, vendor or protocol-version changes. `window.armStartupGuard` is a new
in-process RPC method only.

## 1. Startup "two windows" flash

### Symptom

At launch the window appears to pop up twice ("弹出两次窗口的效果，一闪而过").

### Evidence

`scripts/probe-startup.ps1` was run against the packaged v0.2.01 EXE. The
x64 EXE alone cannot run: it shows "Cannot read the app bundle … dist\nsh",
so the probe was run against the portable ZIP extracted to a temp folder.
DeepSeek's run on the release EXE recorded the same sequence:

- `t≈860 ms`: a hidden helper window (`0xC70BC4`). It never becomes visible
  and is not the second window.
- `t≈1977 ms`: the main `NshWindow` becomes visible with `max=0`, at work-area
  size (the ADR 0060 §4a mitigation).
- `t≈2022 ms`: the same HWND reports `max=1`.
- The result is `FAIL: first visible frame lacks WS_MAXIMIZE`.

There is only one visible top-level window. The "second window" is a second
animation of the same window.

### Root cause

The cause is in NSH 0.8.0 `nsh-platform-windows`. We read the source but did
not edit it.

1. `window::show` calls `show_as_it_is`: `ShowWindow(SW_SHOW)` plus
   `UpdateWindow`.
2. `window_state::enter_held_mode` then calls `set_mode(Maximized)`, which
   issues `ShowWindow(SW_MAXIMIZE)`.

Since ADR 0060 the window has `WS_CAPTION`, so DWM plays its open transition
for step 1 and then a separate maximize transition for step 2, about 45 ms
later. Two transitions back to back look like two windows.

### Decision

The bridge installs a one-shot, in-process guard that disables the DWM
transition for that single startup maximize. The guard works in four steps:

1. `startup_window::arm()` is called once from JS through
   `window.armStartupGuard`. It starts a supervisor thread
   (`owl-startup-guard`).
2. The supervisor polls (2 ms, up to 5 s) for this process's `NshWindow` with
   `EnumWindows`. It then installs a **thread-scoped** `WH_CBT` hook on the
   window's UI thread, with `hmod = None` and a thread in the same process.
   It never installs a global hook or injects into another process.
3. `HCBT_MINMAX` is delivered synchronously, *before* the window changes
   state. For the first `SW_MAXIMIZE` of a visible `NshWindow` within 15 s,
   the hook sets `DWMWA_TRANSITIONS_FORCEDISABLED = TRUE`. It always chains
   to `CallNextHookEx`, so the maximize itself still happens unchanged and
   NSH's held mode and `zoomed()` stay consistent. This is the
   desynchronisation that ADR 0060 §4a warned about.
4. 500 ms later the supervisor re-enables transitions and unhooks. Later
   minimise, maximise and restore keep their normal native animations. If no
   maximize comes within 15 s, the guard stands down and unhooks.

The decision logic is a pure function, `startup_maximize_verdict`. JS arms the
guard only for the in-process single-exe transport
(`shouldArmStartupGuard`). The subprocess bridge cannot see the GUI's
windows, and mock mode has none. Arming is idempotent: repeat calls return
`already-armed`.

### Limits, stated honestly

- NSH still composites one restored-size frame before the maximize (about
  27–47 ms). The ADR 0060 mitigation keeps that frame at work-area size. The
  probe's strict `PASS_FIRST_VISIBLE_MAXIMIZED` therefore stays `False` on
  NSH 0.8.0. A real fix (enter the held mode before uncloaking) still needs
  an NSH change.
- What the guard removes is the second DWM animation. The expected live
  result is one open transition, then an instant snap of the 8 px border into
  the maximized frame.
- Live confirmation requires a repackaged EXE. **That has not been verified
  on this machine yet.** DeepSeek runs `package-windows.ps1`, the probe and
  screenshots. Record the result here when available.

### Tests

These are in `startup_window.rs`, serialized:

- The verdict suppresses only the first maximize of a shown `NshWindow`.
  It ignores other show commands, hidden windows, foreign classes and repeats,
  and stands down after the lifetime.
- An end-to-end test on a **private desktop** (`CreateDesktopW`), so nothing
  appears on the user's screen. It registers an `NshWindow` class, shows the
  window and maximizes it, then checks that:
  - the window is zoomed;
  - the outcome is `Suppressed` on that HWND;
  - the suppressed count rises by exactly one;
  - a later maximize is not suppressed.
- If no `NshWindow` exists, the result is `NoUiThread`.

**Test hang and its fix.** The first version of the real-window test passed
alone but hung the full `cargo test` run for more than 18 minutes. Bounded
bisection (`timeout` plus per-stage markers) narrowed it down:

- It hangs only when it runs in the same process as a `server` test that
  starts the in-process bridge (`in_process_bridge_…`,
  `dispatcher_plans_…`).
- The hook, the guard and the maximize all finished. The test window's
  teardown then blocked: first in `DestroyWindow`, and in thread-exit cleanup
  once `DestroyWindow` was removed.
- We did not identify the exact thread it was waiting on.

Production code never creates or destroys windows; the guard only hooks and
sets one DWM attribute. The problem is therefore the shared test process, not
the guard.

The e2e test now re-runs its own test binary (`--exact`, with an environment
flag) as an isolated child process under a 30 s hard deadline. Every wait
inside the body is bounded with `recv_timeout`. The parent also checks that
the child actually ran the test (`1 passed`).

Result: the formerly hanging pairing passes in about 0.9 s, and the full
`cargo +1.98.0 test --locked --offline` passes (owl-bridge: 100 passed,
6 ignored benchmarks).

`App.test.tsx` checks that the guard is armed only for `in-process`.

## 2. Black caption buttons

The black minimise, maximise and close buttons came from the old 11:33 build
in `D:\Programs\OwlCommander`. The 19:37 v0.2.01 build draws them white. No
code change was needed.

## 3. Peer Transfer in the command palette

Tailcat peer transfer was only reachable inside the Remote dialog. The palette
now has **Peer Transfer (tailcat)…** in 6 languages. It opens
`remoteSftp` with `tab: "peer"`, and `RemoteSftpDialog` switches to the Peer
tab when opened that way. A focused test covers it.

## 4. Experience area (web demo and Homepage tour)

The interactive WebAssembly demo and the Homepage tour still showed the
v0.2.0 UI: LeftDock tabs, scenes without system tools, and anchors that no
longer matched.

### Web demo (`web-demo/`)

- `build.mjs` anchor patches were updated for the current sources:
  - TitleBar and Toolbar roots;
  - LeftDock header and blocks;
  - the StatusBar tasks button, with no duplicate testID.
- Missing anchors are collected and fail the build once, with the full list.
- New guide refs cover:
  - status bar telemetry;
  - pane modes;
  - Task Manager and Process Inspector;
  - Disk Scanner, its treemap and the root menu;
  - the corner radius stepper.
- Storyboard now has 9 chapters:
  - Sidebar becomes **Quick Access**: collapsible sections, and drives with
    icon, usage bar and free/total.
  - Search starts with the instant search popup, then content mode.
  - New **System** chapter (04): Task Manager tree → select a process
    (Inspector) → Disk Scanner in the other pane → scan a drive → status
    telemetry.
  - Remote gains a Peer Transfer step.
  - Themes gains the radius stepper.
- The `left-tabs`, apps and tree guide steps now target the Quick Access
  blocks. New guide steps cover the `system`/`sys-*`, `remote-peer` and
  `a-radius` IDs.

### Homepage (`Homepage/`)

- `CH_IDS` now includes `system`. All 8 languages rewrite the Sidebar chapter
  as Quick Access, add the System chapter, add Peer Transfer to Remote, and add
  the radius stepper to Themes.
- The English Themes entry had a stray string where its list belonged. It now
  has the `[title, body, [items], caption]` shape.
- In `demo-host.js`, the DOM fallback no longer targets the removed
  `left-dock-tab-*` elements. It also gained fallbacks for `system`/`sys-*`.

### Verification (this machine, Windows 11 Home 10.0.26300, Edge headless)

- `node web-demo/build.mjs` packaged the demo and synced 342 files
  (14.13 MiB) to `Homepage/demo`.
- `headless-check.mjs web-demo/dist/OwlCommander` (standalone):
  - Explore, Quick Access drives (`148/512 GB`) and the preview scene all
    render.
  - In the System scene, Task Manager, Disk Scanner/treemap and telemetry are
    all seen.
  - `consoleErrors: []`, `exceptions: []`, `failedRequests: []`,
    `notFound: []`.
- `headless-check.mjs Homepage --homepage`:
  - 9 chapters; the System chapter shows `04 / 09` with the zh-CN caption.
  - The tour iframe shows the Task Manager and Inspector.
  - Hero and tour iframes, and the theme switch, all work.
  - Zero console errors, exceptions, failed requests or 404s.

## 5. Whole-site refresh for v0.2.01

The user asked to bring the whole site up to date ("整个主页的UI和功能替换为最新的").
Every claim was checked against `app-nsh/src` and `owl-bridge`, and claims
the code contradicts were removed rather than kept.

- **`index.html`** (all 8 languages, tour untouched):
  - Rewrote the meta, OG and Twitter descriptions and `lead`.
  - Themes card: 18 themes, 4 surface tones, 7 accent palettes, Square
    (0 px) / Rounded (5–12 px), and the token editor.
  - The "Chooser mode" card is replaced by "Peer transfer"; Chooser mode has
    no implementation.
  - FAQ: Yazi, search ($MFT + USN, with a helper that starts only after
    UAC), network (no GitHub fallback; `app_update.rs` only checks
    `owlcommander.pages.dev`), and the language setting (Settings →
    Appearance).
  - Download step: no `Data/` folder or "zero `%APPDATA%`" claim, and no
    bundled `owl-bridge.exe` or tailcat. The portable ZIP is a single exe
    plus `nsh/`.
  - Trust badge and FAQ now say "Free & open source forever / 永久开源免费"
    (the repo is MIT; the crates are MIT OR Apache-2.0).
  - The footer "Third-party notices" link pointed at `../THIRD_PARTY_NOTICES.md`,
    which is never deployed. It now opens the file on GitHub.
- **`help.html`** (7 languages):
  - The Left panel chapter is rewritten as **Quick Access** (13 steps).
  - New **System tools** chapter (`system`, `sys-*`), plus `a-radius`,
    `remote-peer`, and the search steps `find-filters` / `find-live`.
  - Removed steps for UI that no longer exists (`tb-scan`, `right-disk`).
  - Quick Look is `Space`, not `Ctrl+Shift+P`.
  - All 173 step ids are routed by `applyGuideStep`.
- **`changelog.html` / `feedback.html`:**
  - The 0.2.01 entry now has 9 verified items.
  - The footer no longer says "GPUI-native".
- **`i18n/*.json` and `js/i18n-data.js`:**
  - Each of the 6 languages has 94 keys and 0 missing.
  - Older entries (0.1.15–0.2.00) are now translated.
  - Keys for deleted pages are removed.
- **`docs/guide/{en,zh-CN,zh-TW}`:**
  - 11 pages rewritten.
  - New `system-tools.md`, linked from each README.
  - Shortcuts are rebuilt from the actual bindings in `App.tsx`.
  - The guide images (`main-*.png`, `search-*.png`, `tree-view.png`) still
    show the old UI and need new screenshots.
- **`web-demo/tools/headless-check.mjs`:** the Homepage mode now clicks every
  chapter and records whether it activated, its caption, and whether the live
  demo frame is present.

Verification on 2026-12-04, same machine:

- `node web-demo/build.mjs` succeeded.
- Headless checks with zero console errors, exceptions, failed requests and
  404s:
  - standalone;
  - Homepage: all 9 chapters active with a live frame;
  - `help.html`.
- `node Homepage/scripts/publish.mjs` built 424 files. No file exceeds 25 MiB
  (the largest is `tailcat.exe` at 17.6 MiB), and there are no broken local
  links outside `demo/`.
- `nsh check` passed; `nsh test` passed 44/44.
- `cargo fmt --check`, `test` (178 passed) and `clippy -D warnings` passed.
- `git diff --check` is clean.

Open product findings surfaced by the audit, not changed here:

- **Remote copy is not wired.** Copy and move in the bridge handle local paths
  only. Copying between a local pane and SFTP, FTP or WebDAV (and therefore
  out of a tailcat peer) has no upload or download path. SMB works because it
  uses UNC paths.
- **The portable edition writes outside its folder.** It still writes settings
  to `%APPDATA%\OwlCommander` and caches to `%LOCALAPPDATA%`.
- `help.html` still has `DOWNLOAD={version:"0.1.04"}` as its fallback, left
  unchanged under the no-version-change rule.

### 5a. User decisions on the open findings (2026-12-04)

1. **Remote copy:** "下个版本修复，这个版本如是交代".
   v0.2.01 now states the current behaviour everywhere:
   - All protocols browse, preview and open files.
   - SMB copy/move works through UNC paths.
   - SFTP / FTP / WebDAV and tailcat transfer is "scheduled for the next update".

   Where this changed:
   - The `index.html` remote chapter bullet and the Peer transfer card, in
     all 8 languages.
   - The `changelog.html` 0.2.01 item, in all 6 i18n languages, with
     `i18n-data.js` regenerated.
   - The `help.html` `remote-server` details and `remote-peer` details, in
     all 7 languages.
   - The `docs/guide/*/remote.md` Limits section.

   History entries for 0.2.00 and earlier are unchanged. Scheduled as
   item 1 of `v0.2.02` in `docs/plans/2026-12-03-v0.2.01-v0.3-roadmap.md`.
2. **Portable data:** "下个版本可以做个一键迁移".
   - Scheduled as item 2 of `v0.2.02`: `<exe_dir>\Data\` in portable mode,
     plus a one-click, copy-not-move migration from `%APPDATA%` /
     `%LOCALAPPDATA%`.
   - The v0.2.01 copy stays truthful as is.
3. **Guide screenshots:** "都更新".
   - All 7 images in `docs/guide/images/` are regenerated at 1616×1028
     from the packaged web demo by the new
     `web-demo/tools/guide-screenshots.mjs`.
   - The tool uses headless Edge over CDP, in explore mode with no HUD or
     guide rings, and drives the real UI with real input: Ctrl+F and a typed
     query for search, and the toolbar File Tree View toggle plus a folder
     expand for the tree view.
   - Every Edge CDP wait is bounded at 30 s.
   - `publish.mjs` copies the images unchanged into `_site/guide/images/`.
