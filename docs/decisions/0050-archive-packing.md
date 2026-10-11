# 0050 — Archive packing (Alt+F5)

## Context

Total Commander's *Files → Pack* (Alt+F5) compresses the selection into a
target archive. OwlCommander could already read/extract archives but could
not create or update them — this was the "archive writing" half-finished
item in the parity plan.

## Decision

- `Alt+F5` opens a Pack dialog bound to the current selection. The default
  destination is the other pane: a **zip opened in the other pane becomes
  an update target** (TC gesture); a directory there gets
  `<first-stem>.zip` with a unique name; a non-zip archive open there gets
  a fresh zip next to it (non-zip archives cannot be merged, so we never
  preselect replacing them).
- Formats: **zip** is written by a native streaming writer in
  `yazi_archive`; **tar / tar.gz / tar.bz2 / tar.xz** are produced by the
  System32 `bsdtar` binary (already the extraction path).
- Zip compression levels: Store / Fast / Normal / Max. A deflated member
  that ends up larger than its input is rewritten as a stored member so
  the archive never grows past the source.
- **Include subdirectories** controls recursive collection for zip
  (`collect_pack_items`) and maps to `bsdtar -n` for tar.
- **Update existing**: for zip it merges — members with a matching inner
  name (case-insensitive) are replaced, all others raw-copied, so nothing
  unrelated is recompressed. For tar it means *replace the file*, since
  tar streams cannot be edited in place. Without the toggle, packing onto
  an existing target is refused.
- **Delete files afterwards** does not delete inside the pack executor.
  On successful pack the sources are re-queued through `TrashBatch`, so
  the move-to-archive path keeps the same recoverable-trash semantics as
  an ordinary delete (undoable).
- Refused up front: empty destination, packing an archive into itself,
  existing target without Update.
- Zip writes go to `dest.tmp` and are `rename`d over the target only
  after `sync_all` — cancel or error leaves no partial archive and never
  touches the existing one. Tar writes go to the destination directly
  (bsdtar owns the file); a cancelled tar child has its partial output
  removed.
- The whole job runs through the serialized `yazi_ops` queue with
  pause/cancel: zip checks per 64 KiB chunk; tar polls the child and
  kills it on cancel (pause gates only before spawn).

## Consequences

- No new dependencies — zip writing reuses the vendored `flate2` +
  `crc32fast`; tar reuses System32 `bsdtar`.
- `.tgz`/`.tbz2`/`.txz` aliases are recognised on both the format chips
  and free-typed destinations.
- Known gaps vs TC: no 7z/rar packer plugins, no encryption, no
  per-member overwrite prompt inside update merges, no volume-split zip,
  tar progress is indeterminate, and packing *from inside* an archive
  pane surfaces a clean error rather than TC's extract-repack flow.
- Not wired: `pack_level` is zip-only (bsdtar uses its defaults).

## Validation

- Focused tests in `yazi_archive`: create round-trip (files + dir
  entries + deflate), update merge (replace/remove/keep + raw-copy),
  store level, cancel leaving neither final nor temp output.
- `cargo +1.98.0 test --locked --offline` — 141 pass.
- `cargo +1.98.0 clippy --locked --offline -- -D warnings` — clean.
- `git diff --check` — clean.

### Manual Windows checklist (pending)

- Alt+F5 → zip each level; open resulting zip in pane; verify contents.
- Pack to tar / tar.gz / tar.bz2 / tar.xz and extract round-trip.
- Update: add a file to an existing zip via other-pane zip and via
  Update toggle; confirm unrelated members survive.
- Cancel a large zip mid-pack → no `.zip` or `.tmp` left.
- Delete-afterwards → sources land in app trash and are undoable.
- Tar "Include subdirectories" off → dir entries without contents.
