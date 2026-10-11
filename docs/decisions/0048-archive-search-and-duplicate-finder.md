# 0048 — Archive search and duplicate-file finder

## Status

Accepted.

## Context

Total Commander's Find Files has two capabilities the search popup lacked:

- **"Search in archives"** — filename *and* content searches descend into
  `.zip` files; members are reported as `zip\inner\path` hits.
- **Duplicate file finder** — the Advanced tab groups candidates by
  "same name / same size / same contents" checkboxes.

## Decision

### Archive search

- A new `archives` flag on `ContentQuery` (UI chip, off by default). In
  content mode the parallel walker treats `.zip` files as containers:
  the central directory is parsed in-process (`zip_members`, already used
  for Office extraction), each member is filtered by the same
  `ext:`/`name:` rules applied to the inner path, and text-plausible
  members ≤ 8 MiB uncompressed are inflated (stored + raw deflate) and
  matched like regular files. Binary members and huge members are
  skipped.
- Name mode gets a dedicated `search_archive_names` walker pass that runs
  in parallel with the MFT-index query — the index cannot see archive
  members, and enumerating zips is cheap (central directory only, no
  decompression). Results merge into the same list.
- Hits are addressed as `archive://<zip>!/<inner>` — the URL form the
  archive provider already navigates. Activating a member hit opens the
  archive pane at the member's inner directory.

### Duplicate finder

- New `yazi_dupes` engine: collect files → bucket by cheap keys
  (name, size, or both) → only inside surviving multi-file groups, hash
  contents with the streaming `yazi_hash` (MD5, 1 MiB chunks, cancel per
  chunk). Hashing never runs on singletons.
- Criteria are the same three checkboxes as TC: same name, same size,
  same content (combinable; at least one required). Default: size+content.
- Empty files never count as duplicates. Files above 1 GiB are grouped by
  the cheap keys alone rather than hashed — hashing them is the worst
  case TC users complain about and adds minutes for near-zero signal.
  Unreadable files never merge with readable ones.
- Rows carry a stable group id (1..) displayed as `#n` in the result
  list; scan order keeps group members adjacent.
- Same skip-dir policy as content search (generated/vendor/OS trees) —
  duplicates in `node_modules` are noise, not results.

## Safety

- Archive member extraction is bounded (8 MiB uncompressed per member,
  central-directory-only enumeration for name search) — a hostile or
  corrupt zip can waste bounded time but cannot blow up memory.
- `find_duplicates` streams progress batches, honors the shared cancel
  flag inside every loop and inside `hash_file`, and caps at 500k
  candidates / 5k reported files.
- No new write path — both features are read-only.

## Deliberate gaps vs Total Commander

- `.zip` only — TC also searches RAR/7z/etc. through packer plugins;
  our archive provider is zip-only today.
- No "feed to listbox" / saved search result panel yet.
- TC lets you delete duplicates directly from the result dialog; our
  rows are plain hits (reveal/open work, delete is via the pane after
  reveal).

## Verification

- `cargo +1.98.0 test --locked --offline -p example-dock` — 135 tests,
  including: archive member name search on a synthetic stored zip,
  content match inside a deflated member, the flag being off by default,
  size+content grouping by hash, name-only bucketing, and the
  no-criteria error path.
- `cargo +1.98.0 clippy --locked --offline -p example-dock -- -D warnings`
  — clean.
- Manual Windows validation pending: chip on → name-search a string that
  exists only inside a zip; content-search inside zips; duplicate scan on
  a folder with planted copies (verify group striping and reveal).
