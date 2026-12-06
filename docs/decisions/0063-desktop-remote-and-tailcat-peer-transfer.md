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
  pane for side-by-side transfer (`sftp -b` batch, no SSH exec; `scp` was dropped by the field-test
  addendum).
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

## Addendum (2026-12-05): tailcat share lifetime, scope and stable address

Cross-reference: ADR 0079 Addendum B (OwlPeer ships no relay; tailcat stays
the zero-configuration path between two PCs). Owner decisions of 2026-12-05.

### Decision

* **No autostart of any kind.** Nothing starts `tailcat serve` or `forward`
  at boot or at app launch, and nothing resumes a previous session. No OS
  service, scheduled task or Run key is created. A share or a connection
  starts only from an explicit Start / Connect click (or RPC).
* **Read-only by default, read-write only on purpose.** A share is
  `--files=<dir>:ro` unless the user selects Read-Write for that share. The
  choice is never saved and resets to read-only when the share stops.
* **Form defaults only.** The last folder, "Same address", allow-list, peer
  address and role are saved in settings (`tailcatShareDir`,
  `tailcatShareStable`, `tailcatShareAllow`, `tailcatPeerAddress`,
  `tailcatRole`) and only pre-fill the form.
* **Bridge-owned lifetime.** Sessions live in `TailcatManager` inside the
  bridge, not in the dialog: closing and reopening the panel keeps them.
  They end on Stop / Disconnect, on `Bridge::shutdown()`, and when the app
  process ends: every child is assigned to one process-wide Windows job
  object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, whose only handle closes
  with the process, so a crash or a Task Manager kill also kills tailcat. A
  share never outlives OwlCommander.
* **Always-visible state.** While a share runs the status bar shows
  `Sharing <folder> · RO|RW` (tooltip with full path and mode) with a
  one-click **Stop**; the dialog shows the root, the mode, who may connect
  and that closing the dialog keeps the share.
* **Stable address: one saved key per shared folder.** A normal share gets
  a new address per Start from a throwaway key
  (`<app data>\tailcat\ephemeral-<pid>-<id>.private.json`, deleted when the
  share ends, stale ones swept at start-up; never a user's saved tailcat
  `default` key). "Same address" creates once, for that folder,
  `genkey --key=<app data>\tailcat\share-<id>.private.json --region=<code>`
  (see "relay region" below; `<id>` = 16 hex of SHA-256 of the canonical
  lower-cased folder path) and
  serves with it, so the folder keeps its `tc…` address across Starts until
  **New address** (`tailcat.share_new_address {dir}`) deletes that key;
  rotation is refused while that folder's stable share runs.
* **Keys stay in the app data directory**: `Data\tailcat\` for the portable
  edition, `%APPDATA%\OwlCommander\tailcat\` when installed — never
  tailcat's own `%APPDATA%\tailcat\keys`. Key files are credentials.
* **Who may connect.** Optional allow-list: `nodekey:<64 hex>` client keys,
  passed as `serve --allow=k1,k2`; empty means anyone holding the address.
  To make that workable, connections always use this PC's saved client key
  (`genkey --client --key=<app data>\tailcat\client.private.json`, created
  on first use; `forward --key=…`), and **Copy This PC's Key**
  (`tailcat.client_key`, public part only, read from the key file's
  `Public.ServerPublic`) gives the key to send to the sharer. Without an
  allow-list the address is the only credential: the UI says so, and for a
  stable address it is a **standing password** until New address.
* **Address read from `--json`.** `serve --json` prints
  `{"listenAddr":"tc…"}`; the bridge parses only that line and ignores the
  prose `# Server listening …` lines. (`TAILCAT_ADDR_FILE` is the documented
  alternative; `--json` needs no temp file.) `forward` has no JSON mode, so
  its `# forwarding 127.0.0.1:PORT ->` line is still parsed.
* **Known requirement: no proxy variables.** tailcat must be launched with
  `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY` (both cases)
  removed; with them the client times out (observed on the development PC,
  which sets a local HTTP proxy). The bridge removes them from every child;
  `OWL_TAILCAT_KEEP_PROXY=1` keeps them for diagnosis.
* RPCs: `tailcat.status {dir?}` (`stableKey` for that folder,
  `suggestedRegion`, `regions`),
  `tailcat.share_start {dir, readWrite, stable, allow, region}`,
  `tailcat.share_check {dir}`, `tailcat.share_new_address {dir}`,
  `tailcat.client_key`, plus the existing stop / connect / disconnect /
  sessions. Shares report `stable`, `allow`, `region` and `startedAt`; peers
  report `transport` and `dialMs`.

### Evidence (2026-12-05, Windows 11 Home China 10.0.26300)

Format probe with the shipped tailcat v0.7.0 (proxy variables removed, temp
folder, killed after 25 s): `serve --key=new --json` printed
`{"listenAddr":"tc…"}` on stdout and the prose lines on stderr;
`TAILCAT_ADDR_FILE` received the bare address; `genkey --client` wrote a key
whose `Public.ServerPublic` is `nodekey:<64 hex>`; `--allow` is listed by
`serve --help`. No connection between two PCs was made.

