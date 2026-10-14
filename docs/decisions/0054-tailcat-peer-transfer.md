# 0054 — Peer transfer via tailcat (Tailscale data plane, no control plane)

## Status

Accepted — machine-to-machine file transfer rides Tailscale's userspace
data plane through the official `tailcat` helper binary. No Tailscale
account, tailnet, daemon, admin rights, routing-table or DNS changes.

## Context

Two OwlCommander machines should exchange files directly. Plain Tailscale
would force an account, a tailnet and a persistent system daemon — all
rejected. `tailcat` (github.com/tailscale/tailcat, BSD-3-Clause) wraps
exactly the components needed: magicsock + WireGuard + DERP relay/NAT
traversal, as a single ~18.5 MB userspace exe.

### Manual POC — Windows 11, tx_vi machine, 2026-10-14

- `tailcat serve --files=<dir> files` prints a `tc…` share address
  (154 chars in the run observed) and exposes an SFTP service on tunnel
  port 22. No SSH exec channel: `ssh … ls` is refused with
  "this tailcat server only offers file transfer (SFTP)".
- `tailcat ls -l <tc-addr>` listed the served directory end-to-end.
- `tailcat forward --bind=127.0.0.1 <tc-addr> 0:22` mapped a local port
  to the tunnel SFTP service; stock `sftp -P <port> 127.0.0.1` connected
  with no credentials and `ls`/`get` worked; `put` into a read-only
  share was correctly refused; `scp` worked (SFTP-backed on OpenSSH ≥9).
- `tailcat version` → `v0.7.0`; release asset
  `tailcat_0.7.0_windows_amd64.zip` verified:
  zip sha256 `f04cac07e3bf6c700b0b543df0d3315a3b312cd5a05ee76714e1cc848e9b2dff`,
  exe sha256 `58b20f596925445b0b4b66ae21104492a6a896e1c1aee66e338847688b8234e4`.

## Decision

- New `yazi_tailcat` module owns all tailcat interaction:
  - **Discovery** — `tools\tailcat.exe` beside `OwlCommander.exe`
    (shipped in the portable zip), then `Data\runtime\tailcat.exe`,
    then PATH.
  - **On-demand fetch** — bare-exe installs download the pinned zip,
    GitHub release first, `owlcommander.pages.dev/dl/tools/` CDN second.
    Zip and extracted exe are SHA-256-verified against constants pinned
    in source; `tailcat version` must report the pinned version.
    Versions are bumped deliberately, never auto-tracked.
  - **Share** — `tailcat serve --files=<dir>[:ro|:rw] files` as a hidden
    child (`win_spawn::quiet`); the `# Server listening with new
    address:` line is parsed for the `tc…` address (≤30 s wait).
  - **Connect** — `tailcat forward --bind=127.0.0.1 <addr> 0:22`; the
    `# forwarding 127.0.0.1:PORT ->` line yields the local port, which
    an SFTP `RemoteSession` (`127.0.0.1:port`, no credentials,
    `no_exec: true`) attaches to the *other* pane for side-by-side
    transfer.
- `RemoteSession` gained `no_exec: bool`. When set, `list_sftp` and the
  mkdir/rm/rename ops run through `sftp -b` batch instead of `ssh` exec
  (which the files service refuses). `scp` download/upload need no
  change — they already speak SFTP.
- Child processes are `TailcatProc` values killed on Drop and on
  disconnect — the tunnel never outlives the app; no tray, no daemon.
- Remote overlay gained a Server/Peer toggle: peer mode shows a Share
  row (folder picker, RO/RW, start/stop, address + copy) and a Connect
  row (tc-address input). Missing binary shows a download action.

## Consequences

- `tailcat serve files` shares are read-only by default; the RW toggle
  opts into writable. A `wo` drop-box mode (`tailcat recv`) is not
  wired up yet.
- The `tc…` address is a bearer credential — anyone holding it can read
  the share. It is displayed for copy-paste out-of-band, never logged.
- `Cargo.lock`/vendored deps unchanged: tailcat is a subprocess, not a
  linked dependency.
