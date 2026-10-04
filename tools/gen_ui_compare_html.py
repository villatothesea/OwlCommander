"""Generate docs/ui-compare.html — static DuckCommander vs Zeron comparison."""
from __future__ import annotations

import html
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
ASSETS = DOCS / "ui-compare-assets"
DUCK_ICONS_SRC = ROOT / "vendor/gpui-component/examples/dock/src/icons"
MENU_ICONS_RS = ROOT / "vendor/gpui-component/examples/dock/src/menu_icons.rs"
APP_SETTINGS = ROOT / "vendor/gpui-component/examples/dock/src/app_settings.rs"
ZERON_ROOT = ROOT.parent / "Assets" / "zeron-latest"
ZERON_ICONS_SRC = ZERON_ROOT / "crates/ui/assets/icons"
ZERON_FONTS_SRC = ZERON_ROOT / "crates/ui/assets/fonts"

DUCK_ASSETS = "ui-compare-assets/duck-icons"
ZERON_ASSETS = "ui-compare-assets/zeron-icons"
FONT_ASSETS = "ui-compare-assets/fonts"

VERB_ZERON_ICON: dict[str, str | None] = {
    "open": "document.svg",
    "open-with": "widget.svg",
    "cut": None,
    "copy": "copy.svg",
    "paste": "paperclip.svg",
    "paste-shortcut": "paperclip.svg",
    "delete": "trash-bin-minimalistic.svg",
    "rename": "pen.svg",
    "new-folder": "folder.svg",
    "new-text": "document-add.svg",
    "new-shortcut": "document-add.svg",
    "new-zip": "archive-minimalistic.svg",
    "new-file": "document-add.svg",
    "refresh": "refresh.svg",
    "properties": "tuning.svg",
    "open-system-menu": "more-horizontal.svg",
    "send-to": "queue-send.svg",
    "move-to": "folder-with-files.svg",
    "move": "folder-with-files.svg",
    "new-group": "folder.svg",
    "layout-close": "close.svg",
    "layout-equalize": "split-columns.svg",
    "layout-toggle-left": "sidebar-minimalistic-left.svg",
    "layout-toggle-right": "sidebar-minimalistic.svg",
    "edit": "pen-new-square.svg",
    "preview": "eye.svg",
    "undo": "return.svg",
    "redo": None,
}


def esc(s: object) -> str:
    return html.escape("" if s is None else str(s))


def sync_assets() -> None:
    for sub, src in (
        ("duck-icons", DUCK_ICONS_SRC),
        ("zeron-icons", ZERON_ICONS_SRC),
    ):
        dst = ASSETS / sub
        if dst.exists():
            shutil.rmtree(dst)
        if src.is_dir():
            shutil.copytree(src, dst)
    font_dst = ASSETS / "fonts"
    font_dst.mkdir(parents=True, exist_ok=True)
    for name in ("Geist.ttf", "GeistMono.ttf"):
        src = ZERON_FONTS_SRC / name
        if src.is_file():
            shutil.copy2(src, font_dst / name)


def parse_menu_icons() -> list[dict]:
    text = MENU_ICONS_RS.read_text(encoding="utf-8")
    verbs: list[dict] = []
    for m in re.finditer(
        r'"([^"]+)"\s*=>\s*svg_icon\(include_bytes!\("icons/([^"]+)"\)\)',
        text,
    ):
        verbs.append({"id": m.group(1), "duck_file": m.group(2), "duck_kind": "svg"})
    for m in re.finditer(
        r'"([^"]+)"\s*=>\s*Icon::new\(IconName::(\w+)\)',
        text,
    ):
        verbs.append(
            {
                "id": m.group(1),
                "duck_file": None,
                "duck_kind": f"IconName::{m.group(2)}",
            }
        )
    seen: set[str] = set()
    out: list[dict] = []
    for v in verbs:
        if v["id"] in seen:
            continue
        seen.add(v["id"])
        z = VERB_ZERON_ICON.get(v["id"])
        out.append(
            {
                "id": v["id"],
                "duck": v["duck_file"],
                "duck_kind": v["duck_kind"],
                "zeron": z,
            }
        )
    return sorted(out, key=lambda x: x["id"])


def parse_context_menu_items() -> list[dict]:
    text = APP_SETTINGS.read_text(encoding="utf-8")
    items: list[dict] = []
    for m in re.finditer(
        r'mi\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*"([^"]*)"\s*,\s*"[^"]*"\s*,\s*MenuItemKind::(\w+)',
        text,
    ):
        items.append(
            {
                "id": m.group(1),
                "label": m.group(2),
                "description": m.group(3),
                "kind": m.group(4),
                "wired": True,
            }
        )
    for m in re.finditer(
        r'mi\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*"([^"]*)"\s*,\s*"[^"]*"\s*,\s*MenuItemKind::[^,]+,\s*false',
        text,
    ):
        for it in items:
            if it["id"] == m.group(1):
                it["wired"] = False
    return items


