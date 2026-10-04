# Yazi-derived capabilities vs GUI gap list

> Generation notes: based on `examples/dock/src/yazi_*.rs` cross-checked against `main.rs` / `left_dock.rs` / `app_settings.rs` / `settings_*`.
> No complete upstream yazi source tree was found under `VibeCoding`; this list is based on the yazi-derived modules inside dock plus their comment/keymap/ops enumerations.
> "GUI status" scale: **not implemented** = module missing or stub-only; **code, no entry** = logic wired but no visible toolbar/menu/settings/status-bar entry; **partial entry** = reachable via only one of shortcut/command palette/hidden gesture.

Each capability is broken down as "purpose + example scenario + GUI status + suggested entry" so product-side entry additions can be accepted per scenario instead of checking off module names.

---

## Round two: full upstream source comparison (after vendor/yazi landed)

> Command/subsystem-level comparison between the full upstream (`vendor/yazi`, pinned `a228e69…`, all `yazi-*` crates) and dock.
> Decision basis: `docs/decisions/0026-plugin-runtime-and-argv-surface.md`.

**Landed this round**:

- Selection & staging: `unyank` (Y), invert selection (I), clear selection, paste-conflict dialog (skip/overwrite/rename = `paste --force` equivalent)
- Find/filter: `n`/`N` find cycling, `escape --search` equivalent cancel, follow symlink (F)
- Copy variants: `name_without_ext`, `dirurl`, copy parent-dir/file-name/file-URL dropdown
- Tabs: rename, move left/right (`{`/`}`), prev/next tab (`[`/`]`)
- Sort/linemode: `btime`/`natural`/`random`/`sensitive`/`translit`/`sort_fallback` wired into `yazi_cfg`; linemode gains `btime` (creation time)
- `shell` command line: `;` background run, `:`/`--block` blocking output capture; `$0..$9`/`$@` placeholders; command history (last 5 clickable to refill)
- Task pane: process-task output tail display (inspect) + cancel (`w` / `tasks:inspect`)
- DDS/argv: `OwlCommander.exe [path]`, `--reveal <file>`, `--emit <kind> [payload]`; single-instance detection + forwarding; `reveal`/`cd` events into `poll_dds`; periodic polling
- Spot details: right-rail "Details" page (name/path/type/size/times/attributes/link target)
- Drives/locations: status-bar drive row (capacity bar + right-click shell menu)
- In-app Recycle Bin overlay: enumerates soft-deleted slots, per-item restore/permanent delete (with confirm), empty; system Recycle Bin can still jump to Explorer (`trash:` as a real browsable VFS domain still needs IShellFolder enumeration, see below)
- Path completion: while editing the address bar, `dir\prefix` lists directory candidates (dirs first, capped at 12), click to navigate
- Opener rule editing: command palette "Opener rules" overlay — list view, per-row delete, single-line add in `name;ext;command-template` form, writes back to `yazi.toml`'s `[[opener.*]]` sections

**Explicitly deferred (not part of the compatibility promise, see 0026)**:

- The Lua/mlua plugin runtime and `ya pkg`/`pub`/`sub`/`cache`; the provider seam is kept internally — if needed later, prefer an external-process plugin model
- The full `ya` CLI suite

**Structural items (mostly landed 2026-09-27)**:

- ~~`trash:` browsable domain~~ landed as a two-part Recycle Bin overlay: app soft-delete slots + system Recycle Bin (`win_recycle.rs` enumerates/restores/permanently deletes through a Shell.Application COM bridge; column names adapt to the machine locale). The `trash:` scheme routes from the address bar to that overlay.
- ~~shell command-name completion~~ landed: `yazi_cli::command_candidates` scans `PATH`×`PATHEXT` with a lazy cache; the command bar pops a candidate list.
- ~~archive browsing provider~~ landed (0029): the `PaneProvider` enum (Local/Remote/Archive) replaced the pane's bare `RemoteSession` storage; double-clicking a zip enters an `archive://<zip>!<inner>` virtual directory (`yazi_archive.rs` real central-directory parsing); breadcrumb/up/history work; Ctrl+C stages an archive entry → pasting into a local pane extracts it; rename/delete/create/paste inside an archive are all blocked as read-only.
- ~~scheduler semantic alignment~~ landed as the `yazi_ops` dispatch queue (0027): single-worker serial + `submit`/`drain_events` + task-row cancel; bulk delete/permanent delete/recycle restore+empty/bulk rename go through the queue, micro-ops (single rename/mkdir/touch) dispatch inline via `run_sync`.
- Also landed: opener multi-rule matching + `O`/command-palette "Open with" chooser overlay; DDS `yank`/`trash`/`quit` events; `clippy -D warnings` clean.

**Still outstanding**:

- ~~`sftp://` remote listing into the main pane~~ landed (0028): pane-level remote mode — typing `sftp://` in the address bar switches the active pane to remote, `MidColumnPanel.remote` holds the session (from 0029 the pane holds a `PaneProvider` enum), `self.path` holds the `sftp://…` URL; listings fill in asynchronously on a background thread; enter/up/history/breadcrumb all work; mkdir/rename/delete (permanent — no remote recycle bin) go through the remote executor; copy+paste implements download (remote→local) and upload (local→remote).
- The dispatcher is currently single-worker serial; same-destination locking/concurrency pools are future refinements (noted in 0027).
- Remote-pane corner gaps: remote file preview (needs a fetch cache), remote→remote transfers, remote drop targets.
- ~~previewing files inside archives falling through~~ landed (0030): the preview panel dispatches through `PreviewTarget`; archive files are extracted asynchronously into `%TEMP%/owl-archive-preview/<hash>` (key = zip path+len+mtime+inner path, 256 MB cap) and then previewed as local files; archive directories/remote entries show a notice instead of a false read error; the details footer and spot-details page now go through provider metadata.

