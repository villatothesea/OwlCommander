// Relay access control (ADR 0079 addendum B).
//
// Default-deny: a relay whose operator has not set the RELAY_TOKEN secret
// (`wrangler secret put RELAY_TOKEN`) serves nobody. With the secret set,
// every host registration, client connection and status query must present
// `Authorization: Bearer <token>`; anything else is refused with 401 before
// a room is looked up or created. The token is compared in constant time and
// is never logged or echoed.
//
// No Cloudflare-specific imports, so `node --test` can exercise it.

export const NOT_CONFIGURED = "relay not configured";

const TEXT = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };

/** `null` when the request may proceed, else the refusal to return. */
export async function authorize(
  request: Request,
  secret: string | undefined,
): Promise<Response | null> {
  if (!secret) {
    return new Response(NOT_CONFIGURED, { status: 503, headers: TEXT });
  }
  const header = request.headers.get("Authorization") ?? "";
  const m = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header);
  if (!m || !(await tokenEquals(m[1], secret))) {
    return new Response("Unauthorized", {
      status: 401,
      headers: { ...TEXT, "WWW-Authenticate": 'Bearer realm="owl-relay"' },
    });
  }
  return null;
}

/**
 * Constant-time comparison: both sides are hashed to 32 bytes first, so the
 * loop length never depends on the secret or the guess.
 */
export async function tokenEquals(given: string, secret: string): Promise<boolean> {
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
