# OwlPeer relay as its own Cloudflare Pages project

ADR 0079 Addendum B. A token-gated relay at a site root, separate from the
OwlCommander homepage project (never deploy it from `Homepage/`, never run
`publish.mjs` for it). Only `functions/[[path]].js` ships; `public/` holds a
`robots.txt` because Pages needs an output folder.

```
wss://owl-relay.pages.dev/ws?role=host|client&hostId=…   Authorization: Bearer <token>
GET https://owl-relay.pages.dev/status?hostId=…           Authorization: Bearer <token>
GET https://owl-relay.pages.dev/health                     (no token; says "binding")
```

* Default-deny: no `RELAY_TOKEN` secret → 503 `relay not configured`;
  wrong or missing token → 401 before any room is touched (constant-time
  compare; the token is never logged, echoed or put in an offer).
* Rooms: `RELAY_ROOMS` is bound to the **owl-relay Worker's** `RelayRoom`
  class (`script_name = "owl-relay"`), so this site and the Worker share
  rooms. `/health` and `/status` report `"binding"`:
  `shared-durable-object` (correct), `proxied` (only if the binding is
  missing and `RELAY_WORKER_ORIGIN` is set — useless where `*.workers.dev`
  is blocked), or `missing` (503 for every room request).
* The request logic is `lib/relay.js`, shared with
  `relay/pages-example/functions/relay/[[path]].js` (same code under
  `/relay`).

## Deploy (needs an authenticated wrangler; nothing else is touched)

```powershell
cd relay\owl-relay-pages
npx wrangler whoami                                   # must show the account that owns the owl-relay Worker
npx wrangler pages project list                       # stop if "owl-relay" already exists
npx wrangler deployments list --name owl-relay        # read-only: the Worker (and RelayRoom) must exist
npx wrangler pages project create owl-relay --production-branch main
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
$t = ($b | % { $_.ToString('x2') }) -join ''          # keep it: every PC that uses the relay needs it
$t | npx wrangler pages secret put RELAY_TOKEN --project-name owl-relay
npx wrangler pages deploy --project-name owl-relay --branch main
curl.exe -s https://owl-relay.pages.dev/health        # expect "binding":"shared-durable-object"
owl-bridge.exe --peer probe --relay=wss://owl-relay.pages.dev --relay-token=$t   # expect "reachable"
```

If `owl-relay.pages.dev` is already taken, Cloudflare assigns another
`*.pages.dev` name; use the URL `pages project create` prints.

On each PC: OwlPeer → Relays → URL `wss://owl-relay.pages.dev` + the token,
or headless `--relay=wss://owl-relay.pages.dev --relay-token=…`
(`OWLPEER_RELAY_TOKEN`). A relay URL may carry a base path
(`wss://site.example/relay` → `/relay/ws`, `/relay/status`).

## Local verification

`wrangler pages dev` could not reach a Durable Object in another local
`wrangler dev` process on this PC (internal error before the request reached
the Worker), so `dev/wrangler.local.toml` runs the same handler with the
real `RelayRoom` in one process. It is for local tests only, never deployed:

```powershell
wrangler dev -c relay\owl-relay-pages\dev\wrangler.local.toml --port 8794 --var RELAY_TOKEN:<token>
cd relay\owl-relay-pages; wrangler pages dev --port 8793   # no secret: the 503 case
```

Tokens for local runs: pass them on the command line (`--var` /
`--binding`), never in a committed file (`.dev.vars` is git-ignored).
