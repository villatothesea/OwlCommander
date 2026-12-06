# Search

Press **Ctrl+F** (or the toolbar search button) to open the
**Multi-Function Search** window: names, file contents, filters and
duplicates in one place.

![Search popup](../images/search-en.png)

## Modes and scope

- **Names** — file and folder names (index-backed, see below).
- **Content** — text inside files.
- **Duplicate Files** — files with identical content.

Pick the **Scope**: All Drives, a Drive, the Current Folder, or a Custom
Root. Optional filters narrow by extension, size and modified date, and you
can turn on case-sensitive or regular-expression matching. The query box
also accepts inline filters such as
`contains:text ext:rs,ts size>1mb modified:7d`.

- Press `Enter` to run the search.
- **Feed to Pane** opens the results inside the active pane as a
  `search://` view; **Reveal in Explorer** shows an item in Windows
  Explorer.
- `Esc` closes the window; **Stop** cancels a running search.

## Instant name search (NTFS `$MFT` index)

OwlCommander keeps a compact name index of every local fixed drive. A strip
in the search window shows the index state:

- **MFT+USN** — the drive's NTFS `$MFT` was read directly and is kept
  current from the USN change journal.
- **Fast Scan** — the volume handle was denied (the usual case for a
  standard, non-elevated user) or the drive is not NTFS, so a multi-threaded
  background scan built the index instead.
- **Indexing…** / **Not indexed** — the index is being built or is missing.

The strip also shows the entry count, the last scan duration, the latency of
your last query (and whether the index or a folder walk answered it), and a
**Rebuild Index** button. Name queries over indexed drives return in
milliseconds; scopes not covered by the index fall back to a folder walk
automatically.

The index cache lives in `%LOCALAPPDATA%\OwlCommander\search-index-v1\`; it
is disposable and is rebuilt if deleted.

## Content search progress

Content and duplicate searches show a live progress bar with files checked,
hits found and the elapsed time, plus the file currently being read.

## Bottom-dock search

`Alt+F7` opens the search tab of the bottom dock for a search that stays
beside your panes.