**TUI-only, not applicable**: `yazi-term`/`tty`/`emulator`/`adapter` (image protocols), `suspend`, `passthrough`, terminal mouse/dnd events, the `quit --cwd-file` shell wrapper.

---

## High-priority gaps (add entries first)

The items below have fairly complete logic but the everyday mouse/toolbar path is still indirect or invisible; add explicit entries first:

1. ~~content search (rg)~~ landed: the search bar gained a "name/content" mode chip; left-click toggles (right-click kept).
2. ~~bulk rename~~ landed: the toolbar "Bulk rename" button opens the overlay directly.
3. **Path-variant copy** (parent dir / file name / file URL): reachable via the command palette (toolbar already has a palette entry); context-menu items left for later.
4. ~~SFTP `test_connect` / `sftp_batch` / `update_bookmark`~~ landed: the remote overlay gained "Test connection" and "Open in pane" buttons plus a `;`-separated batch input; bookmark save was already upsert.
5. ~~external-tool probing~~ landed: Settings · Operations gained a "Dependency check" card (fd/rg/poppler/ffmpeg/OpenSSH real availability + install hints). `preview_*` toml params landed in the settings "Advanced · yazi.toml" group (wrap/tab_size/max_width/max_height are consumed by the preview renderer; `image_filter` persists but has no renderer hook yet).
6. ~~DDS `emit_dds_refresh`~~: the command palette "Broadcast DDS refresh" is wired (earlier batch).
7. ~~Spotter / zoxide / Which-key / visual mode~~: command-palette items complete; the new toolbar "Command palette" button is the mouse discovery path.
8. ~~command palette & shortcut reference~~ landed: the toolbar gained permanent "Command palette" and "Keyboard shortcuts" buttons.
9. ~~Advanced yazi.toml settings~~ landed: `sort_sensitive`, `scrolloff`, `mouse_events` (click), `title_format`, `mgr.ratio`, theme flavors, and `preview.*` gained settings-page controls that persist through `write_user_mgr_overrides` / `write_user_theme_flavors`.
10. ~~pane file-tree view~~ landed: each pane toggles between the flat list and a hierarchical file tree (header toggle or layout menu); tree supports expand/collapse, selection, double-click to drill into directories, and keyboard navigation.

---

## 0. Module overview

| Module | Size (approx) | Role | Notes |
|---|---|---|---|
| `yazi_keymap.rs` | ~380 lines | `WiredCommand`, single-key/dynamic bindings, which-key copy | wired to GPUI KeyBinding |
| `yazi_palette.rs` | ~80 lines | `PaletteAction` + built-in palette items | `run_palette_action` covers all |
| `yazi_cfg.rs` | ~770 lines | `yazi.toml`/`theme.toml` read/write, opener, sort/linemode cycling | settings page exposes a subset |
| `yazi_ops.rs` | ~180 lines | bulk rename, unique sub-paths, recycle stage/restore | main also has a local recycle wrapper |
| `yazi_preview.rs` | ~1050 lines | text/PDF/video/archive/Office/font preview and paging | preview paging via `[`/`]` and in-preview buttons |
| `yazi_search.rs` | ~430 lines | name search (fd/walker) and content search (rg) | content-search entry is hidden |
| `yazi_remote.rs` | ~700 lines | SFTP session, bookmarks, up/download, mkdir/rm/rename, pane provider | wired to UI (incl. pane mode) |
| `yazi_frecency.rs` | ~135 lines | visit-frequency record and query | feeds the Spotter |
| `yazi_dds.rs` | ~145 lines | local DDS/ya-emit UDP hub + drop folder | polling exists; **no broadcast button** |
| `yazi_chooser.rs` | ~93 lines | `--chooser-file` / `--chooser-cwd` | CLI mode + banner, not everyday GUI |
| `yazi_vfs.rs` | ~74 lines | `Location`/`ListingError`/`probe_local` | **mostly stub**, not the unified navigation model |

---

## 1. Navigation and browsing

### Spotter quick jump (`OpenSpotter` / Ctrl+Shift+O)
- **Purpose**: fuzzy-jump to a target cwd among many project directories without clicking through a tree or memorizing paths. Results merge frecency hits so frequently used directories rank higher — better for parallel multi-repo work than the Explorer address bar or a plain "recent" list. Compared with the current GUI, it turns "remember a name, go there" into a single overlay action.
- **Scenario**: you maintain `OwlCommander`, `gpui-component` and several customer-delivery trees and want `...\Assets\gpui-component-061-run\examples\dock` right now. Without an explicit "jump" button you must remember Ctrl+Shift+O or dig through the command palette; mouse-first users end up clicking through the sidebar. After adding a toolbar "Jump": click → type `dock` → Enter, with the shortcut explained in settings.
- **GUI status**: partial entry
- **Suggested entry**: toolbar "Jump" button; shortcut documented in settings; keep the same-named palette item

### Frecency visit log (`yazi_frecency::record_visit/query`)
- **Purpose**: silently records visit frequency and recency of working directories to weight Spotter-style jump ranking. Solves "the path I visited all last week needs finding again" — closer to real heat than plain bookmarks without forcing users to favorite every temp dir.
- **Scenario**: after three days editing docs in `D:\MyWords\VibeCoding\OwlCommander\docs`, typing `docs` in the Spotter on day four should rank it first. With no "recent locations" sidebar, users can't tell frecency is working and assume only they remember the path. After adding an entry: opening the Spotter benefits immediately; optionally add a "Recent locations" sidebar section for one-click jumps.
- **GUI status**: partial entry
- **Suggested entry**: rides with the Spotter; optional "Recent locations" sidebar section

