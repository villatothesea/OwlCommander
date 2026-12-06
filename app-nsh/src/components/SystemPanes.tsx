// In-pane system modules (decisions 0062 / 0064): pane mode switcher, Task
// Manager (Tree / List) and Disk Scanner (Tree / Treemap / Split, $MFT). Every write (treemap recycle/delete) goes through
// `deleteDiskScanNode` -> `backend.deleteItems` -> `ops.delete` (dispatcher).
import { computed, createAnimatedValue, Easing, effect, List, Scroll, signal, Text, View } from "nsh";
import { ContextMenu, Input, Menu, MenuItem, MenuSeparator } from "nsh/base";
import type { DiskScanNodeDto, DiskScanResultDto, ProcessDto } from "../backend";
import type { DriveItem } from "../mockFs";
import { ShellIcon, SvgIcon, type IconName } from "../icons";
import { mixHex } from "../theme";
import { t, tf } from "../lang";
import {
  aggregateProcessTree,
  buildProcessTree,
  filterSortProcesses,
  processChildren,
  processDir,
  processParentPids,
  processTreeRows,
  rankProcessColumns,
  type ProcessMetric,
  type ProcessRow,
  type ProcessSortKey,
} from "../processTree";
import {
  activeMonoFont,
  activePaneId,
  activeSansFont,
  cardSurfaceStyle,
  DOCK_CARD_INSET,
  cancelDiskScan,
  cancelEndTask,
  cancelRelaunchElevated,
  colorMode,
  copyTextToClipboard,
  confirmEndTask,
  confirmRelaunchElevated,
  defaultDiskScanRoot,
  deleteDiskScanNode,
  diskScans,
  diskScanTimingLine,
  drillDiskScan,
  expandDiskScanNode,
  drillUpDiskScan,
  driveRootOf,
  drives,
  elevateForMftScan,
  elevationBusy,
  elevationStatus,
  findDiskScanNode,
  openDiskScanNodeInFiles,
  paneViewMode,
  pendingEndTask,
  pendingEndTree,
  pendingRelaunchElevated,
  processDescendantCount,
  processesLoading,
  processList,
  refreshProcesses,
  requestEndTask,
  revealProcessLocation,
  selectTaskProcess,
  setPaneViewMode,
  addPaneRelative,
  closePane,
  currentPath,
  equalizePanes,
  getPaneState,
  MAX_PANES,
  paneCount,
  PANE_VIEW_MODES,
  startDiskScan,
  taskSelectedPids,
  tokens,
  uiRadius,
  type PaneViewMode,
} from "../state";
import { tip } from "./Tip";

// --- Shared bits -----------------------------------------------------------

const MODE_META: Record<PaneViewMode, { label: string; icon: IconName }> = {
  files: { label: "Files", icon: "folder" },
  tasks: { label: "Task Manager", icon: "monitor" },
  diskscan: { label: "Disk Scanner", icon: "scan" },
};

