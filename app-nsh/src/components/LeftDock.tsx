import { createAnimatedValue, Easing, effect, PanResponder, Scroll, signal, Text, View } from "nsh";
import { measureView } from "../measureView";
import type { InputRef, JSX, TouchProps, ViewRef } from "nsh";
import { Collapsible, ContextMenu, Input, MenuItem, MenuSeparator, Submenu } from "nsh/base";
import {
  EntryIcon,
  ShellIcon,
  SvgIcon,
  type IconName,
} from "../icons";
import { t, tf } from "../lang";
import { DOUBLE_CLICK_WAIT_MS, scheduleSelection, SETTLE_BLUR_MS } from "../inputSelection";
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
  dockSelectedItem,
  fixedDrives,
  hiddenSystemPlaces,
  hideSystemPlace,
  removableDrives,
  removeDockItem,
  owlPeerStatusLabel,
  owlPeerStatusTone,
  peerPairedHosts,
  removeVfsLocation,
  reorderDockItem,
  restoreSystemPlaces,
  setDockGroupIcon,
  sortDockGroupAlphabetically,
  visibleSystemPlaces,
  pinFolderToPlaces,
  quickLookOpen,
  registerOwlPerch,
  renameDockGroup,
  reorderDockBlock,
  selectEntry,
  setAllDockSectionsCollapsed,
  setDockGroupColor,
  systemPlaces,
  toggleDockSectionCollapsed,
  tokens,
  uiRadius,
  vfsLocations,
  type DockGroupKind,
} from "../state";
import { FONT_MONO, FONT_SANS } from "../theme";
import { LazyColorPalette } from "./LazyPickers";
import {
  compactInlineInputWidth,
  DOCK_GROUP_ICON_CHOICES,
  dockItemPath,
  driveMediaPill,
  sortDockItems,
} from "../dockGroups";
import { owlPeerUrl, type DriveItem } from "../fsTypes";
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
  /** Built-in rows (LOCATIONS) can only be hidden, never deleted. */
  onHide?: () => void;
  /** Extra context-menu rows (e.g. OwlPeer Connect / Rename), after Copy Path. */
  extraMenu?: () => JSX.Element;
  /** Overrides the "Copy Path" row (label + what it copies). */
  copyRow?: { label: string; text: () => string; toast: string };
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
        testID={props.copyRow && props.testID ? `${props.testID}-copy` : undefined}
        onSelect={() =>
          props.copyRow
            ? copyTextToClipboard(props.copyRow.text(), props.copyRow.toast)
            : copyTextToClipboard(props.targetPath ?? props.label, "Copied path")
        }
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={dockCtxRowStyle()}
      >
        <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
          {t(props.copyRow?.label ?? "Copy Path")}
        </Text>
      </MenuItem>
      {props.extraMenu ? props.extraMenu() : null}
      <If when={Boolean(props.onHide)}>
        <MenuItem
          testID={props.testID ? `${props.testID}-hide` : undefined}
          onSelect={() => props.onHide?.()}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="eyeOff" size={15} color={tokens().muted} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Hide")}</Text>
        </MenuItem>
      </If>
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

const editingGroupId = signal<string | null>(null);
const editingGroupDraft = signal<string>("");

function startInlineGroupRename(blockId: string, currentLabel: string) {
  editingGroupDraft.set(currentLabel);
  editingGroupId.set(blockId);
}

function commitInlineGroupRename(blockId: string, rawText?: string) {
  if (editingGroupId() !== blockId) return;
  const trimmed = (rawText ?? editingGroupDraft()).trim();
  editingGroupId.set(null);
  if (trimmed) renameDockGroup(blockId, trimmed);
}