### zoxide-style jump (`ZoxideJump` / `z`)
- **Purpose**: an even shorter interaction (zoxide-like) for landing on hot directories — the overlay focuses on "jump to frequent dirs" rather than fuzzy-searching everything. Complements the Spotter: one is "findable", the other is "fast".
- **Scenario**: you switch between `Downloads`, a project's `target` output and the source root many times a day. Explorer favorites would bloat; a bare `z` key is undiscoverable to mouse users. Merge it with the Spotter entry, or long-press the toolbar "Jump" for zoxide mode — type `dc` to reach the OwlCommander root.
- **GUI status**: partial entry
- **Suggested entry**: merged Spotter entry, or long-press toolbar "Jump"

### Visual selection mode (`ToggleVisual` / `v`)
- **Purpose**: keyboard-driven contiguous selection (vim-visual style) for mouse-free batch work; the status bar shows "visual" so users know they are in selection mode. More stable than Shift+click alone: the range extends as focus moves, good for long file-name lists.
- **Scenario**: deleting 30 consecutive `.log` files from a build — mouse-dragging overshoots easily. Without a toolbar toggle, `v` is the only way in, the "visual" status badge can't be clicked off, and a stray press leaves users guessing. After adding: toolbar "Visual" → arrows extend the selection → delete/rename; click the status-bar badge to exit.
- **GUI status**: partial entry
- **Suggested entry**: toolbar toggle + context-menu "Enter visual mode"; clickable status-bar exit

### Which-key (`;` / `LeaderWhichKey`)
- **Purpose**: pops a hint bar of currently available single keys, lowering the memory cost of yazi-style prefix keys. For users coming from Explorer this is the primary "discover shortcuts" channel — closer to the moment of action than a long help page.
- **Scenario**: you remember a sort-related key but not whether it's `s`. With no menu item you can only try `;` or check external docs. After adding: a help-menu "Show key hints" or a settings switch pops the which-key bar any time.
- **GUI status**: partial entry
- **Suggested entry**: help-menu "Show key hints"; settings switch

### Filter-box focus (`FocusFilter`)
- **Purpose**: drops focus straight into the current pane's filter input, leaving only name-matching rows visible without touching the filesystem. For temporarily narrowing huge directories — distinct from "global search" and in-list "find": filtering crops the current list, it doesn't navigate elsewhere.
- **Scenario**: inside `node_modules` or a build output dir you only want `.dll` files. With no funnel button, only the shortcut focuses the filter; mouse users hit the title-bar search and leave the folder scope entirely. After adding: toolbar funnel → type `.dll` → list shows matches only; the status-bar "filter" indicator clears in one click.
- **GUI status**: partial entry
- **Suggested entry**: toolbar funnel icon; status-bar "filter"

### Find needle (`WiredFind` / `/`, `?`)
- **Purpose**: in-list find with n/N to jump to next/previous match without cropping the list. For "the file is here, I just want to locate the row" — distinct from filter (hides non-matches) and the title-bar search (may re-root or scan the whole disk).
- **Scenario**: comparing same-named configs in two panes and repeatedly jumping to `Cargo.toml` in the right list without hiding the rest. If the entry is mixed with the title-bar search, users trigger a whole-disk search by mistake. After adding: a menu item explicitly named "Find in list" → `/` input → n/N cycling.
- **GUI status**: partial entry
- **Suggested entry**: "Find in list" menu item distinct from title-bar search

### Cd jump (`WiredCd` / `g`)
- **Purpose**: pops a path input and cds straight to an absolute/relative path — perfect for paths pasted from chats, docs or stack traces. Faster than expanding a tree level by level, and better for "the whole path in one go" than clicking breadcrumb segments.
- **Scenario**: a colleague drops `D:\MyWords\VibeCoding\Assets\...\docs` in IM and you need to check `YAZI_GUI_GAP.md` there now. Without "Go to…" you must remember `g` or hand-edit the address bar. After adding: "Go to…" next to the address bar → paste → Enter.
- **GUI status**: partial entry
- **Suggested entry**: "Go to…" beside the address bar; the command palette has the semantics for an explicit item

### Breadcrumb / back-forward / up
- **Purpose**: the same basic browsing idioms as Explorer: see ancestors, navigate history back/forward, one-click parent. The foundation every advanced jump builds on.
- **Scenario**: from deep `src\yazi_preview.rs` back to the repo root then into `docs`: click breadcrumb or up — no Spotter needed. Already has a full toolbar entry; kept as the reference case.
- **GUI status**: full entry
- **Suggested entry**: (already on the toolbar; not a gap)

### VFS `Location::{Local,Remote}` unified addressing
- **Purpose**: the goal is one navigation abstraction for local and SFTP remotes — same address bar, same history, same bookmark model. The module is currently stub-ish (`probe_local` plus error strings only); remote still lives in a separate overlay, so mentally users see "two products" rather than "one kind of location".
- **Scenario**: left pane on local `deploy/`, right pane on `sftp://prod/var/www`, drag-sync like a dual-pane manager. Today that's a local list plus a separate remote overlay; remote paths can't go into the unified address bar. Once complete: the address bar accepts `sftp://`, the sidebar "Locations" tree pins remote bookmarks, and history back/forward is consistent across local/remote.
- **GUI status**: ✅ landed (0028). `sftp://` in the address bar enters pane remote mode: async listing, breadcrumb/history/back-forward consistent across local and remote, remote mkdir/rename/permanent-delete, copy+paste bidirectional transfer. Pinning remote bookmarks in the sidebar "Locations" tree is still missing; `yazi_vfs.rs` trait abstraction is still stub-ish (the pane holds `RemoteSession` directly, not through a unified provider interface).
- **Suggested entry**: type `sftp://[user@]host[:port][/path]` in the address bar

