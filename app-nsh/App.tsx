import { computed, effect, keymap, mount, Overlay, Scroll, setColorScheme, signal, View } from "nsh";
import type { PressEvent } from "nsh";
import { Application, currentWindow, displays, Tray, Window } from "nsh/desktop";
import owlLogoPng from "./assets/owl-logo.png";
import { backend } from "./src/backend";
import { t } from "./src/lang";
import { FilePane } from "./src/components/FilePane";
import { LeftDock } from "./src/components/LeftDock";
import { FileDragGhostOverlay, ToastLayer } from "./src/components/CoreOverlays";
import { StatusBar } from "./src/components/StatusBar";
import { clearActiveTooltip, CursorTooltipOverlay, tip } from "./src/components/Tip";
import {
  appDrawsCaptionButtons,
  initialWindowPlacement,
  MAIN_WINDOW_CHROME,
  TitleBar,
} from "./src/components/TitleBar";
import { Toolbar } from "./src/components/Toolbar";
import { resolveActiveKeybindings } from "./src/keybindings";
import { LazyGate } from "./src/lazy";
import {
  activeDialog,
  activeDrag,
  activePaneId,
  activePaneState,
  activeSelectedEntry,
  addWorkspaceTab,
  beginStartup,
  bootstrapBackend,
  bottomDockHeight,
  bottomDockTab,
  cancelActiveDrag,
  clampSidebarWidth,
  commandPaletteOpen,
  copyOrCutSelection,
  createFolderInline,
  customKeybindings,
  cycleActivePane,
  dragPreview,
  endDrag,
  flushPersistSettings,
  goBack,
  goForward,
  goUp,
  handleWindowFocusChange,
  handleWindowModeChange,
  inlineRename,
  keymapHelpOpen,
  keymapProfile,
  MIN_PANE_H,
  MIN_PANE_W,
  moveSelectionBy,
  newItemModal,
  openActiveFileInEditor,
  openActiveSelection,
  owlMode,
  paneLayout,
  paneMinCols,
  paneMinRows,
  paneMode,
  pasteToActivePane,
  previewWidth,
  quickLookOpen,
  redoEdit,
  refreshPane,
  resetBottomDockHeight,
  resetPreviewWidth,
  resetSidebarWidth,
  resetSplitRatio,
  cardStyleSignature,
  DOCK_CARD_INSET,
  DOCK_OUTER_PADDING,
  dockHandleGeometry,
  nativeAppearance,
  resolvedNativeAppearance,
  scheduleDragUpdate,
  searchPopupOpen,
  toggleSearchPopup,
  selectAllInActivePane,
  settingsOpen,
  setWindowViewport,
  showBottomDock,
  showHidden,
  showOwlCompanion,
  showPreview,
  showSidebar,
  sidebarWidth,
  startDrag,
  startInlineRename,
  swapActivePanes,
  toggleMarkAndAdvance,
  tokens,
  transferSelectionToOppositePane,
  trashSelected,
  treeHandleArrow,
  uiRadius,
  undoEdit,
  updateOwlPointer,
  updatePane,
  startupReady,
  studioCardShadow,
  windowFocused,
  windowMinimized,
  windowViewport,
  type PaneLayoutNode,
} from "./src/state";

let desktopWired = false;
function setupDesktopIntegration() {
  if (desktopWired) return;
  desktopWired = true;

  bootstrapBackend().catch(() => {});

  // Wire official OwlCommander System Tray icon + menu (desktop-only, safe in headless tests).
  try {
    Tray.set({
      icon: owlLogoPng,
      tooltip: "OwlCommander",
      onClick: () => {
        try {
          const w = Window.get("main") ?? currentWindow();
          w?.show();
          w?.restore();
          w?.focus();
        } catch {}
      },
      menu: [
        {
          label: t("Show OwlCommander"),
          onSelect: () => {
            try {
              const w = Window.get("main") ?? currentWindow();
              w?.show();
              w?.restore();
              w?.focus();
            } catch {}
          },
        },
        {
          label: t("Settings..."),
          onSelect: () => {
            settingsOpen.set(true);
            try {
              (Window.get("main") ?? currentWindow())?.focus();
            } catch {}
          },
        },
        { type: "separator" },
        {
          label: t("Quit OwlCommander"),
          onSelect: () => {
            flushPersistSettings();
            backend.shutdown();
            try {
              Application.quit();
            } catch {}
          },
        },
      ],
    });
  } catch {}

  try {
    Application.on("quit", () => {
      flushPersistSettings();
      backend.shutdown();
    });
  } catch {}
}

