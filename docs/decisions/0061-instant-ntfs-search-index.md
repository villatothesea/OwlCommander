# 0061: Instant NTFS Multi-Drive Search Index

## Status

Accepted (Track B, priority 1). Implemented in
`app/crates/owl-bridge/src/ntfs_index.rs`, wired through
`app/crates/owl-bridge/src/server.rs`, and surfaced in the `app-nsh` Search
overlay. No version bump; no manifest, lockfile, vendor or upstream change.

## Context

`search.run` (name mode) walks the requested roots with `ignore`'s parallel
walker on every query. A whole-drive name search therefore costs seconds to
minutes and is repeated for every keystroke-debounced query. Track B asks for
Everything-class "instant" name search across all local fixed drives while
respecting the repository's boundaries:

* the bridge is the only backend; the UI never touches the filesystem;
* the frozen dependency baseline (`Cargo.lock`, `.cargo/vendor`,
  `UPSTREAM_LOCK.json`) must not move;
* a typical Windows user is **not elevated**, so raw volume access
  (`\\.\C:`) fails with `ERROR_ACCESS_DENIED`.

## Decision

### 1. A read-only index service inside `owl-bridge`

A new module `ntfs_index` owns a `SearchIndexService` held by `Bridge`. It is
strictly **read-only** with respect to the indexed volumes: it never opens a
file for write, never routes through `BridgeDispatcher`, and is therefore not
subject to the `Intent → OperationPlan → OperationDispatcher` write rule. The
only files it writes are its own cache files under
`%LOCALAPPDATA%\OwlCommander\search-index-v1\` (a private cache, like the icon
cache of decision 0060), always via write-to-temp + rename.

Layering is unchanged: the module depends on `std`, `windows` (already
enabled features only), `serde_json`, `crc32fast` and `regex`, all present in
`owl-bridge`'s manifest. It exposes no GPUI/NSH types.

### 2. Two index sources, one compact format

Per indexed root (a fixed drive such as `C:\`, or an explicit folder scope):

| Source | When | How | Incremental |
| --- | --- | --- | --- |
| `mft-usn` | `CreateFileW("\\.\X:")` succeeds and the volume is NTFS | `FSCTL_QUERY_USN_JOURNAL`, then `FSCTL_ENUM_USN_DATA` over the MFT; parent FRN → child reconstruction | `FSCTL_READ_USN_JOURNAL` from the stored `NextUsn` on each query tick (create/delete/rename) |
| `fast-scan` | volume handle denied (standard non-admin), non-NTFS fixed drive, or folder scope | multi-threaded parallel directory traversal (std threads + shared work queue, `FindFirst/NextFile` metadata, no per-file `stat`) | pane `fs.watch` change events re-reconcile the changed folder; stale (> 30 min) volumes rebuild in the background |

The fallback is never silent: the per-volume status carries `mode`,
`fallbackReason` (e.g. `volume handle denied (not elevated)`) and the count of
directories that could not be read.

The `FSCTL_*` request/record layouts (`MFT_ENUM_DATA_V0`,
`USN_JOURNAL_DATA_V0`, `READ_USN_JOURNAL_DATA_V0`, `USN_RECORD_V2`) are
declared locally (`#[repr(C)]` inputs, safe little-endian parsing of output
buffers) because the frozen `windows = 0.61.3` feature set does not enable
`Win32_System_Ioctl`. `DeviceIoControl`/`CreateFileW` come from the already
enabled `Win32_System_IO` and `Win32_Storage_FileSystem` features. Turning on
an extra feature was rejected to keep the manifest untouched.

Fast-scan skips the same tool directories as the walker search
(`node_modules`, `.git`, `target`, `$recycle.bin`, …) and does not descend into
reparse points. MFT enumeration indexes every record; it has no size/mtime, so
those are fetched lazily for the bounded top-N hits only (and on demand when a
size/modified filter is active).

### 3. Compact in-memory structure

* one UTF-8 byte arena holding each name once, plus its Unicode lowercase
  fold only when it differs (CJK names are stored once);
* a 20-byte record per entry: `name_off`, `fold_off`, `parent`, `name_len`,
  `fold_len`, `flags` (`dir`, `hidden`, `deleted`, `meta-known`);
* side columns `size`, `mtime` (unix s) and, for `mft-usn` volumes, `frn`.

Paths are never stored; they are reconstructed from the parent chain for the
returned hits only. Renames append to the arena (old bytes become garbage
reclaimed at the next rebuild/save); deletes set a tombstone flag.

Queries split the record array into chunks scanned on scoped threads:
whitespace-separated tokens must all occur in the folded name (any order;
CJK/Unicode aware), optional regex, extension, file/folder, size and modified
filters, and scope-descendant checks via the parent chain. A shared hit
counter gives a bounded top-N with early exit and the `AtomicBool` cancel flag
is polled per 4 096 records. Hits are ranked exact > prefix > substring,
then shorter name.