Automated: `tailcat::tests` with a stand-in script that records its
arguments — ephemeral `--key=new --json … :ro` by default; prose ignored;
stable share creates its folder's key once (`--fixed-region`), reuses it,
different folders get different keys, `--allow=nodekey:…` passed through,
rotation refused while running and deleting only that folder's key; connect
uses `--key=<client key>` and the public key is read back; bad allow-list
entries refused; children in the kill-on-close job and without proxy
variables. `app-nsh/OwlPeer.test.tsx`: read-only default and reset after
Stop, invalid allow-list refused, "standing password" / "only N keys"
notices, share survives closing the dialog, status-bar Stop, per-folder New
address, Copy This PC's Key. Not exercised by hand: a real two-PC share
with an allow-list, and an app kill with a live share.

### Field test (2026-12-05): two PCs, reported by the owner

The owner ran tailcat v0.7.0 by hand between two Windows PCs (both in
UTC+8) and reported the results below. The implementer did not observe the
two-PC run; the points are taken as given and turned into requirements.

| # | Observation | Requirement and implementation |
|---|---|---|
| 1 | **The DERP region decides everything.** With `--fixed-region` tailcat picked San Francisco (302) and every dial died at its ~10 s cap; with Tokyo (304) the same PCs connected. | Never auto-pick blindly. The share form has a **Relay region** choice (Tokyo / Frankfurt / New York City / San Francisco / Auto). The default is the region nearest this PC by time zone (`suggested_region`: UTC+5 and east → Tokyo, UTC−1…+4 → Frankfurt, UTC−6…−2 → New York, further west → San Francisco), shown pre-selected; only an explicit "Auto (tailcat picks)" uses `--fixed-region`. Every share key, throwaway or saved, is made with `genkey --region=<code>`. The region actually baked into the key (`Public.RegionID`) is reported as the share's `region` and shown in the dialog ("Relay region: Tokyo") and in the status bar (`Sharing <dir> · RO · TOK`). A saved address keeps its region; New address applies the chosen one (the form says so). |
| 2 | **A cold dial takes 13–21 s.** | `connect` has one 30 s budget for the forward's port line **and** the peer's first SSH banner: it dials `127.0.0.1:PORT` repeatedly (the forward drops a connection it could not complete after ~10 s) and returns only once `SSH-` arrives, with `dialMs`. Only after 30 s does it fail, with "The sharing PC did not answer within 30 s … relay region <name>". Pane SFTP on a loopback (tailcat) target uses `ConnectTimeout=30` (6 s for real servers). While connecting, the dialog says the first connection can take 15–30 s and that this is normal. |
| 3 | **DERP throughput is ~28 KB/s.** | The forward runs `--verbose`; a reader thread drains its magicsock log and tracks the path: `now using IP:PORT` = DIRECT, `now using 127.3.3.40:<id>` / `derp route … set to derp-<id>` / `home is now derp-<id>` = DERP + region. Peers report `transport {kind: direct|derp|unknown, region, path}`; the dialog shows `DIRECT <ip:port>` or `DERP relay · <region>` per connection. On connect over DERP the toast says "about 28 KB/s, a 16 MB file takes ~10 min". Before a copy/move to or from a tailcat peer without a direct path, a warning gives the size and an ETA at 28 KB/s (files ≥ 1 MiB or any folder). The UI never calls the link "fast". |
| 4 | **`tailcat cp` delegates to the system `scp` and has no `--timeout`.** | Never used. `TailcatProc::spawn` refuses every subcommand except `serve`, `forward` and `genkey` (`ALLOWED_SUBCOMMANDS`). Transfers use `forward` + the app's own SFTP transport. That transport now runs `%SystemRoot%\System32\OpenSSH\sftp.exe` by absolute path (never a PATH lookup that could find a Git/MSYS build), and downloads use `sftp get`, not `scp`: no code path spawns `scp`. |
| 5 | **Proxy variables break tailcat** (confirmed again). | Unchanged requirement: `HTTP(S)_PROXY`, `ALL_PROXY`, `NO_PROXY` (both cases) are removed from every tailcat child. Scope rule: the app never reads, writes or reloads proxy configuration (system proxy, TUN proxy settings); bypassing a proxy for tailcat is an environment task outside OwlCommander. The app only reports read-only hints in the panel (`tailcat.status` → `diagnostics {proxyEnv, tunProxy}`): proxy environment variables present (names only), an up adapter in the TUN fake-IP range `198.18.0.0/15` or a "direct" path into it (`transport.proxied`) → "Traffic appears proxied", and a share or connection whose relay region is not the one nearest this PC → "far from this PC". |
| 6 | **Key files must never be shared.** | `share_start` refuses a root that contains, or is inside, the app's key folder (`<app data>\tailcat`) or the app data folder itself (canonical, case-insensitive prefix check), before any key is generated. `tailcat.share_check {dir}` scans the root (bounded: 20 000 entries, depth 8, links and junctions not followed) for `*.private.json`, `*.key`, `*.pem`, `*.ppk`, `*.pfx`, `*.p12` and `id_rsa` / `id_dsa` / `id_ecdsa` / `id_ed25519` (not `.pub`); the UI lists what it found and starts only after **Share anyway**. |

