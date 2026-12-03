import { signal, Text } from "nsh";
import type { JSX } from "nsh";
import { Tooltip } from "nsh/base";
import { tokens, uiRadius } from "../state";
import { FONT_SANS } from "../theme";

/**
 * Module-level singleton active tooltip token.
 * Guarantee: strictly at most ONE `<Tooltip>` can be open across the entire app
 * at any moment, preventing sticky overlapping tooltips when hovering rapidly
 * across toolbars or opening popups/dialogs.
 */
export const activeTipId = signal<symbol | null>(null);
let activeTipTimer: number | undefined;
let suppressTipsUntil = 0;

export function clearActiveTooltip(suppressMs = 0): void {
  if (suppressMs > 0) {
    const until = Date.now() + suppressMs;
    if (until > suppressTipsUntil) suppressTipsUntil = until;
  }
  if (activeTipTimer !== undefined) {
    clearTimeout(activeTipTimer);
    activeTipTimer = undefined;
  }
  if (activeTipId() !== null) {
    activeTipId.set(null);
  }
}

export function setActiveTooltip(id: symbol | null, autoDismissMs = 4500): void {
  if (activeTipTimer !== undefined) {
    clearTimeout(activeTipTimer);
    activeTipTimer = undefined;
  }
  activeTipId.set(id);
  if (id !== null && autoDismissMs > 0) {
    activeTipTimer = setTimeout(() => {
      if (activeTipId() === id) {
        activeTipId.set(null);
      }
      activeTipTimer = undefined;
    }, autoDismissMs);
  }
}

/**
 * Shared NSH `<Tooltip>` helper with controlled singleton open state.
 *
 * NSH `ViewProps.tooltip` requires a `<Tooltip>` JSX element (plain strings are
 * silently ignored). Use `tooltip={tip("...")}` on every interactive element.
 */
export const TOOLTIP_DELAY_MS = 100;

export function tip(text?: string): JSX.Element | undefined {
  if (!text) return undefined;
  const id = Symbol(text);
  return (
    <Tooltip
      open={activeTipId() === id}
      delay={TOOLTIP_DELAY_MS}
      onOpenChange={(ev) => {
        if (ev.open) {
          if (Date.now() < suppressTipsUntil) {
            if (activeTipId() !== null) clearActiveTooltip();
            return;
          }
          setActiveTooltip(id, 4500);
        } else if (activeTipId() === id) {
          clearActiveTooltip();
        }
      }}
      style={{
        backgroundColor: tokens().text,
        borderRadius: uiRadius(6),
        borderWidth: 1,
        borderColor: tokens().borderStrong,
        boxShadow: "0 8px 20px rgba(0,0,0,0.24)",
        paddingLeft: 8,
        paddingRight: 8,
        paddingTop: 4,
        paddingBottom: 4,
      }}
    >
      <Text
        style={{
          color: tokens().bg,
          fontFamily: FONT_SANS,
          fontSize: 11,
          textAlignVertical: "center",
        }}
      >
        {text}
      </Text>
    </Tooltip>
  );
}
