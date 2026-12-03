import { Text, View } from "nsh";
import type { JSX } from "nsh";
import { Menu, MenuItem, MenuSeparator } from "nsh/base";
import { backend } from "../backend";
import { SvgIcon, type IconName } from "../icons";
import { t } from "../lang";
import {
  activeDialog,
  activePaneId,
  activePaneState,
  activeSelectedEntry,
  addPaneRelative,
  backendLive,
  bottomDockTab,
  canRedo,
  canUndo,
  clipboard,
  closePane,
  commandPaletteOpen,
  copyOrCutSelection,
  copyTextToClipboard,
  createLinkInActivePane,
  currentPath,
  entryFullPath,
  equalizePanes,
  goBack,
  goForward,
  goUp,
  invertSelectionInActivePane,
  keymapHelpOpen,
  MAX_PANES,
  navigatePane,
  newItemModal,
  openEntry,
  paneCount,
  paneMode,
  pasteToActivePane,
  pushToast,
  quickLookOpen,
  redoEdit,
  refreshPane,
  roundedCorners,
  searchPopupOpen,
  selectAllInActivePane,
  showBottomDock,
  showHidden,
  showPreview,
  showSidebar,
  startInlineRename,
  swapPanes,
  syncOtherPane,
  togglePaneMode,
  toggleSort,
  tokens,
  trashSelected,
  uiRadius,
  undoEdit,
  updatePane,
  type SortKey,
} from "../state";
import { FONT_MONO, FONT_SANS } from "../theme";
import { clearActiveTooltip, tip } from "./Tip";

function menuPopupStyle(width = 220) {
  return {
    width,
    padding: 4,
    borderRadius: uiRadius(8),
    backgroundColor: tokens().raised,
    borderWidth: 1,
    borderColor: tokens().borderStrong,
    boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
    gap: 1,
  };
}

