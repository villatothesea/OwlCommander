import { PanResponder, Scroll, signal, Text, View } from "nsh";
import type { JSX, TouchProps, ViewRef } from "nsh";
import { Collapsible, ContextMenu, MenuItem, MenuSeparator } from "nsh/base";
import {
  EntryIcon,
  ShellIcon,
  SvgIcon,
  type IconName,
} from "../icons";
import { t, tf } from "../lang";
import {
  activeDialog,
  activePaneId,
  activePaneState,
  addSelectedToDockGroup,
  addWorkspaceTab,
  appGroups,
  cardSurfaceStyle,
  collapsedDockSections,
  copyTextToClipboard,
  currentPath,
  dirs,
  DOCK_CARD_INSET,
  dockSectionColors,
  drives,
  ejectDriveByPath,
  launchAppShortcut,
  leftDockBlocks,
  navigatePane,
  openPathInOtherPane,
  pinnedFileGroups,
  pinnedPlaces,
  pinFolderToPlaces,
  quickLookOpen,
  registerOwlPerch,
  reorderDockBlock,
  selectEntry,
  setAllDockSectionsCollapsed,
  setDockGroupColor,
  systemPlaces,
  toggleDockSectionCollapsed,
  tokens,
  uiRadius,
  unpinPlace,
  vfsLocations,
  type DockGroupKind,
} from "../state";
import { FONT_MONO, FONT_SANS } from "../theme";
import { ColorPalette } from "./ColorPalette";
import { clearActiveTooltip, tip } from "./Tip";

/**
 * Right inset shared by every LeftDock row and section header: counts,
 * badges, header "+" buttons, drive free/total and file sizes all end on one
 * vertical line, `DOCK_ROW_PAD_X` inside the highlighted row's right edge.
 */
export const DOCK_ROW_PAD_X = 6;
/** Vertical travel (px) before a header press turns into a block drag. */
export const DOCK_DRAG_THRESHOLD_PX = 4;

/** Shared drag-reorder controller handed to every LeftDock block header. */
type DockDragApi = {
  handlers: (blockId: string) => TouchProps;
  /** True right after a drag ended, so the release does not toggle collapse. */
  consumePress: () => boolean;
};

function dockCtxPopupStyle() {
  return {
    width: 212,
    padding: 4,
    borderRadius: uiRadius(5),
    backgroundColor: tokens().raised,
    borderWidth: 1,
    borderColor: tokens().borderStrong,
    boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
    gap: 1,
  };
}

function dockCtxRowStyle() {
  return {
    height: 28,
    borderRadius: uiRadius(5),
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
    paddingLeft: 8,
    paddingRight: 8,
    cursor: "pointer" as const,
  };
}

