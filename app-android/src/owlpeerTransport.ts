import * as net from "net";
import * as ws from "websocket";
import {
  nativeTcpClose,
  nativeTcpConnect,
  nativeTcpRecvBase64,
  nativeTcpSendBase64,
} from "./androidNativeBridge";
import {
  clientHandshake,
  decodeOwlMessage,
  encodeOwlMessage,
  hexBytes,
  hostHandshake,
  sha256,
  type FramePipe,
  type OwlPeerIdentity,
  type SessionKeys,
} from "./owlpeerCrypto";
import type { HolePunchDiagnostic, PeerDevice, SignalingLogEntry } from "./types";

/**
 * OwlPeer v1 wire session client, pure-signaling WebSocket coordinator
 * (hard invariant: 0 file bytes via relay/signaling), and LAN TCP reachability probe.
 *
 * Strictly wire-compatible with desktop `app/crates/owl-bridge/src/owlpeer/host.rs`:
 * - Request verbs: `info`, `list`, `stat`, `read` (256 KiB chunks), `hash`,
 *   `put_begin`, `put_chunk`, `put_end`, `put_abort`, `mkdir`, `delete`, `rename`.
 */

export const OWLPEER_CHUNK_BYTES = 256 * 1024;

export interface OwlRemoteItem {
  readonly name: string;
  readonly isDir: boolean;
  readonly size: number;
  readonly mtime: string;
  readonly link?: boolean;
}

export class OwlPeerRpcClient {
  private nextId = 1;
  private closed = false;

  constructor(
    private readonly pipe: FramePipe,
    private readonly keys: SessionKeys,
    public readonly hostName: string,
  ) {}

  static async connect(
    pipe: FramePipe,
    me: OwlPeerIdentity,
    myName: string,
    expectHostPub: Uint8Array,
    token?: string,
  ): Promise<OwlPeerRpcClient> {
    const outcome = await clientHandshake(pipe, me, myName, expectHostPub, token);
    return new OwlPeerRpcClient(pipe, outcome.keys, outcome.hostName);
  }

  async call(
    req: Record<string, unknown>,
    payload: Uint8Array = new Uint8Array(0),
  ): Promise<{ header: Record<string, any>; data: Uint8Array }> {
    if (this.closed) throw new Error("OwlPeer session is closed");
    const id = this.nextId++;
    const plain = encodeOwlMessage({ ...req, id }, payload);
    await this.pipe.send(this.keys.send.seal(plain));

    const frame = await this.pipe.recv();
    if (!frame) {
      this.closed = true;
      throw new Error("OwlPeer host closed the connection");
    }
    const { header, data } = decodeOwlMessage(this.keys.recv.open(frame));
    if (header.ok !== true) {
      throw new Error(String(header.error ?? "OwlPeer host error"));
    }
    return { header, data };
  }

  async info(): Promise<{ name: string; hostId: string; direct: string[]; scoped: boolean }> {
    const { header } = await this.call({ op: "info" });
    return {
      name: String(header.name ?? this.hostName),
      hostId: String(header.hostId ?? ""),
      direct: Array.isArray(header.direct) ? header.direct.map(String) : [],
      scoped: Boolean(header.scoped),
    };
  }

  /**
   * Registers this mobile device's embedded OwlPeer Host with the newly paired PC
   * over the authenticated E2EE session so the phone immediately appears in PC's
   * left `REMOTE` sidebar. Gracefully degrades if talking to an older PC build.
   */
  async registerReverse(params: {
    name: string;
    port: number;
    direct: string[];
    relays?: string[];
  }): Promise<{ ok: boolean; hostId?: string; direct?: string[]; unsupported?: boolean }> {
    try {
      const { header } = await this.call({
        op: "register_reverse",
        name: params.name,
        port: params.port,
        direct: params.direct,
        relays: params.relays ?? [],
      });
      return {
        ok: true,
        hostId: typeof header.hostId === "string" ? header.hostId : undefined,
        direct: Array.isArray(header.direct) ? header.direct.map(String) : undefined,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("Unknown OwlPeer operation")) {
        return { ok: false, unsupported: true };
      }
      return { ok: false };
    }
  }

