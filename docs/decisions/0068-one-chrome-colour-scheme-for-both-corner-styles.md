# 0068: One TitleBar / Toolbar Colour Scheme for Square and Rounded Corners

## Status

Accepted (v0.2.1 polish, no version bump). UI-only: `app-nsh`
`components/TitleBar.tsx` and `components/Toolbar.tsx`.

## Context

Switching **Settings → Corner style** between Rounded and Square changed
more than corners. In Square mode:

- the title bar switched from `surface` to the `chrome` token;
- the toolbar switched to the `toolbar` token;
- both gained a 1 px bottom border;
- toolbar groups gained right dividers;
- the search box took a strong border and an accent icon.

The window therefore looked re-themed, and the user asked that Square mode
keep the Rounded colour scheme.

## Decision

The corner style controls **geometry only**: corner radius (`uiRadius`)
and the Rounded-only card shadows. It never changes colours or chrome
surfaces.

In both modes:

- The title bar and toolbar use `tokens().surface` with no bottom border.
- Toolbar groups have no divider.
- The search box uses the `border` token and a `muted` icon.

These are the Rounded-mode values. The `chrome` / `toolbar` theme tokens
remain for the other surfaces that already use them.

## Verification

`nsh test app-nsh` → `Square and Rounded corner styles share one TitleBar /
Toolbar colour scheme (only radius and shadows differ)`.

The test switches the corner style through Settings and asserts identical
title bar and toolbar background colours. The toolbar root gained the test
ID `app-toolbar` for this. All earlier corner-style layout tests still pass.