def icon_cell(base: str, file: str | None, label: str) -> str:
    if file:
        return (
            f'<div class="icon-cell"><img src="{esc(base + "/" + file)}" alt="" '
            f'width="28" height="28" loading="lazy"><small>{esc(label)}</small></div>'
        )
    return (
        f'<div class="icon-cell"><div class="ph">{esc(label or "—")}</div>'
        f'<small>{esc(label)}</small></div>'
    )


def render_icon_rows(
    rows: list[dict], duck_base: str, zeron_base: str, name_key: str = "id"
) -> str:
    parts = ['<div class="icon-grid">']
    for row in rows:
        name = row[name_key]
        duck_file = row.get("duck")
        duck_kind = row.get("duck_kind", "")
        zeron_file = row.get("zeron")
        duck_label = duck_file or duck_kind
        parts.append(
            f'<div class="icon-row"><div class="name">{esc(name)}</div>'
            f'{icon_cell(duck_base, duck_file, duck_label)}'
            f'{icon_cell(zeron_base, zeron_file, zeron_file or "no match")}'
            f"</div>"
        )
    parts.append("</div>")
    return "\n".join(parts)


def verb_for_item(it: dict) -> str:
    kind = it["kind"]
    if kind == "ShellVerb":
        return it["id"]
    mapping = {
        "Open": "open",
        "Rename": "rename",
        "Cut": "cut",
        "Copy": "copy",
        "Paste": "paste",
        "Delete": "delete",
    }
    return mapping.get(kind, it["id"])


def menu_icon_img(verbs: list[dict], verb: str, duck_base: str) -> str:
    row = next((v for v in verbs if v["id"] == verb), None)
    if not row:
        return '<span class="mi-ph">·</span>'
    if row["duck"]:
        return f'<img class="mi" src="{esc(duck_base + "/" + row["duck"])}" alt="">'
    return f'<span class="mi-ph">{esc(row["duck_kind"].replace("IconName::", ""))}</span>'