/**
 * Zero-reflow dock open/close driver (FE-06):
 * Keeps the outer container at its full target width/height while mounted (so
 * opening or closing never triggers 60fps reflow of the center multi-pane file
 * list or treemap) and animates compositor `opacity` + `translate` only.
 */
function usePanelSlide(
  open: () => boolean,
  _openDurationMs = 160,
  closeDurationMs = 150,
): { mounted: () => boolean; visible: () => boolean } {
  const mounted = signal<boolean>(open());
  const visible = signal<boolean>(open());
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let enterRaf: number | undefined;
  let initialized = false;

  const stop = () => {
    if (enterRaf !== undefined) {
      cancelAnimationFrame(enterRaf);
      enterRaf = undefined;
    }
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };

  effect(() => {
    const isOpen = open();
    if (!initialized) {
      initialized = true;
      mounted.set(isOpen);
      visible.set(isOpen);
      return;
    }
    stop();
    if (!windowFocused() || windowMinimized()) {
      mounted.set(isOpen);
      visible.set(isOpen);
      return;
    }
    if (isOpen) {
      mounted.set(true);
      visible.set(false);
      enterRaf = requestAnimationFrame(() => {
        enterRaf = undefined;
        visible.set(true);
      });
    } else {
      visible.set(false);
      closeTimer = setTimeout(() => {
        closeTimer = undefined;
        mounted.set(false);
      }, closeDurationMs);
    }
    return stop;
  });

  return { mounted, visible };
}

function DockResizeHandle(props: {
  axis: "horizontal" | "vertical";
  active: () => boolean;
  tooltip: string;
  testID?: string;
  /**
   * Dock gap handle: transparent inset the neighbour before (`lead`) / after (`trail`) already
   * adds to the visible gap. Same geometry in Rounded and Square modes. Omitted = 1px divider
   * between split center panes.
   */
  gap?: { lead: number; trail: number };
  scale?: () => number;
  onStartDrag: (e: PressEvent) => void;
  onDoubleClick: () => void;
}) {
  const isHoriz = props.axis === "horizontal";
  const isGap = () => props.gap !== undefined;
  const geometry = () =>
    props.gap
      ? dockHandleGeometry(props.gap.lead, props.gap.trail)
      : { thickness: 1, lineOffset: 0 };
  const scale = () => props.scale?.() ?? 1;
  const hovered = signal(false);
  const thickness = () => {
    if (scale() <= 0.05) return 0;
    return geometry().thickness;
  };
  const showAccent = () => props.active() || hovered();
  return (
    <View
      testID={props.testID}
      tooltip={tip(props.tooltip)}
      hitSlop={4}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPressDown={(e) => {
        clearActiveTooltip();
        if (!windowFocused()) return;
        if (e.clickCount >= 2) {
          props.onDoubleClick();
        } else {
          props.onStartDrag(e);
        }
      }}
      style={{
        width: isHoriz ? thickness() : "100%",
        height: isHoriz ? "100%" : thickness(),
        opacity: scale(),
        pointerEvents: scale() >= 0.95 ? "auto" : "none",
        backgroundColor: "transparent",
        position: "relative",
        cursor: isHoriz ? "ew-resize" : "ns-resize",
        flexShrink: 0,
      }}
    >
      <View
        testID={props.testID ? `${props.testID}-line` : undefined}
        style={{
          position: "absolute",
          ...(isHoriz
            ? { left: geometry().lineOffset, top: 0, bottom: 0, width: 1 }
            : { top: geometry().lineOffset, left: 0, right: 0, height: 1 }),
          backgroundColor: showAccent()
            ? tokens().accent
            : isGap()
              ? "transparent"
              : tokens().border,
          pointerEvents: "none",
        }}
      />
    </View>
  );
}

interface FlatPaneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface FlatSplitHandle {
  id: string;
  dir: "h" | "v";
  x: number;
  y: number;
  w: number;
  h: number;
  ratio: number;
  span: number;
}

