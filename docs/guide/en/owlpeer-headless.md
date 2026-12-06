# OwlPeer and tailcat from the command line (headless self-test)

`owl-bridge.exe` (the standalone bridge; OwlCommander.exe links the same code
in-process) can run an OwlPeer host and client without a window. Use it to
script a two-PC test and to collect exact error messages. Decisions:
ADR 0079 (OwlPeer, Addendum B for relays) and ADR 0063 (tailcat).

* No relay is built in. Without `--relay` everything is direct-only.
* A relay token is local to each PC. It is **never** printed and never put
  in a pairing offer, so pass it on the host **and** on every client
  (`--relay-token=` or the `OWLPEER_RELAY_TOKEN` environment variable).
* A relay URL may include a base path: `wss://owl-relay.pages.dev` (the
  relay Pages project, protocol at the root) or `wss://site.example/relay`
  (requests go to `/relay/ws` and `/relay/status`). The host's pairing offer
  lists every relay URL it uses, never the token. Setting up the relay
  site: `relay/owl-relay-pages/README.md`.
* `--config-dir=DIR` keeps identity, paired hosts and authorized clients in
  `DIR` instead of the app data folder. Use a separate folder for the host
  and the client so both can also run on one PC.

## a) Host

```powershell
owl-bridge.exe --host --port=19427 --config-dir=C:\owlpeer\host `
  [--share-root=D:\Share] [--relay=wss://relay.example.com[,wss://…]] `
  [--relay-token=TOKEN] [--advertise=192.168.1.10:19427] [--no-proxy] `
  --print-offer
```

It prints the host id, the TCP port and the direct addresses, the relays
(if any), a single-use pairing offer (`owlpeer://offer?…`, valid 10 minutes),
then one status line whenever something changes:
`relay=<online|shared|tokenRequired|notConfigured|…> sessions=N firewall=<allowed|blocked|unknown> direct=[…]`.
It runs until you press Ctrl+C. `--no-relay` turns relays off.
`firewall=blocked` means Windows Firewall drops inbound direct connections:
allow it from the OwlPeer panel ("Allow Direct (UAC)").

## b) Client

Each command prints one JSON document; a failure prints `error: …` and
exits with code 1.

```powershell
$c = "--config-dir=C:\owlpeer\client"
# optional on every command: --relay=wss://… --relay-token=TOKEN
#   --relay-only (test the relay path) | --direct-only | --no-proxy

owl-bridge.exe --peer pair "owlpeer://offer?v=1&id=…" $c   # -> hostId, via, ms
owl-bridge.exe --peer hosts $c
owl-bridge.exe --peer connect owl_XXXXXXXXXXXXXXXX $c       # -> status direct|relay, via
owl-bridge.exe --peer ls owl_XXXXXXXXXXXXXXXX / $c          # drives (or the share root)
owl-bridge.exe --peer ls owl_XXXXXXXXXXXXXXXX /D:/Share $c
owl-bridge.exe --peer mkdir owl_XXXXXXXXXXXXXXXX /D:/Share/selftest $c
owl-bridge.exe --peer put owl_XXXXXXXXXXXXXXXX C:\tmp\4mb.bin /D:/Share/selftest/4mb.bin $c
owl-bridge.exe --peer get owl_XXXXXXXXXXXXXXXX /D:/Share/selftest/4mb.bin C:\tmp\4mb.back $c   # SHA-256 verified
owl-bridge.exe --peer rm owl_XXXXXXXXXXXXXXXX /D:/Share/selftest/4mb.bin $c
owl-bridge.exe --peer rm owl_XXXXXXXXXXXXXXXX /D:/Share/selftest $c
owl-bridge.exe --peer probe --relay=wss://relay.example.com --relay-token=TOKEN $c
owl-bridge.exe --peer unpair owl_XXXXXXXXXXXXXXXX $c
```

`put` / `get` report `bytes`, `ms`, `MiBps`, `status` (direct or relay) and
`via` (the address or relay used). `probe` gives one verdict per relay:
`reachable`, `blocked` (this network cannot reach it), `notRelay` (something
answers, but not an OwlPeer relay), `tokenRequired`, `tokenRejected`,
`notConfigured` (the relay has no `RELAY_TOKEN` secret) or `error`.

With no direct path and no relay the error is
`No relay configured; direct candidates failed: <address>: <reason>; …`.

## c) tailcat (legacy quick share)

The app runs `tools\tailcat.exe` with these arguments; the same commands
work by hand. Rules from the two-PC field test (ADR 0063 addendum):

* Remove the proxy variables first, otherwise the client times out.
* **Choose the relay region.** Both PCs meet on the sharer's DERP region
  when there is no direct path. tailcat's own pick (`--fixed-region`) chose
  San Francisco for two PCs in UTC+8 and every dial died; Tokyo worked. Use
  the region nearest both PCs: `tok`, `fra`, `nyc` or `sfo`
  (`tailcat genkey --region=list`).
* The first connection can take 13–21 s; give it 30 s before calling it
  failed.
* Over DERP, ~28 KB/s is the best case (16 MB ≈ 10 minutes); 2.8 KB/s with
  stalls was also measured, so large transfers over a relay are not
  practical. `forward --verbose` shows the path: `now using <ip:port>` is
  direct, `derp-<id>` is a relay.
* Never use `tailcat cp` (it runs the system `scp` with no timeout) or a
  Git/MSYS `scp`/`sftp`: use `forward` and Windows OpenSSH `sftp.exe`.
* Keys live in the app data folder (`Data\tailcat\` portable,
  `%APPDATA%\OwlCommander\tailcat\` installed), never in a folder you
  share. The app refuses to share a folder that contains them and warns
  about other key files (`*.private.json`, `*.key`, `*.pem`, `id_*`).

```powershell
Remove-Item Env:HTTP_PROXY, Env:HTTPS_PROXY, Env:ALL_PROXY, Env:NO_PROXY -ErrorAction SilentlyContinue
$k = "D:\OwlCommander\Data\tailcat"     # portable example
$sftp = "$env:SystemRoot\System32\OpenSSH\sftp.exe"

# Share read-only with a new address: a throwaway key in a fixed region.
# The address is the JSON line {"listenAddr":"tc…"} (prose goes to stderr).
tools\tailcat.exe genkey --key=$k\ephemeral-selftest.private.json --region=tok
tools\tailcat.exe serve --key=$k\ephemeral-selftest.private.json --json --files=D:\Share:ro files
# Read-write only on purpose: --files=D:\Share:rw
# Afterwards: Remove-Item $k\ephemeral-selftest.private.json

# Same address every time ("Same address"): one saved key per shared folder
tools\tailcat.exe genkey --key=$k\share-selftest.private.json --region=tok
tools\tailcat.exe serve --key=$k\share-selftest.private.json --json --files=D:\Share:ro files
# "New address" = delete that key file

# Only listed clients: on the client PC create its key and send the printed nodekey:…
tools\tailcat.exe genkey --client --key=$k\client.private.json
# on the sharing PC
tools\tailcat.exe serve --key=$k\share-selftest.private.json --json --allow=nodekey:<64 hex>[,nodekey:…] --files=D:\Share:ro files

# Connect (prints "# forwarding 127.0.0.1:PORT -> …" and the path log),
# then use Windows OpenSSH sftp on that port with a 30 s connect budget
tools\tailcat.exe forward --verbose --bind=127.0.0.1 --key=$k\client.private.json tcXXXXXXXX 0:22
& $sftp -P PORT -o ConnectTimeout=30 tailcat@127.0.0.1
```

Without `--allow` the `tc…` address is the only credential: anyone who has
it can open the share, and a saved-key address keeps working until its key
is deleted (a standing password). Stop with Ctrl+C. In the app a share runs
until Stop or until OwlCommander exits; it is never started automatically.
