# 0079: OwlPeer Direct TCP & E2EE WebSocket Relay (`owlpeer://`)

## Status

Accepted — builds a Paseo-style persistent-host, no-SSH peer connection stack
(`owlpeer://`) natively inside `owl-bridge` (in-process via `owl-native` inside
`OwlCommander.exe`, plus headless `owl-bridge --host`), backed by direct LAN /
Tailscale TCP connections and an untrusted Cloudflare Workers + Durable Objects
WebSocket relay (`relay/owl-relay`).

Version remains `0.2.1` until end-to-end validation is complete (no release/tag
bump yet). Existing `sftp://`, `ftp://`, `webdav://`, `smb://`, and `tailcat`
paths remain intact.

## Context

`ADR 0054` and `ADR 0063` added ad-hoc peer sharing via `tailcat`, which:

* requires copying a ~154-character ephemeral `tc…` ticket every session;
* tears down as soon as the sharer stops sharing or closes the dialog; and
* overlays OpenSSH `sftp`/`scp` subprocesses over the loopback port, inheriting
  `PATH` sensitivity (`sftp` lookup) and per-command process startup overhead.

By contrast, a persistent paired host model (matching Paseo's UX) lets two
OwlCommander machines pair once with an Ed25519 identity key, keep permanent
entries in the `REMOTE` dock block with live `Direct` / `Relay` / `Offline`
status, and stream directory listings and large file chunks natively over one
encrypted binary multiplexed connection without any SSH server or subprocess.

## Decision

### 1. Dependencies (offline, already in `Cargo.lock` / `.cargo/vendor`)

`app/crates/owl-bridge/Cargo.toml` adds direct pins matching `Cargo.lock`
exactly so `.cargo/vendor` stays unchanged and `--locked --offline` builds keep
working after offline `cargo +1.98.0 generate-lockfile` and updating
`UPSTREAM_LOCK.json`:

* `tokio = "=1.53.1"` (`net`, `rt`, `rt-multi-thread`, `sync`, `time`, `io-util`;
  **not** `macros`, which would add `tokio-macros` to `Cargo.lock`)
* `ring = "=0.17.14"` (`Ed25519KeyPair`, `X25519` ECDH, `HKDF_SHA256`, `CHACHA20_POLY1305`, `SystemRandom`)
* `rustls = "0.23.45"` (SemVer `^0.23.45`: resolves to locked `0.23.45` in the workspace while allowing `nsh-core`'s `ureq >=0.23.46` during `nsh package`) + `tokio-rustls = "=0.26.5"` + `rustls-native-certs = "=0.8.4"` (standard TLS 1.3 client to Cloudflare Relay `wss://...:443`),
  both with `default-features = false` and the `ring` provider so `aws-lc-rs`
  is never activated.

Implementation check (2026-12-05): `cargo +1.98.0 generate-lockfile --offline`
changed only the `owl-bridge` dependency list in `Cargo.lock` (+5 lines: `ring`,
`rustls`, `rustls-native-certs`, `tokio`, `tokio-rustls`); no package was added,
removed or upgraded, `.cargo/vendor` is untouched, and
`UPSTREAM_LOCK.json.integrity.cargo_lock_sha256` is
`996787d4bd6f8c218293fbb8427ee4fc34f2349d711cc96d2815e9fd66e692b7`.

RFC 6455 WebSocket framing over TLS uses `sha1` + `base64` already in
`owl-bridge/Cargo.toml`.

### 2. Cryptographic Identity, Trust & End-to-End Encryption

* Every OwlCommander installation maintains a persistent Ed25519 identity
  keypair in `<config_dir>/owlpeer-identity.json` (respecting `data_paths`
  portable/per-user rules, ADR 0078).
* `host_id = "owl_" + base64url_nopad(sha256(host_ed25519_pub)[0..12])` (16 URL-safe
  chars after the prefix), byte-for-byte the relay's `deriveHostId`.
* Pairing produces an invite URI:
  `owlpeer://offer?v=1&id=<host_id>&pub=<b64url>&direct=<ip:port,...>&relay=<wss_url>&token=<one_time_secret>&name=<alias>`
* **Both Direct TCP and Relayed streams run the identical E2EE handshake:**
  1. Client sends `ClientHello { client_pub_ed25519, client_eph_x25519, client_nonce, pair_token? }`.
  2. Host verifies `client_pub_ed25519` is in `<config_dir>/owlpeer-authorized.json` OR verifies `pair_token` against an active unconsumed pairing token (in which case it records the client pubkey in `owlpeer-authorized.json`). Unpaired/revoked keys are rejected immediately.
  3. Host responds `ServerHello { host_pub_ed25519, host_eph_x25519, server_nonce, sig }` where `sig` signs the transcript with the host Ed25519 key.
  4. Both sides derive directional 32-byte `ChaCha20-Poly1305` keys (`c2s`, `s2c`) via `HKDF-SHA256` over `(x25519_shared, transcript_hash)`.
  5. Client sends encrypted `ClientAuth { client_sig }` confirming possession of `client_pub_ed25519`.
  6. Every subsequent frame (`ciphertext + 16B Poly1305 tag`) uses strict monotonic 64-bit sequence nonces per direction
     (`nonce = 0u32 ‖ seq_be_u64`, AAD `owlpeer-v1 c2s` / `owlpeer-v1 s2c`).

  Framing: on direct TCP each frame is `[len: u32 **big-endian**][frame]`
  (max 8 MiB); over the relay each frame is exactly one binary WebSocket
  message (`[sid: 8B][frame]` on the host socket). Hello messages are
  plaintext JSON; `ClientAuth` and the host's `ok` are the first sealed frame in
  each direction. The transcript hash covers the protocol label, both static
  keys, both ephemeral keys, both 32-byte nonces and `sha256(pair_token)`; the
  host signs `"owlpeer-host-sig-v1" ‖ th` and the client signs
  `"owlpeer-client-auth-v1" ‖ th`. A host rejects an unknown key *before*
  revealing its ephemeral key. A pairing token is single-use, expires after
  10 minutes, and is consumed only after the client proved key possession.

  Session messages are `[u32 BE header_len][JSON header][binary payload]` with a
  request `id`. Operations: `info`, `list`, `stat`, `read {offset,len}`,
  `hash`, `put_begin` / `put_chunk {h,offset}` / `put_end {size,sha256}` /
  `put_abort`, `mkdir`, `delete {recursive}`, `rename` (never overwrites).
  Uploads land in a hidden `.name.<h>.owlpeer-part` file and are renamed into
  place only after size and SHA-256 match; downloads write a local `.part` file
  and compare the host's SHA-256 before the rename. Clients keep 8 × 256 KiB
  chunk requests in flight; cancellation is checked after every chunk.

The relay edge **cannot** decrypt, inspect, or forge any directory entry, path,
or file byte.

### 3. Transport Selection: Direct-First Race + E2EE Relay Fallback

When connecting to paired host `host_id`:

1. Try all advertised direct endpoints (LAN IPv4 / Tailscale `100.x.x.x` /
   user-configured public IP:port) concurrently with a short connect timeout
   (`1200 ms`) and complete the E2EE handshake. First success wins (`Direct`).
2. If all direct candidates fail or time out, open a TLS WebSocket to
   `wss://<relay>/ws?role=client&hostId=<host_id>` and complete the exact same
   E2EE handshake through the relay room (`Relayed`).
3. Keep an idle connection pool per `host_id` so subsequent listings, previews,
   and transfers reuse the active encrypted session.

### 4. Host Runtime (`OwlHost`) & Headless CLI

* Inside `owl_bridge::Bridge`, `OwlHost` can be started/stopped from the GUI via
  RPC (`peer.host.start`, `peer.host.stop`, `peer.host.status`, `peer.host.offer`,
  `peer.host.revoke`) and optionally auto-started when OwlCommander launches
  (`settings.peerHostAutoStart`, default off).
* Headless servers/PCs without a window can run:
  `owl-bridge.exe --host [--port=19427] [--relay=wss://...|--no-relay] [--share-root=DIR] [--advertise=ip:port,...] [--print-offer]`.
* Advertised direct candidates default to the IPv4 source address of the
  default route and of the Tailscale route (`100.100.100.100`), found with
  connected UDP sockets (no packet is sent). Hosts re-advertise their current
  addresses through `info` on every connect and clients refresh the paired record.
* RPC: `peer.host.{status,start,stop,offer,revoke,autostart}` and
  `peer.paired.{list,pair,connect,disconnect,remove,rename}`. `peer.host.start`
  with the same configuration as the running host is a no-op (the launch
  auto-start and the GUI may race); a different configuration restarts on the
  same port after the old listener has exited.
* Host access respects explicit share scope or full host drives with canonical
  path containment (`..` / invalid segments rejected); remote deletes remain
  permanent (`no undo`), and all client writes still enter through the local
  client's `BridgeDispatcher → ExecutorKind::YaziVfs → remote_transfer`.

### 5. Cloudflare Relay Edge (`relay/owl-relay`)

* Hosted on Cloudflare Workers + SQLite-backed Durable Objects (`new_sqlite_classes`)
  using WebSocket Hibernation (`this.ctx.acceptWebSocket`).
* Host WebSocket registration (`/ws?role=host`) requires a signed Ed25519 proof
  over `owlrelay-register-v1:${hostId}:${ts}` matching `sha256(pub) -> hostId`,
  preventing room hijacking by untrusted third parties.
* The Durable Object assigns each attached client socket an 8-byte session ID
  (`sid`) and forwards opaque binary frames `[sid: 8B][ciphertext...]` to/from
  the host socket without touching plaintext.

### 6. Protocol Integration (`owlpeer://<host_id>/<path>`)

* `RemoteScheme::OwlPeer` (`owlpeer://`) integrates into `remote.rs` and
  `remote_transfer.rs` (`RealTransport`):
  * `/` lists remote drives (`C:\`, `D:\`, ...) or Linux roots.
  * `/D:/Work/...` lists directories, streams chunked uploads/downloads
    (256 KiB binary chunks per message with optional SHA-256 verification and
    cancellation), `mkdir`, `delete`, `rename`, and preview downloads.
  * Same-host moves execute remotely as `rename`; cross-host transfers stage
    locally through `remote_transfer`.
* LeftDock's `REMOTE` section renders paired `OwlPeer` hosts alongside server/archive
  items with `DIRECT` / `RELAY` / `OFFLINE` badges.

## Consequences

* Requires one outbound TLS connection per active host when Relay mode is enabled.
* Cloudflare Workers Free Plan limits (100k DO requests/day, 32 MiB/msg) make
  large multi-GB transfers best suited to `Direct` mode (LAN / Tailscale / port
  forward) while `Relay` covers NAT traversal, browsing, previews, and small/medium
  file transfers.

## Evidence (2026-12-05, Windows 11 Home China 10.0.26300, single PC)

Automated (`cargo +1.98.0 test --locked --offline -p owl-bridge`):

* `owlpeer::crypto` — host id equals the relay derivation (known vector
  `sha256(0^32)` → `owl_Zmh6rfhivXdsj8GL`); relay registration query verifies
  with the Worker's message format; sealed frames reject replay, reorder and
  tampering; identity persists.
* `owlpeer::host` — drive and share-root scopes refuse `..`, `.`, ADS `:`,
  device names, trailing dots/spaces, wildcards and root deletes.
* `owlpeer::tests::direct_tcp_pair_browse_transfer_and_refusals` — real
  loopback TCP: pair with an offer, browse, 1 MiB + 12 345 B chunked upload and
  download with SHA-256, cancellation leaves no partial files, rename (no
  overwrite) and delete, path traversal refused, single-use token, unpaired
  device refused, impostor host key refused, revocation drops the live session.
* `owlpeer::tests::relay_fallback_carries_the_same_e2ee_session` — an
  in-process relay with the `relay/owl-relay` wire contract (signed host
  registration, `client_open` / `client_close`, `[sid][payload]`, ping/pong):
  unreachable direct candidate falls back to `Relayed`, 700 KB round trip,
  `client_close` ends the host session, `503 Host offline` is reported.
* `owlpeer::tests::dispatcher_copies_and_moves_through_owlpeer` —
  `BridgeDispatcher → YaziVfs → remote_transfer → RealTransport` copies a file
  and a folder tree to `owlpeer://`, applies the rename conflict policy, moves
  host-side by rename, moves host → local, lists and deletes through `remote.rs`.
* `server::tests::owlpeer_rpc_surface_starts_host_and_issues_offers`.

Live relay (`OWL_TEST_RELAY_URL=wss://<the project's former workers.dev Worker> cargo +1.98.0
test --locked --offline -p owl-bridge -- --ignored live_relay_round_trip`):
passed against the deployed Worker — host registration accepted, pairing via
relay in 1.32 s, 1 MiB upload 1.40 s, 1 MiB download + SHA-256 verify 1.51 s,
rename and delete OK. The relay source was not modified or redeployed.

Not yet validated (manual, two PCs): LAN and Tailscale direct race between two
machines, Windows Firewall prompt on first `--host` listen, auto-start at
launch, relay reconnect after network loss/sleep, and multi-GB transfers. The
version stays `0.2.1` until these are recorded here.

## Addendum A (2026-12-05): two-PC "cannot connect" — candidates, firewall, relay reachability

### Root cause (observed, not inferred)

The user paired two Windows PCs and every attempt failed. Four independent
faults stacked up; any one of them alone was enough to break a path:

1. **Wrong direct candidate.** The host derived its address from UDP "route
   probes", which on a PC running a TUN proxy adapter return the fake-IP
   `198.18.0.1`. The offer advertised only that address, never the Wi-Fi
   address `192.168.1.102`.
2. **Windows Firewall.** No inbound rule existed for
   `D:\Programs\OwlCommander\OwlCommander.exe`, and the default inbound action
   is Block on the active profile, so even a correct LAN candidate was dropped.
   The process listened without an `INetFwRule` and Windows did not prompt.
3. **The PCs are not on the same network.** PC 1 is `192.168.1.102`; PC 2
   (`TX`) is `172.16.40.2` (WLAN) plus APIPA, and `ping 192.168.1.102` from TX
   times out. Direct TCP cannot work for this pair regardless of 1–2.
4. **Relay unreachable / stalled.** PC 1's `app.log` shows repeated
   `owlpeer relay: TLS handshake with relay failed: tls handshake eof`
   (08:52–09:10 UTC) through the TUN, with no watchdog, no pong deadline and
   unbounded sends, so a half-open socket could hang the loop silently. TX
   cannot reach the project's `workers.dev` relay at all (curl timeout) while
   other HTTPS sites work, so a single `workers.dev` endpoint is a single point
   of failure there.

### Decision

* **Candidates from adapters, not probes.** `owlpeer::local_ipv4s` enumerates
  `GetAdaptersAddresses` (with gateways) and ranks each IPv4:
  `0` physical/Wi-Fi/Ethernet with a default gateway and a private address,
  `1` CGNAT/Tailscale `100.64/10`, `2` other private, `3` public. It never
  advertises loopback, APIPA `169.254/16`, the TUN fake-IP range `198.18/15`,
  multicast/broadcast, gateway-less `IF_TYPE_PROP_VIRTUAL` adapters, or
  host-only adapters (WSL, Hyper-V Default Switch, DockerNAT, VirtualBox
  Host-Only, VMware VMnet, Bluetooth PAN). At most 8 candidates. The host
  re-detects at most every 5 s, so `info` refreshes a paired client's list
  after a network change.
* **Firewall: detect always, change only on explicit consent.** On host start
  (off-thread, never blocking start) `owlpeer::firewall` reads
  `INetFwPolicy2` on a dedicated MTA thread — locale independent, no
  `netsh` text parsing — and evaluates the active profiles: firewall off →
  allowed; a matching enabled inbound Block rule wins; then a matching Allow
  rule (program = this exe or any, TCP/any, port match; rules scoped to a
  service, an AppContainer package or an owner SID are ignored because they do
  not apply to a desktop process); then the profile default. The verdict is
  `allowed | blocked | unknown` with a human detail in `peer.host.status`.
  `peer.firewall.allow` is the only writer: it runs an elevated PowerShell
  (`ShellExecuteExW runas`, so the user sees the UAC prompt) that removes this
  program's inbound Block rules and stale OwlPeer rules, then adds
  `OwlCommander OwlPeer Direct (TCP <port>)` — inbound, Allow, this program
  only, TCP, this port only, all profiles — and re-checks. Cancel at UAC is
  reported, not retried. Loopback-only hosts report `allowed (loopback-only)`
  without touching COM.
* **Relay list with failover.** *(Superseded by Addendum B: there are no
  default endpoints, relays are user-configured and token-gated, and the host
  keeps one lane per endpoint with a room check instead of registering on one
  endpoint at a time.)* As first written: defaults were the project's own
  `workers.dev` Worker and a route on the homepage's Pages domain; the host
  registered on one endpoint at
  a time, in order, because a Durable Object room keeps a single authoritative
  host socket. The offer and `info` carry the list with the online one first;
  clients try each.
* **Relay connect is staged and proxy-aware.** `ws::connect_with` reports the
  failing stage (`dns | tcp | proxy | tls | upgrade`) with bounded timeouts
  (5/7/8/8 s), and an HTTP status when the relay answered. Connections use the
  system proxy (WinINET `ProxyEnable/ProxyServer/ProxyOverride`, HTTP/HTTPS
  proxies only, `<local>` and wildcards honoured) or `HTTPS_PROXY` /
  `ALL_PROXY`, respecting `NO_PROXY`, through an HTTP `CONNECT` tunnel; TLS and
  the E2EE stay end-to-end inside the tunnel. Loopback is never proxied.
  `peerRelayUseSystemProxy=false` / `--no-proxy` disables it.
* **Relay liveness.** The host pings every 20 s and drops the socket when
  nothing arrives for 50 s; every send has a 20 s deadline; per-session queues
  are bounded and an overflow closes that session only. Reconnect uses
  exponential backoff 2 → 30 s, reset after a 60 s stable session. Each
  endpoint has a state (`connecting | online | standby | unreachable | error`),
  last error with timestamp, failure count and the proxy used; the aggregate is
  `relayState` + `relayError`. A failure before the relay answers is
  `unreachable` ("Relay unreachable from this network") and the loop keeps
  retrying in the background. `peer.relay.probe` runs the same preflight on
  demand (a `503 Host offline` for a random id counts as reachable).
* **Honest client errors.** Direct candidates are dialled concurrently, relays
  start after a 1.5 s head start or as soon as every direct candidate failed,
  and the final error lists each one in order, e.g.
  `192.168.1.102:19428: timed out after 1.2 s (blocked by a firewall, or the
  PCs are not on the same network); relay wss://…: unreachable from this
  network: tcp: …`.

No safety semantic changes: pairing still requires a single-use token or a
paired key, every frame is sealed end to end, relays never see plaintext, and
the firewall rule is scoped to this executable and this TCP port. Nothing is
written to the firewall without the user's click and UAC consent.

### Deploying the second endpoint (withdrawn)

*Withdrawn by Addendum B.* The Pages Function moved to
`relay/pages-example/functions/relay/[[path]].js`, outside `Homepage/`, as an
optional token-gated self-hosting example, so a homepage deploy can never
ship it. An endpoint that answers with HTML (SPA fallback) is still reported as
"not an OwlPeer relay" for that endpoint and the client moves on.

### Evidence (2026-12-05, PC 1: Windows 11 Home China 10.0.26300, a TUN proxy active)

* Adapter ranking on PC 1: the TUN proxy adapter (type 53, gateway
  `198.18.0.1`) → excluded;
  `vEthernet (WSL)` `172.26.144.1` → excluded; APIPA → excluded; `WLAN`
  (type 71, gateway) `192.168.1.102` → rank 0. Advertised: `[192.168.1.102]`.
  The same table with TX's adapters yields `[172.16.40.2]`
  (`owlpeer::tests::candidate_filter_and_rank_table`).
* Firewall check (COM, ~17–20 ms): `OwlCommander.exe` TCP 19427 → `blocked`
  on Private + Public, matching the absence of any rule; LocalSend → blocked on
  Private only, matching its Public-only rules in `Get-NetFirewallRule`. The
  UAC allow path is implemented but was **not** clicked through on this PC.
* Fake relay tests: a relay that goes silent is detected and re-registered 3
  times in 1.59 s with test timings; a relay that drops the socket, 0.86 s.
  Failover marks a dead endpoint `unreachable` and the next `online`; with the
  primary online the others are `standby` and the offer leads with it. A fake
  HTTP `CONNECT` proxy carries registration and a client dial; `407` is
  reported as a proxy-stage error.
* The two-process end-to-end run found a real deadlock (a `relays` mutex guard
  held across `update_relay` when the primary came online, so `host status`
  hung); fixed and covered by the failover test.
* Two processes on PC 1 (headless `owl-bridge --host --port=19428` with a
  portable config, plus a separate client via the ignored
  `pair_with_external_offer` test):
  - direct: paired over `192.168.1.102:19428` in 14.3 ms; 4 MiB upload
    0.20 s, download + SHA-256 verify 0.23 s, delete OK;
  - forced relay (`OWL_TEST_FORCE_RELAY=1`, fresh offer): paired via
    the project's `workers.dev` relay through the env proxy
    `127.0.0.1:7898 (HTTPS_PROXY)` in 2.12 s; 4 MiB upload 8.61 s, download +
    verify 3.72 s, delete OK. The host remained `relay=online` throughout.

Still not observed: the two real PCs connecting (TX cannot reach the
`workers.dev` relay; the Pages endpoint is not deployed yet), direct between
PCs on one LAN with the firewall rule applied, and relay recovery after sleep.

## Addendum B (2026-12-05): no built-in relay, token-gated self-hosted relays

### Decision

1. **No relay endpoint ships with OwlCommander.** The `DEFAULT_*` relay
   constants are gone (bridge and UI) and no endpoint is named anywhere in
   the app. The legacy single `peerRelayUrl` setting is ignored (the old UI
   always saved the former default there), so upgrading never silently keeps
   using it. With no relay configured the host reports
   `relayState: "notConfigured"` ("Relay · Not configured"), opens no relay
   connection and retries nothing; a client that cannot dial any direct
   candidate fails with `No relay configured; direct candidates failed: …`.
2. **Relays are the user's.** This PC's list is settings `peerRelays:
   [{url, token?}]` (URL-only `peerRelayUrls` is still read), edited in OwlPeer → RELAYS (add, token,
   clear token, remove, Test relays), or `--relay=` headless. The host
   registers only on configured endpoints and offers carry only those URLs.
3. **One lane per endpoint.** Each configured endpoint has its own task. The
   first lane registers; a later lane first asks `GET {base}/status?hostId=`
   (with this PC's token): `online:true` means the endpoint reaches the same
   Durable Object room (e.g. a Pages route bound to the Worker's class), so it
   is shown as `shared` and not registered twice (two registrations would
   evict each other every few seconds); otherwise it registers separately
   after a 10 s settle. A shared lane re-checks every 60 s and immediately
   when the primary drops.
4. **Default-deny relay (`relay/owl-relay`, and the Pages example).** Without
   a `RELAY_TOKEN` secret every `/ws` and `/status` request — and `/health` —
   answers `503 relay not configured`. With the secret, host registration,
   client connect and room status must present `Authorization: Bearer
   <token>`; a missing or wrong token is `401` (with `WWW-Authenticate:
   Bearer`) **before** the host id is parsed and before any Durable Object
   room is addressed, allocated or joined. The comparison hashes both sides
   with SHA-256 and compares the digests with a constant-time XOR loop; the
   secret is never logged or echoed. Signed host registration (§5) is
   unchanged and still required on top of the token.
5. **Relay tokens are local.** A token belongs to one relay URL on one PC
   (`RelayTokens`, keyed by the canonical URL), is sent only as the bearer
   header to that relay, and is never placed in an offer, in `info`, in
   `peer.host.status`, `peer.relay.config` (which reports `hasToken` only), in
   logs or in `Debug` output. Tokens are 1–512 printable ASCII characters
   without spaces (same rule in the bridge, the CLI and the UI). States:
   * no token for a configured relay → endpoint `tokenRequired`
     (`relay token required: no token for <url> on this PC`); the lane waits
     without network traffic until the token changes; a client dial fails at
     once with the same message;
   * `401` → `tokenRequired` (`<url> rejected this PC's token (HTTP 401)`),
     same wait;
   * `503 relay not configured` → `error` ("Relay not configured by its
     operator"), retried only at the slowest backoff (30 s).
   The probe (`peer.relay.probe`, `--peer probe`) reports
   `reachable | blocked | notRelay | tokenRequired | tokenRejected |
   notConfigured | error` per endpoint.
6. **Why an offer must not carry the relay token.** An offer is a single-use
   pairing secret that expires after 10 minutes and is routinely pasted into
   chat or e-mail. A relay token is a standing credential to someone's relay
   capacity (their Cloudflare account, quota and abuse exposure): it stays
   valid after the offer expires, cannot be revoked for one peer without
   rotating it for everyone, and would be copied into every paired client's
   store. Putting it in the offer would turn each shared offer into a
   permanent leak of the relay credential. Confidentiality does not depend on
   it either — the relay only ever carries E2EE frames — so the token is pure
   access control for the relay, given out of band by whoever runs it. Every
   PC that uses a relay (host and clients) enters the token itself.

### Self-hosting a relay

```powershell
cd relay\owl-relay
npx wrangler secret put RELAY_TOKEN     # a long random string
npx wrangler deploy
# OwlPeer → RELAYS on every PC: wss://<name>.<account>.workers.dev + the token
```

The Pages Function example (`relay/pages-example/functions/relay/[[path]].js`) documents
its own optional setup in its header; it is not deployed with the homepage.

Owner decision (2026-12-05): the project's previously deployed `owl-relay`
Worker is left running as is for now (it still has the open pre-addendum
code); nothing was deployed or deleted. The app no longer references it. The
prepared, not executed, steps to close it:

```powershell
cd relay\owl-relay
npx wrangler whoami                      # the account that owns owl-relay
# a 64-hex random token (keep it; every PC that uses the relay needs it)
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | % { $_.ToString('x2') }) -join ''
npx wrangler secret put RELAY_TOKEN      # paste the token
npx wrangler deploy                      # this tree's default-deny code
# verify (expect 401 without the token, 503 before the secret exists):
curl.exe -s -o NUL -w "%{http_code}\n" "https://<worker host>/status?hostId=owl_AAAAAAAAAAAAAAAA"
```

The homepage has no Durable Object binding in the repository
(`Homepage/wrangler.toml` holds only the feedback D1 binding) and no longer
contains a relay route. If a `RELAY_ROOMS` binding was ever added to the
Pages project remotely, it is removed by the next homepage deploy from this
tree (with a `wrangler.toml` the file is the source of truth for Pages
bindings) or by hand in the dashboard (Workers & Pages → owlcommander →
Settings → Bindings). Check first with
`npx wrangler pages project list` and the dashboard; no deploy was run.

### Relay Pages project (2026-12-06)

Owner decision: a self-hosted, token-gated relay as its **own** Cloudflare
Pages project (`relay/owl-relay-pages`, suggested name `owl-relay` →
`https://owl-relay.pages.dev`), never the homepage project; `publish.mjs`
and `Homepage/` are not involved.

* Same wire protocol at the site root: `/ws?role=host|client&hostId=…`,
  `/status?hostId=…`, `/health`. The logic is `relay/owl-relay-pages/lib/relay.js`,
  shared with the `/relay`-mounted example
  (`relay/pages-example/functions/relay/[[path]].js`).
* Token gate unchanged: `RELAY_TOKEN` is a Pages secret; unset → 503
  `relay not configured`, wrong/missing → 401 before any room is touched;
  constant-time compare, never logged, never in an offer. Each PC enters the
  token locally (panel, `--relay-token=`, `OWLPEER_RELAY_TOKEN`).
* Rooms: `RELAY_ROOMS` → the owl-relay Worker's `RelayRoom` class
  (`[[durable_objects.bindings]] script_name = "owl-relay"`), so rooms are
  shared with the Worker and the site works where `*.workers.dev` is
  blocked. `/health` and `/status` report `"binding":
  "shared-durable-object" | "proxied" | "missing"`. The proxy fallback
  (`RELAY_WORKER_ORIGIN`) is used only when the binding is absent and is
  then visible as `proxied`; with neither, every room request is 503
  `relay not configured: no RELAY_ROOMS Durable Object binding` (clients
  show `notConfigured`).
* Relay URLs may carry a base path (`wss://site/relay` → `/relay/ws`); the
  host's offer lists every configured relay URL (`relay=` + `relays=`), never
  the token.

Local verification (2026-12-06, this PC, Windows 11 Home China 10.0.26300):

* `wrangler pages dev` with the binding to a separately running
  `wrangler dev` of `relay/owl-relay` reported the binding `[connected]`, but
  every Durable Object call failed with workerd "internal error" before it
  reached the Worker (also with proxy variables removed from both
  processes). The real `RelayRoom` was therefore exercised with the same
  handler in one process (`relay/owl-relay-pages/dev/wrangler.local.toml`,
  local-only).
* `owl-bridge.exe --peer probe`: right token → `reachable`; no token on the
  PC → `tokenRequired`; wrong token against `wrangler pages dev` →
  `tokenRejected` (401); `wrangler pages dev` without the secret →
  `notConfigured` (503). `/health` and `/status` → `"binding":
  "shared-durable-object"`.
* Host + client, `--relay-only` through the local relay: pair, connect
  (`status: relay`), `ls`, `put` 4 MiB, `get` 4 MiB (identical bytes on
  both sides), `rm`. The offer carried the relay URL and no token.
* `node --test relay/owl-relay/test/relay-access.test.mjs`: 8 tests,
  including the root-mounted project (503, 401, nothing touched; `/ws` and
  `/status` reach the bound room; `binding` on `/health` and `/status`;
  `missing` and `proxied` reported).

Deployment: **not done.** `npx wrangler whoami` on this PC: "Not logged
in. Your auth token has expired and could not be refreshed, and the
environment is non-interactive." Needed: an interactive `wrangler login`
(or `CLOUDFLARE_API_TOKEN` with Pages edit and Workers scripts read on the
account that owns the `owl-relay` Worker), then the steps in
`relay/owl-relay-pages/README.md` (project list check, project create,
`pages secret put RELAY_TOKEN`, `pages deploy`, `/health` must say
`shared-durable-object`). Not verified: that the deployed `owl-relay`
Worker exports `RelayRoom` (the Pages binding needs it), and any
two-PC run through the deployed relay.

### Headless commands

`docs/guide/en/owlpeer-headless.md` lists the host, client and tailcat
commands used for scripted two-PC self-tests. The client is
`owl-bridge.exe --peer <command>` (`owlpeer::cli`), each command printing one
JSON document; `--config-dir=` keeps a host and a client apart on one PC.

### Evidence (2026-12-05, Windows 11 Home China 10.0.26300, automated only)

* `owlpeer::tests::relay_tokens_gate_registration_and_never_leave_the_pc` —
  in-process relay with the Worker's auth contract: no token → no request
  reaches the relay and the endpoint is `tokenRequired`; wrong token → `401`,
  no room; right token → online; the offer, status and config contain no
  token; client dial without a token fails without traffic.
* `owlpeer::tests::host_is_reachable_through_every_relay_endpoint_without_flapping`
  — two URLs on one room: exactly one registration, the second endpoint
  `shared`, clients connect through either.
* `owlpeer::tests::peer_cli_pairs_lists_and_transfers_direct_and_over_relay`
  and `peer_cli_parses_commands_and_flags` — the headless client end to end.
* `server::tests` — `relayState: "notConfigured"`, probe verdicts, token
  redaction in `peer.relay.config` / `peer.host.status`, invalid token
  refused.
* `node --test relay/owl-relay/test/relay-access.test.mjs` — Worker and Pages
  example: 503 without a secret, 401 before any room, constant-time compare,
  no secret echoed, proxy fallback only to a configured origin.
* `app-nsh/OwlPeer.test.tsx` — "Relay · Not configured" without relays,
  token-required state, masked token never on screen or in the offer,
  settings round trip drops the legacy built-in default.

Not observed (manual, out of scope for this change): two real PCs through a
self-hosted, token-protected relay.
