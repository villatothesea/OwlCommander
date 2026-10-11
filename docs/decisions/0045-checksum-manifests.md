# 0045: Checksum creation and verification manifests

Date: 2026-10-12
Status: accepted

## Context

Total Commander's *Files → Create/Verify CRC checksums* writes and reads
standard checksum manifests (`.sfv`, `.md5`, `.sha1`, `.sha256`). Bringing
this to parity adds a new write semantic — batch creation of manifest files
— and a new trust question: manifest files are untrusted text that names
paths to hash.

## Decision

### Algorithms and formats

- CRC32 (SFV), MD5, SHA-1, SHA-256, SHA-512, implemented in
  `yazi_hash.rs` over `crc32fast`, `md-5`, `sha1`, `sha2` — all already in
  the frozen lock baseline as transitive dependencies; `example-dock` gained
  direct dependency edges only (recorded via the submodule `Cargo.lock`).
- Create mode writes GNU-style lines (`<hex> *<name>`) for the SHA/MD5
  family and SFV lines (`<name> <crc32>`) for CRC32, matching what `md5sum
  -c` and SFV tools expect.
- Verify mode parses both formats, plus `#`/`;` comment lines and the bare
  `<hex> <name>` (non-binary) GNU variant.

### File naming

- Per-file mode appends the algorithm extension to the **full** source name:
  `x.zip` → `x.zip.md5`. It never replaces the original extension.
- Combined mode writes one `checksums.<ext>` in the common directory.

### Write path

- Manifest bytes are produced on a background thread; the write itself goes
  through the dispatcher as `FileOp::WriteBatch` (one job, per-file
  temp-write-then-rename), so partial failures report per file and panes
  refresh once on completion. No GUI code touches the filesystem.

### Manifest trust boundary

- Entries resolve relative to the manifest's directory only. Entries whose
  canonicalized path escapes that directory (`..`, absolute paths, symlink
  exits) are reported as **Missing**, never hashed — a downloaded
  `checksums.md5` cannot be weaponized into reading arbitrary files.
- Malformed lines (non-hex digest for the algorithm, no filename) are
  skipped; they do not abort the verification.

### UI and concurrency

- One modal covers both modes: create lists the selected files plus
  algorithm/combined chips; verify lists per-entry results
  (✓ ok / ✗ mismatch showing `expected → actual` / ? missing / ! unreadable).
- Hashing runs on a background thread in 1 MiB chunks polling a cancel flag,
  so Esc, the × button, and the backdrop all abort promptly. A generation
  counter discards stale results if a second verification starts before the
  first finishes.

### Known gaps vs Total Commander

- No `.sha3`/`.blake*` formats; TC's extended algorithm list is wider.
- Create mode writes into the files' directory only — TC can also target an
  arbitrary output directory.
- No "verify by double-clicking the manifest" file association.

## Manual validation

Pending — compile/test evidence only (115 unit tests incl. `yazi_hash`
known-digest, GNU/SFV parse, ok/fail/missing/escape rows). Record Windows
runs here once performed.
