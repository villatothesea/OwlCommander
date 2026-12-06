import { DurableObject } from "cloudflare:workers";
import { authorize, NOT_CONFIGURED } from "./auth";

export interface Env {
  RELAY_ROOMS: DurableObjectNamespace<RelayRoom>;
  /** Access secret (`wrangler secret put RELAY_TOKEN`). Unset = relay refuses everyone. */
  RELAY_TOKEN?: string;
}

interface SocketMeta {
  role: "host" | "client";
  sidHex?: string;
}

const MAX_AUTH_SKEW_SEC = 300;
const textEncoder = new TextEncoder();

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function deriveHostId(pubBytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", pubBytes));
  return "owl_" + bytesToBase64Url(digest.slice(0, 12));
}

async function verifyEd25519(
  pubBytes: Uint8Array,
  sigBytes: Uint8Array,
  message: Uint8Array,
): Promise<boolean> {
  if (pubBytes.byteLength !== 32 || sigBytes.byteLength !== 64) return false;
  for (const algo of [{ name: "Ed25519" }, { name: "NODE-ED25519", namedCurve: "NODE-ED25519" }] as const) {
    try {
      const key = await crypto.subtle.importKey("raw", pubBytes, algo, false, ["verify"]);
      return await crypto.subtle.verify(algo, key, sigBytes, message);
    } catch {
      // Try next algorithm identifier if Worker compat runtime differs.
    }
  }
  return false;
}

function hexToSidBytes(sidHex: string): Uint8Array {
  const out = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    out[i] = parseInt(sidHex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function sidBytesToHex(buf: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += buf[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function randomSidHex(): string {
  const buf = new Uint8Array(8);
  crypto.getRandomValues(buf);
  return sidBytesToHex(buf);
}

export class RelayRoom extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/status") {
      const hosts = this.ctx.getWebSockets("host");
      const clients = this.ctx.getWebSockets("client");
      return Response.json({
        ok: true,
        hostId: url.searchParams.get("hostId"),
        online: hosts.length > 0,
        clients: clients.length,
      });
    }

    if (url.pathname !== "/ws") {
      return new Response("Not found", { status: 404 });
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected Upgrade: websocket", { status: 426 });
    }

    const role = url.searchParams.get("role");
    const hostId = url.searchParams.get("hostId") ?? "";

    if (role === "host") {
      const pubB64 = url.searchParams.get("pub") ?? "";
      const tsStr = url.searchParams.get("ts") ?? "";
      const sigB64 = url.searchParams.get("sig") ?? "";
      const pubBytes = base64UrlToBytes(pubB64);
      const sigBytes = base64UrlToBytes(sigB64);
      const ts = Number(tsStr);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!pubBytes || !sigBytes || !Number.isFinite(ts) || Math.abs(nowSec - ts) > MAX_AUTH_SKEW_SEC) {
        return new Response("Invalid host auth params", { status: 401 });
      }
      const expectedId = await deriveHostId(pubBytes);
      if (expectedId !== hostId) {
        return new Response("Host ID does not match public key", { status: 403 });
      }
      const msg = textEncoder.encode(`owlrelay-register-v1:${hostId}:${tsStr}`);
      const ok = await verifyEd25519(pubBytes, sigBytes, msg);
      if (!ok) {
        return new Response("Bad Ed25519 host signature", { status: 403 });
      }

      // Close previous host socket cleanly so one authoritative host owns the room.
      for (const oldHost of this.ctx.getWebSockets("host")) {
        try {
          oldHost.close(1000, "Replaced by newer host connection");
        } catch {
          // ignore
        }
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.serializeAttachment({ role: "host" } satisfies SocketMeta);
      this.ctx.acceptWebSocket(server, ["host"]);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (role === "client") {
      const hosts = this.ctx.getWebSockets("host");
      if (hosts.length === 0) {
        return new Response("Host offline", { status: 503 });
      }
      const sidHex = randomSidHex();
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.serializeAttachment({ role: "client", sidHex } satisfies SocketMeta);
      this.ctx.acceptWebSocket(server, ["client", `sid:${sidHex}`]);
      try {
        hosts[hosts.length - 1].send(JSON.stringify({ type: "client_open", sid: sidHex }));
      } catch {
        server.close(1011, "Host notify failed");
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response("Invalid role", { status: 400 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    if (!meta) return;

    if (meta.role === "client" && meta.sidHex) {
      if (typeof message === "string") {
        // Control ping/pong stays lightweight; ignore unexpected client text frames.
        if (message === "ping") {
          ws.send("pong");
        }
        return;
      }
      const hosts = this.ctx.getWebSockets("host");
      if (hosts.length === 0) {
        ws.close(1001, "Host offline");
        return;
      }
      const payload = new Uint8Array(message);
      const wrapped = new Uint8Array(8 + payload.byteLength);
      wrapped.set(hexToSidBytes(meta.sidHex), 0);
      wrapped.set(payload, 8);
      hosts[hosts.length - 1].send(wrapped);
      return;
    }

    if (meta.role === "host") {
      if (typeof message === "string") {
        if (message === "ping") {
          ws.send("pong");
          return;
        }
        try {
          const ctrl = JSON.parse(message) as { type?: string; sid?: string; reason?: string };
          if (ctrl.type === "client_close" && ctrl.sid) {
            for (const c of this.ctx.getWebSockets(`sid:${ctrl.sid}`)) {
              c.close(1000, ctrl.reason ?? "Host closed stream");
            }
          }
        } catch {
          // ignore malformed control string
        }
        return;
      }
      const bytes = new Uint8Array(message);
      if (bytes.byteLength < 8) return;
      const sidHex = sidBytesToHex(bytes.subarray(0, 8));
      const payload = bytes.subarray(8);
      const targets = this.ctx.getWebSockets(`sid:${sidHex}`);
      for (const c of targets) {
        c.send(payload);
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    if (meta?.role === "client" && meta.sidHex) {
      for (const h of this.ctx.getWebSockets("host")) {
        try {
          h.send(JSON.stringify({ type: "client_close", sid: meta.sidHex }));
        } catch {
          // ignore
        }
      }
    } else if (meta?.role === "host") {
      // Only tear down clients if no replacement host socket remains.
      if (this.ctx.getWebSockets("host").filter((h) => h !== ws).length === 0) {
        for (const c of this.ctx.getWebSockets("client")) {
          try {
            c.close(1001, reason || "Host disconnected");
          } catch {
            // ignore
          }
        }
      }
    }
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    await this.webSocketClose(ws, 1011, "WebSocket error");
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health" || url.pathname === "/") {
      if (!env.RELAY_TOKEN) {
        return Response.json(
          { ok: false, service: "owl-relay", error: NOT_CONFIGURED },
          { status: 503 },
        );
      }
      return Response.json({
        ok: true,
        service: "owl-relay",
        protocol: "owlpeer-v1",
        auth: "bearer",
      });
    }

    // Default-deny + bearer token, before any room is looked up or created.
    const denied = await authorize(request, env.RELAY_TOKEN);
    if (denied) return denied;

    const hostId = url.searchParams.get("hostId") ?? "";
    if (!/^owl_[A-Za-z0-9_-]{12,24}$/.test(hostId)) {
      return new Response("Invalid or missing hostId", { status: 400 });
    }

    const id = env.RELAY_ROOMS.idFromName(hostId);
    const stub = env.RELAY_ROOMS.get(id);
    return stub.fetch(request);
  },
};