function DockRow(props: {
  testID?: string;
  icon?: IconName;
  shellPath?: string;
  shellIsDir?: boolean;
  label: string;
  tooltip: string;
  targetPath?: string;
  active?: () => boolean;
  iconColor?: string;
  badge?: () => string | undefined;
  badgeTone?: () => { bg: string; border: string; fg: string } | undefined;
  onRemove?: () => void;
  onPress: () => void;
}) {
  const isActive = () => props.active?.() ?? false;
  const badgeText = () => props.badge?.();
  const tone = () => props.badgeTone?.();

  return (
    <ContextMenu
      popupStyle={dockCtxPopupStyle()}
      trigger={
        <View
          testID={props.testID}
          onPress={props.onPress}
          role="button"
          tooltip={tip(props.tooltip)}
          hoverStyle={{
            backgroundColor: isActive() ? tokens().sel : tokens().hover,
          }}
          activeStyle={{ backgroundColor: tokens().press }}
          style={{
            height: 28,
            borderRadius: uiRadius(5),
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: 6,
            paddingRight: DOCK_ROW_PAD_X,
            gap: 8,
            backgroundColor: isActive() ? tokens().sel : "transparent",
            cursor: "pointer",
          }}
        >
          <If
            when={Boolean(props.shellPath)}
            else={
              <SvgIcon
                name={props.icon ?? "folder"}
                size={16}
                color={
                  isActive()
                    ? tokens().text
                    : props.iconColor ?? tokens().muted
                }
              />
            }
          >
            <ShellIcon
              path={props.shellPath!}
              isDir={props.shellIsDir ?? true}
              size={16}
              fallbackIcon={props.icon ?? (props.shellIsDir === false ? "fileText" : "folder")}
              fallbackColor={
                isActive()
                  ? tokens().text
                  : props.iconColor ?? tokens().muted
              }
            />
          </If>
          <Text
            style={{
              numberOfLines: 1,
              flex: 1,
              color: isActive() ? tokens().text : tokens().muted,
              fontFamily: FONT_SANS,
              fontSize: 12,
              fontWeight: 400,
              textAlignVertical: "center",
            }}
          >
            {props.label}
          </Text>
          <If when={badgeText()}>
            <View
              testID={props.testID ? `${props.testID}-badge` : undefined}
              style={{
                height: 18,
                borderRadius: uiRadius(5),
                paddingLeft: 5,
                paddingRight: 5,
                backgroundColor: tone()?.bg ?? tokens().neutralPillBg,
                borderWidth: 1,
                borderColor: tone()?.border ?? tokens().neutralPillBorder,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  color: tone()?.fg ?? tokens().faint,
                  fontFamily: FONT_MONO,
                  fontSize: 10,
                  fontWeight: 600,
                  textAlignVertical: "center",
                }}
              >
                {badgeText()}
              </Text>
            </View>
          </If>
        </View>
      }
    >
      <MenuItem
        onSelect={props.onPress}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={dockCtxRowStyle()}
      >
        <SvgIcon name="open" size={15} color={tokens().accent} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12, fontWeight: 600 }}>
          {t("Open in Active Pane")}
        </Text>
      </MenuItem>
      <If when={Boolean(props.targetPath)}>
        <MenuItem
          onSelect={() => {
            if (props.targetPath) openPathInOtherPane(props.targetPath);
          }}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="splitRight" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {t("Open in Other Pane")}
          </Text>
        </MenuItem>
      </If>
      <If when={Boolean(props.targetPath)}>
        <MenuItem
          onSelect={() => {
            if (props.targetPath) addWorkspaceTab(props.targetPath);
          }}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="plus" size={15} color={tokens().blue} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {t("Open in New Tab")}
          </Text>
        </MenuItem>
      </If>
      <MenuSeparator
        style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
      />
      <MenuItem
        onSelect={() =>
          copyTextToClipboard(props.targetPath ?? props.label, "Copied path")
        }
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={dockCtxRowStyle()}
      >
        <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Copy Path")}</Text>
      </MenuItem>
      <If when={Boolean(props.onRemove)}>
        <MenuItem
          destructive
          onSelect={() => props.onRemove?.()}
          hoverStyle={{ backgroundColor: tokens().dangerSoft }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="close" size={15} color={tokens().danger} />
          <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>
            {t("Unpin / Remove")}
          </Text>
        </MenuItem>
      </If>
    </ContextMenu>
  );
}

/** Centered borderless "+ New group" action at the bottom of the LeftDock (file or app group). */
function NewGroupFooterButton() {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        paddingTop: 2,
        paddingBottom: 6,
        backgroundColor: "transparent",
      }}
    >
      <View
        testID="leftdock-new-group"
        onPress={() => activeDialog.set({ kind: "newDockGroup", groupKind: "file" })}
        role="button"
        tooltip={tip(t("Create a new file or app group"))}
        hoverStyle={{ backgroundColor: tokens().hover }}
        activeStyle={{ backgroundColor: tokens().press }}
        style={{
          paddingLeft: 10,
          paddingRight: 10,
          height: 24,
          borderRadius: uiRadius(5),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          backgroundColor: "transparent",
          cursor: "pointer",
        }}
      >
        <SvgIcon name="plusBare" size={12} color={tokens().muted} />
        <Text
          style={{
            color: tokens().muted,
            fontFamily: FONT_SANS,
            fontSize: 11,
            fontWeight: 500,
            textAlignVertical: "center",
          }}
        >
          {t("New group")}
        </Text>
      </View>
    </View>
  );
}

