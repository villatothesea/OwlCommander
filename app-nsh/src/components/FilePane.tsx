import { batch, cleanup, computed, effect, Image, keymap, List, Overlay, PanResponder, Scroll, signal, Text, View, windowSize } from "nsh";
import { BackHandler } from "nsh/mobile";
import { measureView } from "../measureView";
import type { InputRef, JSX, ViewRef } from "nsh";
import {
  ContextMenu,
  Input,
  Menu,
  MenuItem,
  MenuSeparator,
  Submenu,
} from "nsh/base";
import { backend } from "../backend";
import { scheduleSelection, SETTLE_BLUR_MS } from "../inputSelection";
import { EntryIcon, ShellIcon, SvgIcon } from "../icons";
import { LazyGate } from "../lazy";
import { PaneModeMenu } from "./PaneModeMenu";
import { t, tf } from "../lang";
import {
  detectProvider,
  leafName,
  listCrumbMenuDirs,
  pathSegments,
  remoteSchemeLabel,
  upPath,
  type FsEntry,
} from "../fsTypes";
import {
  activeDialog,
  activeDrag,
  activeMonoFont,
  activePaneId,
  activeSansFont,
  activeWorkspaceTabId,
  addPaneRelative,
  addWorkspaceTab,
  allPaneIds,
  paneViewMode,
  backendLive,
  cancelInlineRename,
  clipboard,
  closePane,
  commitInlineRename,
  contextMenuItems,
  copyOrCutSelection,
  copyTextToClipboard,
  createFolderInline,
  currentPath,
  density,
  dirs,
  drives,
  entryFullPath,
  entryRowKey,
  equalizePanes,
  fileBadgeStyle,
  getPaneSelectionMeta,
  getPaneState,
  getShellIconAccent,
  goUp,
  iconScale,
  inlineRename,
  invertSelectionInActivePane,
  invokeOpenWithApp,
  loadOpenWithApps,
  loadSubdirsForCrumb,
  MAX_PANES,
  middleClickFolder,
  MIN_COL_DATE_W,
  COMPACT_COL_PAD,
  compactColumnWidth,
  DEFAULT_COL_MOD_W,
  DEFAULT_COL_PAD,
  DEFAULT_COL_SIZE_W,
  DEFAULT_COL_TYPE_W,
  isCompactPaneColumns,
  navigatePane,
  clearAddressError,
  createFileFromTemplate,
  newItemModal,
  newTemplates,
  openEntry,
  openPathInOtherPane,
  openSystemShellMenu,
  openTerminalInDir,
  openWithCache,
  openWithEntry,
  paneClickMode,
  paneCount,
  pasteToActivePane,
  pendingScrollReveal,
  addEntryToLeftDock,
  addPathToDockBlock,
  freeDockGroups,
  isLaunchableEntryName,
  isProgramEntryName,
  menuItemAppliesToScene,
  pushToast,
  quickLookOpen,
  rafCoalesce,
  refreshNewTemplates,
  refreshPane,
  registerOwlPerch,
  renameSelectionEnd,
  resetPaneColumns,
  restoreSelectedFromTrash,
  revealEntryInExplorer,
  runEntryAsAdmin,
  roundedCorners,
  rowStripes,
  selectAllInActivePane,
  selectEntry,
  showEntryProperties,
  showFileIcons,
  showHidden,
  showPaneGridLines,
  showSystemShellMenu,
  sortedEntries,
  startDrag,
  startInlineRename,
  subdirCache,
  toggleSort,
  tokens,
  trashSelected,
  treeRowsForPane,
  type TreeRowItem,
  treeSelectedPath,
  treeSelectRow,
  treeToggleDir,
  uiFs,
  uiRadius,
  updateInlineRenameDraft,
  updatePane,
  yaziLinemode,
  fileDrag,
  fileDragEffect,
  finishFileDrag,
  startOutboundDrag,
  dropDestination,
  dropExternalFiles,
  refreshActivePreview,
  type SortKey,
} from "../state";
import {
  applyMarquee,
  autoScrollStep,
  clampScrollOffset,
  FILE_DRAG_THRESHOLD_PX,
  GRID_CARD_H,
  GRID_GAP,
  GRID_PAD,
  gridCellsInBand,
  gridColumns,
  itemIndexAt,
  outsideWindow,
  paneContentHeight,
  pointInRect,
  rectFromPoints,
  rowsInBand,
  type Rect,
} from "../fileDrag";
import {
  badgePaletteForEntry,
  FONT_MONO,
  FONT_SANS,
} from "../theme";
import {
  clearActiveTooltip,
  enterCursorTip,
  hasActiveOrPendingCursorTip,
  leaveCursorTip,
  moveCursorTip,
  tip,
} from "./Tip";

function ctxItemStyle() {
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

function ctxPopupStyle(width = 236) {
  return {
    width,
    padding: 4,
    borderRadius: uiRadius(5),
    backgroundColor: tokens().raised,
    borderWidth: 1,
    borderColor: tokens().borderStrong,
    boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
    gap: 1,
  };
}

function HeaderCol(props: {
  label: string;
  sortKey: SortKey;
  paneSortKey: () => SortKey;
  paneSortDir: () => "asc" | "desc";
  width?: () => number;
  flex?: number;
  alignRight?: boolean;
  /** Horizontal padding override (compact multi-pane columns use 1px). */
  padX?: () => number;
  testID?: string;
  onPress: () => void;
}) {
  const active = () => props.paneSortKey() === props.sortKey;
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      role="button"
      tooltip={tip(tf("Sort by {column}", { column: t(props.label) }))}
      hoverStyle={{ backgroundColor: tokens().hover }}
      style={{
        width: props.width ? props.width() : undefined,
        flex: props.flex,
        minWidth: props.flex ? 100 : undefined,
        height: "100%",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: props.alignRight ? "flex-end" : "flex-start",
        gap: 4,
        paddingLeft: props.flex ? 10 : (props.padX?.() ?? 8),
        paddingRight: props.flex ? 8 : (props.padX?.() ?? 8),
        flexShrink: props.flex ? 1 : 0,
        overflow: props.flex ? undefined : "hidden",
        cursor: "pointer",
      }}
    >
      <Text
        style={{
          color: active() ? tokens().text : tokens().muted,
          fontFamily: activeSansFont(),
          fontSize: uiFs(12),
          fontWeight: active() ? 700 : 600,
          textAlignVertical: "center",
        }}
      >
        {t(props.label)}
      </Text>
      <If when={active()}>
        <View
          style={{
            height: 16,
            borderRadius: uiRadius(5),
            paddingLeft: 4,
            paddingRight: 4,
            backgroundColor: tokens().accentSoft,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              color: tokens().accent,
              fontFamily: activeMonoFont(),
              fontSize: 10,
              fontWeight: 700,
              textAlignVertical: "center",
            }}
          >
            {props.paneSortDir() === "asc" ? "▲" : "▼"}
          </Text>
        </View>
      </If>
    </View>
  );
}

function ColResizeDivider(props: {
  paneId: () => string;
  col: "type" | "size" | "modified" | "ext" | "created" | "attributes";
  currentWidth: () => number;
}) {
  const dragging = () => {
    const d = activeDrag();
    return (
      d?.kind === "col" && d.paneId === props.paneId() && d.col === props.col
    );
  };
  return (
    <View
      tooltip={tip(t("Drag to resize column · Double-click to reset"))}
      hitSlop={4}
      onPressDown={(e) => {
        if (e.clickCount >= 2) {
          resetPaneColumns(props.paneId(), props.col);
        } else {
          startDrag({
            kind: "col",
            paneId: props.paneId(),
            col: props.col,
            invertDelta: true,
            startX: e.pagePosition.x,
            startW: props.currentWidth(),
          });
        }
      }}
      hoverStyle={{ backgroundColor: tokens().accent }}
      style={{
        width: 1,
        height: "100%",
        backgroundColor: dragging() ? tokens().accent : tokens().gridLine,
        cursor: "col-resize",
        flexShrink: 0,
      }}
    />
  );
}

/** Matches original GPUI `colored_size_label`: digits neutral, MB blue, GB/TB red/danger. */
function ColoredSizeText(props: { label: () => string; selected: () => boolean }) {
  const color = () => {
    if (props.selected()) return tokens().text;
    const s = props.label();
    if (s.endsWith("GB") || s.endsWith("TB")) return tokens().danger;
    if (s.endsWith("MB")) return tokens().blue;
    return tokens().muted;
  };
  return (
    <Text
      style={{
        numberOfLines: 1,
        flex: 1,
        textAlign: "right",
        color: color(),
        fontFamily: activeMonoFont(),
        fontSize: uiFs(12),
        textAlignVertical: "center",
      }}
    >
      {props.label()}
    </Text>
  );
}

function menuVerbEnabled(id: string): boolean {
  if (showSystemShellMenu()) return true;
  const item = contextMenuItems().find((it) => it.id === id);
  return item ? item.enabled : true;
}

function highlightEntryForContextMenu(
  paneId: string,
  entry: FsEntry,
  overrideFullPath?: string,
  overrideParentDir?: string,
) {
  clearActiveTooltip();
  activePaneId.set(paneId);
  const pane = getPaneState(paneId);
  if (overrideFullPath) {
    treeSelectedPath.update((prev) => ({ ...prev, [paneId]: overrideFullPath }));
    const rootPath = currentPath(pane).toLowerCase().replace(/\\+$/, "");
    const parentNorm = (overrideParentDir ?? "").toLowerCase().replace(/\\+$/, "");
    if (!overrideParentDir || parentNorm === rootPath) {
      if (!pane.selectedNames.includes(entry.name)) {
        selectEntry(paneId, entry.name);
      }
    }
    return;
  }
  if (!pane.selectedNames.includes(entry.name)) {
    selectEntry(paneId, entry.name);
  }
}

function isRenamingEntry(
  paneId: string,
  dirPath: string,
  fullPath: string,
  name: string,
): boolean {
  const cur = inlineRename();
  if (!cur || cur.paneId !== paneId || cur.name !== name) return false;
  if (cur.fullPath && fullPath) {
    return cur.fullPath.toLowerCase() === fullPath.toLowerCase();
  }
  return cur.dirPath.toLowerCase() === dirPath.toLowerCase();
}

function InlineRenameInput(props: { testID: string; centered?: boolean }) {
  let inputRef: InputRef | null = null;
  let userEdited = false;
  let cancelSelection: (() => void) | null = null;
  const mountedAt = Date.now();
  keymap.bind(
    "escape",
    () => {
      if (inlineRename()) cancelInlineRename();
    },
    { when: "always", overFocused: true },
  );
  BackHandler.on("press", () => {
    if (!inlineRename()) return false;
    cancelInlineRename();
    return true;
  });
  // Files: the stem (Explorer's rule); folders: the whole name.
  const nameRange = (): [number, number] | null => {
    const cur = inlineRename();
    return cur ? [0, renameSelectionEnd(cur.name, cur.isFolder)] : null;
  };
  // `selectTextOnFocus` highlights the whole name natively as the focus
  // arrives (what workspace tabs rely on); the keeper then narrows a file's
  // selection to its stem once the platform applies it.
  const selectName = () => {
    cancelSelection?.();
    cancelSelection = scheduleSelection(() => inputRef, nameRange, () => userEdited);
  };
  return (
    <View
      style={{
        flex: props.centered ? undefined : 1,
        width: props.centered ? "100%" : undefined,
        minWidth: 48,
      }}
    >
      <Input
        testID={props.testID}
        ref={(r: InputRef) => {
          inputRef = r;
          queueMicrotask(() => {
            try {
              r.focus();
            } catch {}
          });
          selectName();
        }}
        value={inlineRename()?.draft ?? ""}
        autoFocus
        selectTextOnFocus
        onFocus={() => selectName()}
        onChange={(e) => {
          userEdited = true;
          cancelSelection?.();
          updateInlineRenameDraft(e.value);
        }}
        onSubmit={(e) => commitInlineRename(e.text)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            cancelInlineRename();
          }
        }}
        onKeyPress={(e) => {
          if (e.key.toLowerCase() === "escape") {
            cancelInlineRename();
          }
        }}
        onBlur={() => {
          // The platform settling the focus right after mount (a closing
          // context menu, the row re-rendering) is not the user leaving:
          // take the focus back and keep the name selected.
          if (!userEdited && Date.now() - mountedAt < SETTLE_BLUR_MS) {
            try {
              inputRef?.focus();
            } catch {}
            selectName();
            return;
          }
          commitInlineRename();
        }}
        style={{
          width: "100%",
          minWidth: 48,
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
          caretColor: tokens().accent,
          fontFamily: activeSansFont(),
          fontSize: uiFs(12),
          textAlign: props.centered ? "center" : "left",
        }}
      />
      <Overlay
        style={{ pointerEvents: "none", width: 0, height: 0 }}
        onCancel={() => cancelInlineRename()}
      />
    </View>
  );
}

interface SharedEntryCtxTarget {
  entry: FsEntry;
  x: number;
  y: number;
  overrideFullPath?: string;
  overrideParentDir?: string;
}

/**
 * Single shared right-click menu host per FilePane (FE-02):
 * zero per-row `<ContextMenu>` wrappers, zero menu nodes mounted while closed.
 */