def build_html() -> str:
    sync_assets()
    verbs = parse_menu_icons()
    context = parse_context_menu_items()
    duck_files = sorted(p.name for p in (ASSETS / "duck-icons").glob("*.svg"))
    zeron_files = sorted(p.name for p in (ASSETS / "zeron-icons").glob("*.svg"))
    duck_set, zeron_set = set(duck_files), set(zeron_files)
    file_rows = [
        {
            "name": n,
            "duck": n if n in duck_set else None,
            "zeron": n if n in zeron_set else None,
        }
        for n in sorted(duck_set | zeron_set)
    ]

    verb_grid = render_icon_rows(verbs, DUCK_ASSETS, ZERON_ASSETS, "id")
    file_grid = render_icon_rows(file_rows, DUCK_ASSETS, ZERON_ASSETS, "name")

    popup_items = [i for i in context if i.get("wired", True) and i["kind"] != "Separator"][:14]
    popup_html = []
    for it in popup_items:
        v = verb_for_item(it)
        popup_html.append(
            f'<div class="menu-item">{menu_icon_img(verbs, v, DUCK_ASSETS)}'
            f"<span>{esc(it['label'])}</span></div>"
        )
    popup_html.append('<div class="menu-sep"></div>')
    popup_html.append(
        f'<div class="menu-item">{menu_icon_img(verbs, "properties", DUCK_ASSETS)}'
        f"<span>attrs</span></div>"
    )

    zeron_menus = [
        ("Zeron", ["About Zeron", "Settings", "Quit Zeron"]),
        ("Edit", ["Undo", "Redo", "Cut", "Copy", "Paste", "Select All"]),
        ("View", ["Appearance: System", "Appearance: Light", "Appearance: Dark"]),
        ("Window", ["Minimize", "Zoom", "Close Window"]),
    ]
    zeron_bar = "".join(
        f'<div class="menubar">{"".join(f"<span>{esc(l)}</span>" for l in labels)}</div>'
        for _title, labels in zeron_menus
    )

    sample_code = "fn main() {\n    println!(\"duck vs zeron\");\n}"
    sample_zh = "&#25991;&#x4ef6;&#x7ba1;&#x7406;&#x5668; - D:/Users/project/docs"  # CJK as char refs
    sample_en = "The quick brown fox jumps over 13 lazy widgets."

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DuckCommander x Zeron - icon / font / menu compare</title>
<style>
@font-face {{
  font-family: "Geist";
  src: url("{FONT_ASSETS}/Geist.ttf") format("truetype");
}}
@font-face {{
  font-family: "Geist Mono";
  src: url("{FONT_ASSETS}/GeistMono.ttf") format("truetype");
}}
* {{ box-sizing: border-box; }}
html, body {{ margin: 0; min-height: 100%; }}
body {{
  font: 13px/1.5 "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  background: #0c0c0e;
  color: #e6e6ea;
}}
header {{
  padding: 14px 20px 0;
  border-bottom: 1px solid #ffffff12;
  background: #101012;
  position: sticky;
  top: 0;
  z-index: 10;
}}
header h1 {{ margin: 0 0 6px; font-size: 16px; font-weight: 650; }}
header p {{ margin: 0 0 12px; color: #8b8b94; font-size: 12px; max-width: 72ch; }}
.tabs {{ display: flex; gap: 4px; }}
#tab-icons, #tab-fonts, #tab-menus {{ display: none; }}
.tab-label {{
  padding: 8px 14px;
  border-radius: 8px 8px 0 0;
  color: #9a9aa3;
  cursor: pointer;
  font-size: 13px;
  user-select: none;
}}
#tab-icons:checked ~ header .lbl-icons,
#tab-fonts:checked ~ header .lbl-fonts,
#tab-menus:checked ~ header .lbl-menus {{
  background: #18181c;
  color: #f0f0f4;
  box-shadow: inset 0 -2px 0 #6b8cff;
}}
main {{ padding: 16px 20px 32px; max-width: 1400px; margin: 0 auto; }}
.tab-panel {{ display: none; }}
#tab-icons:checked ~ main #panel-icons,
#tab-fonts:checked ~ main #panel-fonts,
#tab-menus:checked ~ main #panel-menus {{ display: block; }}
.cols {{
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-bottom: 10px;
}}
.col-h {{
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #7c7c86;
}}
.icon-grid {{
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px;
}}
.icon-row {{
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  padding: 8px;
  border-radius: 8px;
  background: #101014;
  border: 1px solid #ffffff08;
}}
.icon-row .name {{
  grid-column: 1 / -1;
  font-size: 11px;
  color: #888;
  word-break: break-all;
}}
.icon-cell {{
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-height: 72px;
  justify-content: center;
}}
.icon-cell img {{ object-fit: contain; filter: invert(0.92); }}
.icon-cell .ph, .mi-ph {{
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 9px;
  color: #666;
  border: 1px dashed #444;
  border-radius: 4px;
  text-align: center;
  padding: 2px;
}}
.icon-cell small {{ font-size: 10px; color: #6a6a74; text-align: center; }}
.section-title {{
  margin: 18px 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: #c8c8d0;
}}
.mock-split {{ display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }}
@media (max-width: 900px) {{
  .cols, .mock-split {{ grid-template-columns: 1fr; }}
}}
.mock-window {{
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid #ffffff14;
  box-shadow: 0 12px 40px #00000050;
}}
.mock-title {{
  padding: 8px 12px;
  font-size: 11px;
  background: #1a1a20;
  border-bottom: 1px solid #ffffff10;
}}
.mock-body {{ padding: 14px; min-height: 260px; }}
.font-duck-ui {{ font-family: Consolas, "Courier New", monospace; font-size: 14px; }}
.font-duck-mono {{ font-family: Consolas, monospace; font-size: 14px; }}
.font-zeron-ui {{ font-family: Geist, "Segoe UI", system-ui, sans-serif; font-size: 16px; }}
.font-zeron-mono {{ font-family: "Geist Mono", Consolas, monospace; font-size: 12.5px; }}
.sample-ui {{
  padding: 12px;
  background: #f4f1ea;
  color: #1a1a1a;
  border-radius: 6px;
}}
.sample-ui.dark {{ background: #1e1e22; color: #ececf0; }}
.sample-block h3 {{ margin: 0 0 6px; font-size: 12px; color: #9a9aa3; }}
.menubar {{
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 4px 8px;
  background: #e8e8ec;
  color: #111;
  font-size: 12px;
  border-bottom: 1px solid #ccc;
}}
.menubar span {{ padding: 3px 8px; border-radius: 4px; }}
.menubar.empty {{
  background: #2a2a30;
  color: #aaa;
  font-style: italic;
  justify-content: center;
}}
.popup-menu {{
  display: inline-block;
  min-width: 220px;
  background: #fafafa;
  color: #111;
  border: 1px solid #c8c8d0;
  box-shadow: 0 8px 24px #00000030;
  font-size: 13px;
  padding: 4px 0;
}}
.popup-menu.zeron {{ border-radius: 8px; font-family: Geist, "Segoe UI", sans-serif; font-size: 16px; }}
.popup-menu.duck {{ font-family: Consolas, monospace; font-size: 14px; border-radius: 0; }}
.menu-item {{
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 12px 5px 10px;
}}
.menu-item:hover {{ background: #e0e4f8; }}
.menu-item img.mi {{ width: 14px; height: 14px; filter: invert(0.15); }}
.menu-sep {{ height: 1px; background: #ddd; margin: 4px 0; }}
.card {{
  margin-top: 12px;
  background: #141418;
  border: 1px solid #ffffff10;
  border-radius: 10px;
  padding: 12px;
  font-size: 12px;
  color: #b0b0b8;
}}
</style>
</head>
<body>
<input type="radio" name="tab" id="tab-icons" checked hidden>
<input type="radio" name="tab" id="tab-fonts" hidden>
<input type="radio" name="tab" id="tab-menus" hidden>
<header>
  <h1>DuckCommander x Zeron compare bench</h1>
  <p>Assets in <code>docs/ui-compare-assets/</code>, static page only (no script deps). Icons: left Duck / right Zeron.</p>
  <nav class="tabs">
    <label class="tab-label lbl-icons" for="tab-icons">Icons</label>
    <label class="tab-label lbl-fonts" for="tab-fonts">Fonts</label>
    <label class="tab-label lbl-menus" for="tab-menus">Menus</label>
  </nav>
</header>
<main>
  <section id="panel-icons" class="tab-panel">
    <div class="cols"><div class="col-h">DuckCommander</div><div class="col-h">Zeron</div></div>
    <h2 class="section-title">Menu verb mapping</h2>
    {verb_grid}
    <h2 class="section-title">All SVG file-name pairs</h2>
    {file_grid}
  </section>

  <section id="panel-fonts" class="tab-panel">
    <div class="mock-split">
      <div>
        <div class="col-h">DuckCommander - 14px mono everywhere (Consolas)</div>
        <div class="mock-window">
          <div class="mock-title">radius 0 - dock/main.rs</div>
          <div class="mock-body sample-ui font-duck-ui">
            <div class="sample-block"><h3>UI text</h3><p>{sample_zh}</p><p>{esc(sample_en)}</p></div>
            <div class="sample-block font-duck-mono"><h3>List / preview</h3><pre style="margin:0">{esc(sample_code)}</pre></div>
          </div>
        </div>
      </div>
      <div>
        <div class="col-h">Zeron - Geist 16px UI + Geist Mono code</div>
        <div class="mock-window">
          <div class="mock-title">terminal 13px - code 12.5px</div>
          <div class="mock-body sample-ui dark font-zeron-ui">
            <div class="sample-block"><h3>UI text</h3><p>{sample_zh}</p><p>{esc(sample_en)}</p></div>
            <div class="sample-block font-zeron-mono"><h3>Diff / terminal</h3><pre style="margin:0">{esc(sample_code)}</pre></div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section id="panel-menus" class="tab-panel">
    <div class="mock-split">
      <div>
        <div class="col-h">DuckCommander</div>
        <div class="mock-window">
          <div class="menubar empty">no native menubar (set_menus is empty)</div>
          <div class="mock-body" style="background:#2a2a32">
            <p style="color:#aaa;font-size:12px;margin:0 0 10px">file-area PopupMenu</p>
            <div class="popup-menu duck">{"".join(popup_html)}</div>
          </div>
        </div>
        <div class="card">Story reference: Story - Edit - Go - Help (gpui-component example, not wired into this app)</div>
      </div>
      <div>
        <div class="col-h">Zeron</div>
        <div class="mock-window">
          {zeron_bar}
          <div class="mock-body" style="background:#1a1a1f">
            <p style="color:#9a9aa8;font-size:12px;margin:0 0 10px">sidebar popup (mock)</p>
            <div class="popup-menu zeron">
              <div class="menu-item"><img class="mi" src="{ZERON_ASSETS}/pen.svg" alt=""><span>Rename</span></div>
              <div class="menu-item"><img class="mi" src="{ZERON_ASSETS}/copy.svg" alt=""><span>Duplicate</span></div>
              <div class="menu-sep"></div>
              <div class="menu-item"><img class="mi" src="{ZERON_ASSETS}/trash-bin-minimalistic.svg" alt=""><span>Delete</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</main>
</body>
</html>"""


def main() -> None:
    out = DOCS / "ui-compare.html"
    out.write_text(build_html(), encoding="utf-8")
    n_duck = len(list((ASSETS / "duck-icons").glob("*.svg")))
    n_zeron = len(list((ASSETS / "zeron-icons").glob("*.svg")))
    print(f"Wrote {out} (assets: {n_duck} duck + {n_zeron} zeron icons)")


if __name__ == "__main__":
    main()
