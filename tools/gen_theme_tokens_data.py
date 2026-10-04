"""Emit theme token packs for docs/theme-tokens.html."""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ZERON_BUILTINS = Path(r"D:\MyWords\VibeCoding\Assets\zeron-latest\crates\theme\src\builtins.rs")
GPUI_DEFAULT = ROOT / "vendor/gpui-component/crates/component/src/theme/default-theme.json"

SCALES = {
    "neutral": {
        50: "#fafafa",
        100: "#f5f5f5",
        200: "#e5e5e5",
        300: "#d4d4d4",
        400: "#a3a3a3",
        500: "#737373",
        600: "#525252",
        700: "#404040",
        800: "#262626",
        900: "#171717",
        950: "#0a0a0a",
    },
    "red": {400: "#f87171", 500: "#ef4444", 600: "#dc2626"},
    "green": {400: "#4ade80", 500: "#22c55e", 600: "#16a34a"},
    "yellow": {400: "#facc15", 500: "#eab308", 600: "#ca8a04"},
    "cyan": {400: "#22d3ee", 500: "#06b6d4", 600: "#0891b2"},
}

# place, state, token key, flash region
ROWS: list[tuple[str, str, str, str]] = [
    ("Titlebar", "normal", "title_bar.background", "titlebar"),
    ("Titlebar", "border", "title_bar.border", "titlebar"),
    ("Workspace tab", "track", "app.workspace_tab.track", "workspace-tab-bar"),
    ("Workspace tab", "idle", "app.workspace_tab.idle", "workspace-tab-idle"),
    ("Workspace tab", "active", "app.workspace_tab.active", "workspace-tab-active"),
    ("Toolbar", "normal", "secondary.background", "toolbar"),
    ("Toolbar", "hover", "secondary.hover.background", "toolbar"),
    ("Toolbar", "icon hover", "app.toolbar.icon_hover", "toolbar"),
    ("Left dock tab", "track", "app.side_tab.track", "side-tab-bar"),
    ("Left dock tab", "active", "app.side_tab.active", "side-tab-active"),
    ("Left dock tab", "hover", "app.side_tab.hover", "side-tab-hover"),
    ("Left dock tab", "underline", "app.side_tab.underline", "side-tab-underline"),
    ("Right dock tab", "track", "app.right_tab.track", "right-tab-bar"),
    ("Right dock tab", "active", "app.right_tab.active", "right-tab-active"),
    ("Right dock tab", "hover", "app.right_tab.hover", "right-tab-hover"),
    ("Breadcrumb bar", "track", "app.breadcrumb.bar", "breadcrumb-bar"),
    ("Breadcrumb segment", "normal", "app.breadcrumb.text", "breadcrumb"),
    ("Breadcrumb segment", "hover", "app.breadcrumb.hover", "breadcrumb-hover"),
    ("List header", "background", "app.list.header.bg", "list-header"),
    ("List header", "text", "app.list.header.fg", "list-header"),
    ("List row", "normal", "list.background", "list-row"),
    ("List row", "zebra", "list.even.background", "list-even"),
    ("List row", "hover", "list.hover.background", "list-row"),
    ("List row", "selected", "list.active.background", "list-selected"),
    ("List row", "selected border", "list.active.border", "list-selected"),
    ("Column splitter", "normal", "app.splitter", "column-split"),
    ("Sidebar item", "normal", "sidebar.foreground", "sidebar-item"),
    ("Sidebar item", "selected", "sidebar.accent.background", "sidebar-selected"),
    ("Context menu", "panel", "app.context_menu.bg", "context-menu"),
    ("Context menu item", "normal", "app.context_menu.fg", "context-menu-item"),
    ("Context menu item", "hover", "app.context_menu.hover", "context-menu-hover"),
    ("Preview pane", "background", "app.preview.pane", "preview-pane"),
    ("Search box", "border", "app.search.border", "search"),
    ("Content", "normal", "background", "content"),
    ("Body text", "normal", "foreground", "content"),
    ("Primary button", "normal", "primary.background", "btn-primary"),
    ("Primary button", "hover", "primary.hover.background", "btn-primary"),
    ("Primary button", "text", "primary.foreground", "btn-primary"),
    ("Secondary button", "normal", "secondary.background", "btn-secondary"),
    ("Link", "normal", "link.foreground", "link"),
    ("Input", "border", "input.border", "input"),
    ("Status bar", "normal", "status_bar.background", "statusbar"),
    ("Status bar", "muted text", "muted.foreground", "statusbar"),
    ("Global border", "normal", "border", "chrome"),
    ("Danger", "normal", "danger.background", "semantic-danger"),
    ("Success", "normal", "success.background", "semantic-success"),
    ("Warning", "normal", "warning.background", "semantic-warning"),
    ("Scrollbar", "thumb", "scrollbar.thumb.background", "scrollbar"),
]