### 4. Persistence

One binary file per root, `idx-<crc32(lowercase root)>.bin`: magic
`OWLIDX01`, version, root, source mode, USN journal id / next USN, build
timestamp, scan duration, then the raw little-endian columns and arena, and a
trailing CRC-32 of everything before it. Any mismatch (magic, version, CRC,
truncation) discards the file and the root is reported as not indexed.
Persisted indexes load lazily on the first `search.*` request.

### 5. RPC and events

* `search.index_status` → `{ state, mode, entries, lastScanMs, volumes[],
  indexDir, building, progress }`.
* `search.reindex { roots?, taskId? }` → starts a background rebuild (all
  local fixed drives by default) and returns immediately; cancellable through
  `task.cancel` with the returned `taskId`.
* `search.run` (name mode, not content/dupes) is answered from the index when
  every requested root is covered by a ready index; the response gains
  `source: "index" | "walk"`, `elapsedMs` and `indexMode`. Otherwise the
  existing walker path runs unchanged.
* Events: `search.index_progress` (throttled, ~4/s) and `search.index_status`
  on each state change.

### 6. UI

The Search overlay shows an index strip: badge (`MFT+USN`, `Fast Scan`,
`Indexing…`, `Not indexed`), indexed entry count, last scan duration, last
query latency in ms with its source, and a `Rebuild Index` button. In mock
mode (`nsh test`, web demo) `MockFs` provides a deterministic index status so
both transports render the same strip.

## Consequences

* Name searches over indexed drives return in milliseconds; content and
  duplicate searches are unaffected.
* Non-elevated users get a background fast-scan index on first use; it is
  kept warm by watch events and periodic background rebuilds rather than by
  the USN journal.
* The index cache can grow to roughly 40–60 bytes per entry on disk; it is a
  disposable cache and may be deleted at any time.

## Verification

Automated (see the `ntfs_index` unit tests):

* 1 000 000 synthetic records: multi-token query latency asserted
  `< 270 ms` and printed.
* binary save/load round trip, including CRC corruption rejection.
* multi-token, CJK, extension filter, cancellation and the non-elevated
  fallback on a real temporary directory tree.
* USN record parsing and journal application (create/rename/delete) on
  synthetic buffers.

Manual Windows validation of the elevated `mft-usn` path has **not** been
performed in this change; the non-elevated `\\.\X:` → `ERROR_ACCESS_DENIED`
fallback is exercised by the tests on the development machine
(Windows 11 Home China `10.0.26300`, non-elevated shell).

## Addendum (2026-12-04): auto-warm, `$MFT` builds and the content engine

Users reported search as slower than Everything and Windows Search, and
content search as slower still. Three causes: the index was only built on an
explicit *Rebuild Index* (or once, for every fixed drive, when empty), so
most searches fell back to the walk; elevated builds used
`FSCTL_ENUM_USN_DATA`, which returns names only, so every size/date filter
needed a deferred `stat`; and content search opened every file (binaries
included), called `metadata()` first and lower-cased every line.

### Auto-warm (non-blocking, low priority)

* `SearchIndexService::warm(roots)` builds any root not covered by an
  existing index on a background thread in `THREAD_MODE_BACKGROUND_BEGIN`
  (low CPU and I/O priority; fast-scan workers inherit it). If the drive's
  `$MFT` is readable (directly, or through the elevated worker's donated
  handle), the whole drive is indexed; otherwise just the requested folder
  is fast-scanned. Each target is attempted once per session; a wider index
  replaces folder indexes it fully contains.
* Triggers: `Bridge::start` (`boot_warm`: after ~1.5 s, catch up the USN
  journal of loaded `mft-usn` indexes and warm MFT-readable fixed drives
  only); every `search.run` answered by the walk (the response carries
  `warming: true`); the new `search.warm { roots }` RPC, which the Search
  overlay calls with the active pane's folder when it opens. That call
  replaces the old "empty index → rebuild every fixed drive" kick.
* An explicit `search.reindex` pre-empts a running warm-up.
  `Bridge::shutdown()` calls `SearchIndexService::shutdown()`, which cancels
  the running build, refuses new ones and joins every service thread.
* `OWL_SEARCH_AUTO_INDEX=0|false|off|no` disables warm-up and `1|true|on|yes`
  forces it on. Unit tests default to off, so they stay deterministic. Mock
  mode (`nsh test`, web demo) never calls the bridge.

### `$MFT` index builds and handle donation

* Drive builds first use the decision 0064 raw reader
  (`FSCTL_GET_NTFS_VOLUME_DATA` + sequential `$MFT` read). The index keeps
  reparse-point and offline names, which the disk scanner skips. Every
  record now carries real size, `$STANDARD_INFORMATION` last-write time
  (`FLAG_META`), hidden flag and `record | seq << 48` FRN, so size/date
  filters never `stat`. If the raw read fails, `FSCTL_ENUM_USN_DATA` is the
  fallback (the reason is recorded); if the volume is denied, fast scan.