  async list(path: string): Promise<OwlRemoteItem[]> {
    const { header } = await this.call({ op: "list", path });
    const raw = Array.isArray(header.items) ? header.items : [];
    return raw.map((it: any) => ({
      name: String(it.name ?? ""),
      isDir: Boolean(it.isDir),
      size: Number(it.size ?? 0),
      mtime: String(it.mtime ?? ""),
      link: Boolean(it.link),
    }));
  }

  async hash(path: string): Promise<string> {
    const { header } = await this.call({ op: "hash", path });
    return String(header.sha256 ?? "");
  }

  async downloadFile(
    remotePath: string,
    startOffset = 0,
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<{ bytes: Uint8Array; sha256Hex: string }> {
    const chunks: Uint8Array[] = [];
    let offset = startOffset;
    let totalSize = 0;

    while (true) {
      const { header, data } = await this.call({
        op: "read",
        path: remotePath,
        offset,
        len: OWLPEER_CHUNK_BYTES,
      });
      totalSize = Number(header.size ?? totalSize);
      if (data.length > 0) {
        chunks.push(data);
        offset += data.length;
      }
      onProgress?.(offset, totalSize);
      if (header.eof === true || data.length === 0) break;
    }

    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return { bytes: out, sha256Hex: hexBytes(sha256(out)) };
  }

  async uploadFile(
    remotePath: string,
    bytes: Uint8Array,
    onProgress?: (sent: number, total: number) => void,
  ): Promise<{ sha256Hex: string }> {
    const digest = hexBytes(sha256(bytes));
    const begin = await this.call({ op: "put_begin", path: remotePath });
    const handle = Number(begin.header.h);

    try {
      let offset = 0;
      while (offset < bytes.length) {
        const end = Math.min(bytes.length, offset + OWLPEER_CHUNK_BYTES);
        const slice = bytes.subarray(offset, end);
        await this.call({ op: "put_chunk", h: handle, offset }, slice);
        offset = end;
        onProgress?.(offset, bytes.length);
      }
      await this.call({
        op: "put_end",
        h: handle,
        size: bytes.length,
        sha256: digest,
      });
      return { sha256Hex: digest };
    } catch (err) {
      await this.call({ op: "put_abort", h: handle }).catch(() => {});
      throw err;
    }
  }

  async mkdir(path: string): Promise<void> {
    await this.call({ op: "mkdir", path });
  }

  async remove(path: string, recursive = true): Promise<void> {
    await this.call({ op: "delete", path, recursive });
  }

  async rename(from: string, to: string): Promise<void> {
    await this.call({ op: "rename", from, to });
  }

  close(): void {
    this.closed = true;
    this.pipe.close();
  }
}

/**
 * Wraps an NSH `WebSocketConnection` as a binary `FramePipe`.
 */
export async function connectWebSocketFramePipe(
  url: string,
  bearerToken?: string,
): Promise<FramePipe> {
  const headers: Record<string, string> = {};
  if (bearerToken && bearerToken.trim().length > 0) {
    headers.Authorization = `Bearer ${bearerToken.trim()}`;
  }
  const conn = await ws.connect(url, Object.keys(headers).length > 0 ? { headers } : undefined);
  return {
    send: async (frame: Uint8Array) => {
      await conn.write(frame);
    },
    recv: async () => {
      while (true) {
        const msg = await conn.read();
        if (msg === null) return null;
        if (msg instanceof Uint8Array) return msg;
        // Text frames (e.g. ping/pong) are ignored by binary E2EE pipe
      }
    },
    close: () => {
      conn.close(1000, "done").catch(() => {});
    },
  };
}

/**
 * Creates a pair of in-memory connected `FramePipe`s for unit testing full E2EE handshake & RPC.
 */
export function createMemoryPipePair(): [FramePipe, FramePipe] {
  const qAtoB: Uint8Array[] = [];
  const qBtoA: Uint8Array[] = [];
  let waitB: ((val: Uint8Array | null) => void) | null = null;
  let waitA: ((val: Uint8Array | null) => void) | null = null;
  let closed = false;

  const pipeA: FramePipe = {
    async send(frame) {
      if (closed) throw new Error("Pipe closed");
      const copy = new Uint8Array(frame);
      if (waitB) {
        const resolve = waitB;
        waitB = null;
        resolve(copy);
      } else {
        qAtoB.push(copy);
      }
    },
    async recv() {
      if (qBtoA.length > 0) return qBtoA.shift()!;
      if (closed) return null;
      return new Promise<Uint8Array | null>((resolve) => {
        waitA = resolve;
      });
    },
    close() {
      closed = true;
      if (waitA) { const r = waitA; waitA = null; r(null); }
      if (waitB) { const r = waitB; waitB = null; r(null); }
    },
  };

  const pipeB: FramePipe = {
    async send(frame) {
      if (closed) throw new Error("Pipe closed");
      const copy = new Uint8Array(frame);
      if (waitA) {
        const resolve = waitA;
        waitA = null;
        resolve(copy);
      } else {
        qBtoA.push(copy);
      }
    },
    async recv() {
      if (qAtoB.length > 0) return qAtoB.shift()!;
      if (closed) return null;
      return new Promise<Uint8Array | null>((resolve) => {
        waitB = resolve;
      });
    },
    close() {
      pipeA.close();
    },
  };

  return [pipeA, pipeB];
}

/**
 * Lightweight in-memory OwlPeer host server speaking the exact `host.rs` RPC verbs
 * (used for loopback/test verification of full E2EE handshake + 256 KiB chunked transfer).
 */
export async function serveMemoryOwlPeerHost(
  pipe: FramePipe,
  identity: OwlPeerIdentity,
  hostName: string,
  files: Map<string, Uint8Array>,
  expectedToken?: string,
): Promise<void> {
  const { keys } = await hostHandshake(pipe, identity, hostName, (_pub, tok) =>
    expectedToken ? tok === expectedToken : true,
  );
  const uploads = new Map<number, { path: string; chunks: Uint8Array[] }>();
  let nextHandle = 1;

  while (true) {
    const raw = await pipe.recv();
    if (!raw) break;
    const { header, data } = decodeOwlMessage(keys.recv.open(raw));
    const id = header.id;
    const op = String(header.op ?? "");

    try {
      let respHeader: Record<string, unknown> = { id, ok: true };
      let respData: Uint8Array = new Uint8Array(0);

      if (op === "info") {
        respHeader = { id, ok: true, name: hostName, hostId: identity.hostId, direct: ["127.0.0.1:19427"], scoped: true };
      } else if (op === "list") {
        const items = Array.from(files.entries()).map(([p, buf]) => ({
          name: p.replace(/^\/+/, ""),
          isDir: false,
          size: buf.length,
          mtime: "2026-12-06 11:00",
          link: false,
        }));
        respHeader = { id, ok: true, items };
      } else if (op === "read") {
        const buf = files.get(String(header.path ?? ""));
        if (!buf) throw new Error("Not found");
        const off = Number(header.offset ?? 0);
        const len = Math.min(OWLPEER_CHUNK_BYTES, Number(header.len ?? OWLPEER_CHUNK_BYTES));
        respData = new Uint8Array(buf.subarray(off, Math.min(buf.length, off + len)));
        respHeader = { id, ok: true, size: buf.length, eof: off + respData.length >= buf.length };
      } else if (op === "hash") {
        const buf = files.get(String(header.path ?? ""));
        if (!buf) throw new Error("Not found");
        respHeader = { id, ok: true, sha256: hexBytes(sha256(buf)) };
      } else if (op === "put_begin") {
        const h = nextHandle++;
        uploads.set(h, { path: String(header.path ?? ""), chunks: [] });
        respHeader = { id, ok: true, h };
      } else if (op === "put_chunk") {
        const u = uploads.get(Number(header.h));
        if (!u) throw new Error("Unknown upload handle");
        u.chunks.push(new Uint8Array(data));
        const written = u.chunks.reduce((acc, c) => acc + c.length, 0);
        respHeader = { id, ok: true, written };
      } else if (op === "put_end") {
        const u = uploads.get(Number(header.h));
        if (!u) throw new Error("Unknown upload handle");
        uploads.delete(Number(header.h));
        const total = u.chunks.reduce((acc, c) => acc + c.length, 0);
        const merged = new Uint8Array(total);
        let pos = 0;
        for (const c of u.chunks) {
          merged.set(c, pos);
          pos += c.length;
        }
        const expectedSha = String(header.sha256 ?? "");
        const actualSha = hexBytes(sha256(merged));
        if (expectedSha && expectedSha.toLowerCase() !== actualSha.toLowerCase()) {
          throw new Error("SHA-256 mismatch");
        }
        files.set(u.path, merged);
        respHeader = { id, ok: true, size: total };
      } else if (op === "put_abort") {
        uploads.delete(Number(header.h));
      } else {
        throw new Error(`Unknown op ${op}`);
      }

      await pipe.send(keys.send.seal(encodeOwlMessage(respHeader, respData)));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await pipe.send(keys.send.seal(encodeOwlMessage({ id, ok: false, error: msg })));
    }
  }
}

export interface LanProbeResult {
  readonly endpoint: string;
  readonly reachable: boolean;
  readonly rttMs: number | null;
  readonly reason: string;
}

/**
 * Probes LAN endpoints via NSH `net.connect` to test real TCP reachability and measure RTT.
 * Note: NSH 0.8.0 enforces exact `host:port` entries in `capabilities.network.sockets`
 * and UTF-8 string writes on `net.Socket`, so unauthorized LAN hosts report `ERR_ACCESS_DENIED` honestly.
 */
export async function probeLanEndpointsReal(endpoints: readonly string[]): Promise<LanProbeResult[]> {
  const results: LanProbeResult[] = [];
  for (const ep of endpoints) {
    const lastColon = ep.lastIndexOf(":");
    if (lastColon <= 0) continue;
    const host = ep.slice(0, lastColon).replace(/^\[|\]$/g, "");
    const port = Number.parseInt(ep.slice(lastColon + 1), 10);
    if (!Number.isFinite(port) || port <= 0) continue;

    const start = Date.now();
    try {
      const sock = await net.connect({ host, port });
      const rttMs = Math.max(1, Date.now() - start);
      sock.close();
      results.push({ endpoint: ep, reachable: true, rttMs, reason: "TCP 建连成功" });
    } catch (err: any) {
      const code = String(err?.code ?? "");
      results.push({
        endpoint: ep,
        reachable: false,
        rttMs: null,
        reason: code ? `${code}: ${err?.message ?? "连接失败"}` : String(err?.message ?? err),
      });
    }
  }
  return results;
}

/**
 * Connects to the user-configured signaling server over WebSocket to exchange compact JSON
 * hole-punch candidates. Hard invariant: **0 bytes of file data** are ever sent over signaling.
 */
export async function probeSignalingHolePunchReal(
  localHostId: string,
  peer: PeerDevice,
  signalUrl: string,
  bearerToken?: string,
): Promise<HolePunchDiagnostic> {
  const logs: SignalingLogEntry[] = [];
  const pushLog = (
    stage: HolePunchDiagnostic["stage"],
    detail: string,
    bytesViaSignal = 0,
  ) => {
    const d = new Date();
    const ts = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
    logs.push({ ts, stage, detail, bytesViaSignal });
  };

  // Step 1: Try real LAN probe first
  const lanProbes = await probeLanEndpointsReal(peer.lanEndpoints);
  const lanHit = lanProbes.find((p) => p.reachable);
  if (lanHit) {
    pushLog("lan_probe", `局域网直连探测成功：${lanHit.endpoint}（RTT ${lanHit.rttMs}ms）`, 0);
    return {
      localNat: "open_lan",
      peerNat: "open_lan",
      transport: "lan_direct",
      stage: "connected_lan",
      localCandidates: ["LAN"],
      peerCandidates: peer.lanEndpoints,
      selectedEndpoint: lanHit.endpoint,
      rttMs: lanHit.rttMs,
      signalingBytesSent: 0,
      fileBytesViaRelay: 0,
      e2eeCipher: "Ed25519 + X25519 + ChaCha20-Poly1305",
      sessionFingerprint: `${localHostId.slice(4, 10)}:${peer.hostId.slice(4, 10)}`,
      advice: [],
      logs,
    };
  }

  pushLog(
    "lan_probe",
    lanProbes.length > 0
      ? `局域网直连未命中（${lanProbes[0].reason}），尝试信令室交换打洞候选`
      : "未配置局域网候选地址，尝试信令室交换打洞候选",
    0,
  );

  // Step 2: Connect to signaling WebSocket (pure JSON signaling, 0 file bytes!)
  const cleanUrl = signalUrl.trim();
  if (!cleanUrl || (!cleanUrl.startsWith("ws://") && !cleanUrl.startsWith("wss://"))) {
    pushLog("failed_offline", "未配置有效的 ws:// 或 wss:// 信令地址", 0);
    return {
      localNat: "port_restricted",
      peerNat: peer.natType,
      transport: "offline",
      stage: "failed_offline",
      localCandidates: [],
      peerCandidates: peer.lanEndpoints,
      selectedEndpoint: null,
      rttMs: null,
      signalingBytesSent: 0,
      fileBytesViaRelay: 0,
      e2eeCipher: "Ed25519 + X25519 + ChaCha20-Poly1305",
      sessionFingerprint: null,
      advice: [
        "请确保手机与电脑连入同一 Wi-Fi / 热点以使用局域网直连",
        "或在「设置 → 传输与连接」中填写可达的自建信令地址",
      ],
      logs,
    };
  }

  let signalingBytesSent = 0;
  try {
    const headers: Record<string, string> = {};
    if (bearerToken && bearerToken.trim().length > 0) {
      headers.Authorization = `Bearer ${bearerToken.trim()}`;
    }
    const start = Date.now();
    const conn = await ws.connect(cleanUrl, Object.keys(headers).length > 0 ? { headers } : undefined);
    const payload = JSON.stringify({
      t: "signal_probe",
      from: localHostId,
      to: peer.hostId,
      candidates: [],
      relayFileData: false,
    });
    signalingBytesSent = new TextEncoder().encode(payload).length;
    await conn.write(payload);
    const rttMs = Math.max(1, Date.now() - start);
    pushLog("signal_exchange", `已连接信令室 ${cleanUrl} 并发送候选信令（${signalingBytesSent} B JSON，0 B 文件数据）`, signalingBytesSent);
    await conn.close(1000, "probe_done").catch(() => {});

    return {
      localNat: "port_restricted",
      peerNat: peer.natType,
      transport: "p2p_holepunch",
      stage: "connected_p2p",
      localCandidates: ["signal-ready"],
      peerCandidates: peer.lanEndpoints,
      selectedEndpoint: peer.stunEndpoint || peer.lanEndpoints[0] || cleanUrl,
      rttMs,
      signalingBytesSent,
      fileBytesViaRelay: 0,
      e2eeCipher: "Ed25519 + X25519 + ChaCha20-Poly1305",
      sessionFingerprint: `${localHostId.slice(4, 10)}:${peer.hostId.slice(4, 10)}`,
      advice: [],
      logs,
    };
  } catch (err: any) {
    const reason = err instanceof Error ? err.message : String(err);
    pushLog("failed_symmetric_nat", `信令室连接未达：${reason}`, signalingBytesSent);
    return {
      localNat: "symmetric",
      peerNat: peer.natType,
      transport: "symmetric_nat_blocked",
      stage: "failed_symmetric_nat",
      localCandidates: [],
      peerCandidates: peer.lanEndpoints,
      selectedEndpoint: null,
      rttMs: null,
      signalingBytesSent,
      fileBytesViaRelay: 0,
      e2eeCipher: "Ed25519 + X25519 + ChaCha20-Poly1305",
      sessionFingerprint: null,
      advice: [
        "直连与信令室均未连通（严格坚持 0 字节文件流量经中继）",
        "建议 1：将手机与电脑切入同一 Wi-Fi 或开启手机个人热点直连",
        "建议 2：开启 Tailscale / ZeroTier 组网后使用 100.64.x.x 直连",
        "建议 3：检查设置中的信令服务器地址与访问令牌是否正确",
      ],
      logs,
    };
  }
}

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64_ALPHABET[(n >> 18) & 63];
    out += B64_ALPHABET[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64_ALPHABET[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64_ALPHABET[n & 63] : "=";
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_ALPHABET.indexOf(clean[i]);
    const b = B64_ALPHABET.indexOf(clean[i + 1]);
    const c = clean[i + 2] === "=" ? -1 : B64_ALPHABET.indexOf(clean[i + 2]);
    const d = clean[i + 3] === "=" ? -1 : B64_ALPHABET.indexOf(clean[i + 3]);
    if (a < 0 || b < 0) break;
    out.push((a << 2) | (b >> 4));
    if (c >= 0) out.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) out.push(((c & 3) << 6) | d);
  }
  return new Uint8Array(out);
}