function computeFlatPaneLayout(
  root: PaneLayoutNode,
  totalW: number,
  totalH: number,
): {
  ids: string[];
  leaves: Record<string, FlatPaneRect>;
  handles: FlatSplitHandle[];
} {
  const ids: string[] = [];
  const leaves: Record<string, FlatPaneRect> = {};
  const handles: FlatSplitHandle[] = [];
  const walk = (n: PaneLayoutNode, x: number, y: number, w: number, h: number) => {
    if (n.kind === "leaf") {
      ids.push(n.paneId);
      leaves[n.paneId] = { x, y, w: Math.max(0, w), h: Math.max(0, h) };
      return;
    }
    const handleSize = 1;
    if (n.dir === "h") {
      const innerW = Math.max(0, w - handleSize);
      const min1 = paneMinCols(n.first) * MIN_PANE_W;
      const min2 = paneMinCols(n.second) * MIN_PANE_W;
      let w1 = Math.round(innerW * n.ratio);
      if (innerW >= min1 + min2) {
        w1 = Math.max(min1, Math.min(innerW - min2, w1));
      } else if (min1 + min2 > 0) {
        w1 = Math.round((innerW * min1) / (min1 + min2));
      }
      const w2 = Math.max(0, innerW - w1);
      handles.push({
        id: n.id,
        dir: "h",
        x: x + w1,
        y,
        w: handleSize,
        h,
        ratio: n.ratio,
        span: Math.max(MIN_PANE_W, w),
      });
      walk(n.first, x, y, w1, h);
      walk(n.second, x + w1 + handleSize, y, w2, h);
    } else {
      const innerH = Math.max(0, h - handleSize);
      const min1 = paneMinRows(n.first) * MIN_PANE_H;
      const min2 = paneMinRows(n.second) * MIN_PANE_H;
      let h1 = Math.round(innerH * n.ratio);
      if (innerH >= min1 + min2) {
        h1 = Math.max(min1, Math.min(innerH - min2, h1));
      } else if (min1 + min2 > 0) {
        h1 = Math.round((innerH * min1) / (min1 + min2));
      }
      const h2 = Math.max(0, innerH - h1);
      handles.push({
        id: n.id,
        dir: "v",
        x,
        y: y + h1,
        w,
        h: handleSize,
        ratio: n.ratio,
        span: Math.max(MIN_PANE_H, h),
      });
      walk(n.first, x, y, w, h1);
      walk(n.second, x, y + h1 + handleSize, w, h2);
    }
  };
  walk(root, 0, 0, totalW, totalH);
  return { ids, leaves, handles };
}

/**
 * Flat keyed pane workspace: renders every leaf `<FilePane>` under a stable
 * `key={paneId}` so splitting/adding panes 3 & 4 NEVER unmounts or remounts
 * existing panes (zero teardown/rebuild spike on `Add Pane`).
 */
