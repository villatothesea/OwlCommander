#!/usr/bin/env node
/* Regenerates the UIL10N block inside help.html from the app's own
   translation table (vendor/gpui-component/examples/dock/src/owl_lang.rs).
   Only keys that appear verbatim in help.html are kept, so the embedded
   dictionary stays small. Run from the repo root or Homepage/:
     node Homepage/scripts/help-l10n.mjs            # rewrite in place
     node Homepage/scripts/help-l10n.mjs --check    # exit 1 if stale      */
import {readFileSync, writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {dirname, join} from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const rsPath = join(root, "vendor/gpui-component/examples/dock/src/owl_lang.rs");
const htmlPath = join(root, "Homepage/js/replica.js");

/* ---- parse the Rust TABLE: tuples of 7 string literals ---- */
const rs = readFileSync(rsPath, "utf8");
const tstart = rs.indexOf("static TABLE");
if (tstart < 0) throw new Error("TABLE not found");
const body = rs.slice(tstart);
const unescape = s => s.replace(/\\(.)/g, (m, c) =>
  c === "n" ? "\n" : c === "t" ? "\t" : c === "r" ? "\r" : c);
const strings = [];
{
  const end = body.indexOf("\n];");
  const scope = end > 0 ? body.slice(0, end) : body;
  const re = /"((?:[^"\\]|\\.)*)"/g; let m;
  while ((m = re.exec(scope))) {
    const raw = m[1]
      .replace(/\\u\{([0-9a-fA-F]+)\}/g, (m, h) => String.fromCodePoint(parseInt(h, 16)));
    strings.push(unescape(raw));
  }
}
if (strings.length % 7 !== 0) throw new Error(`tuple parse failed: ${strings.length} strings, not a multiple of 7`);
const rows = [];
for (let i = 0; i < strings.length; i += 7) rows.push(strings.slice(i, i + 7));

/* ---- keep keys the replica actually emits ---- */
const html = readFileSync(htmlPath, "utf8");
const dict = {};
let kept = 0;
for (const r of rows) {
  const en = r[0];
  if (!en) continue;
  if (html.includes(en)) { dict[en] = r.slice(1); kept++; }
}
const block = `const UIL10N=${JSON.stringify(dict)};`;

/* ---- splice between markers ---- */
const open = "// @@UIL10N@@";
const close = "// @@/UIL10N@@";
const a = html.indexOf(open), b = html.indexOf(close);
if (a < 0 || b < 0 || b < a) throw new Error("UIL10N markers missing in help.html");
const out = html.slice(0, a + open.length) + "\n" + block + "\n" + html.slice(b);
if (process.argv.includes("--check")) {
  if (out === html) { console.log(`UIL10N up to date (${kept} keys)`); process.exit(0); }
  console.error("UIL10N stale — run node Homepage/scripts/help-l10n.mjs"); process.exit(1);
}
writeFileSync(htmlPath, out);
console.log(`UIL10N: ${rows.length} table rows, ${kept} keys embedded into js/replica.js`);