def parse_tailwind_color(s: str) -> str:
    s = s.strip()
    if s.startswith("#"):
        return s.lower()
    if s in ("white", "black"):
        return "#ffffff" if s == "white" else "#000000"
    m = re.match(r"^([a-z]+)-(\d+)(?:/(\d+))?$", s)
    if m:
        name, scale, op = m.group(1), int(m.group(2)), m.group(3)
        base = SCALES.get(name, {}).get(scale)
        if not base:
            return s
        if op:
            return rgba_hex(base, int(op) / 100)
        return base
    return s


def hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    if len(h) == 8:
        h = h[:6]
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def rgba_hex(rgb: str, alpha: float) -> str:
    r, g, b = hex_to_rgb(rgb)
    return f"#{r:02x}{g:02x}{b:02x}{int(alpha * 255):02x}"


def gpui_color(colors: dict[str, str], token: str) -> str:
    if token in colors:
        return colors[token]
    fallback_keys = {
        "list.hover.background": ("table.hover.background", "secondary.hover.background"),
        "list.head.background": ("table.head.background", "list.even.background"),
        "list.head.foreground": ("table.head.foreground", "muted.foreground"),
        "tab_bar.segmented.background": ("tab_bar.background",),
        "scrollbar.thumb.background": ("muted.foreground",),
        "popover.background": ("background", "card"),
        "popover.foreground": ("foreground",),
    }
    for key in fallback_keys.get(token, ()):
        if key in colors:
            return colors[key]
    if token.startswith("app."):
        raise KeyError(token)
    raise KeyError(token)


def tab_underline_for(theme_name: str, mock: dict[str, str]) -> str:
    if theme_name in ("Default Light", "Kami Light"):
        return "#000000"
    if theme_name == "Kami":
        return mock.get("link.foreground", "#e8e6dc")
    return mock.get("list.active.border") or mock.get("link.foreground", "#82aaff")


def enrich_app_tokens(mock: dict[str, str], theme_name: str) -> dict[str, str]:
    toolbar = mock["secondary.background"]
    titlebar = mock["title_bar.background"]
    bg = mock["background"]
    fg = mock["foreground"]
    muted = mock["muted.foreground"]
    accent = mock.get("list.active.border") or mock.get("link.foreground", "#3b82f6")
    ul = tab_underline_for(theme_name, mock)

    mock.setdefault("tab_bar.segmented.background", mock.get("tab_bar.background", toolbar))
    mock.setdefault("popover.background", bg)
    mock.setdefault("popover.foreground", fg)
    mock.setdefault("list.head.background", mock.get("list.even.background", toolbar))
    mock.setdefault("list.head.foreground", muted)
    if len(mock.get("scrollbar.thumb.background", "")) not in (7, 9):
        mock["scrollbar.thumb.background"] = "#a3a3a3e6"

    dock = {
        "app.workspace_tab.track": mock["tab_bar.segmented.background"],
        "app.workspace_tab.idle": mock["tab.foreground"],
        "app.workspace_tab.active": bg,
        "app.side_tab.track": toolbar,
        "app.side_tab.active": bg,
        "app.side_tab.hover": titlebar,
        "app.side_tab.underline": ul,
        "app.right_tab.track": toolbar,
        "app.right_tab.active": bg,
        "app.right_tab.hover": titlebar,
        "app.breadcrumb.bar": toolbar,
        "app.breadcrumb.text": fg,
        "app.breadcrumb.hover": titlebar,
        "app.context_menu.bg": mock["popover.background"],
        "app.context_menu.fg": mock["popover.foreground"],
        "app.context_menu.hover": mock["list.hover.background"],
        "app.list.header.bg": mock["list.head.background"],
        "app.list.header.fg": mock["list.head.foreground"],
        "app.preview.pane": mock.get("sidebar.background", bg),
        "app.splitter": mock["border"],
        "app.search.border": mock["input.border"],
        "app.toolbar.icon_hover": titlebar,
    }
    mock.update(dock)
    return mock


