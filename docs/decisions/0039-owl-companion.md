# 0039 — Owl companion: speech-bubble notifications

## Status

Accepted — `push_toast` routes through `OwlCompanion` when the
`owl_companion` setting is on; the toast card stack remains the fallback.
Design contract: `docs/mocks/owl-companion.html`.

## Context

The app shows transient feedback as toast cards (`.toasts`, bottom-right,
5 s/8 s/persist). The companion design replaces that surface with an
animated owl that lives in a reserved status-bar slot, delivers each
message in a speech bubble, and — when the message has a place on screen —
flies to a perch next to it first. Key constraints from the design:

- Off by default; with the owl off (or after its angry exit) messages fall
  back to toast cards unchanged, so nothing is ever lost.
- The owl never sits on file rows or dialogs; perches are chrome bars
  (status bar, pane path bar, titlebar, Drives header).
- Zero frames at rest; animation is confined to its ~46×29 px box.
- Mood/streak state machine: rapid clicks escalate calm → annoyed → angry,
  and the 16th quick click makes it fly off, persist `owl_huffed`, and
  turn the feature off until re-enabled in Settings.

## Decision

- New module `owl_companion.rs` (application layer). `OwlCompanion` is a
  plain state struct owned by `StoryWorkspace`: perch, position, flight,
  mood/streak, sleep, current bubble and queue. Rendering is a
  `.absolute().inset_0()` overlay sibling of the toast stack.
- `push_toast` keeps its signature and semantics; when the companion is
  enabled it becomes `owl.notify(...)` which queues a `OwlMsg` (kind,
  title, body, actions, target perch, pose, ttl) instead of a `Toast`.
  The 4-card cap becomes 1 bubble + queue of 3; beyond that messages are
  dropped visually (same spirit as the card cap) and the bubble shows a
  "+N" chip.
- Perches are measured, not computed: a `canvas` marker reports its
  window-space bounds into a shared map during prepaint. `home` (status-bar
  slot, centre of 40×28), `pane-<id>` (a 40 px strip right after the last
  breadcrumb, so the owl's 46 px box stands just past the path; narrower than
  38 px means the crumbs fill the bar and the pane is not a perch), `title`
  (a 40 px strip ending at the update button), `drives` (the right end of the
  Drives header, centre 30 px from the dock edge). Panes and docks are cached
  views that do not repaint — and so do not re-report — while only the owl
  animates, so a remembered rect stays valid until replaced and **the
  workspace declares which perches exist each frame** (open panes, an open
  dock, the home slot, the title bar); `LeftDockShell` clears `drives` while
  another tab is showing. A perch that is not declared falls back to `home`.
- Drawing: GPUI's `svg()` paints one color, so the bird is up to 10 stacked
  monochrome SVG layers (body, eyes, pupils, beak, lid L/R, brow L/R,
  wing L/R) each tinted from theme tokens per the color table in the
  mock. Geometry is lifted verbatim from `owl-companion.html`'s defs
  (logo viewBox `-120 20 752 470`). An SVG that `usvg` rejects is dropped
  silently by GPUI, so `owl_layer_svgs_rasterize` renders every layer and
  fails on any that is malformed or empty.
- Layer transforms: a GPUI svg can only rotate/scale about its own centre,
  but the mock's CSS pivots at the shoulders, neck and feet. `Xf` (a 2-D
  affine) composes each layer's own motion → whole-bird motion (`rot`,
  `scale`, `tx`/`ty`, pivot at the feet) → flight bank (pivot 50 %/62 %) and
  `Xf::gpui_parts` converts the result to GPUI's scale/rotate/translate.
  Head-only moves (`tilt`, `nod`, `bow`) use `tilt`/`head_dy`/`head_sy`.
- Animation: frames are driven by the workspace `render`, which steps the
  owl and calls `window.request_animation_frame()` only while `owl.busy()`,
  so motion is locked to the display refresh (a 16 ms timer fires at the
  15.6 ms Windows timer granularity and judders against vsync). At rest
  nothing requests frames. A 500 ms pulse (50 ms while a life bar is
  draining) handles expiry, cool-down and blink/rest timers and only
  redraws when something visible changed. Moves are evaluated as keyframe
  functions over normalized time producing a `Pose` (lid/brow scaleY,
  pupil offset, wing rotation/opacity, head tilt, body translate/scale).
  `cx.reduce_motion()` swaps flights for fades and moves for a blink.