---

## 2. Selection and batch operations

### Bulk rename (`BulkRename` / `yazi_ops` preview)
- **Purpose**: rename many files by a pattern string with a result preview in an overlay — avoids per-file F2 or export-to-Excel workflows in Explorer. For download folders, camera rolls and build outputs this is one of the highest-frequency gaps: the logic exists, the button doesn't.
- **Scenario**: 200 camera files `IMG_xxxx.JPG` → `2026-09-23_trip_001.jpg` sequence. Without a toolbar entry you must remember a shortcut or open the command palette — high cost of mistakes. After adding: multi-select → toolbar "Bulk rename" or same-named context item → preview the mapping table → confirm.
- **GUI status**: partial entry
- **Suggested entry**: toolbar "Bulk rename"; multi-select context menu

### Bulk create (`BulkCreate` / Shift+A)
- **Purpose**: create several files/folders at once (e.g. `src/`, `tests/`, `docs/` sets), avoiding repeated "new folder" dialogs. Good for scaffolding.
- **Scenario**: create `feature_x/{README.md,notes.md,assets/}` for a new feature in one shot. The toolbar already has "Bulk create" — press it and fill multiple lines.
- **GUI status**: full entry
- **Suggested entry**: toolbar already has "Bulk create"

### Hardlink / symlink / relative symlink
- **Purpose**: share content or mount points without copying big files — for asset libraries, multi-version coexistence, cross-drive references. Closer to dev workflows than Explorer's "create shortcut".
- **Scenario**: mount a shared `assets/fonts` into several sample projects via relative symlink instead of copying fonts. Toolbar already has the buttons; exposing them in the context menu too reduces mistaps.
- **GUI status**: full entry
- **Suggested entry**: toolbar already; may also expose via context menu

### Copy full path
- **Purpose**: writes the selected item's absolute path to the clipboard for pasting into terminals, configs, tickets. More reliable than typing or copying from the properties page.
- **Scenario**: tell a colleague where `yazi_search.rs` lives: select → toolbar "Copy full path" → paste into IM.
- **GUI status**: full entry
- **Suggested entry**: toolbar "Copy full path"

### Copy parent dir / file name / file URL
- **Purpose**: copies different slices of a path per scenario: the dir for `cd`, the bare file name for scripts, the file URL for URI-aware tools. Saves one manual trim when the full-path button isn't enough.
- **Scenario**: a script needs just the file name, a terminal `cd` needs just the parent, or you hand `file:///D:/...` to a previewer. Without a dropdown it's shortcut/palette only — hard to teach a team. After adding: a "Copy path" toolbar dropdown or context submenu offers "parent dir / file name / file URL".
- **GUI status**: partial entry
- **Suggested entry**: toolbar "Copy path" dropdown; context submenu (currently shortcut/palette only)

### Empty / open Recycle Bin
- **Purpose**: manage the Recycle Bin inside the app instead of switching to Explorer to find the bin icon. Useful right after a batch delete for checking or emptying.
- **Scenario**: after mistakenly deleting a batch of documents, "Open Recycle Bin" to verify, then "Empty" when sure. Toolbar already has it.
- **GUI status**: full entry
- **Suggested entry**: toolbar already

### `yazi_ops::recycle_path` / `restore_from_trash`
- **Purpose**: the module provides stage/restore APIs that could power fine-grained "recover from staging" after deletes. The main.rs local recycle wrapper has been removed — delete/restore now call `yazi_ops::recycle_path` / `restore_from_trash` directly, so the product layer and module API share one track; there's still no standalone "restore from staging" GUI entry.
- **Scenario**: during a batch tidy you staged a config you shouldn't have and want to recover just two items without disturbing the whole undo stack. Today users can only rely on app undo or the system Recycle Bin, unaware a stage API exists. After unifying the wrapper: the undo-stack UI exposes "Restore from staging", consistent with the delete pipeline.
- **GUI status**: partial entry
- **Suggested entry**: ~~unify with the main local wrapper~~ (done); undo-stack UI exposes "Restore from staging"

### Extract zip (`ExtractArchive`)
- **Purpose**: extracts a selected archive in place — one less round trip to external unzip software. Good for inspecting a build-artifact zip immediately.
- **Scenario**: downloaded the `gpui-component` example bundle: select the zip → toolbar extract → enter the output dir and keep previewing.
- **GUI status**: full entry
- **Suggested entry**: toolbar already

### Chooser confirm/cancel (`ConfirmChooser`)
- **Purpose**: in `--chooser-file` / `--chooser-cwd` CLI mode, writes the user's chosen path back to the caller and exits — a graphical path picker for external programs. Irrelevant to everyday double-click launching but critical for script/tool integration.
- **Scenario**: an external script invokes OwlCommander to pick an output root: a banner "Confirm selection" appears at the top → pick a folder → confirm writes the path and exits. Without docs the banner looks like a bug. Document it, and optionally add a "Launch as picker" setting.
- **GUI status**: partial entry
- **Suggested entry**: CLI banner button only; document it; optional "launch as picker" setting

---

## 3. Search and filter

