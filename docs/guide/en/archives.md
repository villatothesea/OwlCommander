# Archives

Double-click a `.zip` (or paste an `archive://` URL) to browse it like a
folder — entries, sizes, and timestamps included.

## Read-only by design

Archive panes cannot accept paste, rename, or delete — the status bar
explains "archives are read-only; extract first". This keeps mutations on a
single, safe executor path.

## Extraction

Use the context menu / toolbar **Extract** to unpack the archive (or a
selection) to a folder. Conflicts go through the normal
skip/overwrite/rename dialog.

## Safe preview of archive entries

Selecting a file inside an archive extracts just that entry into `%TEMP%`
and previews it there — the archive itself is never modified, and the temp
copy is keyed to the archive's stamp so repeated previews are instant.
