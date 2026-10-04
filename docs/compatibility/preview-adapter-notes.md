# Preview adapter notes (phase F)

Date: 2026-09-18

## Built-in presenters (live)

| Class | Behavior |
|---|---|
| Text | in-app text pane (byte cap) |
| Image | thumbnail / image pane |
| Pdf | metadata summary + system open |
| Video/Audio | metadata summary + system open |
| Archive | zip/central-dir style summary when possible |
| Font | size/ext summary + system open (rasterization deferred) |

## Adapter sketch

`PreviewClass` → spawn reader → `PreviewState::{Text,Hint,Loading,Unsupported}`.

A future Yazi previewer plugin host would plug in at the reader step; offline policy keeps that behind mlua/vendor decision.
