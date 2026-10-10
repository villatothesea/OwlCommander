// Feedback endpoint for the OwlCommander homepage.
//   POST /api/feedback      — store a submission (JSON or form-encoded)
//   GET  /api/feedback?key= — admin view (requires the FEEDBACK_ADMIN_KEY secret)

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clampLen = (s, n) => String(s || "").trim().slice(0, n);

async function readBody(request) {
  const ct = request.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    try { return await request.json(); } catch { return null; }
  }
  try {
    const f = await request.formData();
    return Object.fromEntries(f.entries());
  } catch { return null; }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const b = await readBody(request);
  if (!b) return Response.json({ ok: false, error: "bad body" }, { status: 400 });

  // Honeypot: bots that fill the hidden "website" field are dropped silently.
  if (b.website) return Response.json({ ok: true });

  const name = clampLen(b.name, 80);
  const email = clampLen(b.email, 120);
  const message = clampLen(b.message, 4000);
  if (!name || !email || !message || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return Response.json({ ok: false, error: "invalid fields" }, { status: 422 });
  }

  await env.DB.prepare(
    "INSERT INTO feedback (name, email, message, lang, country, ua) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(
    name, email, message,
    clampLen(b.lang, 12) || null,
    (request.cf && request.cf.country) || null,
    clampLen(request.headers.get("user-agent"), 200) || null,
  ).run();

  return Response.json({ ok: true });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const key = url.searchParams.get("key") || "";
  if (!env.FEEDBACK_ADMIN_KEY || key !== env.FEEDBACK_ADMIN_KEY) {
    return new Response("not found", { status: 404 });
  }

  const { results } = await env.DB.prepare(
    "SELECT id, name, email, message, lang, country, created_at FROM feedback ORDER BY id DESC LIMIT 500",
  ).all();

  if (url.searchParams.get("format") === "json") {
    return Response.json({ ok: true, results: results || [] });
  }

  const rows = (results || []).map((r) =>
    `<tr><td>${r.id}</td><td>${esc(r.created_at)}</td><td>${esc(r.name)}</td>` +
    `<td><a href="mailto:${esc(r.email)}">${esc(r.email)}</a></td>` +
    `<td>${esc(r.country || "")}</td><td>${esc(r.lang || "")}</td>` +
    `<td class="msg">${esc(r.message)}</td></tr>`,
  ).join("");

  return new Response(`<!DOCTYPE html><html><head><meta charset="utf-8">
<title>OwlCommander feedback</title>
<style>
body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#222}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid #ddd;padding:6px 9px;text-align:left;vertical-align:top}
th{background:#f4f2ec;position:sticky;top:0}
td.msg{white-space:pre-wrap;max-width:520px}
h1{font-size:18px} p{color:#777;font-size:12px}
</style></head><body>
<h1>OwlCommander feedback — ${(results || []).length} entries</h1>
<p>Newest first · max 500 rows · <a href="?key=${esc(key)}&format=json">JSON</a></p>
<table><thead><tr><th>#</th><th>Time (UTC)</th><th>Name</th><th>Email</th><th>CC</th><th>Lang</th><th>Message</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
}