function PaneTreeView(props: { node: () => PaneLayoutNode }) {
  const boxSize = signal({ width: 920, height: 680 });
  const flat = computed(() => {
    const b = boxSize();
    return computeFlatPaneLayout(props.node(), b.width, b.height);
  });

  return (
    <View
      onLayout={(e) => {
        const w = Math.round(e.bounds.size.width);
        const h = Math.round(e.bounds.size.height);
        if (w >= MIN_PANE_W && h >= MIN_PANE_H) {
          const prev = boxSize();
          if (Math.abs(prev.width - w) >= 1 || Math.abs(prev.height - h) >= 1) {
            boxSize.set({ width: w, height: h });
          }
        }
      }}
      style={{
        flex: 1,
        position: "relative",
        minWidth: paneMinCols(props.node()) * MIN_PANE_W,
        minHeight: paneMinRows(props.node()) * MIN_PANE_H,
        backgroundColor: tokens().bg,
        overflow: "hidden",
      }}
    >
      <Each of={flat().ids} key={(id) => id}>
        {(id) => {
          const rect = () =>
            flat().leaves[id()] ?? { x: 0, y: 0, w: MIN_PANE_W, h: MIN_PANE_H };
          return (
            <View
              style={{
                position: "absolute",
                left: rect().x,
                top: rect().y,
                width: rect().w,
                height: rect().h,
                overflow: "hidden",
              }}
            >
              <FilePane paneId={id} />
            </View>
          );
        }}
      </Each>
      <Each of={flat().handles} key={(h) => h.id}>
        {(handle) => {
          const isDraggingThis = () => {
            const d = activeDrag();
            return d?.kind === "split" && d.splitId === handle().id;
          };
          return (
            <View
              style={{
                position: "absolute",
                left: handle().x,
                top: handle().y,
                width: handle().w,
                height: handle().h,
              }}
            >
              <DockResizeHandle
                axis={handle().dir === "h" ? "horizontal" : "vertical"}
                testID={`split-resize-handle-${handle().id}`}
                active={isDraggingThis}
                tooltip={t("Drag to resize panes · Double-click to equalize")}
                onStartDrag={(e) => {
                  const h = handle();
                  if (h.span < MIN_PANE_W) return;
                  startDrag({
                    kind: "split",
                    splitId: h.id,
                    dir: h.dir,
                    startPos: h.dir === "h" ? e.pagePosition.x : e.pagePosition.y,
                    startRatio: h.ratio,
                    containerSize: h.span,
                  });
                }}
                onDoubleClick={() => resetSplitRatio(handle().id)}
              />
            </View>
          );
        }}
      </Each>
    </View>
  );
}