function SmallBtn(props: {
  testID?: string;
  label: string;
  tooltip: string;
  danger?: boolean;
  primary?: boolean;
  disabled?: () => boolean;
  onPress: () => void;
}) {
  const disabled = () => props.disabled?.() ?? false;
  return (
    <View
      testID={props.testID}
      role="button"
      tooltip={tip(props.tooltip)}
      onPress={() => {
        if (!disabled()) props.onPress();
      }}
      hoverStyle={{ backgroundColor: props.primary || props.danger ? undefined : tokens().hover }}
      style={{
        height: 24,
        borderRadius: uiRadius(5),
        paddingLeft: 8,
        paddingRight: 8,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: props.danger
          ? tokens().danger
          : props.primary
            ? tokens().primaryBtn
            : tokens().borderStrong,
        backgroundColor: props.danger
          ? tokens().dangerSoft
          : props.primary
            ? tokens().primaryBtn
            : tokens().raised,
        opacity: disabled() ? 0.45 : 1,
        cursor: disabled() ? "default" : "pointer",
        flexShrink: 0,
      }}
    >
      <Text
        style={{
          color: props.danger
            ? tokens().danger
            : props.primary
              ? tokens().primaryBtnFg
              : tokens().text,
          fontFamily: activeSansFont(),
          fontSize: 11,
          fontWeight: props.primary || props.danger ? 600 : 400,
          textAlignVertical: "center",
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

/**
 * Toolbar button of the single-row module toolbars: icon + label, or a
 * 24px icon-only button (label moves into the tooltip) when `compact`.
 */
function ToolBtn(props: {
  testID?: string;
  icon: IconName;
  label: string;
  tooltip: string;
  danger?: boolean;
  primary?: boolean;
  disabled?: () => boolean;
  compact?: () => boolean;
  onPress: () => void;
}) {
  const disabled = () => props.disabled?.() ?? false;
  const compact = () => props.compact?.() ?? false;
  const fg = () =>
    props.danger ? tokens().danger : props.primary ? tokens().primaryBtnFg : tokens().iconFg;
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityValue={{ text: compact() ? "icon" : "label" }}
      tooltip={tip(compact() ? `${props.label} — ${props.tooltip}` : props.tooltip)}
      onPress={() => {
        if (!disabled()) props.onPress();
      }}
      hoverStyle={{
        backgroundColor: props.primary
          ? undefined
          : props.danger
            ? tokens().dangerSoft
            : tokens().hover,
      }}
      style={{
        height: 24,
        minWidth: 24,
        borderRadius: uiRadius(5),
        paddingLeft: compact() ? 0 : 7,
        paddingRight: compact() ? 0 : 8,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        borderWidth: props.primary ? 1 : 0,
        borderColor: props.primary ? tokens().primaryBtn : "transparent",
        backgroundColor: props.primary ? tokens().primaryBtn : "transparent",
        opacity: disabled() ? 0.4 : 1,
        cursor: disabled() ? "default" : "pointer",
        flexShrink: 0,
      }}
    >
      <SvgIcon name={props.icon} size={16} color={fg()} />
      <If when={!compact()}>
        <Text
          style={{
            color: props.danger ? tokens().danger : props.primary ? tokens().primaryBtnFg : tokens().text,
            fontFamily: activeSansFont(),
            fontSize: 11,
            fontWeight: props.primary || props.danger ? 600 : 400,
            textAlignVertical: "center",
          }}
        >
          {props.label}
        </Text>
      </If>
    </View>
  );
}

/** 1px vertical divider between toolbar groups. */
function ToolSep() {
  return <View style={{ width: 1, height: 16, backgroundColor: tokens().border, flexShrink: 0 }} />;
}

/** Inline confirmation strip that takes over a module toolbar row. */
function ToolbarConfirm(props: {
  testID: string;
  textTestID?: string;
  tone: "danger" | "accent";
  text: string;
  children: unknown;
}) {
  return (
    <View
      testID={props.testID}
      style={{ flex: 1, minWidth: 0, height: 28, flexDirection: "row", alignItems: "center", gap: 8 }}
    >
      <SvgIcon
        name="alert"
        size={16}
        color={props.tone === "danger" ? tokens().danger : tokens().accent}
      />
      <Text
        testID={props.textTestID}
        style={{
          flex: 1,
          minWidth: 0,
          numberOfLines: 1,
          color: tokens().text,
          fontFamily: activeSansFont(),
          fontSize: 12,
        }}
      >
        {props.text}
      </Text>
      {props.children as never}
    </View>
  );
}

/** Pathbar trigger (Files mode): pick Files / Task Manager / Disk Scanner. */
export function PaneModeMenu(props: { paneId: () => string }) {
  return (
    <View style={{ height: 24, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <Menu
        placement="bottom"
        align="end"
        offset={4}
        popupStyle={{
          width: 196,
          padding: 4,
          gap: 2,
          borderRadius: uiRadius(5),
          backgroundColor: tokens().raised,
          borderWidth: 1,
          borderColor: tokens().borderStrong,
        }}
        trigger={
          <View
            testID={`pane-mode-${props.paneId()}`}
            role="button"
            accessibilityLabel={`Pane mode ${props.paneId()}`}
            tooltip={tip(t("Switch pane: Files, Task Manager, Disk Scanner"))}
            hoverStyle={{ backgroundColor: tokens().hoverStrong }}
            style={{
              width: 26,
              height: 24,
              borderRadius: uiRadius(5),
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <SvgIcon name="monitor" size={15} color={tokens().iconFg} />
          </View>
        }
      >
        {(["files", "tasks", "diskscan"] as const).map((mode) => (
          <MenuItem
            testID={`pane-mode-item-${mode}-${props.paneId()}`}
            onSelect={() => setPaneViewMode(props.paneId(), mode)}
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
            <SvgIcon name={MODE_META[mode].icon} size={14} color={tokens().iconFg} />
            <Text style={{ color: tokens().text, fontFamily: activeSansFont(), fontSize: 12 }}>
              {t(MODE_META[mode].label)}
            </Text>
          </MenuItem>
        ))}
      </Menu>
    </View>
  );
}

/** Segmented Files | Task Manager | Disk Scanner switcher for system views. */
function ModeSegments(props: { paneId: () => string }) {
  return (
    <View
      style={{
        height: 24,
        flexDirection: "row",
        borderRadius: uiRadius(5),
        borderWidth: 1,
        borderColor: tokens().borderStrong,
        overflow: "hidden",
        flexShrink: 0,
      }}
    >
      {(["files", "tasks", "diskscan"] as const).map((mode) => {
        const active = () => paneViewMode(props.paneId()) === mode;
        return (
          <View
            testID={`pane-mode-seg-${mode}-${props.paneId()}`}
            role="button"
            accessibilityValue={{ text: active() ? "active" : "inactive" }}
            tooltip={tip(t(MODE_META[mode].label))}
            onPress={() => setPaneViewMode(props.paneId(), mode)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              height: 22,
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingLeft: 8,
              paddingRight: 8,
              backgroundColor: active() ? tokens().sel : "transparent",
              cursor: "pointer",
            }}
          >
            <SvgIcon
              name={MODE_META[mode].icon}
              size={13}
              color={active() ? tokens().accent : tokens().iconFg}
            />
            <Text
              style={{
                color: active() ? tokens().accent : tokens().text,
                fontFamily: activeSansFont(),
                fontSize: 11,
                fontWeight: active() ? 700 : 400,
                textAlignVertical: "center",
              }}
            >
              {t(MODE_META[mode].label)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** Pane body for non-Files modes. */
export function SystemPane(props: { paneId: () => string }) {
  const isActive = () => activePaneId() === props.paneId();
  return (
    <View
      testID={`system-pane-${props.paneId()}`}
      onPress={() => activePaneId.set(props.paneId())}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        backgroundColor: tokens().bg,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height: 36,
          flexShrink: 0,
          position: "relative",
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 8,
          paddingRight: 8,
          gap: 8,
          borderBottomWidth: 1,
          borderColor: tokens().border,
        }}
      >
        <If when={isActive()}>
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 0,
              height: 2,
              backgroundColor: tokens().accent,
              pointerEvents: "none",
            }}
          />
        </If>
        <ModeSegments paneId={props.paneId} />
        <SystemPaneMenu paneId={props.paneId} />
      </View>
      <If
        when={paneViewMode(props.paneId()) === "tasks"}
        else={<DiskScanView paneId={props.paneId} />}
      >
        <TaskManagerView paneId={props.paneId} />
      </If>
    </View>
  );
}

// --- Pane context menu (roadmap v0.2.02 item 5) ----------------------------

function paneMenuItemStyle() {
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

/**
 * The right-click pane menu of a Task Manager / Disk Scanner pane: switch the
 * pane's module, split it, or close it — the same pane actions Files panes
 * offer on their blank area. The trigger is the free space of the header.
 */
function SystemPaneMenu(props: { paneId: () => string }) {
  const path = () => currentPath(getPaneState(props.paneId()));
  const sep = () => (
    <MenuSeparator
      style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
    />
  );
  return (
    <ContextMenu
      popupStyle={{
        width: 220,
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
          testID={`system-pane-menu-trigger-${props.paneId()}`}
          style={{ flex: 1, alignSelf: "stretch", minWidth: 8 }}
        />
      }
    >
      <Each of={PANE_VIEW_MODES} key={(m) => m}>
        {(mode) => (
          <MenuItem
            testID={`system-pane-menu-mode-${mode()}-${props.paneId()}`}
            disabled={paneViewMode(props.paneId()) === mode()}
            onSelect={() => setPaneViewMode(props.paneId(), mode())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={paneMenuItemStyle()}
          >
            <SvgIcon name={MODE_META[mode()].icon} size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t(MODE_META[mode()].label)}
            </Text>
          </MenuItem>
        )}
      </Each>
      {sep()}
      <MenuItem
        testID={`system-pane-menu-split-right-${props.paneId()}`}
        disabled={paneCount() >= MAX_PANES}
        onSelect={() => addPaneRelative("right", path(), props.paneId())}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={paneMenuItemStyle()}
      >
        <SvgIcon name="splitRight" size={15} color={tokens().blue} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Right")}</Text>
      </MenuItem>
      <MenuItem
        disabled={paneCount() >= MAX_PANES}
        onSelect={() => addPaneRelative("down", path(), props.paneId())}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={paneMenuItemStyle()}
      >
        <SvgIcon name="splitDown" size={15} color={tokens().blue} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Below")}</Text>
      </MenuItem>
      <MenuItem
        onSelect={equalizePanes}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={paneMenuItemStyle()}
      >
        <SvgIcon name="layoutEqualize" size={15} color={tokens().iconFg} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Equalize Panes")}</Text>
      </MenuItem>
      {sep()}
      <MenuItem
        testID={`system-pane-menu-close-${props.paneId()}`}
        disabled={paneCount() <= 1}
        destructive
        onSelect={() => closePane(props.paneId())}
        hoverStyle={{ backgroundColor: tokens().dangerSoft }}
        style={paneMenuItemStyle()}
      >
        <SvgIcon name="paneClose" size={15} color={tokens().danger} />
        <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>{t("Close Pane")}</Text>
      </MenuItem>
    </ContextMenu>
  );
}

// --- Task Manager ----------------------------------------------------------

export { filterSortProcesses, type ProcessSortKey } from "../processTree";

/** `1536` → `1.5 KB` (binary units, one decimal from KB up). */
export function fmtBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(2)} TB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

export type ProcCol = {
  key: ProcessSortKey;
  label: string;
  width?: number;
  flex?: number;
  metric?: ProcessMetric;
};

/**
 * Task Manager columns. `Process` and `Directory` share the remaining width
 * (basis 0, clipped) so tree indentation stays inside the `Process` cell;
 * `PID` .. `Threads` are fixed, non-shrinking and right-aligned in both the
 * header and the rows, so digits line up at every depth and pane width.
 */
export const PROC_COLS: ProcCol[] = [
  { key: "name", label: "Process", flex: 1.2 },
  { key: "pid", label: "PID", width: 56 },
  { key: "cpu", label: "CPU %", width: 58, metric: "cpu" },
  { key: "mem", label: "Working Set", width: 84, metric: "mem" },
  { key: "private", label: "Private", width: 84, metric: "private" },
  { key: "threads", label: "Threads", width: 58, metric: "threads" },
  { key: "dir", label: "Directory", flex: 1 },
];

const TREE_INDENT = 14;
/** Breathing room between the right-aligned `Threads` and left-aligned paths. */
const DIR_GAP = 10;
const PROC_ROW_HEIGHT = 26;
/** Task Manager toolbar width at which action buttons show their labels. */
const TASK_TOOLBAR_FULL_W = 900;
/** Compact filter box (the toolbar also carries the selection actions). */
const TASK_FILTER_W = 180;

/** Shared cell box of a Task Manager column (header and rows). */
export function procColBox(col: ProcCol) {
  if (col.width !== undefined) {
    return {
      width: col.width,
      flexGrow: 0,
      flexShrink: 0,
      justifyContent: "flex-end" as const,
    };
  }
  return {
    flexGrow: col.flex ?? 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    overflow: "hidden" as const,
    justifyContent: "flex-start" as const,
    paddingLeft: col.key === "dir" ? DIR_GAP : 0,
  };
}

const procCol = (key: ProcessSortKey) => PROC_COLS.find((c) => c.key === key)!;

export type ProcessViewMode = "tree" | "list";

function Segments<T extends string>(props: {
  testPrefix: string;
  value: () => T;
  options: { value: T; label: string; icon?: IconName; tooltip: string }[];
  onChange: (v: T) => void;
  /** Hide labels of options that have an icon (label moves into the tooltip). */
  iconOnly?: () => boolean;
}) {
  const iconOnly = () => props.iconOnly?.() ?? false;
  return (
    <View
      style={{
        height: 24,
        flexDirection: "row",
        borderRadius: uiRadius(5),
        borderWidth: 1,
        borderColor: tokens().borderStrong,
        overflow: "hidden",
        flexShrink: 0,
      }}
    >
      {props.options.map((o) => {
        const active = () => props.value() === o.value;
        return (
          <View
            testID={`${props.testPrefix}-${o.value}`}
            role="button"
            accessibilityValue={{ text: active() ? "active" : "inactive" }}
            accessibilityLabel={o.label}
            tooltip={tip(iconOnly() && o.icon ? `${o.label} — ${o.tooltip}` : o.tooltip)}
            onPress={() => props.onChange(o.value)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              height: 22,
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingLeft: 7,
              paddingRight: 7,
              backgroundColor: active() ? tokens().sel : "transparent",
              cursor: "pointer",
            }}
          >
            <If when={Boolean(o.icon)}>
              <SvgIcon
                name={o.icon ?? "list"}
                size={16}
                color={active() ? tokens().accent : tokens().iconFg}
              />
            </If>
            <If when={!(iconOnly() && o.icon)}>
              <Text
                style={{
                  color: active() ? tokens().accent : tokens().text,
                  fontFamily: activeSansFont(),
                  fontSize: 11,
                  fontWeight: active() ? 700 : 400,
                  textAlignVertical: "center",
                }}
              >
                {o.label}
              </Text>
            </If>
          </View>
        );
      })}
    </View>
  );
}

function TaskManagerView(props: { paneId: () => string }) {
  const filter = signal("");
  const viewMode = signal<ProcessViewMode>("tree");
  const sortKey = signal<ProcessSortKey>("cpu");
  const sortDesc = signal(true);
  // Selection lives in state so the Inspector can show the process (ADR 0066).
  const selectedPid = () => taskSelectedPids()[props.paneId()] ?? null;
  const selectPid = (pid: number | null) => selectTaskProcess(props.paneId(), pid);
  const collapsed = signal<Set<number>>(new Set());
  const barW = signal(0);
  /** Below this toolbar width the action buttons go icon-only. */
  const compact = () => barW() > 0 && barW() < TASK_TOOLBAR_FULL_W;
  const parentPids = computed(() => processParentPids(processList()));
  const allCollapsed = () => {
    const c = collapsed();
    return parentPids().length > 0 && parentPids().every((pid) => c.has(pid));
  };
  // Memoized: every row cell reads `ranks()`, so these must not recompute
  // per read (466 rows × 4 metrics used to rebuild the tree ~1 900 times).
  const rows = computed((): ProcessRow[] => {
    if (viewMode() === "tree") {
      return processTreeRows(processList(), filter(), sortKey(), sortDesc(), collapsed());
    }
    return filterSortProcesses(processList(), filter(), sortKey(), sortDesc()).map((p) => ({
      p,
      depth: 0,
      hasChildren: false,
      expanded: false,
      agg: {
        cpu: p.cpuPercent,
        mem: p.workingSetBytes,
        private: p.privateBytes ?? 0,
        threads: p.threads,
      },
    }));
  });
  const matchCount = computed(() => filterSortProcesses(processList(), filter(), "pid", false).length);
  const ranks = computed(() => rankProcessColumns(rows()));
  const selected = () => processList().find((p) => p.pid === selectedPid()) ?? null;
  const selectedKids = () => {
    const p = selected();
    return p ? processDescendantCount(p.pid) : 0;
  };
  const toggle = (pid: number) =>
    collapsed.update((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  const cell = { fontFamily: activeSansFont(), fontSize: 12, color: tokens().text } as const;
  const num = { ...cell, textAlign: "right" as const, fontFamily: activeMonoFont(), fontSize: 11 };
  const metricText = (r: ProcessRow, m: ProcessMetric): string => {
    switch (m) {
      case "cpu":
        return `${r.agg.cpu.toFixed(1)}%`;
      case "mem":
        return fmtBytes(r.agg.mem);
      case "private":
        return r.agg.private > 0 || r.p.privateBytes !== null ? fmtBytes(r.agg.private) : "—";
      default:
        return String(r.agg.threads);
    }
  };

  return (
    <View testID={`task-manager-${props.paneId()}`} style={{ flex: 1, minHeight: 0 }}>
      {/* One toolbar row (ADR 0066): view, fold, filter, count | selection path + actions.
          End Task / End Process Tree confirmation takes over the same row. */}
      <View
        testID={`task-toolbar-${props.paneId()}`}
        onLayout={(e) => barW.set(Math.round(e.bounds.size.width))}
        style={{
          height: 36,
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingLeft: 8,
          paddingRight: 8,
          borderBottomWidth: 1,
          borderColor: pendingEndTask() ? tokens().danger : tokens().border,
          backgroundColor: pendingEndTask() ? tokens().dangerSoft : "transparent",
        }}
      >
        <If
          when={pendingEndTask() !== null}
          else={
            <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Segments<ProcessViewMode>
                testPrefix={`task-view-${props.paneId()}`}
                value={viewMode}
                onChange={(v) => viewMode.set(v)}
                iconOnly={compact}
                options={[
                  { value: "tree", label: t("Tree"), icon: "folderTree", tooltip: t("Parent / child process tree with subtree totals") },
                  { value: "list", label: t("List"), icon: "list", tooltip: t("Flat process list") },
                ]}
              />
              <If when={viewMode() === "tree"}>
                <ToolBtn
                  testID={`task-collapse-all-${props.paneId()}`}
                  icon={allCollapsed() ? "chevronRight" : "chevronDown"}
                  label={allCollapsed() ? t("Expand All") : t("Collapse All")}
                  tooltip={allCollapsed() ? t("Expand every process tree") : t("Collapse every process tree")}
                  compact={() => true}
                  disabled={() => parentPids().length === 0}
                  onPress={() => collapsed.set(allCollapsed() ? new Set() : new Set(parentPids()))}
                />
              </If>
              <View
                testID={`task-filter-box-${props.paneId()}`}
                style={{
                  width: TASK_FILTER_W,
                  flexShrink: 1,
                  minWidth: 90,
                  height: 24,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingLeft: 7,
                  paddingRight: 7,
                  borderRadius: uiRadius(5),
                  borderWidth: 1,
                  borderColor: tokens().borderStrong,
                  backgroundColor: tokens().surface,
                }}
              >
                <SvgIcon name="filter" size={16} color={tokens().iconFg} />
                <Input
                  testID={`task-filter-${props.paneId()}`}
                  value={filter()}
                  placeholder={t("Filter processes")}
                  onChange={(e) => filter.set(e.value)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 20,
                    color: tokens().text,
                    placeholderColor: tokens().faint,
                    fontFamily: activeSansFont(),
                    fontSize: 12,
                    backgroundColor: "transparent",
                  }}
                />
              </View>
              <Text
                testID={`task-count-${props.paneId()}`}
                style={{ flexShrink: 0, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11 }}
              >
                {tf("{n} processes", { n: matchCount() })}
              </Text>
              <ToolSep />
              <Text
                testID={`task-selected-path-${props.paneId()}`}
                tooltip={tip(selected()?.exePath ?? "")}
                style={{
                  flex: 1,
                  minWidth: 0,
                  numberOfLines: 1,
                  color: selected() ? tokens().text : tokens().faint,
                  fontFamily: activeMonoFont(),
                  fontSize: 11,
                }}
              >
                {selected()?.exePath ?? (selected() ? t("Path unavailable (access denied)") : t("Select a process"))}
              </Text>
              <ToolBtn
                testID={`task-reveal-${props.paneId()}`}
                icon="open"
                label={t("Reveal Exe Location")}
                tooltip={t("Open the executable's folder in this pane")}
                compact={compact}
                disabled={() => !selected()?.exeDir}
                onPress={() => {
                  const p = selected();
                  if (p) revealProcessLocation(props.paneId(), p);
                }}
              />
              <ToolBtn
                testID={`task-end-${props.paneId()}`}
                icon="close"
                danger
                label={t("End Task")}
                tooltip={t("End the selected process (asks for confirmation)")}
                compact={compact}
                disabled={() => !selected() || Boolean(selected()?.critical)}
                onPress={() => {
                  const p = selected();
                  if (p) requestEndTask(p);
                }}
              />
              <ToolBtn
                testID={`task-end-tree-${props.paneId()}`}
                icon="folderTree"
                danger
                label={t("End Process Tree")}
                tooltip={t("End the selected process and all of its child processes (asks for confirmation)")}
                compact={compact}
                disabled={() => !selected() || Boolean(selected()?.critical) || selectedKids() === 0}
                onPress={() => {
                  const p = selected();
                  if (p) requestEndTask(p, true);
                }}
              />
              <ToolSep />
              <ToolBtn
                testID={`task-refresh-${props.paneId()}`}
                icon="refresh"
                label={processesLoading() ? t("Refreshing...") : t("Refresh")}
                tooltip={t("Refresh the process list")}
                compact={() => true}
                onPress={() => {
                  refreshProcesses().catch(() => {});
                }}
              />
            </View>
          }
        >
          <ToolbarConfirm
            testID="task-end-confirm"
            textTestID="task-end-confirm-text"
            tone="danger"
            text={
              pendingEndTree()
                ? tf("End {name} ({pid}) and its {n} child processes? Unsaved data in them will be lost.", {
                    name: pendingEndTask()?.name ?? "",
                    pid: pendingEndTask()?.pid ?? 0,
                    n: processDescendantCount(pendingEndTask()?.pid ?? 0),
                  })
                : tf("End {name} ({pid})? Unsaved data in it will be lost.", {
                    name: pendingEndTask()?.name ?? "",
                    pid: pendingEndTask()?.pid ?? 0,
                  })
            }
          >
            <SmallBtn
              testID="task-end-confirm-yes"
              danger
              label={pendingEndTree() ? t("End Process Tree") : t("End Task")}
              tooltip={t("Confirm ending this process")}
              onPress={() => {
                confirmEndTask().then((ok) => {
                  if (ok) selectPid(null);
                });
              }}
            />
            <SmallBtn
              testID="task-end-confirm-no"
              label={t("Cancel")}
              tooltip={t("Keep the process running")}
              onPress={cancelEndTask}
            />
          </ToolbarConfirm>
        </If>
      </View>

      {/* Sortable header */}
      <View
        style={{
          height: 26,
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 10,
          paddingRight: 10,
          gap: 8,
          backgroundColor: tokens().headerBg,
          borderBottomWidth: 1,
          borderColor: tokens().border,
        }}
      >
        {PROC_COLS.map((col) => (
          <View
            testID={`task-sort-${col.key}-${props.paneId()}`}
            role="button"
            accessibilityValue={{
              text: sortKey() === col.key ? (sortDesc() ? "desc" : "asc") : "none",
            }}
            onPress={() => {
              if (sortKey() === col.key) {
                sortDesc.update((d) => !d);
              } else {
                sortKey.set(col.key);
                sortDesc.set(col.key !== "name" && col.key !== "dir" && col.key !== "pid");
              }
            }}
            style={{
              ...procColBox(col),
              flexDirection: "row",
              alignItems: "center",
              cursor: "pointer",
            }}
          >
            <Text
              style={{
                numberOfLines: 1,
                flexShrink: 1,
                textAlign: col.width !== undefined ? "right" : "left",
                color: sortKey() === col.key ? tokens().accent : tokens().muted,
                fontFamily: activeSansFont(),
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              {`${sortKey() === col.key && col.width !== undefined ? (sortDesc() ? "▼ " : "▲ ") : ""}${t(col.label)}${sortKey() === col.key && col.width === undefined ? (sortDesc() ? " ▼" : " ▲") : ""}`}
            </Text>
          </View>
        ))}
      </View>

      <List
        testID={`task-list-${props.paneId()}`}
        each={rows()}
        keyExtractor={(r) => String(r.p.pid)}
        estimatedItemSize={PROC_ROW_HEIGHT}
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{ padding: 0, gap: 0 }}
      >
        {(r) => (
            <View
              testID={`task-row-${r().p.pid}`}
              role="button"
              accessibilityValue={{ text: `depth:${r().depth}` }}
              onPress={() => selectPid(r().p.pid)}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                height: PROC_ROW_HEIGHT,
                flexDirection: "row",
                alignItems: "center",
                paddingLeft: 10,
                paddingRight: 10,
                gap: 8,
                backgroundColor: selectedPid() === r().p.pid ? tokens().sel : "transparent",
                borderBottomWidth: 1,
                borderColor: tokens().gridLine,
                cursor: "pointer",
              }}
            >
              <View
                testID={`task-name-cell-${r().p.pid}`}
                style={{
                  ...procColBox(procCol("name")),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                {/* Indent as a clipped spacer child, not padding: padding
                    would count toward the flex size and widen deep rows. */}
                <View style={{ width: r().depth * TREE_INDENT, marginRight: -4, flexShrink: 0 }} />
                <If when={viewMode() === "tree"}>
                  <View
                    testID={`task-toggle-${r().p.pid}`}
                    role="button"
                    accessibilityValue={{
                      text: r().hasChildren ? (r().expanded ? "expanded" : "collapsed") : "leaf",
                    }}
                    onPress={() => {
                      if (r().hasChildren) toggle(r().p.pid);
                    }}
                    style={{
                      width: 16,
                      height: 16,
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      cursor: r().hasChildren ? "pointer" : "default",
                    }}
                  >
                    <If when={r().hasChildren}>
                      <SvgIcon
                        name={r().expanded ? "chevronDown" : "chevronRight"}
                        size={11}
                        color={tokens().iconFg}
                      />
                    </If>
                  </View>
                </If>
                <ShellIcon
                  testID={`task-icon-${r().p.pid}`}
                  path={r().p.exePath ?? ""}
                  isDir={false}
                  size={16}
                  fallbackIcon="monitor"
                  fallbackColor={tokens().iconFg}
                />
                <Text
                  style={{
                    ...cell,
                    flex: 1,
                    numberOfLines: 1,
                    color: r().p.critical ? tokens().muted : tokens().text,
                  }}
                >
                  {r().p.name}
                </Text>
              </View>
              <Text
                testID={`task-cell-pid-${r().p.pid}`}
                style={{ ...num, ...procColBox(procCol("pid")), numberOfLines: 1 }}
              >
                {String(r().p.pid)}
              </Text>
              {(["cpu", "mem", "private", "threads"] as const).map((m) => {
                const hot = () => ranks()[m].has(r().p.pid);
                return (
                  <Text
                    testID={`task-cell-${m}-${r().p.pid}`}
                    accessibilityValue={{ text: hot() ? "top" : "none" }}
                    style={{
                      ...num,
                      ...procColBox(procCol(m)),
                      numberOfLines: 1,
                      color: hot() ? tokens().accent : tokens().text,
                      fontWeight: hot() ? 700 : 400,
                    }}
                  >
                    {metricText(r(), m)}
                  </Text>
                );
              })}
              <Text
                testID={`task-cell-dir-${r().p.pid}`}
                style={{
                  ...cell,
                  ...procColBox(procCol("dir")),
                  numberOfLines: 1,
                  textAlign: "left",
                  color: tokens().muted,
                  fontFamily: activeMonoFont(),
                  fontSize: 11,
                }}
              >
                {processDir(r().p.exePath)}
              </Text>
            </View>
        )}
      </List>

    </View>
  );
}

// --- Process Inspector (PreviewPane) ---------------------------------------

/** "12:04:31" today, else "Nov 28 12:04". */
function fmtStarted(ms: number | null | undefined): string {
  if (typeof ms !== "number" || ms <= 0) return "—";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return time;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[d.getMonth()]} ${d.getDate()} ${time}`;
}

/** Inspector details of the process selected in the active Task Manager pane (ADR 0066). */
export function ProcessInspector(props: { process: () => ProcessDto }) {
  const p = () => props.process();
  const list = () => processList();
  const tree = computed(() => buildProcessTree(list()));
  const agg = () => aggregateProcessTree(list(), tree()).get(p().pid);
  const parent = () => {
    const ppid = tree().parentOf.get(p().pid);
    return ppid !== null && ppid !== undefined ? list().find((x) => x.pid === ppid) ?? null : null;
  };
  const kids = () => processChildren(list(), p().pid);
  const descendants = () => processDescendantCount(p().pid);
  const status = () =>
    p().critical ? t("Critical system process") : p().accessible ? t("Running") : t("Running (limited access)");
  const card = () => ({ ...cardSurfaceStyle(), width: "100%" as const, overflow: "hidden" as const });
  const stat = (label: string, value: string, testID: string, hot = false) => (
    <View
      testID={testID}
      style={{ flexBasis: "47%", flexGrow: 1, minWidth: 0, gap: 2, paddingTop: 6, paddingBottom: 6, paddingLeft: 10 }}
    >
      <Text style={{ color: tokens().muted, fontFamily: activeSansFont(), fontSize: 10, fontWeight: 700 }}>
        {label}
      </Text>
      <Text
        style={{
          numberOfLines: 1,
          color: hot ? tokens().accent : tokens().text,
          fontFamily: activeMonoFont(),
          fontSize: 13,
          fontWeight: 700,
        }}
      >
        {value}
      </Text>
    </View>
  );
  const rows = () => [
    { label: "PID", value: String(p().pid), mono: true },
    {
      label: "Parent",
      value: parent() ? `${parent()!.name} (${parent()!.pid})` : p().ppid ? `${t("Not running")} (${p().ppid})` : "—",
      mono: false,
    },
    { label: "Started", value: fmtStarted(p().startedMs), mono: true },
    { label: "Status", value: status(), mono: false },
    { label: "Access", value: p().accessible ? t("Full") : t("Limited (access denied)"), mono: false },
    { label: "Executable", value: p().exePath ?? t("Path unavailable (access denied)"), mono: true },
    { label: "Directory", value: processDir(p().exePath) || "—", mono: true },
  ];

  return (
    <View
      testID="process-inspector"
      accessibilityValue={{ text: String(p().pid) }}
      style={{
        flex: 1,
        minHeight: 0,
        paddingTop: 4,
        paddingLeft: DOCK_CARD_INSET.left,
        paddingRight: DOCK_CARD_INSET.right,
        paddingBottom: DOCK_CARD_INSET.bottom,
        backgroundColor: tokens().surface,
      }}
    >
      <Scroll style={{ flex: 1 }} contentStyle={{ padding: 0, paddingBottom: 2, gap: 4 }}>
        {/* Hero: native icon, name, PID / status */}
        <View testID="process-inspector-hero" style={{ ...card(), flexDirection: "row", alignItems: "center", gap: 10, padding: 10 }}>
          <ShellIcon
            path={p().exePath ?? ""}
            isDir={false}
            size={32}
            fallbackIcon="monitor"
            fallbackColor={tokens().iconFg}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text
              testID="process-inspector-name"
              style={{ numberOfLines: 1, color: tokens().text, fontFamily: activeSansFont(), fontSize: 13, fontWeight: 700 }}
            >
              {p().name}
            </Text>
            <Text style={{ numberOfLines: 1, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 12 }}>
              {`PID ${p().pid} · ${status()}`}
            </Text>
          </View>
        </View>

        {/* Live metrics (own) + subtree totals */}
        <View testID="process-inspector-metrics" style={{ ...card(), flexDirection: "row", flexWrap: "wrap", paddingTop: 2, paddingBottom: 2 }}>
          {stat(t("CPU %"), `${p().cpuPercent.toFixed(1)}%`, "process-inspector-cpu", p().cpuPercent >= 10)}
          {stat(t("Working Set"), fmtBytes(p().workingSetBytes), "process-inspector-mem")}
          {stat(t("Private Bytes"), p().privateBytes !== null && p().privateBytes !== undefined ? fmtBytes(p().privateBytes) : "—", "process-inspector-private")}
          {stat(t("Threads"), String(p().threads), "process-inspector-threads")}
        </View>
        <If when={descendants() > 0}>
          <View testID="process-inspector-tree" style={{ ...card(), flexDirection: "row", flexWrap: "wrap", paddingTop: 2, paddingBottom: 2 }}>
            {stat(t("Child processes"), String(descendants()), "process-inspector-descendants")}
            {stat(t("Tree CPU %"), `${(agg()?.cpu ?? p().cpuPercent).toFixed(1)}%`, "process-inspector-tree-cpu")}
            {stat(t("Tree Working Set"), fmtBytes(agg()?.mem ?? p().workingSetBytes), "process-inspector-tree-mem")}
            {stat(t("Tree Threads"), String(agg()?.threads ?? p().threads), "process-inspector-tree-threads")}
          </View>
        </If>

        {/* Direct children: click to inspect */}
        <If when={kids().length > 0}>
          <View testID="process-inspector-children" style={{ ...card(), paddingTop: 4, paddingBottom: 4 }}>
            <Text style={{ paddingLeft: 10, paddingBottom: 2, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 10, fontWeight: 700 }}>
              {t("CHILD PROCESSES")}
            </Text>
            <Each of={kids().slice(0, 12)} key={(k) => String(k.pid)}>
              {(k) => (
                <View
                  testID={`process-inspector-child-${k().pid}`}
                  role="button"
                  onPress={() => selectTaskProcess(activePaneId(), k().pid)}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{ height: 24, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 10, paddingRight: 10, cursor: "pointer" }}
                >
                  <ShellIcon path={k().exePath ?? ""} isDir={false} size={16} fallbackIcon="monitor" fallbackColor={tokens().iconFg} />
                  <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, color: tokens().text, fontFamily: activeSansFont(), fontSize: 12 }}>
                    {k().name}
                  </Text>
                  <Text style={{ color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 11 }}>{String(k().pid)}</Text>
                  <Text style={{ width: 64, textAlign: "right", color: tokens().text, fontFamily: activeMonoFont(), fontSize: 11 }}>
                    {fmtBytes(k().workingSetBytes)}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </Scroll>

      {/* Details table + actions, docked at the bottom like the file inspector */}
      <View testID="process-inspector-details" style={{ ...card(), flexShrink: 0, marginTop: 4 }}>
        {rows().map((row, idx) => (
          <View
            testID={`process-inspector-row-${row.label}`}
            style={{
              minHeight: 30,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingLeft: 12,
              paddingRight: 12,
              borderBottomWidth: 1,
              borderColor: tokens().gridLine,
            }}
          >
            <Text style={{ color: tokens().muted, fontFamily: activeSansFont(), fontSize: 12, fontWeight: 600, flexShrink: 0 }}>
              {t(row.label)}
            </Text>
            <Text
              tooltip={tip(row.value)}
              style={{
                numberOfLines: 1,
                flex: 1,
                color: tokens().text,
                fontFamily: row.mono ? activeMonoFont() : activeSansFont(),
                fontSize: 11,
                textAlign: "right",
              }}
            >
              {idx >= 0 ? row.value : ""}
            </Text>
          </View>
        ))}
        <View style={{ height: 36, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 8, paddingRight: 8 }}>
          <ToolBtn
            testID="process-inspector-reveal"
            icon="open"
            label={t("Reveal")}
            tooltip={t("Open the executable's folder in this pane")}
            disabled={() => !p().exeDir}
            onPress={() => revealProcessLocation(activePaneId(), p())}
          />
          <ToolBtn
            testID="process-inspector-copy"
            icon="copyPath"
            label={t("Copy Path")}
            tooltip={t("Copy the executable path")}
            disabled={() => !p().exePath}
            onPress={() => copyTextToClipboard(p().exePath ?? "", "Copied path")}
          />
          <View style={{ flex: 1 }} />
          <ToolBtn
            testID="process-inspector-end"
            icon="close"
            danger
            label={t("End Task")}
            tooltip={t("End the selected process (asks for confirmation)")}
            disabled={() => p().critical}
            onPress={() => requestEndTask(p())}
          />
        </View>
      </View>
    </View>
  );
}

// --- Treemap ---------------------------------------------------------------

export interface TreemapRect {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Squarified treemap of `sizes` into an integer-pixel `width`×`height` box.
 * Edges are rounded from shared float coordinates, so neighbouring tiles
 * never overlap or leave gaps. Zero sizes are omitted.
 */
export function layoutTreemap(sizes: number[], width: number, height: number): TreemapRect[] {
  const W = Math.max(0, Math.floor(width));
  const H = Math.max(0, Math.floor(height));
  const items = sizes
    .map((v, index) => ({ v: Math.max(0, v), index }))
    .filter((it) => it.v > 0)
    .sort((a, b) => b.v - a.v);
  const total = items.reduce((n, it) => n + it.v, 0);
  if (W === 0 || H === 0 || total <= 0) return [];
  const scale = (W * H) / total;
  const areas = items.map((it) => ({ a: it.v * scale, index: it.index }));
  const out: { index: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  let x = 0;
  let y = 0;
  let w = W;
  let h = H;
  const worst = (row: number[], side: number) => {
    const s = row.reduce((n, a) => n + a, 0);
    const max = Math.max(...row);
    const min = Math.min(...row);
    const s2 = s * s;
    const side2 = side * side;
    return Math.max((side2 * max) / s2, s2 / (side2 * min));
  };
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    const row: number[] = [areas[i].a];
    let j = i + 1;
    while (j < areas.length) {
      const next = [...row, areas[j].a];
      if (worst(next, side) > worst(row, side)) break;
      row.push(areas[j].a);
      j++;
    }
    const sum = row.reduce((n, a) => n + a, 0);
    const last = j >= areas.length;
    if (w >= h) {
      const cw = last ? w : sum / h;
      let cy = y;
      for (let k = i; k < j; k++) {
        const ch = k === j - 1 ? y + h - cy : areas[k].a / cw;
        out.push({ index: areas[k].index, x0: x, y0: cy, x1: x + cw, y1: cy + ch });
        cy += ch;
      }
      x += cw;
      w -= cw;
    } else {
      const rh = last ? h : sum / w;
      let cx = x;
      for (let k = i; k < j; k++) {
        const cw = k === j - 1 ? x + w - cx : areas[k].a / rh;
        out.push({ index: areas[k].index, x0: cx, y0: y, x1: cx + cw, y1: y + rh });
        cx += cw;
      }
      y += rh;
      h -= rh;
    }
    i = j;
  }
  return out
    .map((r) => {
      const x0 = Math.round(r.x0);
      const y0 = Math.round(r.y0);
      return {
        index: r.index,
        x: x0,
        y: y0,
        w: Math.round(r.x1) - x0,
        h: Math.round(r.y1) - y0,
      };
    })
    .filter((r) => r.w > 0 && r.h > 0);
}

const TILE_HEADER = 16;

/**
 * Most tiles one treemap frame draws, nested sub-tiles included (disktree's
 * `MAP_BUDGET`, ADR 0067): big folders stay as fast to paint and animate as
 * small ones.
 */
export const TREEMAP_TILE_BUDGET = 240;
/** Drill / Up zoom transition (DumpingGround `mapTransitionDuration`). */
export const TREEMAP_ZOOM_MS = 320;

export type TreemapZoomDir = "enter" | "exit";
export interface TreemapZoom {
  dir: TreemapZoomDir;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
}

/**
 * Start transform of a drill (`enter`) or Up (`exit`) zoom, around the
 * treemap centre (ADR 0067, after DumpingGround `map_motion.go`):
 * - `enter`: the new folder's map starts squeezed into the rectangle its
 *   tile had and grows to fill the canvas;
 * - `exit`: the parent's map starts magnified so the folder we came from
 *   fills the canvas, then shrinks back into place.
 * Animating every part to identity gives the zoom.
 */
export function treemapZoomFrom(
  anchor: { x: number; y: number; w: number; h: number },
  box: { w: number; h: number },
  dir: TreemapZoomDir,
): TreemapZoom {
  const W = Math.max(1, box.w);
  const H = Math.max(1, box.h);
  const aw = Math.max(1, Math.min(W, anchor.w));
  const ah = Math.max(1, Math.min(H, anchor.h));
  const acx = anchor.x + aw / 2 - W / 2;
  const acy = anchor.y + ah / 2 - H / 2;
  if (dir === "enter") {
    return { dir, sx: Math.max(0.02, aw / W), sy: Math.max(0.02, ah / H), tx: acx, ty: acy };
  }
  const sx = Math.min(12, W / aw);
  const sy = Math.min(12, H / ah);
  return { dir, sx, sy, tx: -acx * sx, ty: -acy * sy };
}

export interface TreemapTile {
  r: TreemapRect;
  node: DiskScanNodeDto;
  inner: (TreemapRect & { node: DiskScanNodeDto })[];
}

/**
 * Top-level tiles plus nested sub-tiles within [`TREEMAP_TILE_BUDGET`]:
 * the largest folders get their sub-tiles first, and slivers under 3 px are
 * not drawn.
 */
export function planTreemapTiles(
  children: DiskScanNodeDto[],
  rects: TreemapRect[],
  bytesOf: (n: DiskScanNodeDto) => number,
  budget = TREEMAP_TILE_BUDGET,
): TreemapTile[] {
  let left = Math.max(0, budget - rects.length);
  const out: TreemapTile[] = [];
  for (const r of rects) {
    const node = children[r.index];
    if (!node) continue;
    let inner: TreemapTile["inner"] = [];
    if (left > 0 && node.isDir && Array.isArray(node.children) && r.h >= TILE_HEADER + 12 && r.w >= 24) {
      const kids = node.children.filter((c) => bytesOf(c) > 0);
      inner = layoutTreemap(
        kids.map((c) => bytesOf(c)),
        r.w - 2,
        r.h - TILE_HEADER - 1,
      )
        .map((ir) => ({ ...ir, node: kids[ir.index] }))
        .filter((ir) => ir.w >= 3 && ir.h >= 3)
        .slice(0, left);
      left -= inner.length;
    }
    out.push({ r, node, inner });
  }
  return out;
}
/** Disk Scanner toolbar width at which selection actions show their labels. */
const DISK_TOOLBAR_FULL_W = 1100;
const DISK_FILTER_W = 150;

/** Heat stops, small → large: green, cyan, yellow, orange, red (ADR 0066). */
export const DISK_HEAT_STOPS = ["#22c55e", "#06b6d4", "#eab308", "#f97316", "#ef4444"] as const;

/**
 * Heat position (0 = small/green … 1 = large/red) of an item holding `share`
 * of the focused folder. Log scale over four decades: 100 % → 1, 10 % → 0.75,
 * 1 % → 0.5, 0.1 % → 0.25, ≤ 0.01 % → 0, so both top-level folders and
 * nested sub-tiles spread across the whole spectrum.
 */
export function diskHeat(share: number): number {
  if (!(share > 0)) return 0;
  return Math.max(0, Math.min(1, 1 + Math.log10(Math.min(1, share)) / 4));
}

/** Colour at heat `t` (0..1), interpolated between `DISK_HEAT_STOPS`. */
export function diskHeatColor(t: number): string {
  const c = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  const seg = c * (DISK_HEAT_STOPS.length - 1);
  const i = Math.min(DISK_HEAT_STOPS.length - 2, Math.floor(seg));
  return mixHex(DISK_HEAT_STOPS[i], DISK_HEAT_STOPS[i + 1], seg - i);
}

function hexLuma(hex: string): number {
  const h = hex.replace(/^#/, "");
  const ch = (k: number) => parseInt(h.slice(k, k + 2), 16) / 255;
  return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
}

/** Tile fill / border / label colours for a node holding `share` of the focus. */
export function diskTileColors(
  node: Pick<DiskScanNodeDto, "aggregate" | "isDir">,
  share: number,
  dark: boolean,
  tk: { raised: string; borderStrong: string; muted: string; bg: string },
) {
  if (node.aggregate) return { bg: tk.raised, border: tk.borderStrong, fg: tk.muted, heat: 0 };
  const heat = diskHeat(share);
  const base = diskHeatColor(heat);
  // Folders vivid; files a touch softer so structure still reads.
  const fade = (dark ? 0.32 : 0.18) + (node.isDir ? 0 : 0.14);
  const bg = mixHex(base, tk.bg, fade);
  return {
    bg,
    border: mixHex(base, dark ? "#000000" : "#ffffff", dark ? 0.45 : 0.1),
    fg: hexLuma(bg) > 0.55 ? "#111111" : "#ffffff",
    heat,
  };
}

/**
 * Numbers a drive row shows, identical to the Quick Access DRIVES rows
 * (ADR 0071): `free/total GB`, the used percentage for the bar, and the
 * >= 85 % "hot" state that turns the bar red.
 */
export function driveUsageInfo(d: Pick<DriveItem, "usedGb" | "totalGb">) {
  const free = Math.max(0, d.totalGb - d.usedGb);
  const pct = Math.max(0, Math.min(100, Math.round((d.usedGb / Math.max(1, d.totalGb)) * 100)));
  return { free, pct, hot: pct >= 85, text: `${free}/${d.totalGb} GB` };
}

/** Short type badge for non-fixed drives (as in Quick Access). */
export function driveTypeBadge(t?: DriveItem["driveType"]): string | null {
  return t === "removable" ? "USB" : t === "cdrom" ? "CD" : t === "remote" ? "NET" : null;
}

export type DiskScanMetric = "alloc" | "size";
export type DiskScanLayout = "tree" | "treemap" | "split";

/** Bytes of `n` under the chosen metric (allocation falls back to size). */
export function diskNodeBytes(n: DiskScanNodeDto, metric: DiskScanMetric): number {
  return metric === "alloc" ? (n.allocatedBytes ?? n.sizeBytes) : n.sizeBytes;
}

/** `n` matches the filter itself or through a loaded descendant. */
export function diskNodeMatches(n: DiskScanNodeDto, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const name = n.name.toLowerCase();
  if (tokens.every((tok) => name.includes(tok))) return true;
  return (n.children ?? []).some((c) => diskNodeMatches(c, tokens));
}

export interface DiskTreeRow {
  node: DiskScanNodeDto;
  depth: number;
  expanded: boolean;
  expandable: boolean;
}

/**
 * Rows of the Disk Scanner tree view below `focus`: children sorted
 * largest-first by `metric`, filtered (matches + ancestors, auto-expanded),
 * expanded folders inlined.
 */
export function diskTreeRows(
  focus: DiskScanNodeDto | null,
  metric: DiskScanMetric,
  filter: string,
  expanded: ReadonlySet<string>,
): DiskTreeRow[] {
  if (!focus) return [];
  const tokens = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows: DiskTreeRow[] = [];
  const walk = (n: DiskScanNodeDto, depth: number) => {
    const kids = (n.children ?? [])
      .filter((c) => diskNodeMatches(c, tokens))
      .sort((a, b) => diskNodeBytes(b, metric) - diskNodeBytes(a, metric));
    for (const c of kids) {
      const expandable = c.isDir && !c.aggregate && Boolean(c.hasChildren);
      const loaded = Array.isArray(c.children);
      const open =
        expandable &&
        loaded &&
        (tokens.length > 0
          ? (c.children ?? []).some((g) => diskNodeMatches(g, tokens))
          : expanded.has(c.path));
      rows.push({ node: c, depth, expanded: open, expandable });
      if (open) walk(c, depth + 1);
    }
  };
  walk(focus, 0);
  return rows;
}

function methodBadge(res: DiskScanResultDto | null | undefined): string {
  if (!res) return "";
  const secs = `${(res.elapsedMs / 1000).toFixed(res.elapsedMs < 10_000 ? 2 : 1)} s`;
  const name = res.method === "ntfs-mft" ? t("NTFS $MFT") : t("Fast scan");
  return `${name} · ${secs}${res.fromCache ? ` · ${t("cached")}` : ""}`;
}

function DiskScanView(props: { paneId: () => string }) {
  const box = signal({ w: 0, h: 0 });
  const hovered = signal<DiskScanNodeDto | null>(null);
  const selected = signal<DiskScanNodeDto | null>(null);
  const confirmDelete = signal<"recycle" | "permanent" | null>(null);
  const metric = signal<DiskScanMetric>("alloc");
  const layout = signal<DiskScanLayout>("split");
  const filter = signal("");
  const expanded = signal<Set<string>>(new Set());
  const st = () => diskScans()[props.paneId()];
  const res = () => st()?.result ?? null;
  /**
   * Which root-menu row started the scan (ADR 0071), tagged with the root it
   * scanned. Mock drive paths and the pane's folder can coincide, so the menu
   * choice decides; without one (the automatic first scan) the pane folder
   * wins, then an exact drive path, then a drive-root scan's letter.
   */
  const rootChoice = signal<{ id: string; root: string } | null>(null);
  const normRoot = (p: string) => p.replace(/[\/]+$/, "").toLowerCase();
  const chosenRow = (): string | null => {
    const c = rootChoice();
    const root = st()?.root;
    return c && root && normRoot(c.root) === normRoot(root) ? c.id : null;
  };
  const scanIsPaneFolder = () => {
    const root = st()?.root;
    return Boolean(root) && normRoot(root!) === normRoot(defaultDiskScanRoot(props.paneId()));
  };
  const matchesDrive = (d: { path: string }) => {
    const root = st()?.root ?? "";
    if (!root) return false;
    if (normRoot(root) === normRoot(d.path)) return true;
    const scanDrive = driveRootOf(root);
    return scanDrive !== null && scanDrive.slice(0, 2).toLowerCase() === d.path.slice(0, 2).toLowerCase();
  };
  const currentFolderActive = () => {
    if (!st()) return false;
    const c = chosenRow();
    if (c !== null) return c === "current";
    return scanIsPaneFolder() || !drives().some(matchesDrive);
  };
  const isActiveDrive = (d: { id: string; path: string }) => {
    const c = chosenRow();
    if (c !== null) return c === d.id;
    return !scanIsPaneFolder() && matchesDrive(d);
  };
  const focus = () => {
    const s = st();
    if (!s?.result) return null;
    return findDiskScanNode(s.result.tree, s.focusPath) ?? s.result.tree;
  };
  const tokensOf = () => filter().trim().toLowerCase().split(/\s+/).filter(Boolean);
  const bytes = (n: DiskScanNodeDto) => diskNodeBytes(n, metric());
  const label = (n: DiskScanNodeDto) =>
    metric() === "alloc" ? (n.allocatedLabel ?? fmtBytes(bytes(n))) : n.sizeLabel || fmtBytes(bytes(n));
  const children = computed(() =>
    (focus()?.children ?? [])
      .filter((c) => bytes(c) > 0 && diskNodeMatches(c, tokensOf()))
      .sort((a, b) => bytes(b) - bytes(a)),
  );
  // Treemap layout + tile plan time, shown in the timing readout (ADR 0069).
  let lastLayoutMs = 0;
  const mapTiles = computed(() => {
    const t0 = Date.now();
    const kids = children();
    const out = planTreemapTiles(kids, layoutTreemap(kids.map((c) => bytes(c)), box().w, box().h), bytes);
    lastLayoutMs = Date.now() - t0;
    return out;
  });
  const timingLine = () => {
    const ui = st()?.uiTimings;
    mapTiles();
    return diskScanTimingLine(res()?.timings, ui ? { ...ui, layoutMs: lastLayoutMs } : undefined);
  };

  // Drill / Up zoom (ADR 0067). One animated progress drives the camera;
  // the start transform is per transition. A pending zoom waits until the
  // target folder is the focus (drills served by the bridge are async).
  const zoomP = createAnimatedValue(1);
  const motion = signal<TreemapZoom | null>(null);
  /**
   * Last transition played, for tests and diagnostics: `enter:<tile>` /
   * `exit:<tile>` with the tile it was anchored on, or `:centre` when that
   * folder was not on the map.
   */
  const lastZoom = signal<string>("none");
  let pendingZoom: { target: string; dir: TreemapZoomDir; anchor?: TreemapRect; anchorPath?: string } | null = null;
  const lowerPath = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  const playZoom = (m: TreemapZoom, anchorName: string) => {
    lastZoom.set(`${m.dir}:${anchorName}`);
    motion.set(m);
    zoomP.set(0);
    zoomP
      .timing(1, { duration: TREEMAP_ZOOM_MS, easing: Easing.out(Easing.cubic) })
      .then(() => {
        if (motion() === m) motion.set(null);
      })
      // Interrupted by a newer zoom: only clear our own motion.
      .catch(() => {
        if (motion() === m) motion.set(null);
      });
  };
  const flushZoom = () => {
    const p = pendingZoom;
    const f = focus();
    if (!p || !f || lowerPath(f.path) !== lowerPath(p.target)) return;
    pendingZoom = null;
    let anchor = p.anchor;
    let anchorName = anchor ? (p.target.split(/[\\/]/).filter(Boolean).pop() ?? p.target) : "centre";
    if (!anchor && p.anchorPath) {
      const hit = mapTiles().find((tl) => lowerPath(tl.node.path) === lowerPath(p.anchorPath!));
      anchor = hit?.r;
      if (hit) anchorName = hit.node.name;
    }
    const b = box();
    if (b.w <= 0 || b.h <= 0) return;
    // Unknown anchor (folder not on the map): zoom from / to the centre.
    const a = anchor ?? { x: b.w * 0.4, y: b.h * 0.4, w: b.w * 0.2, h: b.h * 0.2, index: -1 };
    playZoom(treemapZoomFrom(a, b, p.dir), anchorName);
  };
  effect(() => {
    focus();
    mapTiles();
    flushZoom();
  });
  const zoomTo = (target: string, dir: TreemapZoomDir, anchor?: TreemapRect, anchorPath?: string) => {
    pendingZoom = { target, dir, anchor, anchorPath };
    flushZoom();
  };
  const camera = computed(() => {
    const m = motion();
    if (!m) return undefined;
    const lerp = (from: number, to: number) => zoomP.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
    return [{ translateX: lerp(m.tx, 0) }, { translateY: lerp(m.ty, 0) }, { scaleX: lerp(m.sx, 1) }, { scaleY: lerp(m.sy, 1) }];
  });
  const cameraOpacity = computed(() =>
    motion() ? zoomP.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }) : 1,
  );
  const treeRows = computed(() => diskTreeRows(focus(), metric(), filter(), expanded()));
  const pct = (n: DiskScanNodeDto) => {
    const total = focus() ? bytes(focus()!) : 0;
    return total > 0 ? `${((bytes(n) / total) * 100).toFixed(1)}%` : "0%";
  };
  const info = () => hovered() ?? selected();
  const barW = signal(0);
  /** Below this toolbar width the action buttons go icon-only. */
  const compact = () => barW() > 0 && barW() < DISK_TOOLBAR_FULL_W;
  const dark = () => colorMode() === "dark";
  const shareOf = (n: DiskScanNodeDto) => {
    const total = focus() ? bytes(focus()!) : 0;
    return total > 0 ? bytes(n) / total : 0;
  };
  const colorsOf = (n: DiskScanNodeDto | undefined) =>
    n
      ? diskTileColors(n, shareOf(n), dark(), tokens())
      : { bg: tokens().raised, border: tokens().borderStrong, fg: tokens().muted, heat: 0 };
  const showTree = () => layout() !== "treemap";
  const showMap = () => layout() !== "tree";
  const canElevate = () => {
    const r = res();
    return (
      Boolean(r) &&
      r!.method !== "ntfs-mft" &&
      driveRootOf(r!.root) !== null &&
      !elevationStatus().elevated
    );
  };
  const rescan = (root: string) => {
    selected.set(null);
    hovered.set(null);
    confirmDelete.set(null);
    expanded.set(new Set());
    startDiskScan(props.paneId(), root).catch(() => {});
  };
  const isSel = (n: DiskScanNodeDto | undefined) =>
    Boolean(n) && selected()?.path === n!.path && selected()?.name === n!.name;
  const infoText = (n: DiskScanNodeDto) =>
    `${n.name} · ${label(n)} · ${pct(n)}${
      n.isDir && n.files !== undefined
        ? ` · ${tf("{files} files, {dirs} folders", { files: n.files ?? 0, dirs: n.dirs ?? 0 })}`
        : ""
    }`;
  const summary = () => {
    const r = res();
    return r
      ? tf("{size} in {files} files · scanned in {ms} ms", {
          size: focus() ? label(focus()!) : "",
          files: r.totalFiles ?? r.files,
          ms: r.elapsedMs,
        })
      : "";
  };
  /** Drill into a folder with the zoom transition (anchor = its tile). */
  const drillInto = (n: DiskScanNodeDto, anchor?: TreemapRect) => {
    if (!drillDiskScan(props.paneId(), n)) return false;
    selected.set(null);
    hovered.set(null);
    expanded.set(new Set());
    zoomTo(n.path, "enter", anchor ?? mapTiles().find((tl) => tl.node.path === n.path)?.r);
    return true;
  };
  const goUp = () => {
    const from = focus()?.path;
    selected.set(null);
    hovered.set(null);
    expanded.set(new Set());
    // The target comes from the Up itself: a parent served by a new scan
    // arrives later, and the exit zoom waits for it (anchored on the folder
    // we came from, found among the parent's tiles).
    const next = drillUpDiskScan(props.paneId());
    if (from && next) zoomTo(next, "exit", undefined, from);
  };
  // Tree rows: single click selects, double-click drills.
  const pressNode = (n: DiskScanNodeDto, clickCount: number) => {
    confirmDelete.set(null);
    if (clickCount >= 2 && drillInto(n)) return;
    selected.set(n);
  };
  /**
   * Treemap tiles (ADR 0067): one click on a folder drills in with a zoom;
   * files and "(N more)" tiles are selected. Right-click selects any tile
   * without drilling, so folder actions never need a drill first. Nothing
   * is ever deleted by a click: Recycle / Delete ask in the toolbar.
   */
  const pressTile = (tl: TreemapTile) => {
    confirmDelete.set(null);
    const n = tl.node;
    if (n.isDir && !n.aggregate && drillInto(n, tl.r)) return;
    selected.set(n);
  };

  const treemap = () => (
    <View
      testID={`treemap-${props.paneId()}`}
      onLayout={(e) =>
        box.set({
          w: Math.floor(e.bounds.size.width),
          h: Math.floor(e.bounds.size.height),
        })
      }
      style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative", overflow: "hidden", margin: 6 }}
    >
      <View
        testID={`treemap-camera-${props.paneId()}`}
        accessibilityValue={{ text: motion()?.dir ?? "idle" }}
        accessibilityDescription={lastZoom()}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: box().w,
          height: box().h,
          opacity: cameraOpacity(),
          transform: camera(),
        }}
      >
        <Each of={mapTiles()} key={(tl) => `${tl.node.path}|${tl.node.name}`}>
          {(tl) => {
            const r = () => tl().r;
            const node = () => tl().node;
            const folder = () => node().isDir && !node().aggregate;
            return (
              <View
                testID={`treemap-tile-${node().name}`}
                role="button"
                accessibilityValue={{ text: `${r().x},${r().y},${r().w},${r().h}` }}
                accessibilityDescription={colorsOf(node()).bg}
                accessibilityHint={folder() ? t("Click to open · right-click to select") : undefined}
                onPress={() => pressTile(tl())}
                onContextMenu={() => {
                  confirmDelete.set(null);
                  selected.set(node());
                }}
                onMouseEnter={() => hovered.set(node())}
                onMouseLeave={() => hovered.set(null)}
                hoverStyle={{ borderColor: tokens().text }}
                style={{
                  position: "absolute",
                  left: r().x,
                  top: r().y,
                  width: r().w,
                  height: r().h,
                  borderWidth: isSel(node()) ? 2 : 1,
                  borderColor: isSel(node()) ? tokens().text : colorsOf(node()).border,
                  backgroundColor: colorsOf(node()).bg,
                  overflow: "hidden",
                  cursor: folder() ? "zoom-in" : "pointer",
                }}
              >
                <If when={r().h >= TILE_HEADER && r().w >= 28}>
                  <Text
                    style={{
                      height: TILE_HEADER - 1,
                      paddingLeft: 4,
                      paddingRight: 4,
                      numberOfLines: 1,
                      color: colorsOf(node()).fg,
                      fontFamily: activeSansFont(),
                      fontSize: 10,
                      fontWeight: node().isDir ? 700 : 400,
                    }}
                  >
                    {`${node().name} · ${label(node())}`}
                  </Text>
                </If>
                <Each of={tl().inner} key={(ir) => `${ir.node.path}|${ir.node.name}`}>
                  {(ir) => (
                    <View
                      testID={`treemap-subtile-${node().name}-${ir().node.name}`}
                      accessibilityDescription={colorsOf(ir().node).bg}
                      style={{
                        position: "absolute",
                        left: ir().x,
                        top: TILE_HEADER + ir().y,
                        width: ir().w,
                        height: ir().h,
                        borderWidth: 1,
                        borderColor: colorsOf(ir().node).border,
                        backgroundColor: colorsOf(ir().node).bg,
                        pointerEvents: "none",
                      }}
                    />
                  )}
                </Each>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );

  const tree = () => (
    <Scroll
      testID={`disk-tree-${props.paneId()}`}
      style={{
        flex: layout() === "split" ? 0.85 : 1,
        minWidth: 0,
        borderRightWidth: layout() === "split" ? 1 : 0,
        borderColor: tokens().border,
      }}
      contentStyle={{ padding: 0, gap: 0 }}
    >
      <Each of={treeRows()} key={(row) => `${row.node.path}|${row.node.name}`}>
        {(row) => (
          <View
            testID={`disk-tree-row-${row().node.name}`}
            role="button"
            accessibilityValue={{ text: `depth:${row().depth}` }}
            onPress={(e: { clickCount?: number }) => pressNode(row().node, e?.clickCount ?? 1)}
            onMouseEnter={() => hovered.set(row().node)}
            onMouseLeave={() => hovered.set(null)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              height: 24,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingLeft: 6 + row().depth * TREE_INDENT,
              paddingRight: 8,
              backgroundColor: isSel(row().node) ? tokens().sel : "transparent",
              borderBottomWidth: 1,
              borderColor: tokens().gridLine,
              cursor: "pointer",
            }}
          >
            <View
              testID={`disk-tree-toggle-${row().node.name}`}
              role="button"
              accessibilityValue={{
                text: row().expandable ? (row().expanded ? "expanded" : "collapsed") : "leaf",
              }}
              onPress={() => {
                const n = row().node;
                if (!row().expandable) return;
                if (!Array.isArray(n.children)) {
                  // Beyond the inlined depth: load in place (MFT cache) and expand.
                  const path = n.path;
                  expandDiskScanNode(props.paneId(), n)
                    .then((ok) => {
                      if (ok) expanded.update((prev) => new Set(prev).add(path));
                    })
                    .catch(() => {});
                  return;
                }
                expanded.update((prev) => {
                  const next = new Set(prev);
                  if (next.has(n.path)) next.delete(n.path);
                  else next.add(n.path);
                  return next;
                });
              }}
              style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
            >
              <If when={row().expandable}>
                <SvgIcon
                  name={row().expanded ? "chevronDown" : "chevronRight"}
                  size={11}
                  color={tokens().iconFg}
                />
              </If>
            </View>
            <SvgIcon
              name={row().node.aggregate ? "more" : row().node.isDir ? "folderFill" : "fileText"}
              size={16}
              color={row().node.isDir ? tokens().accent : tokens().iconFg}
            />
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                numberOfLines: 1,
                color: row().node.aggregate ? tokens().muted : tokens().text,
                fontFamily: activeSansFont(),
                fontSize: 12,
              }}
            >
              {row().node.name}
            </Text>
            <View
              style={{
                width: 60,
                height: 6,
                borderRadius: 3,
                backgroundColor: tokens().raised,
                overflow: "hidden",
                flexShrink: 0,
              }}
            >
              <View
                style={{
                  width: Math.max(1, Math.round((parseFloat(pct(row().node)) / 100) * 60)),
                  height: 6,
                  backgroundColor: row().node.aggregate
                    ? tokens().faint
                    : diskHeatColor(diskHeat(shareOf(row().node))),
                }}
              />
            </View>
            <Text
              style={{
                width: 70,
                textAlign: "right",
                color: tokens().text,
                fontFamily: activeMonoFont(),
                fontSize: 11,
              }}
            >
              {label(row().node)}
            </Text>
            <Text
              style={{
                width: 46,
                textAlign: "right",
                color: tokens().muted,
                fontFamily: activeMonoFont(),
                fontSize: 11,
              }}
            >
              {pct(row().node)}
            </Text>
          </View>
        )}
      </Each>
    </Scroll>
  );

  return (
    <View testID={`disk-scan-${props.paneId()}`} style={{ flex: 1, minHeight: 0 }}>
      {/* One toolbar row (ADR 0066): root, up, path, badge | layout, metric, filter, elevate |
          selection actions | rescan. Confirmations take over the same row, so the tree and
          treemap get the full height. */}
      <View
        testID={`disk-scan-toolbar-${props.paneId()}`}
        onLayout={(e) => barW.set(Math.round(e.bounds.size.width))}
        style={{
          height: 36,
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingLeft: 8,
          paddingRight: 8,
          borderBottomWidth: 1,
          borderColor:
            confirmDelete() !== null
              ? tokens().danger
              : pendingRelaunchElevated() !== null
                ? tokens().accentBorder
                : tokens().border,
          backgroundColor:
            confirmDelete() !== null
              ? tokens().dangerSoft
              : pendingRelaunchElevated() !== null
                ? tokens().accentSoft
                : "transparent",
        }}
      >
        <If when={confirmDelete() !== null}>
          <ToolbarConfirm
            testID="treemap-delete-confirm"
            tone="danger"
            text={
              confirmDelete() === "permanent"
                ? tf("Permanently delete {name} ({size})? This cannot be undone.", {
                    name: selected()?.name ?? "",
                    size: selected() ? label(selected()!) : "",
                  })
                : tf("Move {name} ({size}) to the Recycle Bin?", {
                    name: selected()?.name ?? "",
                    size: selected() ? label(selected()!) : "",
                  })
            }
          >
            <SmallBtn
              testID="treemap-delete-confirm-yes"
              danger
              label={confirmDelete() === "permanent" ? t("Delete") : t("Recycle")}
              tooltip={t("Confirm")}
              onPress={() => {
                const n = selected();
                const permanent = confirmDelete() === "permanent";
                confirmDelete.set(null);
                if (n) {
                  deleteDiskScanNode(props.paneId(), n, permanent).then((ok) => {
                    if (ok) selected.set(null);
                  });
                }
              }}
            />
            <SmallBtn
              testID="treemap-delete-confirm-no"
              label={t("Cancel")}
              tooltip={t("Keep it")}
              onPress={() => confirmDelete.set(null)}
            />
          </ToolbarConfirm>
        </If>
        <If when={confirmDelete() === null && pendingRelaunchElevated() !== null}>
          <ToolbarConfirm
            testID="disk-scan-relaunch-confirm"
            tone="accent"
            text={tf("Restart OwlCommander as administrator to scan {root} via the $MFT?", {
              root: pendingRelaunchElevated() ?? "",
            })}
          >
            <SmallBtn
              testID="disk-scan-relaunch-yes"
              primary
              label={t("Scan as Admin (MFT)")}
              tooltip={t("Close this window and reopen it with administrator rights")}
              onPress={() => {
                confirmRelaunchElevated().catch(() => {});
              }}
            />
            <SmallBtn
              testID="disk-scan-relaunch-no"
              label={t("Cancel")}
              tooltip={t("Keep the fast scan")}
              onPress={cancelRelaunchElevated}
            />
          </ToolbarConfirm>
        </If>
        <If when={confirmDelete() === null && pendingRelaunchElevated() === null}>
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Menu
              placement="bottom"
              align="start"
              offset={4}
              popupStyle={{
                width: 280,
                padding: 4,
                gap: 2,
                borderRadius: uiRadius(5),
                backgroundColor: tokens().raised,
                borderWidth: 1,
                borderColor: tokens().borderStrong,
              }}
              trigger={
                <View
                  testID={`disk-scan-root-${props.paneId()}`}
                  role="button"
                  tooltip={tip(t("Choose a drive or folder to scan"))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    height: 24,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingLeft: 6,
                    paddingRight: 6,
                    borderRadius: uiRadius(5),
                    borderWidth: 1,
                    borderColor: tokens().borderStrong,
                    backgroundColor: tokens().surface,
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon name="hdd" size={16} color={tokens().iconFg} />
                  <SvgIcon name="chevronDown" size={11} color={tokens().iconFg} />
                </View>
              }
            >
              <MenuItem
                testID={`disk-scan-root-current-${props.paneId()}`}
                onSelect={() => {
                  const root = defaultDiskScanRoot(props.paneId());
                  rootChoice.set({ id: "current", root });
                  rescan(root);
                }}
                role="menuitemradio"
                checked={currentFolderActive()}
                accessibilityDescription={defaultDiskScanRoot(props.paneId())}
                hoverStyle={{ backgroundColor: currentFolderActive() ? tokens().sel : tokens().hover }}
                style={{
                  height: 34,
                  borderRadius: uiRadius(5),
                  paddingLeft: 8,
                  paddingRight: 8,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  backgroundColor: currentFolderActive() ? tokens().sel : "transparent",
                }}
              >
                <SvgIcon name="folder" size={16} color={tokens().accent} />
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <Text style={{ color: tokens().text, fontFamily: activeSansFont(), fontSize: 12, fontWeight: 600 }}>
                    {t("Current Folder")}
                  </Text>
                  <Text
                    style={{ numberOfLines: 1, color: tokens().faint, fontFamily: activeMonoFont(), fontSize: 10 }}
                  >
                    {defaultDiskScanRoot(props.paneId())}
                  </Text>
                </View>
              </MenuItem>
              <View style={{ height: 1, marginTop: 2, marginBottom: 2, backgroundColor: tokens().border }} />
              {drives().map((d) => {
                const u = driveUsageInfo(d);
                const active = () => isActiveDrive(d);
                const badge = driveTypeBadge(d.driveType);
                return (
                  <MenuItem
                    testID={`disk-scan-root-drive-${d.id}`}
                    onSelect={() => {
                      rootChoice.set({ id: d.id, root: d.path });
                      rescan(d.path);
                    }}
                    role="menuitemradio"
                    checked={active()}
                    accessibilityDescription={`${u.text} · ${u.pct}%`}
                    hoverStyle={{ backgroundColor: active() ? tokens().sel : tokens().hover }}
                    style={{
                      height: 42,
                      borderRadius: uiRadius(5),
                      paddingLeft: 8,
                      paddingRight: 10,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      backgroundColor: active() ? tokens().sel : "transparent",
                    }}
                  >
                    <ShellIcon
                      path={d.path}
                      isDir={true}
                      size={16}
                      fallbackIcon="hdd"
                      fallbackColor={active() ? tokens().text : tokens().muted}
                    />
                    <View style={{ flex: 1, minWidth: 0, justifyContent: "center" }}>
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1, minWidth: 0 }}>
                          <Text
                            style={{
                              numberOfLines: 1,
                              color: tokens().text,
                              fontFamily: activeSansFont(),
                              fontSize: 12,
                              fontWeight: active() ? 600 : 400,
                            }}
                          >
                            {d.label}
                          </Text>
                          <If when={badge !== null}>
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
                              <Text style={{ color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 9, fontWeight: 700 }}>
                                {badge ?? ""}
                              </Text>
                            </View>
                          </If>
                        </View>
                        <Text
                          testID={`disk-scan-root-drive-size-${d.id}`}
                          style={{ numberOfLines: 1, flexShrink: 0, color: tokens().faint, fontFamily: activeMonoFont(), fontSize: 11 }}
                        >
                          {u.text}
                        </Text>
                      </View>
                      <View
                        testID={`disk-scan-root-drive-bar-${d.id}`}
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
                            width: `${u.pct}%`,
                            backgroundColor: u.hot ? tokens().danger : tokens().faint,
                          }}
                        />
                      </View>
                    </View>
                  </MenuItem>
                );
              })}
            </Menu>
            <ToolBtn
              testID={`disk-scan-up-${props.paneId()}`}
              icon="up"
              label={t("Up")}
              tooltip={t("Show the parent folder")}
              compact={() => true}
              disabled={() => !st()?.result || Boolean(st()?.loading)}
              onPress={goUp}
            />
            <Text
              testID={`disk-scan-path-${props.paneId()}`}
              accessibilityValue={{ text: st()?.focusPath ?? "" }}
              tooltip={tip(st()?.focusPath ?? "")}
              style={{
                flex: 1,
                minWidth: 40,
                numberOfLines: 1,
                color: tokens().text,
                fontFamily: activeMonoFont(),
                fontSize: 11,
              }}
            >
              {st()?.focusPath ?? ""}
            </Text>
            <If when={Boolean(res())}>
              <View
                testID={`disk-scan-method-${props.paneId()}`}
                accessibilityValue={{ text: res()?.method ?? "fast-scan" }}
                tooltip={tip(
                  `${
                    res()?.method === "ntfs-mft"
                      ? t("Read directly from the NTFS Master File Table")
                      : (res()?.fallbackReason ?? t("Directory walk"))
                  }\n${summary()}`,
                )}
                style={{
                  height: 20,
                  flexDirection: "row",
                  alignItems: "center",
                  paddingLeft: 7,
                  paddingRight: 7,
                  borderRadius: uiRadius(5),
                  borderWidth: 1,
                  borderColor: res()?.method === "ntfs-mft" ? tokens().accentBorder : tokens().borderStrong,
                  backgroundColor: res()?.method === "ntfs-mft" ? tokens().accentSoft : tokens().raised,
                  flexShrink: 0,
                }}
              >
                <Text
                  style={{
                    color: res()?.method === "ntfs-mft" ? tokens().accent : tokens().muted,
                    fontFamily: activeSansFont(),
                    fontSize: 11,
                    fontWeight: 600,
                  }}
                >
                  {methodBadge(res())}
                </Text>
              </View>
            </If>
            <Segments<DiskScanLayout>
              testPrefix={`disk-scan-view-${props.paneId()}`}
              value={layout}
              onChange={(v) => layout.set(v)}
              iconOnly={() => true}
              options={[
                { value: "tree", label: t("Tree"), icon: "folderTree", tooltip: t("Folder tree sorted by size") },
                { value: "treemap", label: t("Treemap"), icon: "grid", tooltip: t("Proportional treemap") },
                { value: "split", label: t("Split"), icon: "layout", tooltip: t("Tree and treemap side by side") },
              ]}
            />
            <Segments<DiskScanMetric>
              testPrefix={`disk-scan-metric-${props.paneId()}`}
              value={metric}
              onChange={(v) => metric.set(v)}
              options={[
                { value: "alloc", label: compact() ? t("Alloc") : t("Allocated"), tooltip: t("Space used on disk (clusters, compression, sparse files)") },
                { value: "size", label: t("Size"), tooltip: t("Logical file size") },
              ]}
            />
            <View
              testID={`disk-scan-filter-box-${props.paneId()}`}
              style={{
                width: DISK_FILTER_W,
                flexShrink: 1,
                minWidth: 80,
                height: 24,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingLeft: 7,
                paddingRight: 7,
                borderRadius: uiRadius(5),
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                backgroundColor: tokens().surface,
              }}
            >
              <SvgIcon name="search" size={16} color={tokens().iconFg} />
              <Input
                testID={`disk-scan-filter-${props.paneId()}`}
                value={filter()}
                placeholder={t("Filter by name")}
                onChange={(e) => filter.set(e.value)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: 20,
                  color: tokens().text,
                  placeholderColor: tokens().faint,
                  fontFamily: activeSansFont(),
                  fontSize: 12,
                  backgroundColor: "transparent",
                }}
              />
            </View>
            <If when={canElevate()}>
              <ToolBtn
                testID={`disk-scan-elevate-${props.paneId()}`}
                icon="scan"
                primary
                label={elevationBusy() ? t("Waiting for UAC…") : t("Elevate ($MFT)")}
                tooltip={
                  res()?.fallbackReason
                    ? `${t("Read the NTFS $MFT directly (asks for administrator rights)")} — ${res()!.fallbackReason}`
                    : t("Read the NTFS $MFT directly (asks for administrator rights)")
                }
                disabled={() => elevationBusy() || Boolean(st()?.loading)}
                onPress={() => {
                  elevateForMftScan(props.paneId()).catch(() => {});
                }}
              />
            </If>
            <ToolSep />
            <ToolBtn
              testID={`treemap-drill-${props.paneId()}`}
              icon="chevronRight"
              label={t("Drill In")}
              tooltip={t("Show the selected folder's contents (or click a folder tile)")}
              compact={compact}
              disabled={() => !selected()?.isDir || Boolean(selected()?.aggregate)}
              onPress={() => {
                const n = selected();
                if (n) drillInto(n);
              }}
            />
            <ToolBtn
              testID={`treemap-open-${props.paneId()}`}
              icon="folder"
              label={t("Open in Files")}
              tooltip={t("Show the selected item in this pane's file view")}
              compact={compact}
              disabled={() => !selected() || Boolean(selected()?.aggregate)}
              onPress={() => {
                const n = selected();
                if (n) openDiskScanNodeInFiles(props.paneId(), n);
              }}
            />
            <ToolBtn
              testID={`treemap-recycle-${props.paneId()}`}
              icon="recycleBin"
              label={t("Recycle")}
              tooltip={t("Move the selected item to the Recycle Bin")}
              compact={compact}
              disabled={() => !selected() || Boolean(selected()?.aggregate)}
              onPress={() => confirmDelete.set("recycle")}
            />
            <ToolBtn
              testID={`treemap-delete-${props.paneId()}`}
              icon="del"
              danger
              label={t("Delete")}
              tooltip={t("Permanently delete the selected item (asks for confirmation)")}
              compact={compact}
              disabled={() => !selected() || Boolean(selected()?.aggregate)}
              onPress={() => confirmDelete.set("permanent")}
            />
            <ToolSep />
            <If
              when={Boolean(st()?.loading)}
              else={
                <ToolBtn
                  testID={`disk-scan-rescan-${props.paneId()}`}
                  icon="refresh"
                  label={t("Rescan")}
                  tooltip={t("Scan this folder again")}
                  compact={() => true}
                  onPress={() => rescan(st()?.focusPath ?? defaultDiskScanRoot(props.paneId()))}
                />
              }
            >
              <ToolBtn
                testID={`disk-scan-cancel-${props.paneId()}`}
                icon="close"
                label={t("Cancel")}
                tooltip={t("Stop scanning")}
                compact={() => true}
                onPress={() => cancelDiskScan(props.paneId())}
              />
            </If>
          </View>
        </If>
      </View>

      {/* Body: tree / treemap / split */}
      <If when={!st()?.result || children().length === 0}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6 }}>
          <Text
            testID={`disk-scan-status-${props.paneId()}`}
            style={{ color: tokens().muted, fontFamily: activeSansFont(), fontSize: 12 }}
          >
            {st()?.loading
              ? (st()?.progress?.method ?? "") === "ntfs-mft"
                ? (st()?.progress?.current ?? t("Reading $MFT…"))
                : tf("Scanning… {files} files · {bytes}", {
                    files: st()?.progress?.files ?? 0,
                    bytes: fmtBytes(st()?.progress?.bytes ?? 0),
                  })
              : st()?.error
                ? st()!.error!
                : filter().trim()
                  ? t("No items match the filter")
                  : t("Nothing to show in this folder")}
          </Text>
          <If when={Boolean(st()?.loading)}>
            {/* Live stopwatch of the running scan (ADR 0069). */}
            <Text
              testID={`disk-scan-live-timer-${props.paneId()}`}
              style={{ color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 11 }}
            >
              {`${((st()?.progress?.elapsedMs ?? 0) / 1000).toFixed(1)} s`}
            </Text>
          </If>
        </View>
      </If>
      <If when={Boolean(st()?.result) && children().length > 0}>
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row", position: "relative" }}>
          <If when={showTree()}>{tree()}</If>
          <If when={showMap()}>{treemap()}</If>
          {/* A drill / Up that rescans keeps the old map up; its progress floats over it (ADR 0072). */}
          <If when={Boolean(st()?.loading)}>
            <View
              testID={`disk-scan-loading-overlay-${props.paneId()}`}
              style={{
                position: "absolute",
                top: 12,
                left: "50%",
                transform: [{ translateX: -130 }],
                width: 260,
                height: 26,
                paddingLeft: 10,
                paddingRight: 10,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                borderRadius: uiRadius(5),
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                backgroundColor: tokens().raised,
                boxShadow: "0 4px 14px rgba(0,0,0,0.22)",
                pointerEvents: "none",
              }}
            >
              <Text
                style={{ flex: 1, numberOfLines: 1, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11 }}
              >
                {(st()?.progress?.method ?? "") === "ntfs-mft"
                  ? (st()?.progress?.current ?? t("Reading $MFT…"))
                  : tf("Scanning… {files} files · {bytes}", {
                      files: st()?.progress?.files ?? 0,
                      bytes: fmtBytes(st()?.progress?.bytes ?? 0),
                    })}
              </Text>
              <Text style={{ flexShrink: 0, color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 11 }}>
                {`${((st()?.progress?.elapsedMs ?? 0) / 1000).toFixed(1)} s`}
              </Text>
            </View>
          </If>
          {/* Where the last scan's time went (ADR 0069): bridge stages + IPC + UI. */}
          <View
            testID={`disk-scan-timings-${props.paneId()}`}
            accessibilityValue={{ text: timingLine() }}
            tooltip={tip(timingLine())}
            style={{
              position: "absolute",
              left: 10,
              bottom: 10,
              maxWidth: "45%",
              height: 20,
              paddingLeft: 6,
              paddingRight: 6,
              flexDirection: "row",
              alignItems: "center",
              borderRadius: uiRadius(5),
              backgroundColor: tokens().raised,
              borderWidth: 1,
              borderColor: tokens().border,
              opacity: 0.92,
            }}
          >
            <Text style={{ numberOfLines: 1, color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 10 }}>
              {timingLine()}
            </Text>
          </View>
          {/* Hover / selection stats float over the body instead of a bottom bar. */}
          <If when={Boolean(info())}>
            <View
              testID={`treemap-info-${props.paneId()}`}
              accessibilityValue={{ text: info() ? infoText(info()!) : "" }}
              style={{
                position: "absolute",
                right: 10,
                bottom: 10,
                maxWidth: "70%",
                height: 24,
                paddingLeft: 8,
                paddingRight: 8,
                flexDirection: "row",
                alignItems: "center",
                borderRadius: uiRadius(5),
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                backgroundColor: tokens().raised,
                boxShadow: "0 4px 14px rgba(0,0,0,0.22)",
                pointerEvents: "none",
              }}
            >
              <Text
                style={{ numberOfLines: 1, color: tokens().text, fontFamily: activeSansFont(), fontSize: 11 }}
              >
                {info() ? infoText(info()!) : ""}
              </Text>
            </View>
          </If>
        </View>
      </If>

    </View>
  );
}
