import {
  createAnimatedValue,
  Easing,
  effect,
  Overlay,
  PanResponder,
  signal,
  Text,
  View,
} from "nsh";
import type { InputRef, ViewRef } from "nsh";
import process from "process";
import { measureView } from "../measureView";

const IS_OWL_DEV_BUILD = (() => {
  try {
    return process.env?.OWL_DEV === "1";
  } catch {
    return false;
  }
})();
import {
  ContextMenu,
  Input,
  MenuItem,
  MenuSeparator,
  Popover,
  TitleBar as NshTitleBar,
} from "nsh/base";
import { currentWindow, titleBar as nshTitleBarArea } from "nsh/desktop";
import type { Display } from "nsh/desktop";
import { compactInlineInputWidth } from "../dockGroups";
import { SvgIcon, type IconName } from "../icons";
import { t, tf } from "../lang";
import {
  activeDrag,
  activeWorkspaceTabId,
  addWorkspaceTab,
  closeOtherWorkspaceTabs,
  closeWorkspaceTab,
  colorMode,
  duplicateWorkspaceTab,
  endDrag,
  followSystemColor,
  keymapHelpOpen,
  registerOwlPerch,
  renameWorkspaceTab,
  roundedCorners,
  schedulePersistSettings,
  selectWorkspaceTab,
  setCustomAccent,
  setSurfaceTone,
  settingsOpen,
  settingsPage,
  setWorkspaceTabAccent,
  startDrag,
  surfaceTone,
  TAB_DRAG_THRESHOLD_PX,
  themeFamilyId,
  togglePinWorkspaceTab,
  tokens,
  uiRadius,
  cardSurfaceStyle,
  cardStyleSignature,
  studioCardShadow,
  updateDrag,
  updateInfo,
  windowMaximized,
  workspaceTabs,
  type ActiveWorkspaceTabDrag,
  type TabDragSlot,
} from "../state";
import { FAMILIES, FONT_MONO, FONT_SANS, SURFACE_TONE_PRESETS } from "../theme";
import { ColorPalette } from "./ColorPalette";
import { clearActiveTooltip, tip } from "./Tip";
import { CornerRadiusStepper } from "./CornerRadiusStepper";

/** Height of the app-drawn title bar; `<Window titleBar={{ height }}>` centers the system buttons in it. */
export const TITLE_BAR_HEIGHT = 38;

/**
 * Main window chrome, spread onto `<Window id="main">`. A hidden (not removed) title bar keeps
 * WS_CAPTION, so DWM plays the launch fade and the minimize / maximize / restore transitions, and
 * Windows 11 draws the caption buttons (snap layouts). `frame: "none"` must not come back: it maps
 * to WS_POPUP and disables those transitions (ADR 0060 section 4).
 */
export const MAIN_WINDOW_CHROME = {
  titleBar: { style: "hidden", height: TITLE_BAR_HEIGHT },
} as const;

/** Fallback content size when no display is known (headless, web). */
export const FALLBACK_WINDOW_SIZE = { width: 1440, height: 900 } as const;

/**
 * Initial size / position for the maximized main window: the primary display's work area
 * (`visibleBounds`, taskbar excluded), in whole points, so the first frame already covers the
 * screen even before Win32 applies WS_MAXIMIZE. Falls back to a centered 1440x900 window.
 */
export function initialWindowPlacement(list: readonly Display[] | null | undefined): {
  size: { width: number; height: number };
  position: { x: number; y: number } | "center";
} {
  const primary = list?.find((d) => d.primary) ?? list?.[0];
  const vb = primary?.visibleBounds;
  const w = Math.floor(vb?.size?.width ?? 0);
  const h = Math.floor(vb?.size?.height ?? 0);
  if (!vb || w < 640 || h < 480) {
    return { size: { ...FALLBACK_WINDOW_SIZE }, position: "center" };
  }
  return {
    size: { width: w, height: h },
    position: { x: Math.round(vb.origin.x), y: Math.round(vb.origin.y) },
  };
}

/** Duration of the workspace-tab active pill glide (ms, cubic ease-out). */
export const WORKSPACE_TAB_SLIDE_MS = 140;

/**
 * One frame of the workspace-tab pill glide: cubic ease-out from `from` to `to` over
 * `WORKSPACE_TAB_SLIDE_MS`, rounded to whole points (no fractional geometry).
 */
export function tabPillFrame(
  from: { x: number; w: number },
  to: { x: number; w: number },
  elapsedMs: number,
): { x: number; w: number; done: boolean } {
  const k = Math.max(0, Math.min(1, elapsedMs / WORKSPACE_TAB_SLIDE_MS));
  const e = 1 - Math.pow(1 - k, 3);
  return {
    x: Math.round(from.x + (to.x - from.x) * e),
    w: Math.round(from.w + (to.w - from.w) * e),
    done: k >= 1,
  };
}

/**
 * Width the system's own caption buttons take at the bar's right end (Windows 11 draws them for a
 * `titleBar: { style: "hidden" }` window). 0 headless, in `nsh test`, on the web and wherever the
 * app must draw its own minimize / maximize / close buttons.
 */
export function systemCaptionButtonsWidth(): number {
  try {
    const right = nshTitleBarArea()?.right ?? 0;
    return Number.isFinite(right) && right > 0 ? Math.round(right) : 0;
  } catch {
    return 0;
  }
}

/** True when the app must draw its own caption buttons (no system ones in the bar). */
export function appDrawsCaptionButtons(): boolean {
  return systemCaptionButtonsWidth() <= 0;
}

