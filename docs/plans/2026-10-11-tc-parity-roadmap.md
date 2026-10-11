# Total Commander parity roadmap

Date: 2026-10-11. Supersedes the informal feature-gap list from the
search/indexing review (fsearch-inspired work landed in `cf73bb22` and
`18daa785` on the vendor submodule).

Scope rule: we target the *capabilities* Total Commander users rely on
daily, not its 1990s surface. Anything TC does that a modern Windows
user would not miss (WCX/WFX/WDX/WLX plugin ABI, button bar, BRIEF
view, descript.ion comments) is explicitly out of scope below.

## Already at or past parity — no work needed

Dual/multi panes with tabs (pin/rename/tint/sort/duplicate), session
restore, recycle-bin browse/restore/empty, undo/redo (TC has none),
quick preview, thumbnails, two-way OLE drag, system context menus,
name+content search with saved searches and the guided filter builder,
themes, 8-language switching, portable build, self-update, folder-size
scan, symlinks/hardlinks/junction awareness, bulk rename, copy
conflicts (keep both/overwrite/skip), custom keymap, command palette,
opener rules, flat list, fs watch, zip browse/extract/pack, SFTP.

## Half-done → done (ordered by user value)

| # | Area | Have | Missing for parity |
|---|------|------|--------------------|
| 1 | File ops | background tasks, cancel, conflict dialog | pause/resume; serial queue with reorder; per-file progress + ETA; post-copy verify; resume partial file |
| 2 | Bulk rename | basic rename tool | regex replace, counter `[N]`, date/EXIF fields, saved presets, preview+collision report |
| 3 | Archives | zip read/extract/pack | write into existing zip; pack tar/7z via system tools; AES-encrypted archives |
| 4 | Remote | SFTP pane provider | FTP/FTPS, WebDAV, SMB browsing; saved connection profiles |
| 5 | Search | name+content, ext/size/kind/in/! filters, saved searches | search inside archives; duplicate-file mode |
| 6 | Columns | linemode size/mtime/owner | custom column sets; plugin-style fields (image dims, audio tags) |
| 7 | Elevation | whole-app admin/standard at launch | per-operation UAC (copy/delete into protected dirs) |

## Missing → plan

### P1 — TC's daily drivers, ordered

1. **Directory synchronization** — ✅ shipped (`yazi_sync.rs`,
   decision 0042). Compare engine classifies left-only/right-only/
   newer/conflict/equal with optional byte compare; dialog offers
   both-ways and one-way modes, recursion + show-equal toggles, per-row
   exclusion; execution via `FileOp::CopyList` on the existing
   dispatcher. Remaining gaps vs TC: no delete/mirror mode (deliberate,
   copy-only), no empty-dir pruning, no per-row direction override.
2. **File content compare** — pick two files (or same-name pair across
   panes), text diff + binary diff view.
3. **Op pause/resume + queue** — extends existing task infra; queue
   serializes large copies, pause suspends the current file mid-op.
4. **Advanced bulk rename** — see row 2 above.
5. **Checksums** — CRC32/MD5/SHA-1/SHA-256 compute + `.sfv`/`.md5`
   verify. Pure engine work, no provider changes.
6. **Split/join** — split by size with `.001/.002` convention, join by
   detecting the sequence.

### P2 — breadth

7. FTP/FTPS, WebDAV, SMB — new `Location` providers behind the same
   pane contract as SFTP; connection profile storage.
8. Archive editing — write into existing zip first (delete/rename/add);
   more pack formats via system tar/7z if present.
9. Pattern selection — `Ctrl +` / `Ctrl -` select/deselect by
   wildcard, invert selection. Small, high frequency.
10. Duplicate-file finder — a mode of search (group by size → hash),
    engine pieces already exist.
11. Built-in text viewer/editor — Lister/F4 equivalent; the preview
    pane covers read-only, editing is the gap.
12. File comments — only if a real user asks; descript.ion is legacy.

### P3 — deliberately out of scope

- TC plugin ABIs (WCX/WFX/WDX/WLX) — our provider seam covers the same
  use cases natively; emulating four plugin ABIs is years, not weeks.
- Button bar / user-command toolbar — the command palette + custom
  keymap already cover it.
- Directory-list export/printing, NTFS ADS browsing, encoding
  conversion UI, BRIEF-style views — niche or superseded.

## Search — what landed this round vs. what's left

Done (submodule `18daa785`, `cf73bb22`):

- Content scan: extension allowlist for broad queries (`ext:` opts
  out), generated/vendor/cache dirs skipped, mutool probed once per
  scan, sniff-then-read so binaries cost ~8 KiB not 2 MiB, all walker
  threads.
- Name search: fuzzy subsequence scoring with one-char forgiveness on
  5+-letter terms, `ext:` `size:` `kind:` `in:` `!` filters, ranked
  output; the walker fallback applies the same parsed query.

Left (needs a decision record before starting):

- Persistent content index — trigram postings + bloom filters +
  immutable mmap segments + content dedup, fed by USN Journal deltas
  (fsearch's `content.rs`/`index.rs`/`live.rs` design is
  platform-independent and MIT-licensed). This is the fix for
  "document search takes minutes on a big drive" — the round-one
  improvements cut scan cost, but a real index removes the scan.
- `mtime:` filter for name search — the MFT parser already reads the
  timestamps, they just are not stored in `IndexSlot` yet.
- Search inside archives; duplicate mode (P2 #9/#10 above).
