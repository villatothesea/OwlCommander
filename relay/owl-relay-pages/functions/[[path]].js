// OwlPeer relay Pages project (ADR 0079 Addendum B): the relay protocol at
// the site root — /ws, /status, /health. Separate from the OwlCommander
// homepage project; only this function ships here. See ../README.md.
import { handleRelay } from "../lib/relay.js";

export function onRequest({ request, env, params }) {
  const sub = "/" + [].concat(params.path || []).join("/");
  return handleRelay(request, env, sub);
}