function TitleActionBtn(props: {
  testID?: string;
  icon: IconName;
  label: string | (() => string);
  active?: () => boolean;
  tint?: () => string;
  onPress: () => void;
}) {
  const isActive = () => props.active?.() ?? false;
  const resolvedLabel = () =>
    typeof props.label === "function" ? props.label() : t(props.label);
  const resolvedTint = () =>
    props.tint
      ? props.tint()
      : isActive()
        ? tokens().accent
        : tokens().iconFg;
  return (
    <View
      testID={props.testID}
      accessibilityValue={{ text: resolvedTint() }}
      onPress={props.onPress}
      role="button"
      accessibilityLabel={resolvedLabel()}
      tooltip={tip(resolvedLabel())}
      hoverStyle={{ backgroundColor: tokens().hover }}
      activeStyle={{ backgroundColor: tokens().press }}
      style={{
        width: 28,
        height: 26,
        borderRadius: uiRadius(5),
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: isActive() ? tokens().accentSoft : "transparent",
        cursor: "pointer",
      }}
    >
      <SvgIcon name={props.icon} size={16} color={resolvedTint()} />
    </View>
  );
}

export function TitleBar() {
  let titlePerchRef: ViewRef | null = null;
  const measureTitlePerch = () => {
    measureView(titlePerchRef)
      .then((m) => {
        if (m) {
          registerOwlPerch("titlebar", {
            x: m.pagePosition.x,
            y: m.pagePosition.y,
            w: m.bounds.size.width,
            h: m.bounds.size.height,
          });
        }
      })
      .catch(() => {});
  };

  const handleMinimize = () => {
    try {
      currentWindow()?.minimize();
    } catch {}
  };
  const handleMaximize = () => {
    const nextMax = !windowMaximized();
    windowMaximized.set(nextMax);
    try {
      const win = currentWindow();
      if (!win) return;
      const mode = win.state()?.mode;
      const target = mode === "maximized" ? "normal" : "maximized";
      windowMaximized.set(target === "maximized");
      win.setMode(target);
    } catch {}
  };
  const handleClose = () => {
    try {
      currentWindow()?.close();
    } catch {}
  };

  const themePopoverTab = signal<"base" | "accent">("base");
  const editingTabId = signal<string | null>(null);
  const editingTabDraft = signal<string>("");

  const startInlineTabRename = (tabId: string, currentTitle: string) => {
    clearActiveTooltip();
    selectWorkspaceTab(tabId);
    editingTabDraft.set(currentTitle);
    editingTabId.set(tabId);
  };

  const commitInlineTabRename = (tabId: string, rawText?: string) => {
    if (editingTabId() !== tabId) return;
    const trimmed = (rawText ?? editingTabDraft()).trim();
    editingTabId.set(null);
    if (trimmed) {
      renameWorkspaceTab(tabId, trimmed);
    }
  };

  const cancelInlineTabRename = (tabId: string) => {
    if (editingTabId() === tabId) {
      editingTabId.set(null);
    }
  };

  // --- Workspace Tab Drag-to-Reorder: layout snapshot + ghost + eased neighbor displacement ---
  const TAB_GAP = 3;
  const tabLayouts = new Map<string, { left: number; width: number }>();
  // Reactive slot boxes (track coordinates) driving the shared sliding active pill.
  const tabBoxes = signal<Record<string, { x: number; y: number; w: number; h: number }>>({});
  const recordTabBox = (id: string, x: number, y: number, w: number, h: number) => {
    const next = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    const prev = tabBoxes()[id];
    if (prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h) {
      return;
    }
    tabBoxes.update((m) => ({ ...m, [id]: next }));
  };
  const tabRefs = new Map<string, ViewRef | null>();
  let skipNextTabDrag = false;

  const activeTabDrag = (): ActiveWorkspaceTabDrag | null => {
    const d = activeDrag();
    return d && d.kind === "workspaceTab" && d.dragging ? d : null;
  };

  const buildTabDragSlots = (): { slots: TabDragSlot[]; stripWidth: number } => {
    const tabs = workspaceTabs();
    const slots: TabDragSlot[] = [];
    let cursor = 0;
    for (let i = 0; i < tabs.length; i++) {
      const m = tabLayouts.get(tabs[i].id);
      const width = m && m.width > 0 ? m.width : 128;
      const left = m && m.width > 0 ? m.left : cursor;
      slots.push({ id: tabs[i].id, left, width });
      cursor = left + width + TAB_GAP;
    }
    const last = slots[slots.length - 1];
    const stripWidth = last ? last.left + last.width : 0;
    return { slots, stripWidth };
  };

  const beginTabDrag = (
    tabId: string,
    pageX: number,
    source: "mouse" | "pan" = "mouse",
  ) => {
    if (editingTabId() !== null) return;
    const tabs = workspaceTabs();
    if (tabs.length <= 1) return;
    const fromIndex = tabs.findIndex((t) => t.id === tabId);
    if (fromIndex < 0) return;
    const { slots, stripWidth } = buildTabDragSlots();
    const mySlot = slots[fromIndex];
    if (!mySlot) return;
    startDrag({
      kind: "workspaceTab",
      source,
      tabId,
      fromIndex,
      targetIndex: fromIndex,
      startX: pageX,
      currentX: pageX,
      dx: 0,
      dragging: false,
      startLeft: mySlot.left,
      tabWidth: mySlot.width,
      stripWidth,
      slots,
    });
    // Refine measured bounds asynchronously if any ref is mounted
    const myRef = tabRefs.get(tabId);
    measureView(myRef)
      .then((m) => {
        if (!m || m.bounds.size.width <= 0) return;
        const cur = activeDrag();
        if (cur?.kind === "workspaceTab" && cur.tabId === tabId && !cur.dragging) {
          tabLayouts.set(tabId, {
            left: tabLayouts.get(tabId)?.left ?? cur.startLeft,
            width: m.bounds.size.width,
          });
        }
      })
      .catch(() => {});
  };

  // ---- Shared sliding active pill: one view glides (x + width) to the active tab's slot ----
  const pillTarget = () => tabBoxes()[activeWorkspaceTabId()] ?? null;
  const pillX = signal(0);
  const pillW = signal(0);
  const pillReady = signal(false);
  let pillRaf: number | undefined;
  let lastDragEndAt = 0;
  let wasDragging = false;
  const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const stopPill = () => {
    if (pillRaf !== undefined) {
      cancelAnimationFrame(pillRaf);
      pillRaf = undefined;
    }
  };
  effect(() => {
    const dragging = activeTabDrag() !== null;
    if (wasDragging && !dragging) lastDragEndAt = nowMs();
    wasDragging = dragging;
    const tgt = pillTarget();
    if (!tgt || tgt.w <= 0) return;
    stopPill();
    // Snap (no glide) on first placement and while / right after a drag-reorder re-lays the slots.
    if (!pillReady() || dragging || nowMs() - lastDragEndAt < 250) {
      pillX.set(tgt.x);
      pillW.set(tgt.w);
      pillReady.set(true);
      return;
    }
    const fromX = pillX();
    const fromW = pillW();
    if (fromX === tgt.x && fromW === tgt.w) return;
    const startAt = nowMs();
    const step = () => {
      const f = tabPillFrame({ x: fromX, w: fromW }, tgt, nowMs() - startAt);
      pillX.set(f.x);
      pillW.set(f.w);
      pillRaf = f.done ? undefined : requestAnimationFrame(step);
    };
    pillRaf = requestAnimationFrame(step);
    return stopPill;
  });
  const activeTabAccent = () => {
    const tab = workspaceTabs().find((w) => w.id === activeWorkspaceTabId());
    return tab?.accent ?? tokens().accent;
  };

  const ghostTab = () => {
    const d = activeTabDrag();
    if (!d) return null;
    return workspaceTabs().find((t) => t.id === d.tabId) ?? null;
  };

  const ghostLeft = () => {
    const d = activeTabDrag();
    if (!d) return 0;
    const maxLeft = Math.max(0, d.stripWidth - d.tabWidth);
    return Math.max(0, Math.min(maxLeft, d.startLeft + d.dx));
  };

  return (
    <NshTitleBar
      testID="app-title-bar"
      accessibilityValue={{ text: String(systemCaptionButtonsWidth()) }}
      onMouseLeave={() => clearActiveTooltip()}
      style={{
        height: TITLE_BAR_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        ...(appDrawsCaptionButtons() ? { paddingRight: 0 } : {}),
        gap: 6,
        // One colour scheme in both corner styles (Square only drops radius
        // and shadows, never the surface): ADR 0068.
        backgroundColor: tokens().surface,
        borderBottomWidth: 0,
        borderColor: tokens().border,
      }}
    >
      {/* Workspace Tabs with Drag-to-Reorder + Right-Click Context Menus */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 8,
          gap: TAB_GAP,
          flexShrink: 0,
        }}
      >
        <View
          testID="workspace-tabs-track"
          style={{
            position: "relative",
            flexDirection: "row",
            alignItems: "center",
            gap: TAB_GAP,
            overflow: "visible",
          }}
        >
          <If when={pillReady()}>
            <View
              testID="workspace-tab-indicator"
              accessibilityDescription={cardStyleSignature()}
              accessibilityValue={{
                text: `${pillTarget()?.x ?? 0},${pillTarget()?.w ?? 0}`,
              }}
              style={{
                position: "absolute",
                left: pillX(),
                top: pillTarget()?.y ?? 0,
                width: pillW(),
                height: pillTarget()?.h ?? 28,
                // Same card surface as the panes / dock cards: 1px border, uiRadius(5),
                // bottom-right studioCardShadow() (Rounded) / 0px + no shadow (Square).
                ...cardSurfaceStyle(),
                pointerEvents: "none",
                opacity: activeTabDrag() ? 0 : 1,
              }}
            >
              <View
                testID="workspace-tab-indicator-accent"
                style={{
                  position: "absolute",
                  left: 8,
                  right: 8,
                  bottom: 0,
                  height: 2,
                  borderRadius: uiRadius(1),
                  backgroundColor: activeTabAccent(),
                  transitionProperty: "colors",
                  transitionDuration: WORKSPACE_TAB_SLIDE_MS,
                  transitionTimingFunction: "ease-out",
                }}
              />
            </View>
          </If>
          <Each of={workspaceTabs()} key={(tab) => tab.id}>
            {(tab, idx) => {
              const active = () => activeWorkspaceTabId() === tab().id;
              // Until the pill is placed (first frame), the active tab paints its own fill.
              const ownFill = () => active() && !pillReady();
              const tabAccentOpacity = () =>
                active() ? (ownFill() ? 1 : 0) : tab().accent ? 0.45 : 0;
              const isEditing = () => editingTabId() === tab().id;
              const tabAccent = () => tab().accent ?? tokens().accent;
              const isDraggedSource = () => {
                const d = activeTabDrag();
                return d !== null && d.tabId === tab().id;
              };

              const neighborShiftTarget = () => {
                const d = activeTabDrag();
                if (!d || d.tabId === tab().id) return 0;
                const myIndex = idx();
                const step = d.tabWidth + TAB_GAP;
                if (
                  d.fromIndex < d.targetIndex &&
                  myIndex > d.fromIndex &&
                  myIndex <= d.targetIndex
                ) {
                  return -step;
                }
                if (
                  d.fromIndex > d.targetIndex &&
                  myIndex >= d.targetIndex &&
                  myIndex < d.fromIndex
                ) {
                  return step;
                }
                return 0;
              };

              const shiftX = createAnimatedValue(0);
              let lastShiftTarget = 0;
              effect(() => {
                const d = activeTabDrag();
                const nextTarget = neighborShiftTarget();
                if (!d) {
                  if (lastShiftTarget !== 0) {
                    lastShiftTarget = 0;
                    shiftX.set(0);
                  }
                  return;
                }
                if (nextTarget !== lastShiftTarget) {
                  lastShiftTarget = nextTarget;
                  void shiftX.timing(nextTarget, {
                    duration: 165,
                    easing: Easing.out(Easing.cubic),
                  });
                }
              });

              const tabPan = PanResponder.create({
                onStartShouldSetPanResponder: () => false,
                onMoveShouldSetPanResponder: (
                  _e: unknown,
                  g: { dx: number; dy: number },
                ) =>
                  !isEditing() &&
                  workspaceTabs().length > 1 &&
                  Math.abs(g.dx) >= TAB_DRAG_THRESHOLD_PX,
                onPanResponderGrant: (
                  _e: unknown,
                  g: { x0: number; moveX: number; moveY: number },
                ) => {
                  clearActiveTooltip();
                  beginTabDrag(tab().id, g.x0, "pan");
                  updateDrag(g.moveX, g.moveY);
                },
                onPanResponderMove: (
                  _e: unknown,
                  g: { x0: number; moveX: number; moveY: number },
                ) => {
                  const cur = activeDrag();
                  if (!cur || cur.kind !== "workspaceTab") {
                    beginTabDrag(tab().id, g.x0, "pan");
                  }
                  updateDrag(g.moveX, g.moveY);
                },
                onPanResponderRelease: () => {
                  endDrag();
                },
                onPanResponderTerminate: () => {
                  endDrag();
                },
              }).panHandlers;

              return (
                <View
                  testID={`workspace-tab-slot-${tab().id}`}
                  accessibilityValue={{ text: String(Math.round(neighborShiftTarget())) }}
                  ref={(r: ViewRef | null) => {
                    tabRefs.set(tab().id, r);
                  }}
                  onLayout={(e) => {
                    tabLayouts.set(tab().id, {
                      left: e.bounds.origin.x,
                      width: e.bounds.size.width,
                    });
                    recordTabBox(
                      tab().id,
                      e.bounds.origin.x,
                      e.bounds.origin.y,
                      e.bounds.size.width,
                      e.bounds.size.height,
                    );
                  }}
                  style={{
                    transform: [{ translateX: shiftX }],
                    opacity: isDraggedSource() ? 0 : 1,
                  }}
                >
                  <ContextMenu
                    popupStyle={{
                      width: 204,
                      padding: 4,
                      borderRadius: uiRadius(5),
                      backgroundColor: tokens().raised,
                      borderWidth: 1,
                      borderColor: tokens().borderStrong,
                      boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
                      gap: 1,
                    }}
                    trigger={
                      <View
                        testID={`workspace-tab-${tab().id}`}
                        {...tabPan}
                        onPressDown={(e) => {
                          if (skipNextTabDrag) {
                            skipNextTabDrag = false;
                            return;
                          }
                          if (isEditing()) return;
                          if (!active()) {
                            selectWorkspaceTab(tab().id);
                          }
                          beginTabDrag(tab().id, e.pagePosition.x);
                        }}
                        onPress={(e) => {
                          if (isEditing() || tab().pinned) return;
                          if (e.clickCount >= 2) {
                            if (activeDrag()?.kind === "workspaceTab") {
                              endDrag();
                            }
                            startInlineTabRename(tab().id, tab().title);
                          }
                        }}
                        onPressUp={() => {
                          const d = activeDrag();
                          if (d?.kind === "workspaceTab" && !d.dragging) {
                            endDrag();
                          }
                        }}
                        role="button"
                        tooltip={tip(
                          tab().pinned
                            ? tf("{title} (pinned · right-click to unpin or change color)", { title: tab().title })
                            : tf("{title} (double-click to rename · right-click to pin, color & options)", { title: tab().title }),
                        )}
                        hoverStyle={{
                          backgroundColor: active()
                            ? ownFill()
                              ? tokens().bg
                              : "transparent"
                            : tokens().hover,
                        }}
                        style={{
                          height: 28,
                          maxWidth: 196,
                          minWidth: 112,
                          borderRadius: uiRadius(5),
                          position: "relative",
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 7,
                          paddingLeft: 8,
                          paddingRight: 7,
                          backgroundColor: ownFill() ? tokens().bg : "transparent",
                          boxShadow: ownFill() ? studioCardShadow() : undefined,
                          borderWidth: 1,
                          borderColor: isEditing()
                            ? tokens().accent
                            : ownFill()
                              ? tokens().border
                              : "transparent",
                          overflow: "hidden",
                          cursor: isEditing() ? "text" : "pointer",
                          transitionProperty: "colors",
                          transitionDuration: 140,
                          transitionTimingFunction: "ease-out",
                        }}
                      >
                    {/* Inactive custom-accent hint; the active tab's bar rides on the sliding pill. */}
                    <View
                      testID={`workspace-tab-accent-${tab().id}`}
                      accessibilityValue={{
                        text: String(tabAccentOpacity()),
                      }}
                      style={{
                        position: "absolute",
                        left: 8,
                        right: 8,
                        bottom: 0,
                        height: 2,
                        borderRadius: uiRadius(1),
                        backgroundColor: tabAccent(),
                        opacity: tabAccentOpacity(),
                        pointerEvents: "none",
                        transitionProperty: "opacity, colors",
                        transitionDuration: 140,
                        transitionTimingFunction: "ease-out",
                      }}
                    />
                    <View
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: uiRadius(5),
                        backgroundColor: active()
                          ? tabAccent()
                          : tokens().neutralPillBg,
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <Text
                        style={{
                          color: active()
                            ? tab().accent
                              ? "#ffffff"
                              : tokens().accentFg
                            : tokens().muted,
                          fontFamily: FONT_MONO,
                          fontSize: 10,
                          fontWeight: 700,
                          textAlignVertical: "center",
                        }}
                      >
                        {idx() < 9 ? String(idx() + 1) : ""}
                      </Text>
                    </View>
                    <If
                      when={isEditing()}
                      else={
                        <Text
                          style={{
                            numberOfLines: 1,
                            flex: 1,
                            color: active() ? tokens().text : tokens().muted,
                            fontFamily: FONT_SANS,
                            fontSize: 12,
                            // Same weight in both states: bolding would widen the active tab and shift neighbors.
                            fontWeight: 400,
                            textAlignVertical: "center",
                          }}
                        >
                          {tab().title}
                        </Text>
                      }
                    >
                      <Input
                        testID={`tab-rename-input-${tab().id}`}
                        value={editingTabDraft()}
                        autoFocus
                        selectTextOnFocus
                        ref={(r: InputRef) => {
                          const txt = editingTabDraft();
                          queueMicrotask(() => {
                            try {
                              r?.setSelection(0, txt.length);
                            } catch {}
                          });
                        }}
                        onChange={(e) => editingTabDraft.set(e.value)}
                        onSubmit={(e) => commitInlineTabRename(tab().id, e.text)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            cancelInlineTabRename(tab().id);
                          }
                        }}
                        onKeyPress={(e) => {
                          if (e.key.toLowerCase() === "escape") {
                            cancelInlineTabRename(tab().id);
                          }
                        }}
                        onBlur={() => commitInlineTabRename(tab().id)}
                        style={{
                          flexGrow: 0,
                          flexShrink: 0,
                          width: compactInlineInputWidth(editingTabDraft(), 12, 28, 168),
                          minWidth: 28,
                          maxWidth: 168,
                          height: 20,
                          paddingLeft: 4,
                          paddingRight: 4,
                          paddingTop: 0,
                          paddingBottom: 0,
                          borderRadius: uiRadius(5),
                          backgroundColor: tokens().bg,
                          borderWidth: 1,
                          borderColor: tokens().accent,
                          color: tokens().text,
                          fontFamily: FONT_SANS,
                          fontSize: 12,
                        }}
                      />
                      <Overlay
                        style={{ pointerEvents: "none", width: 0, height: 0 }}
                        onCancel={() => cancelInlineTabRename(tab().id)}
                      />
                    </If>
                    <If
                      when={Boolean(tab().pinned)}
                      else={
                        <If when={workspaceTabs().length > 1}>
                          <View
                            onPressDown={() => {
                              skipNextTabDrag = true;
                            }}
                            onPress={() => closeWorkspaceTab(tab().id)}
                            role="button"
                            tooltip={tip(`${t("Close Tab")} ${tab().title}`)}
                            hoverStyle={{ backgroundColor: tokens().hoverStrong }}
                            style={{
                              width: 16,
                              height: 16,
                              borderRadius: uiRadius(5),
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                              cursor: "pointer",
                            }}
                          >
                            <SvgIcon name="winClose" size={10} color={tokens().muted} />
                          </View>
                        </If>
                      }
                    >
                      <View
                        style={{
                          width: 16,
                          height: 16,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <SvgIcon name="pin" size={11} color={tabAccent()} />
                      </View>
                    </If>
                  </View>
                }
              >
                <MenuItem
                  onSelect={() => addWorkspaceTab()}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    height: 28,
                    borderRadius: uiRadius(5),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 8,
                    paddingRight: 8,
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon name="plusBare" size={14} color={tokens().accent} />
                  <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                    {t("New tab")}
                  </Text>
                </MenuItem>
                <MenuItem
                  onSelect={() => togglePinWorkspaceTab(tab().id)}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    height: 28,
                    borderRadius: uiRadius(5),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 8,
                    paddingRight: 8,
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon
                    name="pin"
                    size={14}
                    color={tab().pinned ? tokens().accent : tokens().iconFg}
                  />
                  <Text style={{ flex: 1, color: tokens().text, fontSize: 12, fontWeight: tab().pinned ? 600 : 400 }}>
                    {tab().pinned ? t("Unpin tab") : t("Pin tab")}
                  </Text>
                </MenuItem>
                <MenuItem
                  disabled={Boolean(tab().pinned)}
                  onSelect={() => {
                    if (!tab().pinned) {
                      startInlineTabRename(tab().id, tab().title);
                    }
                  }}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    height: 28,
                    borderRadius: uiRadius(5),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 8,
                    paddingRight: 8,
                    opacity: tab().pinned ? 0.45 : 1,
                    cursor: tab().pinned ? "default" : "pointer",
                  }}
                >
                  <SvgIcon name="rename" size={14} color={tokens().iconFg} />
                  <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                    {t("Rename tab")}
                  </Text>
                </MenuItem>
                <MenuItem
                  onSelect={() => duplicateWorkspaceTab(tab().id)}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    height: 28,
                    borderRadius: uiRadius(5),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 8,
                    paddingRight: 8,
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon name="copy" size={14} color={tokens().iconFg} />
                  <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                    {t("Duplicate tab")}
                  </Text>
                </MenuItem>
                <MenuSeparator
                  style={{ height: 1, backgroundColor: tokens().border, marginTop: 3, marginBottom: 3 }}
                />
                <View style={{ paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4, gap: 4 }}>
                  <Text style={{ color: tokens().muted, fontFamily: FONT_SANS, fontSize: 10, fontWeight: 700 }}>
                    {t("Tab color")}
                  </Text>
                  <ColorPalette
                    compact
                    testID={`tab-color-palette-${tab().id}`}
                    value={() => tab().accent}
                    onPick={(hex) => setWorkspaceTabAccent(tab().id, hex)}
                    onReset={() => setWorkspaceTabAccent(tab().id, undefined)}
                    resetLabel={t("Reset")}
                  />
                </View>
                <MenuSeparator
                  style={{ height: 1, backgroundColor: tokens().border, marginTop: 3, marginBottom: 3 }}
                />
                <MenuItem
                  disabled={workspaceTabs().length <= 1 || Boolean(tab().pinned)}
                  onSelect={() => closeWorkspaceTab(tab().id)}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    height: 27,
                    borderRadius: uiRadius(5),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 8,
                    paddingRight: 8,
                    opacity: workspaceTabs().length <= 1 || tab().pinned ? 0.45 : 1,
                    cursor: workspaceTabs().length <= 1 || tab().pinned ? "default" : "pointer",
                  }}
                >
                  <SvgIcon name="close" size={14} color={tokens().muted} />
                  <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                    {t("Close tab")}
                  </Text>
                </MenuItem>
                <MenuItem
                  disabled={
                    workspaceTabs().filter((x) => x.id !== tab().id && !x.pinned).length === 0
                  }
                  onSelect={() => closeOtherWorkspaceTabs(tab().id)}
                  hoverStyle={{ backgroundColor: tokens().dangerSoft }}
                  style={{
                    height: 27,
                    borderRadius: uiRadius(5),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 8,
                    paddingRight: 8,
                    opacity:
                      workspaceTabs().filter((x) => x.id !== tab().id && !x.pinned).length === 0
                        ? 0.45
                        : 1,
                    cursor:
                      workspaceTabs().filter((x) => x.id !== tab().id && !x.pinned).length === 0
                        ? "default"
                        : "pointer",
                  }}
                >
                  <SvgIcon name="trash" size={14} color={tokens().danger} />
                  <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>
                    {t("Close other tabs")}
                  </Text>
                </MenuItem>
              </ContextMenu>
                </View>
              );
            }}
          </Each>

          {/* Original-Appearance Floating Ghost while dragging past 5px threshold */}
          <If when={Boolean(activeTabDrag() && ghostTab())}>
            <View
              testID="workspace-tab-drag-ghost"
              accessibilityValue={{ text: String(activeTabDrag()?.targetIndex ?? 0) }}
              style={{
                position: "absolute",
                top: 0,
                left: ghostLeft(),
                width: activeTabDrag()?.tabWidth ?? 128,
                height: 28,
                zIndex: 40,
                pointerEvents: "none",
                borderRadius: uiRadius(5),
                flexDirection: "row",
                alignItems: "center",
                gap: 7,
                paddingLeft: 8,
                paddingRight: 7,
                backgroundColor: tokens().raised,
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                boxShadow: tokens().dark
                  ? "0 6px 18px rgba(0,0,0,0.42)"
                  : "0 6px 16px rgba(15,23,42,0.14)",
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  position: "absolute",
                  left: 8,
                  right: 8,
                  bottom: 0,
                  height: 2,
                  borderRadius: uiRadius(1),
                  backgroundColor: ghostTab()?.accent ?? tokens().accent,
                }}
              />
              <View
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: uiRadius(5),
                  backgroundColor: ghostTab()?.accent ?? tokens().accent,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Text
                  style={{
                    color: ghostTab()?.accent ? "#ffffff" : tokens().accentFg,
                    fontFamily: FONT_MONO,
                    fontSize: 10,
                    fontWeight: 700,
                    textAlignVertical: "center",
                  }}
                >
                  {(activeTabDrag()?.targetIndex ?? 0) < 9
                    ? String((activeTabDrag()?.targetIndex ?? 0) + 1)
                    : ""}
                </Text>
              </View>
              <Text
                style={{
                  numberOfLines: 1,
                  flex: 1,
                  color: tokens().text,
                  fontFamily: FONT_SANS,
                  fontSize: 12,
                  fontWeight: 600,
                  textAlignVertical: "center",
                }}
              >
                {ghostTab()?.title ?? ""}
              </Text>
              <If
                when={Boolean(ghostTab()?.pinned)}
                else={
                  <If when={workspaceTabs().length > 1}>
                    <View
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: uiRadius(5),
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <SvgIcon name="winClose" size={10} color={tokens().muted} />
                    </View>
                  </If>
                }
              >
                <View
                  style={{
                    width: 16,
                    height: 16,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <SvgIcon
                    name="pin"
                    size={11}
                    color={ghostTab()?.accent ?? tokens().accent}
                  />
                </View>
              </If>
            </View>
          </If>
        </View>

        {/* Plain bare '+' Add Tab button: transparent & borderless at rest, hover highlight only */}
        <View
          onPress={() => addWorkspaceTab()}
          role="button"
          accessibilityLabel={t("Add tab")}
          tooltip={tip(`${t("New tab")} (Ctrl+T)`)}
          hoverStyle={{ backgroundColor: tokens().hover }}
          activeStyle={{ backgroundColor: tokens().press }}
          style={{
            width: 26,
            height: 26,
            borderRadius: uiRadius(5),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "transparent",
            cursor: "pointer",
          }}
        >
          <SvgIcon name="plusBare" size={14} color={tokens().muted} />
        </View>
      </View>

      {/* Window Drag Region */}
      <View
        desktop={{ windowDrag: true }}
        style={{
          flex: 1,
          height: "100%",
          minWidth: 40,
        }}
      />

      {/* Owl Companion Perch Marker in TitleBar (rendered by OwlCompanionOverlay at exact 46x29) */}
      <View
        ref={(r) => {
          titlePerchRef = r;
          measureTitlePerch();
        }}
        onLayout={measureTitlePerch}
        style={{
          width: 48,
          height: "100%",
          flexShrink: 0,
        }}
      />

      {/* Right Utility Controls: clean borderless ghost buttons */}
      <View
        style={{
          height: 28,
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
          marginRight: appDrawsCaptionButtons() ? 4 : 8,
          flexShrink: 0,
        }}
      >
        <If when={IS_OWL_DEV_BUILD}>
          <View
            testID="titlebar-dev-badge"
            tooltip={tip("Development hot-reload session (OWL_DEV=1)")}
            style={{
              height: 18,
              paddingHorizontal: 6,
              borderRadius: uiRadius(4),
              backgroundColor: "#facc15",
              borderWidth: 1,
              borderColor: "#eab308",
              alignItems: "center",
              justifyContent: "center",
              marginRight: 4,
              flexShrink: 0,
            }}
          >
            <Text
              style={{
                color: "#111111",
                fontFamily: FONT_SANS,
                fontSize: 10,
                fontWeight: 800,
                letterSpacing: 0.6,
              }}
            >
              DEV
            </Text>
          </View>
        </If>

        <TitleActionBtn
          testID="titlebar-owl-button"
          icon="owlLogo"
          label={() => {
            const upd = updateInfo();
            return upd?.updateAvailable
              ? tf("Update available: v{version}", { version: upd.latestVersion })
              : "OwlCommander";
          }}
          tint={() =>
            updateInfo()?.updateAvailable ? tokens().ok : tokens().text
          }
          onPress={() => {
            settingsPage.set("about");
            settingsOpen.set(true);
          }}
        />

        <Popover
          placement="bottom"
          align="end"
          offset={6}
          popupStyle={{
            width: 344,
            padding: 0,
            borderRadius: uiRadius(5),
            backgroundColor: tokens().raised,
            borderWidth: 1,
            borderColor: tokens().borderStrong,
            boxShadow: "0 14px 36px rgba(0,0,0,0.32)",
            overflow: "hidden",
          }}
          trigger={
            <View
              role="button"
              accessibilityLabel={t("Theme Palette")}
              tooltip={tip(t("Theme Families"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              activeStyle={{ backgroundColor: tokens().press }}
              style={{
                width: 28,
                height: 26,
                borderRadius: uiRadius(5),
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <SvgIcon name="palette" size={15} color={tokens().accent} />
            </View>
          }
        >
          <View style={{ gap: 0 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingLeft: 12,
                paddingRight: 10,
                paddingTop: 9,
                paddingBottom: 9,
                backgroundColor: tokens().chrome,
                borderBottomWidth: 1,
                borderColor: tokens().border,
              }}
            >
              <Text
                style={{
                  color: tokens().muted,
                  fontFamily: FONT_SANS,
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                {t("THEMES")}
              </Text>
              <View
                onPress={() => {
                  followSystemColor.set(false);
                  colorMode.update((m) => (m === "dark" ? "light" : "dark"));
                  schedulePersistSettings();
                }}
                role="button"
                tooltip={tip(t("Toggle Dark / Light Mode"))}
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={{
                  height: 22,
                  borderRadius: uiRadius(5),
                  paddingLeft: 9,
                  paddingRight: 9,
                  backgroundColor: tokens().accentSoft,
                  borderWidth: 1,
                  borderColor: tokens().accentBorder,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <Text
                  style={{
                    color: tokens().accent,
                    fontSize: 11,
                    fontWeight: 600,
                    textAlignVertical: "center",
                  }}
                >
                  {tokens().dark ? t("Dark") : t("Light")}
                </Text>
              </View>
            </View>

            {/* Corner Style Toggle (Square default | Rounded) */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingLeft: 12,
                paddingRight: 10,
                paddingTop: 7,
                paddingBottom: 7,
                gap: 8,
                borderBottomWidth: 1,
                borderColor: tokens().border,
                backgroundColor: tokens().surface,
              }}
            >
              <View
                testID="appearance-corner-style"
                accessibilityLabel={t("Corner style")}
                tooltip={tip(t("Corner style"))}
                style={{
                  width: 148,
                  height: 24,
                  borderRadius: uiRadius(5),
                  padding: 2,
                  backgroundColor: tokens().chrome,
                  borderWidth: 1,
                  borderColor: tokens().border,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 2,
                }}
              >
                {(
                  [
                    { rounded: false, label: "Square", tipText: "Square corners (0px)" },
                    { rounded: true, label: "Rounded", tipText: "Rounded corners" },
                  ] as const
                ).map((opt) => {
                  const active = () => roundedCorners() === opt.rounded;
                  return (
                    <View
                      testID={`appearance-corner-${opt.rounded ? "rounded" : "square"}`}
                      onPress={() => {
                        roundedCorners.set(opt.rounded);
                        schedulePersistSettings();
                      }}
                      role="button"
                      tooltip={tip(t(opt.tipText))}
                      hoverStyle={{
                        backgroundColor: active() ? tokens().raised : tokens().hover,
                      }}
                      style={{
                        flex: 1,
                        height: 18,
                        borderRadius: uiRadius(5),
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: active() ? tokens().raised : "transparent",
                        borderWidth: 0,
                        cursor: "pointer",
                      }}
                    >
                      <Text
                        style={{
                          color: active() ? tokens().text : tokens().muted,
                          fontFamily: FONT_SANS,
                          fontSize: 10,
                          fontWeight: active() ? 600 : 400,
                          textAlignVertical: "center",
                        }}
                      >
                        {t(opt.label)}
                      </Text>
                    </View>
                  );
                })}
              </View>
              <View style={{ flex: 1 }} />
              <CornerRadiusStepper testID="appearance-corner-radius" compact />
            </View>

            {/* Popover Section Switcher: Base Surface | Accent Color */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 7,
                paddingBottom: 7,
                borderBottomWidth: 1,
                borderColor: tokens().border,
                backgroundColor: tokens().surface,
              }}
            >
              {(
                [
                  { id: "base", label: "Base Surface" },
                  { id: "accent", label: "Accent Color" },
                ] as const
              ).map((tabItem) => {
                const active = () => themePopoverTab() === tabItem.id;
                return (
                  <View
                    testID={`theme-popover-tab-${tabItem.id}`}
                    onPress={() => themePopoverTab.set(tabItem.id)}
                    role="button"
                    hoverStyle={{
                      backgroundColor: active() ? tokens().raised : tokens().hover,
                    }}
                    style={{
                      flex: 1,
                      height: 22,
                      borderRadius: uiRadius(5),
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: active() ? tokens().raised : "transparent",
                      borderWidth: 0,
                      cursor: "pointer",
                    }}
                  >
                    <Text
                      style={{
                        color: active() ? tokens().text : tokens().muted,
                        fontFamily: FONT_SANS,
                        fontSize: 11,
                        fontWeight: active() ? 600 : 400,
                        textAlignVertical: "center",
                      }}
                    >
                      {t(tabItem.label)}
                    </Text>
                  </View>
                );
              })}
            </View>

            <If
              when={themePopoverTab() === "base"}
              else={
                <View style={{ padding: 10 }}>
                  <ColorPalette
                    testID="titlebar-accent-palette"
                    value={() => tokens().accent}
                    onPick={(hex) => setCustomAccent(hex)}
                    onReset={() => setCustomAccent(null)}
                    resetLabel={t("Use Theme Accent")}
                  />
                </View>
              }
            >
              {/* Base Surface Tone 2x2 Grid */}
              <View
                testID="titlebar-surface-tone-grid"
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 8,
                  paddingBottom: 4,
                }}
              >
                {SURFACE_TONE_PRESETS.map((preset) => {
                  const active = () => surfaceTone() === preset.id;
                  const lbl = () =>
                    tokens().dark ? t(preset.darkLabel) : t(preset.lightLabel);
                  const sw = () =>
                    tokens().dark ? preset.darkSwatch : preset.lightSwatch;
                  return (
                    <View
                      testID={`titlebar-surface-tone-${preset.id}`}
                      onPress={() => setSurfaceTone(preset.id)}
                      role="button"
                      tooltip={tip(lbl())}
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={{
                        width: 158,
                        height: 26,
                        borderRadius: uiRadius(5),
                        paddingLeft: 8,
                        paddingRight: 8,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        overflow: "hidden",
                        backgroundColor: active() ? tokens().sel : tokens().surface,
                        borderWidth: 1,
                        borderColor: active() ? tokens().accent : tokens().border,
                        cursor: "pointer",
                      }}
                    >
                      <View
                        testID={`titlebar-surface-tone-swatch-${preset.id}`}
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: uiRadius(2),
                          backgroundColor: sw(),
                          borderWidth: 1,
                          borderColor: tokens().borderStrong,
                          flexShrink: 0,
                        }}
                      />
                      <Text
                        testID={`titlebar-surface-tone-text-${preset.id}`}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          numberOfLines: 1,
                          color: active() ? tokens().text : tokens().muted,
                          fontFamily: FONT_SANS,
                          fontSize: 11,
                          fontWeight: active() ? 600 : 400,
                          textAlignVertical: "center",
                        }}
                      >
                        {lbl()}
                      </Text>
                    </View>
                  );
                })}
              </View>

              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, padding: 10, paddingTop: 6 }}>
                <Each of={FAMILIES} key={(f) => f.id}>
                  {(fam) => {
                    const seed = () => (tokens().dark ? fam().dark : fam().light);
                    const selected = () => themeFamilyId() === fam().id;
                    return (
                      <View
                        onPress={() => {
                          themeFamilyId.set(fam().id);
                          schedulePersistSettings();
                        }}
                        role="button"
                        tooltip={tip(tf("{name} — {tag}", { name: t(fam().name), tag: t(fam().tag) }))}
                        hoverStyle={{ backgroundColor: tokens().hover }}
                        style={{
                          width: 158,
                          borderRadius: uiRadius(5),
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          paddingLeft: 7,
                          paddingRight: 7,
                          paddingTop: 5,
                          paddingBottom: 5,
                          backgroundColor: selected() ? tokens().sel : tokens().surface,
                          borderWidth: 1,
                          borderColor: selected() ? tokens().accent : tokens().border,
                          cursor: "pointer",
                        }}
                      >
                        <View
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: uiRadius(5),
                            backgroundColor: seed().bg,
                            borderWidth: 2,
                            borderColor: seed().chrome,
                            flexShrink: 0,
                          }}
                        />
                        <Text
                          style={{
                            numberOfLines: 1,
                            flex: 1,
                            color: tokens().text,
                            fontFamily: FONT_SANS,
                            fontSize: 11,
                            fontWeight: selected() ? 700 : 600,
                            textAlignVertical: "center",
                          }}
                        >
                          {t(fam().name)}
                        </Text>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>
        </Popover>

        <TitleActionBtn
          icon="sun"
          label="Toggle Dark / Light Mode"
          onPress={() => {
            followSystemColor.set(false);
            colorMode.update((m) => (m === "dark" ? "light" : "dark"));
            schedulePersistSettings();
          }}
        />
        <TitleActionBtn
          icon="help"
          label="Keyboard Shortcuts"
          active={() => keymapHelpOpen()}
          onPress={() => keymapHelpOpen.update((v) => !v)}
        />
        <TitleActionBtn
          icon="settings"
          label="Settings"
          active={() => settingsOpen()}
          onPress={() => settingsOpen.update((v) => !v)}
        />
      </View>

      {/* Window Controls: the app's own only where the system draws none (headless, web, frameless).
          With `titleBar: { style: "hidden" }` Windows 11 draws native caption buttons + snap layouts,
          and <NshTitleBar> pads its content clear of them. */}
      <If when={appDrawsCaptionButtons()}>
      <View
        testID="app-caption-buttons"
        style={{ flexDirection: "row", alignItems: "center", height: "100%" }}
      >
        <View
          desktop={{ windowControl: "minimize" }}
          onPress={handleMinimize}
          role="button"
          accessibilityLabel={t("Minimize")}
          tooltip={tip(t("Minimize"))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={{
            width: 42,
            height: "100%",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
          }}
        >
          <SvgIcon name="winMinimize" size={14} color={tokens().iconFg} />
        </View>
        <View
          desktop={{ windowControl: "maximize" }}
          onPress={handleMaximize}
          role="button"
          accessibilityLabel={windowMaximized() ? t("Restore") : t("Maximize")}
          tooltip={tip(windowMaximized() ? t("Restore") : t("Maximize"))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={{
            width: 42,
            height: "100%",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
          }}
        >
          <SvgIcon
            name={windowMaximized() ? "winRestore" : "winMaximize"}
            size={14}
            color={tokens().iconFg}
          />
        </View>
        <View
          desktop={{ windowControl: "close" }}
          onPress={handleClose}
          role="button"
          accessibilityLabel={t("Close")}
          tooltip={tip(t("Close"))}
          hoverStyle={{ backgroundColor: tokens().closeHover }}
          style={{
            width: 44,
            height: "100%",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
          }}
        >
          <SvgIcon name="winClose" size={14} color={tokens().iconFg} />
        </View>
      </View>
      </If>
    </NshTitleBar>
  );
}
