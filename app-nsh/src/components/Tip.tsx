import { Overlay, signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import { Tooltip } from "nsh/base";
import {
  DEFAULT_TOOLTIP_DELAY_MS,
  tokens,
  tooltipDelayMs,
  uiRadius,
  windowViewport,
} from "../state";
import { FONT_SANS } from "../theme";

/**
 * Module-level singleton active tooltip token.
 * Guarantee: strictly at most ONE `<Tooltip>` can be open across the entire app
 * at any moment, preventing sticky overlapping tooltips when hovering rapidly
 * across toolbars or opening popups/dialogs.
 */
export const activeTipId = signal<symbol | null>(null);
let activeTipTimer: number | undefined;
let closeCurrentTipHost: (() => void) | null = null;
let suppressTipsUntil = 0;

function isTipSuppressed(): boolean {
  const now = Date.now();
  if (suppressTipsUntil - now > 10_000) {
    suppressTipsUntil = 0;
  }
  return now < suppressTipsUntil;
}

/**
 * Cursor-following pane tooltip state.
 * Uses an explicit per-target delay timer (`tooltipDelayMs()`, 500ms default)
 * with zero 300ms warm-up bypass so hovering item 1 -> item 2 -> item 3
 * consistently waits the full delay before appearing next to the cursor.
 */
export interface CursorTooltipState {
  key: string;
  text: string;
  x: number;
  y: number;
}

export const cursorTip = signal<CursorTooltipState | null>(null);
let activeCursorTipKey: string | null = null;
let lastCursorTipX = -1;
let lastCursorTipY = -1;
let cursorPending: {
  key: string;
  text: string;
  x: number;
  y: number;
  timer: number;
} | null = null;
let cursorAutoHideTimer: number | undefined;

/** O(1) plain-variable guard (zero signal reads) so row onMouseMove can short-circuit. */
export function hasActiveOrPendingCursorTip(): boolean {
  return activeCursorTipKey !== null || cursorPending !== null;
}

function cancelCursorTimers(): void {
  if (cursorPending) {
    clearTimeout(cursorPending.timer);
    cursorPending = null;
  }
  if (cursorAutoHideTimer !== undefined) {
    clearTimeout(cursorAutoHideTimer);
    cursorAutoHideTimer = undefined;
  }
}

function dismissCurrentTipHost(): void {
  const fn = closeCurrentTipHost;
  closeCurrentTipHost = null;
  if (fn) fn();
}

export function clearActiveTooltip(suppressMs = 0): void {
  if (suppressMs > 0) {
    const until = Date.now() + suppressMs;
    if (until > suppressTipsUntil) suppressTipsUntil = until;
  }
  if (activeTipTimer !== undefined) {
    clearTimeout(activeTipTimer);
    activeTipTimer = undefined;
  }
  dismissCurrentTipHost();
  if (activeTipId() !== null) {
    activeTipId.set(null);
  }
  cancelCursorTimers();
  if (activeCursorTipKey !== null) {
    activeCursorTipKey = null;
    cursorTip.set(null);
  }
}

export function setActiveTooltip(
  id: symbol | null,
  autoDismissMs = 4500,
  onCloseHost?: () => void,
): void {
  if (activeTipTimer !== undefined) {
    clearTimeout(activeTipTimer);
    activeTipTimer = undefined;
  }
  if (closeCurrentTipHost && closeCurrentTipHost !== onCloseHost) {
    const prev = closeCurrentTipHost;
    closeCurrentTipHost = null;
    prev();
  }
  closeCurrentTipHost = id !== null ? (onCloseHost ?? null) : null;
  cancelCursorTimers();
  if (activeCursorTipKey !== null) {
    activeCursorTipKey = null;
    cursorTip.set(null);
  }
  activeTipId.set(id);
  if (id !== null && autoDismissMs > 0) {
    activeTipTimer = setTimeout(() => {
      if (activeTipId() === id) {
        dismissCurrentTipHost();
        activeTipId.set(null);
      }
      activeTipTimer = undefined;
    }, autoDismissMs);
  }
}

export function enterCursorTip(
  key: string,
  text: string,
  x: number,
  y: number,
  autoDismissMs = 4500,
): void {
  if (!text) return;
  if (activeTipTimer !== undefined) {
    clearTimeout(activeTipTimer);
    activeTipTimer = undefined;
  }
  dismissCurrentTipHost();
  if (activeTipId() !== null) {
    activeTipId.set(null);
  }
  if (activeCursorTipKey !== key) {
    if (cursorAutoHideTimer !== undefined) {
      clearTimeout(cursorAutoHideTimer);
      cursorAutoHideTimer = undefined;
    }
    if (activeCursorTipKey !== null) {
      activeCursorTipKey = null;
      cursorTip.set(null);
    }
  }
  if (isTipSuppressed()) {
    cancelCursorTimers();
    return;
  }
  if (cursorPending) {
    if (cursorPending.key === key) {
      cursorPending.text = text;
      cursorPending.x = x;
      cursorPending.y = y;
      return;
    }
    clearTimeout(cursorPending.timer);
    cursorPending = null;
  }
  const delay = Math.max(0, tooltipDelayMs());
  const timer = setTimeout(() => {
    if (!cursorPending || cursorPending.key !== key) return;
    const snap = cursorPending;
    cursorPending = null;
    if (isTipSuppressed()) return;
    activeCursorTipKey = snap.key;
    lastCursorTipX = Math.round(snap.x);
    lastCursorTipY = Math.round(snap.y);
    cursorTip.set({ key: snap.key, text: snap.text, x: lastCursorTipX, y: lastCursorTipY });
    if (cursorAutoHideTimer !== undefined) {
      clearTimeout(cursorAutoHideTimer);
    }
    cursorAutoHideTimer = setTimeout(() => {
      if (activeCursorTipKey === key) {
        activeCursorTipKey = null;
        cursorTip.set(null);
      }
      cursorAutoHideTimer = undefined;
    }, autoDismissMs);
  }, delay);
  cursorPending = { key, text, x, y, timer };
}

export function moveCursorTip(
  key: string,
  text: string,
  x: number,
  y: number,
): void {
  if (!text) return;
  // Fast O(1) short-circuit when no tooltip is open or pending.
  if (activeCursorTipKey === null && cursorPending === null) return;
  if (activeCursorTipKey === key) {
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (Math.abs(rx - lastCursorTipX) < 2 && Math.abs(ry - lastCursorTipY) < 2) {
      return;
    }
    lastCursorTipX = rx;
    lastCursorTipY = ry;
    cursorTip.set({ key, text, x: rx, y: ry });
    return;
  }
  if (cursorPending && cursorPending.key === key) {
    cursorPending.text = text;
    cursorPending.x = x;
    cursorPending.y = y;
  }
}

export function leaveCursorTip(key?: string): void {
  if (!key || (cursorPending && cursorPending.key === key)) {
    if (cursorPending) {
      clearTimeout(cursorPending.timer);
      cursorPending = null;
    }
  }
  if (!key || activeCursorTipKey === key) {
    if (cursorAutoHideTimer !== undefined) {
      clearTimeout(cursorAutoHideTimer);
      cursorAutoHideTimer = undefined;
    }
    if (activeCursorTipKey !== null) {
      activeCursorTipKey = null;
      cursorTip.set(null);
    }
  }
}

export function CursorTooltipOverlay() {
  const tipState = () => cursorTip();
  const pos = () => {
    const cur = tipState();
    if (!cur) return { left: 0, top: 0 };
    const vp = windowViewport();
    const vpW = Math.max(320, vp.width || 1440);
    const vpH = Math.max(240, vp.height || 900);
    const estW = Math.min(360, Math.max(64, cur.text.length * 7 + 20));
    const estH = 26;
    const rawX = Math.round(cur.x) + 12;
    const rawY = Math.round(cur.y) + 18;
    const left = Math.max(8, Math.min(rawX, vpW - estW - 8));
    const top =
      rawY + estH > vpH - 8 ? Math.max(8, Math.round(cur.y) - estH - 6) : Math.max(8, rawY);
    return { left, top };
  };

  return (
    <If when={tipState() !== null}>
      <Overlay
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          pointerEvents: "none",
        }}
      >
        <View
          testID="pane-cursor-tooltip"
          style={{
            position: "absolute",
            left: pos().left,
            top: pos().top,
            maxWidth: 360,
            backgroundColor: tokens().text,
            borderRadius: uiRadius(5),
            borderWidth: 1,
            borderColor: tokens().borderStrong,
            boxShadow: "0 8px 20px rgba(0,0,0,0.24)",
            paddingLeft: 8,
            paddingRight: 8,
            paddingTop: 4,
            paddingBottom: 4,
            pointerEvents: "none",
          }}
        >
          <Text
            style={{
              numberOfLines: 1,
              color: tokens().bg,
              fontFamily: FONT_SANS,
              fontSize: 11,
              textAlignVertical: "center",
            }}
          >
            {tipState()?.text ?? ""}
          </Text>
        </View>
      </Overlay>
    </If>
  );
}

