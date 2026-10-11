# 0046: File split/combine (.001 parts, .crc sidecar)

Date: 2026-10-12
Status: accepted

## Context

Total Commander's *Files → Split File* and *Files → Combine Files* break a
file into numbered parts (`name.ext.001`, `.002`, …) for size-limited
transport and rejoin them later. The new write semantics: splitting one
file into many outputs inside a target directory, and joining parts into
an existing-directory target.

## Decision

### Formats

- Part naming follows the de-facto standard `name.ext.NNN` (3 digits).
- The optional sidecar is the TC-compatible `.crc` format —
  `filename=`/`size=`/`crc32=` INI lines written next to the parts — so
  parts interchange with TC and common `.001` tools. The CRC32 covers the
  **whole** source file and is accumulated in the same single read pass as
  the split (no second pass over multi-GB inputs).

### Safety semantics

- **Combine never overwrites**: if the target exists the op fails before
  creating anything. Split *does* overwrite same-named parts, matching TC
  (re-running a split intentionally refreshes the set).
- A cancelled/failed combine deletes its partial output — a half-joined
  file is indistinguishable from a corrupt one. A cancelled split deletes
  only the in-progress part; finished parts stay so progress is visible
  and inspectable.
- Part discovery stops at the first index gap — combining `a.001` + `a.003`
  silently would produce corrupt output, so a missing `.002` aborts the
  sequence instead.
- CRC verification failure keeps the combined file (user may still want
  it) but reports an error naming both digests.
- Both ops run through the dispatcher in 1 MiB chunks, so pause/resume and
  cancel behave identically to copy jobs; progress reports bytes, not
  parts.

### UI

- Split dialog: source name+size, target directory (other pane when it is
  a local folder — TC's convention — else the source's own folder),
  preset chips (1.44 MB / 100 MB / 650 MB / 700 MB / 4.7 GB) plus free-form
  input (`1024`, `1440k`, `100MB`, `4.7gb`), and a `.crc` toggle.
- Combine: select any `.001` → joins into the other pane (or the parts'
  own folder), verifying the sidecar when present. No dialog — TC's
  single-prompt flow.

### Known gaps vs Total Commander

- No per-part size autodetection from media free space; no "encrypt parts".
- No `.c00`/`_a`-style alternate part naming.
- Combine always verifies when a `.crc` exists (TC makes it a checkbox).

## Manual validation

Pending — compile/test evidence only (121 unit tests incl. split→crc→
combine byte-exact roundtrip and the existing-target refusal). Record
Windows runs here once performed.
