// Inject the visitor's country code (Cloudflare request.cf) as a meta tag so
// pages can pick a language synchronously — no extra fetch, no flash of English.
// Absent outside Cloudflare (local dev falls back to navigator.language).
export async function onRequest(context) {
  const res = await context.next();
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("text/html")) return res;
  const cc = (context.request.cf && context.request.cf.country) || "";
  return new HTMLRewriter()
    .on("head", {
      element(el) {
        el.append(`<meta name="cf-country" content="${cc}">`, { html: true });
      },
    })
    .transform(res);
}
