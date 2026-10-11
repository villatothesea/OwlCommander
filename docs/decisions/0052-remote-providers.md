# 0052 — Remote providers: FTP, FTPS, FTPES, WebDAV(S), SMB

## Context

The remote pane shipped with an OpenSSH-based SFTP MVP only
(`ssh`/`scp`/`sftp`). Total Commander parity needs FTP (plain and
TLS-wrapped), WebDAV and Windows network shares. The pane call sites
(`attach_remote`, `run_remote_op`, `kick_remote_listing`, preview
download, details/breadcrumb URLs) all consume the `yazi_remote`
public surface — so the dispatch boundary is the session itself, not
the UI.

## Decision

- `RemoteSession`, `RemoteBookmark` and `LastRemoteConn` gained a
  `scheme: RemoteScheme` field (`Sftp | Ftp | Ftps | Ftpes | WebDav |
  WebDavS | Smb`, default `Sftp` for backwards-compatible JSON).
  Every public op in `yazi_remote` (`list_remote`, `download_file`,
  `upload_file`, `remote_mkdir`, `remote_rm_file`, `remote_rm_dir`,
  `remote_rename`, `download_preview`, `test_connect`) dispatches on
  `session.scheme`; pane/UI call sites are unchanged.
- **curl-backed schemes** (`ftp`, `ftps`, `ftpes`, `webdav`,
  `webdavs`) live in a new `yazi_curl` module driving the
  **System32 `curl.exe`** explicitly — never PATH lookup, since
  Git-Bash ships its own curl ahead on PATH and a non-Schannel build
  could not do TLS.
  - FTP listing order: `MLSD` (via `-X`, so output still rides the
    data channel — `-Q` quote replies never reach stdout), then a
    plain `LIST` parsed as either Unix `ls -l` or IIS `MM-DD-YY`
    rows, then `NLST` names-only.
  - FTPS uses the `ftps://` wire scheme + `--ssl-reqd` (implicit
    990); FTPES uses `ftp://` + `ssl`/`--ssl-reqd` (explicit AUTH
    TLS on 21).
  - WebDAV lists via `PROPFIND Depth:1` parsed namespace-agnostically
    (`<*:response>`/`<*:href>` local names only — no XML dependency
    added to the frozen baseline); `MKCOL`, `DELETE`, `MOVE` +
    `Destination:` cover mkdir/rm/rename; download/upload are
    `GET`/`PUT`.
  - **Credentials ride in a per-call temp `-K` config file**
    (`user`/`ssl` lines), never on the command line, and are deleted
    after each invocation. Passwords stay session-only — bookmarks
    and `last-remote.json` persist scheme/host/port/user/key/cwd but
    never the password (unchanged rule from 0028).
- **SMB** uses `net use \\host\share` to bind credentials, then plain
  UNC filesystem access (`\\host\share\path` built from the POSIX
  `host` + `cwd` convention: `cwd=/share/sub` → `\\host\share\sub`).
  `list_remote` retries once through `smb_connect` when the first
  read fails so a fresh session gets its mapping before erroring.
  SMB supports anonymous access (empty user allowed) where the other
  schemes require a user. `\\server\share` typed in a path bar and
  `smb://server/share` normalize identically.
- URL surface: `yazi_remote::url_scheme`/`parse_remote_url` recognize
  `sftp://`, `ssh://`, `ftp://`, `ftps://`, `ftpes://`, `webdav://`,
  `dav://`, `webdavs://`, `davs://`, `smb://`, `cifs://` and `\\` UNC.
  Display URLs render with the real scheme
  (`{scheme}://user@host:port/cwd`); `yazi_cli::parse_sftp_url` was
  removed as superseded.
- The connect dialog gained a **Type** chip row over the seven
  schemes; picking a scheme swaps the port to that scheme's default
  only while it still carries the previous default (an explicit port
  is kept). The Key/Pass auth toggle shows only for SFTP — every
  other scheme is password-based, so the password input is forced
  for them and `key_path` is cleared on sync.

## Consequences

- Remote writes for the new schemes run through the remote async-op
  helper (same as SFTP), not the local `FileOp` dispatcher — remote
  locations are not undoable/recyclable by design and this keeps the
  established remote-write boundary.
- `sftp_batch` errors clearly on non-SFTP sessions rather than
  silently misrouting.
- Provider gaps vs TC/known limits:
  - No FTPS data-channel (`PROT P`) knob — `--ssl-reqd` covers
    control+data on servers that honor it; servers requiring an
    explicit PROT may reject.
  - MLSD→LIST→NLST degradation means name-only fallback loses
    dir/size info (dirs show as files until entered).
  - WebDAV parser is deliberately minimal (href/collection/length/
    last-modified); locks, quota props and chunked propstat variants
    are ignored.
  - SMB share *enumeration* (`net view`) is not offered — the user
    must know the share name. `net use` persists credentials for the
    Windows logon session until `net use \\host\share /delete`.
  - Remote delete remains direct delete (no remote recycle bin), as
    with SFTP.
- Manual validation checklist (Windows 11 host, System32 curl
  8.21.0): connect dialog → ftpes:// vsftpd host list/enter/download/
  upload/mkdir/rename/delete; webdavs:// NAS PROPFIND browsing +
  PUT; `\\server\share` typed into path bar browses via net use;
  stale-credential rejection surfaces `net use` error text.

## Tests

- `yazi_remote`: `url_scheme` detection for all prefixes incl. `\\`
  and the `https://` negative; `parse_remote_url` for ftp/webdavs/
  smb:// + `\\server\share\sub` with default ports; scheme
  name/port/from_str round-trips.
- `yazi_curl`: percent encode/decode roundtrip, `url_path` segment
  encoding, `url_for` wire URL, `parse_mlsd` (dir/file/cdir skip),
  `parse_ftp_listing` (Unix `ls -l`, IIS DOS rows, mixed MLSD),
  `parse_multistatus` (self-elem skip, collection flag, decoded
  href names), `tag_text` prefixed/prefix-less/entity decode.
