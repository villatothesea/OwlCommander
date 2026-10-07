# GUI redesign implementation plan

Contract: `docs/mocks/owlcommander-redesign.html` — 1:1. Decision: `docs/decisions/0036-redesign-gui.md`.

Spec cheatsheet (non-negotiable numbers):

- Spacing grid 4px. Radii: control 6, pane/card 8, dialog/float 10, toast 12.
- Heights: title 40 · tabs 32 · toolbar 40 · pathbar 36 · filterbar 32 ·
  colhead 28 · row 26 (compact 22 / comfy 32) · status 28 · dock-tabs 36 ·
  dlg-h 48 · dlg-f 56 · btn 32 (sm 26) · input 32 (sm 28).
- Widths: side dock 232 (rail 48, narrow 200) · preview 320 · bottom dock h220 ·
  dialog S 400 / S+ 440(danger) / M 480 / M+ 560 / L 640 / L+ 720 / XL 800 ·
  palette/jump 600 · search 680 · activity 380 · quicklook 760×540 ·
  settings 880×600 · remote 820×600.
- Type: UI 12.5px base; mono for size/date/path; captions 11.5.
- Scrim: light 28% / dark 45% (derived, token `--scrim`).
- Icons: lucide paths, stroke 1.75 round caps; folder filled w/ `--folder-dk`
  seam; files = `--file-bg` body + colored `--ext-*` band.
- Responsive: ≥1440 full · 1100 preview→sheet, search 220 · 900 groups→More,
  search→icon, side 200 · 720 rail + single-pane · min window 720×480.

## Milestones

### P1 — Token engine (foundation)

- [x] `owl_theme.rs`: `Tokens` (45 fields), `derive()`, `MODE_DEF`,
      `FAMILIES` (10×2), `resolve()` with user overrides + family `over`
      gating, `SCHEMA` metadata for the future editor.
- [x] `app_settings`: `theme_family`/`theme_overrides`/`icon_config` fields.
- [x] `ChromeSurfaces` ← resolved tokens; `Theme::global_mut` push extended
      (danger/ok/warn/popover/etc.).
- [ ] All hardcoded chrome literals → token accessors (`owl(cx).*`).

### P2 — Window chrome

- [x] Workspace tabs → browser style: top-radius 8, active merges with
      toolbar, pinned = 40px icon tab; tinted keeps the square
      Alt+N number badge (user override; pinned tinted keeps 3px strip).
- [~] Toolbar: 6 intent groups + search field + small chevron split
      arrows done; responsive group collapse still open.
- [~] Status bar 28px: sb-btn items + activity badge + left/bottom/
      preview dock toggles done; mode chips partially covered by the
      Activity popover states.
- [x] Titlebar: owl logo + browser tabs; Win11 caption metrics now
      46×40 (TITLE_BAR_HEIGHT 40, WIN_CAPTION_W 46).
- [x] Window: default 1440×900, min 720×480.

### P3 — Overlay family

- [x] `ui_overlay.rs` constants → spec: radii + scrim token +
      S/M/L widths + quick-look 760×540 + header/footer heights.
- [~] Permanent-delete dialog: danger alert band + file rows +
      acknowledge checkbox gating Delete permanently done; other
      dialogs still map loosely.
- [ ] Menus: unified component (mi/msep/mhead, icon+label+kbd columns,
      tint grid, drive picker with meters).
- [ ] Tooltips: `--tooltip-*` tokens, radius 6.
- [ ] Command family: palette 600 / jump 600 / search 680, scope chip,
      cmd-in, cmd-list rows (ci/ci.two), cmd-foot key hints.
- [ ] Which-key bottom sheet.
- [ ] Quick look 760×540, h44 chrome, footer strip.

### P4 — Side dock

- [x] 232px, dock-tabs (Places/Tree/Apps) 36px, sec-h 28px, nav-item 28px.
- [x] Drives section: hdd icon + name + `used/total` mono + 4px meter
      (danger >85%).
- [x] Tree tab: chevron + lazy-load + 16px indent; spinner / error
      row still open.
- [ ] Rail mode 48px (36px buttons).
- [~] Nav groups: Pinned / Locations / Drives done; Remote / Other open.

### P5 — File pane

- [x] Path bar 36: drive chip (hdd + `D:`), crumbs 24px h, `›` seps,
      `.pacts` trailing actions, active pane 2px accent top line,
      Ctrl+L edit mode.
- [x] Filter bar 32: input + Smart case / Regex chips + count + close.
- [x] Rows: 22/26/32 densities via Layout menu; sel / sel-inactive /
      hidden / cut-italic / drop-target states.
- [x] Narrow-pane column drop: Type <520, Modified <380 (keyed width).
- [x] Grid view: 112×128 tiles, shared file-item wiring, grid-aware
      cursor keys + scroll rows.
- [x] Empty / loading skeleton / error / no-match overlay states.
- [~] Drag ghost restyled to raised/accent tokens; band select rect
      not in the mock (skipped).

### P6 — Docks / activity / toasts

- [~] Preview dock 320 keeps its Preview/Parent/Disk tab strip
      (functional superset of the mock's single pv-h); details footer
      covers the pv-meta grid.
- [x] Bottom dock 220: bd-tabs 32 (Tasks w/ badge, Search results, Log),
      taskrow 52 (icon/title+sub/progress/eta/actions), wired to
      bg_tasks, search panes and op history.
- [x] Activity center 380 popover: Running/History tabs, task cards,
      history rows with Undo, clear-history, update notice.
- [x] Toast stack: right-bottom 16/44 per `.toasts`, type icons,
      2px life bar draining 5s, Undo action, errors persist.
- [~] Chooser banner recolored to warn tokens; strip placement kept
      at existing site.

### P7 — Settings / Remote windows

- [x] Settings 880×600 fwin: radius 10 + clip, fw-title 40
      (icon+name+220px search+x), set-nav 200 w/ 32px icon rows,
      set-content 20/24/24 padding, fw-foot 52 (save path + Reset +
      Done).
- [~] Pages: Appearance (family card grid + token editor + legacy
      theme list), Behavior, Menus, About done; Keys / Advanced
      pages not yet added (nav currently 4 items).
- [~] Remote 820×600: fwin chrome + 220px bookmark nav w/ 44px
      two-line rows; connection form/batch exist with older
      spacing.

### P8 — Theme customization

- [x] Settings→Appearance→Edit tokens: per-token rows (swatch,
      hex, reset dot) grouped by SCHEMA + shared ColorPicker.
- [x] Family card grid (10 families × current mode) applies
      `theme_family`.
- [x] Export/Import `owlcommander.theme/v1` JSON via system file
      dialogs.
- [x] Persist: `theme_family`, `theme_overrides{fam:mode→{k:v}}`.
- [ ] Icons tab (stroke/caps/folder style/glyph overrides) and
      custom families from current — open.

### P9 — Responsive + polish

- [ ] Window-width breakpoints (1440/1100/900/720) — rail mode and
      toolbar group collapse are the main open items.
- [~] Quick-look footer strip + dialog key-hint rows — open.
- [ ] Which-key bottom sheet — needs a leader-key state machine
      (none exists; `g` is a direct cd bind).
- [ ] Final sweep: token compliance audit (no literal rgba left in
      chrome), verify vs HTML at all breakpoints and both modes.

## Verification

Per milestone: fmt + check + tests + clippy + diff --check + release build +
deploy, then manual visual compare vs the mock at 1440px (and breakpoints
for P9). Record results in decision 0036.
