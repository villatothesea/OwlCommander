# 0070: Rounded-Mode Corner Radius Stepper

## Status

Accepted (v0.2.1 polish, no version bump). UI-only:

- `app-nsh/src/state.ts`
- `components/CornerRadiusStepper.tsx` (new)
- `components/Overlays.tsx` (Settings)
- `components/TitleBar.tsx` (Appearance popover)
- `lang.ts`

## Context

The user asked for the Square / Rounded buttons on the left. When Rounded is
selected, a radius control should sit on the right, with the current radius
as its minimum.

## Decision

### Layout

Both corner-style controls now place the toggle on the left and a
`− N px +` stepper on the right of the same row:

| Location | Toggle | Stepper |
| --- | --- | --- |
| Settings → Corners & Language | `setting-corner-style` | `setting-corner-radius` |
| Title-bar Appearance popover | `appearance-corner-style` | `appearance-corner-radius` |

The popover's separate "Corner style" text became the toggle's accessible
label and tooltip.

### Radius rules

- **New setting:** `cornerRadius`, from `CORNER_RADIUS_MIN` = 5 (the design
  radius every `uiRadius(5)` was drawn with, i.e. the previous look) to
  `CORNER_RADIUS_MAX` = 12. Values are clamped on input and on hydration.
- **Scaling:** `uiRadius(r)` = `scaledRadius(r, rounded, radius)`.
  - Square is always 0.
  - Rounded scales every design radius proportionally by `radius / 5`. A
    hairline `uiRadius(2)` grows with the cards instead of jumping to the
    same value.
  - Pills (`r >= 999`) stay pills.
- **Live:** changes apply to every tab, pane, card and dock through the
  existing `uiRadius` call sites.
- **Square mode:** the stepper is disabled and shows `0 px`. The chosen
  radius is kept and returns with Rounded.
- **Persistence:** `cornerRadius` is saved in the settings snapshot and
  restored by `applySettingsObject`. Reset to defaults sets 5.

## Verification

`nsh test app-nsh` → `corner radius: toggle on the left, Rounded-only radius
stepper on the right …`. It covers:

- the minimum is enforced;
- increasing the radius updates `left-dock-container` live (5 → 8 → 7);
- Square gives 0 and disables the stepper;
- the radius is restored when Rounded is selected again;
- the maximum is enforced;
- snapshot and hydration persistence.

The existing Square/Rounded popover test now checks the toggle label and the stepper's
position.