function OwlCommanderApp() {
  setupDesktopIntegration();

  const isBlockingFileActionOverlay = () => {
    const pane = activePaneState();
    return (
      searchPopupOpen() ||
      commandPaletteOpen() ||
      settingsOpen() ||
      keymapHelpOpen() ||
      activeDialog() !== null ||
      newItemModal() !== null ||
      inlineRename() !== null ||
      pane.editingAddress ||
      pane.filterOpen ||
      pane.findOpen
    );
  };

  // Host appearance follows OwlCommander's resolved theme (not the OS theme), so the native
  // Windows 11 caption buttons draw light glyphs on dark chrome and dark ones on light chrome.
  effect(() => {
    const scheme = resolvedNativeAppearance();
    if (nativeAppearance() === scheme) return;
    try {
      setColorScheme(scheme);
      nativeAppearance.set(scheme);
    } catch (err) {
      console.warn("[appearance] setColorScheme failed", err);
    }
  });

  // Never allow quickLookOpen to remain stale true when selection becomes empty
  effect(() => {
    if (quickLookOpen() && !activeSelectedEntry()) {
      quickLookOpen.set(false);
    }
  });

  const runKeyAction = (actionId: string) => {
    const profile = keymapProfile();
    switch (actionId) {
      case "palette":
        clearActiveTooltip();
        commandPaletteOpen.update((v) => !v);
        break;
      case "search-popup":
        clearActiveTooltip();
        toggleSearchPopup();
        break;
      case "find":
        if (profile === "windows") {
          clearActiveTooltip();
          toggleSearchPopup();
        } else {
          updatePane(activePaneId(), (p) => ({ ...p, filterOpen: true }));
        }
        break;
      case "toggle-filter":
        updatePane(activePaneId(), (p) => ({ ...p, filterOpen: !p.filterOpen }));
        break;
      case "global-search":
        bottomDockTab.set("search");
        showBottomDock.set(true);
        break;
      case "address":
        updatePane(activePaneId(), (p) => ({ ...p, editingAddress: true }));
        break;
      case "parent":
        goUp(activePaneId());
        break;
      case "view-file":
        if (quickLookOpen()) {
          quickLookOpen.set(false);
        } else if (!isBlockingFileActionOverlay() && activeSelectedEntry()) {
          clearActiveTooltip();
          quickLookOpen.set(true);
        }
        break;
      case "edit-file":
        if (!isBlockingFileActionOverlay()) openActiveFileInEditor();
        break;
      case "copy":
        if (profile === "tc") transferSelectionToOppositePane("copy");
        else copyOrCutSelection("copy");
        break;
      case "cut":
        if (profile === "tc") transferSelectionToOppositePane("move");
        else copyOrCutSelection("cut");
        break;
      case "paste":
        pasteToActivePane();
        break;
      case "rename":
        startInlineRename(activePaneId());
        break;
      case "recycle":
        trashSelected(false);
        break;
      case "perm-delete":
        trashSelected(true);
        break;
      case "new-folder":
        createFolderInline();
        break;
      case "mark-next":
        toggleMarkAndAdvance();
        break;
      case "swap-panes":
        swapActivePanes();
        break;
      case "undo":
        undoEdit();
        break;
      case "redo":
        redoEdit();
        break;
      case "pack":
        activeDialog.set({ kind: "packFiles" });
        break;
      case "hidden":
        showHidden.update((v) => !v);
        break;
      case "sidebar":
        showSidebar.update((v) => !v);
        break;
      case "new-tab":
        addWorkspaceTab();
        break;
      case "cycle-pane":
        cycleActivePane();
        break;
      case "select-all":
        selectAllInActivePane();
        break;
      case "refresh":
        refreshPane(activePaneId());
        break;
      case "shell":
        activeDialog.set({ kind: "shellCommand" });
        break;
      case "keymap-help":
        keymapHelpOpen.update((v) => !v);
        break;
      case "move-up":
        moveSelectionBy(-1);
        break;
      case "move-down":
        moveSelectionBy(1);
        break;
      case "tree-left":
        treeHandleArrow("left");
        break;
      case "tree-right":
        treeHandleArrow("right");
        break;
      case "go-back":
        goBack(activePaneId());
        break;
      case "go-forward":
        goForward(activePaneId());
        break;
    }
  };

  effect(() => {
    const profile = keymapProfile();
    const custom = customKeybindings();
    const resolved = resolveActiveKeybindings(profile, custom);
    const bindings: Record<string, () => void> = {};
    for (const [stroke, actionId] of Object.entries(resolved)) {
      bindings[stroke] = () => runKeyAction(actionId);
    }
    if (!bindings["mod+p"] && profile === "windows") {
      bindings["mod+p"] = () => runKeyAction("palette");
    }
    if (!bindings["/"]) {
      bindings["/"] = () => updatePane(activePaneId(), (p) => ({ ...p, filterOpen: true }));
    }
    const unbind = keymap.bind(bindings);
    return unbind;
  });

  // Override pointer-focused controls on Windows (e.g., clicked file rows or buttons)
  // while preserving keyboard Tab-focused controls and text input editing.
  keymap.bind(
    "enter",
    () => {
      if (quickLookOpen() || isBlockingFileActionOverlay()) return;
      openActiveSelection();
    },
    { when: "notEditing", overFocused: "pointer" },
  );
  keymap.bind(
    "space",
    () => {
      if (quickLookOpen()) {
        quickLookOpen.set(false);
        return;
      }
      if (isBlockingFileActionOverlay()) return;
      if (activeSelectedEntry()) {
        clearActiveTooltip();
        quickLookOpen.set(true);
      }
    },
    { when: "notEditing", overFocused: "pointer" },
  );

  const requiredCenterWidth = computed(() =>
    paneMode() === "single" ? MIN_PANE_W : paneMinCols(paneLayout()) * MIN_PANE_W,
  );
  const availWithoutPreview = computed(() => {
    const leftW = showSidebar() ? clampSidebarWidth(sidebarWidth()) + 12 : 0;
    return Math.max(MIN_PANE_W, windowViewport().width - leftW - DOCK_OUTER_PADDING * 2);
  });
  const effectiveShowPreview = computed(() => {
    if (!showPreview()) return false;
    if (paneMode() === "single") return true;
    return availWithoutPreview() - (previewWidth() + 12) >= requiredCenterWidth();
  });
  const needsHorizontalPaneScroll = computed(
    () => paneMode() !== "single" && availWithoutPreview() < requiredCenterWidth(),
  );

  const leftSlide = usePanelSlide(showSidebar, 160, 150);
  const rightSlide = usePanelSlide(effectiveShowPreview, 160, 150);
  const bottomSlide = usePanelSlide(showBottomDock, 160, 150);

  return (
    <View
      testID="owl-app-root"
      accessibilityValue={{ text: nativeAppearance() ?? "unset" }}
      onLayout={(e) =>
        setWindowViewport(e.bounds.size.width, e.bounds.size.height)
      }
      onPressDown={() => clearActiveTooltip()}
      onTouchMove={(e) => {
        const drag = activeDrag();
        if (drag && !(drag.kind === "workspaceTab" && drag.source === "pan")) {
          if (!windowFocused()) {
            endDrag();
          } else {
            scheduleDragUpdate(e.pageX, e.pageY);
          }
        }
      }}
      onTouchEnd={() => {
        if (activeDrag()) {
          clearActiveTooltip();
          endDrag();
        }
      }}
      onTouchCancel={() => cancelActiveDrag("pointerCancel")}
      onTouchCancelCapture={() => cancelActiveDrag("pointerCancel")}
      onMouseMove={(e) => {
        const drag = activeDrag();
        if (drag) {
          if (drag.kind === "workspaceTab" && drag.source === "pan") {
            return;
          }
          if (!windowFocused() || e.pressedButton !== "left") {
            endDrag();
          } else {
            scheduleDragUpdate(e.pagePosition.x, e.pagePosition.y);
          }
        } else if (showOwlCompanion()) {
          updateOwlPointer(e.pagePosition.x, e.pagePosition.y);
        }
      }}
      onMouseUp={() => {
        clearActiveTooltip();
        endDrag();
      }}
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        position: "relative",
        overflow: "hidden",
        backgroundColor: tokens().surface,
        borderWidth: 1,
        borderColor: tokens().borderStrong,
      }}
    >
      <TitleBar />
      <Toolbar />

      <View
        style={{
          flex: 1,
          minHeight: 0,
          flexDirection: "column",
          // Square mode keeps every gap/padding/border; only radius and shadow change.
          padding: DOCK_OUTER_PADDING,
          backgroundColor: tokens().surface,
        }}
      >
        <View style={{ flex: 1, minHeight: 220, flexDirection: "row" }}>
          <If when={leftSlide.mounted()}>
            <View
              testID="left-dock-container"
              accessibilityValue={{ text: String(uiRadius(5)) }}
              style={{
                width: sidebarWidth(),
                height: "100%",
                flexShrink: 0,
                overflow: "hidden",
                pointerEvents: showSidebar() ? "auto" : "none",
                backgroundColor: tokens().surface,
                borderRadius: uiRadius(5),
                // No outer border/shadow: the dock's own section cards carry the edges. 1px top
                // padding keeps the header aligned with the bordered center pane's content; the
                // bottom runs to the row edge so cards end on the shared baseline (see center).
                paddingTop: 1,
              }}
            >
              <View
                style={{
                  width: sidebarWidth(),
                  flex: 1,
                  minHeight: 0,
                  opacity: leftSlide.visible() ? 1 : 0,
                  transform: leftSlide.visible() ? undefined : [{ translateX: -10 }],
                  transitionProperty: "opacity, transform",
                  transitionDuration: 150,
                  transitionTimingFunction: "ease-out",
                }}
              >
                <LeftDock />
              </View>
            </View>
            <DockResizeHandle
              axis="horizontal"
              testID="sidebar-resize-handle"
              gap={{ lead: DOCK_CARD_INSET.right, trail: 0 }}
              scale={() => 1}
              active={() => activeDrag()?.kind === "sidebar"}
              tooltip={t("Drag to resize Side Dock · Double-click to restore")}
              onStartDrag={(e) =>
                startDrag({
                  kind: "sidebar",
                  startX: e.pagePosition.x,
                  startSize: sidebarWidth(),
                })
              }
              onDoubleClick={resetSidebarWidth}
            />
          </If>

          {/* Center Panes Container */}
          <View
            testID="center-panes-container"
            accessibilityValue={{ text: String(uiRadius(5)) }}
            accessibilityDescription={cardStyleSignature()}
            style={{
              flex: 1,
              minWidth: 260,
              minHeight: 0,
              flexDirection: "row",
              backgroundColor: tokens().bg,
              overflow: "hidden",
              marginBottom: DOCK_CARD_INSET.bottom,
              borderRadius: uiRadius(5),
              borderWidth: 1,
              borderColor: tokens().border,
              boxShadow: studioCardShadow(),
            }}
          >
            <If
              when={paneMode() === "single"}
              else={
                <If
                  when={needsHorizontalPaneScroll()}
                  else={<PaneTreeView node={() => paneLayout()} />}
                >
                  <Scroll
                    horizontal
                    style={{ flex: 1, minWidth: 0, minHeight: 0 }}
                    contentStyle={{
                      minWidth: requiredCenterWidth(),
                      height: "100%",
                      flexDirection: "row",
                    }}
                  >
                    <PaneTreeView node={() => paneLayout()} />
                  </Scroll>
                </If>
              }
            >
              <FilePane paneId={() => activePaneId()} />
            </If>
          </View>

          <If when={rightSlide.mounted()}>
            <DockResizeHandle
              axis="horizontal"
              testID="preview-resize-handle"
              gap={{ lead: 0, trail: DOCK_CARD_INSET.left }}
              scale={() => 1}
              active={() => activeDrag()?.kind === "preview"}
              tooltip={t("Drag to resize Preview Dock · Double-click to restore")}
              onStartDrag={(e) =>
                startDrag({
                  kind: "preview",
                  startX: e.pagePosition.x,
                  startSize: previewWidth(),
                })
              }
              onDoubleClick={resetPreviewWidth}
            />
            <View
              testID="right-dock-container"
              accessibilityValue={{ text: String(uiRadius(5)) }}
              style={{
                width: previewWidth(),
                height: "100%",
                flexShrink: 0,
                overflow: "hidden",
                pointerEvents: showPreview() ? "auto" : "none",
                backgroundColor: tokens().surface,
                borderRadius: uiRadius(5),
                // Mirrors the LeftDock container (no outer border, 1px top alignment padding).
                paddingTop: 1,
              }}
            >
              <View
                style={{
                  width: previewWidth(),
                  flex: 1,
                  minHeight: 0,
                  opacity: rightSlide.visible() ? 1 : 0,
                  transform: rightSlide.visible() ? undefined : [{ translateX: 10 }],
                  transitionProperty: "opacity, transform",
                  transitionDuration: 150,
                  transitionTimingFunction: "ease-out",
                }}
              >
                <LazyGate
                  when={() => rightSlide.mounted()}
                  load={() => import("./src/components/PreviewPane")}
                  render={(m) => <m.PreviewPane />}
                />
              </View>
            </View>
          </If>
        </View>

        <If when={bottomSlide.mounted()}>
          <DockResizeHandle
            axis="vertical"
            testID="bottom-resize-handle"
            gap={{ lead: DOCK_CARD_INSET.bottom, trail: 0 }}
            scale={() => 1}
            active={() => activeDrag()?.kind === "bottom"}
            tooltip={t("Drag to resize Bottom Dock · Double-click to restore")}
            onStartDrag={(e) =>
              startDrag({
                kind: "bottom",
                startY: e.pagePosition.y,
                startSize: bottomDockHeight(),
              })
            }
            onDoubleClick={resetBottomDockHeight}
          />
          <View
            testID="bottom-dock-container"
            accessibilityValue={{ text: String(uiRadius(5)) }}
            style={{
              height: bottomDockHeight(),
              width: "100%",
              flexShrink: 0,
              overflow: "hidden",
              pointerEvents: showBottomDock() ? "auto" : "none",
              backgroundColor: tokens().surface,
              borderRadius: uiRadius(5),
              borderWidth: 1,
              borderColor: tokens().border,
              boxShadow: studioCardShadow(),
            }}
          >
            <View
              style={{
                height: bottomDockHeight(),
                width: "100%",
                opacity: bottomSlide.visible() ? 1 : 0,
                transform: bottomSlide.visible() ? undefined : [{ translateY: 8 }],
                transitionProperty: "opacity, transform",
                transitionDuration: 150,
                transitionTimingFunction: "ease-out",
              }}
            >
              <LazyGate
                when={() => bottomSlide.mounted()}
                load={() => import("./src/components/BottomDock")}
                render={(m) => <m.BottomDock />}
              />
            </View>
          </View>
        </If>
      </View>

      <StatusBar />

      {/* Edge resize strips: only for a frameless host (no system caption buttons). A hidden
          title bar keeps WS_THICKFRAME, so Windows resizes natively from every edge. */}
      <If when={appDrawsCaptionButtons()}>
      <View
        desktop={{ windowResize: "left" }}
        style={{ position: "absolute", top: 6, bottom: 6, left: 0, width: 4 }}
      />
      <View
        desktop={{ windowResize: "right" }}
        style={{ position: "absolute", top: 6, bottom: 6, right: 0, width: 4 }}
      />
      <View
        desktop={{ windowResize: "bottom" }}
        style={{ position: "absolute", left: 6, right: 6, bottom: 0, height: 4 }}
      />
      <View
        desktop={{ windowResize: "bottomLeft" }}
        style={{ position: "absolute", left: 0, bottom: 0, width: 8, height: 8 }}
      />
      <View
        desktop={{ windowResize: "bottomRight" }}
        style={{ position: "absolute", right: 0, bottom: 0, width: 8, height: 8 }}
      />
      </If>

      <LazyGate
        when={() => showOwlCompanion() || owlMode() === "leaving"}
        load={() => import("./src/components/OwlCompanionOverlay")}
        render={(m) => <m.OwlCompanionOverlay />}
      />
      <LazyGate
        when={() => searchPopupOpen()}
        load={() => import("./src/components/Overlays")}
        render={(m) => <m.MultiSearchOverlay />}
      />
      <LazyGate
        when={() => commandPaletteOpen()}
        load={() => import("./src/components/Overlays")}
        render={(m) => <m.CommandPaletteOverlay />}
      />
      <LazyGate
        when={() => settingsOpen()}
        load={() => import("./src/components/Overlays")}
        render={(m) => <m.SettingsDialogOverlay />}
      />
      <LazyGate
        when={() => quickLookOpen()}
        load={() => import("./src/components/Overlays")}
        render={(m) => <m.QuickLookOverlay />}
      />
      <LazyGate
        when={() => keymapHelpOpen()}
        load={() => import("./src/components/Overlays")}
        render={(m) => <m.KeymapHelpOverlay />}
      />
      <LazyGate
        when={() => newItemModal() !== null}
        load={() => import("./src/components/Overlays")}
        render={(m) => <m.NewItemOverlay />}
      />
      <LazyGate
        when={() => activeDialog() !== null}
        load={() => import("./src/components/ToolDialogs")}
        render={(m) => <m.ToolDialogsLayer />}
      />
      <If when={dragPreview() !== null}>
        <Overlay>
          <View
            testID="drag-resize-preview-guide"
            style={{
              position: "absolute",
              pointerEvents: "none",
              left: dragPreview()?.axis === "v" ? Math.max(0, (dragPreview()?.pos ?? 0) - 1) : 0,
              top: dragPreview()?.axis === "h" ? Math.max(0, (dragPreview()?.pos ?? 0) - 1) : 0,
              width: dragPreview()?.axis === "v" ? 2 : "100%",
              height: dragPreview()?.axis === "h" ? 2 : "100%",
              backgroundColor: tokens().accent,
              opacity: 0.85,
            }}
          />
        </Overlay>
      </If>
      <CursorTooltipOverlay />
      <FileDragGhostOverlay />
      <ToastLayer />
    </View>
  );
}

function Root() {
  let placement = initialWindowPlacement(null);
  try {
    placement = initialWindowPlacement(displays());
  } catch {}
  return (
    <Window
      id="main"
      title="OwlCommander"
      // Desktop: stays closed until the saved session is applied (<= STARTUP_READY_TIMEOUT_MS),
      // so the first frame never shows MockFs placeholder tabs. Tests / web: open at once.
      open={startupReady()}
      defaultMode="maximized"
      defaultSize={placement.size}
      minSize={{ width: 1020, height: 640 }}
      defaultPosition={placement.position}
      // Hidden (not removed) title bar: DWM transitions + native caption buttons (ADR 0060 §4).
      {...MAIN_WINDOW_CHROME}
      resizable
      minimizable
      maximizable
      closable
      backdrop="none"
      shadow
      onFocusChange={(e) => handleWindowFocusChange(e.focused)}
      onModeChange={(e) => handleWindowModeChange(e.mode, e.minimized)}
    >
      <OwlCommanderApp />
    </Window>
  );
}

// Kick off the backend before the window exists; `startupReady` gates its opening.
beginStartup().catch(() => {});
mount(Root);
