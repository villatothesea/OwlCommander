import json

SRC = 'Homepage/_reference/iconset.json'
OUT = 'Homepage/js/icons.js'
BT = chr(96)   # backtick
DL = chr(36) + '{'

d = json.load(open(SRC, encoding='utf-8'))
lines = [
    "// Lucide icon glyphs (MIT) extracted from the vendored gpui-component asset set.",
    "// The simulated application uses the exact same glyphs as the native toolbar.",
    "export const ICON_GLYPHS = {",
]
for k in sorted(d):
    v = d[k].replace(BT, chr(92) + BT)
    lines.append('  "' + k + '": ' + BT + v + BT + ',')
lines.append("};")
lines.append("")
lines.append("export function icon(name, size = 16) {")
lines.append("  const g = ICON_GLYPHS[name] || ICON_GLYPHS['square-terminal'];")
lines.append('  return ' + BT + '<svg viewBox="0 0 24 24" width="' + DL + 'size}" height="' + DL + 'size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + DL + 'g}</svg>' + BT + ';')
lines.append("}")
lines.append("")
open(OUT, 'w', encoding='utf-8').write('\n'.join(lines))
print('written', len(d), 'glyphs ->', OUT)
