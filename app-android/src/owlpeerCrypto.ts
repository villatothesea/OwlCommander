import { createHash, createHmac, randomBytes } from "crypto";

/**
 * Wire-compatible OwlPeer v1 cryptography matching desktop Rust
 * `app/crates/owl-bridge/src/owlpeer/crypto.rs` byte-for-byte:
 * - Ed25519 (RFC 8032) identity signing & verification
 * - X25519 (RFC 7748) ephemeral ECDH
 * - HKDF-SHA256 (RFC 5869) directional key derivation
 * - ChaCha20-Poly1305 AEAD (RFC 8439) with strict u64 BE counter nonces
 * - Session message codec `[u32 BE json_len][json][binary payload]`
 */

export const OWLPEER_PROTOCOL = "owlpeer-v1";
const AAD_C2S = new TextEncoder().encode("owlpeer-v1 c2s");
const AAD_S2C = new TextEncoder().encode("owlpeer-v1 s2c");
const INFO_C2S = new TextEncoder().encode("owlpeer-v1 key c2s");
const INFO_S2C = new TextEncoder().encode("owlpeer-v1 key s2c");
const PREFIX_HOST_SIG = new TextEncoder().encode("owlpeer-host-sig-v1");
const PREFIX_CLIENT_AUTH = new TextEncoder().encode("owlpeer-client-auth-v1");

const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder("utf-8", { fatal: false });

// ---------------------------------------------------------------------------
// Base64url & Byte Helpers
// ---------------------------------------------------------------------------

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64_LOOKUP = (() => {
  const lut = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_ALPHABET.length; i++) {
    lut[B64_ALPHABET.charCodeAt(i)] = i;
  }
  lut["+".charCodeAt(0)] = 62;
  lut["/".charCodeAt(0)] = 63;
  return lut;
})();

export function b64url(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      B64_ALPHABET[(n >>> 18) & 63] +
      B64_ALPHABET[(n >>> 12) & 63] +
      B64_ALPHABET[(n >>> 6) & 63] +
      B64_ALPHABET[n & 63];
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i] << 16;
    out += B64_ALPHABET[(n >>> 18) & 63] + B64_ALPHABET[(n >>> 12) & 63];
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out +=
      B64_ALPHABET[(n >>> 18) & 63] +
      B64_ALPHABET[(n >>> 12) & 63] +
      B64_ALPHABET[(n >>> 6) & 63];
  }
  return out;
}