/**
 * Shared NSH `<Tooltip>` helper with controlled singleton open state.
 *
 * NSH `ViewProps.tooltip` requires a `<Tooltip>` JSX element (plain strings are
 * silently ignored). Use `tooltip={tip("...")}` on every interactive element.
 */
/** Default hover delay; the live value comes from the persisted `tooltipDelayMs` setting. */
export const TOOLTIP_DELAY_MS = DEFAULT_TOOLTIP_DELAY_MS;

export function tip(text?: string): JSX.Element | undefined {
  if (!text) return undefined;
  const id = Symbol(text);
  const localOpen = signal(false);
  const closeSelf = () => {
    if (localOpen()) localOpen.set(false);
  };
  return (
    <Tooltip
      open={localOpen()}
      delay={tooltipDelayMs()}
      onOpenChange={(ev) => {
        if (ev.open) {
          if (isTipSuppressed()) {
            closeSelf();
            if (activeTipId() !== null) clearActiveTooltip();
            return;
          }
          localOpen.set(true);
          setActiveTooltip(id, 4500, closeSelf);
        } else {
          closeSelf();
          if (activeTipId() === id) {
            clearActiveTooltip();
          }
        }
      }}
      style={{
        backgroundColor: tokens().text,
        borderRadius: uiRadius(5),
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