def pack_from_mock(name: str, source: str, mock: dict[str, str]) -> dict:
    mock = enrich_app_tokens(mock, name)
    return {
        "source": source,
        "rows": [
            {
                "place": place,
                "state": state,
                "token": token,
                "region": region,
                "color": mock[token],
            }
            for place, state, token, region in ROWS
        ],
        "mock": mock,
    }


GPUI_BASE_KEYS = [
    "title_bar.background",
    "title_bar.border",
    "status_bar.background",
    "status_bar.border",
    "tab_bar.background",
    "tab_bar.segmented.background",
    "tab.foreground",
    "tab.active.background",
    "tab.active.foreground",
    "secondary.background",
    "secondary.hover.background",
    "secondary.active.background",
    "background",
    "foreground",
    "sidebar.background",
    "sidebar.border",
    "sidebar.foreground",
    "sidebar.accent.background",
    "sidebar.accent.foreground",
    "list.background",
    "list.even.background",
    "list.hover.background",
    "list.active.background",
    "list.active.border",
    "list.head.background",
    "list.head.foreground",
    "primary.background",
    "primary.hover.background",
    "primary.foreground",
    "input.border",
    "link.foreground",
    "link.hover.foreground",
    "border",
    "muted.foreground",
    "popover.background",
    "popover.foreground",
    "danger.background",
    "success.background",
    "warning.background",
    "scrollbar.thumb.background",
]


def load_gpui_defaults() -> dict[str, dict[str, str]]:
    data = json.loads(GPUI_DEFAULT.read_text(encoding="utf-8"))
    base_keys = {
        t["name"]: {k: parse_tailwind_color(v) for k, v in t["colors"].items()}
        for t in data["themes"]
        if t["name"] in ("Default Light", "Default Dark")
    }
    out: dict[str, dict[str, str]] = {}
    for name, colors in base_keys.items():
        mock = {k: gpui_color(colors, k) for k in GPUI_BASE_KEYS}
        out[name] = mock
    return out


def zeron_palette_from_seed(seed: dict[str, str]) -> dict[str, str]:
    dark = seed["appearance"] == "Dark"
    background = seed["background"]
    shell = seed["shell"]
    raised = seed["raised"]
    card = seed["card"]
    text = seed["text"]
    muted = seed["muted"]
    accent = seed["accent"]
    danger = seed["danger"]
    warning = seed["warning"]
    success = seed["success"]
    border_tone = "#ffffff" if dark else "#000000"
    solid = "#ebebef" if dark else "#232328"
    on_solid = "#000000" if dark else "#ffffff"
    hover = rgba_hex(border_tone, 0.11 if dark else 0.06)
    active = rgba_hex(accent, 0.18 if dark else 0.10)
    border = rgba_hex(border_tone, 0.10 if dark else 0.12)
    border_strong = rgba_hex(border_tone, 0.18 if dark else 0.22)
    selection = rgba_hex(accent, 0.35 if dark else 0.24)
    list_even = rgba_hex(raised, 0.4 if dark else 0.55) if dark else card

    return {
        "title_bar.background": shell,
        "title_bar.border": border_strong,
        "status_bar.background": shell,
        "status_bar.border": border,
        "tab_bar.background": shell,
        "tab_bar.segmented.background": raised,
        "tab.foreground": muted,
        "tab.active.background": background,
        "tab.active.foreground": text,
        "secondary.background": raised,
        "secondary.hover.background": hover,
        "background": background,
        "foreground": text,
        "sidebar.background": card,
        "sidebar.border": border,
        "sidebar.foreground": text,
        "sidebar.accent.background": active,
        "sidebar.accent.foreground": text,
        "list.background": background,
        "list.even.background": list_even,
        "list.hover.background": hover,
        "list.active.background": selection,
        "list.active.border": accent,
        "list.head.background": rgba_hex(raised, 0.55 if dark else 0.35),
        "list.head.foreground": muted,
        "primary.background": solid,
        "primary.hover.background": rgba_hex(solid, 0.88),
        "primary.foreground": on_solid,
        "input.border": border_strong,
        "link.foreground": accent,
        "border": border,
        "muted.foreground": muted,
        "popover.background": card,
        "popover.foreground": text,
        "danger.background": danger,
        "success.background": success,
        "warning.background": warning,
        "scrollbar.thumb.background": rgba_hex(muted, 0.6),
    }