* The bridge registers its `ElevationBroker` as the index's `VolumeDonor`.
  When the user has started the elevated worker (Disk Scanner, or the new
  *Elevate / MFT Index* strip button: UAC, then a rebuild of the fixed
  drives), builds and USN ticks use the donated read-only handle. Neither a
  search nor a warm-up ever prompts for elevation.
* `VolumeIndex::find_path` caches resolved scopes (up to 4096 entries). A
  cached entry is checked on every use (alive, same reconstructed path), so
  renames and deletes cannot return a stale entry. That keeps per-keystroke
  scope resolution off the O(n) scan on 1M+ entry volumes.

### Content engine (`content_search.rs`)

* Known binary extensions are rejected by name before any `open` or `stat`,
  unless the user's extension filter names them.
* Each file is opened once (`FILE_FLAG_SEQUENTIAL_SCAN`). A 64 KiB head is
  read first, and a NUL in the first 4 KiB ends that file as binary. Reading
  stops at 4 MiB, so large text files are searched by prefix where they used
  to be skipped above 2 MiB. Each worker reuses its own buffers.
* UTF-16 LE/BE files with a BOM are decoded; a UTF-8 BOM is stripped. One
  `regex::bytes` search runs over the raw bytes (escaped literal for plain
  queries, Unicode case folding, `multi_line` + `crlf`). The line number and
  the `L{n}: {trimmed line}` excerpt (clipped around the match to ~300
  bytes) are computed only for the match.
* `metadata()` comes from the open handle: up front only when a size or date
  filter is set, otherwise after a hit.
* When every root is covered by the index,
  `SearchIndexService::content_candidates` returns the indexed files under
  the scope. It applies the walk's rules (`SKIP_DIRS`, and `Windows` unless
  the scope is inside it) through a memoised per-directory state, plus the
  name filter and, for `FLAG_META` entries, the size/date filters. A worker
  pool claims 64 paths at a time. `search.run` reports `source: "index"` and
  `candidates`; otherwise the parallel walk runs the same engine.

### Measurements

Measured on Windows 11 Home China `10.0.26300`, Intel Core Ultra X9 388H (16
logical CPUs), 63 GB RAM, NVMe, non-elevated shell, real-time antivirus on.
Tree: this checkout (`DuckCommander`, ~106k index entries; `target/`, `.git`
and other `SKIP_DIRS` excluded). Release build, warm OS cache unless noted;
the benches are the `#[ignore]` tests `bench_content_search_checkout` and
`bench_indexed_search_checkout`.

| Query | Before | After |
| --- | --- | --- |
| Content `FSCTL_GET_NTFS_VOLUME_DATA` (walk) | 1 565–1 898 ms (78 s cold first run) | 1 199–1 665 ms |
| Content, no-match token (walk) | 1 721–1 810 ms | 1 356–1 478 ms |
| Content over 74 327 index candidates | — | 1 499–1 678 ms |
| Name query, walk | 381–463 ms | unchanged (fallback only) |
| Name query, index (after warm-up) | — | 1.0–1.9 ms |
| Folder warm-up (fast scan, 106 014 entries) | — | 0.77–2.8 s, once, background |

Content search over ~74k eligible text files (≈1.75 GB, mostly vendored Rust
sources) is now bound by per-file `CreateFile`/`CloseHandle` cost under the
antivirus filter (measured at ~3 s for opens alone at 12 threads). The regex
pass runs at ~6 GB/s and is no longer a factor. Matching Windows Search on
content would need a persistent content index (a trigram store or similar).
That is out of scope here and would need its own decision. The cold first
run should gain the most, because binaries are no longer read and NUL-sniffed
files stop after 64 KiB. It was **not** re-measured cold: the OS cache could
not be flushed reproducibly on this machine.

Automated: `content_search` tests cover binary skip with no false hits
(extension, and NUL with a text extension), ASCII/CJK/UTF-16 matches with
line numbers, case sensitivity, regex including CRLF `$`, size/extension
filters, wildcard listing, budget/cancel and line clipping. `ntfs_index`
tests cover the raw-`$MFT` snapshot index (sizes, mtime, reparse names, hard
links, filters answered without `stat`), `find_path` cache invalidation,
index content candidates following the walk rules, the
`OWL_SEARCH_AUTO_INDEX` parser, folder warm-up (covered / remote / disabled /
subsumed child) and prompt cancellation on shutdown.

Manual validation of the elevated or donated-handle `$MFT` index build has
**not** been performed; on this non-elevated machine the denied path, with
and without a failing donor, is what the tests exercise.
