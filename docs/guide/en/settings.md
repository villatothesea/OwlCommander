# Settings

Open **Settings** from the toolbar gear or the palette (Ctrl+P →
"Settings"). The window has Behavior, Appearance, Menus, and About pages.

## Behavior

- **Language** — English / 简体中文 / 繁體中文, applied live and persisted.
- Hidden files, directories-first, sorting, and opener rules.
- Shell menu scheme — use the system menu or a custom scheme.

## Appearance

- Light/dark, UI font size, CJK/Latin/monospace fonts, theme colors.
- Named themes (Kami, Default Dark/Light, and any you add).

## Menus

Edit which context-menu items appear, their labels, and order — including
Windows shell verbs for files, folders, and blank space.

## Advanced (yazi.toml)

Writes through to your `yazi.toml`:

- `sort_sensitive` — case-sensitive name sorting
- `scrolloff` — keep N rows of margin around the cursor while scrolling
- `mouse_events` — enable/disable mouse click handling in lists
- `mgr.ratio` — pane split proportions like `1,4,3` (Apply resizes live)
- `title_format` — window title template
- `theme flavor` dark/light names for community yazi themes
- `preview.*` — wrap, tab size, image size caps (see
  [Preview](preview.md#preview-tuning))

## About

Version, license list of bundled open-source components, update check,
and install-dir maintenance (move / uninstall).