### Title-bar name search (fd/walker, `search_names_*`)
- **Purpose**: name-based search in the current folder or the whole disk via fd/walker — for "I roughly remember the name" lookups. Usually faster than Explorer search and the results are easier to open/preview.
- **Scenario**: find every `YAZI_*.md`: type the pattern in the title-bar box, switch to whole-disk if needed, jump into docs from results.
- **GUI status**: full entry
- **Suggested entry**: title-bar search box

### Content search rg (`search_content` / `content_search`)
- **Purpose**: ripgrep over file contents for "I remember the wording, not the file name" problems. More valuable than name search for doc libraries, code trees and config audits; the current toggle gesture is hidden, which effectively half-hides the capability.
- **Scenario**: you want to rename every "Yazi gap" string across unknown md files. Only right-clicking the magnifier switches to content mode, so many users assume the title bar only searches names and reach for external rg/an IDE. After adding: a toolbar mode switch or a "Name|Content" segmented control next to the box → pick "Content" → type → open matches and rename/edit.
- **GUI status**: partial entry
- **Suggested entry**: currently **right-click the magnifier** to switch; suggest a toolbar mode switch or "Name|Content" segmented control

### Search scope switch (current folder / whole disk)
- **Purpose**: switch the search root between "just this tree" and "whole disk" — avoids a slow full scan every time, or missing deep files.
- **Scenario**: search `TODO` inside the project first, then click the scope hint for whole-disk if needed. Entry already complete.
- **GUI status**: full entry
- **Suggested entry**: click the search hint to switch

### List filter vs find
- **Purpose**: filter crops visible rows; find keeps the full list and jumps with a needle. Both get casually called "search"; if settings/help don't separate them, users feel "files sometimes vanish, sometimes don't". Filter currently lacks an explicit button, deepening the confusion.
- **Scenario**: in a huge log directory, filter `.err` for cleanup; another time just n/N to a prefix without hiding other logs. After adding: help documents both modes; the toolbar funnel does filter, "Find in list" does find.
- **GUI status**: partial entry
- **Suggested entry**: distinguish both modes in settings/help; filter lacks an explicit button

---

## 4. Preview

### Multi-type preview (`PreviewClass`: Image/Text/Pdf/Video/Archive/Office/Font…)
- **Purpose**: type-appropriate rendering in the right rail or quick preview — no more "open external program, close it" round trips. Covers images/text, PDF, video, archive listings, Office, fonts — the core experiential edge of a dual-pane manager over Explorer.
- **Scenario**: reviewing an asset bundle: select an image → thumbnail, a PDF → first page, a zip → its file list, all without leaving OwlCommander.
- **GUI status**: full entry
- **Suggested entry**: right preview rail + quick preview

### Preview paging (`[`/`]`, `preview_page_step`, PDF/text/video)
- **Purpose**: page through multi-page PDFs, long text and video within the preview without opening a full external reader. For skimming, not deep reading.
- **Scenario**: flipping through a 20-page spec PDF for the architecture diagram: click next-page or press `]`. Adding "preview prev/next" to the main toolbar would help laptop-touchpad users too.
- **GUI status**: partial entry
- **Suggested entry**: in-preview toolbar exists; main toolbar could add "preview prev/next"

### Quick Look (Ctrl+Shift+P)
- **Purpose**: a floating enlarged preview of the current item that doesn't permanently consume the right rail — for occasionally checking a big image/doc.
- **Scenario**: while comparing two directories, hit Ctrl+Shift+P or the toolbar "Quick Look" for a poster; closing it leaves the layout untouched.
- **GUI status**: full entry
- **Suggested entry**: toolbar "Quick Look"

### `preview.wrap` / `max_width` / `max_height` / `tab_size` / `image_filter`
- **Purpose**: the `yazi.toml` preview parameters: wrapping, max dimensions, tab width, scaling filter, etc. Improves long-line readability and big-image performance.
- **Scenario**: long log lines truncated in preview, or big images stuttering: the "Advanced · yazi.toml" settings group exposes wrap/tab_size/max_width/max_height/image_filter and writes back to toml; wrap/tabs/dimensions repaint the preview live.
- **GUI status**: partial entry
- **Suggested entry**: settings group landed; `image_filter` persists but the preview renderer does not consume it yet (no GPUI sampling-filter hook)

### External-tool probing (pdftoppm/mutool/ffmpeg)
- **Purpose**: detect whether PDF/video preview dependencies exist on the machine and gate capabilities accordingly. Without a status indicator, users see a blank preview and can't tell a corrupt file from a missing tool.
- **Scenario**: on a new PC every PDF preview is blank — half a day later you find poppler isn't installed. After adding: a "Preview dependencies" settings page shows pdftoppm/mutool/ffmpeg available/missing with install hints.
- **GUI status**: code, no entry
- **Suggested entry**: "Preview dependencies" status indicators (available/missing)

---

## 5. Tabs / panes

### New/close workspace tab (Ctrl+T / Ctrl+W)
- **Purpose**: parallel tabs keep multiple browsing contexts (different project roots, different remote-session intents) — less context loss than re-cd'ing a single window.
- **Scenario**: one tab on `docs`, another on `examples/dock/src`; Ctrl+T opens, Ctrl+W closes.
- **GUI status**: full entry
- **Suggested entry**: tab bar + palette

### Tab swap (`{`/`}`, Ctrl+Shift+PgUp/Dn)
- **Purpose**: reorder tabs so related work sits side by side. When it's shortcut-only, mouse users just live with disorder.
- **Scenario**: put "customer-A delivery" and "customer-A backup" tabs adjacent: right-click the tab → "Move left/right" once — no `{`/`}` memorization.
- **GUI status**: partial entry
- **Suggested entry**: tab context "Move left/right"; currently shortcut only