- Flights: single cubic Bézier, 420 ms + 0.75 ms/px clamped 500–1150 ms,
  arc height 28 % of the distance (24–120 px) varied ±20 % per flight,
  banking rotation on the whole bird, wings flap on the flight's own clock
  (240–360 ms period). The bubble opens 120 ms after landing and closes
  600 ms before the owl flies home.
- A resting owl re-seats its feet on its perch every frame (the marker is
  re-reported whenever its cached view's bounds change), and a flight in
  progress retargets the perch's current position.
- Bubble: bottom-anchored to the owl's head (its height never matters),
  left-anchored 40 px left of the owl, or flush right when a 300 px bubble
  would not fit, with the tail anchored from the same side. The clock stops
  while the pointer is over it; Esc dismisses it.
- Angry exit: the 16th quick click stomps and says "That's it. I'm out!",
  then flies out 700 ms later with the line trailing it, and the line goes
  when the owl is out of the window. There is no "owl flew off" card (the
  Settings switch keeps its "turn it back on" note); undelivered messages
  become toast cards at once.
- Mood streak is session-local and never persisted; `owl_huffed` is
  persisted and shows a note under the Settings switch until re-enabled.
- Out of scope for v1 (recorded, not silently dropped): floating ♪/!
  marks and dust puffs, screen-reader roles (no GPUI equivalent), and the
  row-flash of newly arrived files.

## Consequences

- `app-settings.json` gains `owl_companion` (default **`false`** — the
  design ships the owl off; the first implementation defaulted it to `true`),
  `owl_fly_to_target` (default `true`, disabled while the owl is off),
  `owl_huffed` (default `false`).
- The toast path is untouched; disabling the companion mid-bubble
  flushes the queue back into toast cards.
- Focused tests cover the streak/mood table, queue overflow, perch
  fallback and the enabled/disabled routing decision.
- Validation. Windows 11 Home (10.0.26200), 1920×1200 at 96 DPI, release
  build, isolated portable copy, window 1456×908 px, captured with
  `PrintWindow` (the session was locked). Scripted events were driven by a
  temporary env-gated demo hook that is not part of the commit.
  - First implementation (`8e7fca05`) as shipped: the owl was **on by
    default**; **no pupils** (`owl-pupils.svg` had an unclosed `<g>`, which
    `usvg` rejects and GPUI drops without a message); wings drawn ~10 px off
    the body (each wing box was centred on the shoulder but its art was not);
    the pane perch strip sat at the far right of the path bar instead of
    after the last crumb; the title perch overlapped the update button; the
    Drives perch overhung the dock edge; a resting owl never followed its
    perch, so resizing the window or rearranging panes left it floating over
    the file list; the bubble floated ~40 px above short messages; closed panes stayed perches; the flap phase was always ~0;
    animation ran off a 16 ms timer and the 500 ms pulse redrew the whole
    window twice a second at rest.
  - After the fixes: pupils, folded and flapping wings, and the bubble
    hanging off the head were checked frame by frame at home, on the left
    pane's path bar (after the `C:` crumb), on the title bar (clear of the
    update button) and on the Drives header; an error stayed at home with
    half-closed eyes and a "+1" chip; the 17-click sequence went calm →
    "Hoo… easy." → "Stop it!" (red eyes) → "That's it. I'm out!" → out of the
    right edge with the line trailing it and no card afterwards, with
    `owl_companion=false` and `owl_huffed=true` persisted.
  - Resize: with the owl landed on the left pane's path bar, the window was
    resized 1456×908 → 1100×700 → 1500×950; the owl stayed seated just past
    the `C:` crumb, bubble attached, each time.
  - Frame cadence while animating, from the app's own frame log without
    capture running (four flights/moves, ~500 frames): median 16.6–16.7 ms,
    p95 17.6–18.0 ms, worst 24.8 ms, two frames over 20 ms. Resting frames:
    none. (The previous timer-driven loop was not measured.)
  - `cargo test -p example-dock`: 80 passed (21 owl tests: affine math,
    wing-stays-attached, bank rigidity, perch liveness, hover-pause,
    angry-exit sequencing, queueing while airborne, following a moved perch,
    SVG rasterization).
  - Not yet exercised: reduced-motion, sleep, display scaling above 100 %,
    light themes with the final renderer, the Settings switch round trip,
    and Esc/hover on the bubble with a real pointer.
