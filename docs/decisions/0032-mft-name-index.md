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
   paths resolved lazily over the parent chain. USN-journal deltas land in a
   later milestone; until then results are a build-time snapshot.
4. Search results surface as a `search://<needle>` pane tab titled
   搜索结果 — one tab per query, never persisted. Entries are real local
   paths, so open/delete/drag/preview reuse the existing local executor.
   Implemented: `PaneProvider::Search`, `attach_search`/`kick_search_listing`
   (bg thread + gen counter like the remote provider), `navigate_to` and
   `apply_path_no_history` accept `search://`, `persist_session` skips tabs
   holding a `search://` path. Enter in the chrome search box calls
   `CenterShell::add_search_tab`. Row-level ops work on real paths; cwd-level
   ops (paste target, create-in-pane, bulk rename via `is_special`) are
   blocked with a status hint.

## Fallback ladder

index ready → index helper; UAC declined / index still building /
non-NTFS scope → existing fd/rg/walker path. `kick_search_listing` runs
the fallback in-process and labels the backend in the status line.
fd/rg stay embedded until the index path ships.

## Status

Helper + pipe + `search://` provider committed on `search-index-poc`.
Verified: UAC spawn, pipe ACL, `desktop.ini` → 173 hits / 176 ms across
three volumes, unit tests for path resolution/scope/orphans, dev build
launches. Interactive Enter→tab flow pending manual Windows validation.