Evidence for the implementation (2026-12-05, Windows 11 Home China
10.0.26300, unit/compile gates only, no tailcat network run):

* `tailcat genkey --help` (v0.7.0) lists `--region=<id|code|name>` and
  `--fixed-region`; `forward --help` lists `--verbose`. An earlier local
  probe showed `genkey --region=list` = 301 nyc, 302 sfo, 303 fra, 304 tok,
  `Public.RegionID` in saved keys, and magicsock lines such as
  `home is now derp-304 (tok)` from `forward --verbose`.
* `tailcat::tests` (14 with `remote`/`server`): region parsing and
  time-zone default (UTC+8 → Tokyo); magicsock line parsing and
  DIRECT/DERP switching; warm-up retries two empty connections then accepts
  the banner, rejects a non-SSH answer, and fails a dead port within its
  budget; a stand-in forward whose port only answers on the second dial
  connects and reports DERP Tokyo, and one whose port is dead fails after
  the budget naming the region with nothing kept; `cp`/`ls`/`ssh`/`recv`/
  `send` are refused; the key folder (existing or not yet created) and the
  folders around it are refused while a sibling `keys2` is not; the scan
  finds exactly the three key-like files of a sample tree; ephemeral keys
  are deleted on stop and after a failed start; a saved key keeps Tokyo when
  a later start asks for New York.
* `app-nsh/OwlPeer.test.tsx`: region chips default to Tokyo, a Frankfurt
  share shows "Relay region: Frankfurt" and `· FRA` in the status bar, the
  install folder is refused, a folder with key files waits for Share
  anyway, the connection shows `DERP relay · Tokyo`, and the ETA helper
  gives ~10 min for 16 MB and ~11 min for the 18.4 MB sample.
* `network_hints_name_proxy_variables_and_fake_ip_only` and the
  `tailcatHints` checks in `OwlPeer.test.tsx` cover the read-only hints.
* Not exercised: any real tailcat connection after these changes, and the
  region default on a PC outside UTC+8.

### Follow-up (2026-12-06): real throughput, stalled transfers, panel usability

Owner-reported data point (not observed by the implementer): a real
app-produced `tc…` address in the Tokyo region answered `tailcat ping` in
813 ms, but a bulk download ran at **~2.8 KB/s** (229 376 B in 80 s, with a
20 s stall in the middle) — a tenth of the 28 KB/s recorded earlier.

* **28 KB/s is a best case, not a promise.** Over DERP, large transfers are
  effectively unusable on such a link. The UI now says "~28 KB/s at best,
  2.8 KB/s also measured" and gives the transfer time as a range (for
  16 MB: ~10 min at best, up to ~1.6 h); on connect over DERP it warns that
  large transfers may not finish. Nothing calls the link fast.
* **Upload direction is unverified.** The share in that test was read-only,
  so the earlier "upload stalls at 0 bytes" report could not be retested.
* **Stalled SFTP transfers are aborted, not left hanging.** Every `sftp`
  batch runs under a watchdog: `sftp.exe` moves all data through its own
  pipes (to `ssh.exe` and to the local file), so when its process I/O
  counters (`GetProcessIoCounters`) stop changing for **60 s** the process
  is killed and the operation fails with "SFTP <op> stalled: no data moved
  for 60 s…" (mentioning a slow relay, an unresponsive peer, or a read-only
  share refusing uploads). 60 s is longer than the 30 s connect budget and
  the 20 s stall that recovered. Loopback (tailcat) sessions also send SSH
  keepalives (`ServerAliveInterval=15`, `ServerAliveCountMax=4`), so a peer
  that vanished ends the session after ~60 s.
* **Panel usability.** The share folder field has a native **Choose
  Folder…** button (`shell.pickFolder`: `IFileOpenDialog` with
  `FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM`, run on the OLE STA broker thread,
  owned by the app's foreground window, returns an absolute path or null on
  Cancel); typed paths still work. The app had no folder picker before; this
  is the first one. Every copy action in the panel (Copy Address, Copy This
  PC's Key, Copy Pairing Offer) shows a toast ("Address copied", …) and
  turns its button into "✓ Copied" for ~1.6 s; a failed clipboard write
  shows "Copy failed". The address toast does not repeat the address.

Evidence (2026-12-06, Windows 11 Home China 10.0.26300, unit/compile gates
only): `remote::tests::stalled_child_is_killed_and_a_progressing_one_is_not`
(a child idle for 5 s is killed after 1.5 s; a child writing every ~1 s
under a 2.5 s limit finishes), `sftp_runs_from_system32_openssh_with_a_tailcat_dial_budget`
(keepalive options on loopback); `OwlPeer.test.tsx` (Choose Folder fills the
field, Copy Address / Copy This PC's Key show the toast and the "copied"
state, best/worst-case ETAs). The native dialog itself and a real stalled
upload were not exercised.
