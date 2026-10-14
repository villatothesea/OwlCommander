# Search

Press **Ctrl+F** to open the name-search popup.

![Search popup](../images/search-en.png)

## How it works

OwlCommander builds an Everything-style index by reading the NTFS `$MFT` in
a separate elevated helper (`OwlCommander.exe --indexer`, one UAC prompt per
session). Queries go over a named pipe and typically return in ~100 ms
across all indexed volumes.

- Type to search; results update live as you type.
- The matched substring is highlighted in each result.
- `↑`/`↓` move the selection, `Enter` opens the item (folders navigate,
  files launch), `Esc` closes the popup.
- Long names never wrap — every row stays one line tall; scroll for more.

## When the index is unavailable

If the helper is still building, you declined the UAC prompt, or a volume is
not NTFS, search falls back to the built-in directory walk automatically —
slower, but still no external tools and no setup needed. The status line shows
which backend answered (`index` vs fallback).

## Content search

The same popup supports searching inside file contents (built-in engine)
for the current folder scope — toggle the mode/scope in the popup controls.

## Limits

- The index covers NTFS fixed drives only; network/removable drives use
  the fallback walker.
- The helper runs elevated so it can read `$MFT`; the GUI itself stays
  medium-integrity so drag-and-drop keeps working.
