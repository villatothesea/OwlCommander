# 0063: Desktop Remote Providers & `tailcat` Peer Transfer in `owl-bridge`

## Status

Accepted (Track B, priority 3). Ports the provider decisions of
[0052](0052-remote-providers.md) and the peer-transfer decision of
[0054](0054-tailcat-peer-transfer.md) — both written for the GPUI shell —
onto the NSH host's backend, `owl-bridge`. **Desktop only:** the Android
client and desktop ↔ mobile transfer remain explicitly deferred.

No version bump; no manifest, lockfile, vendor or upstream change. Both
features drive external executables (`System32\curl.exe`, `net.exe`,
OpenSSH `sftp`/`scp`, `tailcat.exe`); nothing new is linked.

## Context (audit of `owl-bridge` before this change)

* `remote.rs` spoke **SFTP only** (`sftp://`, `ssh://`) through Windows
  OpenSSH in batch mode; `remote.test` built an SFTP target only.
* There was no FTP/FTPS/FTPES/WebDAV/SMB support and no tailcat code.
* Writes to `sftp://` already went through `BridgeDispatcher` →
  `BridgeVfsExecutor` (permanent delete / rename only), preview downloaded
  through `scp`, and the UI dialog was SFTP-only.

## Decision

### 1. One scheme model, one remote boundary

`remote::RemoteScheme` = `Sftp | Ftp | Ftps | Ftpes | WebDav | WebDavS | Smb`
with name / default port / parse round-trips. `url_scheme` recognises
`sftp://`, `ssh://`, `ftp://`, `ftps://`, `ftpes://`, `webdav://`, `dav://`,
`webdavs://`, `davs://`, `smb://`, `cifs://` and `\\` UNC; `https://` is not a
remote location. `parse_remote_url` / `format_remote_url` round-trip
`{scheme}://user@host[:port]/path`.

The public `remote::{list_remote_dir, download_file, delete_remote,
rename_remote}` keep their signatures and dispatch on the URL scheme, so the
dispatcher, preview and `fs.list` call sites only swap their `sftp://`
prefix test for `remote::is_remote_url`. Remote locations stay opaque
`Location` URLs end to end; the pane provider kind stays `"sftp"` (meaning
"remote") so existing UI branches keep working.

Writes keep the established boundary: **permanent delete and rename of any
remote URL run through `BridgeDispatcher` → `BridgeVfsExecutor`**; remote
deletes are reported as `permanent` (no remote recycle bin) and are never
shown as recycling.

### 2. Transports

* **FTP / FTPS / FTPES / WebDAV(S)**: always `%SystemRoot%\System32\curl.exe`
  (never a PATH lookup — Git-for-Windows curl may shadow it without
  Schannel). FTPS = `ftps://` + `--ssl-reqd` (implicit 990); FTPES = `ftp://`
  + `--ssl-reqd` (explicit AUTH TLS on 21). FTP lists via `MLSD`, falling back
  to `LIST` (Unix `ls -l` and IIS `MM-DD-YY` rows); WebDAV lists with
  `PROPFIND Depth: 1` parsed namespace-agnostically without an XML
  dependency. Delete = `DELE`/`RMD` quote commands or HTTP `DELETE`;
  rename = `RNFR`/`RNTO` or HTTP `MOVE` + `Destination:`.
* **Credentials ride in a per-invocation temporary `-K` config file**
  (`%TEMP%\owl-curl-<pid>-<nonce>.cfg`, `user = "…"` with `\` and `"`
  escaped). Values containing CR/LF/NUL are rejected (config-injection
  guard). The file is removed by an RAII guard as soon as curl exits — also
  on error/panic — so passwords are never on a command line and never
  persisted.
* **SMB**: the share is bound with `WNetAddConnection2W` — the Win32 API
  behind `net use \\host\share` (non-persistent, this logon session) —
  instead of spawning `net.exe`, because `net use` can only take a password
  on its command line. The wide password buffer is zeroed after the call.
  The pane then browses the UNC path through the ordinary local provider, so
  recycle/permanent capability comes from the Windows shell exactly like any
  other folder; `smb://host/share/…` URLs are mapped to UNC. Anonymous /
  current-credentials access (empty user) is allowed for SMB only.
  `remote.disconnect` calls `WNetCancelConnection2W`.
