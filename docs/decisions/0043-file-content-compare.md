# 0043 — File content compare (text diff + binary report + merge)

## Context

Total Commander's File → "Compare by Content" compares two files
line-by-line (text) or byte-by-byte (binary), lets the user copy a
changed block from one side to the other, and save the result. Our sync
overlay needed the same per-row "why is this different" answer, and the
roadmap lists the standalone feature as P1.

## Decision

A new engine module `yazi_diff.rs` plus a modal overlay:

- Text compare reuses `yazi_search::decode_text` (UTF-16 BOM / UTF-8
  BOM / NUL sniffing) so the decoder is shared with content search;
  binary/unreadable files automatically fall back to the binary report.
- The line diff is anchor-based (unique lines anchor, gaps diff
  locally) and **iterative** — an explicit stack replaces recursion so
  pathological inputs cannot overflow. Files with no usable anchors or
  over the size cap fall back to one coarse middle block and are
  flagged `coarse` (shown as a warning in the UI).
- Options mirror TC: ignore case, collapse whitespace, binary toggle,
  diffs-only view with context lines.
- Per-block merge buttons copy the source block over the destination
  in memory; nothing writes until the user presses Save.
- **Save goes through the dispatcher** as a new `FileOp::WriteFile`
  (sibling `.owl-tmp` write + rename), honoring the
  Intent→Plan→Dispatcher→executor rule. The dominant line ending
  (CRLF/LF) of each file is preserved on save.
- **Overwrite guard**: the file's mtime is captured at load; Save is
  refused when the file changed on disk since the compare snapshot —
  the user must Resync first. This is a merge tool, not an editor, so
  silently clobbering external edits is not acceptable.
- Loading and binary compare run on a worker thread with a generation
  counter + cancellation flag, same pattern as directory compare.
- Binary compare reports differing byte ranges (coalesced, capped at
  4096, truncation flagged) and is also selectable manually on
  decodable text files (TC shows both views).

## Consequences

- `yazi_ops.rs` gains `FileOp::WriteFile` — the first op that replaces
  a file's whole content. It stays inside the dispatcher and writes via
  temp+rename; failed writes remove the temp file.
- Merge edits are memory-only until Save; the overlay holds plain
  `Vec<String>` buffers, so merges cost one full re-diff — acceptable
  for text-file sizes (the diff is ms-scale at tens of thousands of
  lines).
- The binary report is read-only; no merge or save in binary mode.
- Remote/archive `Location`s are out of scope: the picker only feeds
  local filesystem paths, same rule as directory sync.

## Verification

- `yazi_diff` unit tests: identical files, insert/delete/change
  alignment, case/whitespace options, repetitive input, block apply,
  binary ranges — 110/111 suite green (1 ignored).
- Clippy `-D warnings`, `cargo fmt`, `git diff --check` clean.

## Manual validation — pending

- Select two text files → Compare contents → diff rows, block nav,
  ←/→ merge, Save left/right writes the merged side.
- A file edited externally after load → Save refused with the
  changed-on-disk message; Resync picks up the new content.
- Binary file vs text file → binary range report, no merge buttons.
- ignore case / ignore spaces / only diffs toggles; CRLF file saves
  back CRLF.
