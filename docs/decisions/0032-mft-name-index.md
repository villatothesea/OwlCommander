# 0032: Everything-style name index (elevated helper + search:// tabs)

## Context

Recursive search currently shells out to embedded fd.exe/rg.exe (8.9 MB of
the exe). Instant global search — the Everything experience — requires the
NTFS `$MFT`, which is only readable elevated. Elevating the whole GUI would
break drag/drop and shell integration (UIPI), so the index must live in a
separate elevated process.

## Evidence (POC, this machine, Windows 11 x64)

`poc/index-bench` on branch `search-index-poc` reused `win_disk_scan`'s
`$MFT` reader unchanged:

- 2,527,453 entries across C:/D:/E: in 24.6 s sequential (~11 s when drives
  build in parallel), +628 MB working set unoptimized (slot-table design
  targets ~250–350 MB).
- Naive substring queries ~85–270 ms for 2.5 M rows; acceptable for
  keystroke search, with a clear path to <10 ms via n-gram indexing.

## Decision

1. `OwlCommander.exe --indexer` — headless elevated helper (single UAC per
   session via `runas`; GUI stays medium-IL so drag/drop is unaffected).
2. `\\.\pipe\owl-indexer` with SDDL `D:(A;;GA;;;WD)S:(ML;;NW;;;LW)` — a
   default pipe ACL rejects the medium-IL client outright.
   Length-prefixed UTF-8 frames: `S`/`Q`/`X` in, `S`/`H`/`D`/`E` out.
3. Index = per-volume slot vec `(name, name_lower, parent_idx, flags)`;
   paths resolved lazily over the parent chain. USN Journal deltas
   (`FSCTL_READ_USN_JOURNAL`, ~1.5 s poll per volume) fold
   create/delete/rename into `Index::apply_usn` under a `RwLock`;
   verified live: create → hit appears, rename → name follows, delete →
   hit gone, all within one poll interval. Journal-wrap resync realigns
   to the live head (full rebuild is a later milestone).
4. Search results surface as a `search://<needle>` pane appended at the
   right edge of the current workspace — never persisted, one reused
   pane per workspace. There is no chrome search box: Ctrl+F (FocusFind)
   opens/refocuses the pane, its breadcrumb slot hosts a live query
   `Input`, and every keystroke retargets the query via
   `apply_path_no_history` (gen counter drops stale results; search://
   URLs never enter nav history). Matched substrings are highlighted
   in-place via `highlight_keyword_spans`; Enter in the query box blurs
   so row keys act on results again; `escape --search` (CancelSearch)
   closes the pane. Entries are real local paths, so open/delete/drag/
   preview reuse the existing local executor. Implemented:
   `PaneProvider::Search`, `attach_search`/`kick_search_listing` (bg
   thread + gen counter like the remote provider), `navigate_to` and
   `apply_path_no_history` accept `search://`, `persist_session` skips
   `search://` paths, `CenterShell::add_search_pane` splits right of
   `rightmost_leaf_id` then activates the new pane. Row-level ops work
   on real paths; cwd-level ops (paste target, create-in-pane, bulk
   rename via `is_special`) are blocked with a status hint. The right
   dock is hidden by default; `layout-toggle-right` brings it back.

## Fallback ladder

index ready → index helper; UAC declined / index still building /
non-NTFS scope → existing fd/rg/walker path. `kick_search_listing` runs
the fallback in-process and labels the backend in the status line.
fd/rg stay embedded until the index path ships.

Scope: `search://<needle>?root=<dir>` (minimal %-encoding) restricts the
index query to a subtree; Enter in the chrome search box passes the
active pane path when "search current folder" mode is on. While the index is
building the pane waits for Ready (75 s cap) instead of immediately
falling back to the slow whole-volume walker.

## Status

Helper + pipe + `search://` provider + USN deltas + scoped queries
committed on `search-index-poc`. Verified on this machine (Win11 x64):
UAC spawn, pipe ACL, `desktop.ini` → 173 hits / 176 ms across three
volumes, live USN create/rename/delete tracking, unit tests for path
resolution/scope/orphans/USN apply, dev build launches.
Also fixed in passing: user keymap's `i` → forward binding dropped the
`!Input` context and swallowed the letter while renaming.

Follow-up (Ctrl+F popup, this machine, Win11 x64): the popup replaced the
search-pane entry point. Results previously returned to
`search_pop_hits` but rendered nothing — the list used `flex_1` inside a
content-sized popup and collapsed to zero height. Fixed with a
content-based height capped at 320 px, fixed 26 px non-wrapping rows, and
square corners. Manually verified: `tokens` → 1909 hits in 107 ms over
the index backend, rendered with match highlighting.
