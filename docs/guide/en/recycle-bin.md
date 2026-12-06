# Recycle bin

Deleting a file with `Delete` moves it to the Windows Recycle Bin — nothing
is destroyed silently.

## Open it

- Address bar: type `trash://` and press Enter.
- Toolbar: the **Organize & File Tools** menu → **Recycle Bin**.
- Command palette (`Ctrl+K`) → **Open System Recycle Bin**.

## Inside

The bin lists recycled items with their original locations. From there you
can:

- **Restore** — put an item back where it came from (also in the context
  menu as **Restore from Recycle Bin**).
- **Delete permanently** — really remove it (confirmation required).
- **Empty Bin** — purge everything (confirmation required).

## Notes

- `Shift+Delete` bypasses the bin entirely and always asks first.
- Remote panes (SFTP, FTP, WebDAV) have no recycle bin: deletes there are
  always permanent and confirmed.