function menuRowStyle() {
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

function GroupBtn(props: {
  icon: IconName;
  label: string;
  active?: () => boolean;
  disabled?: () => boolean;
  dividerRight?: boolean;
  onPress: () => void;
}) {
  const isDisabled = () => props.disabled?.() ?? false;
  const isActive = () => props.active?.() ?? false;
  return (
    <View
      onPress={() => {
        if (!isDisabled()) props.onPress();
      }}
      role="button"
      accessibilityLabel={props.label}
      tooltip={tip(t(props.label))}
      hoverStyle={{ backgroundColor: isDisabled() ? "transparent" : tokens().hover }}
      activeStyle={{ backgroundColor: isDisabled() ? "transparent" : tokens().press }}
      style={{
        width: 28,
        height: 26,
        borderRadius: uiRadius(5),
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: isActive() ? tokens().accentSoft : "transparent",
        opacity: isDisabled() ? 0.34 : 1,
        cursor: isDisabled() ? "default" : "pointer",
      }}
    >
      <SvgIcon
        name={props.icon}
        size={15}
        color={isActive() ? tokens().accent : tokens().iconFg}
      />
    </View>
  );
}

function PillGroup(props: { children: JSX.Element | JSX.Element[] }) {
  const isRounded = () => roundedCorners();
  return (
    <View
      style={{
        height: 28,
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        paddingLeft: 0,
        paddingRight: 6,
        borderRadius: 0,
        backgroundColor: "transparent",
        borderRightWidth: isRounded() ? 0 : 1,
        borderColor: tokens().border,
        flexShrink: 0,
      }}
    >
      {props.children}
    </View>
  );
}

export function Toolbar() {
  const canBack = () => activePaneState().historyIndex > 0;
  const canForward = () =>
    activePaneState().historyIndex < activePaneState().history.length - 1;
  const hasSelection = () => activePaneState().selectedNames.length > 0;
  const isRounded = () => roundedCorners();

  return (
    <View
      onMouseLeave={() => clearActiveTooltip()}
      style={{
        height: 38,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 8,
        paddingRight: 8,
        gap: 6,
        backgroundColor: isRounded() ? tokens().surface : tokens().toolbar,
        borderBottomWidth: isRounded() ? 0 : 1,
        borderColor: tokens().border,
      }}
    >
      {/* Group 1: Navigation */}
      <PillGroup>
        <GroupBtn
          icon="back"
          label="Back (Alt+Left)"
          disabled={() => !canBack()}
          dividerRight
          onPress={() => goBack(activePaneId())}
        />
        <GroupBtn
          icon="forward"
          label="Forward (Alt+Right)"
          disabled={() => !canForward()}
          dividerRight
          onPress={() => goForward(activePaneId())}
        />
        <GroupBtn
          icon="up"
          label="Up (Alt+Up)"
          dividerRight
          onPress={() => goUp(activePaneId())}
        />
        <GroupBtn
          icon="refresh"
          label="Refresh (F5)"
          onPress={() => refreshPane(activePaneId())}
        />
      </PillGroup>

      {/* Group 2: File Edit */}
      <PillGroup>
        <GroupBtn
          icon="cut"
          label="Cut (Ctrl+X)"
          disabled={() => !hasSelection()}
          dividerRight
          onPress={() => copyOrCutSelection("cut")}
        />
        <GroupBtn
          icon="copy"
          label="Copy (Ctrl+C)"
          disabled={() => !hasSelection()}
          dividerRight
          onPress={() => copyOrCutSelection("copy")}
        />
        <GroupBtn
          icon="paste"
          label="Paste (Ctrl+V)"
          disabled={() => !clipboard()}
          dividerRight
          onPress={pasteToActivePane}
        />
        <GroupBtn
          icon="rename"
          label="Rename (F2)"
          disabled={() => !hasSelection()}
          dividerRight
          onPress={() => startInlineRename(activePaneId())}
        />
        <GroupBtn
          icon="del"
          label="Recycle (Del)"
          disabled={() => !hasSelection()}
          onPress={() => trashSelected(false)}
        />
      </PillGroup>

      {/* Group 3: Undo / Redo / New Folder+More / Organize */}
      <PillGroup>
        <GroupBtn
          icon="undo"
          label="Undo (Ctrl+Z)"
          disabled={() => !canUndo()}
          dividerRight
          onPress={undoEdit}
        />
        <GroupBtn
          icon="redo"
          label="Redo (Ctrl+Y)"
          disabled={() => !canRedo()}
          dividerRight
          onPress={redoEdit}
        />
        <GroupBtn
          icon="newFolder"
          label="New Folder (Ctrl+Shift+N)"
          onPress={() =>
            newItemModal.set({ kind: "folder", initialValue: "new-folder" })
          }
        />
        <Menu
          placement="bottom"
          align="start"
          offset={4}
          popupStyle={menuPopupStyle(204)}
          trigger={
            <View
              role="button"
              accessibilityLabel={t("Create More")}
              tooltip={tip(t("New File, Bulk Create, Links"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                width: 20,
                height: 26,
                borderRadius: uiRadius(5),
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <SvgIcon name="chevronDown" size={12} color={tokens().iconFg} />
            </View>
          }
        >
          <MenuItem
            onSelect={() =>
              newItemModal.set({ kind: "file", initialValue: "notes.md" })
            }
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="newFile" size={14} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("New File")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "bulkCreate" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="bulk" size={14} color={tokens().emerald} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              Bulk Create...
            </Text>
          </MenuItem>
          <MenuSeparator
            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
          />
          <MenuItem
            onSelect={() => createLinkInActivePane("symlink")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="symlink" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Symlink")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => createLinkInActivePane("hardlink")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="copyPath" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Hard Link")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => createLinkInActivePane("relative")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="symlink" size={14} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              Relative Symlink
            </Text>
          </MenuItem>
        </Menu>

        {/* Organize Full Menu */}
        <Menu
          placement="bottom"
          align="start"
          offset={4}
          popupStyle={menuPopupStyle(236)}
          trigger={
            <View
              role="button"
              accessibilityLabel={t("Organize")}
              tooltip={tip(t("Organize & File Tools"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                height: 26,
                borderRadius: uiRadius(5),
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingLeft: 8,
                paddingRight: 7,
                cursor: "pointer",
              }}
            >
              <SvgIcon name="symlink" size={14} color={tokens().iconFg} />
              <Text
                style={{
                  color: tokens().text,
                  fontFamily: FONT_SANS,
                  fontSize: 12,
                  fontWeight: 600,
                  textAlignVertical: "center",
                }}
              >
                {t("Organize")}
              </Text>
              <SvgIcon name="chevronDown" size={12} color={tokens().muted} />
            </View>
          }
        >
          <MenuItem
            onSelect={() => {
              const e = activeSelectedEntry();
              if (e) openEntry(activePaneId(), e);
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="open" size={14} color={tokens().accent} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Open")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={selectAllInActivePane}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="check" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Select all")}</Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 10 }}>Ctrl+A</Text>
          </MenuItem>
          <MenuItem
            onSelect={invertSelectionInActivePane}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="filter" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Invert selection")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "selectGroup", mode: "select" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="plus" size={14} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Select Group...")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "selectGroup", mode: "unselect" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="close" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Unselect Group...")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => {
              const e = activeSelectedEntry();
              const base = currentPath(activePaneState());
              copyTextToClipboard(e ? entryFullPath(base, e) : base, "Copied full path");
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="copyPath" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Copy Full Path")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => searchPopupOpen.set(true)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="search" size={14} color={tokens().accent} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Find Files...")}</Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 10 }}>Ctrl+F</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "duplicateFinder" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="scan" size={14} color={tokens().amber} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Find Duplicate Files...")}</Text>
          </MenuItem>
          <MenuSeparator
            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
          />
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "extractArchive" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="extract" size={14} color={tokens().violet} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Extract Zip...")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "packFiles" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="zip" size={14} color={tokens().violet} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Pack Files...")}</Text>
            <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 10 }}>Alt+F5</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "bulkRename" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="rename" size={14} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Bulk Rename...")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "syncDirs" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="sync" size={14} color={tokens().emerald} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              Synchronize Directories...
            </Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "compareContents" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="compare" size={14} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              Compare Contents...
            </Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "checksums", mode: "create" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="checksum" size={14} color={tokens().emerald} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              Create Checksums...
            </Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "checksums", mode: "verify" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="checksum" size={14} color={tokens().amber} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              Verify Checksums...
            </Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "splitFile" })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="splitFile" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Split File...")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => {
              const e = activeSelectedEntry();
              const base = currentPath(activePaneState());
              if (backendLive() && e) {
                backend
                  .combineFiles(entryFullPath(base, e))
                  .then((res) => {
                    pushToast(
                      `Combined ${res.partsCount} part(s)`,
                      `${res.outputPath} · CRC ${res.crcOk ? "OK" : "MISMATCH"}`,
                      res.crcOk ? "ok" : "warn",
                    );
                    refreshPane(activePaneId());
                  })
                  .catch((err) =>
                    pushToast("Combine failed", err.message, "danger"),
                  );
              } else {
                pushToast(
                  "Combined split parts",
                  "Reassembled .001-.003 into archive",
                  "ok",
                );
              }
            }}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="bulk" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Combine Files")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "fileEditor", editable: false })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="fileText" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("View File")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={() => activeDialog.set({ kind: "fileEditor", editable: true })}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="editFile" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Edit File")}</Text>
          </MenuItem>
          <MenuSeparator
            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
          />
          <MenuItem
            onSelect={swapPanes}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="layoutEqualize" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Swap Panes")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={syncOtherPane}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="chevronRight" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
              Sync Active to Other Pane
            </Text>
          </MenuItem>
          <MenuItem
            onSelect={() => navigatePane(activePaneId(), "trash://")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="recycleBin" size={14} color={tokens().rose} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Recycle Bin")}</Text>
          </MenuItem>
          <MenuItem
            destructive
            onSelect={() => activeDialog.set({ kind: "emptyRecycleConfirm" })}
            hoverStyle={{ backgroundColor: tokens().dangerSoft }}
            style={menuRowStyle()}
          >
            <SvgIcon name="emptyRecycle" size={14} color={tokens().danger} />
            <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>
              Empty Recycle Bin
            </Text>
          </MenuItem>
          <MenuSeparator
            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
          />
          <MenuItem
            onSelect={() => keymapHelpOpen.set(true)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="keymap" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Keymap")}</Text>
          </MenuItem>
        </Menu>
      </PillGroup>

      {/* Group 4: View & Layout */}
      <PillGroup>
        <GroupBtn
          icon={showHidden() ? "eye" : "eyeOff"}
          label={showHidden() ? "Hide . items" : "Show . items"}
          active={() => showHidden()}
          dividerRight
          onPress={() => showHidden.update((v) => !v)}
        />
        <GroupBtn
          icon="list"
          label="Details View"
          active={() => activePaneState().viewMode === "details"}
          dividerRight
          onPress={() =>
            updatePane(activePaneId(), (p) => ({ ...p, viewMode: "details" }))
          }
        />
        <GroupBtn
          icon="grid"
          label="Thumbnail Grid"
          active={() => activePaneState().viewMode === "grid"}
          dividerRight
          onPress={() =>
            updatePane(activePaneId(), (p) => ({ ...p, viewMode: "grid" }))
          }
        />
        <GroupBtn
          icon="folderTree"
          label="File Tree View"
          active={() => activePaneState().viewMode === "tree"}
          dividerRight
          onPress={() =>
            updatePane(activePaneId(), (p) => ({
              ...p,
              viewMode: p.viewMode === "tree" ? "details" : "tree",
            }))
          }
        />
        <GroupBtn
          icon="sliders"
          label="Compact List"
          active={() => activePaneState().viewMode === "list"}
          dividerRight
          onPress={() =>
            updatePane(activePaneId(), (p) => ({ ...p, viewMode: "list" }))
          }
        />

        {/* Sort Dropdown */}
        <Menu
          placement="bottom"
          align="start"
          offset={4}
          popupStyle={menuPopupStyle(164)}
          trigger={
            <View
              role="button"
              accessibilityLabel={t("Sort")}
              tooltip={tip(t("Sort Columns"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                width: 28,
                height: 26,
                borderRadius: uiRadius(5),
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <SvgIcon name="sort" size={15} color={tokens().iconFg} />
            </View>
          }
        >
          {(
            [
              { key: "name", label: "Name" },
              { key: "ext", label: "Extension" },
              { key: "size", label: "Size" },
              { key: "modified", label: "Modified" },
              { key: "type", label: "Type" },
            ] as { key: SortKey; label: string }[]
          ).map((item) => (
            <MenuItem
              checked={activePaneState().sortKey === item.key}
              onSelect={() => toggleSort(activePaneId(), item.key)}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                height: 28,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingLeft: 9,
                paddingRight: 9,
                cursor: "pointer",
              }}
            >
              <Text style={{ color: tokens().text, fontSize: 12 }}>
                {item.label}
              </Text>
              <If when={activePaneState().sortKey === item.key}>
                <Text style={{ color: tokens().blue, fontSize: 11, fontWeight: 700 }}>
                  {activePaneState().sortDir === "asc" ? "ASC" : "DESC"}
                </Text>
              </If>
            </MenuItem>
          ))}
        </Menu>

        {/* Layout Dropdown matching Original OwlCommander */}
        <Menu
          placement="bottom"
          align="start"
          offset={4}
          popupStyle={menuPopupStyle(212)}
          trigger={
            <View
              role="button"
              accessibilityLabel={t("Layout")}
              tooltip={tip(t("Layout, Panes & Docks"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                width: 28,
                height: 26,
                borderRadius: uiRadius(5),
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <SvgIcon name="layout" size={15} color={tokens().iconFg} />
            </View>
          }
        >
          <View style={{ paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 3 }}>
            <Text
              style={{
                color: tokens().muted,
                fontFamily: FONT_SANS,
                fontSize: 10,
                fontWeight: 700,
              }}
            >
              ADD PANE ({paneCount()}/{MAX_PANES})
            </Text>
          </View>
          <MenuItem
            disabled={paneCount() >= MAX_PANES}
            onSelect={() => addPaneRelative("left")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="splitLeft" size={14} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Left")}</Text>
          </MenuItem>
          <MenuItem
            disabled={paneCount() >= MAX_PANES}
            onSelect={() => addPaneRelative("right")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="splitRight" size={14} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Right")}</Text>
          </MenuItem>
          <MenuItem
            disabled={paneCount() >= MAX_PANES}
            onSelect={() => addPaneRelative("up")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="splitUp" size={14} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Above")}</Text>
          </MenuItem>
          <MenuItem
            disabled={paneCount() >= MAX_PANES}
            onSelect={() => addPaneRelative("down")}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="splitDown" size={14} color={tokens().blue} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Add Pane Below")}</Text>
          </MenuItem>
          <MenuSeparator
            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
          />
          <MenuItem
            disabled={paneCount() <= 1}
            onSelect={() => closePane()}
            hoverStyle={{ backgroundColor: tokens().dangerSoft }}
            style={menuRowStyle()}
          >
            <SvgIcon name="paneClose" size={14} color={tokens().danger} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Close Active Pane")}</Text>
          </MenuItem>
          <MenuItem
            onSelect={equalizePanes}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="layoutEqualize" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Equalize Panes")}</Text>
          </MenuItem>
          <MenuItem
            checked={paneMode() === "dual"}
            onSelect={togglePaneMode}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="layout" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Multi-Pane Split")}</Text>
          </MenuItem>
          <MenuSeparator
            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
          />
          <MenuItem
            checked={showSidebar()}
            onSelect={() => showSidebar.update((v) => !v)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="panelLeft" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Side Dock")}</Text>
          </MenuItem>
          <MenuItem
            checked={showPreview()}
            onSelect={() => showPreview.update((v) => !v)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="panelRight" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Preview Dock")}</Text>
          </MenuItem>
          <MenuItem
            checked={showBottomDock()}
            onSelect={() => showBottomDock.update((v) => !v)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={menuRowStyle()}
          >
            <SvgIcon name="panelBottom" size={14} color={tokens().muted} />
            <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Bottom Dock")}</Text>
          </MenuItem>
        </Menu>
      </PillGroup>

      {/* Group 5: Tools (Remote/SFTP, Quick Look, Shell Command, Quick Add Pane) */}
      <PillGroup>
        <GroupBtn
          icon="remote"
          label="Remote / SFTP"
          dividerRight
          onPress={() => activeDialog.set({ kind: "remoteSftp" })}
        />
        <GroupBtn
          icon="quickLook"
          label="Quick Look (Space)"
          dividerRight
          onPress={() => quickLookOpen.update((v) => !v)}
        />
        <GroupBtn
          icon="terminal"
          label="Shell Command"
          dividerRight
          onPress={() => activeDialog.set({ kind: "shellCommand" })}
        />
        <GroupBtn
          icon="paneAdd"
          label="Add Pane"
          disabled={() => paneCount() >= MAX_PANES}
          onPress={() => addPaneRelative("right")}
        />
      </PillGroup>

      <View style={{ flex: 1 }} />

      {/* Multi-Function Search Trigger Bar (Ctrl+F) */}
      <View
        onPress={() => searchPopupOpen.set(true)}
        role="button"
        accessibilityLabel={t("Search Files (Ctrl+F)")}
        tooltip={tip(t("Multi-Function Search (Ctrl+F) — names, file contents, filters & duplicates"))}
        hoverStyle={{ backgroundColor: tokens().hover, borderColor: tokens().accent }}
        style={{
          width: 212,
          height: 27,
          borderRadius: uiRadius(8),
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingLeft: 8,
          paddingRight: 6,
          backgroundColor: tokens().bg,
          borderWidth: 1,
          borderColor: isRounded() ? tokens().border : tokens().borderStrong,
          cursor: "pointer",
        }}
      >
        <SvgIcon name="search" size={14} color={isRounded() ? tokens().muted : tokens().accent} />
        <Text
          style={{
            flex: 1,
            numberOfLines: 1,
            color: tokens().muted,
            fontFamily: FONT_SANS,
            fontSize: 12,
            textAlignVertical: "center",
          }}
        >
          {t("Search files...")}
        </Text>
        <View
          style={{
            height: 18,
            borderRadius: uiRadius(4),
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
              color: tokens().text,
              fontFamily: FONT_MONO,
              fontSize: 10,
              fontWeight: 600,
              textAlignVertical: "center",
            }}
          >
            Ctrl+F
          </Text>
        </View>
      </View>

      {/* Command Palette Trigger */}
      <View
        onPress={() => commandPaletteOpen.set(true)}
        role="button"
        tooltip={tip(t("Command Palette (Ctrl+K)"))}
        hoverStyle={{ backgroundColor: tokens().hover, borderColor: tokens().borderStrong }}
        style={{
          height: 27,
          borderRadius: uiRadius(8),
          paddingLeft: 8,
          paddingRight: 8,
          backgroundColor: tokens().bg,
          borderWidth: 1,
          borderColor: tokens().border,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          cursor: "pointer",
        }}
      >
        <Text
          style={{
            color: tokens().muted,
            fontFamily: FONT_MONO,
            fontSize: 10,
            fontWeight: 600,
            textAlignVertical: "center",
          }}
        >
          Ctrl+K
        </Text>
      </View>
    </View>
  );
}