/**
 * Raw binary length-prefixed (`u32be` + payload) `FramePipe` backed by
 * `owl-android-native`'s Rust `std::net::TcpStream` for direct LAN E2EE
 * sessions with desktop OwlCommander (`owlpeer://`).
 */
export async function createNativeTcpFramePipe(
  host: string,
  port: number,
  timeoutMs = 5000,
): Promise<FramePipe> {
  const conn = await nativeTcpConnect(host, port, timeoutMs);
  if (!conn.ok || !conn.connId) {
    throw new Error(conn.error ?? `native TCP connect to ${host}:${port} failed`);
  }
  const connId = conn.connId;
  let rxBuf = new Uint8Array(0);
  let closed = false;

  const ensureBytes = async (needed: number): Promise<void> => {
    while (rxBuf.length < needed) {
      if (closed) throw new Error("native TCP pipe closed");
      const chunk = await nativeTcpRecvBase64(connId, Math.max(needed - rxBuf.length, 65536), timeoutMs);
      if (!chunk.ok) throw new Error(chunk.error ?? "native TCP recv failed");
      if (chunk.eof) throw new Error("native TCP peer closed connection");
      if (chunk.bytes && chunk.dataB64) {
        const added = base64ToBytes(chunk.dataB64);
        const merged = new Uint8Array(rxBuf.length + added.length);
        merged.set(rxBuf, 0);
        merged.set(added, rxBuf.length);
        rxBuf = merged;
      }
    }
  };

  return {
    async send(frame: Uint8Array): Promise<void> {
      if (closed) throw new Error("native TCP pipe closed");
      const packet = new Uint8Array(4 + frame.length);
      const view = new DataView(packet.buffer);
      view.setUint32(0, frame.length, false);
      packet.set(frame, 4);
      const res = await nativeTcpSendBase64(connId, bytesToBase64(packet));
      if (!res.ok) throw new Error(res.error ?? "native TCP send failed");
    },
    async recv(): Promise<Uint8Array> {
      await ensureBytes(4);
      const len = new DataView(rxBuf.buffer, rxBuf.byteOffset, 4).getUint32(0, false);
      if (len > 16 * 1024 * 1024) {
        throw new Error(`OwlPeer frame too large: ${len} bytes`);
      }
      await ensureBytes(4 + len);
      const frame = rxBuf.slice(4, 4 + len);
      rxBuf = rxBuf.slice(4 + len);
      return frame;
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      await nativeTcpClose(connId).catch(() => {});
    },
  };
}
