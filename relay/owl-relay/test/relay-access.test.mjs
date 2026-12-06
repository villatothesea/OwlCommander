// node --test relay/owl-relay/test
// Access control of the relay Worker (src/auth.ts) and of the self-host
// Pages example (relay/pages-example). No network, no Cloudflare runtime.
import assert from "node:assert/strict";
import { test } from "node:test";
import { authorize, NOT_CONFIGURED, tokenEquals } from "../src/auth.ts";
import { onRequest } from "../../pages-example/functions/relay/[[path]].js";

const ID = "owl_SUdOH--IsnL7pQQI";
const SECRET = "s3cret-relay-token_0123";

const req = (auth) =>
  new Request("https://relay.example/ws?role=host&hostId=" + ID, {
    headers: auth === undefined ? {} : { Authorization: auth },
  });

test("worker auth: default-deny without a secret", async () => {
  for (const secret of [undefined, ""]) {
    const r = await authorize(req("Bearer " + SECRET), secret);
    assert.equal(r.status, 503);
    assert.equal(await r.text(), NOT_CONFIGURED);
  }
});

test("worker auth: bearer token required and compared exactly", async () => {
  for (const auth of [undefined, "", "Bearer", "Basic " + SECRET, "Bearer wrong", "Bearer " + SECRET + "x", "Bearer " + SECRET + " extra"]) {
    const r = await authorize(req(auth), SECRET);
    assert.equal(r?.status, 401, String(auth));
    assert.match(r.headers.get("WWW-Authenticate"), /^Bearer/);
    assert.ok(!(await r.text()).includes(SECRET), "never echoes the secret");
  }
  for (const auth of ["Bearer " + SECRET, "bearer " + SECRET, "Bearer \t" + SECRET + " "]) {
    assert.equal(await authorize(req(auth), SECRET), null, auth);
  }
  assert.equal(await tokenEquals(SECRET, SECRET), true);
  assert.equal(await tokenEquals("", SECRET), false);
  assert.equal(await tokenEquals(SECRET.slice(0, -1), SECRET), false);
});

// --- Pages example -----------------------------------------------------------

function ctx(path, env, headers = {}) {
  const url = new URL("https://site.example" + path);
  const rest = url.pathname.replace(/^\/relay\/?/, "");
  return {
    request: new Request(url, { headers }),
    env,
    params: rest ? { path: rest.split("/") } : {},
  };
}

function doEnv(log, extra = {}) {
  return {
    RELAY_ROOMS: {
      idFromName(name) {
        log.push(["idFromName", name]);
        return { name };
      },
      get(id) {
        return {
          fetch(r) {
            log.push(["fetch", id.name, new URL(r.url).pathname, r.headers.get("upgrade")]);
            return new Response("from-do");
          },
        };
      },
    },
    ...extra,
  };
}

const auth = { Authorization: "Bearer " + SECRET, Upgrade: "websocket" };

test("pages example: unconfigured site refuses everything (503)", async () => {
  const log = [];
  const h = await onRequest(ctx("/relay/health", doEnv(log)));
  assert.equal(h.status, 503);
  assert.deepEqual(await h.json(), { ok: false, service: "owl-relay", error: NOT_CONFIGURED });
  for (const p of [`/relay/ws?role=host&hostId=${ID}`, `/relay/status?hostId=${ID}`]) {
    const r = await onRequest(ctx(p, doEnv(log), auth));
    assert.equal(r.status, 503, p);
    assert.equal(await r.text(), NOT_CONFIGURED);
  }
  // The homepage itself: no secret and no binding at all.
  const bare = await onRequest(ctx(`/relay/ws?hostId=${ID}`, {}, auth));
  assert.equal(bare.status, 503);
  assert.equal(log.length, 0, "no room touched");
});

test("pages example: token checked before any room is touched", async () => {
  const log = [];
  const env = doEnv(log, { RELAY_TOKEN: SECRET });
  for (const h of [{}, { Authorization: "Bearer nope" }]) {
    const r = await onRequest(ctx(`/relay/ws?role=client&hostId=${ID}`, env, h));
    assert.equal(r.status, 401);
  }
  assert.equal(log.length, 0);
  const health = await onRequest(ctx("/relay", env));
  assert.equal(health.status, 200);
  assert.equal((await health.json()).auth, "bearer");
  // Authorized: same room name as the Worker, path rewritten, Upgrade kept.
  const ok = await onRequest(ctx(`/relay/ws?role=host&hostId=${ID}`, env, auth));
  assert.equal(await ok.text(), "from-do");
  assert.deepEqual(log, [["idFromName", ID], ["fetch", ID, "/ws", "websocket"]]);
  // Then the usual validation.
  assert.equal((await onRequest(ctx("/relay/ws?hostId=bad", env, auth))).status, 400);
  assert.equal((await onRequest(ctx("/relay/nope", env, auth))).status, 404);
});