### Digit-switch tabs 1–9
- **Purpose**: number keys jump straight to a tab — good for fixed layouts (1=source, 2=docs, 3=remote). Poor discoverability makes it dead capability.
- **Scenario**: during a demo, quickly switch between code and docs tabs: help/which-key lists 1–9, or tabs show ordinal badges — press `2`, land on docs.
- **GUI status**: partial entry
- **Suggested entry**: list in help/which-key; optional tab ordinal badges

### Pane close/equalize/left-right columns
- **Purpose**: multi-pane layout control for compare and classic dual-pane source/target copying.
- **Scenario**: local-vs-local compare of two exports: equalize left/right columns via the layout menu, then drag-copy.
- **GUI status**: full entry
- **Suggested entry**: layout menu already

### `mgr.ratio` (parent/current/preview proportions)
- **Purpose**: configures the widths of yazi's three columns (parent/current/preview) for small or ultrawide screens.
- **Scenario**: on a laptop, widen the current list and narrow the preview: the "Advanced · yazi.toml" settings group exposes a ratio input + Apply button that resizes the left/right docks live and writes back to `mgr.ratio`.
- **GUI status**: full entry
- **Suggested entry**: "Advanced · yazi.toml" ratio input + Apply

---

## 6. Shortcuts and command palette

### Command palette (Ctrl+P / `ToggleCommandPalette`)
- **Purpose**: search and run `PaletteAction`s — turns the long tail into "type to reach" and declutters the toolbar. `run_palette_action` is fully covered; what's missing is a permanent visible entry.
- **Scenario**: can't remember where bulk rename lives: Ctrl+P or toolbar "Command palette" → type "bulk" → Enter. Hang another item under a "Tools" menu for walkthroughs.
- **GUI status**: partial entry
- **Suggested entry**: toolbar "Command palette" button; "Tools" menu

### Shortcut reference overlay (`OpenKeymap`)
- **Purpose**: a single view of current bindings — for learning yazi-style keys and debugging conflicts. When reachable only from the palette, the help path is too long.
- **Scenario**: a new colleague asks "what key reloads config?": open the keymap overlay from the help menu or near F1 and see Ctrl+Shift+R.
- **GUI status**: partial entry
- **Suggested entry**: palette only; add help menu + an entry near F1

### Read-only shortcut list in settings
- **Purpose**: displays the keymap in settings for reference, but can't jump to editing `keymap.toml`; advanced users still hunt for the file.
- **Scenario**: you want to rebind a key to your habit: after confirming the current binding in the read-only list, an "Edit keymap.toml" button should open it in an external editor. That button is missing.
- **GUI status**: partial entry
- **Suggested entry**: read-only page exists; missing "Edit keymap.toml" button

### Runtime `keymap.toml` loading
- **Purpose**: overlays single-key bindings at runtime for personalization without touching the binary. Loading exists but there's no GUI editor — "usable but not editable in-app".
- **Scenario**: move the Spotter to your preferred key: today that's hand-written toml plus reload. Long-term a simple editor; short-term at least an open-file + reload button.
- **GUI status**: partial entry
- **Suggested entry**: loading exists; no GUI editor

### The full `WiredCommand` set (yank/paste/hidden/sort…)
- **Purpose**: yazi-style single keys for the copy stack, show-hidden, sorting and more. The capabilities hang on which-key/help; hidden-files and sort without toolbar buttons send mouse users to the settings page.
- **Scenario**: briefly reveal hidden `.env` files then sort by mtime: which-key can hint, but in demos a one-click toolbar "Hidden items"/"Sort" is preferable.
- **GUI status**: partial entry
- **Suggested entry**: relies on which-key/help; hidden/sort lack toolbar buttons

### Reload yazi config (Ctrl+Shift+R)
- **Purpose**: hot-reload toml — no app restart after edits. Settings already has "Reload"; a toolbar twin prevents "edited but forgot to reload" mistakes.
- **Scenario**: just edited opener rules: click "Reload" in settings or the same-named toolbar button and verify double-click behavior immediately.
- **GUI status**: partial entry
- **Suggested entry**: settings already has "Reload"; could add to the toolbar

---

## 7. Remote / VFS / DDS

### Remote / SFTP overlay (`OpenRemote`)
- **Purpose**: browse remote directories, manage bookmarks and upload/download inside the app — no WinSCP/terminal-scp detour. The key deployment capability of a dual-pane manager.
- **Scenario**: upload a locally built `dist/` to a test box: toolbar "Remote / SFTP" → connect → upload.
- **GUI status**: full entry
- **Suggested entry**: toolbar "Remote / SFTP"

### Bookmark add/remove/apply (`load/save/delete_bookmark`)
- **Purpose**: save frequent host+path combos for one-click reuse. The remote overlay sidebar already has the full add/remove/apply loop.
- **Scenario**: weekly pushes to `prod:/var/www/app`: save a bookmark, click it next time.
- **GUI status**: full entry
- **Suggested entry**: remote overlay sidebar

### `test_connect`
- **Purpose**: probe connectivity before saving a bookmark or starting to browse — surfaces "wrong password / host down" early instead of failing mid-session.
- **Scenario**: new bookmark with host+port filled: "Test connection" reports the failure reason instantly. The API exists in `yazi_remote`, but the form has no button — users can only try connecting blind.
- **GUI status**: code, no entry
- **Suggested entry**: "Test connection" button in the remote form

### `sftp_batch`
- **Purpose**: batch-issue sftp commands (transaction-style multi-file operations) for scripted sync or multi-file delete/rename in one session. Without a UI you click one by one or script outside.
- **Scenario**: rename + delete a temp dir remotely in one shot: submit `sftp_batch` via an advanced-remote "Batch" entry or the task panel, progress into the task list.
- **GUI status**: code, no entry
- **Suggested entry**: advanced-remote "Batch" or task panel

