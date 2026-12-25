# `owl-relayd` — Self-Hosted Zero-Knowledge Blind E2EE Relay

`owl-relayd` is a single-binary Rust relay server and lightweight STUN echo node for OwlPeer v2.

## Security Model
- **Zero-Knowledge Routing**: Clients and hosts connect to `/v2/ws?role=...&room=<64-hex>` where `room = hex(SHA-256("owlpeer-v2-room" || host_ed25519_pub))`. The relay never sees Ed25519 public keys, pairing codes, device names, filenames, or file contents.
- **Stateless RAM-only Forwarding**: Encrypted frames are forwarded in memory only. Zero disk persistence.
- **Time-Windowed HMAC-SHA256 Admission**: Set `OWL_RELAY_SECRET` on the server and paste the same secret into OwlCommander's Relay configuration (`X-Owl-Auth: <5min-slot>:<hmac-sha256>`).

## Quick Start
```bash
OWL_RELAY_SECRET="replace-with-32-byte-random-secret" \
  owl-relayd --listen=0.0.0.0:19430 --udp-stun=0.0.0.0:19429
```

Place behind Caddy/Nginx with HTTPS (`wss://relay.yourdomain.com`) or pass `--tls-cert=... --tls-key=...`.
