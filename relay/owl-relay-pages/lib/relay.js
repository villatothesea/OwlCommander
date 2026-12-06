// OwlPeer relay request handling for Cloudflare Pages Functions
// (ADR 0079 Addendum B). Shared by:
//   * relay/owl-relay-pages/functions/[[path]].js — the self-hosted relay
//     Pages project, protocol at the site root (/ws, /status, /health);
//   * relay/pages-example/functions/relay/[[path]].js — the copy-me example
//     mounted under /relay.
//
// Wire protocol (same as the owl-relay Worker):
//   wss://<site>[/<base>]/ws?role=host|client&hostId=…   Authorization: Bearer <token>
//   GET  <site>[/<base>]/status?hostId=…                  Authorization: Bearer <token>
//
// Default-deny: without RELAY_TOKEN every path answers 503 "relay not
// configured". With it, /ws and /status need the bearer token (constant-time
// compare, never logged, never echoed) before any room is looked up. The
// relay only ever sees end-to-end encrypted frames.
//
// Rooms: the RELAY_ROOMS Durable Object binding must point at the owl-relay
// Worker's RelayRoom class (script_name = "owl-relay"), so a Pages relay and
// the Worker share rooms. Only when that binding is absent and
// RELAY_WORKER_ORIGIN is set are requests proxied to the Worker over the
// public internet ("proxied" — useless where *.workers.dev is blocked).
// Every health and /status answer says which: "binding":
// "shared-durable-object" | "proxied" | "missing".

export const NOT_CONFIGURED = "relay not configured";
const HOST_ID = /^owl_[A-Za-z0-9_-]{12,24}$/;
const TEXT = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };

export async function tokenEquals(given, secret) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(secret)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function authorize(request, secret) {
  if (!secret) return new Response(NOT_CONFIGURED, { status: 503, headers: TEXT });
  const m = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(request.headers.get("Authorization") ?? "");
  if (!m || !(await tokenEquals(m[1], secret))) {
    return new Response("Unauthorized", {
      status: 401,
      headers: { ...TEXT, "WWW-Authenticate": 'Bearer realm="owl-relay"' },
    });
  }
  return null;
}

/** How rooms are reached: the shared Durable Object, a proxy, or not at all. */
export function bindingMode(env) {
  if (env.RELAY_ROOMS) return "shared-durable-object";
  if (env.RELAY_WORKER_ORIGIN) return "proxied";
  return "missing";
}

/**
 * Handles one relay request. `sub` is the path below the relay's mount
 * point ("/", "/health", "/ws", "/status").
 */
export async function handleRelay(request, env, sub) {
  const url = new URL(request.url);
  const binding = bindingMode(env);

  if (sub === "/" || sub === "/health") {
    if (!env.RELAY_TOKEN) {
      return Response.json(
        { ok: false, service: "owl-relay", error: NOT_CONFIGURED },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(
      {
        ok: binding !== "missing",
        service: "owl-relay",
        protocol: "owlpeer-v1",
        via: "pages",
        auth: "bearer",
        binding,
        // Older field name, kept for existing tooling.
        rooms: binding,
      },
      { status: binding === "missing" ? 503 : 200, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (sub !== "/ws" && sub !== "/status") {
    return new Response("Not found", { status: 404, headers: TEXT });
  }
  const denied = await authorize(request, env.RELAY_TOKEN);
  if (denied) return denied;
  const hostId = url.searchParams.get("hostId") ?? "";
  if (!HOST_ID.test(hostId)) {
    return new Response("Invalid or missing hostId", { status: 400, headers: TEXT });
  }

  let reply;
  if (binding === "shared-durable-object") {
    // The Durable Object routes on `/ws` and `/status`.
    const inner = new URL(url);
    inner.pathname = sub;
    const stub = env.RELAY_ROOMS.get(env.RELAY_ROOMS.idFromName(hostId));
    reply = await stub.fetch(new Request(inner.toString(), request));
  } else if (binding === "proxied") {
    const upstream = new URL(sub + url.search, env.RELAY_WORKER_ORIGIN);
    reply = await fetch(new Request(upstream.toString(), request));
  } else {
    return new Response(`${NOT_CONFIGURED}: no RELAY_ROOMS Durable Object binding`, {
      status: 503,
      headers: TEXT,
    });
  }
  // /status names the binding too, so a deployment that silently fell back
  // to the proxy is visible from any client.
  if (sub === "/status" && reply.status === 200) {
    try {
      const body = await reply.clone().json();
      if (body && typeof body === "object") {
        return Response.json({ ...body, binding }, { headers: { "Cache-Control": "no-store" } });
      }
    } catch {
      // Not JSON: pass it through unchanged.
    }
  }
  return reply;
}