function SharedEntryContextMenuHost(props: {
  paneId: () => string;
  target: () => SharedEntryCtxTarget | null;
  onClose: () => void;
}) {
  const entry = () => props.target()?.entry;
  const fullPath = () => {
    const tgt = props.target();
    if (!tgt) return "";
    if (tgt.overrideFullPath) return tgt.overrideFullPath;
    const base = tgt.overrideParentDir ?? currentPath(getPaneState(props.paneId()));
    return entryFullPath(base, tgt.entry);
  };
  const targetDir = () => {
    const tgt = props.target();
    if (!tgt) return "";
    if (tgt.entry.kind === "folder") return fullPath();
    return tgt.overrideParentDir ?? currentPath(getPaneState(props.paneId()));
  };
  const openWithApps = () =>
    openWithCache()[fullPath().trim().toLowerCase()] ?? [];
  const isArchiveFile = () => {
    const e = entry();
    if (!e) return false;
    return (
      e.kind === "file" &&
      (e.extCategory === "archive" ||
        /\.(zip|7z|rar|tar|gz)$/i.test(e.name))
    );
  };

  const isTrashPane = () =>
    detectProvider(currentPath(getPaneState(props.paneId()))) === "trash";

  type ResolvedMenuSlot = {
    key: string;
    kind: "verb" | "separator";
    id: string;
  };

  // Follows Settings → Menus order, enabled toggles, scene scope, and custom
  // separators 1:1 so the real right-click menu matches the live preview.
  const orderedEntryMenuSlots = (): ResolvedMenuSlot[] => {
    const e = entry();
    if (!e) return [];
    const isFolder = e.kind === "folder";
    const scene = isFolder
      ? "folders"
      : isProgramEntryName(e.name)
        ? "programs"
        : "files";
    const isArch = isArchiveFile();
    const inTrash = isTrashPane();
    const raw: ResolvedMenuSlot[] = [];
    let quickAccessEmitted = false;

    for (const item of contextMenuItems()) {
      if (item.kind === "separator") {
        if (item.enabled !== false) {
          raw.push({ key: item.id, kind: "separator", id: item.id });
        }
        continue;
      }
      if (!item.enabled) continue;
      if (!menuItemAppliesToScene(item, scene)) continue;
      if (item.id === "extract-here" && !isArch) continue;
      if (item.id === "permanent-delete" && inTrash) continue;
      if (
        item.id === "pin-places" ||
        item.id === "send-file-dock" ||
        item.id === "send-apps-dock"
      ) {
        if (quickAccessEmitted) continue;
        quickAccessEmitted = true;
        raw.push({ key: "quick-access-submenu", kind: "verb", id: "quick-access-submenu" });
        continue;
      }
      raw.push({ key: item.id, kind: "verb", id: item.id });
    }

    // Collapse consecutive, leading, and trailing separators.
    const clean: ResolvedMenuSlot[] = [];
    for (const slot of raw) {
      if (slot.kind === "separator") {
        if (clean.length === 0 || clean[clean.length - 1].kind === "separator") continue;
      }
      clean.push(slot);
    }
    while (clean.length > 0 && clean[clean.length - 1].kind === "separator") {
      clean.pop();
    }
    return clean;
  };

  const renderOrderedSlot = (slot: () => ResolvedMenuSlot): JSX.Element => {
    const s = slot();
    if (s.kind === "separator") {
      return (
        <MenuSeparator
          style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
        />
      );
    }
    const curTarget = () => props.target();
    switch (s.id) {
      case "open":
        return (
          <MenuItem
            onSelect={() => {
              const t0 = curTarget();
              if (t0) openEntry(props.paneId(), t0.entry, t0.overrideParentDir);
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="open" size={15} color={tokens().accent} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12, fontWeight: 600 }}>
              {t("Open")}
            </Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>
              Enter
            </Text>
          </MenuItem>
        );
      case "run-as-admin":
        return (
          <MenuItem
            onSelect={() => {
              const t0 = curTarget();
              if (t0) runEntryAsAdmin(props.paneId(), t0.entry, t0.overrideParentDir);
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="alert" size={15} color={tokens().amber} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Run as Administrator")}
            </Text>
          </MenuItem>
        );
      case "open-with":
        return (
          <Submenu
            offset={4}
            trigger={
              <View
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={ctxItemStyle()}
              >
                <SvgIcon name="open" size={15} color={tokens().blue} />
                <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                  {t("Open with")}
                </Text>
                <SvgIcon name="chevronRight" size={12} color={tokens().muted} />
              </View>
            }
          >
            <Each of={openWithApps()} key={(app) => `${app.progId ?? ""}-${app.name}`}>
              {(app) => (
                <MenuItem
                  onSelect={() => invokeOpenWithApp(fullPath(), app())}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={ctxItemStyle()}
                >
                  <If
                    when={Boolean(app().iconUri)}
                    else={<SvgIcon name="open" size={14} color={tokens().iconFg} />}
                  >
                    <Image
                      src={app().iconUri!}
                      style={{ width: 15, height: 15, objectFit: "contain", flexShrink: 0 }}
                    />
                  </If>
                  <Text
                    style={{
                      flex: 1,
                      numberOfLines: 1,
                      color: tokens().text,
                      fontSize: 12,
                      fontWeight: app().isDefault ? 600 : 400,
                    }}
                  >
                    {app().name}
                  </Text>
                  <If when={app().isDefault}>
                    <Text style={{ color: tokens().accent, fontFamily: FONT_MONO, fontSize: 10, fontWeight: 700 }}>
                      {t("Default")}
                    </Text>
                  </If>
                </MenuItem>
              )}
            </Each>
            <If when={openWithApps().length > 0}>
              <MenuSeparator
                style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
              />
            </If>
            <MenuItem
              onSelect={() => {
                const t0 = curTarget();
                if (t0) openWithEntry(props.paneId(), t0.entry, t0.overrideParentDir);
              }}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={ctxItemStyle()}
            >
              <SvgIcon name="settings" size={14} color={tokens().accent} />
              <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                {t("Choose another app...")}
              </Text>
            </MenuItem>
            <MenuItem
              onSelect={() =>
                invokeOpenWithApp(fullPath(), null, { systemDialog: true })
              }
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={ctxItemStyle()}
            >
              <SvgIcon name="sliders" size={14} color={tokens().muted} />
              <Text style={{ flex: 1, color: tokens().muted, fontSize: 12 }}>
                Windows Open With Dialog...
              </Text>
            </MenuItem>
          </Submenu>
        );
      case "open-other-pane":
        return (
          <MenuItem
            onSelect={() => openPathInOtherPane(targetDir(), props.paneId())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="splitRight" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Open in Other Pane")}
            </Text>
          </MenuItem>
        );
      case "open-new-tab":
        return (
          <MenuItem
            onSelect={() => addWorkspaceTab(targetDir())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="plusBare" size={15} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Open in New Tab")}
            </Text>
          </MenuItem>
        );
      case "split-right":
        return (
          <MenuItem
            onSelect={() => addPaneRelative("right", targetDir(), props.paneId())}
            disabled={paneCount() >= MAX_PANES}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="paneAdd" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Split Right with Path")}
            </Text>
          </MenuItem>
        );
      case "quick-look":
        return (
          <MenuItem
            onSelect={() => quickLookOpen.set(true)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="quickLook" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Quick Look")}
            </Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>
              Space
            </Text>
          </MenuItem>
        );
      case "edit-file":
        return (
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "fileEditor", editable: true })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="editFile" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Edit File")}
            </Text>
          </MenuItem>
        );
      case "reveal":
        return (
          <MenuItem
            onSelect={() => {
              const t0 = curTarget();
              if (t0) revealEntryInExplorer(props.paneId(), t0.entry, t0.overrideParentDir);
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="folder" size={15} color={tokens().amber} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Reveal in Explorer")}
            </Text>
          </MenuItem>
        );
      case "properties":
        return (
          <MenuItem
            onSelect={() => {
              const t0 = curTarget();
              if (t0) showEntryProperties(props.paneId(), t0.entry, t0.overrideParentDir);
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="info" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Properties")}
            </Text>
          </MenuItem>
        );
      case "copy-path":
        return (
          <MenuItem
            onSelect={() => copyTextToClipboard(fullPath(), "Copied full path")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Copy Path")}
            </Text>
          </MenuItem>
        );
      case "copy-name":
        return (
          <MenuItem
            onSelect={() => {
              const e = entry();
              if (e) copyTextToClipboard(e.name, "Copied name");
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="copy" size={15} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Copy Name")}
            </Text>
          </MenuItem>
        );
      case "quick-access-submenu":
        return (
          <Submenu
            offset={4}
            trigger={
              <View
                testID="ctx-add-to-quick-access"
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={ctxItemStyle()}
              >
                <SvgIcon name="pin" size={15} color={tokens().blue} />
                <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                  {t("Add to Quick Access")}
                </Text>
                <SvgIcon name="chevronRight" size={12} color={tokens().muted} />
              </View>
            }
          >
            <Each of={freeDockGroups()} key={(g) => g.blockId}>
              {(g) => (
                <MenuItem
                  testID={`ctx-add-to-group-${g().blockId}`}
                  onSelect={() => {
                    const e = entry();
                    if (e) addPathToDockBlock(g().blockId, fullPath(), e);
                  }}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={ctxItemStyle()}
                >
                  <SvgIcon
                    name={g().icon ?? (g().kind === "apps" ? "terminal" : "fileText")}
                    size={15}
                    color={g().color ?? tokens().iconFg}
                  />
                  <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{g().label}</Text>
                </MenuItem>
              )}
            </Each>
            <MenuSeparator
              style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
            />
            <MenuItem
              testID="ctx-add-to-new-group"
              onSelect={() => {
                const e = entry();
                if (!e) return;
                activeDialog.set({
                  kind: "newDockGroup",
                  groupKind: isLaunchableEntryName(e.name) ? "apps" : "file",
                  addPath: fullPath(),
                  addEntry: e,
                });
              }}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={ctxItemStyle()}
            >
              <SvgIcon name="plusBare" size={15} color={tokens().accent} />
              <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("New group...")}</Text>
            </MenuItem>
          </Submenu>
        );
      case "copy":
        return (
          <MenuItem
            onSelect={() => copyOrCutSelection("copy")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="copy" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Copy")}
            </Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>Ctrl+C</Text>
          </MenuItem>
        );
      case "cut":
        return (
          <MenuItem
            onSelect={() => copyOrCutSelection("cut")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="cut" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Cut")}
            </Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>Ctrl+X</Text>
          </MenuItem>
        );
      case "paste":
        return (
          <MenuItem
            onSelect={pasteToActivePane}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="paste" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Paste")}
            </Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>Ctrl+V</Text>
          </MenuItem>
        );
      case "rename":
        return (
          <MenuItem
            onSelect={() => {
              const t0 = curTarget();
              if (t0) startInlineRename(props.paneId(), t0.entry.name, t0.overrideParentDir);
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="rename" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Rename")}
            </Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>F2</Text>
          </MenuItem>
        );
      case "new-folder":
        return (
          <MenuItem
            onSelect={() => createFolderInline(props.paneId())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="newFolder" size={15} color={tokens().amber} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("New Folder")}
            </Text>
          </MenuItem>
        );
      case "pack-files":
        return (
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "packFiles" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="zip" size={15} color={tokens().violet} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Compress to ZIP...")}
            </Text>
          </MenuItem>
        );
      case "extract-here":
        return (
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "extractArchive" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="extract" size={15} color={tokens().violet} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Extract Here / Extract To...")}
            </Text>
          </MenuItem>
        );
      case "checksums":
        return (
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "checksums", mode: "create" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="checksum" size={15} color={tokens().emerald} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Create Checksums...")}
            </Text>
          </MenuItem>
        );
      case "open-powershell":
        return (
          <MenuItem
            onSelect={() => openTerminalInDir(targetDir(), "powershell")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="terminal" size={15} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Open PowerShell Here")}
            </Text>
          </MenuItem>
        );
      case "open-terminal":
        return (
          <MenuItem
            onSelect={() => openTerminalInDir(targetDir(), "terminal")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="terminal" size={15} color={tokens().emerald} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Open in Terminal")}
            </Text>
          </MenuItem>
        );
      case "refresh":
        return (
          <MenuItem
            onSelect={() => refreshPane(props.paneId())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="refresh" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Refresh")}
            </Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>F5</Text>
          </MenuItem>
        );
      case "open-system-menu":
        return (
          <MenuItem
            onSelect={() => {
              const t0 = curTarget();
              if (t0) openSystemShellMenu(props.paneId(), t0.entry, t0.overrideParentDir);
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="sliders" size={15} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              {t("Open system menu...")}
            </Text>
          </MenuItem>
        );
      case "delete":
        return (
          <MenuItem
            destructive
            onSelect={() => trashSelected(false)}
            hoverStyle={{ backgroundColor: tokens().dangerSoft }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="trash" size={15} color={tokens().danger} />
            <Text style={{ flex: 1, color: tokens().danger, fontSize: 12, fontWeight: 600 }}>
              {isTrashPane()
                ? t("Delete Permanently")
                : t("Move to Recycle Bin")}
            </Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>Del</Text>
          </MenuItem>
        );
      case "permanent-delete":
        return (
          <MenuItem
            destructive
            onSelect={() => trashSelected(true)}
            hoverStyle={{ backgroundColor: tokens().dangerSoft }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="alert" size={15} color={tokens().danger} />
            <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>
              {t("Delete Permanently...")}
            </Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>Shift+Del</Text>
          </MenuItem>
        );
      default:
        return <View style={{ height: 0 }} />;
    }
  };

  return (
    <Menu
      open={props.target() !== null}
      onOpenChange={(ev) => {
        if (!ev.open) props.onClose();
      }}
      placement="bottom"
      align="start"
      offset={2}
      popupStyle={ctxPopupStyle(246)}
      trigger={
        <View
          style={{
            position: "absolute",
            left: props.target()?.x ?? 0,
            top: props.target()?.y ?? 0,
            width: 1,
            height: 1,
            pointerEvents: "none",
          }}
        />
      }
    >
      <If when={props.target() !== null}>
        <If when={isTrashPane()}>
          <MenuItem
            onSelect={restoreSelectedFromTrash}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="undo" size={15} color={tokens().emerald} />
            <Text style={{ flex: 1, color: tokens().emerald, fontSize: 12, fontWeight: 600 }}>
              {t("Restore from Recycle Bin")}
            </Text>
          </MenuItem>
          <MenuSeparator
            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
          />
        </If>
        <Each of={orderedEntryMenuSlots()} key={(slot) => slot.key}>
          {(slot) => renderOrderedSlot(slot)}
        </Each>
      </If>
    </Menu>
  );
}

/**
 * A pane hosts Files, Task Manager or Disk Scanner (decision 0062). The mode
 * is per pane and never changes its path, so Files is restored as it was.
 */
export function FilePane(props: { paneId: () => string }) {
  return (
    <If
      when={paneViewMode(props.paneId()) === "files"}
      else={
        <LazyGate
          when={() => paneViewMode(props.paneId()) !== "files"}
          load={() => import("./SystemPanes")}
          render={(mod) => <mod.SystemPane paneId={props.paneId} />}
        />
      }
    >
      <FilesPaneBody paneId={props.paneId} />
    </If>
  );
}

// --- Drop zones shared by every pane (ADR 0076) ---------------------------

/** Space kept below the last row so a band can always start on blank list space. */
const MARQUEE_STRIP_PX = 40;

export type PaneDropZone = {
  /** The pane's list viewport in window coordinates (measured). */
  box: Rect | null;
  measure: () => void;
  mode: () => "details" | "grid" | "tree";
  rowH: () => number;
  scrollY: () => number;
  entries: () => FsEntry[];
};

const paneDropZones = new Map<string, PaneDropZone>();
let fileDragJustEnded = 0;

/** Drops a pane's zone from the registry if it is still the registered one. */
export function unregisterPaneDropZone(zone: PaneDropZone) {
  for (const [id, z] of paneDropZones) {
    if (z === zone) paneDropZones.delete(id);
  }
}

/** Registers (or moves) a pane's zone under `id`, one key per zone. */
export function registerPaneDropZone(id: string, zone: PaneDropZone) {
  if (paneDropZones.get(id) === zone) return;
  unregisterPaneDropZone(zone);
  paneDropZones.set(id, zone);
}

/** Re-measures every live pane's drop zone; a failing one never stops the others. */
export function remeasureDropZones() {
  const live = new Set(allPaneIds());
  for (const [id, z] of [...paneDropZones]) {
    if (!live.has(id)) continue;
    try {
      z.measure();
    } catch {
      z.box = null;
    }
  }
}

/** Test hook: the pane ids with a registered drop zone. */
export function registeredDropZoneIds(): string[] {
  return [...paneDropZones.keys()];
}

/** The pane (and folder row, if any) under a window point. */
function hitDropTarget(
  x: number,
  y: number,
  drag: { sourcePaneId: string; names: string[] } | null,
): { paneId: string; dir: string; folderName?: string } | null {
  const live = new Set(allPaneIds());
  for (const [paneId, z] of paneDropZones) {
    const b = z.box;
    if (!live.has(paneId) || !b || !pointInRect(x, y, b)) continue;
    const list = z.entries();
    const idx = itemIndexAt(z.mode(), x - b.x, y - b.y + z.scrollY(), {
      rowH: z.rowH(),
      width: b.w,
      count: list.length,
    });
    const e = idx === null ? null : list[idx];
    const dir = currentPath(getPaneState(paneId));
    const dragged = Boolean(
      e && drag && drag.sourcePaneId === paneId && drag.names.includes(e.name),
    );
    if (e && e.kind === "folder" && !dragged) return { paneId, dir, folderName: e.name };
    return { paneId, dir };
  }
  return null;
}

let foreignCheckBusy = false;
let lastForeignCheckAt = 0;

/** Pointer moved during a row drag: retarget, or hand the drag to Windows once it leaves the window or enters another app. */
function moveFileDrag(
  x: number,
  y: number,
  modifiers?: { control?: boolean; shift?: boolean },
) {
  const d = fileDrag();
  if (!d) return;
  const nextMods = modifiers
    ? { control: Boolean(modifiers.control), shift: Boolean(modifiers.shift) }
    : d.modifiers;
  const outside = outsideWindow(x, y, windowSize());
  if (d.outbound) {
    // Windows owns a live outbound drag; the mock can come back in.
    if (backendLive() || outside) return;
  }
  if (outside) {
    fileDrag.set({ ...d, x, y, modifiers: nextMods });
    startOutboundDrag();
    return;
  }
  if (backendLive() && !foreignCheckBusy && Date.now() - lastForeignCheckAt >= 24) {
    foreignCheckBusy = true;
    lastForeignCheckAt = Date.now();
    backend
      .cursorOverOtherWindow()
      .then((res) => {
        const cur = fileDrag();
        if (res?.overOther && cur && !cur.outbound) {
          startOutboundDrag();
        }
      })
      .catch(() => {})
      .finally(() => {
        foreignCheckBusy = false;
      });
  }
  const target = hitDropTarget(x, y, d);
  const effect = target
    ? fileDragEffect(
        d.sourceDir,
        dropDestination(target.paneId, target.folderName),
        nextMods,
        Boolean(target.folderName),
      )
    : nextMods.control
      ? "copy"
      : nextMods.shift
        ? "move"
        : d.effect;
  fileDrag.set({ ...d, x, y, modifiers: nextMods, target, effect, outbound: false });
}

function FilesPaneBody(props: { paneId: () => string }) {
  const draftPath = signal("");
  let panePerchRef: ViewRef | null = null;
  const pane = () => getPaneState(props.paneId());
  const isActive = computed(() => activePaneId() === props.paneId());
  const viewModeSig = computed(() => pane().viewMode);
  const measurePanePerch = () => {
    if (!isActive()) return;
    measureView(panePerchRef)
      .then((m) => {
        if (m && isActive()) {
          registerOwlPerch("pane", {
            x: m.pagePosition.x,
            y: m.pagePosition.y,
            w: m.bounds.size.width,
            h: m.bounds.size.height,
          });
        }
      })
      .catch(() => {});
  };
  const paneIdx = computed(() => Math.max(1, allPaneIds().indexOf(props.paneId()) + 1));
  const path = computed(() => currentPath(pane()));
  const provider = computed(() => detectProvider(path()));
  const parentPath = computed(() => upPath(path(), backendLive()));
  const entries = computed(() => sortedEntries(pane()));
  const isRounded = () => roundedCorners();
  const selectedSet = computed(() => getPaneSelectionMeta(pane()).set);
  const rowH = computed(() =>
    density() === "compact" ? 24 : density() === "comfy" ? 34 : 28,
  );
  const entryCtxTarget = signal<SharedEntryCtxTarget | null>(null);
  const bgMenuOpen = signal(false);
  const EMPTY_ENTRIES: FsEntry[] = [];
  const EMPTY_TREE_ROWS: TreeRowItem[] = [];
  const paneBodyW = signal(720);
  const compactListCols = computed(() =>
    Math.max(1, Math.floor((Math.max(220, paneBodyW()) - 12 + 4) / (248 + 4))),
  );
  const gridColsSig = computed(() => gridColumns(paneBodyW()));
  const showColTypeSig = computed(() => pane().showColType);
  const showColSizeSig = computed(() => pane().showColSize);
  const showColModSig = computed(() => pane().showColMod);
  const showColExtSig = computed(() => pane().showColExt);
  const showColCreatedSig = computed(() => pane().showColCreated);
  const showColAttrsSig = computed(() => pane().showColAttrs);
  const hasExtraDetailsCols = computed(
    () => showColExtSig() || showColCreatedSig() || showColAttrsSig(),
  );

  const openEntryContextMenu = (
    ev: { pagePosition?: { x: number; y: number } } | undefined,
    entry: FsEntry,
    overrideFullPath?: string,
    overrideParentDir?: string,
  ) => {
    clearActiveTooltip();
    highlightEntryForContextMenu(
      props.paneId(),
      entry,
      overrideFullPath,
      overrideParentDir,
    );
    if (showSystemShellMenu() && backendLive()) {
      entryCtxTarget.set(null);
      openSystemShellMenu(props.paneId(), entry, overrideParentDir, 40);
      return;
    }
    const base = overrideParentDir ?? path();
    const full = overrideFullPath ?? entryFullPath(base, entry);
    if (entry.kind === "file") {
      loadOpenWithApps(full);
    }
    const b = zone.box;
    const x = ev?.pagePosition
      ? Math.max(0, Math.round(ev.pagePosition.x - (b?.x ?? 0)))
      : 48;
    const y = ev?.pagePosition
      ? Math.max(0, Math.round(ev.pagePosition.y - (b?.y ?? 0)))
      : 48;
    entryCtxTarget.set({ entry, x, y, overrideFullPath, overrideParentDir });
  };

  // --- Drag-drop zone, row drag and marquee (ADR 0076) ---
  let zoneRef: ViewRef | null = null;
  let scrollerRef: { scrollTo(o: { x?: number; y?: number; animated?: boolean }): void } | null =
    null;
  const scrollTop = signal(0);
  /** Remounts list scrollers per tab + directory (fresh offset 0). */
  const listMountKey = () => `${activeWorkspaceTabId()}|${path().toLowerCase()}`;
  let lastObservedTabId = activeWorkspaceTabId();
  effect(() => {
    const tabId = activeWorkspaceTabId();
    if (tabId !== lastObservedTabId) {
      lastObservedTabId = tabId;
      scrollTop.set(0);
      entryCtxTarget.set(null);
      bgMenuOpen.set(false);
      marquee.set(null);
      draftPath.set("");
    }
  });
  /** The list viewport's measured size (the drop zone the list fills). */
  const viewport = signal<{ w: number; h: number } | null>(null);
  const externalOver = signal(false);
  const marquee = signal<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    base: string[];
    additive: boolean;
  } | null>(null);
  const zone: PaneDropZone = {
    box: null,
    measure: () => measureZone(),
    mode: () => pane().viewMode as "details" | "grid" | "tree",
    rowH: () => rowH(),
    scrollY: () => scrollTop(),
    entries: () => entries(),
  };
  let zoneDisposed = false;
  const measureZone = () => {
    if (zoneDisposed) return;
    const id = props.paneId();
    // One body can show different panes (single mode): keep one key per zone.
    registerPaneDropZone(id, zone);
    measureView(zoneRef).then((m) => {
      if (zoneDisposed) return;
      zone.box = m
        ? { x: m.pagePosition.x, y: m.pagePosition.y, w: m.bounds.size.width, h: m.bounds.size.height }
        : null;
      if (zone.box) {
        const prev = viewport();
        if (
          !prev ||
          Math.abs(prev.w - zone.box.w) >= 2 ||
          Math.abs(prev.h - zone.box.h) >= 2
        ) {
          viewport.set({ w: zone.box.w, h: zone.box.h });
        }
      }
    });
  };
  // Pane ids repeat across workspace tabs, and only the active tab's panes
  // are mounted: a pane that goes away must leave the registry, or the next
  // row drag would measure its disposed view (ADR 0076, addendum 3).
  cleanup(() => {
    zoneDisposed = true;
    zone.box = null;
    unregisterPaneDropZone(zone);
  });
  // Keep the scroll offset inside the content. A virtualized list that keeps
  // an offset past its end, after its viewport grew (window restored or
  // maximized, a dock closed, a split dragged) or its listing got shorter,
  // shows only its last couple of rows at the top over blank space.
  const scrollToY = (y: number) => {
    try {
      scrollerRef?.scrollTo({ y, animated: false });
    } catch {}
    scrollTop.set(y);
  };
  /** The offset clamped to the current content, or null when it already fits. */
  const clampedScrollTop = (): number | null => {
    const vp = viewport();
    const st = scrollTop();
    if (!vp || st <= 0) return null;
    const mode = pane().viewMode as "details" | "grid" | "tree";
    const contentH = paneContentHeight(mode, {
      rowH: rowH(),
      width: vp.w,
      count: entries().length,
      footer: MARQUEE_STRIP_PX,
    });
    if (contentH === null) return null;
    const slack = mode === "grid" ? GRID_CARD_H + GRID_GAP : rowH();
    const next = clampScrollOffset(st, contentH, vp.h, slack);
    return next < st ? next : null;
  };
  effect(() => {
    if (clampedScrollTop() === null) return;
    // Decided again when it runs: a directory change in between resets the
    // offset to 0, and a stale clamp must not scroll the fresh list back down.
    queueMicrotask(() => {
      if (zoneDisposed) return;
      const next = clampedScrollTop();
      if (next !== null) scrollToY(next);
    });
  });
  // A directory opens at its top (its scroller is remounted, see
  // `listMountKey`), and a view switch mounts a fresh scroller at offset 0:
  // the tracked offset follows both instead of carrying over.
  let lastScrollKey: string | null = null;
  let scrollResetRaf: number | undefined;
  effect(() => {
    const key = `${activeWorkspaceTabId()}|${path().toLowerCase()}|${viewModeSig()}`;
    if (lastScrollKey === null) {
      lastScrollKey = key;
      return;
    }
    if (key === lastScrollKey) return;
    lastScrollKey = key;
    scrollToY(0);
    queueMicrotask(() => {
      if (!zoneDisposed) scrollToY(0);
    });
    if (typeof requestAnimationFrame === "function") {
      if (scrollResetRaf !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(scrollResetRaf);
      }
      scrollResetRaf = requestAnimationFrame(() => {
        scrollResetRaf = undefined;
        if (!zoneDisposed) scrollToY(0);
      });
    }
  });
  cleanup(() => {
    if (scrollResetRaf !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(scrollResetRaf);
      scrollResetRaf = undefined;
    }
  });
  // Inline rename (F2, New Folder) scrolls its row into view, so a new
  // folder sorted below the fold still shows its selected name.
  const revealIndex = (idx: number) => {
    const b = zone.box;
    if (!b || b.h <= 0 || pane().viewMode === "tree") return;
    let top: number;
    let bottom: number;
    if (pane().viewMode === "grid") {
      const row = Math.floor(idx / gridColumns(b.w));
      top = GRID_PAD + row * (GRID_CARD_H + GRID_GAP);
      bottom = top + GRID_CARD_H;
    } else {
      top = idx * rowH();
      bottom = top + rowH();
    }
    const st = scrollTop();
    const next = top < st ? top : bottom > st + b.h ? bottom - b.h : st;
    if (next === st) return;
    scrollerRef?.scrollTo({ y: next, animated: false });
    scrollTop.set(next);
  };
  effect(() => {
    const cur = inlineRename();
    if (!cur || cur.paneId !== props.paneId()) return;
    if (cur.dirPath.toLowerCase() !== path().toLowerCase()) return;
    const idx = entries().findIndex((e) => e.name === cur.name);
    if (idx >= 0) queueMicrotask(() => revealIndex(idx));
  });
  effect(() => {
    const rev = pendingScrollReveal();
    if (!rev || rev.paneId !== props.paneId()) return;
    if (
      rev.dirPath.replace(/[\\/]+$/, "").toLowerCase() !==
      path().replace(/[\\/]+$/, "").toLowerCase()
    ) {
      return;
    }
    const idx = entries().findIndex(
      (e) => e.name.toLowerCase() === rev.name.toLowerCase(),
    );
    if (idx >= 0) {
      queueMicrotask(() => {
        if (!zone.box || zone.box.h <= 0) {
          void measureView(zoneRef).then((m) => {
            if (m) {
              zone.box = {
                x: m.pagePosition.x,
                y: m.pagePosition.y,
                w: m.bounds.size.width,
                h: m.bounds.size.height,
              };
            }
            revealIndex(idx);
          });
        } else {
          revealIndex(idx);
        }
      });
    }
  });
  const dropHere = () => {
    if (externalOver()) return true;
    const tgt = fileDrag()?.target;
    return Boolean(tgt && tgt.paneId === props.paneId() && !tgt.folderName);
  };
  let lastPointer = { x: 0, y: 0 };
  let autoScrollTimer: ReturnType<typeof setInterval> | null = null;
  let pressedRowEntry: FsEntry | null = null;
  let activePanMode: "none" | "row" | "marquee" = "none";
  const toContent = (x: number, y: number) => {
    const b = zone.box ?? { x: 0, y: 0, w: 0, h: 0 };
    return { x: x - b.x, y: y - b.y + scrollTop() };
  };
  const marqueeBand = () => {
    const m = marquee();
    return m ? rectFromPoints(m.x0, m.y0, m.x1, m.y1) : null;
  };
  const applyBand = () => {
    const m = marquee();
    const band = marqueeBand();
    if (!m || !band) return;
    const list = entries();
    const idx =
      pane().viewMode === "grid"
        ? gridCellsInBand(band, zone.box?.w ?? 0, list.length)
        : rowsInBand(band, rowH(), list.length);
    const covered = idx.map((i) => list[i].name);
    const next = applyMarquee(m.base, covered, m.additive);
    const cur = pane().selectedNames;
    if (next.length === cur.length) {
      const curSet = getPaneSelectionMeta(pane()).set;
      let same = true;
      for (let i = 0; i < next.length; i++) {
        if (!curSet.has(next[i])) {
          same = false;
          break;
        }
      }
      if (same) return;
    }
    updatePane(props.paneId(), (p) => ({
      ...p,
      selectedNames: next,
      anchorName: covered[0] ?? p.anchorName,
    }));
  };
  const scheduleMarqueeMove = rafCoalesce((moveX: number, moveY: number) => {
    const m = marquee();
    if (!m) return;
    const p = toContent(moveX, moveY);
    batch(() => {
      marquee.set({ ...m, x1: p.x, y1: p.y });
      applyBand();
    });
  });
  const contentHeight = () => {
    const n = entries().length;
    if (pane().viewMode === "grid") {
      const cols = gridColumns(zone.box?.w ?? 0);
      return 2 * GRID_PAD + Math.ceil(n / cols) * (GRID_CARD_H + GRID_GAP);
    }
    return n * rowH() + MARQUEE_STRIP_PX;
  };
  const stopAutoScroll = () => {
    if (autoScrollTimer !== null) clearInterval(autoScrollTimer);
    autoScrollTimer = null;
  };
  const autoScrollTick = () => {
    const b = zone.box;
    const m = marquee();
    if (!b || !m) return stopAutoScroll();
    const step = autoScrollStep(lastPointer.y, b.y, b.h);
    const max = Math.max(0, contentHeight() - b.h);
    const next = Math.max(0, Math.min(max, scrollTop() + step));
    if (step === 0 || next === scrollTop()) return stopAutoScroll();
    scrollerRef?.scrollTo({ y: next, animated: false });
    scrollTop.set(next);
    const p = toContent(lastPointer.x, lastPointer.y);
    marquee.set({ ...m, x1: p.x, y1: p.y });
    applyBand();
  };
  const entryAtPoint = (x0: number, y0: number): FsEntry | null => {
    if (pressedRowEntry !== null) return pressedRowEntry;
    const b = zone.box;
    if (!b || !pointInRect(x0, y0, b)) return null;
    const idx = itemIndexAt(
      pane().viewMode as "details" | "grid" | "tree",
      x0 - b.x,
      y0 - b.y + scrollTop(),
      {
        rowH: rowH(),
        width: b.w,
        count: entries().length,
      },
    );
    return idx !== null ? entries()[idx] ?? null : null;
  };
  const shouldClaimPanePan = (g: { x0: number; y0: number; dx: number; dy: number }) => {
    if (Math.hypot(g.dx, g.dy) < FILE_DRAG_THRESHOLD_PX) return false;
    const hit = entryAtPoint(g.x0, g.y0);
    if (hit) {
      if (isRenamingEntry(props.paneId(), path(), entryFullPath(path(), hit), hit.name)) {
        return false;
      }
      pressedRowEntry = hit;
      activePanMode = "row";
      return true;
    }
    if (pane().viewMode !== "tree" && fileDrag() === null) {
      activePanMode = "marquee";
      return true;
    }
    return false;
  };
  // Single pane-level PanResponder for both row drag and marquee selection
  // (eliminates allocating a PanResponder + 9 closures per mounted list cell).
  const marqueePan = PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onStartShouldSetPanResponderCapture: () => {
      pressedRowEntry = null;
      activePanMode = "none";
      return false;
    },
    onMoveShouldSetPanResponderCapture: (_e: unknown, g: { x0: number; y0: number; dx: number; dy: number }) =>
      shouldClaimPanePan(g),
    onMoveShouldSetPanResponder: (_e: unknown, g: { x0: number; y0: number; dx: number; dy: number }) =>
      shouldClaimPanePan(g),
    onPanResponderGrant: (
      e: { modifiers?: { control: boolean; shift: boolean } },
      g: { x0: number; y0: number; moveX: number; moveY: number },
    ) => {
      clearActiveTooltip();
      if (activePanMode === "row" && pressedRowEntry) {
        const name = pressedRowEntry.name;
        if (!selectedSet().has(name)) selectEntry(props.paneId(), name);
        const modifiers = {
          control: Boolean(e?.modifiers?.control),
          shift: Boolean(e?.modifiers?.shift),
        };
        fileDrag.set({
          sourcePaneId: props.paneId(),
          sourceDir: path(),
          names: getPaneState(props.paneId()).selectedNames.slice(),
          x: g.moveX,
          y: g.moveY,
          modifiers,
          target: null,
          effect: fileDragEffect(path(), path(), modifiers),
          outbound: false,
        });
        remeasureDropZones();
        return;
      }
      activePaneId.set(props.paneId());
      measureZone();
      const additive = Boolean(e?.modifiers?.control);
      const p0 = toContent(g.x0, g.y0);
      const p1 = toContent(g.moveX, g.moveY);
      lastPointer = { x: g.moveX, y: g.moveY };
      marquee.set({
        x0: p0.x,
        y0: p0.y,
        x1: p1.x,
        y1: p1.y,
        base: additive ? pane().selectedNames.slice() : [],
        additive,
      });
      applyBand();
    },
    onPanResponderMove: (
      e: { modifiers?: { control?: boolean; shift?: boolean } },
      g: { moveX: number; moveY: number },
    ) => {
      if (activePanMode === "row") {
        moveFileDrag(g.moveX, g.moveY, e?.modifiers);
        return;
      }
      if (!marquee()) return;
      lastPointer = { x: g.moveX, y: g.moveY };
      scheduleMarqueeMove(g.moveX, g.moveY);
      const b = zone.box;
      if (b && autoScrollStep(g.moveY, b.y, b.h) !== 0 && autoScrollTimer === null) {
        autoScrollTimer = setInterval(autoScrollTick, 40);
      }
    },
    onPanResponderRelease: () => {
      if (activePanMode === "row") {
        activePanMode = "none";
        pressedRowEntry = null;
        fileDragJustEnded = Date.now();
        finishFileDrag(true);
        return;
      }
      scheduleMarqueeMove.flush();
      stopAutoScroll();
      activePanMode = "none";
      pressedRowEntry = null;
      fileDragJustEnded = Date.now();
      marquee.set(null);
      refreshActivePreview();
    },
    onPanResponderTerminate: () => {
      if (activePanMode === "row") {
        activePanMode = "none";
        pressedRowEntry = null;
        fileDragJustEnded = Date.now();
        finishFileDrag(false);
        return;
      }
      scheduleMarqueeMove.cancel();
      stopAutoScroll();
      activePanMode = "none";
      pressedRowEntry = null;
      marquee.set(null);
    },
    onPanResponderTerminationRequest: () => false,
  }).panHandlers;
  const segs = () => pathSegments(path());

  const isCutEntry = (entry: FsEntry) => {
    const clip = clipboard();
    if (!clip || clip.mode !== "cut") return false;
    const base = path();
    if (clip.sourceDir && clip.sourceDir.toLowerCase() !== base.toLowerCase()) {
      return false;
    }
    return clip.items.some((it) => it.name === entry.name);
  };

  const handleRowPress = (
    e: {
      clickCount: number;
      modifiers: { control: boolean; shift: boolean };
    },
    entry: FsEntry,
  ) => {
    clearActiveTooltip();
    // A row drag or a band that just ended swallows the press it produced.
    if (fileDrag() !== null || Date.now() - fileDragJustEnded < 250) return;
    if (isRenamingEntry(props.paneId(), path(), entryFullPath(path(), entry), entry.name)) {
      return;
    }
    if (e.clickCount >= 2) {
      openEntry(props.paneId(), entry);
      return;
    }
    if (
      paneClickMode() === "open" &&
      !e.modifiers.control &&
      !e.modifiers.shift
    ) {
      selectEntry(props.paneId(), entry.name);
      openEntry(props.paneId(), entry);
      return;
    }
    selectEntry(props.paneId(), entry.name, {
      ctrl: e.modifiers.control,
      shift: e.modifiers.shift,
    });
  };

  const handleMiddleClickFolder = (
    e: { button?: string | null },
    entry: FsEntry,
  ) => {
    if (e.button === "middle" && entry.kind === "folder") {
      const target = entryFullPath(path(), entry);
      if (middleClickFolder() === "other_pane") {
        openPathInOtherPane(target, props.paneId());
      } else {
        addWorkspaceTab(target);
      }
    }
  };

  const findMatches = computed(() => {
    if (!pane().findOpen) return EMPTY_ENTRIES;
    const q = pane().findQuery.trim().toLowerCase();
    if (!q) return EMPTY_ENTRIES;
    const list = entries();
    const out: FsEntry[] = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].name.toLowerCase().includes(q)) out.push(list[i]);
    }
    return out;
  });

  const stepFind = (delta: -1 | 1) => {
    const matches = findMatches();
    if (matches.length === 0) return;
    const nextIdx =
      (pane().findIndex + delta + matches.length) % matches.length;
    updatePane(props.paneId(), (p) => ({ ...p, findIndex: nextIdx }));
    selectEntry(props.paneId(), matches[nextIdx].name);
  };

  const treeRows = computed(() => {
    if (pane().viewMode !== "tree") return EMPTY_TREE_ROWS;
    return treeRowsForPane(pane());
  });

  // Progressive 2-frame mount handoff for large directories (> 24 items):
  // separates old-view teardown / new-pane chrome mount (Frame 0) from initial
  // cell binding (Frame 1 -> Frame 2) so view switching and Add Pane stay <= 16.6ms/frame.
  const PROGRESSIVE_THRESHOLD = 24;
  const renderCap = signal<number>(
    entries().length > PROGRESSIVE_THRESHOLD ? 0 : Number.POSITIVE_INFINITY,
  );
  let renderCapRaf1: number | undefined;
  let renderCapRaf2: number | undefined;
  let renderCapRaf3: number | undefined;
  let renderCapRaf4: number | undefined;
  const cancelRenderCapRafs = () => {
    if (typeof cancelAnimationFrame === "function") {
      if (renderCapRaf1 !== undefined) cancelAnimationFrame(renderCapRaf1);
      if (renderCapRaf2 !== undefined) cancelAnimationFrame(renderCapRaf2);
      if (renderCapRaf3 !== undefined) cancelAnimationFrame(renderCapRaf3);
      if (renderCapRaf4 !== undefined) cancelAnimationFrame(renderCapRaf4);
    }
    renderCapRaf1 = undefined;
    renderCapRaf2 = undefined;
    renderCapRaf3 = undefined;
    renderCapRaf4 = undefined;
  };
  const scheduleProgressiveFill = (mode: string) => {
    cancelRenderCapRafs();
    if (entries().length <= PROGRESSIVE_THRESHOLD) {
      renderCap.set(Number.POSITIVE_INFINITY);
      return;
    }
    renderCap.set(0);
    const step1 = mode === "grid" ? 4 : mode === "list" ? 10 : 6;
    const step2 = mode === "grid" ? 8 : mode === "list" ? 20 : 12;
    const step3 = mode === "grid" ? 12 : mode === "list" ? 30 : 18;
    if (typeof requestAnimationFrame !== "function") {
      renderCap.set(Number.POSITIVE_INFINITY);
      return;
    }
    renderCapRaf1 = requestAnimationFrame(() => {
      renderCapRaf1 = undefined;
      renderCap.set(step1);
      renderCapRaf2 = requestAnimationFrame(() => {
        renderCapRaf2 = undefined;
        renderCap.set(step2);
        renderCapRaf3 = requestAnimationFrame(() => {
          renderCapRaf3 = undefined;
          renderCap.set(step3);
          renderCapRaf4 = requestAnimationFrame(() => {
            renderCapRaf4 = undefined;
            renderCap.set(Number.POSITIVE_INFINITY);
          });
        });
      });
    });
  };
  let prevRenderMode: string | null = null;
  effect(() => {
    const mode = pane().viewMode;
    if (prevRenderMode === null) {
      prevRenderMode = mode;
      if (renderCap() < Number.POSITIVE_INFINITY) {
        scheduleProgressiveFill(mode);
      }
      return;
    }
    if (mode !== prevRenderMode) {
      prevRenderMode = mode;
      scheduleProgressiveFill(mode);
    }
  });
  cleanup(() => cancelRenderCapRafs());

  const listEntries = computed(() => {
    const all = entries();
    const cap = renderCap();
    return cap >= all.length ? all : all.slice(0, cap);
  });
  const visibleTreeRows = computed(() => {
    const all = treeRows();
    const cap = renderCap();
    return cap >= all.length ? all : all.slice(0, cap);
  });

  const isBriefCols = () =>
    !pane().showColType &&
    !pane().showColSize &&
    !pane().showColMod &&
    !pane().showColExt &&
    !pane().showColCreated &&
    !pane().showColAttrs;
  const isFullCols = () =>
    pane().showColType &&
    pane().showColSize &&
    pane().showColMod &&
    pane().showColExt &&
    pane().showColCreated &&
    pane().showColAttrs;

  // Multi-pane: Type / Size / Modified shrink to their content with 1px side padding while at
  // their default widths, so every saved pixel goes to Name. A user-resized width always wins.
  const compactCols = computed(() => isCompactPaneColumns());
  const metaPadX = computed(() => (compactCols() ? COMPACT_COL_PAD : DEFAULT_COL_PAD));
  const effectiveColTypeW = computed(() =>
    compactCols() && pane().colTypeW === DEFAULT_COL_TYPE_W
      ? compactColumnWidth("type")
      : pane().colTypeW,
  );
  const effectiveColSizeW = computed(() =>
    compactCols() && pane().colSizeW === DEFAULT_COL_SIZE_W
      ? compactColumnWidth("size")
      : pane().colSizeW,
  );
  const effectiveColModW = computed(() =>
    compactCols() && pane().colModW === DEFAULT_COL_MOD_W
      ? compactColumnWidth("modified")
      : Math.max(MIN_COL_DATE_W, pane().colModW),
  );
  const effectiveColCreatedW = computed(() => Math.max(MIN_COL_DATE_W, pane().colCreatedW));
  const colExtWSig = computed(() => pane().colExtW);
  const colAttrsWSig = computed(() => pane().colAttrsW);

  return (
    <View
      testID={`file-pane-${props.paneId()}`}
      onPress={() => activePaneId.set(props.paneId())}
      onMouseLeave={() => clearActiveTooltip()}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        backgroundColor: tokens().bg,
        overflow: "hidden",
      }}
    >
      {/* Breadcrumb Path Bar + Right-edge .pacts Controls */}
      <View
        testID={`file-pane-pathbar-${props.paneId()}`}
        style={{
          height: 36,
          flexShrink: 0,
          position: "relative",
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 8,
          paddingRight: 6,
          paddingTop: 0,
          gap: 4,
          backgroundColor: tokens().bg,
          borderBottomWidth: 1,
          borderColor: tokens().border,
        }}
      >
        <If when={isActive()}>
          <View
            testID={`file-pane-active-bar-${props.paneId()}`}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              height: 2,
              backgroundColor: tokens().accent,
              pointerEvents: "none",
            }}
          />
        </If>

        <If
          when={pane().editingAddress}
          else={
            <View
              style={{
                flex: 1,
                minWidth: 0,
                height: "100%",
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
              }}
            >
              <View
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: "100%",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 2,
                  overflow: "hidden",
                }}
              >
              {/* Drive Picker Dropdown with Capacity Meter Bars & Connect to Server */}
              <View style={{ height: 24, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <Menu
                placement="bottom"
                align="start"
                offset={4}
                popupStyle={ctxPopupStyle(242)}
                trigger={
                  <View
                    testID={`pathbar-drive-${props.paneId()}`}
                    role="button"
                    accessibilityLabel={`Pick drive pane ${paneIdx()}`}
                    tooltip={tip(t("Pick a drive or connect to server"))}
                    hoverStyle={{ backgroundColor: tokens().hoverStrong }}
                    style={{
                      height: 24,
                      borderRadius: uiRadius(5),
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                      paddingLeft: 6,
                      paddingRight: 5,
                      backgroundColor: tokens().surface,
                      borderWidth: 1,
                      borderColor: tokens().border,
                      cursor: "pointer",
                    }}
                  >
                    <ShellIcon
                      path={
                        provider() === "trash"
                          ? "trash://"
                          : provider() === "sftp"
                            ? path()
                            : provider() === "archive"
                              ? path()
                              : (segs()[0]?.path ?? "C:\\")
                      }
                      isDir={true}
                      size={15}
                      fallbackIcon={
                        provider() === "trash"
                          ? "recycleBin"
                          : provider() === "sftp"
                            ? "remote"
                            : provider() === "archive"
                              ? "zip"
                              : "hdd"
                      }
                      fallbackColor={tokens().iconFg}
                    />
                    <SvgIcon name="chevronDown" size={12} color={tokens().iconFg} />
                  </View>
                }
              >
                <View style={{ paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 3 }}>
                  <Text
                    style={{
                      color: tokens().muted,
                      fontFamily: FONT_SANS,
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    DRIVES
                  </Text>
                </View>
                <Each of={drives()} key={(drv) => drv.id}>
                  {(drv) => {
                    const pct = () =>
                      Math.round((drv().usedGb / Math.max(1, drv().totalGb)) * 100);
                    const hot = () => pct() >= 85;
                    return (
                      <MenuItem
                        onSelect={() => navigatePane(props.paneId(), drv().path)}
                        hoverStyle={{ backgroundColor: tokens().hover }}
                        style={{
                          height: 34,
                          borderRadius: uiRadius(5),
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 8,
                          paddingLeft: 8,
                          paddingRight: 8,
                          cursor: "pointer",
                        }}
                      >
                        <ShellIcon
                          path={drv().path}
                          isDir={true}
                          size={15}
                          fallbackIcon="hdd"
                          fallbackColor={tokens().iconFg}
                        />
                        <Text
                          style={{
                            flex: 1,
                            numberOfLines: 1,
                            color: tokens().text,
                            fontSize: 12,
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
                              backgroundColor:
                                drv().driveType === "removable"
                                  ? tokens().emeraldSoft
                                  : drv().driveType === "cdrom"
                                    ? tokens().violetSoft
                                    : tokens().blueSoft,
                              borderWidth: 1,
                              borderColor:
                                drv().driveType === "removable"
                                  ? tokens().emeraldBorder
                                  : drv().driveType === "cdrom"
                                    ? tokens().violetBorder
                                    : tokens().blueBorder,
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            <Text
                              style={{
                                color:
                                  drv().driveType === "removable"
                                    ? tokens().emerald
                                    : drv().driveType === "cdrom"
                                      ? tokens().violet
                                      : tokens().blue,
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
                        <View
                          style={{
                            width: 48,
                            height: 4,
                            borderRadius: uiRadius(2),
                            backgroundColor: tokens().border,
                            overflow: "hidden",
                          }}
                        >
                          <View
                            style={{
                              width: Math.round((48 * pct()) / 100),
                              height: 4,
                              borderRadius: uiRadius(2),
                              backgroundColor: hot() ? tokens().danger : tokens().accent,
                            }}
                          />
                        </View>
                      </MenuItem>
                    );
                  }}
                </Each>
                <MenuSeparator
                  style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
                />
                <MenuItem
                  onSelect={() => activeDialog.set({ kind: "remoteSftp" })}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={ctxItemStyle()}
                >
                  <SvgIcon name="server" size={15} color={tokens().emerald} />
                  <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                    {t("Connect to server...")}
                  </Text>
                </MenuItem>
                <MenuItem
                  onSelect={() => navigatePane(props.paneId(), "trash://")}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={ctxItemStyle()}
                >
                  <ShellIcon
                    path="trash://"
                    isDir={true}
                    size={15}
                    fallbackIcon="recycleBin"
                    fallbackColor={tokens().rose}
                  />
                  <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                    {t("Recycle Bin (trash://)")}
                  </Text>
                </MenuItem>
              </Menu>
              </View>

              {/* Interactive Breadcrumb Segments + Interactive '>' Chevron Menus (including trailing '>') */}
              <Each of={segs()} key={(s, i) => `${i}-${s.path}`}>
                {(seg, i) => {
                  const isLast = () => i() === segs().length - 1;
                  const nextSegLabel = () => segs()[i() + 1]?.label ?? seg().label;
                  const menuData = () =>
                    listCrumbMenuDirs(seg().path, dirs(), subdirCache());
                  return (
                    <View
                      style={{
                        height: 24,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 1,
                        flexShrink: 0,
                      }}
                    >
                      <ContextMenu
                        popupStyle={ctxPopupStyle(204)}
                        trigger={
                          <View
                            testID={`pathbar-crumb-${props.paneId()}-${i()}`}
                            onPress={() => navigatePane(props.paneId(), seg().path)}
                            role="button"
                            tooltip={tip(tf("Navigate to {path} (right-click for folder menu)", { path: seg().path }))}
                            hoverStyle={{ backgroundColor: tokens().hoverStrong }}
                            style={{
                              height: 24,
                              borderRadius: uiRadius(5),
                              paddingLeft: 6,
                              paddingRight: 6,
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "center",
                              cursor: "pointer",
                            }}
                          >
                            <Text
                              testID={`pathbar-crumb-text-${props.paneId()}-${i()}`}
                              style={{
                                numberOfLines: 1,
                                height: 24,
                                lineHeight: 24,
                                color: isLast() ? tokens().text : tokens().muted,
                                fontFamily: activeSansFont(),
                                fontSize: uiFs(12),
                                fontWeight: isLast() ? 700 : 400,
                                textAlignVertical: "center",
                              }}
                            >
                              {seg().label}
                            </Text>
                          </View>
                        }
                      >
                        <MenuItem
                          onSelect={() => navigatePane(props.paneId(), seg().path)}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={ctxItemStyle()}
                        >
                          <SvgIcon name="open" size={15} color={tokens().accent} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12, fontWeight: 600 }}>
                            Open
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => openPathInOtherPane(seg().path, props.paneId())}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={ctxItemStyle()}
                        >
                          <SvgIcon name="splitRight" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Open in Other Pane")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => addWorkspaceTab(seg().path)}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={ctxItemStyle()}
                        >
                          <SvgIcon name="plus" size={15} color={tokens().blue} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Open in New Tab")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => addPaneRelative("right", seg().path, props.paneId())}
                          disabled={paneCount() >= MAX_PANES}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={ctxItemStyle()}
                        >
                          <SvgIcon name="paneAdd" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Split Right Here")}
                          </Text>
                        </MenuItem>
                        <MenuSeparator
                          style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
                        />
                        <MenuItem
                          onSelect={() => pushToast("Copied full path", seg().path, "ok")}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={ctxItemStyle()}
                        >
                          <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Copy Full Path")}
                          </Text>
                        </MenuItem>
                      </ContextMenu>

                      {/* Clickable '>' Chevron Menu (including trailing '>' after last folder!) */}
                      <Menu
                        placement="bottom"
                        align="start"
                        offset={4}
                        onOpenChange={(ev) => {
                          if (ev.open) loadSubdirsForCrumb(seg().path);
                        }}
                        popupStyle={ctxPopupStyle(212)}
                        trigger={
                          <View
                            testID={`pathbar-chevron-${props.paneId()}-${i()}`}
                            role="button"
                            accessibilityLabel={`Folders in ${seg().label}`}
                            tooltip={tip(tf("Browse folders in {label}", { label: seg().label }))}
                            hoverStyle={{ backgroundColor: tokens().hoverStrong }}
                            style={{
                              width: 20,
                              height: 24,
                              borderRadius: uiRadius(5),
                              alignItems: "center",
                              justifyContent: "center",
                              cursor: "pointer",
                            }}
                          >
                            <SvgIcon
                              name="chevronRight"
                              size={12}
                              color={tokens().iconFg}
                            />
                          </View>
                        }
                      >
                        <View
                          style={{
                            paddingLeft: 8,
                            paddingRight: 8,
                            paddingTop: 4,
                            paddingBottom: 3,
                            borderBottomWidth: 1,
                            borderColor: tokens().gridLine,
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
                            {menuData().header}
                          </Text>
                        </View>
                        <If
                          when={menuData().items.length > 0}
                          else={
                            <View style={{ padding: 8 }}>
                              <Text style={{ color: tokens().faint, fontSize: 12 }}>
                                {t("(no subfolders)")}
                              </Text>
                            </View>
                          }
                        >
                          <Each of={menuData().items} key={(it) => it.path}>
                            {(item) => {
                              const checked = () => item().name === nextSegLabel();
                              return (
                                <MenuItem
                                  checked={checked()}
                                  onSelect={() => navigatePane(props.paneId(), item().path)}
                                  hoverStyle={{ backgroundColor: tokens().hover }}
                                  style={ctxItemStyle()}
                                >
                                  <ShellIcon
                                    path={item().path}
                                    isDir={true}
                                    size={15}
                                    fallbackIcon="folderFill"
                                    fallbackColor={tokens().folder}
                                  />
                                  <Text
                                      style={{
                                        flex: 1,
                                        numberOfLines: 1,
                                        color: tokens().text,
                                        fontSize: 12,
                                        fontWeight: 400,
                                      }}
                                    >
                                      {item().name}
                                    </Text>
                                  <If when={checked()}>
                                    <SvgIcon name="check" size={13} color={tokens().accent} />
                                  </If>
                                </MenuItem>
                              );
                            }}
                          </Each>
                        </If>
                      </Menu>
                    </View>
                  );
                }}
              </Each>

              {/* Click blank path space to edit address inline */}
              <View
                testID={`pathbar-edit-${props.paneId()}`}
                tooltip={tip(t("Click to edit path directly (Ctrl+L)"))}
                onPress={() => {
                  draftPath.set(path());
                  activePaneId.set(props.paneId());
                  updatePane(props.paneId(), (p) => ({
                    ...p,
                    editingAddress: true,
                    addressError: null,
                  }));
                }}
                style={{ flex: 1, minWidth: 8, height: "100%", cursor: "text" }}
              />
              {/* Active Pane Owl Companion Perch Marker (rendered by OwlCompanionOverlay at exact 46x29) */}
              <View
                ref={(r) => {
                  panePerchRef = r;
                  measurePanePerch();
                }}
                onLayout={measurePanePerch}
                style={{
                  width: 44,
                  height: "100%",
                  flexShrink: 0,
                }}
              />
              </View>

              {/* Per-Pane .pacts Controls: Filter | Sort | More (...) | Pane Badge & Close */}
              <View style={{ height: 24, flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 }}>
                {/* 0. Pane module: Files / Task Manager / Disk Scanner */}
                <PaneModeMenu paneId={props.paneId} />
                {/* 1. Per-Pane Filter Toggle */}
                <View
                  testID={`pathbar-filter-${props.paneId()}`}
                  onPress={() => {
                    activePaneId.set(props.paneId());
                    updatePane(props.paneId(), (p) => ({
                      ...p,
                      filterOpen: !p.filterOpen,
                      filter: p.filterOpen ? "" : p.filter,
                    }));
                  }}
                  role="button"
                  accessibilityLabel={`Filter Pane ${paneIdx()}`}
                  tooltip={tip(t("Filter this pane (toggle inline filter bar)"))}
                  hoverStyle={{ backgroundColor: tokens().hoverStrong }}
                  style={{
                    width: 26,
                    height: 24,
                    borderRadius: uiRadius(5),
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor:
                      pane().filterOpen || Boolean(pane().filter)
                        ? tokens().accentSoft
                        : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon
                    name="filter"
                    size={15}
                    color={
                      pane().filterOpen || Boolean(pane().filter)
                        ? tokens().accent
                        : tokens().iconFg
                    }
                  />
                </View>

                {/* 2. Per-Pane More (...) Menu matching original OwlCommander */}
                <View style={{ height: 24, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Menu
                  placement="bottom"
                  align="end"
                  offset={4}
                  popupStyle={ctxPopupStyle(208)}
                  trigger={
                    <View
                      testID={`pathbar-more-${props.paneId()}`}
                      role="button"
                      accessibilityLabel={`More Pane ${paneIdx()}`}
                      tooltip={tip(t("Pane view, columns, selection & split options"))}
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
                      <SvgIcon name="more" size={16} color={tokens().iconFg} />
                    </View>
                  }
                >
                  <View style={{ paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 3 }}>
                    <Text
                      style={{
                        color: tokens().muted,
                        fontFamily: FONT_SANS,
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    >
                      View
                    </Text>
                  </View>
                  <MenuItem
                    checked={pane().viewMode === "details"}
                    onSelect={() =>
                      updatePane(props.paneId(), (p) => ({ ...p, viewMode: "details" }))
                    }
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon
                      name={pane().viewMode === "details" ? "check" : "list"}
                      size={14}
                      color={
                        pane().viewMode === "details"
                          ? tokens().accent
                          : tokens().iconFg
                      }
                    />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {t("Details")}
                    </Text>
                  </MenuItem>
                  <MenuItem
                    checked={pane().viewMode === "list"}
                    onSelect={() =>
                      updatePane(props.paneId(), (p) => ({ ...p, viewMode: "list" }))
                    }
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon
                      name={pane().viewMode === "list" ? "check" : "list"}
                      size={14}
                      color={
                        pane().viewMode === "list"
                          ? tokens().accent
                          : tokens().iconFg
                      }
                    />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {t("Compact List")}
                    </Text>
                  </MenuItem>
                  <MenuItem
                    checked={pane().viewMode === "grid"}
                    onSelect={() =>
                      updatePane(props.paneId(), (p) => ({ ...p, viewMode: "grid" }))
                    }
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon
                      name={pane().viewMode === "grid" ? "check" : "grid"}
                      size={14}
                      color={
                        pane().viewMode === "grid"
                          ? tokens().accent
                          : tokens().iconFg
                      }
                    />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {t("Grid")}
                    </Text>
                  </MenuItem>
                  <MenuItem
                    checked={pane().viewMode === "tree"}
                    onSelect={() =>
                      updatePane(props.paneId(), (p) => ({ ...p, viewMode: "tree" }))
                    }
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon
                      name={pane().viewMode === "tree" ? "check" : "folderTree"}
                      size={14}
                      color={
                        pane().viewMode === "tree"
                          ? tokens().accent
                          : tokens().iconFg
                      }
                    />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {t("File tree")}
                    </Text>
                  </MenuItem>

                  <MenuSeparator
                    style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
                  />

                  <Submenu
                    offset={4}
                    trigger={
                      <View
                        hoverStyle={{ backgroundColor: tokens().hover }}
                        style={ctxItemStyle()}
                      >
                        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                          {t("Columns")}
                        </Text>
                        <SvgIcon name="chevronRight" size={12} color={tokens().iconFg} />
                      </View>
                    }
                  >
                    <MenuItem
                      checked={isBriefCols()}
                      onSelect={() =>
                        updatePane(props.paneId(), (p) => ({
                          ...p,
                          showColType: false,
                          showColSize: false,
                          showColMod: false,
                          showColExt: false,
                          showColCreated: false,
                          showColAttrs: false,
                        }))
                      }
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={ctxItemStyle()}
                    >
                      <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                        {t("Brief")}
                      </Text>
                      <If when={isBriefCols()}>
                        <SvgIcon name="check" size={13} color={tokens().accent} />
                      </If>
                    </MenuItem>
                    <MenuItem
                      checked={isFullCols()}
                      onSelect={() =>
                        updatePane(props.paneId(), (p) => ({
                          ...p,
                          showColType: true,
                          showColSize: true,
                          showColMod: true,
                          showColExt: true,
                          showColCreated: true,
                          showColAttrs: true,
                        }))
                      }
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={ctxItemStyle()}
                    >
                      <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                        {t("Full / All")}
                      </Text>
                      <If when={isFullCols()}>
                        <SvgIcon name="check" size={13} color={tokens().accent} />
                      </If>
                    </MenuItem>
                    <MenuSeparator
                      style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
                    />
                    <MenuItem
                      checked={pane().showColType}
                      onSelect={() =>
                        updatePane(props.paneId(), (p) => ({
                          ...p,
                          showColType: !p.showColType,
                        }))
                      }
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={ctxItemStyle()}
                    >
                      <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                        {t("Type")}
                      </Text>
                      <If when={pane().showColType}>
                        <SvgIcon name="check" size={13} color={tokens().accent} />
                      </If>
                    </MenuItem>
                    <MenuItem
                      checked={pane().showColExt}
                      onSelect={() =>
                        updatePane(props.paneId(), (p) => ({
                          ...p,
                          showColExt: !p.showColExt,
                        }))
                      }
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={ctxItemStyle()}
                    >
                      <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                        {t("Extension")}
                      </Text>
                      <If when={pane().showColExt}>
                        <SvgIcon name="check" size={13} color={tokens().accent} />
                      </If>
                    </MenuItem>
                    <MenuItem
                      checked={pane().showColSize}
                      onSelect={() =>
                        updatePane(props.paneId(), (p) => ({
                          ...p,
                          showColSize: !p.showColSize,
                        }))
                      }
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={ctxItemStyle()}
                    >
                      <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                        {t("Size")}
                      </Text>
                      <If when={pane().showColSize}>
                        <SvgIcon name="check" size={13} color={tokens().accent} />
                      </If>
                    </MenuItem>
                    <MenuItem
                      checked={pane().showColMod}
                      onSelect={() =>
                        updatePane(props.paneId(), (p) => ({
                          ...p,
                          showColMod: !p.showColMod,
                        }))
                      }
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={ctxItemStyle()}
                    >
                      <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                        {t("Modified")}
                      </Text>
                      <If when={pane().showColMod}>
                        <SvgIcon name="check" size={13} color={tokens().accent} />
                      </If>
                    </MenuItem>
                    <MenuItem
                      checked={pane().showColCreated}
                      onSelect={() =>
                        updatePane(props.paneId(), (p) => ({
                          ...p,
                          showColCreated: !p.showColCreated,
                        }))
                      }
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={ctxItemStyle()}
                    >
                      <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                        {t("Created")}
                      </Text>
                      <If when={pane().showColCreated}>
                        <SvgIcon name="check" size={13} color={tokens().accent} />
                      </If>
                    </MenuItem>
                    <MenuItem
                      checked={pane().showColAttrs}
                      onSelect={() =>
                        updatePane(props.paneId(), (p) => ({
                          ...p,
                          showColAttrs: !p.showColAttrs,
                        }))
                      }
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={ctxItemStyle()}
                    >
                      <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                        {t("Attributes")}
                      </Text>
                      <If when={pane().showColAttrs}>
                        <SvgIcon name="check" size={13} color={tokens().accent} />
                      </If>
                    </MenuItem>
                  </Submenu>

                  <MenuItem
                    onSelect={() => refreshPane(props.paneId())}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon name="refresh" size={14} color={tokens().iconFg} />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {t("Refresh")}
                    </Text>
                  </MenuItem>
                  <MenuItem
                    onSelect={() => {
                      activePaneId.set(props.paneId());
                      selectAllInActivePane();
                    }}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon name="check" size={14} color={tokens().iconFg} />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {t("Select all")}
                    </Text>
                  </MenuItem>
                  <MenuItem
                    onSelect={() => {
                      activePaneId.set(props.paneId());
                      invertSelectionInActivePane();
                    }}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon name="filter" size={14} color={tokens().iconFg} />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {t("Invert selection")}
                    </Text>
                  </MenuItem>

                  <MenuSeparator
                    style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
                  />
                  <MenuItem
                    disabled={paneCount() >= MAX_PANES}
                    onSelect={() => addPaneRelative("right", path(), props.paneId())}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon name="splitRight" size={14} color={tokens().blue} />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {t("Add Pane Right")}
                    </Text>
                  </MenuItem>
                  <MenuItem
                    disabled={paneCount() >= MAX_PANES}
                    onSelect={() => addPaneRelative("down", path(), props.paneId())}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon name="splitDown" size={14} color={tokens().blue} />
                    <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                      {t("Add Pane Below")}
                    </Text>
                  </MenuItem>
                  <MenuItem
                    disabled={paneCount() <= 1}
                    destructive
                    onSelect={() => closePane(props.paneId())}
                    hoverStyle={{ backgroundColor: tokens().dangerSoft }}
                    style={ctxItemStyle()}
                  >
                    <SvgIcon name="paneClose" size={14} color={tokens().danger} />
                    <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>
                      Close Pane
                    </Text>
                  </MenuItem>
                </Menu>
                </View>

                {/* Item Count Badge */}
                <View
                  testID={`pane-count-${props.paneId()}`}
                  style={{
                    height: 22,
                    borderRadius: uiRadius(5),
                    paddingLeft: 7,
                    paddingRight: 7,
                    marginLeft: 2,
                    backgroundColor: isActive() ? tokens().accentSoft : tokens().neutralPillBg,
                    borderWidth: 1,
                    borderColor: isActive() ? tokens().accentBorder : tokens().neutralPillBorder,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                    <Text
                      style={{
                        height: 20,
                        lineHeight: 20,
                        color: isActive() ? tokens().accent : tokens().muted,
                        fontFamily: activeMonoFont(),
                        fontSize: 11,
                        fontWeight: 700,
                        textAlignVertical: "center",
                      }}
                    >
                      {String(entries().length)}
                    </Text>
                </View>
              </View>
            </View>
          }
        >
          <View
            style={{
              flex: 1,
              height: 26,
              borderRadius: uiRadius(5),
              paddingLeft: 8,
              paddingRight: 8,
              borderWidth: 1,
              borderColor: pane().addressError ? tokens().danger : tokens().accent,
              backgroundColor: tokens().bg,
              justifyContent: "center",
            }}
          >
            <Input
              testID={`pathbar-input-${props.paneId()}`}
              value={draftPath()}
              autoFocus
              selectTextOnFocus
              onChange={(e) => {
                draftPath.set(e.value);
                clearAddressError(props.paneId());
              }}
              onSubmit={(e) => navigatePane(props.paneId(), e.text)}
              onKeyPress={(e) => {
                if (e.key === "Escape") {
                  updatePane(props.paneId(), (p) => ({
                    ...p,
                    editingAddress: false,
                  }));
                }
              }}
              onBlur={() =>
                updatePane(props.paneId(), (p) => ({
                  ...p,
                  editingAddress: false,
                }))
              }
              style={{
                height: 22,
                color: tokens().text,
                caretColor: tokens().accent,
                fontFamily: FONT_MONO,
                fontSize: 12,
                backgroundColor: "transparent",
              }}
            />
          </View>
        </If>
        <If when={pane().addressError}>
          <View
            testID={`pathbar-error-${props.paneId()}`}
            role="button"
            accessibilityLabel={pane().addressError ?? ""}
            onPress={() => clearAddressError(props.paneId())}
            style={{
              height: 22,
              maxWidth: 260,
              flexShrink: 0,
              flexDirection: "row",
              alignItems: "center",
              paddingLeft: 8,
              paddingRight: 8,
              borderRadius: uiRadius(5),
              borderWidth: 1,
              borderColor: tokens().danger,
            }}
          >
            <Text
              style={{
                numberOfLines: 1,
                color: tokens().danger,
                fontFamily: activeSansFont(),
                fontSize: 11,
                fontWeight: 600,
              }}
            >
              {tf("Not found: {reason}", { reason: pane().addressError ?? "" })}
            </Text>
          </View>
        </If>
      </View>

      {/* Inline Per-Pane 32px Filter Bar (toggled by Filter button in .pacts) */}
      <If when={pane().filterOpen}>
        <View
          style={{
            height: 32,
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: 10,
            paddingRight: 8,
            gap: 6,
            backgroundColor: tokens().surface,
            borderBottomWidth: 1,
            borderColor: tokens().border,
          }}
        >
          <SvgIcon name="filter" size={15} color={tokens().blue} />
          <Input
            testID={`filter-input-${props.paneId()}`}
            value={pane().filter}
            autoFocus
            placeholder={t("type to filter - Esc clears")}
            onChange={(e) =>
              updatePane(props.paneId(), (p) => ({ ...p, filter: e.value }))
            }
            onKeyPress={(e) => {
              if (e.key === "Escape") {
                updatePane(props.paneId(), (p) => ({
                  ...p,
                  filter: "",
                  filterOpen: false,
                }));
              }
            }}
            style={{
              flex: 1,
              height: 24,
              color: tokens().text,
              placeholderColor: tokens().faint,
              caretColor: tokens().accent,
              fontFamily: FONT_MONO,
              fontSize: 12,
              backgroundColor: "transparent",
            }}
          />
          <View
            onPress={() =>
              updatePane(props.paneId(), (p) => ({
                ...p,
                filterSmartCase: !p.filterSmartCase,
              }))
            }
            role="button"
            tooltip={tip(t("Toggle Smart Case sensitivity"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              height: 22,
              paddingLeft: 6,
              paddingRight: 6,
              backgroundColor: pane().filterSmartCase
                ? tokens().blueSoft
                : tokens().bg,
              borderWidth: 1,
              borderColor: pane().filterSmartCase
                ? tokens().blueBorder
                : tokens().borderStrong,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <Text
              style={{
                color: pane().filterSmartCase ? tokens().blue : tokens().muted,
                fontFamily: activeMonoFont(),
                fontSize: 11,
                fontWeight: 600,
                textAlignVertical: "center",
              }}
            >
              Aa
            </Text>
          </View>
          <View
            onPress={() =>
              updatePane(props.paneId(), (p) => ({
                ...p,
                filterRegex: !p.filterRegex,
              }))
            }
            role="button"
            tooltip={tip(t("Toggle Regular Expression matching"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              height: 22,
              paddingLeft: 6,
              paddingRight: 6,
              backgroundColor: pane().filterRegex
                ? tokens().blueSoft
                : tokens().bg,
              borderWidth: 1,
              borderColor: pane().filterRegex
                ? tokens().blueBorder
                : tokens().borderStrong,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <Text
              style={{
                color: pane().filterRegex ? tokens().blue : tokens().muted,
                fontFamily: activeMonoFont(),
                fontSize: 11,
                fontWeight: 600,
                textAlignVertical: "center",
              }}
            >
              .*
            </Text>
          </View>
          <View
            onPress={() =>
              updatePane(props.paneId(), (p) => ({
                ...p,
                filter: "",
                filterOpen: false,
              }))
            }
            role="button"
            tooltip={tip(t("Clear and close filter bar (Esc)"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              width: 22,
              height: 22,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <SvgIcon name="winClose" size={13} color={tokens().iconFg} />
          </View>
        </View>
      </If>

      {/* Inline Per-Pane Find Bar (opened by Ctrl+F) */}
      <If when={pane().findOpen}>
        <View
          style={{
            height: 32,
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: 10,
            paddingRight: 8,
            gap: 6,
            backgroundColor: tokens().headerBg,
            borderBottomWidth: 1,
            borderColor: tokens().border,
          }}
        >
          <SvgIcon name="search" size={15} color={tokens().accent} />
          <Input
            testID={`find-input-${props.paneId()}`}
            value={pane().findQuery}
            autoFocus
            placeholder={t("Find in pane...")}
            onChange={(e) => {
              updatePane(props.paneId(), (p) => ({
                ...p,
                findQuery: e.value,
                findIndex: 0,
              }));
              const first = entries().find((it) =>
                it.name.toLowerCase().includes(e.value.trim().toLowerCase()),
              );
              if (first && e.value.trim()) {
                selectEntry(props.paneId(), first.name);
              }
            }}
            onSubmit={() => stepFind(1)}
            onKeyPress={(e) => {
              if (e.key === "Escape") {
                updatePane(props.paneId(), (p) => ({ ...p, findOpen: false }));
              }
            }}
            style={{
              flex: 1,
              height: 24,
              color: tokens().text,
              placeholderColor: tokens().faint,
              caretColor: tokens().accent,
              fontFamily: FONT_MONO,
              fontSize: 12,
              backgroundColor: "transparent",
            }}
          />
          <Text
            style={{
              color: tokens().muted,
              fontFamily: FONT_MONO,
              fontSize: 11,
            }}
          >
            {findMatches().length > 0
              ? `${(pane().findIndex % findMatches().length) + 1} of ${findMatches().length}`
              : "0 of 0"}
          </Text>
          <View
            onPress={() => stepFind(-1)}
            role="button"
            tooltip={tip(t("Previous match"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              width: 22,
              height: 22,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: tokens().border,
              cursor: "pointer",
            }}
          >
            <SvgIcon name="chevronLeft" size={12} color={tokens().iconFg} />
          </View>
          <View
            onPress={() => stepFind(1)}
            role="button"
            tooltip={tip(t("Next match (Enter)"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              width: 22,
              height: 22,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: tokens().border,
              cursor: "pointer",
            }}
          >
            <SvgIcon name="chevronRight" size={12} color={tokens().iconFg} />
          </View>
          <View
            onPress={() =>
              updatePane(props.paneId(), (p) => ({ ...p, findOpen: false }))
            }
            role="button"
            tooltip={tip(t("Close Find bar (Esc)"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              width: 22,
              height: 22,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <SvgIcon name="winClose" size={13} color={tokens().iconFg} />
          </View>
        </View>
      </If>

      {/* Non-local Provider Banner */}
      <If when={provider() !== "local"}>
        <View
          style={{
            height: 30,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 10,
            paddingRight: 10,
            backgroundColor:
              provider() === "trash"
                ? tokens().roseSoft
                : provider() === "sftp"
                  ? tokens().emeraldSoft
                  : tokens().violetSoft,
            borderBottomWidth: 1,
            borderColor: tokens().border,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            <ShellIcon
              path={path()}
              isDir={true}
              size={15}
              fallbackIcon={
                provider() === "trash"
                  ? "recycleBin"
                  : provider() === "sftp"
                    ? "remote"
                    : "zip"
              }
              fallbackColor={
                provider() === "trash"
                  ? tokens().rose
                  : provider() === "sftp"
                    ? tokens().emerald
                    : tokens().violet
              }
            />
            <Text
              style={{
                color: tokens().text,
                fontFamily: activeSansFont(),
                fontSize: 12,
                fontWeight: 600,
                textAlignVertical: "center",
              }}
            >
              {provider() === "trash"
                ? t("System Recycle Bin — Select items to restore or purge")
                : provider() === "sftp"
                  ? tf("{scheme} Remote Session — {path}", {
                      scheme: remoteSchemeLabel(path()),
                      path: path(),
                    })
                  : tf("Archive Browser (Read-Only) — {name}", { name: leafName(path()) })}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <If when={provider() === "trash"}>
              <View
                onPress={() => activeDialog.set({ kind: "emptyRecycleConfirm" })}
                role="button"
                tooltip={tip(t("Permanently empty the Recycle Bin"))}
                hoverStyle={{ backgroundColor: tokens().dangerSoft }}
                style={{
                  height: 22,
                  paddingLeft: 8,
                  paddingRight: 8,
                  backgroundColor: tokens().raised,
                  borderWidth: 1,
                  borderColor: tokens().roseBorder,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <Text style={{ color: tokens().danger, fontSize: 11, fontWeight: 600, textAlignVertical: "center" }}>
                   {t("Empty Bin")}
                 </Text>
              </View>
            </If>
            <View
              onPress={() => {
                if (provider() === "trash") {
                  restoreSelectedFromTrash();
                } else if (provider() === "archive") {
                  activeDialog.set({ kind: "extractArchive" });
                } else if (provider() === "sftp") {
                  refreshPane(props.paneId());
                } else {
                  pushToast("Search view", path(), "info");
                }
              }}
              role="button"
              tooltip={tip(t("Run provider action"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                height: 22,
                paddingLeft: 8,
                paddingRight: 8,
                backgroundColor: tokens().raised,
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <Text style={{ color: tokens().text, fontSize: 11, fontWeight: 600, textAlignVertical: "center" }}>
                {provider() === "trash"
                  ? t("Restore")
                  : provider() === "sftp"
                    ? t("Refresh Remote")
                    : provider() === "search"
                      ? t("Results")
                      : t("Extract Here")}
              </Text>
            </View>
          </View>
        </View>
      </If>

      {/* DataGrid Column Header Row directly below Path Bar (flush edge-to-edge) */}
      <If when={pane().viewMode === "details"}>
        <View
          style={{
            height: 28,
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: tokens().headerBg,
            borderBottomWidth: 1,
            borderColor: tokens().border,
          }}
        >
          <View style={{ width: 2, height: "100%", flexShrink: 0 }} />
          <HeaderCol
            testID={`col-header-name-${props.paneId()}`}
            label="Name"
            sortKey="name"
            paneSortKey={() => pane().sortKey}
            paneSortDir={() => pane().sortDir}
            flex={1}
            onPress={() => toggleSort(props.paneId(), "name")}
          />
          <If when={pane().showColType}>
            <ColResizeDivider
              paneId={props.paneId}
              col="type"
              currentWidth={effectiveColTypeW}
            />
            <HeaderCol
              testID={`col-header-type-${props.paneId()}`}
              label="Type"
              sortKey="type"
              paneSortKey={() => pane().sortKey}
              paneSortDir={() => pane().sortDir}
              width={effectiveColTypeW}
              padX={metaPadX}
              onPress={() => toggleSort(props.paneId(), "type")}
            />
          </If>
          <If when={pane().showColExt}>
            <ColResizeDivider
              paneId={props.paneId}
              col="ext"
              currentWidth={() => pane().colExtW}
            />
            <HeaderCol
              label="Ext"
              sortKey="ext"
              paneSortKey={() => pane().sortKey}
              paneSortDir={() => pane().sortDir}
              width={() => pane().colExtW}
              onPress={() => toggleSort(props.paneId(), "ext")}
            />
          </If>
          <If when={pane().showColSize}>
            <ColResizeDivider
              paneId={props.paneId}
              col="size"
              currentWidth={effectiveColSizeW}
            />
            <HeaderCol
              testID={`col-header-size-${props.paneId()}`}
              label="Size"
              sortKey="size"
              paneSortKey={() => pane().sortKey}
              paneSortDir={() => pane().sortDir}
              width={effectiveColSizeW}
              padX={metaPadX}
              alignRight
              onPress={() => toggleSort(props.paneId(), "size")}
            />
          </If>
          <If when={pane().showColMod}>
            <ColResizeDivider
              paneId={props.paneId}
              col="modified"
              currentWidth={effectiveColModW}
            />
            <HeaderCol
              testID={`col-header-modified-${props.paneId()}`}
              label="Modified"
              sortKey="modified"
              paneSortKey={() => pane().sortKey}
              paneSortDir={() => pane().sortDir}
              width={effectiveColModW}
              padX={metaPadX}
              onPress={() => toggleSort(props.paneId(), "modified")}
            />
          </If>
          <If when={pane().showColCreated}>
            <ColResizeDivider
              paneId={props.paneId}
              col="created"
              currentWidth={effectiveColCreatedW}
            />
            <HeaderCol
              label="Created"
              sortKey="created"
              paneSortKey={() => pane().sortKey}
              paneSortDir={() => pane().sortDir}
              width={effectiveColCreatedW}
              onPress={() => toggleSort(props.paneId(), "created")}
            />
          </If>
          <If when={pane().showColAttrs}>
            <ColResizeDivider
              paneId={props.paneId}
              col="attributes"
              currentWidth={() => pane().colAttrsW}
            />
            <HeaderCol
              label="Attr"
              sortKey="attributes"
              paneSortKey={() => pane().sortKey}
              paneSortDir={() => pane().sortDir}
              width={() => pane().colAttrsW}
              onPress={() => toggleSort(props.paneId(), "attributes")}
            />
          </If>
        </View>
      </If>

      {/* Main Content Area wrapped with Pane Background Context Menu */}
      <ContextMenu
        style={{ flex: 1, minHeight: 0 }}
        popupStyle={ctxPopupStyle(232)}
        onOpenChange={(ev) => {
          bgMenuOpen.set(ev.open);
          if (ev.open) {
            entryCtxTarget.set(null);
            activePaneId.set(props.paneId());
            refreshNewTemplates().catch(() => {});
          }
        }}
        trigger={
          <View style={{ flex: 1, minHeight: 0 }}>
            {/* Parent directory `..` row: always first in non-root Details/List/Tree views (double-click to go up) */}
            <If
              when={
                pane().viewMode !== "grid" &&
                Boolean(parentPath()) &&
                provider() !== "search" &&
                provider() !== "trash"
              }
            >
              <View
                onPress={(e) => {
                  activePaneId.set(props.paneId());
                  if (e.clickCount >= 2 || paneClickMode() === "open") {
                    goUp(props.paneId());
                  }
                }}
                role="button"
                accessibilityLabel={`Parent folder ${paneIdx()}`}
                tooltip={tip(tf("Go up to {path} (Double-click / Backspace)", { path: parentPath() ?? t("parent folder") }))}
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={{
                  height: rowH(),
                  flexDirection: "row",
                  alignItems: "center",
                  backgroundColor: "transparent",
                  borderBottomWidth: showPaneGridLines() ? 1 : 0,
                  borderColor: tokens().gridLine,
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <View style={{ width: 2, height: "100%", flexShrink: 0 }} />
                <View
                  style={{
                    flex: 1,
                    minWidth: 100,
                    height: "100%",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 10,
                    paddingRight: 8,
                  }}
                >
                  <If when={showFileIcons()}>
                    <SvgIcon name="up" size={16} color={tokens().muted} />
                  </If>
                  <Text
                    style={{
                      color: tokens().muted,
                      fontFamily: activeMonoFont(),
                      fontSize: uiFs(12),
                      fontWeight: 600,
                      textAlignVertical: "center",
                    }}
                  >
                    ..
                  </Text>
                </View>
              </View>
            </If>

            <View
              testID={`file-list-${props.paneId()}`}
              ref={(r) => {
                zoneRef = r;
              }}
              {...marqueePan}
              onLayout={(e) => {
                const w = Math.round(e.bounds.size.width);
                if (w > 0 && w !== paneBodyW()) paneBodyW.set(w);
                measureZone();
              }}
              onFileDragEnter={() => {
                externalOver.set(true);
                measureZone();
              }}
              onFileDragLeave={() => externalOver.set(false)}
              onFileDrop={(e) => {
                externalOver.set(false);
                const folder =
                  e.pagePosition && zone.box
                    ? hitDropTarget(e.pagePosition.x, e.pagePosition.y, null)?.folderName
                    : undefined;
                dropExternalFiles(props.paneId(), e.uris, folder);
              }}
              accessibilityValue={{ text: marquee() ? "marquee" : dropHere() ? "drop-target" : "idle" }}
              style={{ flex: 1, minHeight: 0 }}
            >
            <If when={entries().length === 0}>
              <View
                style={{
                  flex: 1,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                }}
              >
                <SvgIcon name="folder" size={32} color={tokens().muted} />
                <Text style={{ color: tokens().muted, fontFamily: activeSansFont(), fontSize: 12 }}>
                  Empty directory
                </Text>
              </View>
            </If>
            <If when={entries().length > 0 && viewModeSig() === "details"}>
              <Each of={[listMountKey()]} key={(k) => k}>
                {() => (
                            <List
                              each={listEntries()}
                              keyExtractor={(entry) => entry.name}
                              ref={(r) => { scrollerRef = r; }}
                              estimatedItemSize={rowH()}
                              onScroll={(e) => { clearActiveTooltip(280); scrollTop.set(e.offset.y); }}
                              onWheel={() => clearActiveTooltip(280)}
                              style={{ flex: 1, minHeight: 0 }}
                          contentStyle={{ padding: 0, gap: 0 }}
                          footer={<View style={{ height: MARQUEE_STRIP_PX }} />}
                        >
                          {(entryAccessor, index) => {
                            const selected = computed(() =>
                              selectedSet().has(entryAccessor().name),
                            );
                            const activeSel = computed(() => selected() && isActive());
                            const entryPath = () =>
                              entryFullPath(path(), entryAccessor());
                            const badge = () =>
                              badgePaletteForEntry(
                                entryAccessor().kind,
                                entryAccessor().extCategory,
                                tokens(),
                                {
                                  ext: entryAccessor().ext,
                                  tag: entryAccessor().tag,
                                  name: entryAccessor().name,
                                  iconAccent: getShellIconAccent(
                                    entryPath(),
                                    entryAccessor().kind === "folder",
                                  ),
                                },
                              );
                            const hiddenRow = () => Boolean(entryAccessor().hidden);
                            const cutRow = () => isCutEntry(entryAccessor());
                            const contentOpacity = () =>
                              cutRow() ? 0.5 : hiddenRow() ? 0.55 : 1;

                            const rowTipKey = () =>
                              `row:${props.paneId()}:${entryPath()}`;
                            const dropRowHere = () => {
                              const d = fileDrag();
                              return Boolean(
                                d &&
                                  !d.outbound &&
                                  d.target &&
                                  d.target.paneId === props.paneId() &&
                                  d.target.folderName === entryAccessor().name,
                              );
                            };

                            return (
                                <View
                                  onContextMenu={(e) =>
                                    openEntryContextMenu(e, entryAccessor())
                                  }
                                  onMouseUp={(e) => {
                                    if (e.button === "right") {
                                      highlightEntryForContextMenu(
                                        props.paneId(),
                                        entryAccessor(),
                                      );
                                    } else {
                                      handleMiddleClickFolder(e, entryAccessor());
                                    }
                                  }}
                                  onMouseEnter={(e) =>
                                    enterCursorTip(
                                      rowTipKey(),
                                      entryAccessor().name,
                                      e.pagePosition.x,
                                      e.pagePosition.y,
                                    )
                                  }
                                  onMouseMove={(e) => {
                                    if (!hasActiveOrPendingCursorTip()) return;
                                    moveCursorTip(
                                      rowTipKey(),
                                      entryAccessor().name,
                                      e.pagePosition.x,
                                      e.pagePosition.y,
                                    );
                                  }}
                                  onMouseLeave={() => leaveCursorTip(rowTipKey())}
                                  onTouchStart={() => { pressedRowEntry = entryAccessor(); }}
                                  onPress={(e) =>
                                    handleRowPress(e, entryAccessor())
                                  }
                                  role="button"
                                  hoverStyle={{
                                    backgroundColor: selected()
                                      ? tokens().sel
                                      : tokens().hover,
                                  }}
                                  style={{
                                    height: rowH(),
                                    marginLeft: isRounded() ? 6 : 0,
                                    marginRight: isRounded() ? 6 : 0,
                                    borderRadius: uiRadius(5),
                                    flexDirection: "row",
                                    alignItems: "center",
                                    backgroundColor: dropRowHere()
                                      ? tokens().sel
                                      : activeSel()
                                        ? tokens().sel
                                        : selected()
                                          ? tokens().selInactive
                                          : rowStripes() && index() % 2 === 1
                                            ? tokens().bandBg
                                            : "transparent",
                                    borderWidth: dropRowHere() ? 1 : 0,
                                    borderLeftWidth: dropRowHere() ? 1 : isRounded() ? 0 : 2,
                                    borderLeftColor: dropRowHere()
                                      ? tokens().accent
                                      : activeSel()
                                        ? tokens().accent
                                        : selected()
                                          ? tokens().borderStrong
                                          : "transparent",
                                    borderBottomWidth: dropRowHere()
                                      ? 1
                                      : showPaneGridLines()
                                        ? 1
                                        : 0,
                                    borderColor: dropRowHere()
                                      ? tokens().accent
                                      : tokens().gridLine,
                                    cursor: "pointer",
                                  }}
                                >
                                  {/* Name Cell */}
                                  <View
                                    style={{
                                      flex: 1,
                                      minWidth: 100,
                                      height: "100%",
                                      flexDirection: "row",
                                      alignItems: "center",
                                      gap: 8,
                                      paddingLeft: 10,
                                      paddingRight: 8,
                                      opacity: contentOpacity(),
                                    }}
                                  >
                                    <If when={showFileIcons()}>
                                      <EntryIcon
                                        kind={entryAccessor().kind}
                                        extCategory={entryAccessor().extCategory}
                                        tag={entryAccessor().tag}
                                        targetPath={entryAccessor().targetPath}
                                        fullPath={entryPath()}
                                        size={
                                          iconScale() === "small"
                                            ? 16
                                            : iconScale() === "large"
                                              ? 24
                                              : 20
                                        }
                                        tokens={tokens()}
                                      />
                                    </If>
                                    <If
                                      when={isRenamingEntry(
                                        props.paneId(),
                                        path(),
                                        entryPath(),
                                        entryAccessor().name,
                                      )}
                                      else={
                                        <Text
                                          style={{
                                            numberOfLines: 1,
                                            flex: 1,
                                            color: tokens().text,
                                            fontFamily: activeSansFont(),
                                            fontSize: uiFs(12),
                                            fontWeight: 400,
                                            textAlignVertical: "center",
                                          }}
                                        >
                                          {entryAccessor().name}
                                        </Text>
                                      }
                                    >
                                      <InlineRenameInput
                                        testID={`inline-rename-input-${props.paneId()}`}
                                      />
                                    </If>
                                  </View>

                                    <View
                                      style={{
                                        flexDirection: "row",
                                        alignItems: "center",
                                        height: "100%",
                                        flexShrink: 0,
                                        opacity: contentOpacity(),
                                      }}
                                    >
                                      <If when={showColTypeSig()}>
                                        <View
                                          testID={`cell-type-${props.paneId()}-${entryAccessor().name}`}
                                          style={{
                                            width: effectiveColTypeW(),
                                            height: "100%",
                                            paddingLeft: metaPadX(),
                                            paddingRight: metaPadX(),
                                            borderLeftWidth: showPaneGridLines() ? 1 : 0,
                                            borderLeftColor: tokens().gridLine,
                                            justifyContent: "center",
                                            alignItems: "flex-start",
                                            overflow: "hidden",
                                          }}
                                        >
                                          <View
                                            style={{
                                              height: 18,
                                              borderRadius: uiRadius(5),
                                              paddingLeft: fileBadgeStyle() === "dot" ? 0 : 5,
                                              paddingRight: fileBadgeStyle() === "dot" ? 0 : 5,
                                              backgroundColor:
                                                fileBadgeStyle() === "dot"
                                                  ? "transparent"
                                                  : badge().bg,
                                              borderWidth: fileBadgeStyle() === "dot" ? 0 : 1,
                                              borderColor: badge().border,
                                              alignItems: "center",
                                              justifyContent: "center",
                                            }}
                                          >
                                            <Text
                                              style={{
                                                numberOfLines: 1,
                                                color:
                                                  fileBadgeStyle() === "dot"
                                                    ? tokens().muted
                                                    : badge().fg,
                                                fontFamily: activeMonoFont(),
                                                fontSize: 11,
                                                fontWeight: fileBadgeStyle() === "dot" ? 400 : 700,
                                                textAlignVertical: "center",
                                              }}
                                            >
                                              {entryAccessor().kind === "folder"
                                                ? "FOLDER"
                                                : entryAccessor().tag}
                                            </Text>
                                          </View>
                                        </View>
                                      </If>

                                      <If when={showColSizeSig()}>
                                        <View
                                          testID={`cell-size-${props.paneId()}-${entryAccessor().name}`}
                                          style={{
                                            width: effectiveColSizeW(),
                                            height: "100%",
                                            flexDirection: "row",
                                            alignItems: "center",
                                            justifyContent: "flex-end",
                                            paddingLeft: metaPadX(),
                                            paddingRight: metaPadX(),
                                            borderLeftWidth: showPaneGridLines() ? 1 : 0,
                                            borderLeftColor: tokens().gridLine,
                                            overflow: "hidden",
                                          }}
                                        >
                                          <ColoredSizeText
                                            label={() => entryAccessor().sizeLabel}
                                            selected={selected}
                                          />
                                        </View>
                                      </If>

                                      <If when={showColModSig()}>
                                        <View
                                          testID={`cell-modified-${props.paneId()}-${entryAccessor().name}`}
                                          style={{
                                            width: effectiveColModW(),
                                            height: "100%",
                                            flexDirection: "row",
                                            alignItems: "center",
                                            paddingLeft: metaPadX(),
                                            paddingRight: metaPadX(),
                                            borderLeftWidth: showPaneGridLines() ? 1 : 0,
                                            borderLeftColor: tokens().gridLine,
                                            overflow: "hidden",
                                          }}
                                        >
                                          <Text
                                            style={{
                                              numberOfLines: 1,
                                              flex: 1,
                                              color: tokens().muted,
                                              fontFamily: activeMonoFont(),
                                              fontSize: uiFs(12),
                                              textAlignVertical: "center",
                                            }}
                                          >
                                            {entryAccessor().modified}
                                          </Text>
                                        </View>
                                      </If>
                                      <If when={hasExtraDetailsCols()}>
                                        <If when={showColExtSig()}>
                                          <View
                                            style={{
                                              width: colExtWSig(),
                                              height: "100%",
                                              paddingLeft: 8,
                                              paddingRight: 8,
                                              borderLeftWidth: showPaneGridLines() ? 1 : 0,
                                              borderLeftColor: tokens().gridLine,
                                              justifyContent: "center",
                                              overflow: "hidden",
                                            }}
                                          >
                                            <Text
                                              style={{
                                                numberOfLines: 1,
                                                color: tokens().muted,
                                                fontFamily: activeMonoFont(),
                                                fontSize: 11,
                                                textAlignVertical: "center",
                                              }}
                                            >
                                              {entryAccessor().ext
                                                ? `.${entryAccessor().ext}`
                                                : entryAccessor().kind === "folder"
                                                  ? "—"
                                                  : entryAccessor().tag.toLowerCase()}
                                            </Text>
                                          </View>
                                        </If>
                                        <If when={showColCreatedSig()}>
                                          <View
                                            style={{
                                              width: effectiveColCreatedW(),
                                              height: "100%",
                                              paddingLeft: 8,
                                              paddingRight: 8,
                                              borderLeftWidth: showPaneGridLines() ? 1 : 0,
                                              borderLeftColor: tokens().gridLine,
                                              justifyContent: "center",
                                              overflow: "hidden",
                                            }}
                                          >
                                            <Text
                                              style={{
                                                numberOfLines: 1,
                                                color: tokens().muted,
                                                fontFamily: activeMonoFont(),
                                                fontSize: 11,
                                                textAlignVertical: "center",
                                              }}
                                            >
                                              {entryAccessor().created ?? entryAccessor().modified}
                                            </Text>
                                          </View>
                                        </If>
                                        <If when={showColAttrsSig()}>
                                          <View
                                            style={{
                                              width: colAttrsWSig(),
                                              height: "100%",
                                              paddingLeft: 8,
                                              paddingRight: 8,
                                              borderLeftWidth: showPaneGridLines() ? 1 : 0,
                                              borderLeftColor: tokens().gridLine,
                                              justifyContent: "center",
                                              overflow: "hidden",
                                            }}
                                          >
                                            <Text
                                              style={{
                                                numberOfLines: 1,
                                                color: tokens().muted,
                                                fontFamily: activeMonoFont(),
                                                fontSize: 11,
                                                textAlignVertical: "center",
                                              }}
                                            >
                                              {entryAccessor().attributes ??
                                                (entryAccessor().kind === "folder" ? "D----" : "-A---")}
                                            </Text>
                                          </View>
                                        </If>
                                      </If>
                                    </View>
                                </View>
                            );
                          }}
                        </List>
                )}
              </Each>
            </If>
            <If when={entries().length > 0 && viewModeSig() === "list"}>
              <Each of={[listMountKey()]} key={(k) => k}>
                {() => (
                          <List
                            testID={`compact-list-${props.paneId()}`}
                            each={listEntries()}
                            numColumns={compactListCols()}
                            keyExtractor={(entry) => entry.name}
                            ref={(r) => { scrollerRef = r; }}
                            estimatedItemSize={rowH() + 4}
                            onScroll={(e) => { clearActiveTooltip(280); scrollTop.set(e.offset.y); }}
                            onWheel={() => clearActiveTooltip(280)}
                            style={{ flex: 1, minHeight: 0 }}
                            contentStyle={{ padding: 6, gap: 4 }}
                          >
                            {(entryAccessor) => {
                                    const selected = computed(() =>
                                      selectedSet().has(entryAccessor().name),
                                    );
                                    const activeSel = computed(() => selected() && isActive());
                                    const entryPath = () =>
                                      entryFullPath(path(), entryAccessor());
                                    return (
                                      <View
                                        testID={`compact-item-${props.paneId()}-${entryAccessor().name}`}
                                        onContextMenu={(e) =>
                                          openEntryContextMenu(e, entryAccessor())
                                        }
                                        onMouseUp={(e) => {
                                          if (e.button === "right") {
                                            highlightEntryForContextMenu(
                                              props.paneId(),
                                              entryAccessor(),
                                            );
                                          }
                                        }}
                                        onPress={(e) => {
                                          if (e.clickCount >= 2 || paneClickMode() === "open") {
                                            openEntry(props.paneId(), entryAccessor());
                                          } else {
                                            selectEntry(props.paneId(), entryAccessor().name, {
                                              ctrl: e.modifiers.control,
                                              shift: e.modifiers.shift,
                                            });
                                          }
                                        }}
                                        hoverStyle={{
                                          backgroundColor: selected()
                                            ? activeSel()
                                              ? tokens().sel
                                              : tokens().selInactive
                                            : tokens().hover,
                                        }}
                                        style={{
                                          height: rowH(),
                                          flexDirection: "row",
                                          alignItems: "center",
                                          gap: 6,
                                          paddingLeft: 8,
                                          paddingRight: 8,
                                          borderRadius: uiRadius(4),
                                          backgroundColor: selected()
                                            ? activeSel()
                                              ? tokens().sel
                                              : tokens().selInactive
                                            : "transparent",
                                          borderWidth: 1,
                                          borderColor: activeSel()
                                            ? tokens().accent
                                            : "transparent",
                                          cursor: "pointer",
                                        }}
                                      >
                                        <If when={showFileIcons()}>
                                          <EntryIcon
                                            kind={entryAccessor().kind}
                                            extCategory={entryAccessor().extCategory}
                                            tag={entryAccessor().tag}
                                            fullPath={entryPath()}
                                            size={15}
                                            tokens={tokens()}
                                          />
                                        </If>
                                        <Text
                                          style={{
                                            flex: 1,
                                            numberOfLines: 1,
                                            color: tokens().text,
                                            fontFamily: activeSansFont(),
                                            fontSize: uiFs(12),
                                            fontWeight: entryAccessor().kind === "folder" ? 600 : 400,
                                          }}
                                        >
                                          {entryAccessor().name}
                                        </Text>
                                        <Text
                                          style={{
                                            color: tokens().muted,
                                            fontFamily: activeMonoFont(),
                                            fontSize: 10,
                                            flexShrink: 0,
                                          }}
                                        >
                                          {entryAccessor().kind === "folder"
                                            ? "DIR"
                                            : entryAccessor().sizeLabel}
                                        </Text>
                                      </View>
                                    );
                            }}
                          </List>
                )}
              </Each>
            </If>
            <If when={entries().length > 0 && viewModeSig() === "tree"}>
              {/* File Tree View Mode (Virtualized <List> over recursive DFS up to MAX_DEPTH = 6) */}
              <Each of={[listMountKey()]} key={(k) => k}>
                {() => (
                      <List
                        testID={`file-tree-${props.paneId()}`}
                        each={visibleTreeRows()}
                        keyExtractor={(r) => r.key}
                        ref={(r) => { scrollerRef = r; }}
                        estimatedItemSize={rowH()}
                        onScroll={(e) => { clearActiveTooltip(280); scrollTop.set(e.offset.y); }}
                        onWheel={() => clearActiveTooltip(280)}
                        style={{ flex: 1, minHeight: 0 }}
                        contentStyle={{ paddingBottom: 12, gap: 0 }}
                      >
                        {(row) => {
                            const selected = computed(() => {
                              const tSel = treeSelectedPath()[props.paneId()];
                              if (tSel) {
                                return (
                                  tSel.toLowerCase().replace(/\\+$/, "") ===
                                  row().fullPath.toLowerCase().replace(/\\+$/, "")
                                );
                              }
                              return (
                                row().depth === 0 &&
                                selectedSet().has(row().entry.name)
                              );
                            });
                            const badge = () =>
                              badgePaletteForEntry(
                                row().entry.kind,
                                row().entry.extCategory,
                                tokens(),
                                {
                                  ext: row().entry.ext,
                                  tag: row().entry.tag,
                                  name: row().entry.name,
                                  iconAccent: getShellIconAccent(
                                    row().fullPath,
                                    row().entry.kind === "folder",
                                  ),
                                },
                              );
                            const rowOpacity = () =>
                              isCutEntry(row().entry)
                                ? 0.5
                                : row().entry.hidden
                                  ? 0.55
                                  : 1;
                            const isDir = () => row().entry.kind === "folder";
                            return (
                                <View
                                  onContextMenu={(e) =>
                                    openEntryContextMenu(
                                      e,
                                      row().entry,
                                      row().fullPath,
                                      row().parentPath,
                                    )
                                  }
                                  hoverStyle={{
                                    backgroundColor: selected()
                                      ? isActive()
                                        ? tokens().sel
                                        : tokens().selInactive
                                      : tokens().hover,
                                  }}
                                  style={{
                                    height: rowH(),
                                    flexDirection: "row",
                                    alignItems: "center",
                                    paddingLeft: 8 + row().depth * 16,
                                    paddingRight: 10,
                                    gap: 4,
                                    backgroundColor: selected()
                                      ? isActive()
                                        ? tokens().sel
                                        : tokens().selInactive
                                      : "transparent",
                                    borderBottomWidth: showPaneGridLines() ? 1 : 0,
                                    borderColor: tokens().gridLine,
                                  }}
                                >
                                  {/* Clickable Chevron Hit Target (always mounted to avoid cell-recycle mount/unmount churn) */}
                                  <View
                                    onPress={() => {
                                      if (isDir()) treeToggleDir(props.paneId(), row().fullPath);
                                    }}
                                    role={isDir() ? "button" : undefined}
                                    accessibilityLabel={
                                      isDir()
                                        ? `${row().expanded ? "Collapse" : "Expand"} ${row().entry.name}`
                                        : undefined
                                    }
                                    hoverStyle={isDir() ? { backgroundColor: tokens().hoverStrong } : undefined}
                                    style={{
                                      width: 18,
                                      height: 18,
                                      borderRadius: uiRadius(5),
                                      alignItems: "center",
                                      justifyContent: "center",
                                      flexShrink: 0,
                                      opacity: isDir() ? 1 : 0,
                                      pointerEvents: isDir() ? "auto" : "none",
                                      cursor: isDir() ? "pointer" : "default",
                                      transform: [{ rotate: row().expanded ? "90deg" : "0deg" }],
                                      transitionProperty: "transform",
                                      transitionDuration: 140,
                                      transitionTimingFunction: "ease-out",
                                    }}
                                  >
                                    <SvgIcon name="chevronRight" size={11} color={tokens().muted} />
                                  </View>
                                  {/* Row Body: single-click selects in place; double-click folder expands/collapses in place, file opens */}
                                  <View
                                    onMouseUp={(e) => {
                                      if (e.button === "right") {
                                        highlightEntryForContextMenu(
                                          props.paneId(),
                                          row().entry,
                                          row().fullPath,
                                          row().parentPath,
                                        );
                                      } else {
                                        handleMiddleClickFolder(e, row().entry);
                                      }
                                    }}
                                    onMouseEnter={(e) =>
                                      enterCursorTip(
                                        `tree:${props.paneId()}:${row().fullPath}`,
                                        row().fullPath,
                                        e.pagePosition.x,
                                        e.pagePosition.y,
                                      )
                                    }
                                    onMouseMove={(e) => {
                                      if (!hasActiveOrPendingCursorTip()) return;
                                      moveCursorTip(
                                        `tree:${props.paneId()}:${row().fullPath}`,
                                        row().fullPath,
                                        e.pagePosition.x,
                                        e.pagePosition.y,
                                      );
                                    }}
                                    onMouseLeave={() =>
                                      leaveCursorTip(
                                        `tree:${props.paneId()}:${row().fullPath}`,
                                      )
                                    }
                                    onPress={(e) => {
                                      clearActiveTooltip();
                                      if (
                                        isRenamingEntry(
                                          props.paneId(),
                                          row().parentPath,
                                          row().fullPath,
                                          row().entry.name,
                                        )
                                      ) {
                                        return;
                                      }
                                      treeSelectRow(props.paneId(), row());
                                      if (e.clickCount >= 2) {
                                        if (isDir()) {
                                          treeToggleDir(props.paneId(), row().fullPath);
                                        } else {
                                          openEntry(
                                            props.paneId(),
                                            row().entry,
                                            row().parentPath,
                                          );
                                        }
                                      }
                                    }}
                                    role="button"
                                    style={{
                                      flex: 1,
                                      height: "100%",
                                      minWidth: 0,
                                      flexDirection: "row",
                                      alignItems: "center",
                                      gap: 7,
                                      opacity: rowOpacity(),
                                      cursor: "pointer",
                                    }}
                                  >
                                    <If when={showFileIcons()}>
                                      <EntryIcon
                                        kind={row().entry.kind}
                                        extCategory={row().entry.extCategory}
                                        tag={row().entry.tag}
                                        targetPath={row().entry.targetPath}
                                        fullPath={row().fullPath}
                                        size={16}
                                        tokens={tokens()}
                                      />
                                    </If>
                                    <If
                                      when={isRenamingEntry(
                                        props.paneId(),
                                        row().parentPath,
                                        row().fullPath,
                                        row().entry.name,
                                      )}
                                      else={
                                        <Text
                                          style={{
                                            numberOfLines: 1,
                                            flex: 1,
                                            color: selected()
                                              ? tokens().text
                                              : row().depth === 0
                                                ? tokens().text
                                                : tokens().muted,
                                            fontFamily: activeSansFont(),
                                            fontSize: uiFs(12),
                                            fontWeight: 400,
                                            textAlignVertical: "center",
                                          }}
                                        >
                                          {row().entry.name}
                                          {row().loading ? " …" : ""}
                                        </Text>
                                      }
                                    >
                                      <InlineRenameInput
                                        testID={`inline-rename-input-${props.paneId()}`}
                                      />
                                    </If>
                                    <View
                                      style={{
                                        height: 18,
                                        borderRadius: uiRadius(5),
                                        paddingLeft: 5,
                                        paddingRight: 5,
                                        backgroundColor: badge().bg,
                                        borderWidth: 1,
                                        borderColor: badge().border,
                                        alignItems: "center",
                                        justifyContent: "center",
                                      }}
                                    >
                                      <Text
                                        style={{
                                          color: badge().fg,
                                          fontFamily: activeMonoFont(),
                                          fontSize: 11,
                                          fontWeight: 700,
                                          textAlignVertical: "center",
                                        }}
                                      >
                                        {isDir() ? "FOLDER" : row().entry.tag}
                                      </Text>
                                    </View>
                                    <Text
                                      style={{
                                        width: 68,
                                        flexShrink: 0,
                                        numberOfLines: 1,
                                        textAlign: "right",
                                        color: selected()
                                          ? tokens().text
                                          : row().entry.sizeLabel.endsWith("GB") || row().entry.sizeLabel.endsWith("TB")
                                            ? tokens().danger
                                            : row().entry.sizeLabel.endsWith("MB")
                                              ? tokens().blue
                                              : tokens().muted,
                                        fontFamily: activeMonoFont(),
                                        fontSize: uiFs(12),
                                        textAlignVertical: "center",
                                      }}
                                    >
                                      {row().entry.sizeLabel}
                                    </Text>
                                  </View>
                                </View>
                            );
                          }}
                      </List>
                )}
              </Each>
            </If>
            <If when={entries().length > 0 && viewModeSig() === "grid"}>
              {/* Modern Rounded Grid Cards View (Native numColumns Virtualized <List>, HiDPI 128px icons) */}
              <Each of={[listMountKey()]} key={(k) => k}>
                {() => (
                  <List
                    testID={`grid-list-${props.paneId()}`}
                    each={listEntries()}
                    numColumns={gridColsSig()}
                    keyExtractor={(entry) => entry.name}
                    ref={(r) => { scrollerRef = r; }}
                    estimatedItemSize={GRID_CARD_H + GRID_GAP}
                    onScroll={(e) => { clearActiveTooltip(280); scrollTop.set(e.offset.y); }}
                    onWheel={() => clearActiveTooltip(280)}
                    style={{ flex: 1, minHeight: 0 }}
                    contentStyle={{
                      padding: GRID_PAD,
                      gap: GRID_GAP,
                    }}
                    footer={<View style={{ height: MARQUEE_STRIP_PX }} />}
                  >
                    {(entry) => {
                            const selected = computed(() =>
                              selectedSet().has(entry().name),
                            );
                            const badge = () =>
                              badgePaletteForEntry(
                                entry().kind,
                                entry().extCategory,
                                tokens(),
                                {
                                  ext: entry().ext,
                                  tag: entry().tag,
                                  name: entry().name,
                                  iconAccent: getShellIconAccent(
                                    entryFullPath(path(), entry()),
                                    entry().kind === "folder",
                                    40,
                                  ),
                                },
                              );
                            const cardOpacity = () =>
                              isCutEntry(entry()) ? 0.5 : entry().hidden ? 0.55 : 1;
                            const dropCardHere = () => {
                              const d = fileDrag();
                              return Boolean(
                                d &&
                                  !d.outbound &&
                                  d.target &&
                                  d.target.paneId === props.paneId() &&
                                  d.target.folderName === entry().name,
                              );
                            };

                            return (
                              <View
                                onContextMenu={(e) =>
                                  openEntryContextMenu(e, entry())
                                }
                                onMouseUp={(e) => {
                                  if (e.button === "right") {
                                    highlightEntryForContextMenu(
                                      props.paneId(),
                                      entry(),
                                    );
                                  } else {
                                    handleMiddleClickFolder(e, entry());
                                  }
                                }}
                                onMouseEnter={(e) =>
                                  enterCursorTip(
                                    `grid:${props.paneId()}:${entry().name}`,
                                    entry().name,
                                    e.pagePosition.x,
                                    e.pagePosition.y,
                                  )
                                }
                                onMouseMove={(e) => {
                                  if (!hasActiveOrPendingCursorTip()) return;
                                  moveCursorTip(
                                    `grid:${props.paneId()}:${entry().name}`,
                                    entry().name,
                                    e.pagePosition.x,
                                    e.pagePosition.y,
                                  );
                                }}
                                onMouseLeave={() =>
                                  leaveCursorTip(`grid:${props.paneId()}:${entry().name}`)
                                }
                                onTouchStart={() => { pressedRowEntry = entry(); }}
                                onPress={(e) => handleRowPress(e, entry())}
                                role="button"
                                hoverStyle={{
                                  backgroundColor: selected()
                                    ? tokens().sel
                                    : tokens().hover,
                                  borderColor: selected()
                                    ? tokens().accent
                                    : tokens().borderStrong,
                                }}
                                style={{
                                  width: 136,
                                  height: 122,
                                  borderRadius: uiRadius(5),
                                  justifyContent: "space-between",
                                  backgroundColor: dropCardHere()
                                    ? tokens().sel
                                    : selected()
                                      ? isActive()
                                        ? tokens().sel
                                        : tokens().selInactive
                                      : tokens().raised,
                                  borderWidth: dropCardHere() ? 2 : 1,
                                  borderColor:
                                    dropCardHere() || (selected() && isActive())
                                      ? tokens().accent
                                      : tokens().border,
                                  overflow: "hidden",
                                  cursor: "pointer",
                                }}
                              >
                                <View
                                  style={{
                                    flexDirection: "row",
                                    alignItems: "center",
                                    justifyContent: "flex-end",
                                    paddingLeft: 8,
                                    paddingRight: 8,
                                    paddingTop: 6,
                                    opacity: cardOpacity(),
                                  }}
                                >
                                  <View
                                    style={{
                                      height: 18,
                                      borderRadius: uiRadius(5),
                                      paddingLeft: 5,
                                      paddingRight: 5,
                                      backgroundColor: badge().bg,
                                      borderWidth: 1,
                                      borderColor: badge().border,
                                      alignItems: "center",
                                      justifyContent: "center",
                                    }}
                                  >
                                    <Text
                                      style={{
                                        color: badge().fg,
                                        fontFamily: activeMonoFont(),
                                        fontSize: 10,
                                        fontWeight: 700,
                                        textAlignVertical: "center",
                                      }}
                                    >
                                      {entry().kind === "folder" ? "DIR" : entry().tag}
                                    </Text>
                                  </View>
                                </View>

                                <View
                                  style={{
                                    alignItems: "center",
                                    gap: 5,
                                    paddingLeft: 8,
                                    paddingRight: 8,
                                    opacity: cardOpacity(),
                                  }}
                                >
                                  <If when={showFileIcons()}>
                                    <EntryIcon
                                      kind={entry().kind}
                                      extCategory={entry().extCategory}
                                      tag={entry().tag}
                                      targetPath={entry().targetPath}
                                      fullPath={entryFullPath(path(), entry())}
                                      size={40}
                                      tokens={tokens()}
                                    />
                                  </If>
                                  <If
                                    when={isRenamingEntry(
                                      props.paneId(),
                                      path(),
                                      entryFullPath(path(), entry()),
                                      entry().name,
                                    )}
                                    else={
                                      <Text
                                        style={{
                                          numberOfLines: 1,
                                          color: tokens().text,
                                          fontFamily: activeSansFont(),
                                          fontSize: uiFs(12),
                                          textAlign: "center",
                                          fontWeight: 400,
                                        }}
                                      >
                                        {entry().name}
                                      </Text>
                                    }
                                  >
                                    <InlineRenameInput
                                      testID={`inline-rename-input-${props.paneId()}`}
                                      centered
                                    />
                                  </If>
                                </View>

                                {/* Edge-to-edge card footer divider */}
                                <View
                                  style={{
                                    flexDirection: "row",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    paddingLeft: 8,
                                    paddingRight: 8,
                                    paddingTop: 4,
                                    paddingBottom: 5,
                                    borderTopWidth: 1,
                                    borderColor: tokens().gridLine,
                                    opacity: cardOpacity(),
                                  }}
                                >
                                  <Text
                                    style={{
                                      color: tokens().muted,
                                      fontFamily: activeSansFont(),
                                      fontSize: 10,
                                      numberOfLines: 1,
                                    }}
                                  >
                                    {entry().modified}
                                  </Text>
                                  <Text
                                    style={{
                                      color: tokens().muted,
                                      fontFamily: activeMonoFont(),
                                      fontSize: 11,
                                      fontWeight: 600,
                                    }}
                                  >
                                    {entry().sizeLabel}
                                  </Text>
                                </View>
                              </View>
                            );
                    }}
                  </List>
                )}
              </Each>
            </If>
            <If when={dropHere()}>
              <View
                testID={`file-drop-target-${props.paneId()}`}
                style={{
                  position: "absolute",
                  left: 2,
                  top: 2,
                  right: 2,
                  bottom: 2,
                  borderWidth: 2,
                  borderColor: tokens().accent,
                  borderRadius: uiRadius(6),
                }}
              />
            </If>
            <If when={marqueeBand() !== null}>
              <View
                testID={`marquee-${props.paneId()}`}
                style={{
                  position: "absolute",
                  left: marqueeBand()?.x ?? 0,
                  top: (marqueeBand()?.y ?? 0) - scrollTop(),
                  width: marqueeBand()?.w ?? 0,
                  height: marqueeBand()?.h ?? 0,
                  backgroundColor: tokens().sel,
                  opacity: 0.55,
                  borderWidth: 1,
                  borderColor: tokens().accent,
                }}
              />
            </If>
            <SharedEntryContextMenuHost
              paneId={props.paneId}
              target={() => entryCtxTarget()}
              onClose={() => entryCtxTarget.set(null)}
            />
            </View>
          </View>
        }
      >
        <If when={bgMenuOpen()}>
        {/* Pane Background Right-Click Menu */}
        <MenuItem
          onSelect={() => refreshPane(props.paneId())}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="refresh" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Refresh")}</Text>
          <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>F5</Text>
        </MenuItem>
        <MenuItem
          onSelect={pasteToActivePane}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="paste" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Paste")}</Text>
          <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>Ctrl+V</Text>
        </MenuItem>
        <MenuItem
          onSelect={selectAllInActivePane}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="check" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Select all")}</Text>
          <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>Ctrl+A</Text>
        </MenuItem>
        <MenuSeparator
          style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
        />
        <MenuItem
          onSelect={() => createFolderInline(props.paneId())}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="newFolder" size={15} color={tokens().amber} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("New Folder")}</Text>
        </MenuItem>
        <MenuItem
          onSelect={() => newItemModal.set({ kind: "file", initialValue: "notes.md" })}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="newFile" size={15} color={tokens().blue} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("New File")}</Text>
        </MenuItem>
        <Submenu
          offset={4}
          trigger={
            <View
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={ctxItemStyle()}
            >
              <SvgIcon name="newFile" size={15} color={tokens().emerald} />
              <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                {t("New")}
              </Text>
              <SvgIcon name="chevronRight" size={12} color={tokens().muted} />
            </View>
          }
        >
          <Each of={newTemplates()} key={(tpl) => tpl.ext}>
            {(tpl) => {
              const badgeColor = () => {
                const ext = tpl().ext.toLowerCase();
                if (ext === ".docx" || ext === ".doc") return "#2b7cd3";
                if (ext === ".xlsx" || ext === ".xls") return "#21a366";
                if (ext === ".pptx" || ext === ".ppt") return "#d24726";
                if (ext === ".zip") return tokens().amber;
                return tokens().blue;
              };
              return (
                <MenuItem
                  onSelect={() => createFileFromTemplate(props.paneId(), tpl())}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={ctxItemStyle()}
                >
                  <If
                    when={Boolean(tpl().iconUri)}
                    else={<SvgIcon name="newFile" size={14} color={badgeColor()} />}
                  >
                    <Image
                      src={tpl().iconUri!}
                      style={{ width: 15, height: 15, objectFit: "contain", flexShrink: 0 }}
                    />
                  </If>
                  <Text
                    style={{
                      flex: 1,
                      numberOfLines: 1,
                      color: tokens().text,
                      fontSize: 12,
                    }}
                  >
                    {tpl().label}
                  </Text>
                  <Text
                    style={{
                      color: tokens().muted,
                      fontFamily: FONT_MONO,
                      fontSize: 10,
                    }}
                  >
                    {tpl().ext}
                  </Text>
                </MenuItem>
              );
            }}
          </Each>
        </Submenu>
        <MenuItem
          onSelect={() => activeDialog.set({ kind: "bulkCreate" })}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="bulk" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Bulk Create...")}</Text>
        </MenuItem>
        <MenuSeparator
          style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
        />
        <MenuItem
          checked={pane().viewMode === "details"}
          onSelect={() => updatePane(props.paneId(), (p) => ({ ...p, viewMode: "details" }))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="list" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("View: Details")}</Text>
        </MenuItem>
        <MenuItem
          checked={pane().viewMode === "list"}
          onSelect={() => updatePane(props.paneId(), (p) => ({ ...p, viewMode: "list" }))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="list" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("View: Compact List")}</Text>
        </MenuItem>
        <MenuItem
          checked={pane().viewMode === "grid"}
          onSelect={() => updatePane(props.paneId(), (p) => ({ ...p, viewMode: "grid" }))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="grid" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("View: Grid")}</Text>
        </MenuItem>
        <MenuItem
          checked={pane().viewMode === "tree"}
          onSelect={() => updatePane(props.paneId(), (p) => ({ ...p, viewMode: "tree" }))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="folderTree" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("View: File Tree")}</Text>
        </MenuItem>
        <MenuItem
          checked={showHidden()}
          onSelect={() => showHidden.update((v) => !v)}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name={showHidden() ? "eye" : "eyeOff"} size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Show Hidden Items")}</Text>
        </MenuItem>
        <MenuItem
          onSelect={() => resetPaneColumns(props.paneId())}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="layoutEqualize" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Reset Column Widths")}</Text>
        </MenuItem>
        <MenuItem
          onSelect={() => copyTextToClipboard(path(), "Copied full path")}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {t("Copy Path")}
          </Text>
        </MenuItem>
        <MenuItem
          onSelect={() => openTerminalInDir(path(), "powershell")}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="terminal" size={15} color={tokens().blue} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {t("Open PowerShell Here")}
          </Text>
        </MenuItem>
        <MenuItem
          onSelect={() => openTerminalInDir(path(), "terminal")}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="terminal" size={15} color={tokens().emerald} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {t("Open in Terminal")}
          </Text>
        </MenuItem>
        <MenuItem
          onSelect={() => openSystemShellMenu(props.paneId())}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={ctxItemStyle()}
        >
          <SvgIcon name="sliders" size={15} color={tokens().muted} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {t("Open system menu...")}
          </Text>
        </MenuItem>
        <If when={menuVerbEnabled("bg-splits")}>
          <MenuSeparator
            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
          />
          <MenuItem
            disabled={paneCount() >= MAX_PANES}
            onSelect={() => addPaneRelative("right", path(), props.paneId())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="splitRight" size={15} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Right")}</Text>
          </MenuItem>
          <MenuItem
            disabled={paneCount() >= MAX_PANES}
            onSelect={() => addPaneRelative("left", path(), props.paneId())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="splitLeft" size={15} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Left")}</Text>
          </MenuItem>
          <MenuItem
            disabled={paneCount() >= MAX_PANES}
            onSelect={() => addPaneRelative("up", path(), props.paneId())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="splitUp" size={15} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Above")}</Text>
          </MenuItem>
          <MenuItem
            disabled={paneCount() >= MAX_PANES}
            onSelect={() => addPaneRelative("down", path(), props.paneId())}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="splitDown" size={15} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Below")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={equalizePanes}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="layoutEqualize" size={15} color={tokens().iconFg} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Equalize Panes")}</Text>
          </MenuItem>
          <MenuItem
            disabled={paneCount() <= 1}
            destructive
            onSelect={() => closePane(props.paneId())}
            hoverStyle={{ backgroundColor: tokens().dangerSoft }}
            style={ctxItemStyle()}
          >
            <SvgIcon name="paneClose" size={15} color={tokens().danger} />
            <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>{t("Close Pane")}</Text>
          </MenuItem>
        </If>
        </If>
      </ContextMenu>
    </View>
  );
}