def parse_zeron_builtins(path: Path) -> list[dict[str, str]]:
    text = path.read_text(encoding="utf-8")
    seeds: list[dict[str, str]] = []
    for block in re.findall(r"variant\(Seeds \{([^}]*(?:\{[^}]*\}[^}]*)*)\}\)", text, re.DOTALL):
        name = re.search(r'name:\s*"([^"]+)"', block)
        if not name:
            continue
        appearance = re.search(r"appearance:\s*Appearance::(\w+)", block)
        fields = {
            "name": name.group(1),
            "appearance": appearance.group(1) if appearance else "Dark",
        }
        for key in (
            "background",
            "shell",
            "raised",
            "card",
            "text",
            "muted",
            "accent",
            "danger",
            "warning",
            "success",
        ):
            m = re.search(rf"{key}:\s*\"([^\"]+)\"", block)
            if m:
                fields[key] = m.group(1).lower()
        if "background" in fields and "accent" in fields:
            seeds.append(fields)
    return seeds


def kami_mock(dark: bool) -> dict[str, str]:
    if dark:
        titlebar, toolbar, divider = "#142847", "#234775", "#2d5a8a"
        background, foreground = "#1b365d", "#faf9f5"
        accent, selection, border = "#e8e6dc", "#2d5a8a", "#2d5a8a"
    else:
        titlebar, toolbar, divider = "#f5f4ed", "#e8e6dc", "#d4d2c8"
        background, foreground = "#faf9f5", "#141413"
        accent, selection, border = "#1b365d", "#e8e6dc", "#e8e6dc"
    hover = rgba_hex(foreground if dark else "#000000", 0.08 if dark else 0.06)
    border_soft = rgba_hex(border, 0.85)
    return {
        "title_bar.background": titlebar,
        "title_bar.border": divider,
        "status_bar.background": titlebar,
        "status_bar.border": border_soft,
        "tab_bar.background": titlebar,
        "tab_bar.segmented.background": toolbar,
        "tab.foreground": rgba_hex(foreground, 0.72),
        "tab.active.background": background,
        "tab.active.foreground": foreground,
        "secondary.background": toolbar,
        "secondary.hover.background": hover,
        "background": background,
        "foreground": foreground,
        "sidebar.background": toolbar,
        "sidebar.border": border_soft,
        "sidebar.foreground": foreground,
        "sidebar.accent.background": selection,
        "sidebar.accent.foreground": foreground,
        "list.background": background,
        "list.even.background": rgba_hex(toolbar, 0.55 if dark else 0.7),
        "list.hover.background": hover,
        "list.active.background": selection,
        "list.active.border": accent,
        "list.head.background": rgba_hex(toolbar, 0.45),
        "list.head.foreground": rgba_hex(foreground, 0.65),
        "primary.background": accent,
        "primary.hover.background": rgba_hex(accent, 0.9),
        "primary.foreground": "#faf9f5",
        "input.border": divider,
        "link.foreground": accent,
        "border": border_soft,
        "muted.foreground": rgba_hex(foreground, 0.65),
        "popover.background": background,
        "popover.foreground": foreground,
        "danger.background": "#c45c4a",
        "success.background": "#3d8b6e",
        "warning.background": "#b8860b",
        "scrollbar.thumb.background": rgba_hex(foreground, 0.35),
    }


def main() -> None:
    themes: dict[str, dict] = {}
    groups: list[dict[str, object]] = []

    gpui = load_gpui_defaults()
    groups.append({"label": "GPUI default", "themes": list(gpui.keys())})
    for name, mock in gpui.items():
        themes[name] = pack_from_mock(name, "gpui default-theme.json", mock)

    zeron_names: list[str] = []
    if ZERON_BUILTINS.is_file():
        for seed in parse_zeron_builtins(ZERON_BUILTINS):
            name = seed["name"]
            zeron_names.append(name)
            themes[name] = pack_from_mock(
                name, "zeron-latest builtins.rs", zeron_palette_from_seed(seed)
            )
        groups.append({"label": "Zeron built-in", "themes": zeron_names})

    themes["Kami"] = pack_from_mock("Kami", "Kami-main / app_settings", kami_mock(True))
    themes["Kami Light"] = pack_from_mock(
        "Kami Light", "Kami-main ivory #FAF9F5", kami_mock(False)
    )
    groups.append({"label": "Kami", "themes": ["Kami", "Kami Light"]})

    payload = {
        "defaultTheme": "Default Light",
        "groups": groups,
        "themes": themes,
    }
    out = ROOT / "docs/theme-tokens-data.json"
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(out, f"({len(themes)} themes, {len(ROWS)} rows)")


if __name__ == "__main__":
    main()