function cancelInlineGroupRename(blockId: string) {
  if (editingGroupId() === blockId) editingGroupId.set(null);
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
  /** Enables inline double-click / context-menu rename for free groups. */
  onStartRename?: () => void;
  /** Drag-reorder controller; the header is the block's drag handle. */
  drag?: DockDragApi;
  children: JSX.Element | JSX.Element[];
}) {
  const isEmpty = () => Number(props.count()) === 0;
  const collapsed = () => collapsedDockSections()[props.collapseKey] === true;
  const open = () => !collapsed() && !isEmpty();
  const isRenaming = () => Boolean(props.onStartRename) && editingGroupId() === props.collapseKey;

  const headerID = () => props.headerTestID ?? `rail-header-${props.label}`;
  const panHandlers = props.drag?.handlers(props.collapseKey) ?? {};
  let groupInputRef: InputRef | null = null;
  let groupUserEdited = false;
  let groupMountedAt = 0;
  let cancelGroupSelection: (() => void) | null = null;
  // The whole title, like a workspace tab rename; retried until the user types.
  const scheduleSelectGroupDraft = () => {
    cancelGroupSelection?.();
    cancelGroupSelection = scheduleSelection(
      () => groupInputRef,
      () => (isRenaming() ? [0, editingGroupDraft().length] : null),
      () => groupUserEdited,
    );
  };
  // Click 1 of a double-click must not collapse the block it is about to
  // rename (the reflow moved the header and broke the rename's focus): a
  // renamable header waits out the double-click window before toggling.
  let pendingToggle: ReturnType<typeof setTimeout> | null = null;
  const cancelPendingToggle = () => {
    if (pendingToggle !== null) clearTimeout(pendingToggle);
    pendingToggle = null;
  };
  const headerBar = (
    <View
      testID={headerID()}
      {...panHandlers}
      accessibilityValue={{ text: collapsed() ? "collapsed" : "expanded" }}
      accessibilityState={{ expanded: !collapsed() }}
      onPress={(e: { clickCount?: number }) => {
        clearActiveTooltip();
        if (props.drag?.consumePress()) return;
        if (isRenaming()) return;
        if (props.onStartRename && (e?.clickCount ?? 1) >= 2) {
          cancelPendingToggle();
          props.onStartRename();
          return;
        }
        if (props.onStartRename) {
          cancelPendingToggle();
          pendingToggle = setTimeout(() => {
            pendingToggle = null;
            if (!isRenaming()) toggleDockSectionCollapsed(props.collapseKey);
          }, DOUBLE_CLICK_WAIT_MS);
          return;
        }
        toggleDockSectionCollapsed(props.collapseKey);
      }}
      role="button"
      tooltip={tip(
        props.onStartRename
          ? t("Double-click to rename · drag to reorder")
          : collapsed()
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
        <If
          when={isRenaming()}
          else={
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
          }
        >
          <Input
            testID={`dock-group-inline-input-${props.collapseKey}`}
            value={editingGroupDraft()}
            autoFocus
            selectTextOnFocus
            ref={(r: InputRef) => {
              groupInputRef = r;
              groupUserEdited = false;
              groupMountedAt = Date.now();
              queueMicrotask(() => {
                try {
                  r?.focus();
                } catch {}
              });
              scheduleSelectGroupDraft();
            }}
            onFocus={() => scheduleSelectGroupDraft()}
            onChange={(e) => {
              groupUserEdited = true;
              cancelGroupSelection?.();
              editingGroupDraft.set(e.value);
            }}
            onSubmit={(e) => commitInlineGroupRename(props.collapseKey, e.text)}
            onKeyDown={(e) => {
              if (e.key === "Escape") cancelInlineGroupRename(props.collapseKey);
            }}
            onKeyPress={(e) => {
              if (e.key.toLowerCase() === "escape") cancelInlineGroupRename(props.collapseKey);
            }}
            onBlur={() => {
              // A blur while the focus settles right after mount is not the user leaving.
              if (!groupUserEdited && Date.now() - groupMountedAt < SETTLE_BLUR_MS) {
                try {
                  groupInputRef?.focus();
                } catch {}
                scheduleSelectGroupDraft();
                return;
              }
              commitInlineGroupRename(props.collapseKey);
            }}
            style={{
              flexGrow: 0,
              flexShrink: 1,
              width: compactInlineInputWidth(editingGroupDraft(), 11, 36, 152),
              minWidth: 36,
              maxWidth: "100%",
              height: 18,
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
              fontSize: 11,
              fontWeight: 600,
            }}
          />
        </If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {props.headerRight}
        <View
          testID={`${headerID()}-count`}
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
            <LazyColorPalette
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

/** Vertical gap between LeftDock blocks (the `gap: 4` of `left-dock-blocks`). */
export const DOCK_BLOCK_GAP = 4;
/** Make-room slide duration; the same as the workspace-tab reorder (TitleBar). */
export const DOCK_BLOCK_SLIDE_MS = 165;

/**
 * While block `dragged` hovers insertion `slot` (counted with it still in
 * place, as `dockDropSlot` returns it), the `translateY` neighbour `id` takes
 * to make room: blocks between the drop slot and the dragged block's origin
 * slide by the dragged block's full height plus the gap — down when it moves
 * up, up when it moves down. 0 for the dragged block, untouched blocks and
 * no-op slots. Pure; exported for tests.
 */
export function dockBlockShiftTarget(
  order: readonly string[],
  boxes: ReadonlyMap<string, { y: number; h: number }>,
  dragged: string,
  slot: number,
  id: string,
): number {
  if (id === dragged) return 0;
  const from = order.indexOf(dragged);
  const i = order.indexOf(id);
  const box = boxes.get(dragged);
  if (from < 0 || i < 0 || !box) return 0;
  const step = box.h + DOCK_BLOCK_GAP;
  if (slot < from && i >= slot && i < from) return step;
  if (slot > from + 1 && i > from && i < slot) return -step;
  return 0;
}

export function LeftDock() {
  let drivesPerchRef: ViewRef | null = null;
  const measureDrivesPerch = () => {
    measureView(drivesPerchRef)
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

  const renderLocations = () => (
            <RailSection
              label={t("LOCATIONS")}
              drag={dragApi}
              collapseKey="locations"
              icon="folder"
              iconColor={() => customSectionColor("locations") ?? tokens().blue}
              count={() => visibleSystemPlaces().length}
              sectionTestID="leftdock-locations-section"
              headerTestID="leftdock-locations-header"
              iconTestID="leftdock-locations-icon"
              customColor={() => customSectionColor("locations")}
              onColorChange={(c) => setDockGroupColor("section", "locations", c)}
              menuExtra={
                <If when={hiddenSystemPlaces().length > 0}>
                  <MenuItem
                    testID="leftdock-locations-restore"
                    onSelect={restoreSystemPlaces}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={dockCtxRowStyle()}
                  >
                    <SvgIcon name="eye" size={15} color={tokens().accent} />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {tf("Restore hidden locations ({n})", { n: hiddenSystemPlaces().length })}
                    </Text>
                  </MenuItem>
                  <MenuSeparator
                    style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
                  />
                </If>
              }
            >
              <Each of={visibleSystemPlaces()} key={(item) => item.id}>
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
                    onHide={() => hideSystemPlace(item().id)}
                    onPress={() => navigatePane(activePaneId(), item().path)}
                  />
                )}
              </Each>
            </RailSection>
  );

  /** One drive row (DRIVES and REMOVABLE share it; `pill` = right-side media tag). */
  const renderDriveRow = (drv: () => DriveItem, sectionKey: string, removable: boolean) => {
    const freeGb = () => Math.max(0, drv().totalGb - drv().usedGb);
    const pct = () => Math.round((drv().usedGb / Math.max(1, drv().totalGb)) * 100);
    const hot = () => pct() >= 85;
    const barColor = () =>
      hot() ? tokens().danger : customSectionColor(sectionKey) ?? tokens().faint;
    const isActiveDrive = () => activePath() === drv().path;
    const pill = () =>
      removable ? driveMediaPill(drv()) : drv().driveType === "remote" ? "NET" : null;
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
            hoverStyle={{ backgroundColor: isActiveDrive() ? tokens().sel : tokens().hover }}
            style={{
              height: 42,
              borderRadius: uiRadius(5),
              paddingLeft: 6,
              paddingRight: DOCK_ROW_PAD_X,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              backgroundColor: isActiveDrive() ? tokens().sel : "transparent",
              cursor: "pointer",
            }}
          >
            <ShellIcon
              path={drv().path}
              isDir={true}
              size={16}
              fallbackIcon="hdd"
              fallbackColor={isActiveDrive() ? tokens().text : tokens().muted}
            />
            <View style={{ flex: 1, minWidth: 0, justifyContent: "center" }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                }}
              >
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    numberOfLines: 1,
                    color: tokens().text,
                    fontFamily: FONT_SANS,
                    fontSize: 12,
                    fontWeight: 400,
                  }}
                >
                  {drv().label}
                </Text>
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
                <If when={pill()}>
                  {/* Same pill as REMOTE's SSH / ZIP badges. */}
                  <View
                    testID={`leftdock-drive-pill-${drv().id}`}
                    accessibilityValue={{ text: pill() ?? "" }}
                    style={{
                      height: 18,
                      borderRadius: uiRadius(5),
                      paddingLeft: 5,
                      paddingRight: 5,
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
                        color: tokens().faint,
                        fontFamily: FONT_MONO,
                        fontSize: 10,
                        fontWeight: 600,
                        textAlignVertical: "center",
                      }}
                    >
                      {pill() ?? ""}
                    </Text>
                  </View>
                </If>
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
        <If when={removable}>
          <MenuSeparator
            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
          />
          <MenuItem
            testID={`leftdock-drive-eject-${drv().id}`}
            onSelect={() => ejectDriveByPath(drv().path, drv().label)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={dockCtxRowStyle()}
          >
            <SvgIcon name="up" size={15} color={tokens().amber} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12, fontWeight: 600 }}>
              {t("Safe Eject")}
            </Text>
          </MenuItem>
        </If>
      </ContextMenu>
    );
  };

  const renderDrives = () => (
            <RailSection
              label={t("DRIVES")}
              drag={dragApi}
              collapseKey="drives"
              icon="hdd"
              iconColor={() => customSectionColor("drives") ?? tokens().emerald}
              count={() => fixedDrives().length}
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
                <Each of={fixedDrives()} key={(drv) => drv.id}>
                  {(drv) => renderDriveRow(drv, "drives", false)}
                </Each>
              </View>
            </RailSection>
  );

  /** Removable media, directly under DRIVES; the whole block hides when empty. */
  const renderRemovable = () => (
    <If when={removableDrives().length > 0}>
            <RailSection
              label={t("REMOVABLE")}
              drag={dragApi}
              collapseKey="removable"
              icon="download"
              iconColor={() => customSectionColor("removable") ?? tokens().amber}
              count={() => removableDrives().length}
              sectionTestID="leftdock-removable-section"
              headerTestID="leftdock-removable-header"
              iconTestID="leftdock-removable-icon"
              customColor={() => customSectionColor("removable")}
              onColorChange={(c) => setDockGroupColor("section", "removable", c)}
            >
              <View style={{ width: "100%", gap: 4 }}>
                <Each of={removableDrives()} key={(drv) => drv.id}>
                  {(drv) => renderDriveRow(drv, "removable", true)}
                </Each>
              </View>
            </RailSection>
    </If>
  );

  const renderRemote = () => (
            <RailSection
              label={t("REMOTE")}
              drag={dragApi}
              collapseKey="remote"
              icon="remote"
              iconColor={() => customSectionColor("remote") ?? tokens().violet}
              count={() => vfsLocations().length + peerPairedHosts().length}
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
                    extraMenu={() => (
                      <>
                        <MenuSeparator
                          style={{
                            height: 1,
                            backgroundColor: tokens().border,
                            marginTop: 2,
                            marginBottom: 2,
                          }}
                        />
                        <MenuItem
                          testID={`leftdock-remote-${item().id}-remove`}
                          destructive
                          onSelect={() => removeVfsLocation(item().id)}
                          hoverStyle={{ backgroundColor: tokens().dangerSoft }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="trash" size={15} color={tokens().danger} />
                          <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>
                            {t("Remove")}
                          </Text>
                        </MenuItem>
                      </>
                    )}
                  />
                )}
              </Each>
              <Each of={peerPairedHosts()} key={(h) => h.hostId}>
                {(h) => {
                  const url = () => owlPeerUrl(h().hostId);
                  const menuRow = (
                    suffix: string,
                    icon: IconName,
                    label: string,
                    run: () => void,
                    danger = false,
                  ) => (
                    <MenuItem
                      testID={`leftdock-remote-owlpeer-${h().hostId}-${suffix}`}
                      destructive={danger}
                      onSelect={run}
                      hoverStyle={{
                        backgroundColor: danger ? tokens().dangerSoft : tokens().hover,
                      }}
                      style={dockCtxRowStyle()}
                    >
                      <SvgIcon
                        name={icon}
                        size={15}
                        color={danger ? tokens().danger : tokens().iconFg}
                      />
                      <Text
                        style={{
                          flex: 1,
                          color: danger ? tokens().danger : tokens().text,
                          fontSize: 12,
                        }}
                      >
                        {t(label)}
                      </Text>
                    </MenuItem>
                  );
                  return (
                    <DockRow
                      testID={`leftdock-remote-owlpeer-${h().hostId}`}
                      icon="remote"
                      iconColor={owlPeerStatusTone(h().status).fg}
                      label={h().name}
                      tooltip={tf("Browse {label} ({path})", { label: h().name, path: url() })}
                      targetPath={url()}
                      active={() => activePath().startsWith(url())}
                      badge={() => owlPeerStatusLabel(h().status)}
                      badgeTone={() => owlPeerStatusTone(h().status)}
                      copyRow={{
                        label: "Copy Host ID",
                        text: () => h().hostId,
                        toast: "Copied host ID",
                      }}
                      extraMenu={() => (
                        <>
                          <MenuSeparator
                            style={{
                              height: 1,
                              backgroundColor: tokens().border,
                              marginTop: 2,
                              marginBottom: 2,
                            }}
                          />
                          {menuRow("connect", "remote", "Connect", () => {
                            void import("../owlpeerState").then((m) => m.connectPairedHost(h().hostId));
                          })}
                          {menuRow("disconnect", "close", "Disconnect", () => {
                            void import("../owlpeerState").then((m) => m.disconnectPairedHost(h().hostId));
                          })}
                          {menuRow("rename", "rename", "Rename", () =>
                            activeDialog.set({
                              kind: "renamePairedHost",
                              hostId: h().hostId,
                              name: h().name,
                            }),
                          )}
                          {menuRow(
                            "remove",
                            "trash",
                            "Remove",
                            () => {
                              void import("../owlpeerState").then((m) => m.removePairedHost(h().hostId));
                            },
                            true,
                          )}
                        </>
                      )}
                      onPress={() => {
                        void import("../owlpeerState").then((m) => m.connectPairedHost(h().hostId));
                      }}
                    />
                  );
                }}
              </Each>
            </RailSection>
  );

  // ---- free groups (roadmap v0.2.02 item 3): select / open / remove / reorder ----

  const itemBoxes = new Map<string, Map<string, { y: number; h: number }>>();
  const itemDrag = signal<{ blockId: string; id: string; dy: number; slot: number } | null>(null);
  let itemSnapshot: { order: string[]; boxes: Map<string, { y: number; h: number }> } | null = null;
  let itemDragJustEnded = false;
  const trackItemDrag = (blockId: string, order: string[], id: string, dy: number) => {
    if (!itemSnapshot) {
      itemSnapshot = { order, boxes: new Map(itemBoxes.get(blockId) ?? []) };
    }
    itemDrag.set({
      blockId,
      id,
      dy,
      slot: dockDropSlot(itemSnapshot.order, itemSnapshot.boxes, id, dy),
    });
  };
  const finishItemDrag = (commit: boolean) => {
    const d = itemDrag();
    itemSnapshot = null;
    itemDrag.set(null);
    itemDragJustEnded = true;
    setTimeout(() => {
      itemDragJustEnded = false;
    }, 0);
    if (commit && d) {
      const from = (dockGroupItemIds(d.blockId)).indexOf(d.id);
      if (d.slot !== from && d.slot !== from + 1) reorderDockItem(d.blockId, d.id, d.slot);
    }
  };
  const dockGroupItemIds = (blockId: string): string[] => {
    const gid = blockId.slice(5);
    if (blockId.startsWith("file:")) {
      const g = fileGroup(gid);
      return g ? sortDockItems(g.items, g.sort).map((x) => x.id) : [];
    }
    const g = appGroup(gid);
    return g ? sortDockItems(g.items, g.sort).map((x) => x.id) : [];
  };

  /** Header right-click rows of a free group: Rename, Delete, sort, icon. */
  const freeGroupMenu = (blockId: string, label: () => string, count: () => number, manual: () => boolean) => (
    <>
      <AddSelectedHereItem kind={blockId.startsWith("file:") ? "file" : "apps"} groupId={blockId.slice(5)} />
      <MenuItem
        testID={`leftdock-group-rename-${blockId}`}
        onSelect={() => startInlineGroupRename(blockId, label())}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={dockCtxRowStyle()}
      >
        <SvgIcon name="rename" size={15} color={tokens().iconFg} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Rename Group")}</Text>
      </MenuItem>
      <If when={manual()}>
        <MenuItem
          testID={`leftdock-group-sort-${blockId}`}
          onSelect={() => sortDockGroupAlphabetically(blockId)}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="sort" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Sort A → Z")}</Text>
        </MenuItem>
      </If>
      <Submenu
        offset={4}
        trigger={
          <View
            testID={`leftdock-group-icon-${blockId}`}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={dockCtxRowStyle()}
          >
            <SvgIcon name="palette" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Group Icon")}</Text>
            <SvgIcon name="chevronRight" size={12} color={tokens().muted} />
          </View>
        }
      >
        {/* Mounted only while the submenu is open: the glyph grid costs nothing until then. */}
        <View style={{ width: 216, flexDirection: "row", flexWrap: "wrap", gap: 2, padding: 2 }}>
          <Each of={DOCK_GROUP_ICON_CHOICES as IconName[]} key={(n) => n}>
            {(name) => (
              <MenuItem
                testID={`leftdock-group-icon-${blockId}-${name()}`}
                onSelect={() => setDockGroupIcon(blockId, name())}
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: uiRadius(5),
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <SvgIcon name={name()} size={14} color={tokens().iconFg} />
              </MenuItem>
            )}
          </Each>
        </View>
      </Submenu>
      <MenuItem
        destructive
        testID={`leftdock-group-delete-${blockId}`}
        onSelect={() =>
          activeDialog.set({ kind: "deleteDockGroup", blockId, label: label(), count: count() })
        }
        hoverStyle={{ backgroundColor: tokens().dangerSoft }}
        style={dockCtxRowStyle()}
      >
        <SvgIcon name="trash" size={15} color={tokens().danger} />
        <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>{t("Delete Group")}</Text>
      </MenuItem>
      <MenuSeparator
        style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
      />
    </>
  );

  /**
   * A free-group row: single click selects, double click opens (enters a
   * folder, opens a file, launches a program), right click → Remove; drag
   * vertically to reorder (the group then keeps the manual order).
   */
  const FreeItemRow = (props: {
    blockId: string;
    order: () => string[];
    id: string;
    testID: string;
    label: () => string;
    path: () => string;
    kind: () => "file" | "folder" | "app";
    icon: () => JSX.Element;
    trailing?: () => string;
    onReveal?: () => void;
  }) => {
    const key = `${props.blockId}/${props.id}`;
    const selected = () => dockSelectedItem() === key;
    const dragging = () => itemDrag()?.id === props.id && itemDrag()?.blockId === props.blockId;
    const shiftTarget = () => {
      const d = itemDrag();
      if (!d || d.blockId !== props.blockId || !itemSnapshot) return 0;
      return dockBlockShiftTarget(itemSnapshot.order, itemSnapshot.boxes, d.id, d.slot, props.id);
    };
    const shiftY = createAnimatedValue(0);
    let lastShift = 0;
    effect(() => {
      const next = shiftTarget();
      if (!itemDrag()) {
        if (lastShift !== 0) {
          lastShift = 0;
          shiftY.set(0);
        }
        return;
      }
      if (next !== lastShift) {
        lastShift = next;
        void shiftY.timing(next, { duration: DOCK_BLOCK_SLIDE_MS, easing: Easing.out(Easing.cubic) });
      }
    });
    const open = () => {
      const p = props.path();
      if (props.kind() === "folder") navigatePane(activePaneId(), p);
      else launchAppShortcut(p, props.label());
    };
    const pan = PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_e: unknown, g: { dx: number; dy: number }) =>
        Math.abs(g.dy) >= DOCK_DRAG_THRESHOLD_PX && Math.abs(g.dy) >= Math.abs(g.dx),
      onPanResponderGrant: (_e: unknown, g: { dy: number }) => {
        clearActiveTooltip();
        trackItemDrag(props.blockId, props.order(), props.id, g.dy);
      },
      onPanResponderMove: (_e: unknown, g: { dy: number }) =>
        trackItemDrag(props.blockId, props.order(), props.id, g.dy),
      onPanResponderRelease: () => finishItemDrag(true),
      onPanResponderTerminate: () => finishItemDrag(false),
    }).panHandlers;
    return (
      <ContextMenu
        popupStyle={dockCtxPopupStyle()}
        trigger={
          <View
            testID={props.testID}
            {...pan}
            accessibilityValue={{
              text: dragging() ? "dragging" : selected() ? "selected" : shiftTarget() !== 0 ? `shift:${shiftTarget()}` : "idle",
            }}
            onLayout={(e) => {
              let m = itemBoxes.get(props.blockId);
              if (!m) {
                m = new Map();
                itemBoxes.set(props.blockId, m);
              }
              m.set(props.id, { y: e.bounds.origin.y, h: e.bounds.size.height });
            }}
            onPress={(e: { clickCount?: number }) => {
              clearActiveTooltip();
              if (itemDrag() !== null || itemDragJustEnded) return;
              dockSelectedItem.set(key);
              if ((e?.clickCount ?? 1) >= 2) open();
            }}
            role="button"
            tooltip={tip(tf("{path} · double-click to open", { path: props.path() }))}
            hoverStyle={{ backgroundColor: selected() ? tokens().sel : tokens().hover }}
            style={{
              height: 28,
              borderRadius: uiRadius(5),
              flexDirection: "row",
              alignItems: "center",
              paddingLeft: 6,
              paddingRight: DOCK_ROW_PAD_X,
              gap: 8,
              cursor: "pointer",
              backgroundColor: selected() ? tokens().sel : "transparent",
              zIndex: dragging() ? 10 : 0,
              opacity: dragging() ? 0.85 : 1,
              transform: [{ translateY: dragging() ? itemDrag()!.dy : shiftY }],
            }}
          >
            {props.icon()}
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
              {props.label()}
            </Text>
            <If when={props.trailing?.()}>
              <Text
                testID={`${props.testID}-size`}
                style={{ flexShrink: 0, color: tokens().faint, fontFamily: FONT_MONO, fontSize: 11 }}
              >
                {props.trailing?.() ?? ""}
              </Text>
            </If>
          </View>
        }
      >
        <MenuItem
          testID={`${props.testID}-open`}
          onSelect={open}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="open" size={15} color={tokens().accent} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12, fontWeight: 600 }}>
            {props.kind() === "folder" ? t("Open in Active Pane") : props.kind() === "app" ? t("Launch") : t("Open")}
          </Text>
        </MenuItem>
        <If when={props.kind() === "folder"}>
          <MenuItem
            onSelect={() => openPathInOtherPane(props.path())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={dockCtxRowStyle()}
          >
            <SvgIcon name="splitRight" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Open in Other Pane")}</Text>
          </MenuItem>
        </If>
        <If when={Boolean(props.onReveal)}>
          <MenuItem
            onSelect={() => props.onReveal?.()}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={dockCtxRowStyle()}
          >
            <SvgIcon name="folder" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Reveal in Active Pane")}</Text>
          </MenuItem>
        </If>
        <If when={props.kind() === "file"}>
          <MenuItem
            onSelect={() => {
              props.onReveal?.();
              quickLookOpen.set(true);
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={dockCtxRowStyle()}
          >
            <SvgIcon name="quickLook" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Quick Look")}</Text>
          </MenuItem>
        </If>
        <MenuItem
          onSelect={() => copyTextToClipboard(props.path(), "Copied path")}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Copy Path")}</Text>
        </MenuItem>
        <MenuSeparator
          style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
        />
        <MenuItem
          destructive
          testID={`${props.testID}-remove`}
          onSelect={() => removeDockItem(props.blockId, props.id)}
          hoverStyle={{ backgroundColor: tokens().dangerSoft }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="close" size={15} color={tokens().danger} />
          <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>{t("Remove from Group")}</Text>
        </MenuItem>
      </ContextMenu>
    );
  };

  const renderFileGroup = (gid: string) => {
    const grp = () => fileGroup(gid)!;
    const blockId = `file:${gid}`;
    const items = () => sortDockItems(grp().items, grp().sort);
    return (
      <If when={Boolean(fileGroup(gid))}>
                <RailSection
                  label={grp().label.toUpperCase()}
                  drag={dragApi}
                  collapseKey={blockId}
                  onStartRename={() => startInlineGroupRename(blockId, grp().label)}
                  icon={grp().icon ?? (gid === "fg-pinned" ? "pin" : "fileText")}
                  iconColor={() =>
                    grp().color ?? (gid === "fg-pinned" ? customSectionColor("pinned") ?? tokens().amber : tokens().accent)
                  }
                  {...(gid === "fg-pinned"
                    ? {
                        // The former PINNED block keeps its ids and its "pin current folder" button.
                        sectionTestID: "leftdock-pinned-section",
                        headerTestID: "leftdock-pinned-header",
                        bodyTestID: "leftdock-pinned-body",
                        iconTestID: "leftdock-pinned-icon",
                        headerRight: (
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
                            <SvgIcon name="plusBare" size={12} color={grp().color ?? tokens().faint} />
                          </View>
                        ),
                      }
                    : {})}
                  count={() => grp().items.length}
                  customColor={() => grp().color}
                  onColorChange={(c) => setDockGroupColor("file", gid, c)}
                  menuExtra={freeGroupMenu(
                    blockId,
                    () => grp().label,
                    () => grp().items.length,
                    () => grp().sort === "manual",
                  )}
                >
                  <Each of={items()} key={(item) => item.id}>
                    {(item) => (
                      <FreeItemRow
                        blockId={blockId}
                        order={() => items().map((x) => x.id)}
                        id={item().id}
                        testID={`leftdock-file-${item().id}`}
                        label={() => item().label}
                        path={() => dockItemPath(item())}
                        kind={() => item().kind ?? "file"}
                        trailing={() => (item().kind === "folder" ? "" : item().sizeLabel)}
                        onReveal={
                          item().kind === "folder"
                            ? undefined
                            : () => {
                                const p = dockItemPath(item());
                                const cut = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
                                const dir = cut > 0 ? p.slice(0, cut) : item().dirPath;
                                navigatePane(activePaneId(), /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir);
                                selectEntry(activePaneId(), item().label);
                              }
                        }
                        icon={() =>
                          item().kind === "folder" ? (
                            <ShellIcon
                              path={dockItemPath(item())}
                              isDir={true}
                              size={16}
                              fallbackIcon="folder"
                              fallbackColor={tokens().muted}
                            />
                          ) : (
                            <EntryIcon
                              kind="file"
                              extCategory={item().extCategory}
                              tag={item().tag}
                              fullPath={dockItemPath(item())}
                              size={16}
                              tokens={tokens()}
                            />
                          )
                        }
                      />
                    )}
                  </Each>
                </RailSection>
      </If>
    );
  };

  const renderAppGroup = (gid: string) => {
    const grp = () => appGroup(gid)!;
    const blockId = `apps:${gid}`;
    const items = () => sortDockItems(grp().items, grp().sort);
    return (
      <If when={Boolean(appGroup(gid))}>
        <RailSection
          label={grp().label.toUpperCase()}
          drag={dragApi}
          collapseKey={blockId}
          onStartRename={() => startInlineGroupRename(blockId, grp().label)}
          icon={grp().icon ?? "terminal"}
          iconColor={() => grp().color ?? tokens().accent}
          count={() => grp().items.length}
          customColor={() => grp().color}
          onColorChange={(c) => setDockGroupColor("apps", gid, c)}
          menuExtra={freeGroupMenu(
            blockId,
            () => grp().label,
            () => grp().items.length,
            () => grp().sort === "manual",
          )}
        >
          <Each of={items()} key={(app) => app.id}>
            {(app) => (
              <FreeItemRow
                blockId={blockId}
                order={() => items().map((x) => x.id)}
                id={app().id}
                testID={`leftdock-app-${app().id}`}
                label={() => app().label}
                path={() => app().target}
                kind={() => (app().isDir ? "folder" : "app")}
                icon={() => (
                  <ShellIcon
                    path={app().target}
                    isDir={Boolean(app().isDir)}
                    size={16}
                    fallbackIcon={app().isDir ? "folder" : app().icon}
                    fallbackColor={tokens().muted}
                  />
                )}
              />
            )}
          </Each>
        </RailSection>
      </If>
    );
  };

  const renderBlock = (id: string) => {
    if (id === "locations") return renderLocations();
    if (id === "drives") return renderDrives();
    if (id === "removable") return renderRemovable();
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
              /** Make-room offset while another block is dragged (plan 2026-12-04). */
              const shiftTarget = () => {
                const d = drag();
                if (!d || !dragSnapshot) return 0;
                return dockBlockShiftTarget(
                  dragSnapshot.order,
                  dragSnapshot.boxes,
                  d.id,
                  d.slot,
                  id(),
                );
              };
              const shiftY = createAnimatedValue(0);
              let lastShift = 0;
              effect(() => {
                const d = drag();
                const next = shiftTarget();
                if (!d) {
                  // Drop or cancel: the committed order already lays the block
                  // out where it slid to, so snapping back to 0 is seamless.
                  if (lastShift !== 0) {
                    lastShift = 0;
                    shiftY.set(0);
                  }
                  return;
                }
                if (next !== lastShift) {
                  lastShift = next;
                  // `timing` applies the value at once under reduce-motion.
                  void shiftY.timing(next, {
                    duration: DOCK_BLOCK_SLIDE_MS,
                    easing: Easing.out(Easing.cubic),
                  });
                }
              });
              return (
                <View
                  testID={`leftdock-block-${id()}`}
                  accessibilityValue={{
                    text: dragging() ? "dragging" : shiftTarget() !== 0 ? `shift:${shiftTarget()}` : "idle",
                  }}
                  onLayout={(e) =>
                    blockBoxes.set(id(), { y: e.bounds.origin.y, h: e.bounds.size.height })
                  }
                  style={{
                    position: "relative",
                    width: "100%",
                    zIndex: dragging() ? 10 : 0,
                    opacity: dragging() ? 0.85 : 1,
                    transform: [{ translateY: dragging() ? drag()!.dy : shiftY }],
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
