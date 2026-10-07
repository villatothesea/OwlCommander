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

### P1 — Token engine (foundation)  ← 施工中

- [x] `owl_theme.rs`: `Tokens` (45 fields), `derive()`, `MODE_DEF`,
      `FAMILIES` (10×2), `resolve()` with user overrides + family `over`
      gating, `SCHEMA` metadata for the future editor.
- [x] `app_settings`: `theme_family`/`theme_overrides`/`icon_config` fields.
- [x] `ChromeSurfaces` ← resolved tokens; `Theme::global_mut` push extended
      (danger/ok/warn/popover/etc.).
- [ ] All hardcoded chrome literals → token accessors (`owl(cx).*`).

### P2 — Window chrome

- [ ] Workspace tabs → browser style: top-radius 8, active merges with
      toolbar, pinned = 40px icon tab, 3px tint chip, update chip.
      (New `TabVariant::Browser` or custom tab render.)
- [ ] Toolbar: 6 intent groups, split Create, Organize menu button,
      32px buttons, 1px divs, search field (280/220/icon by width).
- [ ] Status bar 28px: sb-btn/sb-sep/sb-num, chips (VISUAL/Elevated),
      Activity button w/ spinner+badge, dock toggles right.
- [ ] Titlebar: owl 20px left, mode toggle + settings ibs, Win11 caps 46×40.
- [ ] Window: default 1440×900, min 720×480, radius 8 + strong border.

### P3 — Overlay family

- [ ] `ui_overlay.rs` constants → spec (radius 10, header 48, footer 56,
      dialog sizes S/M/L/XL, scrim token).
- [ ] All dialogs re-map to the 4 sizes + footer button row + key hints.
- [ ] Permanent-delete dialog: danger alert band + explicit checkbox.
- [ ] Menus: unified component (mi/msep/mhead, icon+label+kbd columns,
      tint grid, drive picker with meters).
- [ ] Tooltips: `--tooltip-*` tokens, radius 6.
- [ ] Command family: palette 600 / jump 600 / search 680, scope chip,
      cmd-in, cmd-list rows (ci/ci.two), cmd-foot key hints.
- [ ] Which-key bottom sheet.
- [ ] Quick look 760×540, h44 chrome, footer strip.

### P4 — Side dock

- [ ] 232px, dock-tabs (Places/Tree/Apps) 36px, sec-h 24px, nav-item 28px.
- [ ] Drives section: icon + name + `used/total` mono small + 4px meter
      (hot = danger above threshold).
- [ ] Tree tab: indent 16px/level, chevron, lazy spinner, error row.
- [ ] Rail mode 48px (36px buttons).
- [ ] Nav groups: Pinned / Locations / Drives / Remote / Other.

### P5 — File pane

- [ ] Path bar 36: drive chip (hdd + `D:`), crumbs 24px h / r4, `›` seps,
      active pane 2px accent top line, Ctrl+L edit mode w/ accent ring.
- [ ] Filter bar 32: input + Smart case / Regex chips + count + nav + close.
- [ ] Col head 28, 11.5px muted, per-cell hover, 1px separators.
- [ ] Rows 26 default (22/32 densities), margin 4, radius 5; states:
      sel / sel-inactive (inactive pane) / focus ring / hidden 55% /
      cut 50% italic / drop target accent-soft + 1.5px inset ring /
      find-match accent bold.
- [ ] Narrow-pane column drop: Type <520, Modified <380.
- [ ] Grid view: 112×128 tiles, 96×80 thumb, 12px name, hover/sel.
- [ ] Empty / loading (skeleton) / error / no-match states.
- [ ] Band select rect + drag ghost (32px chip + count badge + "Copy to X").

### P6 — Docks / activity / toasts

- [ ] Preview dock 320: pv-h 36 (icon+name+pin+x), pv-frame, pv-code
      w/ line numbers, pv-meta grid 96px keys, pv-actions sm buttons;
      dir summary + contents list variant; image frame variant.
- [ ] Bottom dock 220: bd-tabs 32 (Tasks w/ badge, Search results, Log),
      taskrow 52 grid (ico/ttl+sub/progress+sub/eta/actions).
- [ ] Activity center 380 popover above activity button: ac-h,
      Running/History seg, task cards (r1/p/r3, err variant w/ <pre>),
      evt-day headers, evt rows (icon/b/span/tm + Undo ghost).
- [ ] Toast stack: right-top, 3 max, 12px radius, type icons s20,
      life bar 5s, action buttons, z=40 over modals.
- [ ] Chooser banner (warn-soft strip under toolbar).

### P7 — Settings / Remote windows

- [ ] Settings 880×600 fwin: fw-title (icon+name+220px search+x),
      set-nav 200 (6 pages), set-content groups/rows (lab b+s / ctl),
      fw-foot (save path note + Reset + Done).
- [ ] Pages: Appearance (theme cards grid + Mode/Accent/Tab-style +
      Fonts/density), Behavior, Menus (shell-menu toggle + item table),
      Keys (win+yazi table), Advanced (yazi.toml + deps dots), About.
- [ ] Remote 820×600: bookmarks nav 220, connection form grid,
      file table, batch row, fw-foot.

### P8 — Theme customization

- [ ] Settings→Appearance→Edit: seed editor + per-token rows (swatch,
      hex, alpha slider, reset dot) grouped by SCHEMA.
- [ ] Icons tab: stroke weight seg + caps seg + folder style + file badge,
      glyph grid override editor.
- [ ] Export/Import `owlcommander.theme/v1` JSON; "New from current" custom
      families; reset variant.
- [ ] Persist: `theme_family`, `theme_overrides{fam:mode→{k:v}}`,
      `icon_config`, custom families in app-settings.json.

### P9 — Responsive + polish

- [ ] Window-width breakpoints exactly as spec; pane→tabs collapse <900.
- [ ] Every popup shows its shortcut + closes on Esc (already partial).
- [ ] Final sweep: token compliance audit (no literal rgba left in
      chrome), verify vs HTML at all breakpoints and both modes.

## Verification

Per milestone: fmt + check + tests + clippy + diff --check + release build +
deploy, then manual visual compare vs the mock at 1440px (and breakpoints
for P9). Record results in decision 0036.