### `update_bookmark` API
- **Purpose**: update bookmark fields in place (port, path, notes) — no delete-and-recreate, no metadata loss. The current flow is delete+recreate, which invites mistakes.
- **Scenario**: the server changed ports: bookmark right-click "Edit" → change port → save, instead of retyping the account.
- **GUI status**: code, no entry
- **Suggested entry**: bookmark right-click "Edit" (currently delete+recreate)

### DDS hub polling refresh (`DdsHub`/`poll_dds`)
- **Purpose**: receives external refresh messages (ya-emit/DDS) so this instance's lists auto-refresh when external tools change the disk. Polling exists but there's no status-bar indicator — users can't tell whether DDS is listening.
- **Scenario**: a script writes files then emits refresh: this window should refresh itself. Add a status-bar DDS indicator (port/last message) so troubleshooting is a glance.
- **GUI status**: code, no entry
- **Suggested entry**: status-bar DDS indicator (port/last message)

### `emit_dds_refresh`
- **Purpose**: broadcasts a refresh over LAN, telling other instances/tools "the disk changed".
- **Scenario**: two OwlCommander windows on this machine; after a batch rename on one side you want the other to refresh immediately: a toolbar/palette "Broadcast DDS refresh" → the peer polls it and updates.
- **GUI status**: full entry
- **Suggested entry**: command palette "Broadcast DDS refresh" already wired

### DDS drop-folder fallback
- **Purpose**: when UDP fails, writes a stamp into a drop directory so the refresh signal still arrives. Both directions are now live: senders write uniquely-named `kind-*.ping` files and `poll_dds` scans the drop folder, converts raw-path or JSON payloads back into DDS messages (kind restored from the filename), routes them through the normal DDS handler, and deletes processed files.
- **Scenario**: corporate network blocks UDP: a settings "Open DDS drop folder" shows whether the stamp is being written, confirming the fallback path works.
- **GUI status**: partial entry
- **Suggested entry**: receive path wired; settings "Open DDS drop folder" still missing

### Chooser CLI mode
- **Purpose**: invoked as an external path picker, writes the path and exits; the banner provides confirm/cancel. Not a resident feature, but required for integration scenarios.
- **Scenario**: an installer invokes it to pick a data directory: the banner confirms and the path goes back to the caller. Must be documented in launch-arg docs.
- **GUI status**: partial entry
- **Suggested entry**: launch-arg documentation; banner confirm already exists

### VFS unified Location
- **Purpose**: the same gap as in the navigation section: local/remote are not unified into the `Location` state machine — remote is still a separate overlay.
- **Scenario**: pinning a remote path into the main sidebar "Locations" and sharing history with local: requires turning the stub into the primary navigation model first (see §1).
- **GUI status**: not implemented
- **Suggested entry**: see the navigation table; the module is still a stub

---

## 8. Config and theme

### Show hidden / dirs-first / sort field / reverse
- **Purpose**: core mgr list behavior: dot-file visibility, directories on top, sort by name/size/time and reversal. The settings "Advanced · yazi.toml" button group covers it — the everyday main switches.
- **Scenario**: working with `.gitignore` and dir structure: enable show-hidden + dirs-first + sort-by-mtime via the buttons in the advanced settings area.
- **GUI status**: full entry
- **Suggested entry**: settings "Advanced · yazi.toml" button group

### linemode cycle (none/size/mtime/permissions/owner/all)
- **Purpose**: appends size/mtime/permissions/owner info to list rows — a lightweight details column. Settings can cycle it, but with no toolbar or column-header menu, switching is costly.
- **Scenario**: checking whether a deployment package is current: switch to mtime/size via a column header or toolbar to see dates and sizes at a glance instead of opening each file's properties.
- **GUI status**: partial entry
- **Suggested entry**: settings cycle button exists; missing toolbar and column-header menu

### `sort_sensitive`
- **Purpose**: controls case-sensitive sorting — affects readable ordering in directories mixing `A`/`a`.
- **Scenario**: a directory shared between Windows and Linux with mixed-case files: toggle `sort_sensitive` in settings so the order matches the team's convention.
- **GUI status**: full entry
- **Suggested entry**: settings "Advanced · yazi.toml" toggle (synced to every pane)

### `scrolloff`
- **Purpose**: keeps margin lines between the cursor and list edges — fewer "cursor hugging the edge with no context" moments during keyboard navigation.
- **Scenario**: quickly walking a long list by keyboard: set `scrolloff` to 3 so the cursor always keeps three lines of context.
- **GUI status**: full entry
- **Suggested entry**: settings "Advanced · yazi.toml" stepper (applied on every selection move, including find jumps and tree navigation)

### `mouse_events`
- **Purpose**: configures which mouse behaviors are active (click, wheel, etc.) — reduces conflicts with system gestures and mistaps.
- **Scenario**: touchpad mistaps keep jumping the selection: disable part of `mouse_events` in settings.
- **GUI status**: partial entry
- **Suggested entry**: settings toggle gates row click/double-click on both list and tree; scrolling stays handled by the virtualized list (scroll sub-token not split out)

### `title_format`
- **Purpose**: custom window-title template (may include cwd) — distinguishes instances in the taskbar with multiple windows.
- **Scenario**: two side-by-side windows on production vs local: include a short path name in the title template so the taskbar stops showing the same app name twice.
- **GUI status**: full entry
- **Suggested entry**: settings "Advanced · yazi.toml" text input (`{cwd}` / `{app}` / `{name}` substitutions, applied live)

