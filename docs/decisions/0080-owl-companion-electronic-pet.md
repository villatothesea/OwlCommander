# 0080 — Owl Companion 2.0: emotions, choreography, plumage and bond

## Status

Accepted — implemented in `app-nsh/` only (no Rust, no `settings.save`
schema change beyond new optional keys). Extends ADR 0039; every 0039
contract (perch slot, bubble anchoring, streak → huff exit, toast fallback,
zero frames at rest) still holds.

## Context

ADR 0039 gave the owl three moods (`calm | annoyed | angry`) driven only by
poke streaks, a random click-move pool and a blink/rest pulse. It reacted to
nothing the user actually did with files, had no way to be gentle with it,
and always drew in theme ink. The goal of 2.0 is a companion people bond
with — without costing the file manager anything: it must never block rows,
dialogs, drag-drop or clicks, keep the exact `OWL_W`/`OWL_H`/`OWL_FOOT`
perch, and request no frames while nothing moves.

## Decision

### Layering

- `owlCompanion.ts` stays pure: moves, emotions, heart, reactions,
  quips, bond, particles and plumage palettes are functions of their inputs
  (tested without a UI). `state.ts` owns the live signals and timers.
  `components/OwlCompanionUI.tsx` holds the owl's context menu, the floating
  marks layer and the Settings studio card. `icons.tsx` keeps the 10-layer rig;
  it gains `palette`, a crisp `scale` (layers laid out at the scaled size and
  translations scaled, not bitmap-scaled), hover and an accessibility value.

### Emotions (compatibility first)

- `owlMood` (3-state, streak-driven) is unchanged and still decides
  annoyed/angry and the 8/12/16 escalation. A new `owlEmotion`
  (`calm curious happy proud cozy sleepy startled annoyed angry`) is derived:
  resting emotion from streak mood → nap/idle (≥ 180 s → `sleepy`) → warmth
  (≥ 0.75 → `cozy`) → `calm`, overlaid by a short *flash* (a reaction) that
  never overrides poke annoyance.
- `owlHeart {warmth, energy}` (0..1) drifts back to rest with a 120 s
  half-life; pets and wins warm it, pokes cool it, the huff exit drops warmth
  to ≤ 0.1. Session-local, never persisted.
- Each emotion has a *static* expression (lids, brow, pupils, tilt, head).
  A change eases over 280 ms (`lerpOwlPose`); the blend is the only extra
  source of frames. With emotions off (`owlMoodEnabled = false`) the owl is
  exactly the 0039 bird (legacy click pool, no reactions, no marks).

### Triggers

- **Pets** (warm): context-menu *Pet the owl*, a double-click (2nd click
  < 380 ms, streak 2), resting the pointer on the owl ≥ 1.2 s (repeats every
  3.5 s), the Settings preview. A still-grumpy owl scowls instead.
- **Pokes** (frantic): unchanged streak; annoyed/angry now also show a brief
  `!` and cool the heart.
- **Notifications**: `pushToast` calls `owlReactToNotice(title, tone)`.
  `danger` → startled gasp `!`; `warn` → curious peek `?`; `ok` whose title
  reads as a real win (copied/moved/packed/extracted/verified/connected/
  paired/synchronized/safe to remove/ejected/scan complete/restored…) →
  proud celebrate `✦✦✦` (+1 bond, at most every 20 s); other `ok` → happy
  nod `♪`; `info` → a pupil glance. Bursts coalesce (650 ms); a napping owl
  sleeps through anything but wins and errors. Toast routing itself is not
  changed (the toggle `owlBubbleNotifications` remains as in 0039).
- **Idle life** (rich mode, not reduced motion, nothing else going on):
  a breath, glance, double-blink, peek or tilt every 12–22 s (cozy: breath or
  nuzzle every 9–19 s); a dozing owl bobs with a `z` every ~4–6 s and stops
  entirely after 8 min asleep so a parked app goes fully still. Pointer motion
  wakes a dozing owl with a stretch; a chosen nap needs a click or the menu.

### Choreography

New moves on the existing kinematics: `wing_wave`, `happy_dance`,
`celebrate`, `cozy_purr`, `sleepy_yawn`, `doze_bob`, `curious_peek`,
`dizzy_wobble`, `double_blink`, `shy_tuck`, `gasp`, `scowl_stare`,
`proud_puff`, `breathe`, `glance`; aliases `happy_hop → hop`,
`curious_tilt → tilt`. All end at rest except the two sleepy moves, which
hand over to the sleepy expression. Legacy moves and durations are
untouched; the enable greeting uses `wing_wave` in rich mode.

### Floating marks

