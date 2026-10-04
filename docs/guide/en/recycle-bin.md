# Recycle bin

Deleting a file moves it to OwlCommander's app recycle bin (or the Windows
Recycle Bin for shell verbs) — nothing is destroyed silently.

## Open it

- Address bar: type `trash:` and press Enter.
- Toolbar: the trash button.
- Command palette → **Open recycle bin**.

## Inside

The bin lists trashed items with their original locations. From there you
can:

- **Restore** — put an item back where it came from.
- **Delete permanently** — really remove it (confirmation required).
- **Empty recycle bin** — purge everything (confirmation required).

## Notes

- Shift-delete style "permanent delete" verbs bypass the bin entirely and
  always ask first.
- Restores use the same operation queue as copies — conflicts prompt
  normally.
