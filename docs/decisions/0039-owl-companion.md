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
- Perches are measured, not computed: a zero-size `canvas` marker reports
  its window-space bounds into a shared `Rc<RefCell>` map during prepaint.
  `home` (status-bar slot), `pane-N` (each pane's path bar), `title`
  (titlebar owl button), `drives` (Drives header). A missing marker falls
  back to `home`.
- Drawing: GPUI's `svg()` paints one color, so the bird is 10 stacked
  monochrome SVG layers (body, eyes, pupils, beak, lid L/R, brow L/R,
  wing L/R) each tinted from theme tokens per the color table in the
  mock. Geometry is lifted verbatim from `owl-companion.html`'s defs
  (logo viewBox `-120 20 752 470`).
- Animation: a single `cx.spawn` tick (~60 fps via 16 ms timer) advances
  flights and moves only while `owl.busy()`; at rest the loop exits and
  the owl paints 0 extra frames. Moves are evaluated as keyframe
  functions over normalized time producing a `Pose` (lid/brow scaleY,
  pupil offset, wing rotation/opacity, head tilt, body translate/scale).
  `cx.reduce_motion()` swaps flights for fades and moves for a blink.
- Flights: single cubic Bézier, 420 ms + 0.75 ms/px clamped 500–1150 ms,
  banking rotation on the box, wings flap while `flight.is_some()`.
- Mood streak is session-local and never persisted; `owl_huffed` is
  persisted and shows a note under the Settings switch until re-enabled.
- Out of scope for v1 (recorded, not silently dropped): floating ♪/!
  marks and dust puffs, screen-reader roles (no GPUI equivalent), and the
  row-flash of newly arrived files.

## Consequences

- `app-settings.json` gains `owl_companion` (default `true`),
  `owl_fly_to_target` (default `true`), `owl_huffed` (default `false`).
- The toast path is untouched; disabling the companion mid-bubble
  flushes the queue back into toast cards.
- Focused tests cover the streak/mood table, queue overflow, perch
  fallback and the enabled/disabled routing decision.
- Validation so far: `cargo +1.98.0 check/clippy/test` clean (67 tests),
  release build launched on Windows 11 (OwlCommander.exe); toasts route
  into the companion (`[toast] Ok restored previous session` logged with
  no card shown). Visual inspection of the entrance, flight paths, bubble
  layout, mood streak, angry exit + re-enable, and reduced-motion mode is
  still pending and must be recorded here once exercised.