`♪ ✦ ♥ ? ! z`, at most 5 alive, 1.1 s (z 1.8 s), fading in/out, purely
decorative (`pointerEvents: none`), never under reduced motion or when the
owl is hidden. They rise above the head; while a speech bubble occupies that
space they drift out from the owl's flanks instead and are drawn above the
bubble.

### Quips

Short localized lines for win/error/pet/nap/wake/bond-level-up, at most one
per 30 s (pets via hover 60 s), only when no other bubble is up, never over
the poke lines. Quip bubbles are `passive`: `pointerEvents: none`, so they
cannot block a click on what lies beneath. Toggle: `owlQuips`.

### Plumage

`owlPlumage`: `theme` (default — byte-for-byte the 0039 tinting),
`aurora`, `sakura`, `cobalt`, `emerald`, `amber`, `rainbow`. Colourways
are fixed hex sets per layer (body, wing, eye, pupil, beak, glow); dark
themes lift dark bodies (cobalt, emerald, aurora) for contrast; angry eyes
mix toward the theme's danger token. `owlColorful = false` draws Theme Ink
but keeps the choice. *Spectrum shimmer* (`owlRainbowMode`) advances a hue
clock (30°/s) **only inside the frame loop** — i.e. while the owl already
moves — so it costs nothing at rest: Spectrum Shift walks the wheel,
colourways sway ±12°, Theme Ink never shifts.

### Bond

`owlBond` (persisted integer): +1 per pet (rate-limited 2–4 s) and per win
(20 s). Levels at 0/5/20/50/120/300: New friend → Acquaintance → Buddy →
Close friend → Best friend → Soulmate; a level-up gets hearts and a line.

### Surfaces

- Right-click on the owl (`ContextMenu` around its hit box): Pet the owl ·
  Play a trick ▸ (7) · Change plumage ▸ (7, checked) · Fly to a random perch ·
  Take a nap / Wake up · Owl settings… · Hide the owl.
- Settings → Appearance, after the 0039 rows: **OWL STUDIO** — a live 2.4×
  preview of the real owl (same pose, plumage and marks; click = pet, rest the
  pointer = stroke), *Feeling …*, *Bond: …* with hearts, warmth and bond
  meters, *Pet the owl / Preview a trick / Take a nap*; plumage swatches drawn
  as the bird itself; switches *Rich emotions & idle life*, *Colorful
  plumage*, *Spectrum shift shimmer* (disabled without colour), *Little
  quips* (disabled without emotions). *Reset page* restores all of them
  except bond. Choosing a colourway turns colourful plumage on and the owl
  ruffles its new feathers.
- The owl's hit box reports its feeling as its accessibility value.

### Performance & motion invariants

- `owlNeedsAnimation` lists every source of motion explicitly (flight, move,
  blink, leave, greeting, expression blend, live marks, a counting bubble);
  the old "pose is not idle" fallback is gone because emotions have non-idle
  static expressions. At rest: no frames.
- The 500 ms idle pulse stops itself once the owl is hidden and its streak
  has cooled; `setOwlCompanionEnabled(true)` re-arms it.
- Reduced motion (`reduceMotion()`): moves collapse to a blink, perch
  changes are instant (the greeting still appears), no marks, no idle life,
  no hue drift, no expression blend.

## Consequences

- New optional settings keys: `owlMoodEnabled` (true), `owlPlumage`
  (`"theme"`), `owlColorful` (true), `owlRainbowMode` (true), `owlQuips`
  (true), `owlBond` (0). Unknown plumage ids and non-numeric bond are
  ignored on load.
- 77 new UI strings, translated for all six locales.
- Tests: `app-nsh/OwlCompanion.test.tsx` (10): move settle-to-rest for all
  new moves and aliases, emotion table/flash/decay/blend, notice
  classification, bond levels, particle lifecycle and cap, palettes
  (Theme Ink equals the old formula; dark lift; hue maths), pet / double-click
  pet / full 16-click huff with emotions on, notices/naps/doze/legacy toggle,
  idle-pulse self-stop and hue clock, settings round-trip, and two UI tests
  (context menu, studio, swatches; marks appear and fully fade on a manual
  clock). All prior `App.test.tsx`, `V0202.test.tsx`, `OwlPeer.test.tsx`
  owl contracts are unchanged and pass.
- Validation so far: headless `nsh test` (all 72 tests green) and
  screenshots under `nsh test --target web` (headless Chromium, 1440×900):
  Aurora and Midnight Cobalt in light and dark, the studio mid-trick with a
  rising ♪, the right-click menu with its plumage submenu, and hearts
  flanking an open quip bubble. **Not yet exercised on the real Windows
  desktop host**: hover-to-pet with a physical pointer, the double-click
  window, `reduceMotion` from the OS setting, frame cadence while the
  spectrum shimmer runs, and display scaling above 100 %.