### `theme_flavor_dark` / `light`
- **Purpose**: hooks the `theme.toml` dark/light flavors — a different layer from the in-app theme switch. Today only the app theme is switchable; Yazi flavors can't be picked.
- **Scenario**: you want a community flavor's icon/list colors: the settings "Advanced · yazi.toml" dark/light flavor inputs write back to `theme.toml`'s `[flavor]` section.
- **GUI status**: full entry
- **Suggested entry**: settings "Advanced · yazi.toml" flavor inputs + `write_user_theme_flavors` section-level persistence

### Opener rules (`OpenerRule` / `open_with_opener_or_system`)
- **Purpose**: picks the external command per extension; the open path is wired, but there's no settings-page rule editor — editing rules still means hand-writing toml.
- **Scenario**: `.md` should open in a specific editor, `.pdf` in a reader: add a row (extension + command) in a settings rule table; double-click then goes through the opener.
- **GUI status**: partial entry
- **Suggested entry**: used at open time; missing a settings rule editor

### Writing user mgr overrides (`write_user_mgr_overrides`)
- **Purpose**: persists mgr options changed in settings into the AppData yazi overrides so they survive restarts. Written automatically alongside settings buttons — closed loop.
- **Scenario**: after changing dirs-first and sorting: restart the app and the order holds — the override was written.
- **GUI status**: full entry
- **Suggested entry**: written automatically with settings buttons

---

## 9. Miscellaneous

### Task overlay (Ctrl+Shift+T)
- **Purpose**: watch background tasks (copy, remote transfer, etc.) progress and status — no dead-looking UI during big operations. The status-bar stopwatch already enters it; could further mark yazi-tasks alignment.
- **Scenario**: uploading a big directory over SFTP: click the status-bar stopwatch or Ctrl+Shift+T for the task list, confirm completion before closing.
- **GUI status**: partial entry
- **Suggested entry**: status-bar stopwatch button exists; could mark yazi-tasks alignment

### Dangerous confirmation (`ConfirmDangerYes/No`)
- **Purpose**: confirmation popups for high-risk delete/overwrite actions — prevents accidents. The dialog path is complete.
- **Scenario**: emptying the Recycle Bin or batch delete: confirm yes/no, then execute.
- **GUI status**: full entry
- **Suggested entry**: dialogs

### Undo/redo file operations
- **Purpose**: undo/redo on the local edit stack — lowers batch-tidying risk (not pure upstream yazi, but related to the yank flow). Toolbar already has it.
- **Scenario**: pasted into the wrong directory: toolbar undo reverts it immediately.
- **GUI status**: full entry
- **Suggested entry**: toolbar (not pure yazi, but related to the yank flow)

### Full upstream yazi (scheduler/Lua/plugins)
- **Purpose**: long-term items in the compatibility matrix (scheduler, Lua, plugin ecosystem). This tree has no complete upstream clone — it cannot be promised as an implemented capability.
- **Scenario**: someone asks "can I install yazi plugins?": point them at `OwlCommander/docs/yazi-compatibility.md`, explaining the current state is derived modules, not full upstream.
- **GUI status**: not implemented
- **Suggested entry**: see `OwlCommander/docs/yazi-compatibility.md`; no complete clone in this tree

---

## 10. Capabilities with fairly complete GUI entries (summary, not gaps)

Visible on the toolbar: back/forward/up/refresh/undo-redo/copy-cut-paste/delete/rename/open/select-all/new-file-and-folder/symlink-and-hardlink/recycle-bin-and-empty/copy-full-path/relative-symlink/bulk-create/extract/quick-look/help/remote.
Settings advanced area: hidden items, dirs-first, sort, linemode, reload config.
Command palette: every action in `yazi_palette::builtin_palette_items` dispatches through `run_palette_action`.

---

## 11. Stub / hollow modules

| Module | Verdict | Notes |
|---|---|---|
| `yazi_vfs.rs` | stub-only | only `Location` enum + `ListingError` + `probe_local`; `Location::Remote` is not the primary navigation state machine |
| `yazi_dds.rs` | functional, no product entry | Hub can start/poll; `emit_dds_refresh` has no UI and no other callers |
| `yazi_chooser.rs` | CLI-only | complete implementation but not a resident GUI feature |
| `yazi_ops` recycle pair | bypassed | `recycle_path`/`restore_from_trash` not called directly in main (a local wrapper is used) |
| `yazi_remote::{test_connect,sftp_batch,update_bookmark}` | unwired | APIs exist; main has no references or exposed buttons |

---

## 12. Statistics

| Category | Gap rows (incl. partial entries) |
|---|---|
| Navigation & browsing | 10 |
| Selection & batch ops | 9 |
| Search & filter | 4 |
| Preview | 5 |
| Tabs/multi-pane | 5 |
| Shortcuts & palette | 6 |
| Remote/VFS/DDS | 10 |
| Config & theme | 9 |
| Misc | 4 |
| **Total (feature rows)** | **62** |
| Of which "code, no entry" | ~22 |
| Of which "partial entry" | ~28 |
| Of which "not implemented/stub" | ~4 (VFS unification, upstream Lua/scheduler, etc.) |

Primary evidence files: `src/yazi_*.rs`, `src/main.rs` (toolbar ~12433+, `run_palette_action`, DDS/Spotter/Chooser), the settings overlay's "Advanced · yazi.toml" section.

Structure note: §1–§9 rewrote each capability as a "purpose / scenario / GUI status / suggested entry" section; the item count matches the original table (62) — no categories removed, no list shrinkage.
