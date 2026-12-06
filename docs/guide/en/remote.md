# Remote & peer transfer

Open the **Remote Connection** dialog from the toolbar **Remote / SFTP**
button, the **+** on the Quick Access **Remote** block, or the command
palette (`Ctrl+K` → **Connect Remote SFTP...**). You can also type a URL
such as `sftp://user@host/path` in a pane's path bar.

## Server connections

The **Server** tab connects a pane to a server. Pick a protocol:

| Protocol | Default port | Sign-in |
|---|---|---|
| SFTP | 22 | Key file via Windows OpenSSH; no password is stored |
| FTP / FTPS / FTPES | 21 / 990 / 21 | User + password |
| WebDAV / WebDAVS | 80 / 443 | User + password |
| SMB | 445 | User + password, or empty user for guest / current Windows credentials |

- Picking a protocol fills in its default port.
- **Test Connection** checks the server before you connect.
- **Saved bookmarks** re-open a connection with one click. Bookmarks keep
  the protocol, host, port, user, path and key — never the password.
- Passwords stay in memory for the current session only.

What works in a remote pane:

- Browse remote folders and preview remote files.
- Rename and delete on the server. Deletes are always permanent (servers
  have no recycle bin) and ask first.
- SMB shares open as ordinary Windows UNC paths, so every local file
  operation works there.

## Peer transfer (tailcat)

The **Peer Transfer** tab shares folders directly between two OwlCommander
machines — WireGuard-encrypted, no accounts. Open it from the dialog's tab
or straight from the command palette: `Ctrl+K` → **Peer Transfer
(tailcat)...**.

- **Share a folder** — choose the folder and **read-only** (default) or
  **read-write**, then **Start Sharing**. Copy the `tc…` address and send
  it to the other side. Treat the address like a password; stop sharing
  when you are done.
- **Connect to a peer** — paste a `tc…` address and **Connect to Peer**.
  The shared folder opens in the other pane, next to your own files.

Peer transfer needs `tailcat.exe` in the `tools` folder next to
`OwlCommander.exe`; the dialog tells you if it is missing.

## Limits

- Copy and move (paste, or drag between panes) work in both directions between
  local panes and SFTP, FTP/FTPS/FTPES, WebDAV(S), SMB, OwlPeer (`owlpeer://`),
  and tailcat panes, as well as between two remote panes, with task progress
  and cancel. A move deletes the source only after it has fully arrived, and
  remote deletes are never recoverable.
- Android / mobile peers are not supported.