* **SFTP**: unchanged OpenSSH batch transport. For loopback peer sessions
  host-key pinning is disabled (`UserKnownHostsFile=NUL`) because every
  tailcat forward uses a fresh random port and an ephemeral key.

**Passwords are session-only**: `remote.connect` stores them in an
in-process map keyed by `scheme://user@host:port` (`RemoteCredentials`),
`remote.disconnect` drops them, and nothing writes them to bookmarks,
settings, `last-remote`, logs or events. Bookmarks keep
scheme/host/port/user/path/key only.

### 3. tailcat peer transfer (`tailcat.rs`)

* **Discovery**: `tools\tailcat.exe` beside the running exe, then
  `Data\runtime\tailcat.exe`, then `PATH`. A missing binary is reported
  (`tailcat.status` → `available: false` + searched paths); the UI shows a
  disabled state rather than failing. (0054's pinned-hash download is not
  ported in this change; packaging ships `tools\tailcat.exe`.)
* **Share**: `tailcat serve --files=<dir>:ro|:rw files` as a hidden child;
  the `# Server listening with new address: tc…` line yields the share
  address (30 s timeout). Read-only is the default.
* **Connect**: `tailcat forward --bind=127.0.0.1 <tc-addr> 0:22`; the
  `# forwarding 127.0.0.1:PORT ->` line yields the port and the bridge
  returns `sftp://tailcat@127.0.0.1:PORT/` which the UI opens in the other
  pane for side-by-side transfer (`sftp -b` batch + `scp`, no SSH exec).
* **Lifecycle**: every child is a `TailcatProc` killed on `Drop`, on
  `tailcat.share_stop` / `tailcat.disconnect`, and on `Bridge::shutdown()`.
* **Redaction**: `tc…` bearer addresses are replaced by `tc…[redacted]` in
  every error/diagnostic string the bridge produces; the address itself is
  returned only in the RPC result for the user to copy.

### 4. RPCs

`remote.connect`, `remote.disconnect`, `remote.test` (now scheme-aware),
`tailcat.status`, `tailcat.share_start`, `tailcat.share_stop`,
`tailcat.connect`, `tailcat.disconnect`, `tailcat.sessions`, plus
`remote.schemes` (scheme → default port). `respond_guarded` redacts `tc…`
addresses from every error response and panic log.

### 5. UI

The connect dialog gains **Server** and **Peer Transfer** tabs. Server: a
scheme chip row (SFTP, FTP, FTPS, FTPES, WebDAV, WebDAVS, SMB); picking a
scheme swaps the port only while it still holds the previous scheme's
default; the key field shows for SFTP only; the password field for every
other scheme; SMB allows an empty user. Peer: Share Folder (path, Read-Only /
Read-Write, Start/Stop, address + Copy) and Connect to Peer (`tc…` address →
opens the peer in the other pane). Mock mode simulates a deterministic
tailcat so `nsh test` / web-demo exercise the same flow.

## Consequences

* FTP/WebDAV listings and ops cost one curl process per call.
* SMB share bindings live for the Windows logon session until
  `remote.disconnect` deletes them.
* tailcat download/verification (0054) and the `wo` drop-box mode remain
  future work; Android / mobile transfer remains deferred.

## Verification

Automated: scheme detection/parse/format round-trips, FTP MLSD/LIST
(Unix + IIS) and WebDAV multistatus parsers, `-K` config escaping, CR/LF
rejection and deletion of the temp file after the call, System32 curl path,
credential store never serialising passwords, tailcat discovery order,
`tc…` address / forward-port parsing, redaction, and process lifecycle
(child killed on stop and on drop) using a stand-in script. Frontend: scheme
selection with default-port switching and auth controls, peer share /
connect state and layout.

Manual validation against real FTP/WebDAV/SMB servers and a real tailcat
peer has **not** been performed in this change (Windows 11 Home China
`10.0.26300`).