test("pages example: proxy fallback only to a configured Worker origin", async () => {
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (r) => {
    seen.push([r.url, r.headers.get("authorization")]);
    return new Response("from-worker");
  };
  try {
    const noOrigin = await onRequest(ctx(`/relay/ws?hostId=${ID}`, { RELAY_TOKEN: SECRET }, auth));
    assert.equal(noOrigin.status, 503);
    const env = { RELAY_TOKEN: SECRET, RELAY_WORKER_ORIGIN: "https://my-relay.example.workers.dev" };
    const r = await onRequest(ctx(`/relay/status?hostId=${ID}`, env, auth));
    assert.equal(await r.text(), "from-worker");
    assert.deepEqual(seen, [[`https://my-relay.example.workers.dev/status?hostId=${ID}`, "Bearer " + SECRET]]);
  } finally {
    globalThis.fetch = real;
  }
});

// --- Relay Pages project (relay/owl-relay-pages): protocol at the site root ---

import { onRequest as onRootRequest } from "../../owl-relay-pages/functions/[[path]].js";
import { bindingMode } from "../../owl-relay-pages/lib/relay.js";

function rootCtx(path, env, headers = {}) {
  const url = new URL("https://owl-relay.example.pages.dev" + path);
  const rest = url.pathname.replace(/^\/+/, "");
  return { request: new Request(url, { headers }), env, params: rest ? { path: rest.split("/") } : {} };
}

function statusEnv(log, extra = {}) {
  return {
    RELAY_ROOMS: {
      idFromName: (name) => (log.push(["idFromName", name]), { name }),
      get: (id) => ({
        fetch(r) {
          log.push(["fetch", id.name, new URL(r.url).pathname]);
          return new URL(r.url).pathname === "/status"
            ? Response.json({ ok: true, hostId: id.name, online: false, clients: 0 })
            : new Response("from-do");
        },
      }),
    },
    ...extra,
  };
}

test("relay pages project: default-deny 503, wrong token 401, nothing touched", async () => {
  const log = [];
  const h = await onRootRequest(rootCtx("/health", statusEnv(log)));
  assert.equal(h.status, 503);
  for (const p of [`/ws?role=client&hostId=${ID}`, `/status?hostId=${ID}`]) {
    const r = await onRootRequest(rootCtx(p, statusEnv(log), auth));
    assert.equal(r.status, 503, p);
    assert.equal(await r.text(), NOT_CONFIGURED);
    const bad = await onRootRequest(rootCtx(p, statusEnv(log, { RELAY_TOKEN: SECRET }), { Authorization: "Bearer wrong" }));
    assert.equal(bad.status, 401, p);
    assert.ok(!(await bad.text()).includes(SECRET));
  }
  assert.equal(log.length, 0, "no room touched");
});

test("relay pages project: root paths reach the shared Durable Object and /status names the binding", async () => {
  const log = [];
  const env = statusEnv(log, { RELAY_TOKEN: SECRET });
  const health = await (await onRootRequest(rootCtx("/", env))).json();
  assert.equal(health.binding, "shared-durable-object");
  assert.equal(health.ok, true);
  const ws = await onRootRequest(rootCtx(`/ws?role=host&hostId=${ID}`, env, auth));
  assert.equal(await ws.text(), "from-do");
  const st = await onRootRequest(rootCtx(`/status?hostId=${ID}`, env, auth));
  assert.deepEqual(await st.json(), { ok: true, hostId: ID, online: false, clients: 0, binding: "shared-durable-object" });
  assert.deepEqual(log.filter((l) => l[0] === "fetch").map((l) => l[2]), ["/ws", "/status"]);
});

test("relay pages project: a missing binding is reported, never silent", async () => {
  assert.equal(bindingMode({}), "missing");
  assert.equal(bindingMode({ RELAY_WORKER_ORIGIN: "https://x.example" }), "proxied");
  const env = { RELAY_TOKEN: SECRET };
  const health = await onRootRequest(rootCtx("/health", env));
  assert.equal(health.status, 503);
  assert.equal((await health.json()).binding, "missing");
  const r = await onRootRequest(rootCtx(`/ws?role=client&hostId=${ID}`, env, auth));
  assert.equal(r.status, 503);
  assert.ok((await r.text()).startsWith(NOT_CONFIGURED), "clients see notConfigured");
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true, hostId: ID, online: true, clients: 1 });
  try {
    const proxied = { RELAY_TOKEN: SECRET, RELAY_WORKER_ORIGIN: "https://x.example" };
    const st = await onRootRequest(rootCtx(`/status?hostId=${ID}`, proxied, auth));
    assert.equal((await st.json()).binding, "proxied");
  } finally {
    globalThis.fetch = real;
  }
});
