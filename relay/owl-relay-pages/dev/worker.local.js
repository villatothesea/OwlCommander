// LOCAL VERIFICATION ONLY (never deployed): the Pages relay handler
// (../lib/relay.js) and the owl-relay Worker's real RelayRoom Durable Object
// in one workerd process. `wrangler pages dev` cannot reach a Durable Object
// in another local dev process reliably, so this stands in for the deployed
// binding (script_name = "owl-relay") when testing on one PC:
//   wrangler dev -c relay/owl-relay-pages/dev/wrangler.local.toml --var RELAY_TOKEN:<token>
import { handleRelay } from "../lib/relay.js";
export { RelayRoom } from "../../owl-relay/src/index.ts";

export default {
  fetch(request, env) {
    const sub = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
    return handleRelay(request, env, sub);
  },
};
