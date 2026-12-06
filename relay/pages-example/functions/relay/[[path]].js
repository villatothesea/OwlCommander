// OwlPeer relay as a Cloudflare Pages Function — SELF-HOST EXAMPLE ONLY
// (ADR 0079 addendum B). OwlCommander ships no relay endpoint. This file
// lives outside Homepage/ on purpose, so publishing the OwlCommander
// homepage never deploys it. Copy relay/pages-example/functions/ into your
// own Pages project to use it; without RELAY_TOKEN it refuses every request
// with 503 "relay not configured".
//
// To run your own relay on a Pages project:
//   1. Deploy relay/owl-relay (it defines the RelayRoom Durable Object):
//        cd relay/owl-relay && npx wrangler deploy
//        npx wrangler secret put RELAY_TOKEN
//   2. In the Pages project's wrangler.toml, bind the same class:
//        [[durable_objects.bindings]]
//        name = "RELAY_ROOMS"
//        class_name = "RelayRoom"
//        script_name = "owl-relay"
//   3. Set the same secret on the Pages project:
//        npx wrangler pages secret put RELAY_TOKEN --project-name <project>
//   4. In OwlCommander on each PC: OwlPeer → Relays → URL
//        wss://<project>.pages.dev/relay  + the token.
//
//   wss://<site>/relay/ws?role=host|client&hostId=…   (Authorization: Bearer <token>)
//
// Default-deny: without RELAY_TOKEN every path but /relay/health answers
// 503 "relay not configured". With it, every /ws and /status request must
// carry the bearer token (constant-time compare, never logged) before a room
// is touched. The relay only ever sees end-to-end encrypted frames.
//
// If the RELAY_ROOMS binding is missing, requests are proxied to
// RELAY_WORKER_ORIGIN (an env var naming your Worker), which checks the
// token again with its own secret; /health and /status report
// "binding": "shared-durable-object" | "proxied" | "missing".
//
// The request handling is shared with relay/owl-relay-pages (the relay at
// a site root) in relay/owl-relay-pages/lib/relay.js; copy both.

import { handleRelay } from "../../../owl-relay-pages/lib/relay.js";

export function onRequest({ request, env, params }) {
  const sub = "/" + [].concat(params.path || []).join("/");
  return handleRelay(request, env, sub);
}