export function unb64url(input: string): Uint8Array {
  const clean = input.trim().replace(/=+$/g, "");
  if (clean.length % 4 === 1) throw new Error("Invalid base64url length");
  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let pos = 0;
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code >= 128 || B64_LOOKUP[code] < 0) throw new Error("Invalid base64url character");
    buf = (buf << 6) | B64_LOOKUP[code];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[pos++] = (buf >>> bits) & 0xff;
    }
  }
  return out;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function hexBytes(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function secureRandomBytes(n: number): Uint8Array {
  const buf = randomBytes(n);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

// ---------------------------------------------------------------------------
// SHA-256, SHA-512, HKDF-SHA256
// ---------------------------------------------------------------------------

export function sha256(data: Uint8Array): Uint8Array {
  const digest = createHash("sha256").update(data).digest();
  return new Uint8Array(digest.buffer, digest.byteOffset, digest.byteLength);
}

export function sha512(data: Uint8Array): Uint8Array {
  const digest = createHash("sha512").update(data).digest();
  return new Uint8Array(digest.buffer, digest.byteOffset, digest.byteLength);
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  const digest = createHmac("sha256", key).update(data).digest();
  return new Uint8Array(digest.buffer, digest.byteOffset, digest.byteLength);
}

export function hkdfSha256(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number,
): Uint8Array {
  const prk = hmacSha256(salt.length > 0 ? salt : new Uint8Array(32), ikm);
  const blocks = Math.ceil(length / 32);
  const out = new Uint8Array(blocks * 32);
  let prev: Uint8Array = new Uint8Array(0);
  for (let i = 1; i <= blocks; i++) {
    prev = new Uint8Array(hmacSha256(prk, concatBytes(prev, info, new Uint8Array([i]))));
    out.set(prev, (i - 1) * 32);
  }
  return out.subarray(0, length);
}

/** Exact match to desktop `crypto.rs::host_id_for`: `owl_` + base64url(sha256(pub)[0..12]). */
export function hostIdForPubKey(pubKey: Uint8Array): string {
  return `owl_${b64url(sha256(pubKey).subarray(0, 12))}`;
}

// ---------------------------------------------------------------------------
// Curve25519 Field Arithmetic (BigInt, p = 2^255 - 19)
// ---------------------------------------------------------------------------

const P25519 = (1n << 255n) - 19n;
const L_ED = (1n << 252n) + 27742317777372353535851937790883648493n;

function modP(a: bigint): bigint {
  const r = a % P25519;
  return r >= 0n ? r : r + P25519;
}

function modL(a: bigint): bigint {
  const r = a % L_ED;
  return r >= 0n ? r : r + L_ED;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

function invP(a: bigint): bigint {
  return modPow(a, P25519 - 2n, P25519);
}

function bytesToBigIntLE(bytes: Uint8Array): bigint {
  let v = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    v = (v << 8n) | BigInt(bytes[i]);
  }
  return v;
}

function bigIntToBytesLE(val: bigint, len: number): Uint8Array {
  const out = new Uint8Array(len);
  let v = val;
  for (let i = 0; i < len; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

// ---------------------------------------------------------------------------
// X25519 (RFC 7748)
// ---------------------------------------------------------------------------

function clampX25519Scalar(scalar: Uint8Array): bigint {
  const s = new Uint8Array(scalar);
  s[0] &= 248;
  s[31] &= 127;
  s[31] |= 64;
  return bytesToBigIntLE(s);
}

export function x25519ScalarMult(scalarBytes: Uint8Array, uBytes: Uint8Array): Uint8Array {
  if (scalarBytes.length !== 32 || uBytes.length !== 32) {
    throw new Error("X25519 requires 32-byte scalar and 32-byte point");
  }
  const k = clampX25519Scalar(scalarBytes);
  const uCopy = new Uint8Array(uBytes);
  uCopy[31] &= 127;
  const x1 = modP(bytesToBigIntLE(uCopy));

  let x2 = 1n;
  let z2 = 0n;
  let x3 = x1;
  let z3 = 1n;
  let swap = 0n;
  const a24 = 121665n;

  for (let t = 254; t >= 0; t--) {
    const kt = (k >> BigInt(t)) & 1n;
    swap ^= kt;
    if (swap === 1n) {
      [x2, x3] = [x3, x2];
      [z2, z3] = [z3, z2];
    }
    swap = kt;

    const A = modP(x2 + z2);
    const AA = modP(A * A);
    const B = modP(x2 - z2);
    const BB = modP(B * B);
    const E = modP(AA - BB);
    const C = modP(x3 + z3);
    const D = modP(x3 - z3);
    const DA = modP(D * A);
    const CB = modP(C * B);
    const x3Next = modP((DA + CB) * (DA + CB));
    const z3Next = modP(x1 * modP((DA - CB) * (DA - CB)));
    const x2Next = modP(AA * BB);
    const z2Next = modP(E * modP(AA + a24 * E));

    x2 = x2Next;
    z2 = z2Next;
    x3 = x3Next;
    z3 = z3Next;
  }

  if (swap === 1n) {
    [x2, x3] = [x3, x2];
    [z2, z3] = [z3, z2];
  }

  const res = modP(x2 * invP(z2));
  return bigIntToBytesLE(res, 32);
}

const X25519_BASEPOINT = (() => {
  const bp = new Uint8Array(32);
  bp[0] = 9;
  return bp;
})();

export function x25519PublicKey(privateKey: Uint8Array): Uint8Array {
  return x25519ScalarMult(privateKey, X25519_BASEPOINT);
}

// ---------------------------------------------------------------------------
// Ed25519 (RFC 8032)
// ---------------------------------------------------------------------------

const D_ED = modP(-121665n * invP(121666n));
const D2_ED = modP(2n * D_ED);
const SQRT_M1 = modPow(2n, (P25519 - 1n) / 4n, P25519);

interface ExtPoint {
  X: bigint;
  Y: bigint;
  Z: bigint;
  T: bigint;
}

const ED_IDENTITY: ExtPoint = { X: 0n, Y: 1n, Z: 1n, T: 0n };

const ED_GY = modP(4n * invP(5n));
const ED_GX = (() => {
  const y2 = modP(ED_GY * ED_GY);
  const u = modP(y2 - 1n);
  const v = modP(D_ED * y2 + 1n);
  let x = modPow(modP(u * invP(v)), (P25519 + 3n) / 8n, P25519);
  if (modP(v * x * x) !== u) x = modP(x * SQRT_M1);
  if ((x & 1n) !== 0n) x = P25519 - x;
  return x;
})();

const ED_BASE: ExtPoint = {
  X: ED_GX,
  Y: ED_GY,
  Z: 1n,
  T: modP(ED_GX * ED_GY),
};

function edAdd(p: ExtPoint, q: ExtPoint): ExtPoint {
  const A = modP((p.Y - p.X) * (q.Y - q.X));
  const B = modP((p.Y + p.X) * (q.Y + q.X));
  const C = modP(p.T * D2_ED * q.T);
  const D = modP(2n * p.Z * q.Z);
  const E = modP(B - A);
  const F = modP(D - C);
  const G = modP(D + C);
  const H = modP(B + A);
  return {
    X: modP(E * F),
    Y: modP(G * H),
    Z: modP(F * G),
    T: modP(E * H),
  };
}

function edScalarMult(point: ExtPoint, scalar: bigint): ExtPoint {
  let acc = ED_IDENTITY;
  let addend = point;
  let k = scalar;
  while (k > 0n) {
    if ((k & 1n) === 1n) acc = edAdd(acc, addend);
    addend = edAdd(addend, addend);
    k >>= 1n;
  }
  return acc;
}

function edEncodePoint(p: ExtPoint): Uint8Array {
  const zi = invP(p.Z);
  const x = modP(p.X * zi);
  const y = modP(p.Y * zi);
  const bytes = bigIntToBytesLE(y, 32);
  if ((x & 1n) === 1n) bytes[31] |= 0x80;
  return bytes;
}

function edDecodePoint(bytes: Uint8Array): ExtPoint | null {
  if (bytes.length !== 32) return null;
  const copy = new Uint8Array(bytes);
  const xSign = (copy[31] >>> 7) & 1;
  copy[31] &= 0x7f;
  const y = bytesToBigIntLE(copy);
  if (y >= P25519) return null;

  const y2 = modP(y * y);
  const u = modP(y2 - 1n);
  const v = modP(D_ED * y2 + 1n);
  const uv3 = modP(u * modPow(v, 3n, P25519));
  const uv7 = modP(u * modPow(v, 7n, P25519));
  let x = modP(uv3 * modPow(uv7, (P25519 - 5n) / 8n, P25519));

  const vx2 = modP(v * x * x);
  if (vx2 !== u) {
    if (vx2 === modP(-u)) {
      x = modP(x * SQRT_M1);
    } else {
      return null;
    }
  }
  if (x === 0n && xSign === 1) return null;
  if (Number(x & 1n) !== xSign) x = P25519 - x;
  return { X: x, Y: y, Z: 1n, T: modP(x * y) };
}

function edExpandSeed(seed: Uint8Array): { scalar: bigint; prefix: Uint8Array } {
  const h = sha512(seed);
  const s = new Uint8Array(h.subarray(0, 32));
  s[0] &= 248;
  s[31] &= 127;
  s[31] |= 64;
  return { scalar: bytesToBigIntLE(s), prefix: h.subarray(32, 64) };
}

export function ed25519PublicKeyFromSeed(seed: Uint8Array): Uint8Array {
  if (seed.length !== 32) throw new Error("Ed25519 seed must be 32 bytes");
  const { scalar } = edExpandSeed(seed);
  return edEncodePoint(edScalarMult(ED_BASE, scalar));
}

export function ed25519Sign(seed: Uint8Array, message: Uint8Array): Uint8Array {
  if (seed.length !== 32) throw new Error("Ed25519 seed must be 32 bytes");
  const { scalar, prefix } = edExpandSeed(seed);
  const pub = edEncodePoint(edScalarMult(ED_BASE, scalar));
  const r = modL(bytesToBigIntLE(sha512(concatBytes(prefix, message))));
  const R = edEncodePoint(edScalarMult(ED_BASE, r));
  const k = modL(bytesToBigIntLE(sha512(concatBytes(R, pub, message))));
  const S = modL(r + k * scalar);
  return concatBytes(R, bigIntToBytesLE(S, 32));
}

export function ed25519Verify(
  pubKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (pubKey.length !== 32 || signature.length !== 64) return false;
  const A = edDecodePoint(pubKey);
  const R = edDecodePoint(signature.subarray(0, 32));
  if (!A || !R) return false;
  const S = bytesToBigIntLE(signature.subarray(32, 64));
  if (S >= L_ED) return false;

  const k = modL(bytesToBigIntLE(sha512(concatBytes(signature.subarray(0, 32), pubKey, message))));
  const lhs = edScalarMult(ED_BASE, S);
  const rhs = edAdd(R, edScalarMult(A, k));
  return bytesEqual(edEncodePoint(lhs), edEncodePoint(rhs));
}

// ---------------------------------------------------------------------------
// ChaCha20-Poly1305 AEAD (RFC 8439)
// ---------------------------------------------------------------------------

function rotl32(v: number, n: number): number {
  return ((v << n) | (v >>> (32 - n))) >>> 0;
}

function readU32LE(b: Uint8Array, off: number): number {
  return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
}

function writeU32LE(b: Uint8Array, off: number, v: number): void {
  b[off] = v & 0xff;
  b[off + 1] = (v >>> 8) & 0xff;
  b[off + 2] = (v >>> 16) & 0xff;
  b[off + 3] = (v >>> 24) & 0xff;
}

function chacha20BlockInto(
  k0: number, k1: number, k2: number, k3: number,
  k4: number, k5: number, k6: number, k7: number,
  counter: number,
  n0: number, n1: number, n2: number,
  out: Uint8Array,
  outOff: number,
  input: Uint8Array | null,
  inOff: number,
  take: number,
): void {
  let x0 = 0x61707865, x1 = 0x3320646e, x2 = 0x79622d32, x3 = 0x6b206574;
  let x4 = k0, x5 = k1, x6 = k2, x7 = k3;
  let x8 = k4, x9 = k5, x10 = k6, x11 = k7;
  let x12 = counter >>> 0, x13 = n0, x14 = n1, x15 = n2;

  for (let i = 0; i < 10; i++) {
    // Column rounds
    x0 = (x0 + x4) | 0; x12 ^= x0; x12 = (x12 << 16) | (x12 >>> 16);
    x8 = (x8 + x12) | 0; x4 ^= x8; x4 = (x4 << 12) | (x4 >>> 20);
    x0 = (x0 + x4) | 0; x12 ^= x0; x12 = (x12 << 8) | (x12 >>> 24);
    x8 = (x8 + x12) | 0; x4 ^= x8; x4 = (x4 << 7) | (x4 >>> 25);

    x1 = (x1 + x5) | 0; x13 ^= x1; x13 = (x13 << 16) | (x13 >>> 16);
    x9 = (x9 + x13) | 0; x5 ^= x9; x5 = (x5 << 12) | (x5 >>> 20);
    x1 = (x1 + x5) | 0; x13 ^= x1; x13 = (x13 << 8) | (x13 >>> 24);
    x9 = (x9 + x13) | 0; x5 ^= x9; x5 = (x5 << 7) | (x5 >>> 25);

    x2 = (x2 + x6) | 0; x14 ^= x2; x14 = (x14 << 16) | (x14 >>> 16);
    x10 = (x10 + x14) | 0; x6 ^= x10; x6 = (x6 << 12) | (x6 >>> 20);
    x2 = (x2 + x6) | 0; x14 ^= x2; x14 = (x14 << 8) | (x14 >>> 24);
    x10 = (x10 + x14) | 0; x6 ^= x10; x6 = (x6 << 7) | (x6 >>> 25);

    x3 = (x3 + x7) | 0; x15 ^= x3; x15 = (x15 << 16) | (x15 >>> 16);
    x11 = (x11 + x15) | 0; x7 ^= x11; x7 = (x7 << 12) | (x7 >>> 20);
    x3 = (x3 + x7) | 0; x15 ^= x3; x15 = (x15 << 8) | (x15 >>> 24);
    x11 = (x11 + x15) | 0; x7 ^= x11; x7 = (x7 << 7) | (x7 >>> 25);

    // Diagonal rounds
    x0 = (x0 + x5) | 0; x15 ^= x0; x15 = (x15 << 16) | (x15 >>> 16);
    x10 = (x10 + x15) | 0; x5 ^= x10; x5 = (x5 << 12) | (x5 >>> 20);
    x0 = (x0 + x5) | 0; x15 ^= x0; x15 = (x15 << 8) | (x15 >>> 24);
    x10 = (x10 + x15) | 0; x5 ^= x10; x5 = (x5 << 7) | (x5 >>> 25);

    x1 = (x1 + x6) | 0; x12 ^= x1; x12 = (x12 << 16) | (x12 >>> 16);
    x11 = (x11 + x12) | 0; x6 ^= x11; x6 = (x6 << 12) | (x6 >>> 20);
    x1 = (x1 + x6) | 0; x12 ^= x1; x12 = (x12 << 8) | (x12 >>> 24);
    x11 = (x11 + x12) | 0; x6 ^= x11; x6 = (x6 << 7) | (x6 >>> 25);

    x2 = (x2 + x7) | 0; x13 ^= x2; x13 = (x13 << 16) | (x13 >>> 16);
    x8 = (x8 + x13) | 0; x7 ^= x8; x7 = (x7 << 12) | (x7 >>> 20);
    x2 = (x2 + x7) | 0; x13 ^= x2; x13 = (x13 << 8) | (x13 >>> 24);
    x8 = (x8 + x13) | 0; x7 ^= x8; x7 = (x7 << 7) | (x7 >>> 25);

    x3 = (x3 + x4) | 0; x14 ^= x3; x14 = (x14 << 16) | (x14 >>> 16);
    x9 = (x9 + x14) | 0; x4 ^= x9; x4 = (x4 << 12) | (x4 >>> 20);
    x3 = (x3 + x4) | 0; x14 ^= x3; x14 = (x14 << 8) | (x14 >>> 24);
    x9 = (x9 + x14) | 0; x4 ^= x9; x4 = (x4 << 7) | (x4 >>> 25);
  }

  x0 = (x0 + 0x61707865) | 0; x1 = (x1 + 0x3320646e) | 0;
  x2 = (x2 + 0x79622d32) | 0; x3 = (x3 + 0x6b206574) | 0;
  x4 = (x4 + k0) | 0; x5 = (x5 + k1) | 0; x6 = (x6 + k2) | 0; x7 = (x7 + k3) | 0;
  x8 = (x8 + k4) | 0; x9 = (x9 + k5) | 0; x10 = (x10 + k6) | 0; x11 = (x11 + k7) | 0;
  x12 = (x12 + (counter >>> 0)) | 0; x13 = (x13 + n0) | 0; x14 = (x14 + n1) | 0; x15 = (x15 + n2) | 0;

  if (input !== null && take === 64) {
    out[outOff] = input[inOff] ^ (x0 & 0xff); out[outOff + 1] = input[inOff + 1] ^ ((x0 >>> 8) & 0xff);
    out[outOff + 2] = input[inOff + 2] ^ ((x0 >>> 16) & 0xff); out[outOff + 3] = input[inOff + 3] ^ ((x0 >>> 24) & 0xff);
    out[outOff + 4] = input[inOff + 4] ^ (x1 & 0xff); out[outOff + 5] = input[inOff + 5] ^ ((x1 >>> 8) & 0xff);
    out[outOff + 6] = input[inOff + 6] ^ ((x1 >>> 16) & 0xff); out[outOff + 7] = input[inOff + 7] ^ ((x1 >>> 24) & 0xff);
    out[outOff + 8] = input[inOff + 8] ^ (x2 & 0xff); out[outOff + 9] = input[inOff + 9] ^ ((x2 >>> 8) & 0xff);
    out[outOff + 10] = input[inOff + 10] ^ ((x2 >>> 16) & 0xff); out[outOff + 11] = input[inOff + 11] ^ ((x2 >>> 24) & 0xff);
    out[outOff + 12] = input[inOff + 12] ^ (x3 & 0xff); out[outOff + 13] = input[inOff + 13] ^ ((x3 >>> 8) & 0xff);
    out[outOff + 14] = input[inOff + 14] ^ ((x3 >>> 16) & 0xff); out[outOff + 15] = input[inOff + 15] ^ ((x3 >>> 24) & 0xff);
    out[outOff + 16] = input[inOff + 16] ^ (x4 & 0xff); out[outOff + 17] = input[inOff + 17] ^ ((x4 >>> 8) & 0xff);
    out[outOff + 18] = input[inOff + 18] ^ ((x4 >>> 16) & 0xff); out[outOff + 19] = input[inOff + 19] ^ ((x4 >>> 24) & 0xff);
    out[outOff + 20] = input[inOff + 20] ^ (x5 & 0xff); out[outOff + 21] = input[inOff + 21] ^ ((x5 >>> 8) & 0xff);
    out[outOff + 22] = input[inOff + 22] ^ ((x5 >>> 16) & 0xff); out[outOff + 23] = input[inOff + 23] ^ ((x5 >>> 24) & 0xff);
    out[outOff + 24] = input[inOff + 24] ^ (x6 & 0xff); out[outOff + 25] = input[inOff + 25] ^ ((x6 >>> 8) & 0xff);
    out[outOff + 26] = input[inOff + 26] ^ ((x6 >>> 16) & 0xff); out[outOff + 27] = input[inOff + 27] ^ ((x6 >>> 24) & 0xff);
    out[outOff + 28] = input[inOff + 28] ^ (x7 & 0xff); out[outOff + 29] = input[inOff + 29] ^ ((x7 >>> 8) & 0xff);
    out[outOff + 30] = input[inOff + 30] ^ ((x7 >>> 16) & 0xff); out[outOff + 31] = input[inOff + 31] ^ ((x7 >>> 24) & 0xff);
    out[outOff + 32] = input[inOff + 32] ^ (x8 & 0xff); out[outOff + 33] = input[inOff + 33] ^ ((x8 >>> 8) & 0xff);
    out[outOff + 34] = input[inOff + 34] ^ ((x8 >>> 16) & 0xff); out[outOff + 35] = input[inOff + 35] ^ ((x8 >>> 24) & 0xff);
    out[outOff + 36] = input[inOff + 36] ^ (x9 & 0xff); out[outOff + 37] = input[inOff + 37] ^ ((x9 >>> 8) & 0xff);
    out[outOff + 38] = input[inOff + 38] ^ ((x9 >>> 16) & 0xff); out[outOff + 39] = input[inOff + 39] ^ ((x9 >>> 24) & 0xff);
    out[outOff + 40] = input[inOff + 40] ^ (x10 & 0xff); out[outOff + 41] = input[inOff + 41] ^ ((x10 >>> 8) & 0xff);
    out[outOff + 42] = input[inOff + 42] ^ ((x10 >>> 16) & 0xff); out[outOff + 43] = input[inOff + 43] ^ ((x10 >>> 24) & 0xff);
    out[outOff + 44] = input[inOff + 44] ^ (x11 & 0xff); out[outOff + 45] = input[inOff + 45] ^ ((x11 >>> 8) & 0xff);
    out[outOff + 46] = input[inOff + 46] ^ ((x11 >>> 16) & 0xff); out[outOff + 47] = input[inOff + 47] ^ ((x11 >>> 24) & 0xff);
    out[outOff + 48] = input[inOff + 48] ^ (x12 & 0xff); out[outOff + 49] = input[inOff + 49] ^ ((x12 >>> 8) & 0xff);
    out[outOff + 50] = input[inOff + 50] ^ ((x12 >>> 16) & 0xff); out[outOff + 51] = input[inOff + 51] ^ ((x12 >>> 24) & 0xff);
    out[outOff + 52] = input[inOff + 52] ^ (x13 & 0xff); out[outOff + 53] = input[inOff + 53] ^ ((x13 >>> 8) & 0xff);
    out[outOff + 54] = input[inOff + 54] ^ ((x13 >>> 16) & 0xff); out[outOff + 55] = input[inOff + 55] ^ ((x13 >>> 24) & 0xff);
    out[outOff + 56] = input[inOff + 56] ^ (x14 & 0xff); out[outOff + 57] = input[inOff + 57] ^ ((x14 >>> 8) & 0xff);
    out[outOff + 58] = input[inOff + 58] ^ ((x14 >>> 16) & 0xff); out[outOff + 59] = input[inOff + 59] ^ ((x14 >>> 24) & 0xff);
    out[outOff + 60] = input[inOff + 60] ^ (x15 & 0xff); out[outOff + 61] = input[inOff + 61] ^ ((x15 >>> 8) & 0xff);
    out[outOff + 62] = input[inOff + 62] ^ ((x15 >>> 16) & 0xff); out[outOff + 63] = input[inOff + 63] ^ ((x15 >>> 24) & 0xff);
    return;
  }

  const words = [x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15];
  for (let i = 0; i < take; i++) {
    const b = (words[i >>> 2] >>> ((i & 3) * 8)) & 0xff;
    out[outOff + i] = input !== null ? input[inOff + i] ^ b : b;
  }
}

function chacha20Block(key: Uint8Array, counter: number, nonce: Uint8Array): Uint8Array {
  const out = new Uint8Array(64);
  chacha20BlockInto(
    readU32LE(key, 0), readU32LE(key, 4), readU32LE(key, 8), readU32LE(key, 12),
    readU32LE(key, 16), readU32LE(key, 20), readU32LE(key, 24), readU32LE(key, 28),
    counter,
    readU32LE(nonce, 0), readU32LE(nonce, 4), readU32LE(nonce, 8),
    out, 0, null, 0, 64,
  );
  return out;
}

function chacha20Xor(
  key: Uint8Array,
  counterStart: number,
  nonce: Uint8Array,
  input: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(input.length);
  const k0 = readU32LE(key, 0), k1 = readU32LE(key, 4), k2 = readU32LE(key, 8), k3 = readU32LE(key, 12);
  const k4 = readU32LE(key, 16), k5 = readU32LE(key, 20), k6 = readU32LE(key, 24), k7 = readU32LE(key, 28);
  const n0 = readU32LE(nonce, 0), n1 = readU32LE(nonce, 4), n2 = readU32LE(nonce, 8);
  let counter = counterStart;
  for (let off = 0; off < input.length; off += 64) {
    const take = Math.min(64, input.length - off);
    chacha20BlockInto(k0, k1, k2, k3, k4, k5, k6, k7, counter++, n0, n1, n2, out, off, input, off, take);
  }
  return out;
}

const POLY1305_P = (1n << 130n) - 5n;

/** Exact RFC 8439 Poly1305 MAC (BigInt mod 2^130 - 5, zero subarray churn). */
function poly1305Mac(otk: Uint8Array, msg: Uint8Array): Uint8Array {
  const rBytes = new Uint8Array(otk.subarray(0, 16));
  rBytes[3] &= 15;
  rBytes[7] &= 15;
  rBytes[11] &= 15;
  rBytes[15] &= 15;
  rBytes[4] &= 252;
  rBytes[8] &= 252;
  rBytes[12] &= 252;
  const r = bytesToBigIntLE(rBytes);
  const s = bytesToBigIntLE(otk.subarray(16, 32));

  let acc = 0n;
  const fullEnd = msg.length - (msg.length % 16);
  const fullBit = 1n << 128n;

  for (let off = 0; off < fullEnd; off += 16) {
    const lo = BigInt(readU32LE(msg, off)) | (BigInt(readU32LE(msg, off + 4)) << 32n);
    const hi = BigInt(readU32LE(msg, off + 8)) | (BigInt(readU32LE(msg, off + 12)) << 32n);
    const n = lo | (hi << 64n) | fullBit;
    acc = ((acc + n) * r) % POLY1305_P;
  }

  if (fullEnd < msg.length) {
    const rem = msg.length - fullEnd;
    let n = 0n;
    for (let i = rem - 1; i >= 0; i--) {
      n = (n << 8n) | BigInt(msg[fullEnd + i]);
    }
    n += 1n << BigInt(rem * 8);
    acc = ((acc + n) * r) % POLY1305_P;
  }

  const tag = (acc + s) & ((1n << 128n) - 1n);
  return bigIntToBytesLE(tag, 16);
}

function writeU64LE(buf: Uint8Array, off: number, val: number): void {
  const lo = val >>> 0;
  const hi = Math.floor(val / 0x100000000) >>> 0;
  writeU32LE(buf, off, lo);
  writeU32LE(buf, off + 4, hi);
}

function poly1305AeadInput(aad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  const pad1 = (16 - (aad.length % 16)) % 16;
  const pad2 = (16 - (ciphertext.length % 16)) % 16;
  const total = aad.length + pad1 + ciphertext.length + pad2 + 16;
  const out = new Uint8Array(total);
  let pos = 0;
  out.set(aad, pos);
  pos += aad.length + pad1;
  out.set(ciphertext, pos);
  pos += ciphertext.length + pad2;
  writeU64LE(out, pos, aad.length);
  writeU64LE(out, pos + 8, ciphertext.length);
  return out;
}

export function chacha20Poly1305Seal(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
): Uint8Array {
  const otk = chacha20Block(key, 0, nonce).subarray(0, 32);
  const ciphertext = chacha20Xor(key, 1, nonce, plaintext);
  const tag = poly1305Mac(otk, poly1305AeadInput(aad, ciphertext));
  return concatBytes(ciphertext, tag);
}

export function chacha20Poly1305Open(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  sealed: Uint8Array,
): Uint8Array {
  if (sealed.length < 16) {
    throw new Error("AEAD frame too short");
  }
  const ciphertext = sealed.subarray(0, sealed.length - 16);
  const receivedTag = sealed.subarray(sealed.length - 16);
  const otk = chacha20Block(key, 0, nonce).subarray(0, 32);
  const expectedTag = poly1305Mac(otk, poly1305AeadInput(aad, ciphertext));
  if (!bytesEqual(receivedTag, expectedTag)) {
    throw new Error("Decryption failed (tampered, replayed or out-of-order frame)");
  }
  return chacha20Xor(key, 1, nonce, ciphertext);
}

// ---------------------------------------------------------------------------
// OwlPeer Identity, Directional Channel, Handshake & Codec
// ---------------------------------------------------------------------------

export interface OwlPeerIdentity {
  readonly seed: Uint8Array;
  readonly pubKey: Uint8Array;
  readonly pubB64: string;
  readonly hostId: string;
  sign(msg: Uint8Array): Uint8Array;
}

export function createOwlPeerIdentity(seed?: Uint8Array): OwlPeerIdentity {
  const s = seed ? new Uint8Array(seed) : secureRandomBytes(32);
  if (s.length !== 32) throw new Error("Identity seed must be 32 bytes");
  const pubKey = ed25519PublicKeyFromSeed(s);
  const pubB64 = b64url(pubKey);
  const hostId = hostIdForPubKey(pubKey);
  return {
    seed: s,
    pubKey,
    pubB64,
    hostId,
    sign: (msg: Uint8Array) => ed25519Sign(s, msg),
  };
}

export class DirectionalKey {
  private seq = 0n;
  constructor(
    private readonly rawKey: Uint8Array,
    private readonly aad: Uint8Array,
  ) {}

  private nextNonce(): Uint8Array {
    const seq = this.seq;
    this.seq += 1n;
    const nonce = new Uint8Array(12);
    let v = seq;
    for (let i = 11; i >= 4; i--) {
      nonce[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    return nonce;
  }

  seal(plain: Uint8Array): Uint8Array {
    return chacha20Poly1305Seal(this.rawKey, this.nextNonce(), this.aad, plain);
  }

  open(sealed: Uint8Array): Uint8Array {
    return chacha20Poly1305Open(this.rawKey, this.nextNonce(), this.aad, sealed);
  }
}

export interface SessionKeys {
  readonly send: DirectionalKey;
  readonly recv: DirectionalKey;
}

export function deriveSessionKeys(
  sharedSecret: Uint8Array,
  transcriptHash: Uint8Array,
  isClient: boolean,
): SessionKeys {
  const c2sRaw = hkdfSha256(transcriptHash, sharedSecret, INFO_C2S, 32);
  const s2cRaw = hkdfSha256(transcriptHash, sharedSecret, INFO_S2C, 32);
  const c2s = new DirectionalKey(c2sRaw, AAD_C2S);
  const s2c = new DirectionalKey(s2cRaw, AAD_S2C);
  return isClient ? { send: c2s, recv: s2c } : { send: s2c, recv: c2s };
}

function u32be(n: number): Uint8Array {
  const b = new Uint8Array(4);
  b[0] = (n >>> 24) & 0xff;
  b[1] = (n >>> 16) & 0xff;
  b[2] = (n >>> 8) & 0xff;
  b[3] = n & 0xff;
  return b;
}

export function computeTranscriptHash(
  cpub: Uint8Array,
  ceph: Uint8Array,
  cn: Uint8Array,
  hpub: Uint8Array,
  heph: Uint8Array,
  sn: Uint8Array,
  tok?: string,
): Uint8Array {
  const parts: Uint8Array[] = [utf8Enc.encode(OWLPEER_PROTOCOL), new Uint8Array([0])];
  for (const part of [cpub, ceph, cn, hpub, heph, sn]) {
    parts.push(u32be(part.length), part);
  }
  const tokHash = tok ? sha256(utf8Enc.encode(tok)) : new Uint8Array(32);
  parts.push(tokHash);
  return sha256(concatBytes(...parts));
}

export function encodeOwlMessage(header: Record<string, unknown>, data: Uint8Array = new Uint8Array(0)): Uint8Array {
  const jsonBytes = utf8Enc.encode(JSON.stringify(header));
  return concatBytes(u32be(jsonBytes.length), jsonBytes, data);
}

export function decodeOwlMessage(plain: Uint8Array): { header: Record<string, any>; data: Uint8Array } {
  if (plain.length < 4) throw new Error("Short OwlPeer message");
  const jsonLen =
    ((plain[0] << 24) | (plain[1] << 16) | (plain[2] << 8) | plain[3]) >>> 0;
  if (plain.length < 4 + jsonLen) throw new Error("Truncated OwlPeer message");
  const headerText = utf8Dec.decode(plain.subarray(4, 4 + jsonLen));
  const header = JSON.parse(headerText) as Record<string, any>;
  const data = plain.subarray(4 + jsonLen);
  return { header, data };
}

export interface FramePipe {
  send(frame: Uint8Array): Promise<void>;
  recv(): Promise<Uint8Array | null>;
  close(): void;
}

export interface ClientHandshakeOutcome {
  readonly keys: SessionKeys;
  readonly hostName: string;
  readonly transcriptHash: Uint8Array;
}

export async function clientHandshake(
  pipe: FramePipe,
  me: OwlPeerIdentity,
  myName: string,
  expectHostPub: Uint8Array,
  token?: string,
): Promise<ClientHandshakeOutcome> {
  const ephPriv = secureRandomBytes(32);
  const ceph = x25519PublicKey(ephPriv);
  const cn = secureRandomBytes(32);

  const hello: Record<string, unknown> = {
    t: "hello",
    v: 1,
    cpub: me.pubB64,
    ceph: b64url(ceph),
    cn: b64url(cn),
    name: myName,
  };
  if (token) hello.tok = token;
  await pipe.send(utf8Enc.encode(JSON.stringify(hello)));

  const rawReply = await pipe.recv();
  if (!rawReply) throw new Error("Connection closed during OwlPeer handshake");
  const reply = JSON.parse(utf8Dec.decode(rawReply)) as Record<string, any>;
  if (reply.t === "reject") {
    throw new Error(`Host refused the connection: ${reply.reason ?? "not authorized"}`);
  }
  if (reply.t !== "shello") {
    throw new Error("Unexpected host handshake message");
  }

  const hpub = unb64url(String(reply.hpub ?? ""));
  if (!bytesEqual(hpub, expectHostPub)) {
    throw new Error("Host key mismatch: this is not the paired OwlPeer host");
  }
  const heph = unb64url(String(reply.heph ?? ""));
  const sn = unb64url(String(reply.sn ?? ""));
  const sig = unb64url(String(reply.sig ?? ""));

  const th = computeTranscriptHash(me.pubKey, ceph, cn, hpub, heph, sn, token);
  if (!ed25519Verify(hpub, concatBytes(PREFIX_HOST_SIG, th), sig)) {
    throw new Error("Host signature is invalid");
  }

  const shared = x25519ScalarMult(ephPriv, heph);
  const keys = deriveSessionKeys(shared, th, true);

  const authPayload = utf8Enc.encode(
    JSON.stringify({
      t: "auth",
      sig: b64url(me.sign(concatBytes(PREFIX_CLIENT_AUTH, th))),
    }),
  );
  await pipe.send(keys.send.seal(authPayload));

  const rawOk = await pipe.recv();
  if (!rawOk) throw new Error("Connection closed awaiting host confirmation");
  const ok = JSON.parse(utf8Dec.decode(keys.recv.open(rawOk))) as Record<string, any>;
  if (ok.t !== "ok") {
    throw new Error("Host did not confirm the session");
  }

  return {
    keys,
    hostName: String(ok.name ?? ""),
    transcriptHash: th,
  };
}

export interface HostHandshakeOutcome {
  readonly keys: SessionKeys;
  readonly clientPub: Uint8Array;
  readonly clientName: string;
}

export async function hostHandshake(
  pipe: FramePipe,
  me: OwlPeerIdentity,
  myName: string,
  admit: (clientPub: Uint8Array, token?: string) => boolean,
): Promise<HostHandshakeOutcome> {
  const rawHello = await pipe.recv();
  if (!rawHello) throw new Error("Connection closed before client hello");
  const hello = JSON.parse(utf8Dec.decode(rawHello)) as Record<string, any>;
  if (hello.t !== "hello") throw new Error("Unexpected client handshake message");

  const cpub = unb64url(String(hello.cpub ?? ""));
  const ceph = unb64url(String(hello.ceph ?? ""));
  const cn = unb64url(String(hello.cn ?? ""));
  const tok = typeof hello.tok === "string" ? hello.tok : undefined;
  const clientName = String(hello.name ?? "").slice(0, 64);

  if (cpub.length !== 32 || ceph.length !== 32 || cn.length !== 32) {
    throw new Error("Malformed client handshake keys");
  }
  if (!admit(cpub, tok)) {
    await pipe.send(
      utf8Enc.encode(
        JSON.stringify({
          t: "reject",
          reason: "This device is not paired with the host",
        }),
      ),
    );
    throw new Error("Rejected unauthorized OwlPeer client");
  }

  const ephPriv = secureRandomBytes(32);
  const heph = x25519PublicKey(ephPriv);
  const sn = secureRandomBytes(32);
  const th = computeTranscriptHash(cpub, ceph, cn, me.pubKey, heph, sn, tok);

  const shello = {
    t: "shello",
    v: 1,
    hpub: me.pubB64,
    heph: b64url(heph),
    sn: b64url(sn),
    sig: b64url(me.sign(concatBytes(PREFIX_HOST_SIG, th))),
  };
  await pipe.send(utf8Enc.encode(JSON.stringify(shello)));

  const shared = x25519ScalarMult(ephPriv, ceph);
  const keys = deriveSessionKeys(shared, th, false);

  const rawAuth = await pipe.recv();
  if (!rawAuth) throw new Error("Connection closed before client auth");
  const auth = JSON.parse(utf8Dec.decode(keys.recv.open(rawAuth))) as Record<string, any>;
  const sig = unb64url(String(auth.sig ?? ""));
  if (auth.t !== "auth" || !ed25519Verify(cpub, concatBytes(PREFIX_CLIENT_AUTH, th), sig)) {
    throw new Error("Client failed to prove its identity key");
  }

  await pipe.send(keys.send.seal(utf8Enc.encode(JSON.stringify({ t: "ok", name: myName }))));
  return { keys, clientPub: cpub, clientName };
}