/** Bordered sidebar section card with equal 4px padding, untinted header, and colored leading icon. */
function RailSection(props: {
  label: string;
  icon: IconName;
  iconColor: () => string;
  count: () => number | string;
  sectionTestID?: string;
  headerTestID?: string;
  bodyTestID?: string;
  iconTestID?: string;
  customColor?: () => string | undefined;
  onColorChange?: (color?: string) => void;
  headerRight?: JSX.Element;
  /** Extra header context-menu rows (above the color palette). */
  menuExtra?: JSX.Element;
  /** Stable key in `collapsedDockSections` ("pinned", "file:<group id>", ...). */
  collapseKey: string;
  /** Drag-reorder controller; the header is the block's drag handle. */
  drag?: DockDragApi;
  children: JSX.Element | JSX.Element[];
}) {
  const isEmpty = () => Number(props.count()) === 0;
  const collapsed = () => collapsedDockSections()[props.collapseKey] === true;
  const open = () => !collapsed() && !isEmpty();

  const headerID = props.headerTestID ?? `rail-header-${props.label}`;
  const panHandlers = props.drag?.handlers(props.collapseKey) ?? {};
  const headerBar = (
    <View
      testID={headerID}
      {...panHandlers}
      accessibilityValue={{ text: collapsed() ? "collapsed" : "expanded" }}
      accessibilityState={{ expanded: !collapsed() }}
      onPress={() => {
        clearActiveTooltip();
        if (props.drag?.consumePress()) return;
        toggleDockSectionCollapsed(props.collapseKey);
      }}
      role="button"
      tooltip={tip(
        collapsed()
          ? t("Expand section · drag to reorder")
          : t("Collapse section · drag to reorder"),
      )}
      hoverStyle={{ backgroundColor: tokens().hover }}
      style={{
        height: 20,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingLeft: 4,
        paddingRight: DOCK_ROW_PAD_X,
        borderRadius: uiRadius(5),
        backgroundColor: "transparent",
        cursor: "pointer",
      }}
    >
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <View
          style={{
            width: 10,
            height: 10,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            transform: [{ rotate: collapsed() ? "-90deg" : "0deg" }],
            transitionProperty: "transform",
            transitionDuration: 160,
            transitionTimingFunction: "ease-out",
          }}
        >
          <SvgIcon name="chevronDown" size={10} color={tokens().faint} />
        </View>
        <View
          testID={props.iconTestID ?? `rail-icon-${props.label}`}
          accessibilityValue={{ text: props.iconColor() }}
          style={{
            width: 14,
            height: 14,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <SvgIcon name={props.icon} size={13} color={props.iconColor()} />
        </View>
        <Text
          style={{
            numberOfLines: 1,
            color: tokens().text,
            fontFamily: FONT_SANS,
            fontSize: 11,
            fontWeight: 600,
            textAlignVertical: "center",
          }}
        >
          {props.label}
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {props.headerRight}
        <View
          testID={`${headerID}-count`}
          accessibilityValue={{ text: String(props.count()) }}
          style={{
            height: 17,
            borderRadius: uiRadius(5),
            paddingLeft: 5,
            paddingRight: 5,
            backgroundColor: tokens().neutralPillBg,
            borderWidth: 1,
            borderColor: tokens().neutralPillBorder,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              color: tokens().faint,
              fontFamily: FONT_MONO,
              fontSize: 10,
              fontWeight: 600,
              textAlignVertical: "center",
            }}
          >
            {String(props.count())}
          </Text>
        </View>
      </View>
    </View>
  );

  return (
    <Collapsible
      testID={props.sectionTestID ?? `rail-section-${props.label}`}
      accessibilityValue={{ text: String(uiRadius(5)) }}
      open={open()}
      reveal
      revealSpring={{ stiffness: 420, damping: 41 }}
      style={{
        ...cardSurfaceStyle(),
        width: "100%",
        flexDirection: "column",
        paddingTop: 4,
        paddingBottom: 4,
        paddingLeft: 4,
        paddingRight: 4,
        gap: 0,
        overflow: "hidden",
      }}
      content={
        <View style={{ width: "100%", paddingTop: 4 }}>
          <View
            testID={props.bodyTestID ?? `rail-body-${props.label}`}
            style={{ width: "100%", gap: 4 }}
          >
            {props.children}
          </View>
        </View>
      }
    >
      {props.onColorChange ? (
        <ContextMenu popupStyle={dockCtxPopupStyle()} trigger={headerBar}>
          {props.menuExtra ?? null}
          <View style={{ paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4, gap: 4 }}>
            <Text style={{ color: tokens().muted, fontFamily: FONT_SANS, fontSize: 10, fontWeight: 700 }}>
              {t("Group color")}
            </Text>
            <ColorPalette
              compact
              value={() => props.customColor?.()}
              onPick={(hex) => props.onColorChange?.(hex)}
              onReset={() => props.onColorChange?.(undefined)}
              resetLabel={t("Reset")}
            />
          </View>
        </ContextMenu>
      ) : (
        headerBar
      )}
    </Collapsible>
  );
}

/** Accent drop line shown in the 4px gap where a dragged block will land. */
function DockDropLine(props: { edge: "top" | "bottom"; testID: string }) {
  return (
    <View
      testID={props.testID}
      style={{
        position: "absolute",
        left: 4,
        right: 4,
        top: props.edge === "top" ? -3 : undefined,
        bottom: props.edge === "bottom" ? -3 : undefined,
        height: 2,
        borderRadius: 1,
        backgroundColor: tokens().accent,
        pointerEvents: "none",
      }}
    />
  );
}

/** "Add Selected File Here" row for a file / app group header menu. */
function AddSelectedHereItem(props: { kind: DockGroupKind; groupId: string }) {
  return (
    <>
      <MenuItem
        onSelect={() => addSelectedToDockGroup(props.kind, props.groupId)}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={dockCtxRowStyle()}
      >
        <SvgIcon name="plusBare" size={15} color={tokens().accent} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
          {t("Add Selected File Here")}
        </Text>
      </MenuItem>
      <MenuSeparator
        style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
      />
    </>
  );
}

/** Header midline offset inside a block card (1px border + 4px padding + 20px header / 2). */
const DOCK_HEADER_PROBE_Y = 15;

/**
 * Pick the insertion slot (0..n, counted with the dragged block still in
 * place) for a block dragged `dy` px. The probe is the dragged header's
 * midline (where the pointer holds it, capped at half the block), compared
 * with the other blocks' centres, so tall blocks such as DRIVES move as
 * readily as one-line ones. Pure; exported for tests.
 */
export function dockDropSlot(
  order: readonly string[],
  boxes: ReadonlyMap<string, { y: number; h: number }>,
  id: string,
  dy: number,
): number {
  const from = order.indexOf(id);
  const box = boxes.get(id);
  if (from < 0 || !box) return Math.max(0, from);
  const centre = box.y + Math.min(box.h / 2, DOCK_HEADER_PROBE_Y) + dy;
  let k = 0;
  for (const other of order) {
    if (other === id) continue;
    const b = boxes.get(other);
    if (b && b.y + b.h / 2 < centre) k++;
  }
  return k <= from ? k : k + 1;
}

export function LeftDock() {
  let drivesPerchRef: ViewRef | null = null;
  const measureDrivesPerch = () => {
    drivesPerchRef
      ?.measure()
      .then((m) => {
        if (m) {
          registerOwlPerch("drives", {
            x: m.pagePosition.x,
            y: m.pagePosition.y,
            w: m.bounds.size.width,
            h: m.bounds.size.height,
          });
        }
      })
      .catch(() => {});
  };
  const customSectionColor = (id: string) => dockSectionColors()[id];
  const activePath = () => currentPath(activePaneState());
  const trashCount = () => (dirs()["trash://"] ?? []).length;

  // ---- drag reorder (header = handle; slot shown as an accent drop line) ----
  const blockBoxes = new Map<string, { y: number; h: number }>();
  const drag = signal<{ id: string; dy: number; slot: number } | null>(null);
  let dragSnapshot: { order: string[]; boxes: Map<string, { y: number; h: number }> } | null = null;
  /** Set while the input event that ended a drag is still being dispatched. */
  let dragJustEnded = false;
  const trackDrag = (id: string, dy: number) => {
    if (!dragSnapshot) {
      dragSnapshot = { order: leftDockBlocks(), boxes: new Map(blockBoxes) };
    }
    drag.set({ id, dy, slot: dockDropSlot(dragSnapshot.order, dragSnapshot.boxes, id, dy) });
  };
  const finishDrag = (commit: boolean) => {
    const d = drag();
    dragSnapshot = null;
    drag.set(null);
    dragJustEnded = true;
    setTimeout(() => {
      dragJustEnded = false;
    }, 0);
    if (commit && d) reorderDockBlock(d.id, d.slot);
  };
  const dragApi: DockDragApi = {
    handlers: (blockId: string) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_e: unknown, g: { dx: number; dy: number }) =>
          Math.abs(g.dy) >= DOCK_DRAG_THRESHOLD_PX && Math.abs(g.dy) >= Math.abs(g.dx),
        onPanResponderGrant: (_e: unknown, g: { dy: number }) => {
          clearActiveTooltip();
          trackDrag(blockId, g.dy);
        },
        onPanResponderMove: (_e: unknown, g: { dy: number }) => trackDrag(blockId, g.dy),
        onPanResponderRelease: () => finishDrag(true),
        onPanResponderTerminate: () => finishDrag(false),
      }).panHandlers,
    // The press can arrive before or after the pan release, so both a live
    // drag and one that just ended swallow it.
    consumePress: () => drag() !== null || dragJustEnded,
  };
  /** Drop line for block `i`: above it, or below the last block. */
  const dropEdge = (id: string): "top" | "bottom" | null => {
    const d = drag();
    if (!d) return null;
    const order = dragSnapshot?.order ?? leftDockBlocks();
    const from = order.indexOf(d.id);
    if (d.slot === from || d.slot === from + 1) return null; // no-op drop
    const i = order.indexOf(id);
    if (d.slot === i) return "top";
    if (d.slot === order.length && i === order.length - 1) return "bottom";
    return null;
  };

  const allCollapsed = () => {
    const c = collapsedDockSections();
    return leftDockBlocks().every((id) => c[id] === true);
  };

  const fileGroup = (id: string) => pinnedFileGroups().find((g) => g.id === id);
  const appGroup = (id: string) => appGroups().find((g) => g.id === id);

  const renderPinned = () => (
            <RailSection
              label={t("PINNED")}
              drag={dragApi}
              collapseKey="pinned"
              icon="pin"
              iconColor={() => customSectionColor("pinned") ?? tokens().amber}
              count={() => pinnedPlaces().length}
              sectionTestID="leftdock-pinned-section"
              headerTestID="leftdock-pinned-header"
              bodyTestID="leftdock-pinned-body"
              iconTestID="leftdock-pinned-icon"
              customColor={() => customSectionColor("pinned")}
              onColorChange={(c) => setDockGroupColor("section", "pinned", c)}
              headerRight={
                <View
                  testID="leftdock-pin-current"
                  onPress={() => pinFolderToPlaces(activePath())}
                  role="button"
                  tooltip={tip(t("Pin current active folder"))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: uiRadius(5),
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon
                    name="plusBare"
                    size={12}
                    color={customSectionColor("pinned") ?? tokens().faint}
                  />
                </View>
              }
            >
              <Each of={pinnedPlaces()} key={(item) => item.id}>
                {(item) => (
                  <DockRow
                    testID={`leftdock-pin-${item().id}`}
                    shellPath={item().path}
                    shellIsDir={true}
                    icon="folder"
                    label={item().label}
                    tooltip={tf("Open pinned folder: {path}", { path: item().path })}
                    targetPath={item().path}
                    active={() => activePath() === item().path}
                    onRemove={() => unpinPlace(item().id)}
                    onPress={() => navigatePane(activePaneId(), item().path)}
                  />
                )}
              </Each>
            </RailSection>
  );

  const renderLocations = () => (
            <RailSection
              label={t("LOCATIONS")}
              drag={dragApi}
              collapseKey="locations"
              icon="folder"
              iconColor={() => customSectionColor("locations") ?? tokens().blue}
              count={() => systemPlaces().length}
              sectionTestID="leftdock-locations-section"
              headerTestID="leftdock-locations-header"
              iconTestID="leftdock-locations-icon"
              customColor={() => customSectionColor("locations")}
              onColorChange={(c) => setDockGroupColor("section", "locations", c)}
            >
              <Each of={systemPlaces()} key={(item) => item.id}>
                {(item) => (
                  <DockRow
                    testID={`leftdock-place-${item().id}`}
                    shellPath={item().path}
                    shellIsDir={true}
                    icon={item().path === "trash://" ? "recycleBin" : item().icon}
                    label={item().label}
                    tooltip={tf("Open {label} ({path})", { label: item().label, path: item().path })}
                    targetPath={item().path}
                    active={() => activePath() === item().path}
                    badge={() =>
                      item().path === "trash://" ? String(trashCount()) : item().badge
                    }
                    onPress={() => navigatePane(activePaneId(), item().path)}
                  />
                )}
              </Each>
            </RailSection>
  );

  const renderDrives = () => (
            <RailSection
              label={t("DRIVES")}
              drag={dragApi}
              collapseKey="drives"
              icon="hdd"
              iconColor={() => customSectionColor("drives") ?? tokens().emerald}
              count={() => drives().length}
              sectionTestID="leftdock-drives-section"
              headerTestID="leftdock-drives-header"
              iconTestID="leftdock-drives-icon"
              customColor={() => customSectionColor("drives")}
              onColorChange={(c) => setDockGroupColor("section", "drives", c)}
              headerRight={
                <View
                  ref={(r) => {
                    drivesPerchRef = r;
                    measureDrivesPerch();
                  }}
                  onLayout={measureDrivesPerch}
                  style={{
                    width: 44,
                    height: 20,
                  }}
                />
              }
            >
              <View style={{ width: "100%", gap: 4 }}>
                <Each of={drives()} key={(drv) => drv.id}>
                  {(drv) => {
                    const freeGb = () => Math.max(0, drv().totalGb - drv().usedGb);
                    const pct = () =>
                      Math.round((drv().usedGb / Math.max(1, drv().totalGb)) * 100);
                    const hot = () => pct() >= 85;
                    const barColor = () =>
                      hot()
                        ? tokens().danger
                        : customSectionColor("drives") ?? tokens().faint;
                    const isActiveDrive = () => activePath() === drv().path;
                    return (
                      <ContextMenu
                        popupStyle={dockCtxPopupStyle()}
                        trigger={
                          <View
                            testID={`leftdock-drive-${drv().id}`}
                            onPress={() => navigatePane(activePaneId(), drv().path)}
                            role="button"
                            tooltip={tip(
                              tf("Open {drive} · {free} GB free of {total} GB ({used} GB / {pct}% used)", { drive: drv().label, free: freeGb(), total: drv().totalGb, used: drv().usedGb, pct: pct() }),
                            )}
                            hoverStyle={{
                              backgroundColor: isActiveDrive()
                                ? tokens().sel
                                : tokens().hover,
                            }}
                            style={{
                              height: 42,
                              borderRadius: uiRadius(5),
                              paddingLeft: 6,
                              paddingRight: DOCK_ROW_PAD_X,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 8,
                              backgroundColor: isActiveDrive()
                                ? tokens().sel
                                : "transparent",
                              cursor: "pointer",
                            }}
                          >
                            <ShellIcon
                              path={drv().path}
                              isDir={true}
                              size={16}
                              fallbackIcon="hdd"
                              fallbackColor={
                                isActiveDrive() ? tokens().text : tokens().muted
                              }
                            />
                            <View
                              style={{
                                flex: 1,
                                minWidth: 0,
                                justifyContent: "center",
                              }}
                            >
                              <View
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: 6,
                                }}
                              >
                                <View
                                  style={{
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: 5,
                                    flex: 1,
                                    minWidth: 0,
                                  }}
                                >
                                  <Text
                                    style={{
                                      numberOfLines: 1,
                                      color: tokens().text,
                                      fontFamily: FONT_SANS,
                                      fontSize: 12,
                                      fontWeight: 400,
                                    }}
                                  >
                                    {drv().label}
                                  </Text>
                                  <If
                                    when={
                                      drv().driveType === "removable" ||
                                      drv().driveType === "cdrom" ||
                                      drv().driveType === "remote"
                                    }
                                  >
                                    <View
                                      style={{
                                        height: 15,
                                        borderRadius: uiRadius(5),
                                        paddingLeft: 4,
                                        paddingRight: 4,
                                        backgroundColor: tokens().neutralPillBg,
                                        borderWidth: 1,
                                        borderColor: tokens().neutralPillBorder,
                                        alignItems: "center",
                                        justifyContent: "center",
                                        flexShrink: 0,
                                      }}
                                    >
                                      <Text
                                        style={{
                                          color: tokens().muted,
                                          fontFamily: FONT_MONO,
                                          fontSize: 9,
                                          fontWeight: 700,
                                          textAlignVertical: "center",
                                        }}
                                      >
                                        {drv().driveType === "removable"
                                          ? "USB"
                                          : drv().driveType === "cdrom"
                                            ? "CD"
                                            : "NET"}
                                      </Text>
                                    </View>
                                  </If>
                                </View>
                                <Text
                                  testID={`leftdock-drive-size-${drv().id}`}
                                  style={{
                                    numberOfLines: 1,
                                    flexShrink: 0,
                                    color: tokens().faint,
                                    fontFamily: FONT_MONO,
                                    fontSize: 11,
                                  }}
                                >
                                  {`${freeGb()}/${drv().totalGb} GB`}
                                </Text>
                              </View>

                              <View
                                style={{
                                  marginTop: 4,
                                  height: 3,
                                  borderRadius: uiRadius(2),
                                  width: "100%",
                                  backgroundColor: tokens().border,
                                  overflow: "hidden",
                                }}
                              >
                                <View
                                  style={{
                                    height: 3,
                                    borderRadius: uiRadius(2),
                                    width: `${pct()}%`,
                                    backgroundColor: barColor(),
                                  }}
                                />
                              </View>
                            </View>
                          </View>
                        }
                      >
                        <MenuItem
                          onSelect={() => navigatePane(activePaneId(), drv().path)}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="open" size={15} color={tokens().accent} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Open Drive in Active Pane")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => openPathInOtherPane(drv().path)}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="splitRight" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Open Drive in Other Pane")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => addWorkspaceTab(drv().path)}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="plus" size={15} color={tokens().blue} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Open in New Tab")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => copyTextToClipboard(drv().path, "Copied drive path")}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Copy Path")}
                          </Text>
                        </MenuItem>
                        <If
                          when={
                            drv().driveType === "removable" ||
                            drv().driveType === "cdrom"
                          }
                        >
                          <MenuSeparator
                            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
                          />
                          <MenuItem
                            onSelect={() => ejectDriveByPath(drv().path, drv().label)}
                            hoverStyle={{ backgroundColor: tokens().hover }}
                            style={dockCtxRowStyle()}
                          >
                            <SvgIcon name="up" size={15} color={tokens().amber} />
                            <Text style={{ flex: 1, color: tokens().text, fontSize: 12, fontWeight: 600 }}>
                              {t("Eject")}
                            </Text>
                          </MenuItem>
                        </If>
                      </ContextMenu>
                    );
                  }}
                </Each>
              </View>
            </RailSection>
  );

  const renderRemote = () => (
            <RailSection
              label={t("REMOTE")}
              drag={dragApi}
              collapseKey="remote"
              icon="remote"
              iconColor={() => customSectionColor("remote") ?? tokens().violet}
              count={() => vfsLocations().length}
              sectionTestID="leftdock-remote-section"
              headerTestID="leftdock-remote-header"
              iconTestID="leftdock-remote-icon"
              customColor={() => customSectionColor("remote")}
              onColorChange={(c) => setDockGroupColor("section", "remote", c)}
              headerRight={
                <View
                  testID="leftdock-remote-add"
                  onPress={() => activeDialog.set({ kind: "remoteSftp" })}
                  role="button"
                  tooltip={tip(t("Connect or add SFTP remote"))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: uiRadius(5),
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon
                    name="plusBare"
                    size={12}
                    color={customSectionColor("remote") ?? tokens().faint}
                  />
                </View>
              }
            >
              <Each of={vfsLocations()} key={(item) => item.id}>
                {(item) => (
                  <DockRow
                    testID={`leftdock-remote-${item().id}`}
                    shellPath={item().path}
                    shellIsDir={true}
                    icon={item().badge === "SSH" ? "remote" : "zip"}
                    label={item().label}
                    tooltip={tf("Browse {label} ({path})", { label: item().label, path: item().path })}
                    targetPath={item().path}
                    active={() => activePath() === item().path}
                    badge={() => item().badge}
                    onPress={() => navigatePane(activePaneId(), item().path)}
                  />
                )}
              </Each>
            </RailSection>
  );

  const renderFileGroup = (gid: string) => {
    const grp = () => fileGroup(gid)!;
    return (
      <If when={Boolean(fileGroup(gid))}>
                <RailSection
                  label={grp().label.toUpperCase()}
                  drag={dragApi}
                  collapseKey={`file:${gid}`}
                  icon="fileText"
                  iconColor={() => grp().color ?? tokens().accent}
                  count={() => grp().items.length}
                  customColor={() => grp().color}
                  onColorChange={(c) => setDockGroupColor("file", gid, c)}
                  menuExtra={<AddSelectedHereItem kind="file" groupId={gid} />}
                >
                  <Each of={grp().items} key={(item) => item.id}>
                    {(item) => (
                      <ContextMenu
                        popupStyle={dockCtxPopupStyle()}
                        trigger={
                          <View
                            testID={`leftdock-file-${item().id}`}
                            onPress={() => {
                              navigatePane(activePaneId(), item().dirPath);
                              selectEntry(activePaneId(), item().label);
                            }}
                            role="button"
                            tooltip={tip(tf("Jump to {label} in {path}", { label: item().label, path: item().dirPath }))}
                            hoverStyle={{ backgroundColor: tokens().hover }}
                            style={{
                              height: 28,
                              borderRadius: uiRadius(5),
                              flexDirection: "row",
                              alignItems: "center",
                              paddingLeft: 6,
                              paddingRight: DOCK_ROW_PAD_X,
                              gap: 8,
                              cursor: "pointer",
                            }}
                          >
                            <EntryIcon
                              kind="file"
                              extCategory={item().extCategory}
                              tag={item().tag}
                              fullPath={`${item().dirPath}\\${item().label}`}
                              size={16}
                              tokens={tokens()}
                            />
                            <Text
                              style={{
                                numberOfLines: 1,
                                flex: 1,
                                color: tokens().text,
                                fontFamily: FONT_SANS,
                                fontSize: 12,
                                fontWeight: 400,
                              }}
                            >
                              {item().label}
                            </Text>
                            <Text
                              testID={`leftdock-file-${item().id}-size`}
                              style={{
                                flexShrink: 0,
                                color: tokens().faint,
                                fontFamily: FONT_MONO,
                                fontSize: 11,
                              }}
                            >
                              {item().sizeLabel}
                            </Text>
                          </View>
                        }
                      >
                        <MenuItem
                          onSelect={() => {
                            navigatePane(activePaneId(), item().dirPath);
                            selectEntry(activePaneId(), item().label);
                          }}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="open" size={15} color={tokens().accent} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Reveal in Active Pane")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => {
                            navigatePane(activePaneId(), item().dirPath);
                            selectEntry(activePaneId(), item().label);
                            quickLookOpen.set(true);
                          }}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="quickLook" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Quick Look")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() =>
                            copyTextToClipboard(
                              `${item().dirPath}\\${item().label}`,
                              "Copied file path",
                            )
                          }
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Copy Path")}
                          </Text>
                        </MenuItem>
                      </ContextMenu>
                    )}
                  </Each>
                </RailSection>
      </If>
    );
  };

  const renderAppGroup = (gid: string) => {
    const grp = () => appGroup(gid)!;
    return (
      <If when={Boolean(appGroup(gid))}>
        <RailSection
          label={grp().label.toUpperCase()}
          drag={dragApi}
          collapseKey={`apps:${gid}`}
          icon="terminal"
          iconColor={() => grp().color ?? tokens().accent}
          count={() => grp().items.length}
          customColor={() => grp().color}
          onColorChange={(c) => setDockGroupColor("apps", gid, c)}
          menuExtra={<AddSelectedHereItem kind="apps" groupId={gid} />}
        >
          <Each of={grp().items} key={(app) => app.id}>
            {(app) => (
              <DockRow
                testID={`leftdock-app-${app().id}`}
                shellPath={app().target}
                shellIsDir={false}
                icon={app().icon}
                label={app().label}
                tooltip={tf("Launch {label} ({path})", { label: app().label, path: app().target })}
                targetPath={app().target}
                onPress={() => launchAppShortcut(app().target, app().label)}
              />
            )}
          </Each>
        </RailSection>
      </If>
    );
  };

  const renderBlock = (id: string) => {
    if (id === "pinned") return renderPinned();
    if (id === "locations") return renderLocations();
    if (id === "drives") return renderDrives();
    if (id === "remote") return renderRemote();
    if (id.startsWith("file:")) return renderFileGroup(id.slice(5));
    return renderAppGroup(id.slice(5));
  };

  return (
    <View
      testID="left-dock"
      onMouseLeave={() => clearActiveTooltip()}
      style={{
        flex: 1,
        backgroundColor: tokens().surface,
        borderRadius: uiRadius(5),
        overflow: "hidden",
      }}
    >
      {/* 36px header (shared baseline with the pane path bars and the Preview header):
          title + new group + collapse / expand all. No tabs: see ADR 0065. */}
      <View
        testID="left-dock-header"
        style={{
          height: 36,
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingLeft: 10,
          paddingRight: 6,
          gap: 4,
          backgroundColor: tokens().surface,
        }}
      >
        <Text
          style={{
            flex: 1,
            numberOfLines: 1,
            color: tokens().text,
            fontFamily: FONT_SANS,
            fontSize: 12,
            fontWeight: 600,
            textAlignVertical: "center",
          }}
        >
          {t("Quick Access")}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 }}>
          <View
            testID="leftdock-header-new-group"
            onPress={() => activeDialog.set({ kind: "newDockGroup", groupKind: "file" })}
            role="button"
            tooltip={tip(t("Create a new file or app group"))}
            hoverStyle={{ backgroundColor: tokens().hoverStrong }}
            style={{
              width: 24,
              height: 24,
              borderRadius: uiRadius(5),
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <SvgIcon name="plusBare" size={14} color={tokens().muted} />
          </View>
          <View
            testID="leftdock-collapse-all"
            accessibilityValue={{ text: allCollapsed() ? "collapsed" : "expanded" }}
            onPress={() => setAllDockSectionsCollapsed(!allCollapsed())}
            role="button"
            tooltip={tip(allCollapsed() ? t("Expand all sections") : t("Collapse all sections"))}
            hoverStyle={{ backgroundColor: tokens().hoverStrong }}
            style={{
              width: 24,
              height: 24,
              borderRadius: uiRadius(5),
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <View
              style={{
                transform: [{ rotate: allCollapsed() ? "-90deg" : "0deg" }],
                transitionProperty: "transform",
                transitionDuration: 160,
                transitionTimingFunction: "ease-out",
              }}
            >
              <SvgIcon name="chevronDown" size={13} color={tokens().muted} />
            </View>
          </View>
        </View>
      </View>

      {/* One unified scroll: Places sections, file groups and app groups are peer blocks in the
          user's order (ADR 0065). Cards sit 1px/2px inside the borderless dock so their right
          border and bottom-right shadow are not clipped; 4px vertical gap. */}
      <Scroll
        testID="left-dock-scroll"
        onScroll={() => clearActiveTooltip(280)}
        onWheel={() => clearActiveTooltip(280)}
        style={{ flex: 1, backgroundColor: tokens().surface }}
        contentStyle={{
          paddingTop: 4,
          paddingBottom: DOCK_CARD_INSET.bottom,
          paddingLeft: DOCK_CARD_INSET.left,
          paddingRight: DOCK_CARD_INSET.right,
          gap: 4,
        }}
      >
        <View
          testID="left-dock-blocks"
          accessibilityValue={{ text: leftDockBlocks().join(",") }}
          style={{ width: "100%", gap: 4 }}
        >
          <Each of={leftDockBlocks()} key={(id) => id}>
            {(id) => {
              const dragging = () => drag()?.id === id();
              return (
                <View
                  testID={`leftdock-block-${id()}`}
                  accessibilityValue={{ text: dragging() ? "dragging" : "idle" }}
                  onLayout={(e) =>
                    blockBoxes.set(id(), { y: e.bounds.origin.y, h: e.bounds.size.height })
                  }
                  style={{
                    position: "relative",
                    width: "100%",
                    zIndex: dragging() ? 10 : 0,
                    opacity: dragging() ? 0.85 : 1,
                    transform: [{ translateY: dragging() ? drag()!.dy : 0 }],
                  }}
                >
                  {renderBlock(id())}
                  <If when={dropEdge(id()) !== null}>
                    <DockDropLine
                      edge={dropEdge(id()) ?? "top"}
                      testID={`leftdock-drop-${dropEdge(id()) ?? "top"}-${id()}`}
                    />
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
        <NewGroupFooterButton />
      </Scroll>
    </View>
  );
}
