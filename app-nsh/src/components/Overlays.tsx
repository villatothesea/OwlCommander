import { Image, Overlay, Scroll, signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import { Command, ContextMenu, Dialog, Input, Menu, MenuItem, Switch } from "nsh/base";
import { backend, type SearchHitDto, type SearchProgressDto } from "../backend";
import { EntryIcon, OwlCompanion, ShellIcon, SvgIcon, type IconName } from "../icons";
import { LANGS, lang, langNativeName, t, tf } from "../lang";
import { buildRemoteUrl, detectProvider, joinPath, leafName } from "../mockFs";
import { dropRefusal } from "../fileDrag";
import {
  isMarkdownFile,
  MarkdownModeToggle,
  MarkdownPreview,
  type MarkdownViewMode,
} from "./MarkdownPreview";
import {
  accentColor,
  activeDialog,
  activeMonoFont,
  activePaneId,
  activePaneState,
  activePreview,
  activeSansFont,
  activeSelectedEntry,
  addPaneRelative,
  APP_VERSION,
  appDisplayVersion,
  applyNewOrRename,
  applyYaziMgrToPanes,
  backendLive,
  bottomDockTab,
  bridgeInfo,
  buildDiagnosticsText,
  bumpUiFontSize,
  cjkFont,
  clearAllVariantOverrides,
  clearTokenOverride,
  closePane,
  colorMode,
  commandPaletteOpen,
  confirmCloseBusy,
  contextMenuItems,
  copyOrCutSelection,
  copyTextToClipboard,
  createFolderInline,
  crossPaneDragMode,
  currentPath,
  currentVariantKey,
  customKeybindings,
  defaultChecksumAlgo,
  defaultPackFormat,
  defaultSplitChunkMb,
  deleteAskFirst,
  deleteContextMenuItem,
  density,
  dependenciesLoading,
  dependenciesStatus,
  dirs,
  dismissOwlBubble,
  doubleClickOpen,
  drives,
  dropDestination,
  entryFullPath,
  equalizePanes,
  exportThemeJson,
  fileBadgeStyle,
  fileDrag,
  folderIconStyle,
  foldersFirst,
  followSystemColor,
  iconCap,
  iconStroke,
  importThemeJson,
  insertContextMenuSeparatorAfter,
  INSTALLER_TRACK,
  keymapHelpOpen,
  keymapProfile,
  latinFollowCjk,
  latinFont,
  launchPrivileges,
  legacyImportBusy,
  legacyImported,
  legacyImportSummary,
  legacySourceDir,
  middleClickFolder,
  monoFont,
  menuItemAppliesToScene,
  moveContextMenuItem,
  type ContextMenuScene,
  type ContextMenuSchemeItem,
  navigatePane,
  newItemModal,
  openConfigDirectory,
  openKeymapFile,
  openSearchHitsInPane,
  openSearchPopup,
  revealEntryInPane,
  setPaneViewMode,
  formatCount,
  formatLatencyMs,
  lastSearchLatency,
  elevateForSearchIndex,
  elevationBusy,
  elevationStatus,
  rebuildSearchIndex,
  recordSearchLatency,
  refreshSearchIndexStatus,
  searchIndexBadge,
  searchIndexProgress,
  searchIndexStatus,
  searchProgress,
  searchProgressView,
  owlBank,
  owlBubble,
  owlBubbleCountdown,
  owlBubbleLife,
  owlBubbleNotifications,
  owlFlyToTarget,
  owlMode,
  owlPos,
  owlPose,
  paneClickMode,
  paneMode,
  pasteToActivePane,
  dockFolderShortcuts,
  pinPreview,
  previewByteLimitKb,
  probeDependencies,
  pushToast,
  quickLookOpen,
  recordSearchHistory,
  reloadYaziConfiguration,
  remoteBookmarks,
  removeSearchHistory,
  resetContextMenuItems,
  resetCustomKeybindings,
  resetSettingsPage,
  restoreSession,
  roundedCorners,
  rowStripes,
  runLegacyConfigImport,
  schedulePersistSettings,
  searchHistory,
  searchPopupOpen,
  selectEntry,
  selectWorkspaceTab,
  setAppLanguage,
  setCustomAccent,
  setCustomKeybinding,
  setOwlBubbleHovered,
  setOwlCompanionEnabled,
  setSurfaceTone,
  setTokenOverride,
  settingsOpen,
  settingsPage,
  showBottomDock,
  showFileIcons,
  showHidden,
  showOwlCompanion,
  showPaneGridLines,
  showPreview,
  showSidebar,
  showSystemShellMenu,
  sortedEntries,
  surfaceTone,
  swapPanes,
  syncFollowSystemTheme,
  syncOtherPane,
  themeFamilyId,
  themeOverrides,
  toastOnDone,
  toggleContextMenuItem,
  tooltipDelayMs,
  togglePaneMode,
  tokens,
  uiFontSize,
  uiFs,
  uiRadius,
  checkForUpdates,
  installAvailableUpdate,
  updateChecking,
  updateInfo,
  updateInstalling,
  updateStatusMessage,
  windowViewport,
  workerCount,
  workspaceTabs,
  yaziLinemode,
  yaziSortBy,
  yaziSortReverse,
  type SettingsPage,
  type YaziSortBy,
  dataLayout,
  openDataMigration,
  connectPairedHost,
  copyPeerOffer,
  peerHostStatus,
  peerPairedHosts,
  startPeerHost,
} from "../state";
import {
  computeOwlBubbleLayout,
  OWL_EMOTION_LABEL,
  OWL_FOOT,
  OWL_H,
  OWL_W,
} from "../owlCompanion";
import {
  clickOwl,
  owlColorful,
  owlEmotion,
  owlMoodEnabled,
  owlPaletteFor,
  owlQuips,
  owlRainbowMode,
  setOwlHovered,
} from "../state";
import {
  OwlMenuItems,
  owlMenuPopupStyle,
  OwlParticleLayer,
  OwlPlumagePicker,
  OwlStudioCard,
} from "./OwlCompanionUI";
import {
  CJK_FONT_OPTIONS,
  EDITABLE_TOKEN_GROUPS,
  FAMILIES,
  LATIN_FONT_OPTIONS,
  MONO_FONT_OPTIONS,
  resolveTheme,
  SURFACE_TONE_PRESETS,
} from "../theme";
import { ColorPalette } from "./ColorPalette";
import { CornerRadiusStepper } from "./CornerRadiusStepper";
import { clearActiveTooltip, tip } from "./Tip";
import { ToolDialogsLayer } from "./ToolDialogs";

export { ToolDialogsLayer };

function CenteredDialog(props: {
  open: () => boolean;
  onClose: () => void;
  width: number;
  height?: number;
  maxHeight?: number;
  bg?: () => string;
  children: JSX.Element | JSX.Element[];
}) {
  return (
    <Dialog
      open={props.open()}
      animation="fade"
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
      backdropStyle={{ backgroundColor: tokens().scrim }}
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        onPress={props.onClose}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
        }}
      />
      <View
        onPressDown={() => clearActiveTooltip()}
        style={{
          width: props.width,
          height: props.height,
          maxHeight: props.maxHeight,
          borderRadius: uiRadius(5),
          backgroundColor: props.bg ? props.bg() : tokens().bg,
          borderWidth: 1,
          borderColor: tokens().borderStrong,
          boxShadow: "0 24px 64px rgba(0,0,0,0.45)",
          overflow: "hidden",
        }}
      >
        {props.children}
      </View>
    </Dialog>
  );
}

/** Static command-palette ids (dynamic ones use `tab:<id>` / `go:<path>`). */
export const PALETTE_COMMAND_IDS = [
"multi-search",
"find-dupes",
"nav-trash",
"add-pane-r",
"add-pane-d",
"equalize",
"close-pane",
"toggle-pane",
"swap-panes",
"sync-panes",
"toggle-sidebar",
"toggle-preview",
"toggle-dock",
"toggle-hidden",
"toggle-theme-mode",
"open-settings",
"new-folder",
"bulk-rename",
"shell-cmd",
"remote-sftp",
"peer-transfer",
"owlpeer-start-host",
"owlpeer-copy-offer",
"pane-tasks",
"pane-diskscan",
"pane-files",
"copy-sel",
"paste-sel",
] as const;

/** Runs a command-palette entry; returns false for an id with no handler (a dead command). */
export function runPaletteCommand(id: string): boolean {
  commandPaletteOpen.set(false);
  if (id.startsWith("tab:")) {
    selectWorkspaceTab(id.slice(4));
    return true;
  }
  if (id.startsWith("go:")) {
    navigatePane(activePaneId(), id.slice(3));
    return true;
  }
  if (id.startsWith("owlpeer:")) {
    connectPairedHost(id.slice("owlpeer:".length));
    return true;
  }
  switch (id) {
    case "multi-search":
      openSearchPopup();
      break;
    case "nav-trash":
      navigatePane(activePaneId(), "trash://");
      break;
    case "pane-files":
      setPaneViewMode(activePaneId(), "files");
      break;
    case "pane-tasks":
      setPaneViewMode(activePaneId(), "tasks");
      break;
    case "pane-diskscan":
      setPaneViewMode(activePaneId(), "diskscan");
      break;
    case "remote-sftp":
      activeDialog.set({ kind: "remoteSftp" });
      break;
    case "peer-transfer":
      activeDialog.set({ kind: "remoteSftp", tab: "peer" });
      break;
    case "owlpeer-start-host":
      startPeerHost();
      break;
    case "owlpeer-copy-offer":
      if (peerHostStatus()?.running) {
        copyPeerOffer();
      } else {
        startPeerHost().then(() => copyPeerOffer());
      }
      break;
    case "add-pane-r":
      addPaneRelative("right");
      break;
    case "add-pane-d":
      addPaneRelative("down");
      break;
    case "equalize":
      equalizePanes();
      break;
    case "close-pane":
      closePane();
      break;
    case "toggle-pane":
      togglePaneMode();
      break;
    case "swap-panes":
      swapPanes();
      break;
    case "sync-panes":
      syncOtherPane();
      break;
    case "toggle-sidebar":
      showSidebar.update((v) => !v);
      break;
    case "toggle-preview":
      showPreview.update((v) => !v);
      break;
    case "toggle-dock":
      showBottomDock.update((v) => !v);
      break;
    case "toggle-hidden":
      showHidden.update((v) => !v);
      schedulePersistSettings();
      break;
    case "toggle-theme-mode":
      // Same as the TitleBar toggle: an explicit choice stops following the system theme,
      // otherwise the next system sync silently reverts it.
      followSystemColor.set(false);
      colorMode.update((m) => (m === "dark" ? "light" : "dark"));
      schedulePersistSettings();
      break;
    case "open-settings":
      settingsOpen.set(true);
      break;
    case "new-folder":
      createFolderInline();
      break;
    case "find-dupes":
      activeDialog.set({ kind: "duplicateFinder" });
      break;
    case "bulk-rename":
      activeDialog.set({ kind: "bulkRename" });
      break;
    case "shell-cmd":
      activeDialog.set({ kind: "shellCommand" });
      break;
    case "copy-sel":
      copyOrCutSelection("copy");
      break;
    case "paste-sel":
      pasteToActivePane();
      break;
    default:
      return false;
  }
  return true;
}

export function CommandPaletteOverlay() {
  const commands = () => {
    const items: { id: string; label: string; group: string; shortcut?: string }[] = [
      { id: "multi-search", label: t("Search Files & Content..."), group: t("Search"), shortcut: "ctrl+f" },
      { id: "find-dupes", label: t("Find Duplicate Files"), group: t("Search") },
      { id: "nav-trash", label: t("Open System Recycle Bin"), group: t("Locations") },
      { id: "add-pane-r", label: t("Add Pane Right"), group: t("Layout") },
      { id: "add-pane-d", label: t("Add Pane Below"), group: t("Layout") },
      { id: "equalize", label: t("Equalize All Panes"), group: t("Layout") },
      { id: "close-pane", label: t("Close Active Pane"), group: t("Layout") },
      {
        id: "toggle-pane",
        label: paneMode() === "dual" ? t("Switch to Single-Pane Mode") : t("Switch to Multi-Pane Mode"),
        group: t("Layout"),
      },
      { id: "swap-panes", label: t("Swap Panes"), group: t("Layout") },
      { id: "sync-panes", label: t("Sync Active Location to Other Pane"), group: t("Layout") },
      { id: "toggle-sidebar", label: t("Toggle Quick Access Sidebar"), group: t("Layout"), shortcut: "ctrl+b" },
      { id: "toggle-preview", label: t("Toggle Preview Inspector"), group: t("Layout") },
      { id: "toggle-dock", label: t("Toggle Bottom Task Dock"), group: t("Layout") },
      {
        id: "toggle-hidden",
        label: showHidden() ? t("Hide Dotfiles & Hidden Items") : t("Show Hidden Files"),
        group: t("View"),
      },
      {
        id: "toggle-theme-mode",
        label: tokens().dark ? t("Switch to Light Mode") : t("Switch to Dark Mode"),
        group: t("Appearance"),
      },
      { id: "open-settings", label: t("Open OwlCommander Settings"), group: t("Appearance") },
      { id: "new-folder", label: t("Create New Folder"), group: t("Actions"), shortcut: "ctrl+shift+n" },
      { id: "bulk-rename", label: t("Open Bulk Rename"), group: t("Tools") },
      { id: "shell-cmd", label: t("Run Shell Command (:)"), group: t("Tools") },
      { id: "remote-sftp", label: t("Connect Remote SFTP..."), group: t("Tools") },
      { id: "peer-transfer", label: t("OwlPeer Direct & Relay..."), group: t("Tools") },
      { id: "owlpeer-start-host", label: t("OwlPeer: Start Host on This PC"), group: t("Tools") },
      { id: "owlpeer-copy-offer", label: t("OwlPeer: Copy Pairing Offer"), group: t("Tools") },
      { id: "pane-files", label: t("Pane: Files"), group: t("Pane") },
      { id: "pane-tasks", label: t("Pane: Task Manager"), group: t("Pane") },
      { id: "pane-diskscan", label: t("Pane: Disk Scanner"), group: t("Pane") },
      { id: "copy-sel", label: t("Copy Selected Items"), group: t("Actions"), shortcut: "ctrl+c" },
      { id: "paste-sel", label: t("Paste Clipboard Items"), group: t("Actions"), shortcut: "ctrl+v" },
    ];

    for (const tab of workspaceTabs()) {
      items.push({
        id: `tab:${tab.id}`,
        label: tf("Switch Tab: {title}", { title: tab.title }),
        group: t("Tabs"),
      });
    }
    for (const drv of drives()) {
      items.push({
        id: `go:${drv.path}`,
        label: tf("Open Drive {label}", { label: drv.label }),
        group: t("Drives"),
      });
    }
    for (const pin of dockFolderShortcuts()) {
      items.push({
        id: `go:${pin.path}`,
        label: tf("Go to {label} ({path})", { label: pin.label, path: pin.path }),
        group: t("Pinned"),
      });
    }
    for (const bm of remoteBookmarks()) {
      const url = buildRemoteUrl(bm);
      items.push({
        id: `go:${url}`,
        label: tf("Connect Remote: {label}", { label: bm.label }),
        group: t("Remote"),
      });
    }
    for (const host of peerPairedHosts()) {
      items.push({
        id: `owlpeer:${host.hostId}`,
        label: tf("Connect OwlPeer: {label}", { label: host.name }),
        group: t("Remote"),
      });
    }
    return items;
  };


  return (
    <CenteredDialog
      open={() => commandPaletteOpen()}
      onClose={() => commandPaletteOpen.set(false)}
      width={580}
      maxHeight={460}
      bg={() => tokens().raised}
    >
      <Command
        items={commands()}
        autoFocus
        placeholder={t("Type a command, tab, drive, or pinned folder...")}
        onSelect={(e) => {
          runPaletteCommand(e.id);
        }}
        onCancel={() => commandPaletteOpen.set(false)}
        searchBarStyle={{
          height: 44,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 14,
          paddingRight: 14,
          gap: 8,
          borderBottomWidth: 1,
          borderColor: tokens().border,
          backgroundColor: tokens().chrome,
        }}
        searchStyle={{
          flex: 1,
          height: 30,
          color: tokens().text,
          placeholderColor: tokens().faint,
          caretColor: tokens().accent,
          fontFamily: activeSansFont(),
          fontSize: uiFs(13),
          backgroundColor: "transparent",
        }}
        searchPrefix={<SvgIcon name="search" size={16} color={tokens().accent} />}
        searchSuffix={
          <Text
            style={{
              color: tokens().muted,
              fontFamily: activeMonoFont(),
              fontSize: 11,
              fontWeight: 600,
              textAlignVertical: "center",
            }}
          >
            ESC
          </Text>
        }
        listStyle={{ maxHeight: 360, padding: 0 }}
        groupStyle={{
          paddingLeft: 14,
          paddingRight: 14,
          paddingTop: 8,
          paddingBottom: 4,
          color: tokens().muted,
          fontFamily: activeSansFont(),
          fontSize: 11,
          fontWeight: 700,
        }}
        separatorStyle={{
          height: 1,
          backgroundColor: tokens().border,
          marginTop: 2,
          marginBottom: 2,
        }}
        itemStyle={{
          height: 32,
          paddingLeft: 14,
          paddingRight: 14,
          color: tokens().text,
          fontFamily: activeSansFont(),
          fontSize: uiFs(12),
        }}
        renderItem={(item) => (
          <View
            style={{
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Text
              style={{
                color: tokens().text,
                fontFamily: activeSansFont(),
                fontSize: uiFs(12),
                textAlignVertical: "center",
              }}
            >
              {item.label}
            </Text>
            {item.shortcutLabel ? (
              <Text
                style={{
                  color: tokens().muted,
                  fontFamily: activeMonoFont(),
                  fontSize: 11,
                  textAlignVertical: "center",
                }}
              >
                {item.shortcutLabel}
              </Text>
            ) : null}
          </View>
        )}
        empty={
          <View style={{ padding: 24, alignItems: "center" }}>
            <Text style={{ color: tokens().muted, fontSize: uiFs(12) }}>
              {t("No matching commands")}
            </Text>
          </View>
        }
      />
    </CenteredDialog>
  );
}

function SectionHeader(props: { label: string; right?: JSX.Element }) {
  return (
    <View
      style={{
        height: 32,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingLeft: 20,
        paddingRight: 20,
        backgroundColor: tokens().headerBg,
        borderBottomWidth: 1,
        borderColor: tokens().border,
      }}
    >
      <Text
        style={{
          color: tokens().muted,
          fontFamily: activeSansFont(),
          fontSize: 11,
          fontWeight: 700,
          textAlignVertical: "center",
        }}
      >
        {props.label}
      </Text>
      {props.right}
    </View>
  );
}

function SettingRow(props: {
  title: string;
  desc?: string;
  control: JSX.Element;
}) {
  return (
    <View
      style={{
        minHeight: 50,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        paddingLeft: 20,
        paddingRight: 20,
        paddingTop: 8,
        paddingBottom: 8,
        borderBottomWidth: 1,
        borderColor: tokens().border,
        backgroundColor: tokens().bg,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          style={{
            color: tokens().text,
            fontFamily: activeSansFont(),
            fontSize: uiFs(13),
            fontWeight: 600,
            textAlignVertical: "center",
          }}
        >
          {props.title}
        </Text>
        <If when={Boolean(props.desc)}>
          <Text
            style={{
              color: tokens().muted,
              fontFamily: activeSansFont(),
              fontSize: uiFs(11),
              textAlignVertical: "center",
            }}
          >
            {props.desc}
          </Text>
        </If>
      </View>
      {props.control}
    </View>
  );
}

function SwitchControl(props: {
  checked: () => boolean;
  disabled?: () => boolean;
  tooltip: string;
  onChange: (v: boolean) => void;
}) {
  const isDisabled = () => props.disabled?.() ?? false;
  return (
    <Switch
      checked={props.checked()}
      disabled={isDisabled()}
      accessibilityLabel={props.tooltip}
      tooltip={tip(props.tooltip)}
      onChange={(e) => {
        if (isDisabled()) return;
        props.onChange(e.checked);
        schedulePersistSettings();
      }}
      trackStyle={{
        width: 38,
        height: 20,
        borderRadius: uiRadius(10),
        padding: 2,
        opacity: isDisabled() ? 0.45 : 1,
        backgroundColor: props.checked() ? tokens().accent : tokens().borderStrong,
        justifyContent: "center",
      }}
      thumbStyle={{
        width: 16,
        height: 16,
        borderRadius: uiRadius(8),
        backgroundColor: "#ffffff",
        transform: [{ translateX: props.checked() ? 18 : 0 }],
      }}
    />
  );
}

function OptionPillGroup<T extends string>(props: {
  options: { id: T; label: string }[];
  value: () => T;
  onChange: (v: T) => void;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      accessibilityValue={{ text: props.value() }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderRadius: uiRadius(5),
        borderWidth: 1,
        borderColor: tokens().borderStrong,
        backgroundColor: tokens().chrome,
        padding: 2,
        gap: 2,
        flexShrink: 0,
      }}
    >
      {props.options.map((opt) => {
        const active = () => props.value() === opt.id;
        return (
          <View
            testID={props.testID ? `${props.testID}-${opt.id}` : undefined}
            onPress={() => {
              clearActiveTooltip();
              props.onChange(opt.id);
              schedulePersistSettings();
            }}
            role="button"
            tooltip={tip(tf("Set option to {label}", { label: t(opt.label) }))}
            hoverStyle={{
              backgroundColor: active() ? tokens().raised : tokens().hover,
            }}
            style={{
              height: 24,
              borderRadius: uiRadius(5),
              paddingLeft: 9,
              paddingRight: 9,
              backgroundColor: active() ? tokens().raised : "transparent",
              borderWidth: 0,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <Text
              style={{
                color: active() ? tokens().text : tokens().muted,
                fontFamily: activeSansFont(),
                fontSize: 11,
                fontWeight: active() ? 600 : 400,
                textAlignVertical: "center",
              }}
            >
              {opt.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function ActionBtn(props: {
  testID?: string;
  label: string;
  tooltip: string;
  primary?: boolean;
  small?: boolean;
  disabled?: () => boolean;
  onPress: () => void;
}) {
  const isDisabled = () => props.disabled?.() ?? false;
  return (
    <View
      testID={props.testID}
      onPress={() => {
        if (!isDisabled()) props.onPress();
      }}
      role="button"
      tooltip={tip(props.tooltip)}
      hoverStyle={{
        backgroundColor: props.primary ? tokens().primaryBtn : tokens().hover,
        opacity: props.primary ? 0.9 : 1,
      }}
      style={{
        height: props.small ? 24 : 30,
        borderRadius: uiRadius(5),
        paddingLeft: props.small ? 8 : 12,
        paddingRight: props.small ? 8 : 12,
        backgroundColor: props.primary ? tokens().primaryBtn : tokens().raised,
        borderWidth: 1,
        borderColor: props.primary ? tokens().primaryBtn : tokens().borderStrong,
        alignItems: "center",
        justifyContent: "center",
        opacity: isDisabled() ? 0.45 : 1,
        cursor: isDisabled() ? "default" : "pointer",
        flexShrink: 0,
      }}
    >
      <Text
        style={{
          color: props.primary ? tokens().primaryBtnFg : tokens().text,
          fontFamily: activeSansFont(),
          fontSize: props.small ? 11 : 12,
          fontWeight: props.primary ? 600 : 400,
          textAlignVertical: "center",
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

const KEYBINDING_ROWS: {
  id: string;
  action: string;
  category: string;
  win: string;
  yazi: string;
  tc: string;
}[] = [
  { id: "palette", action: "Command palette", category: "View", win: "Ctrl+K", yazi: "Ctrl+K", tc: "Ctrl+P" },
  { id: "find", action: "Find in pane", category: "Search", win: "Ctrl+F", yazi: "/", tc: "Ctrl+S" },
  { id: "global-search", action: "Search in files", category: "Search", win: "Alt+F7", yazi: "s", tc: "Alt+F7" },
  { id: "address", action: "Go to path", category: "Navigation", win: "Ctrl+L", yazi: "g /", tc: "Alt+D" },
  { id: "parent", action: "Parent folder", category: "Navigation", win: "Backspace", yazi: "h", tc: "Backspace" },
  { id: "enter", action: "Open / enter", category: "Navigation", win: "Enter", yazi: "l", tc: "Enter" },
  { id: "back-fwd", action: "History Back / Forward", category: "Navigation", win: "Alt+Left / Right", yazi: "H / L", tc: "Alt+Left / Right" },
  { id: "copy", action: "Copy", category: "Clipboard", win: "Ctrl+C", yazi: "y", tc: "F5" },
  { id: "cut", action: "Cut", category: "Clipboard", win: "Ctrl+X", yazi: "x", tc: "F6" },
  { id: "paste", action: "Paste", category: "Clipboard", win: "Ctrl+V", yazi: "p", tc: "Ctrl+V" },
  { id: "rename", action: "Rename", category: "Files", win: "F2", yazi: "r", tc: "Shift+F6" },
  { id: "recycle", action: "Move to Recycle Bin", category: "Files", win: "Delete", yazi: "d", tc: "F8" },
  { id: "perm-delete", action: "Delete permanently", category: "Files", win: "Shift+Delete", yazi: "D", tc: "Shift+F8" },
  { id: "new-folder", action: "New folder", category: "Files", win: "Ctrl+Shift+N", yazi: "a", tc: "F7" },
  { id: "undo", action: "Undo", category: "Files", win: "Ctrl+Z", yazi: "u", tc: "Ctrl+Z" },
  { id: "redo", action: "Redo", category: "Files", win: "Ctrl+Y", yazi: "Ctrl+R", tc: "Ctrl+Y" },
  { id: "pack", action: "Pack archive", category: "Archive", win: "Alt+F5", yazi: "z p", tc: "Alt+F5" },
  { id: "hidden", action: "Toggle hidden files", category: "View", win: "Ctrl+H", yazi: ".", tc: "Ctrl+H" },
  { id: "sidebar", action: "Toggle Side Dock", category: "Layout", win: "Ctrl+B", yazi: "Ctrl+B", tc: "Ctrl+F8" },
  { id: "new-tab", action: "New workspace tab", category: "Tabs & panes", win: "Ctrl+T", yazi: "t", tc: "Ctrl+T" },
  { id: "cycle-pane", action: "Switch active pane", category: "Tabs & panes", win: "Tab", yazi: "Tab", tc: "Tab" },
  { id: "quick-look", action: "Quick Look preview", category: "View", win: "Space", yazi: "Space", tc: "Ctrl+Q" },
  { id: "select-all", action: "Select all visible", category: "Selection", win: "Ctrl+A", yazi: "Ctrl+A", tc: "Ctrl+A" },
  { id: "refresh", action: "Refresh directory", category: "View", win: "F5", yazi: "Ctrl+R", tc: "Ctrl+R" },
  { id: "shell", action: "Shell command", category: "Tools", win: ":", yazi: ";", tc: "Ctrl+O" },
];

/** Settings → About: the shipped v0.2.x stack (roadmap v0.2.02 item 8). */
export const OSS_ATTRIBUTIONS = [
  { name: "Native Shell (nsh)", license: "Apache-2.0", role: "TSX UI runtime, native window host and test driver (nsh-core 0.8)" },
  { name: "Yazi", license: "MIT", role: "Frozen engine source: VFS, providers and keymap conventions" },
  { name: "HelixMono", license: "OFL-1.1", role: "Monospace tabular typography for sizes, dates & code" },
  { name: "Solar Icons", license: "CC BY 4.0", role: "Toolbar, navigation, dialog and Quick Access glyphs (480 Design)" },
  { name: "flate2 / crc32fast", license: "MIT / Apache-2.0", role: "ZIP / tar.gz packing, archive browsing and PNG encoding" },
  { name: "ignore / walkdir / regex", license: "MIT / Unlicense", role: "Name and content search, directory walks and filters" },
  { name: "RustCrypto sha2 / sha1 / md-5", license: "MIT / Apache-2.0", role: "Checksums and duplicate-file hashing" },
  { name: "windows / serde / chrono / base64", license: "MIT / Apache-2.0", role: "Win32 bindings, bridge protocol, timestamps and data URIs" },
  { name: "tailcat", license: "External", role: "Optional peer-transfer helper, run as a separate process" },
  { name: "ring", license: "Apache-2.0 AND ISC", role: "OwlPeer Ed25519 identity, X25519, HKDF and ChaCha20-Poly1305 E2EE" },
  { name: "tokio / rustls / tokio-rustls / rustls-native-certs", license: "MIT / Apache-2.0 / ISC", role: "OwlPeer async transport and TLS 1.3 to the relay edge" },
  { name: "Windows Shell COM & $MFT", license: "Win32 API", role: "STA IFileOperation, Recycle Bin, WIC image decoding and NTFS index" },
  { name: "OpenSSH / curl (System32)", license: "System", role: "SFTP, FTP(S) and WebDAV transports run as system tools" },
];

export function SettingsDialogOverlay() {
  const settingsSearch = signal("");
  const keySearch = signal("");
  const tokenEditorOpen = signal(false);
  const editingTokenKey = signal<string | null>(null);
  const tokenDraftHex = signal("#2563eb");
  const themeJsonOpen = signal(false);
  const themeJsonDraft = signal("");
  const editingKeyId = signal<string | null>(null);
  const editingKeyDraft = signal("");
  const updateStatus = signal("");
  const menuScene = signal<ContextMenuScene>("all");

  const navItems: { id: SettingsPage; label: string; icon: IconName }[] = [
    { id: "appearance", label: "Appearance", icon: "palette" },
    { id: "behavior", label: "Behavior", icon: "sliders" },
    { id: "menus", label: "Menus", icon: "list" },
    { id: "keybindings", label: "Keybindings", icon: "keymap" },
    { id: "advanced", label: "Advanced", icon: "settings" },
    { id: "about", label: "About", icon: "info" },
  ];

  const visibleNavItems = () => {
    const q = settingsSearch().trim().toLowerCase();
    if (!q) return navItems;
    return navItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        t(item.label).toLowerCase().includes(q),
    );
  };

  const filteredShortcuts = () => {
    const q = keySearch().trim().toLowerCase();
    if (!q) return KEYBINDING_ROWS;
    return KEYBINDING_ROWS.filter(
      (s) =>
        s.action.toLowerCase().includes(q) ||
        t(s.action).toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        t(s.category).toLowerCase().includes(q) ||
        s.win.toLowerCase().includes(q) ||
        s.yazi.toLowerCase().includes(q) ||
        s.tc.toLowerCase().includes(q),
    );
  };

  const activeVariantOverrides = () => themeOverrides()[currentVariantKey()] ?? {};
  const overrideCount = () => Object.keys(activeVariantOverrides()).length;
  const seedForActiveFamily = () =>
    resolveTheme(themeFamilyId(), colorMode(), undefined);

  const scopeLabel = (s: string) =>
    s === "files"
      ? t("Files")
      : s === "folders"
        ? t("Folders")
        : s === "programs"
          ? t("Programs")
          : s === "background"
            ? t("Background")
            : t("Files & Folders");

  const menuSceneTabs: { id: ContextMenuScene; label: string }[] = [
    { id: "all", label: "All" },
    { id: "files", label: "Files" },
    { id: "folders", label: "Folders" },
    { id: "programs", label: "Programs" },
    { id: "background", label: "Background" },
  ];

  const filteredMenuItems = () => {
    const sc = menuScene();
    const all = contextMenuItems();
    if (sc === "all") return all;
    return all.filter((it) => menuItemAppliesToScene(it, sc));
  };

  const activePreviewScene = (): Exclude<ContextMenuScene, "all"> => {
    const sc = menuScene();
    return sc === "all" ? "files" : sc;
  };

  const previewCustomItems = () => {
    const sc = activePreviewScene();
    const raw: ContextMenuSchemeItem[] = [];
    let qaAdded = false;
    for (const it of contextMenuItems()) {
      if (it.kind === "separator") {
        if (it.enabled !== false) raw.push(it);
        continue;
      }
      if (!it.enabled) continue;
      if (!menuItemAppliesToScene(it, sc)) continue;
      if (
        sc !== "background" &&
        (it.id === "pin-places" || it.id === "send-file-dock" || it.id === "send-apps-dock")
      ) {
        if (qaAdded) continue;
        qaAdded = true;
        raw.push({
          ...it,
          id: "quick-access-submenu",
          label: "Add to Quick Access",
        });
        continue;
      }
      raw.push(it);
    }
    const clean: ContextMenuSchemeItem[] = [];
    for (const it of raw) {
      if (it.kind === "separator") {
        if (clean.length === 0 || clean[clean.length - 1].kind === "separator") continue;
      }
      clean.push(it);
    }
    while (clean.length > 0 && clean[clean.length - 1].kind === "separator") {
      clean.pop();
    }
    return clean;
  };

  return (
    <CenteredDialog
      open={() => settingsOpen()}
      onClose={() => {
        settingsOpen.set(false);
        tokenEditorOpen.set(false);
      }}
      width={1080}
      height={700}
    >
      <View style={{ flex: 1, flexDirection: "column" }}>
        {/* 44px Titlebar */}
        <View
          style={{
            height: 44,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 18,
            paddingRight: 10,
            gap: 10,
            backgroundColor: tokens().chrome,
            borderBottomWidth: 1,
            borderColor: tokens().border,
            flexShrink: 0,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <SvgIcon name="settings" size={16} color={tokens().accent} />
            <Text
              style={{
                color: tokens().text,
                fontFamily: activeSansFont(),
                fontSize: uiFs(14),
                fontWeight: 700,
                textAlignVertical: "center",
              }}
            >
              {t("OwlCommander Settings")}
            </Text>
          </View>
          <View style={{ flex: 1 }} />
          <View
            style={{
              width: 240,
              height: 28,
              borderRadius: uiRadius(5),
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingLeft: 8,
              paddingRight: 8,
              backgroundColor: tokens().bg,
              borderWidth: 1,
              borderColor: tokens().borderStrong,
            }}
          >
            <SvgIcon name="search" size={15} color={tokens().iconFg} />
            <Input
              value={settingsSearch()}
              placeholder={t("Filter settings...")}
              onChange={(e) => settingsSearch.set(e.value)}
              style={{
                flex: 1,
                height: 22,
                color: tokens().text,
                placeholderColor: tokens().faint,
                caretColor: tokens().accent,
                fontFamily: activeSansFont(),
                fontSize: 12,
                backgroundColor: "transparent",
              }}
            />
          </View>
          <View
            onPress={() => settingsOpen.set(false)}
            role="button"
            tooltip={tip(t("Close Settings"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              width: 28,
              height: 28,
              borderRadius: uiRadius(5),
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <SvgIcon name="winClose" size={15} color={tokens().iconFg} />
          </View>
        </View>

        {/* Body: 204px Left Navigation Rail + Scrollable Settings Page */}
        <View style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
          <View
            style={{
              width: 204,
              backgroundColor: tokens().surface,
              borderRightWidth: 1,
              borderColor: tokens().border,
              paddingTop: 0,
              paddingBottom: 0,
              flexShrink: 0,
            }}
          >
            <Each of={visibleNavItems()} key={(item) => item.id}>
              {(item) => {
                const active = () => settingsPage() === item().id;
                return (
                  <View
                    onPress={() => {
                      settingsPage.set(item().id);
                      tokenEditorOpen.set(false);
                      if (item().id === "advanced" && dependenciesStatus().length === 0) {
                        probeDependencies().catch(() => {});
                      }
                    }}
                    role="button"
                    tooltip={tip(tf("Open {name} settings", { name: t(item().label) }))}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={{
                      height: 38,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      paddingLeft: 14,
                      paddingRight: 14,
                      backgroundColor: active() ? tokens().sel : "transparent",
                      borderLeftWidth: 3,
                      borderBottomWidth: 1,
                      borderColor: tokens().gridLine,
                      borderLeftColor: active() ? tokens().accent : "transparent",
                      cursor: "pointer",
                    }}
                  >
                    <SvgIcon
                      name={item().icon}
                      size={16}
                      color={active() ? tokens().accent : tokens().iconFg}
                    />
                    <Text
                      style={{
                        color: active() ? tokens().text : tokens().muted,
                        fontFamily: activeSansFont(),
                        fontSize: uiFs(13),
                        fontWeight: active() ? 600 : 400,
                        textAlignVertical: "center",
                      }}
                    >
                      {t(item().label)}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>

          {/* 3. Menus */}
          <If when={settingsPage() === "menus"}>
            <View testID="settings-menus-page" style={{ flex: 1, minWidth: 0, minHeight: 0, gap: 0 }}>
              <View
                testID="settings-menus-header"
                style={{
                  flexShrink: 0,
                  paddingLeft: 20,
                  paddingRight: 20,
                  paddingTop: 16,
                  paddingBottom: 14,
                  gap: 4,
                  backgroundColor: tokens().surface,
                  borderBottomWidth: 1,
                  borderColor: tokens().border,
                }}
              >
                <Text
                  style={{
                    color: tokens().text,
                    fontFamily: activeSansFont(),
                    fontSize: uiFs(16),
                    fontWeight: 700,
                  }}
                >
                  {t("Menus")}
                </Text>
                <Text
                  style={{
                    color: tokens().muted,
                    fontFamily: activeSansFont(),
                    fontSize: uiFs(12),
                  }}
                >
                  {t("Choose and order context-menu items, insert separators, and preview the live right-click menu.")}
                </Text>
              </View>

              <SectionHeader label={t("SOURCE")} />
              <SettingRow
                title={t("Use Windows native shell menu")}
                desc={t("Show Windows Explorer shell verbs instead of the customizable app-native context menu")}
                control={
                  <SwitchControl
                    checked={() => showSystemShellMenu()}
                    tooltip={t("Toggle Windows native shell menu")}
                    onChange={(v) => showSystemShellMenu.set(v)}
                  />
                }
              />

              <SectionHeader
                label={tf("CUSTOM CONTEXT MENU SCHEME ({n} ITEMS)", { n: contextMenuItems().length })}
                right={
                  <ActionBtn
                    small
                    label={t("Reset Defaults")}
                    tooltip={t("Restore default context menu item list & order")}
                    onPress={resetContextMenuItems}
                  />
                }
              />

              <View
                style={{
                  flex: 1,
                  minHeight: 0,
                  flexDirection: "row",
                  opacity: 1,
                }}
              >
                {/* Item list table: the header row stays, only the rows scroll */}
                <View
                  style={{
                    flex: 1,
                    minWidth: 0,
                    minHeight: 0,
                    borderRightWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <View
                    testID="settings-menus-scene-tabs"
                    style={{
                      flexShrink: 0,
                      height: 34,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      paddingLeft: 14,
                      paddingRight: 10,
                      backgroundColor: tokens().surface,
                      borderBottomWidth: 1,
                      borderColor: tokens().border,
                    }}
                  >
                    <Each of={menuSceneTabs} key={(tab) => tab.id}>
                      {(tab) => {
                        const active = () => menuScene() === tab().id;
                        return (
                          <View
                            testID={`settings-menus-scene-${tab().id}`}
                            onPress={() => menuScene.set(tab().id)}
                            role="button"
                            hoverStyle={{ backgroundColor: tokens().hover }}
                            style={{
                              height: 22,
                              paddingLeft: 10,
                              paddingRight: 10,
                              borderRadius: uiRadius(5),
                              borderWidth: 1,
                              borderColor: active() ? tokens().accent : tokens().border,
                              backgroundColor: active() ? tokens().sel : tokens().raised,
                              alignItems: "center",
                              justifyContent: "center",
                              cursor: "pointer",
                            }}
                          >
                            <Text
                              style={{
                                color: active() ? tokens().accent : tokens().text,
                                fontFamily: activeSansFont(),
                                fontSize: 11,
                                fontWeight: active() ? 700 : 500,
                                textAlignVertical: "center",
                              }}
                            >
                              {t(tab().label)}
                            </Text>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                  <View
                    testID="settings-menus-table-header"
                    style={{
                      flexShrink: 0,
                      height: 28,
                      flexDirection: "row",
                      alignItems: "center",
                      paddingLeft: 14,
                      paddingRight: 10,
                      backgroundColor: tokens().headerBg,
                      borderBottomWidth: 1,
                      borderColor: tokens().border,
                    }}
                  >
                    <Text style={{ width: 34, color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 11, fontWeight: 700 }}>
                      #
                    </Text>
                    <Text style={{ flex: 1, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                      {t("Item")}
                    </Text>
                    <Text style={{ width: 82, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                      {t("Category")}
                    </Text>
                    <Text style={{ width: 102, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                      {t("Shows for")}
                    </Text>
                    <Text style={{ width: 132, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700, textAlign: "right" }}>
                      {t("Order / On")}
                    </Text>
                  </View>

                  <Scroll
                    testID="settings-menus-items-scroll"
                    onScroll={() => clearActiveTooltip()}
                    onWheel={() => clearActiveTooltip()}
                    style={{ flex: 1, minHeight: 0 }}
                    contentStyle={{ padding: 0, gap: 0 }}
                  >
                  <Each of={filteredMenuItems()} key={(it) => it.id}>
                    {(it, idx) => {
                      const isSep = () => it().kind === "separator";
                      const fullIdx = () =>
                        contextMenuItems().findIndex((x) => x.id === it().id);
                      const canUp = () => fullIdx() > 0;
                      const canDown = () =>
                        fullIdx() >= 0 && fullIdx() < contextMenuItems().length - 1;
                      return (
                        <View
                          style={{
                            height: 32,
                            flexDirection: "row",
                            alignItems: "center",
                            paddingLeft: 14,
                            paddingRight: 10,
                            borderBottomWidth: 1,
                            borderColor: tokens().gridLine,
                            backgroundColor: tokens().bg,
                          }}
                        >
                          <Text
                            style={{
                              width: 34,
                              color: tokens().muted,
                              fontFamily: activeMonoFont(),
                              fontSize: 11,
                              textAlignVertical: "center",
                            }}
                          >
                            {idx() + 1}
                          </Text>
                          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }}>
                            <If
                              when={isSep()}
                              else={
                                <Text
                                  style={{
                                    numberOfLines: 1,
                                    color: it().enabled ? tokens().text : tokens().faint,
                                    fontFamily: activeSansFont(),
                                    fontSize: 12,
                                    textAlignVertical: "center",
                                  }}
                                >
                                  {t(it().label)}
                                </Text>
                              }
                            >
                              <View
                                style={{
                                  width: 72,
                                  height: 1,
                                  backgroundColor: tokens().borderStrong,
                                }}
                              />
                            </If>
                          </View>
                          <Text
                            style={{
                              width: 82,
                              color: tokens().muted,
                              fontFamily: activeSansFont(),
                              fontSize: 11,
                              textAlignVertical: "center",
                            }}
                          >
                            {t(it().category)}
                          </Text>
                          <Text
                            style={{
                              width: 102,
                              color: tokens().muted,
                              fontFamily: activeSansFont(),
                              fontSize: 11,
                              textAlignVertical: "center",
                            }}
                          >
                            {isSep() ? "—" : scopeLabel(it().scope)}
                          </Text>
                          <View
                            style={{
                              width: 132,
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "flex-end",
                              gap: 3,
                            }}
                          >
                            <If when={!isSep()}>
                              <View
                                onPress={() => {
                                  insertContextMenuSeparatorAfter(it().id);
                                }}
                                role="button"
                                accessibilityLabel={tf("Insert separator after {label}", { label: t(it().label) })}
                                tooltip={tip(t("Insert separator below"))}
                                hoverStyle={{ backgroundColor: tokens().hover }}
                                style={{
                                  height: 20,
                                  paddingLeft: 5,
                                  paddingRight: 5,
                                  borderWidth: 1,
                                  borderColor: tokens().borderStrong,
                                  backgroundColor: tokens().raised,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  cursor: "pointer",
                                }}
                              >
                                <Text
                                  style={{
                                    color: tokens().text,
                                    fontFamily: activeMonoFont(),
                                    fontSize: 10,
                                    fontWeight: 600,
                                    textAlignVertical: "center",
                                  }}
                                >
                                  {t("+Sep")}
                                </Text>
                              </View>
                            </If>
                            <View
                              onPress={() => {
                                if (canUp()) moveContextMenuItem(it().id, -1);
                              }}
                              role="button"
                              accessibilityLabel={tf("Move up {label}", { label: t(it().label) })}
                              tooltip={tip(t("Move up"))}
                              hoverStyle={{ backgroundColor: tokens().hover }}
                              style={{
                                width: 20,
                                height: 20,
                                borderWidth: 1,
                                borderColor: tokens().borderStrong,
                                backgroundColor: tokens().raised,
                                alignItems: "center",
                                justifyContent: "center",
                                opacity: canUp() ? 1 : 0.35,
                                cursor: canUp() ? "pointer" : "default",
                              }}
                            >
                              <Text
                                style={{
                                  color: tokens().text,
                                  fontFamily: activeMonoFont(),
                                  fontSize: 10,
                                  textAlignVertical: "center",
                                }}
                              >
                                ↑
                              </Text>
                            </View>
                            <View
                              onPress={() => {
                                if (canDown()) moveContextMenuItem(it().id, 1);
                              }}
                              role="button"
                              accessibilityLabel={tf("Move down {label}", { label: t(it().label) })}
                              tooltip={tip(t("Move down"))}
                              hoverStyle={{ backgroundColor: tokens().hover }}
                              style={{
                                width: 20,
                                height: 20,
                                borderWidth: 1,
                                borderColor: tokens().borderStrong,
                                backgroundColor: tokens().raised,
                                alignItems: "center",
                                justifyContent: "center",
                                opacity: canDown() ? 1 : 0.35,
                                cursor: canDown() ? "pointer" : "default",
                              }}
                            >
                              <Text
                                style={{
                                  color: tokens().text,
                                  fontFamily: activeMonoFont(),
                                  fontSize: 10,
                                  textAlignVertical: "center",
                                }}
                              >
                                ↓
                              </Text>
                            </View>
                            <If
                              when={isSep()}
                              else={
                                <View
                                  onPress={() => {
                                    toggleContextMenuItem(it().id);
                                  }}
                                  role="button"
                                  accessibilityLabel={tf("Toggle {label}", { label: t(it().label) })}
                                  tooltip={tip(tf("Toggle {label}", { label: t(it().label) }))}
                                  hoverStyle={{ backgroundColor: tokens().hover }}
                                  style={{
                                    width: 34,
                                    height: 20,
                                    borderWidth: 1,
                                    borderColor: it().enabled
                                      ? tokens().accent
                                      : tokens().borderStrong,
                                    backgroundColor: it().enabled
                                      ? tokens().sel
                                      : tokens().raised,
                                    alignItems: "center",
                                    justifyContent: "center",
                                    cursor: "pointer",
                                  }}
                                >
                                  <Text
                                    style={{
                                      color: it().enabled ? tokens().accent : tokens().text,
                                      fontFamily: activeMonoFont(),
                                      fontSize: 10,
                                      fontWeight: 700,
                                      textAlignVertical: "center",
                                    }}
                                  >
                                    {it().enabled ? t("ON") : t("OFF")}
                                  </Text>
                                </View>
                              }
                            >
                              <View
                                onPress={() => {
                                  deleteContextMenuItem(it().id);
                                }}
                                role="button"
                                accessibilityLabel={tf("Delete separator {id}", { id: it().id })}
                                tooltip={tip(t("Delete separator"))}
                                hoverStyle={{ backgroundColor: tokens().dangerSoft }}
                                style={{
                                  width: 34,
                                  height: 20,
                                  borderWidth: 1,
                                  borderColor: tokens().roseBorder,
                                  backgroundColor: tokens().raised,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  cursor: "pointer",
                                }}
                              >
                                <Text
                                  style={{
                                    color: tokens().danger,
                                    fontFamily: activeMonoFont(),
                                    fontSize: 10,
                                    fontWeight: 700,
                                    textAlignVertical: "center",
                                  }}
                                >
                                    {t("Del")}
                                </Text>
                              </View>
                            </If>
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                  </Scroll>
                </View>

                {/* Live Context Menu Preview Panel: pinned beside the table, scrolls on its own when tall */}
                <View
                  testID="settings-menus-preview"
                  style={{
                    width: 244,
                    minHeight: 0,
                    padding: 12,
                    backgroundColor: tokens().surface,
                    gap: 8,
                    flexShrink: 0,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <Text
                      style={{
                        color: tokens().muted,
                        fontFamily: activeSansFont(),
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    >
                      {t("LIVE MENU PREVIEW")}
                    </Text>
                    <Text
                      style={{
                        color: tokens().accent,
                        fontFamily: activeSansFont(),
                        fontSize: 11,
                        fontWeight: 600,
                      }}
                    >
                      {scopeLabel(activePreviewScene())}
                    </Text>
                  </View>
                  <If when={showSystemShellMenu()}>
                    <View
                      style={{
                        padding: 9,
                        gap: 7,
                        borderRadius: uiRadius(5),
                        backgroundColor: tokens().amberSoft,
                        borderWidth: 1,
                        borderColor: tokens().amberBorder,
                      }}
                    >
                      <Text
                        style={{
                          color: tokens().text,
                          fontFamily: activeSansFont(),
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      >
                        {t("Windows native shell menu is active — custom items below will take effect if switched off.")}
                      </Text>
                      <ActionBtn
                        small
                        primary
                        label={t("Use Custom Menu")}
                        tooltip={t("Switch to the customizable OwlCommander context menu")}
                        onPress={() => {
                          showSystemShellMenu.set(false);
                          schedulePersistSettings();
                        }}
                      />
                    </View>
                  </If>
                  <Scroll
                    testID="settings-menus-preview-scroll"
                    style={{ flex: 1, minHeight: 0 }}
                    contentStyle={{ padding: 0, gap: 0 }}
                  >
                  <View
                    style={{
                      backgroundColor: tokens().raised,
                      borderWidth: 1,
                      borderColor: tokens().borderStrong,
                      paddingTop: 4,
                      paddingBottom: 4,
                    }}
                  >
                    <Each of={previewCustomItems()} key={(it) => `prev-${it.id}`}>
                      {(it) => (
                        <If
                          when={it().kind === "separator"}
                          else={
                            <View
                              style={{
                                height: 24,
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                paddingLeft: 10,
                                paddingRight: 10,
                              }}
                            >
                              <Text
                                style={{
                                  numberOfLines: 1,
                                  color:
                                    it().category === "Danger"
                                      ? tokens().danger
                                      : tokens().text,
                                  fontFamily: activeSansFont(),
                                  fontSize: 11,
                                  textAlignVertical: "center",
                                }}
                              >
                                {t(it().label)}
                              </Text>
                              <If when={Boolean(it().shortcut)}>
                                <Text
                                  style={{
                                    color: tokens().muted,
                                    fontFamily: activeMonoFont(),
                                    fontSize: 10,
                                    textAlignVertical: "center",
                                  }}
                                >
                                  {it().shortcut}
                                </Text>
                              </If>
                            </View>
                          }
                        >
                          <View
                            style={{
                              height: 1,
                              backgroundColor: tokens().border,
                              marginTop: 3,
                              marginBottom: 3,
                            }}
                          />
                        </If>
                      )}
                    </Each>
                  </View>
                  </Scroll>
                </View>
              </View>
            </View>
          </If>

          <If when={settingsPage() !== "menus"}>
          <Scroll
            onScroll={() => clearActiveTooltip()}
            onWheel={() => clearActiveTooltip()}
            style={{ flex: 1 }}
            contentStyle={{ padding: 0, gap: 0 }}
          >
            {/* 1. Appearance */}
            <If when={settingsPage() === "appearance"}>
              <If
                when={!tokenEditorOpen()}
                else={
                  /* Live Token Editor Sub-page */
                  <View style={{ gap: 0 }}>
                    <View
                      style={{
                        paddingLeft: 20,
                        paddingRight: 20,
                        paddingTop: 14,
                        paddingBottom: 14,
                        gap: 6,
                        backgroundColor: tokens().surface,
                        borderBottomWidth: 1,
                        borderColor: tokens().border,
                      }}
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                        }}
                      >
                        <View
                          onPress={() => {
                            tokenEditorOpen.set(false);
                            editingTokenKey.set(null);
                          }}
                          role="button"
                          tooltip={tip(t("Back to Appearance & Themes"))}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={{
                            height: 26,
                            borderRadius: uiRadius(5),
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 5,
                            paddingLeft: 6,
                            paddingRight: 8,
                            borderWidth: 1,
                            borderColor: tokens().borderStrong,
                            backgroundColor: tokens().raised,
                            cursor: "pointer",
                          }}
                        >
                          <SvgIcon name="chevronLeft" size={13} color={tokens().iconFg} />
                          <Text
                            style={{
                              color: tokens().text,
                              fontFamily: activeSansFont(),
                              fontSize: 12,
                              fontWeight: 600,
                              textAlignVertical: "center",
                            }}
                          >
                            {t("Themes")}
                          </Text>
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <ActionBtn
                            small
                            label={t("Export JSON")}
                            tooltip={t("Copy current theme JSON to clipboard & show JSON box")}
                            onPress={() => {
                              const json = exportThemeJson();
                              themeJsonDraft.set(json);
                              themeJsonOpen.set(true);
                              copyTextToClipboard(json, "Copied theme JSON");
                            }}
                          />
                          <ActionBtn
                            small
                            label={t("Import JSON")}
                            tooltip={t("Open JSON theme import box")}
                            onPress={() => {
                              if (!themeJsonDraft()) {
                                themeJsonDraft.set(exportThemeJson());
                              }
                              themeJsonOpen.set(true);
                            }}
                          />
                          <ActionBtn
                            small
                            label={tf("Reset All ({n})", { n: overrideCount() })}
                            tooltip={t("Clear all token overrides for this variant")}
                            disabled={() => overrideCount() === 0}
                            onPress={clearAllVariantOverrides}
                          />
                        </View>
                      </View>
                      <Text
                        style={{
                          color: tokens().text,
                          fontFamily: activeSansFont(),
                          fontSize: uiFs(16),
                          fontWeight: 700,
                        }}
                      >
                        {tf("Token Editor · {family} ({mode})", { family: t(tokens().familyName), mode: tokens().dark ? t("Dark") : t("Light") })}
                      </Text>
                      <Text
                        style={{
                          color: tokens().muted,
                          fontFamily: activeSansFont(),
                          fontSize: uiFs(12),
                        }}
                      >
                        {t("Override any color token live. Overridden tokens are marked explicitly and persisted per variant.")}
                      </Text>
                    </View>

                    <If when={themeJsonOpen()}>
                      <View
                        style={{
                          padding: 16,
                          gap: 8,
                          backgroundColor: tokens().chrome,
                          borderBottomWidth: 1,
                          borderColor: tokens().border,
                        }}
                      >
                        <Text
                          style={{
                            color: tokens().muted,
                            fontFamily: activeMonoFont(),
                            fontSize: 11,
                            fontWeight: 700,
                          }}
                        >
                          {t("THEME JSON (EXPORT / PASTE TO IMPORT)")}
                        </Text>
                        <View
                          style={{
                            height: 32,
                            paddingLeft: 8,
                            paddingRight: 8,
                            backgroundColor: tokens().bg,
                            borderWidth: 1,
                            borderColor: tokens().borderStrong,
                            justifyContent: "center",
                          }}
                        >
                          <Input
                            value={themeJsonDraft()}
                            placeholder='{"familyId":"pure","colorMode":"light","overrides":{"accent":"#2563eb"}}'
                            onChange={(e) => themeJsonDraft.set(e.value)}
                            style={{
                              height: 24,
                              color: tokens().text,
                              fontFamily: activeMonoFont(),
                              fontSize: 11,
                              backgroundColor: "transparent",
                            }}
                          />
                        </View>
                        <View style={{ flexDirection: "row", gap: 8 }}>
                          <ActionBtn
                            small
                            primary
                            label={t("Apply Theme JSON")}
                            tooltip={t("Parse and apply pasted JSON theme")}
                            onPress={() => {
                              if (importThemeJson(themeJsonDraft())) {
                                pushToast(t("Theme imported"), currentVariantKey(), "ok");
                                themeJsonOpen.set(false);
                              } else {
                                pushToast(t("Invalid theme JSON"), t("Check hex colors and JSON syntax"), "danger");
                              }
                            }}
                          />
                          <ActionBtn
                            small
                            label={t("Close")}
                            tooltip={t("Close JSON panel")}
                            onPress={() => themeJsonOpen.set(false)}
                          />
                        </View>
                      </View>
                    </If>

                    <Each of={EDITABLE_TOKEN_GROUPS} key={(g) => g.group}>
                      {(grp) => (
                        <View>
                          <SectionHeader label={`${t(grp().group).toUpperCase()} (${grp().keys.length})`} />
                          <Each of={grp().keys} key={(k) => String(k.key)}>
                            {(tok) => {
                              const kName = () => String(tok().key);
                              const isOverridden = () =>
                                Boolean(activeVariantOverrides()[kName()]);
                              const currentVal = () =>
                                String(tokens()[tok().key] ?? "#000000").toUpperCase();
                              const isEditing = () => editingTokenKey() === kName();
                              return (
                                <View
                                  style={{
                                    borderBottomWidth: 1,
                                    borderColor: tokens().gridLine,
                                    backgroundColor: tokens().bg,
                                  }}
                                >
                                  <View
                                    style={{
                                      minHeight: 42,
                                      flexDirection: "row",
                                      alignItems: "center",
                                      gap: 10,
                                      paddingLeft: 20,
                                      paddingRight: 20,
                                      paddingTop: 6,
                                      paddingBottom: 6,
                                    }}
                                  >
                                    <View
                                      onPress={() => {
                                        if (isEditing()) {
                                          editingTokenKey.set(null);
                                        } else {
                                          editingTokenKey.set(kName());
                                          tokenDraftHex.set(currentVal());
                                        }
                                      }}
                                      role="button"
                                      tooltip={tip(tf("Edit --{token}", { token: kName() }))}
                                      style={{
                                        width: 24,
                                        height: 24,
                                        borderRadius: uiRadius(5),
                                        backgroundColor: currentVal(),
                                        borderWidth: isEditing() ? 2 : 1,
                                        borderColor: isEditing() ? tokens().accent : tokens().borderStrong,
                                        cursor: "pointer",
                                        flexShrink: 0,
                                      }}
                                    />
                                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                      <Text
                                        style={{
                                          color: tokens().text,
                                          fontFamily: activeMonoFont(),
                                          fontSize: 12,
                                          fontWeight: 600,
                                          textAlignVertical: "center",
                                        }}
                                      >
                                        --{kName()}
                                      </Text>
                                      <Text
                                        style={{
                                          color: tokens().muted,
                                          fontFamily: activeSansFont(),
                                          fontSize: 11,
                                          textAlignVertical: "center",
                                        }}
                                      >
                                        {t(tok().label)}
                                      </Text>
                                    </View>
                                    <Text
                                      style={{
                                        color: isOverridden() ? tokens().accent : tokens().muted,
                                        fontFamily: activeMonoFont(),
                                        fontSize: 10,
                                      }}
                                    >
                                      {isOverridden() ? t("explicit override") : t("derived from theme")}
                                    </Text>
                                  </View>

                                  <If
                                    when={isEditing()}
                                    else={
                                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                        <View
                                          onPress={() => {
                                            editingTokenKey.set(kName());
                                            tokenDraftHex.set(currentVal());
                                          }}
                                          role="button"
                                          tooltip={tip(tf("Click to edit hex value for --{token}", { token: kName() }))}
                                          hoverStyle={{ borderColor: tokens().accent }}
                                          style={{
                                            width: 90,
                                            height: 24,
                                            paddingLeft: 8,
                                            paddingRight: 8,
                                            backgroundColor: tokens().surface,
                                            borderWidth: 1,
                                            borderColor: tokens().borderStrong,
                                            alignItems: "center",
                                            justifyContent: "center",
                                            cursor: "pointer",
                                          }}
                                        >
                                          <Text
                                            style={{
                                              color: tokens().text,
                                              fontFamily: activeMonoFont(),
                                              fontSize: 11,
                                              textAlignVertical: "center",
                                            }}
                                          >
                                            {currentVal()}
                                          </Text>
                                        </View>
                                        <If when={isOverridden()}>
                                          <ActionBtn
                                            small
                                            label={t("Reset")}
                                            tooltip={tf("Reset --{token} to derived value", { token: kName() })}
                                            onPress={() => clearTokenOverride(kName())}
                                          />
                                        </If>
                                      </View>
                                    }
                                  >
                                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                      <View
                                        style={{
                                          width: 96,
                                          height: 24,
                                          paddingLeft: 6,
                                          paddingRight: 6,
                                          backgroundColor: tokens().surface,
                                          borderWidth: 1,
                                          borderColor: tokens().accent,
                                          justifyContent: "center",
                                        }}
                                      >
                                        <Input
                                          value={tokenDraftHex()}
                                          autoFocus
                                          onChange={(e) => tokenDraftHex.set(e.value)}
                                          onSubmit={(e) => {
                                            if (setTokenOverride(kName(), e.text)) {
                                              editingTokenKey.set(null);
                                            } else {
                                              pushToast(t("Invalid hex"), t("Use #RRGGBB format"), "warn");
                                            }
                                          }}
                                          style={{
                                            height: 20,
                                            color: tokens().text,
                                            fontFamily: activeMonoFont(),
                                            fontSize: 11,
                                            backgroundColor: "transparent",
                                          }}
                                        />
                                      </View>
                                      <ActionBtn
                                        small
                                        primary
                                        label={t("Apply")}
                                        tooltip={t("Apply hex color override")}
                                        onPress={() => {
                                          if (setTokenOverride(kName(), tokenDraftHex())) {
                                            editingTokenKey.set(null);
                                          } else {
                                            pushToast(t("Invalid hex"), t("Use #RRGGBB format"), "warn");
                                          }
                                        }}
                                      />
                                      <ActionBtn
                                        small
                                        label={t("Cancel")}
                                        tooltip={t("Cancel editing")}
                                        onPress={() => editingTokenKey.set(null)}
                                      />
                                    </View>
                                  </If>
                                  </View>
                                  <If when={isEditing()}>
                                    <View
                                      style={{
                                        paddingLeft: 54,
                                        paddingRight: 20,
                                        paddingBottom: 10,
                                        width: 274,
                                      }}
                                    >
                                      <ColorPalette
                                        compact
                                        testID={`token-palette-${kName()}`}
                                        value={() => currentVal()}
                                        onPick={(hex) => {
                                          tokenDraftHex.set(hex);
                                          setTokenOverride(kName(), hex);
                                        }}
                                        onReset={
                                          isOverridden()
                                            ? () => {
                                                clearTokenOverride(kName());
                                                editingTokenKey.set(null);
                                              }
                                            : undefined
                                        }
                                        resetLabel={t("Reset")}
                                      />
                                    </View>
                                  </If>
                                </View>
                              );
                            }}
                          </Each>
                        </View>
                      )}
                    </Each>
                  </View>
                }
              >
                <View style={{ gap: 0 }}>
                  <View
                    style={{
                      paddingLeft: 20,
                      paddingRight: 20,
                      paddingTop: 16,
                      paddingBottom: 14,
                      gap: 4,
                      backgroundColor: tokens().surface,
                      borderBottomWidth: 1,
                      borderColor: tokens().border,
                    }}
                  >
                    <Text
                      style={{
                        color: tokens().text,
                        fontFamily: activeSansFont(),
                        fontSize: uiFs(16),
                        fontWeight: 700,
                      }}
                    >
                      {t("Appearance")}
                    </Text>
                    <Text
                      style={{
                        color: tokens().muted,
                        fontFamily: activeSansFont(),
                        fontSize: uiFs(12),
                      }}
                    >
                      {t("Theme presets, live token editor, fonts, list density, icons, and Owl companion.")}
                    </Text>
                  </View>

                  <SectionHeader
                    label={`${t("BASE SURFACE THEMES")} (${FAMILIES.length})`}
                    right={
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <ActionBtn
                          small
                          label={t("Token Editor")}
                          tooltip={t("Open live per-token color editor")}
                          onPress={() => tokenEditorOpen.set(true)}
                        />
                        <ActionBtn
                          small
                          label={t("Import / Export")}
                          tooltip={t("Import or export theme JSON")}
                          onPress={() => {
                            themeJsonDraft.set(exportThemeJson());
                            themeJsonOpen.set(true);
                            tokenEditorOpen.set(true);
                          }}
                        />
                      </View>
                    }
                  />
                  <SettingRow
                    title={t("Color mode")}
                    desc={t("Each base surface theme pairs calibrated light and dark palettes")}
                    control={
                      <OptionPillGroup
                        options={[
                          { id: "light", label: t("Light") },
                          { id: "dark", label: t("Dark") },
                          { id: "system", label: t("Follow Windows") },
                        ]}
                        value={() => (followSystemColor() ? "system" : colorMode())}
                        onChange={(v) => {
                          if (v === "system") {
                            followSystemColor.set(true);
                            syncFollowSystemTheme();
                          } else {
                            followSystemColor.set(false);
                            colorMode.set(v);
                          }
                        }}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Surface tone")}
                    desc={t("Adjust base canvas depth and warmth without changing your accent color")}
                    control={
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
                        {SURFACE_TONE_PRESETS.map((preset) => {
                          const active = () => surfaceTone() === preset.id;
                          const label = () =>
                            tokens().dark ? t(preset.darkLabel) : t(preset.lightLabel);
                          const sw = () =>
                            tokens().dark ? preset.darkSwatch : preset.lightSwatch;
                          return (
                            <View
                              testID={`setting-surface-tone-${preset.id}`}
                              onPress={() => {
                                clearActiveTooltip();
                                setSurfaceTone(preset.id);
                              }}
                              role="button"
                              tooltip={tip(label())}
                              hoverStyle={{
                                backgroundColor: active() ? tokens().raised : tokens().hover,
                              }}
                              style={{
                                height: 26,
                                borderRadius: uiRadius(5),
                                paddingLeft: 8,
                                paddingRight: 8,
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 5,
                                overflow: "hidden",
                                backgroundColor: active() ? tokens().sel : tokens().surface,
                                borderWidth: 1,
                                borderColor: active() ? tokens().accent : tokens().border,
                                cursor: "pointer",
                              }}
                            >
                              <View
                                style={{
                                  width: 10,
                                  height: 10,
                                  borderRadius: uiRadius(2),
                                  backgroundColor: sw(),
                                  borderWidth: 1,
                                  borderColor: tokens().borderStrong,
                                }}
                              />
                              <Text
                                style={{
                                  color: active() ? tokens().text : tokens().muted,
                                  fontFamily: activeSansFont(),
                                  fontSize: 11,
                                  fontWeight: active() ? 600 : 400,
                                  textAlignVertical: "center",
                                }}
                              >
                                {label()}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    }
                  />
                  <View
                    style={{
                      paddingLeft: 20,
                      paddingRight: 20,
                      paddingTop: 14,
                      paddingBottom: 14,
                      backgroundColor: tokens().bg,
                      borderBottomWidth: 1,
                      borderColor: tokens().border,
                    }}
                  >
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      <Each of={FAMILIES} key={(f) => f.id}>
                        {(fam) => {
                          const seed = () => (tokens().dark ? fam().dark : fam().light);
                          const selected = () => themeFamilyId() === fam().id;
                          return (
                            <View
                              testID={`theme-family-card-${fam().id}`}
                              onPress={() => {
                                themeFamilyId.set(fam().id);
                                schedulePersistSettings();
                              }}
                              role="button"
                              tooltip={tip(tf("Apply {family} base surface theme", { family: fam().name }))}
                              hoverStyle={{ borderColor: tokens().accent }}
                              style={{
                                width: 174,
                                borderRadius: uiRadius(5),
                                padding: 9,
                                backgroundColor: selected() ? tokens().sel : tokens().surface,
                                borderWidth: 1,
                                borderColor: selected() ? tokens().accent : tokens().border,
                                gap: 6,
                                cursor: "pointer",
                              }}
                            >
                              <View
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                }}
                              >
                                <Text
                                  style={{
                                    numberOfLines: 1,
                                    flex: 1,
                                    color: tokens().text,
                                    fontFamily: activeSansFont(),
                                    fontSize: 11,
                                    fontWeight: 600,
                                    textAlignVertical: "center",
                                  }}
                                >
                                  {t(fam().name)}
                                </Text>
                                <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 }}>
                                  <View
                                    onPress={() => {
                                      themeFamilyId.set(fam().id);
                                      colorMode.set("light");
                                      followSystemColor.set(false);
                                      schedulePersistSettings();
                                    }}
                                    role="button"
                                    tooltip={tip(tf("{family} Light variant", { family: fam().name }))}
                                    style={{
                                      width: 11,
                                      height: 11,
                                      borderRadius: uiRadius(3),
                                      backgroundColor: fam().light.bg,
                                      borderWidth: 1,
                                      borderColor: tokens().borderStrong,
                                      cursor: "pointer",
                                    }}
                                  />
                                  <View
                                    onPress={() => {
                                      themeFamilyId.set(fam().id);
                                      colorMode.set("dark");
                                      followSystemColor.set(false);
                                      schedulePersistSettings();
                                    }}
                                    role="button"
                                    tooltip={tip(tf("{family} Dark variant", { family: fam().name }))}
                                    style={{
                                      width: 11,
                                      height: 11,
                                      borderRadius: uiRadius(3),
                                      backgroundColor: fam().dark.bg,
                                      borderWidth: 1,
                                      borderColor: tokens().borderStrong,
                                      cursor: "pointer",
                                    }}
                                  />
                                  <View
                                    onPress={() => {
                                      themeFamilyId.set(fam().id);
                                      tokenEditorOpen.set(true);
                                    }}
                                    role="button"
                                    tooltip={tip(tf("Edit {family} color tokens", { family: fam().name }))}
                                    style={{
                                      paddingLeft: 3,
                                      paddingRight: 3,
                                      height: 16,
                                      borderRadius: uiRadius(5),
                                      alignItems: "center",
                                      justifyContent: "center",
                                      cursor: "pointer",
                                    }}
                                  >
                                    <Text
                                      style={{
                                        color: tokens().accent,
                                        fontFamily: activeSansFont(),
                                        fontSize: 10,
                                        fontWeight: 600,
                                        textAlignVertical: "center",
                                      }}
                                    >
                                      {t("Edit")}
                                    </Text>
                                  </View>
                                </View>
                              </View>
                              <View style={{ flexDirection: "row", gap: 3 }}>
                                {[seed().bg, seed().surface, seed().chrome, seed().text].map(
                                  (sw) => (
                                    <View
                                      style={{
                                        flex: 1,
                                        height: 6,
                                        borderRadius: uiRadius(2),
                                        backgroundColor: sw,
                                        borderWidth: 1,
                                        borderColor: tokens().borderStrong,
                                      }}
                                    />
                                  ),
                                )}
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>

                  <SectionHeader
                    label={t("ACCENT COLOR")}
                    right={
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <View
                          style={{
                            width: 12,
                            height: 12,
                            borderRadius: uiRadius(3),
                            backgroundColor: tokens().accent,
                            borderWidth: 1,
                            borderColor: tokens().borderStrong,
                          }}
                        />
                        <Text
                          style={{
                            color: tokens().muted,
                            fontFamily: activeMonoFont(),
                            fontSize: 10,
                            fontWeight: 600,
                          }}
                        >
                          {tokens().accent.toUpperCase()}
                          {accentColor() ? "" : ` (${t("Theme Default")})`}
                        </Text>
                      </View>
                    }
                  />
                  <View
                    style={{
                      paddingLeft: 20,
                      paddingRight: 20,
                      paddingTop: 12,
                      paddingBottom: 14,
                      gap: 8,
                      backgroundColor: tokens().bg,
                      borderBottomWidth: 1,
                      borderColor: tokens().border,
                    }}
                  >
                    <Text
                      style={{
                        color: tokens().muted,
                        fontFamily: activeSansFont(),
                        fontSize: uiFs(11),
                      }}
                    >
                      {t("Independent from base surfaces: switching light/dark themes or surface tones keeps your chosen accent color.")}
                    </Text>
                    <View style={{ width: 236 }}>
                      <ColorPalette
                        testID="settings-accent-palette"
                        value={() => tokens().accent}
                        onPick={(hex) => setCustomAccent(hex)}
                        onReset={() => setCustomAccent(null)}
                        resetLabel={t("Use Theme Accent")}
                      />
                    </View>
                  </View>

                  <SectionHeader label={t("CORNERS & LANGUAGE")} />
                  <SettingRow
                    title={t("Corner style")}
                    desc={t("Switch between crisp 0px square corners (default) and soft rounded corners")}
                    control={
                      <View
                        testID="setting-corner-row"
                        style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
                      >
                        <OptionPillGroup<"square" | "rounded">
                          testID="setting-corner-style"
                          options={[
                            { id: "square", label: t("Square") },
                            { id: "rounded", label: t("Rounded") },
                          ]}
                          value={() => (roundedCorners() ? "rounded" : "square")}
                          onChange={(v) => {
                            roundedCorners.set(v === "rounded");
                            schedulePersistSettings();
                          }}
                        />
                        <CornerRadiusStepper testID="setting-corner-radius" />
                      </View>
                    }
                  />
                  <SettingRow
                    title={t("Language")}
                    desc={t("Interface language")}
                    control={
                      <Menu
                        popupStyle={{
                          minWidth: 184,
                          borderRadius: uiRadius(5),
                          padding: 4,
                          backgroundColor: tokens().raised,
                          borderWidth: 1,
                          borderColor: tokens().borderStrong,
                          boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
                        }}
                        trigger={
                          <View
                            role="button"
                            accessibilityLabel={t("Language")}
                            tooltip={tip(t("Interface language"))}
                            hoverStyle={{ backgroundColor: tokens().hover }}
                            style={{
                              height: 28,
                              minWidth: 172,
                              borderRadius: uiRadius(5),
                              paddingLeft: 10,
                              paddingRight: 8,
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              backgroundColor: tokens().surface,
                              borderWidth: 1,
                              borderColor: tokens().borderStrong,
                              cursor: "pointer",
                            }}
                          >
                            <Text
                              style={{
                                color: tokens().text,
                                fontFamily: activeSansFont(),
                                fontSize: 12,
                                fontWeight: 600,
                                textAlignVertical: "center",
                              }}
                            >
                              {langNativeName(lang())}
                            </Text>
                            <SvgIcon name="chevronDown" size={13} color={tokens().muted} />
                          </View>
                        }
                      >
                        {LANGS.map((opt) => (
                          <MenuItem
                            onSelect={() => setAppLanguage(opt.code)}
                            hoverStyle={{ backgroundColor: tokens().hover }}
                            style={{
                              height: 28,
                              borderRadius: uiRadius(5),
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                              paddingLeft: 10,
                              paddingRight: 10,
                              gap: 8,
                            }}
                          >
                            <Text
                              style={{
                                color: tokens().text,
                                fontFamily: activeSansFont(),
                                fontSize: 12,
                                fontWeight: lang() === opt.code ? 600 : 400,
                                textAlignVertical: "center",
                              }}
                            >
                              {opt.name}
                            </Text>
                            <If when={lang() === opt.code}>
                              <SvgIcon name="check" size={13} color={tokens().accent} />
                            </If>
                          </MenuItem>
                        ))}
                      </Menu>
                    }
                  />

                  <SectionHeader label={t("FONTS & SIZE")} />
                  <SettingRow
                    title={t("Interface size")}
                    desc={t("Minimum 12 px, maximum 22 px (strictly integer scale)")}
                    control={
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          height: 28,
                          borderRadius: uiRadius(5),
                          overflow: "hidden",
                          borderWidth: 1,
                          borderColor: tokens().borderStrong,
                          backgroundColor: tokens().bg,
                        }}
                      >
                        <View
                          onPress={() => bumpUiFontSize(-1)}
                          role="button"
                          tooltip={tip(t("Decrease interface size (-1 px)"))}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={{
                            width: 28,
                            height: "100%",
                            alignItems: "center",
                            justifyContent: "center",
                            borderRightWidth: 1,
                            borderColor: tokens().border,
                            cursor: "pointer",
                          }}
                        >
                          <Text
                            style={{
                              color: tokens().text,
                              fontFamily: activeMonoFont(),
                              fontSize: 13,
                              fontWeight: 700,
                              textAlignVertical: "center",
                            }}
                          >
                            -
                          </Text>
                        </View>
                        <View
                          style={{
                            width: 56,
                            height: "100%",
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: tokens().surface,
                          }}
                        >
                          <Text
                            style={{
                              color: tokens().text,
                              fontFamily: activeMonoFont(),
                              fontSize: 12,
                              fontWeight: 600,
                              textAlignVertical: "center",
                            }}
                          >
                            {uiFontSize()} px
                          </Text>
                        </View>
                        <View
                          onPress={() => bumpUiFontSize(1)}
                          role="button"
                          tooltip={tip(t("Increase interface size (+1 px)"))}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={{
                            width: 28,
                            height: "100%",
                            alignItems: "center",
                            justifyContent: "center",
                            borderLeftWidth: 1,
                            borderColor: tokens().border,
                            cursor: "pointer",
                          }}
                        >
                          <Text
                            style={{
                              color: tokens().text,
                              fontFamily: activeMonoFont(),
                              fontSize: 13,
                              fontWeight: 700,
                              textAlignVertical: "center",
                            }}
                          >
                            +
                          </Text>
                        </View>
                      </View>
                    }
                  />
                  <SettingRow
                    title={t("CJK font")}
                    desc={t("Used for Chinese, Japanese, and Korean glyphs")}
                    control={
                      <OptionPillGroup
                        options={CJK_FONT_OPTIONS.map((f) => ({ id: f, label: f }))}
                        value={() => cjkFont() as (typeof CJK_FONT_OPTIONS)[number]}
                        onChange={(v) => cjkFont.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Latin font")}
                    desc={t("Used for Western text unless Same as CJK is enabled")}
                    control={
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                        <View
                          onPress={() => {
                            latinFollowCjk.update((v) => !v);
                            schedulePersistSettings();
                          }}
                          role="button"
                          tooltip={tip(t("Use the CJK font for Latin text as well"))}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={{
                            height: 24,
                            paddingLeft: 8,
                            paddingRight: 8,
                            borderWidth: 1,
                            borderColor: latinFollowCjk()
                              ? tokens().accent
                              : tokens().borderStrong,
                            backgroundColor: latinFollowCjk()
                              ? tokens().sel
                              : tokens().surface,
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <Text
                            style={{
                              color: latinFollowCjk() ? tokens().text : tokens().muted,
                              fontFamily: activeSansFont(),
                              fontSize: 11,
                              fontWeight: latinFollowCjk() ? 600 : 400,
                              textAlignVertical: "center",
                            }}
                          >
                            {latinFollowCjk() ? `[x] ${t("Same as CJK")}` : `[ ] ${t("Same as CJK")}`}
                          </Text>
                        </View>
                        <If when={!latinFollowCjk()}>
                          <OptionPillGroup
                            options={LATIN_FONT_OPTIONS.map((f) => ({ id: f, label: f }))}
                            value={() => latinFont() as (typeof LATIN_FONT_OPTIONS)[number]}
                            onChange={(v) => latinFont.set(v)}
                          />
                        </If>
                      </View>
                    }
                  />
                  <SettingRow
                    title={t("Monospace font")}
                    desc={t("Sizes, dates, paths, shortcuts, and code previews")}
                    control={
                      <OptionPillGroup
                        options={MONO_FONT_OPTIONS.map((f) => ({ id: f, label: f }))}
                        value={() => monoFont() as (typeof MONO_FONT_OPTIONS)[number]}
                        onChange={(v) => monoFont.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("List density")}
                    desc={t("Row height 22 / 26 / 32 px in Details, List, and Tree views")}
                    control={
                      <OptionPillGroup
                        options={[
                          { id: "compact", label: t("Compact") },
                          { id: "default", label: t("Default") },
                          { id: "comfy", label: t("Comfortable") },
                        ]}
                        value={() => density()}
                        onChange={(v) => density.set(v)}
                      />
                    }
                  />

                  <SectionHeader label={t("ICONS")} />
                  <SettingRow
                    title={t("Stroke weight")}
                    desc={t("Applies to toolbar and UI glyphs")}
                    control={
                      <OptionPillGroup
                        options={[
                          { id: "thin", label: t("Thin") },
                          { id: "regular", label: t("Regular") },
                          { id: "bold", label: t("Bold") },
                        ]}
                        value={() => iconStroke()}
                        onChange={(v) => iconStroke.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Line ends")}
                    desc={t("Stroke cap preference for vector icons")}
                    control={
                      <OptionPillGroup
                        options={[
                          { id: "round", label: t("Rounded") },
                          { id: "square", label: t("Sharp") },
                        ]}
                        value={() => iconCap()}
                        onChange={(v) => iconCap.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Folder icons")}
                    desc={t("Fallback folder style when native shell icons are unavailable")}
                    control={
                      <OptionPillGroup
                        options={[
                          { id: "filled", label: t("Filled") },
                          { id: "duotone", label: t("Duotone") },
                          { id: "outline", label: t("Outline") },
                        ]}
                        value={() => folderIconStyle()}
                        onChange={(v) => folderIconStyle.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("File-type badge")}
                    desc={t("Display Type column badges as framed Band pills or minimal Dots")}
                    control={
                      <OptionPillGroup
                        options={[
                          { id: "band", label: t("Band") },
                          { id: "dot", label: t("Dot") },
                        ]}
                        value={() => fileBadgeStyle()}
                        onChange={(v) => fileBadgeStyle.set(v)}
                      />
                    }
                  />

                  <SectionHeader label={t("VISUALS & OWL COMPANION")} />
                  <SettingRow
                    title={t("Show file icons")}
                    desc={t("Display native Windows Explorer file and folder icons in file panes")}
                    control={
                      <SwitchControl
                        checked={() => showFileIcons()}
                        tooltip={t("Toggle file icons in file panes")}
                        onChange={(v) => showFileIcons.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Alternating row stripes")}
                    desc={t("Subtle band shading on odd rows in Details view")}
                    control={
                      <SwitchControl
                        checked={() => rowStripes()}
                        tooltip={t("Toggle alternating row stripes")}
                        onChange={(v) => rowStripes.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Show grid lines")}
                    desc={t("Show horizontal and vertical grid dividers inside file panes")}
                    control={
                      <SwitchControl
                        checked={() => showPaneGridLines()}
                        tooltip={t("Toggle horizontal and vertical grid dividers inside file panes")}
                        onChange={(v) => showPaneGridLines.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Show the owl")}
                    desc={t("Display the interactive Owl companion perched across TitleBar, Drives, Pane & StatusBar")}
                    control={
                      <SwitchControl
                        checked={() => showOwlCompanion()}
                        tooltip={t("Toggle Owl companion visibility")}
                        onChange={(v) => setOwlCompanionEnabled(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Fly to target perch")}
                    desc={t("Animate the Owl flying smoothly across perches on clicks, events, and idle hops")}
                    control={
                      <SwitchControl
                        checked={() => owlFlyToTarget()}
                        disabled={() => !showOwlCompanion()}
                        tooltip={t("Toggle Owl animated flight between perches")}
                        onChange={(v) => owlFlyToTarget.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Bubble notifications")}
                    desc={t("Operation results and alerts appear as companion toast notifications")}
                    control={
                      <SwitchControl
                        checked={() => owlBubbleNotifications()}
                        disabled={() => !showOwlCompanion()}
                        tooltip={t("Toggle Owl bubble notifications")}
                        onChange={(v) => owlBubbleNotifications.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Bubble countdown")}
                    desc={t("Show the thin draining accent bar along the bottom of notification bubbles")}
                    control={
                      <SwitchControl
                        checked={() => owlBubbleCountdown()}
                        disabled={() => !showOwlCompanion()}
                        tooltip={t("Toggle bubble countdown indicator")}
                        onChange={(v) => owlBubbleCountdown.set(v)}
                      />
                    }
                  />

                  {/* Owl Companion 2.0 (ADR 0080): live studio, plumage, personality */}
                  <SectionHeader label={t("OWL STUDIO")} />
                  <OwlStudioCard />
                  <OwlPlumagePicker />
                  <SettingRow
                    title={t("Rich emotions & idle life")}
                    desc={t("The owl feels your file work: proud on wins, startled on errors, cozy when petted, dozing when idle")}
                    control={
                      <SwitchControl
                        checked={() => owlMoodEnabled()}
                        tooltip={t("Toggle Owl emotions and idle life")}
                        onChange={(v) => owlMoodEnabled.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Colorful plumage")}
                    desc={t("Draw the owl in the chosen colourway; off keeps the classic Theme Ink")}
                    control={
                      <SwitchControl
                        checked={() => owlColorful()}
                        tooltip={t("Toggle colorful plumage")}
                        onChange={(v) => owlColorful.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Spectrum shift shimmer")}
                    desc={t("Plumage hues drift gently while the owl moves, never at rest")}
                    control={
                      <SwitchControl
                        checked={() => owlRainbowMode()}
                        disabled={() => !owlColorful()}
                        tooltip={t("Toggle spectrum shift shimmer")}
                        onChange={(v) => owlRainbowMode.set(v)}
                      />
                    }
                  />
                  <SettingRow
                    title={t("Little quips")}
                    desc={t("Now and then the owl says a short line about a win, an error or a nap")}
                    control={
                      <SwitchControl
                        checked={() => owlQuips()}
                        disabled={() => !owlMoodEnabled()}
                        tooltip={t("Toggle Owl quips")}
                        onChange={(v) => owlQuips.set(v)}
                      />
                    }
                  />
                </View>
              </If>
            </If>

            {/* 2. Behavior */}
            <If when={settingsPage() === "behavior"}>
              <View style={{ gap: 0 }}>
                <View
                  style={{
                    paddingLeft: 20,
                    paddingRight: 20,
                    paddingTop: 16,
                    paddingBottom: 14,
                    gap: 4,
                    backgroundColor: tokens().surface,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <Text
                    style={{
                      color: tokens().text,
                      fontFamily: activeSansFont(),
                      fontSize: uiFs(16),
                      fontWeight: 700,
                    }}
                  >
                    {t("Behavior")}
                  </Text>
                  <Text
                    style={{
                      color: tokens().muted,
                      fontFamily: activeSansFont(),
                      fontSize: uiFs(12),
                    }}
                  >
                    {t("How clicks, drags, deletes, safety confirmations, and startup sessions behave.")}
                  </Text>
                </View>

                <SectionHeader label={t("MOUSE")} />
                <SettingRow
                  title={t("Single click on an item")}
                  desc={t("Double-click always opens; Ctrl/Shift-click always selects")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "select", label: t("Select") },
                        { id: "open", label: t("Open") },
                      ]}
                      value={() => paneClickMode()}
                      onChange={(v) => {
                        paneClickMode.set(v);
                        doubleClickOpen.set(v === "select");
                      }}
                    />
                  }
                />
                <SettingRow
                  title={t("Drag between panes")}
                  desc={`${t("Auto moves within a drive and copies across drives (Shift = move, Ctrl = copy)")} ${t("Dropping on a folder always moves (cut). This option only affects drops on another pane's blank area.")}`}
                  control={
                    <OptionPillGroup
                      testID="settings-drag-mode"
                      options={[
                        { id: "auto", label: t("Auto") },
                        { id: "copy", label: t("Copy") },
                        { id: "move", label: t("Move") },
                      ]}
                      value={() => crossPaneDragMode()}
                      onChange={(v) => crossPaneDragMode.set(v)}
                    />
                  }
                />
                <SettingRow
                  title={t("Middle-click a folder")}
                  desc={t("Open middle-clicked folders in a new workspace tab or the other pane")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "new_tab", label: t("New tab") },
                        { id: "other_pane", label: t("Other pane") },
                      ]}
                      value={() => middleClickFolder()}
                      onChange={(v) => middleClickFolder.set(v)}
                    />
                  }
                />
                {/* Temporary tuning control: remove once the final delay is decided. */}
                <SettingRow
                  title={t("Tooltip hover delay")}
                  desc={t("How long to hover before a tooltip appears")}
                  control={
                    <OptionPillGroup
                      testID="settings-tooltip-delay"
                      options={["100", "250", "400", "500", "700"].map((id) => ({
                        id,
                        label: `${id} ms`,
                      }))}
                      value={() => String(tooltipDelayMs())}
                      onChange={(v) => tooltipDelayMs.set(Number(v))}
                    />
                  }
                />

                <SectionHeader label={t("SAFETY")} />
                <SettingRow
                  title={t("Delete key")}
                  desc={t("Shift+Delete always asks before a permanent delete")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "recycle", label: t("Recycle") },
                        { id: "ask", label: t("Ask first") },
                      ]}
                      value={() => (deleteAskFirst() ? "ask" : "recycle")}
                      onChange={(v) => deleteAskFirst.set(v === "ask")}
                    />
                  }
                />
                <SettingRow
                  title={t("Confirm before closing tab with running tasks")}
                  desc={t("Prompt before closing a workspace tab while background file operations are active")}
                  control={
                    <SwitchControl
                      checked={() => confirmCloseBusy()}
                      tooltip={t("Confirm before closing tab with running tasks")}
                      onChange={(v) => confirmCloseBusy.set(v)}
                    />
                  }
                />
                <SettingRow
                  title={t("Show toast when background task finishes")}
                  desc={t("Notify when copy, move, archive, or checksum tasks complete")}
                  control={
                    <SwitchControl
                      checked={() => toastOnDone()}
                      tooltip={t("Show toast on task completion")}
                      onChange={(v) => toastOnDone.set(v)}
                    />
                  }
                />
                <SettingRow
                  title={t("Pin preview")}
                  desc={t("Keep the Preview Inspector pinned on the current file across selection and tab changes")}
                  control={
                    <SwitchControl
                      checked={() => pinPreview()}
                      tooltip={t("Toggle pinned preview")}
                      onChange={(v) => pinPreview.set(v)}
                    />
                  }
                />

                <SectionHeader label={t("STARTUP")} />
                <SettingRow
                  title={t("Launch privileges")}
                  desc={t("Administrator can read protected system folders (requires UAC on relaunch)")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "standard", label: t("Standard user") },
                        { id: "administrator", label: t("Administrator") },
                      ]}
                      value={() => launchPrivileges()}
                      onChange={(v) => launchPrivileges.set(v)}
                    />
                  }
                />
                <SettingRow
                  title={t("Restore last session")}
                  desc={t("Persist and restore workspace tabs, pane paths, and dock sizes")}
                  control={
                    <SwitchControl
                      checked={() => restoreSession()}
                      tooltip={t("Restore last session on launch")}
                      onChange={(v) => restoreSession.set(v)}
                    />
                  }
                />
              </View>
            </If>


            {/* 4. Keybindings */}
            <If when={settingsPage() === "keybindings"}>
              <View style={{ gap: 0 }}>
                <View
                  style={{
                    paddingLeft: 20,
                    paddingRight: 20,
                    paddingTop: 16,
                    paddingBottom: 14,
                    gap: 4,
                    backgroundColor: tokens().surface,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <Text
                    style={{
                      color: tokens().text,
                      fontFamily: activeSansFont(),
                      fontSize: uiFs(16),
                      fontWeight: 700,
                    }}
                  >
                    {t("Keybindings")}
                  </Text>
                  <Text
                    style={{
                      color: tokens().muted,
                      fontFamily: activeSansFont(),
                      fontSize: uiFs(12),
                    }}
                  >
                    {t("Windows shortcuts always work. Enable Windows + Yazi or TotalCmd profiles, or override any binding.")}
                  </Text>
                </View>

                <SettingRow
                  title={t("Keybinding Profile")}
                  desc={t("Windows Standard, Windows + Yazi modal chords, or TotalCmd two-pane classic")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "windows", label: t("Windows") },
                        { id: "yazi", label: t("Windows + Yazi") },
                        { id: "tc", label: t("TotalCmd") },
                      ]}
                      value={() => keymapProfile()}
                      onChange={(v) => keymapProfile.set(v)}
                    />
                  }
                />

                <View
                  style={{
                    height: 40,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 20,
                    paddingRight: 20,
                    backgroundColor: tokens().surface,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <SvgIcon name="search" size={15} color={tokens().iconFg} />
                  <Input
                    value={keySearch()}
                    placeholder={t("Filter bindings by action, category, or key...")}
                    onChange={(e) => keySearch.set(e.value)}
                    style={{
                      flex: 1,
                      height: 24,
                      color: tokens().text,
                      placeholderColor: tokens().faint,
                      caretColor: tokens().accent,
                      fontFamily: activeSansFont(),
                      fontSize: 12,
                      backgroundColor: "transparent",
                    }}
                  />
                  <ActionBtn
                    small
                    label={t("Edit keymap.toml")}
                    tooltip={t("Open user keymap.toml in default editor")}
                    onPress={openKeymapFile}
                  />
                  <ActionBtn
                    small
                    label={t("Open Config Folder")}
                    tooltip={t("Open config folder in Explorer")}
                    onPress={openConfigDirectory}
                  />
                  <If when={Object.keys(customKeybindings()).length > 0}>
                    <ActionBtn
                      small
                      label={t("Reset Custom")}
                      tooltip={t("Clear all custom shortcut overrides")}
                      onPress={resetCustomKeybindings}
                    />
                  </If>
                </View>

                {/* Table Header */}
                <View
                  style={{
                    height: 28,
                    flexDirection: "row",
                    alignItems: "center",
                    paddingLeft: 20,
                    paddingRight: 20,
                    backgroundColor: tokens().headerBg,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <Text style={{ flex: 1, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                    {t("Action")}
                  </Text>
                  <Text style={{ width: 98, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                    {t("Category")}
                  </Text>
                  <Text style={{ width: 136, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                    {t("Active Shortcut")}
                  </Text>
                  <Text style={{ width: 112, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                    {t("Windows Ref")}
                  </Text>
                  <Text style={{ width: 88, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                    {t("Yazi Ref")}
                  </Text>
                  <Text style={{ width: 52, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700, textAlign: "right" }}>
                    {t("Rebind")}
                  </Text>
                </View>

                <Each of={filteredShortcuts()} key={(s) => s.id}>
                  {(item) => {
                    const baseChord = () =>
                      keymapProfile() === "yazi"
                        ? item().yazi
                        : keymapProfile() === "tc"
                          ? item().tc
                          : item().win;
                    const customChord = () => customKeybindings()[item().id];
                    const activeChord = () => customChord() ?? baseChord();
                    const isEditing = () => editingKeyId() === item().id;
                    return (
                      <View
                        style={{
                          height: 34,
                          flexDirection: "row",
                          alignItems: "center",
                          paddingLeft: 20,
                          paddingRight: 20,
                          borderBottomWidth: 1,
                          borderColor: tokens().gridLine,
                          backgroundColor: tokens().bg,
                        }}
                      >
                        <Text
                          style={{
                            flex: 1,
                            color: tokens().text,
                            fontFamily: activeSansFont(),
                            fontSize: 12,
                            textAlignVertical: "center",
                          }}
                        >
                          {t(item().action)}
                        </Text>
                        <Text
                          style={{
                            width: 98,
                            color: tokens().muted,
                            fontFamily: activeMonoFont(),
                            fontSize: 11,
                            textAlignVertical: "center",
                          }}
                        >
                          {t(item().category)}
                        </Text>
                        <View style={{ width: 136, flexDirection: "row", alignItems: "center" }}>
                          <If
                            when={isEditing()}
                            else={
                              <View
                                style={{
                                  height: 22,
                                  paddingLeft: 7,
                                  paddingRight: 7,
                                  backgroundColor: customChord()
                                    ? tokens().sel
                                    : tokens().surface,
                                  borderWidth: 1,
                                  borderColor: customChord()
                                    ? tokens().accent
                                    : tokens().borderStrong,
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <Text
                                  style={{
                                    color: tokens().accent,
                                    fontFamily: activeMonoFont(),
                                    fontSize: 11,
                                    fontWeight: 600,
                                    textAlignVertical: "center",
                                  }}
                                >
                                  {activeChord()}
                                </Text>
                              </View>
                            }
                          >
                            <View
                              style={{
                                width: 124,
                                height: 22,
                                paddingLeft: 6,
                                paddingRight: 6,
                                backgroundColor: tokens().surface,
                                borderWidth: 1,
                                borderColor: tokens().accent,
                                justifyContent: "center",
                              }}
                            >
                              <Input
                                value={editingKeyDraft()}
                                autoFocus
                                onChange={(e) => editingKeyDraft.set(e.value)}
                                onSubmit={(e) => {
                                  setCustomKeybinding(item().id, e.text);
                                  editingKeyId.set(null);
                                }}
                                style={{
                                  height: 18,
                                  color: tokens().text,
                                  fontFamily: activeMonoFont(),
                                  fontSize: 11,
                                  backgroundColor: "transparent",
                                }}
                              />
                            </View>
                          </If>
                        </View>
                        <Text
                          style={{
                            width: 112,
                            color: tokens().muted,
                            fontFamily: activeMonoFont(),
                            fontSize: 11,
                            textAlignVertical: "center",
                          }}
                        >
                          {item().win}
                        </Text>
                        <Text
                          style={{
                            width: 88,
                            color: tokens().muted,
                            fontFamily: activeMonoFont(),
                            fontSize: 11,
                            textAlignVertical: "center",
                          }}
                        >
                          {item().yazi}
                        </Text>
                        <View style={{ width: 52, alignItems: "flex-end" }}>
                          <ActionBtn
                            small
                            label={isEditing() ? t("Save") : t("Edit")}
                            tooltip={
                              isEditing()
                                ? t("Save custom shortcut")
                                : tf("Customize shortcut for {action}", { action: t(item().action) })
                            }
                            onPress={() => {
                              if (isEditing()) {
                                setCustomKeybinding(item().id, editingKeyDraft());
                                editingKeyId.set(null);
                              } else {
                                editingKeyId.set(item().id);
                                editingKeyDraft.set(activeChord());
                              }
                            }}
                          />
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>

            {/* 5. Advanced */}
            <If when={settingsPage() === "advanced"}>
              <View style={{ gap: 0 }}>
                <View
                  style={{
                    paddingLeft: 20,
                    paddingRight: 20,
                    paddingTop: 16,
                    paddingBottom: 14,
                    gap: 4,
                    backgroundColor: tokens().surface,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <Text
                    style={{
                      color: tokens().text,
                      fontFamily: activeSansFont(),
                      fontSize: uiFs(16),
                      fontWeight: 700,
                    }}
                  >
                    {t("Advanced")}
                  </Text>
                  <Text
                    style={{
                      color: tokens().muted,
                      fontFamily: activeSansFont(),
                      fontSize: uiFs(12),
                    }}
                  >
                    {t("yazi.toml [mgr] options, tool defaults, and live external dependency probes.")}
                  </Text>
                </View>

                <SectionHeader
                  label={t("YAZI.TOML · [MGR]")}
                  right={
                    <ActionBtn
                      small
                      label={t("Reload configuration")}
                      tooltip={t("Re-read yazi.toml, keymap.toml, and settings")}
                      onPress={() => {
                        reloadYaziConfiguration().catch(() => {});
                      }}
                    />
                  }
                />
                <SettingRow
                  title={t("Show hidden (dot) files")}
                  desc={t("Display dotfiles and Windows hidden entries dimmed at 55% opacity")}
                  control={
                    <SwitchControl
                      checked={() => showHidden()}
                      tooltip={t("Toggle hidden files visibility")}
                      onChange={(v) => {
                        showHidden.set(v);
                        applyYaziMgrToPanes();
                      }}
                    />
                  }
                />
                <SettingRow
                  title={t("Directories first")}
                  desc={t("Keep directories grouped ahead of files in every sort order")}
                  control={
                    <SwitchControl
                      checked={() => foldersFirst()}
                      tooltip={t("Toggle directories-first sorting")}
                      onChange={(v) => {
                        foldersFirst.set(v);
                        applyYaziMgrToPanes();
                      }}
                    />
                  }
                />
                <SettingRow
                  title={t("Sort by")}
                  desc={t("Default sort key applied across file panes")}
                  control={
                    <OptionPillGroup<YaziSortBy>
                      options={[
                        { id: "alphabetical", label: t("Alphabetical") },
                        { id: "natural", label: t("Natural") },
                        { id: "mtime", label: t("Modified") },
                        { id: "btime", label: t("Created") },
                        { id: "size", label: t("Size") },
                        { id: "extension", label: t("Extension") },
                      ]}
                      value={() => yaziSortBy()}
                      onChange={(v) => {
                        yaziSortBy.set(v);
                        applyYaziMgrToPanes();
                      }}
                    />
                  }
                />
                <SettingRow
                  title={t("Reverse order")}
                  desc={t("Invert ascending/descending order across panes")}
                  control={
                    <SwitchControl
                      checked={() => yaziSortReverse()}
                      tooltip={t("Toggle reverse sort order")}
                      onChange={(v) => {
                        yaziSortReverse.set(v);
                        applyYaziMgrToPanes();
                      }}
                    />
                  }
                />
                <SettingRow
                  title={t("Line mode")}
                  desc={t("Extra inline metadata hint in compact List view")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "size", label: t("Size") },
                        { id: "mtime", label: t("Modified") },
                        { id: "none", label: t("None") },
                      ]}
                      value={() => yaziLinemode()}
                      onChange={(v) => {
                        yaziLinemode.set(v);
                        applyYaziMgrToPanes();
                      }}
                    />
                  }
                />

                <SectionHeader label={t("TOOLS & PERFORMANCE DEFAULTS")} />
                <SettingRow
                  title={t("Default Pack Archive Format")}
                  desc={t("Pre-selected container format for Pack Files (Alt+F5)")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "ZIP", label: "ZIP" },
                        { id: "TAR.GZ", label: "TAR.GZ" },
                        { id: "7Z", label: "7Z" },
                      ]}
                      value={() => defaultPackFormat()}
                      onChange={(v) => defaultPackFormat.set(v)}
                    />
                  }
                />
                <SettingRow
                  title={t("Default Checksum Algorithm")}
                  desc={t("Hash algorithm used by Create / Verify Checksums")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "SHA-256", label: "SHA-256" },
                        { id: "MD5", label: "MD5" },
                        { id: "CRC32", label: "CRC32" },
                      ]}
                      value={() => defaultChecksumAlgo()}
                      onChange={(v) => defaultChecksumAlgo.set(v)}
                    />
                  }
                />
                <SettingRow
                  title={t("Default Split Chunk Size")}
                  desc={t("Default part size when splitting large files")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "10", label: "10 MB" },
                        { id: "50", label: "50 MB" },
                        { id: "100", label: "100 MB" },
                        { id: "500", label: "500 MB" },
                      ]}
                      value={() => String(defaultSplitChunkMb())}
                      onChange={(v) => defaultSplitChunkMb.set(parseInt(v, 10) || 10)}
                    />
                  }
                />
                <SettingRow
                  title={t("Background Worker Count")}
                  desc={t("Concurrent worker threads for scanning, hashing, and search")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "2", label: "2" },
                        { id: "4", label: "4" },
                        { id: "8", label: "8" },
                      ]}
                      value={() => String(workerCount())}
                      onChange={(v) => workerCount.set(parseInt(v, 10) || 4)}
                    />
                  }
                />
                <SettingRow
                  title={t("Preview Byte Limit")}
                  desc={t("Maximum inline text preview read size per file")}
                  control={
                    <OptionPillGroup
                      options={[
                        { id: "64", label: "64 KB" },
                        { id: "256", label: "256 KB" },
                        { id: "1024", label: "1 MB" },
                      ]}
                      value={() => String(previewByteLimitKb())}
                      onChange={(v) => previewByteLimitKb.set(parseInt(v, 10) || 256)}
                    />
                  }
                />

                <SectionHeader
                  label={t("LEGACY GPUI CONFIG IMPORT")}
                  right={
                    <ActionBtn
                      small
                      primary
                      label={legacyImportBusy() ? t("Importing...") : t("Import Legacy Config")}
                      tooltip={t("Import legacy OwlCommander app-settings.json, session.json, and yazi.toml")}
                      disabled={() => legacyImportBusy()}
                      onPress={() => {
                        runLegacyConfigImport(true).catch(() => {});
                      }}
                    />
                  }
                />
                <View
                  style={{
                    paddingLeft: 20,
                    paddingRight: 20,
                    paddingTop: 10,
                    paddingBottom: 10,
                    gap: 4,
                    backgroundColor: tokens().bg,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <Text
                    style={{
                      color: tokens().text,
                      fontFamily: activeSansFont(),
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    {legacySourceDir()
                      ? tf("Detected legacy source: {path}", { path: legacySourceDir() })
                      : t("Checks legacy and install Data folders (read-only import)")}
                  </Text>
                  <Text
                    style={{
                      color: tokens().muted,
                      fontFamily: activeMonoFont(),
                      fontSize: 11,
                    }}
                  >
                    {legacyImportSummary()?.found
                      ? tf("Imported: {tabs} tabs · {places} places · {groups} app groups · {menus} menu items · {searches} searches", { tabs: legacyImportSummary()!.importedTabs, places: legacyImportSummary()!.importedPlaces, groups: legacyImportSummary()!.importedAppGroups, menus: legacyImportSummary()!.importedMenuItems, searches: legacyImportSummary()!.importedSearches })
                      : legacyImported()
                        ? t("One-time legacy migration completed (click Import Legacy Config to re-import)")
                        : t("Click Import Legacy Config to import themes, language, tabs, pinned folders, apps, menus, and yazi.toml")}
                  </Text>
                </View>

                <SectionHeader
                  label={t("DEPENDENCIES (LIVE PROBE)")}
                  right={
                    <ActionBtn
                      small
                      label={dependenciesLoading() ? t("Checking...") : t("Re-check")}
                      tooltip={t("Probe pdftoppm/mutool, ffmpeg, and OpenSSH via owl-bridge")}
                      disabled={() => dependenciesLoading()}
                      onPress={() => {
                        probeDependencies().catch(() => {});
                      }}
                    />
                  }
                />
                <Each of={dependenciesStatus()} key={(d) => d.id}>
                  {(dep) => (
                    <View
                      style={{
                        minHeight: 50,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 14,
                        paddingLeft: 20,
                        paddingRight: 20,
                        paddingTop: 8,
                        paddingBottom: 8,
                        borderBottomWidth: 1,
                        borderColor: tokens().border,
                        backgroundColor: tokens().bg,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <View
                            style={{
                              width: 8,
                              height: 8,
                              backgroundColor: dep().available
                                ? tokens().ok
                                : tokens().warn,
                            }}
                          />
                          <Text
                            style={{
                              color: tokens().text,
                              fontFamily: activeSansFont(),
                              fontSize: uiFs(13),
                              fontWeight: 600,
                              textAlignVertical: "center",
                            }}
                          >
                            {dep().name}
                          </Text>
                        </View>
                        <Text
                          style={{
                            color: tokens().muted,
                            fontFamily: activeSansFont(),
                            fontSize: 11,
                          }}
                        >
                          {dep().purpose}
                          {dep().version ? ` · ${dep().version}` : ""}
                        </Text>
                      </View>
                      <Text
                        style={{
                          maxWidth: 340,
                          numberOfLines: 1,
                          color: dep().available ? tokens().ok : tokens().warn,
                          fontFamily: activeMonoFont(),
                          fontSize: 11,
                          textAlign: "right",
                          textAlignVertical: "center",
                        }}
                      >
                        {dep().available
                          ? (dep().resolvedPath ?? t("available"))
                          : dep().hint}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>

            {/* 6. About */}
            <If when={settingsPage() === "about"}>
              <View style={{ gap: 0 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 16,
                    padding: 20,
                    backgroundColor: tokens().surface,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <View
                    style={{
                      width: 64,
                      height: 44,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <OwlCompanion
                      tokens={() => tokens()}
                      pose={() => ({ ...owlPose(), opacity: 1 })}
                      bank={() => 0}
                      palette={() => owlPaletteFor(tokens())}
                      tooltip={tip(t("Click the Owl Companion"))}
                      onPress={() => clickOwl()}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text
                      style={{
                        color: tokens().text,
                        fontFamily: activeSansFont(),
                        fontSize: uiFs(18),
                        fontWeight: 700,
                      }}
                    >
                      OwlCommander
                    </Text>
                    <Text
                      style={{
                        color: tokens().accent,
                        fontFamily: activeMonoFont(),
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      {tf("Version {version} · Installer track {track} · Windows {arch}", { version: appDisplayVersion(), track: INSTALLER_TRACK, arch: bridgeInfo()?.arch ?? "x64" })}
                    </Text>
                    <Text
                      style={{
                        color: tokens().muted,
                        fontFamily: activeSansFont(),
                        fontSize: uiFs(12),
                      }}
                    >
                      {t("Multi-pane Windows file manager built on NSH Desktop and the Rust owl-bridge STA COM / Yazi VFS backend.")}
                    </Text>
                  </View>
                </View>

                <SectionHeader label={t("RUNTIME & BRIDGE STATUS")} />
                <View
                  style={{
                    paddingLeft: 20,
                    paddingRight: 20,
                    paddingTop: 12,
                    paddingBottom: 12,
                    gap: 6,
                    backgroundColor: tokens().bg,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <Text style={{ color: tokens().muted, fontFamily: activeSansFont(), fontSize: 12 }}>
                      {t("Backend Runtime")}
                    </Text>
                    <Text style={{ color: backendLive() ? tokens().ok : tokens().warn, fontFamily: activeMonoFont(), fontSize: 11, fontWeight: 600 }}>
                      {backendLive()
                        ? `owl-bridge v${bridgeInfo()?.version ?? APP_VERSION} · PID ${bridgeInfo()?.pid ?? "—"} · STA COM ${bridgeInfo()?.staBroker ?? "active"}`
                        : t("Offline (Headless test / mock session)")}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <Text style={{ color: tokens().muted, fontFamily: activeSansFont(), fontSize: 12 }}>
                      {t("Data & Config Directory")}
                    </Text>
                    <Text style={{ color: tokens().text, fontFamily: activeMonoFont(), fontSize: 11 }}>
                      {bridgeInfo()?.configDir ?? "%APPDATA%\\OwlCommander"}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <Text style={{ color: tokens().muted, fontFamily: activeSansFont(), fontSize: 12 }}>
                      {t("Architecture Pipeline")}
                    </Text>
                    <Text style={{ color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 11 }}>
                      NSH UI -&gt; owl-bridge -&gt; OperationDispatcher -&gt; Windows STA COM / Yazi VFS
                    </Text>
                  </View>
                </View>

                <SectionHeader label={t("DIAGNOSTICS & ACTIONS")} />
                <View
                  style={{
                    paddingLeft: 20,
                    paddingRight: 20,
                    paddingTop: 12,
                    paddingBottom: 12,
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 8,
                    backgroundColor: tokens().bg,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <ActionBtn
                    label={t("Open Data Folder")}
                    tooltip={t("Open config folder in Explorer")}
                    onPress={openConfigDirectory}
                  />
                  <If when={dataLayout()?.mode === "portable"}>
                    <ActionBtn
                      testID="settings-data-migrate"
                      label={t("Copy Data from Per-User Folders")}
                      tooltip={t("Copy settings and caches from %APPDATA% / %LOCALAPPDATA% into Data\\ beside the exe")}
                      onPress={openDataMigration}
                    />
                  </If>
                  <ActionBtn
                    label={t("Import Legacy Config")}
                    tooltip={t("Import legacy OwlCommander app-settings.json, session.json, and yazi.toml")}
                    onPress={() => {
                      runLegacyConfigImport(true).catch(() => {});
                    }}
                  />
                  <ActionBtn
                    label={t("Check Configuration")}
                    tooltip={t("Verify yazi.toml and probe external tools")}
                    onPress={() => {
                      probeDependencies().catch(() => {});
                      reloadYaziConfiguration().catch(() => {});
                      updateStatus.set(t("Configuration verified"));
                    }}
                  />
                  <ActionBtn
                    label={t("Copy Diagnostics")}
                    tooltip={t("Copy runtime version, paths, and dependency diagnostics to clipboard")}
                    onPress={() =>
                      copyTextToClipboard(
                        buildDiagnosticsText(),
                        t("Copied OwlCommander diagnostics"),
                      )
                    }
                  />
                  <ActionBtn
                    testID="settings-check-updates-btn"
                    label={
                      updateChecking()
                        ? t("Checking for updates...")
                        : t("Check for Updates")
                    }
                    tooltip={t("Check installed release version")}
                    disabled={() => updateChecking() || updateInstalling()}
                    onPress={() => {
                      updateStatus.set("");
                      void checkForUpdates(true);
                    }}
                  />
                  <If when={Boolean(updateInfo()?.updateAvailable)}>
                    <ActionBtn
                      testID="settings-install-update-btn"
                      primary
                      label={
                        updateInstalling()
                          ? t("Installing update...")
                          : t("Install Update")
                      }
                      tooltip={t("Download & install the latest update")}
                      disabled={() => updateInstalling()}
                      onPress={() => {
                        void installAvailableUpdate();
                      }}
                    />
                  </If>
                  <If
                    when={Boolean(
                      updateStatusMessage() || updateStatus() || updateInfo()?.updateAvailable,
                    )}
                  >
                    <Text
                      testID="settings-update-status-text"
                      style={{
                        color: updateInfo()?.updateAvailable
                          ? tokens().ok
                          : tokens().muted,
                        fontFamily: activeMonoFont(),
                        fontSize: 11,
                        textAlignVertical: "center",
                      }}
                    >
                      {updateStatusMessage() ||
                        updateStatus() ||
                        (updateInfo()?.updateAvailable
                          ? tf("Update v{version} ready ({mode})", {
                              version: updateInfo()!.latestVersion,
                              mode: updateInfo()!.installMode,
                            })
                          : "")}
                    </Text>
                  </If>
                </View>

                <SectionHeader label={t("OPEN-SOURCE COMPONENTS & ATTRIBUTIONS")} />
                <View
                  style={{
                    height: 28,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 16,
                    paddingLeft: 20,
                    paddingRight: 20,
                    backgroundColor: tokens().headerBg,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <Text style={{ width: 196, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                    {t("Component")}
                  </Text>
                  <Text style={{ width: 128, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                    {t("License")}
                  </Text>
                  <Text style={{ flex: 1, color: tokens().muted, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 700 }}>
                    {t("Role")}
                  </Text>
                </View>
                <Each of={OSS_ATTRIBUTIONS} key={(r) => r.name}>
                  {(res) => (
                    <View
                      style={{
                        minHeight: 34,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 16,
                        paddingTop: 6,
                        paddingBottom: 6,
                        paddingLeft: 20,
                        paddingRight: 20,
                        borderBottomWidth: 1,
                        borderColor: tokens().gridLine,
                        backgroundColor: tokens().bg,
                      }}
                    >
                      <Text
                        style={{
                          width: 196,
                          color: tokens().text,
                          fontFamily: activeSansFont(),
                          fontSize: 12,
                          fontWeight: 600,
                          textAlignVertical: "center",
                        }}
                      >
                        {res().name}
                      </Text>
                      <Text
                        style={{
                          width: 128,
                          color: tokens().muted,
                          fontFamily: activeMonoFont(),
                          fontSize: 11,
                          textAlignVertical: "center",
                        }}
                      >
                        {res().license}
                      </Text>
                      <Text
                        style={{
                          flex: 1,
                          numberOfLines: 1,
                          color: tokens().muted,
                          fontFamily: activeSansFont(),
                          fontSize: 11,
                          textAlignVertical: "center",
                        }}
                      >
                        {t(res().role)}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </Scroll>
          </If>
        </View>

        {/* 52px Footer */}
        <View
          style={{
            height: 52,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 18,
            paddingRight: 18,
            backgroundColor: tokens().headerBg,
            borderTopWidth: 1,
            borderColor: tokens().border,
            flexShrink: 0,
          }}
        >
          <Text
            style={{
              color: tokens().muted,
              fontFamily: activeSansFont(),
              fontSize: 12,
              textAlignVertical: "center",
            }}
          >
            {t("Settings saved automatically")}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <ActionBtn
              label={t("Reset page")}
              tooltip={t("Reset options on this settings page to defaults")}
              onPress={() => resetSettingsPage(settingsPage())}
            />
            <ActionBtn
              primary
              label={t("Done")}
              tooltip={t("Close Settings")}
              onPress={() => {
                settingsOpen.set(false);
                tokenEditorOpen.set(false);
              }}
            />
          </View>
        </View>
      </View>
    </CenteredDialog>
  );
}

export function QuickLookOverlay() {
  const mdMode = signal<MarkdownViewMode>("rendered");
  const stepSelection = (dir: -1 | 1) => {
    const pane = activePaneState();
    const list = sortedEntries(pane);
    if (list.length === 0) return;
    const currName = activeSelectedEntry()?.name;
    const idx = Math.max(0, list.findIndex((e) => e.name === currName));
    const nextIdx = (idx + dir + list.length) % list.length;
    selectEntry(activePaneId(), list[nextIdx].name);
  };

  return (
    <CenteredDialog
      open={() => quickLookOpen() && Boolean(activeSelectedEntry())}
      onClose={() => quickLookOpen.set(false)}
      width={720}
      height={520}
    >
      <If when={activeSelectedEntry()}>
        {(entry) => (
          <View testID="quick-look-dialog" style={{ flex: 1 }}>
            <View
              style={{
                height: 44,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingLeft: 14,
                paddingRight: 10,
                backgroundColor: tokens().chrome,
                borderBottomWidth: 1,
                borderColor: tokens().border,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <EntryIcon
                  kind={entry().kind}
                  extCategory={entry().extCategory}
                  tag={entry().tag}
                  targetPath={entry().targetPath}
                  fullPath={entryFullPath(currentPath(activePaneState()), entry())}
                  size={22}
                  tokens={tokens()}
                />
                <Text
                  style={{
                    color: tokens().text,
                    fontFamily: activeSansFont(),
                    fontSize: 13,
                    fontWeight: 700,
                    textAlignVertical: "center",
                  }}
                >
                  {entry().name}
                </Text>
                <Text
                  style={{
                    color: tokens().muted,
                    fontFamily: activeMonoFont(),
                    fontSize: 11,
                    textAlignVertical: "center",
                  }}
                >
                  {entry().sizeLabel} · {entry().type}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <If
                  when={
                    isMarkdownFile(entry().name, entry().ext) &&
                    activePreview()?.kind !== "image" &&
                    activePreview()?.kind !== "archive" &&
                    activePreview()?.kind !== "hex" &&
                    Boolean(activePreview()?.lines ?? entry().snippet)
                  }
                >
                  <MarkdownModeToggle
                    mode={mdMode}
                    onChange={(m) => mdMode.set(m)}
                  />
                </If>
                <View
                  onPress={() => stepSelection(-1)}
                  role="button"
                  tooltip={tip(t("Previous item"))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: uiRadius(5),
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderColor: tokens().border,
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon name="chevronLeft" size={14} color={tokens().iconFg} />
                </View>
                <View
                  onPress={() => stepSelection(1)}
                  role="button"
                  tooltip={tip(t("Next item"))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: uiRadius(5),
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderColor: tokens().border,
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon name="chevronRight" size={14} color={tokens().iconFg} />
                </View>
                <View
                  onPress={() => quickLookOpen.set(false)}
                  role="button"
                  accessibilityLabel={t("Close Quick Look")}
                  tooltip={tip(t("Close Quick Look (Space / Esc)"))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: uiRadius(5),
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon name="winClose" size={15} color={tokens().iconFg} />
                </View>
              </View>
            </View>
            <Scroll
              onScroll={() => clearActiveTooltip()}
              onWheel={() => clearActiveTooltip()}
              style={{ flex: 1 }}
              contentStyle={{ padding: 16, gap: 8 }}
            >
              <If
                when={activePreview()?.kind === "image" && activePreview()?.imageSrc}
                else={
                  <If
                    when={activePreview()?.lines ?? entry().snippet}
                    else={
                      <View
                        style={{
                          height: 340,
                          backgroundColor: tokens().surface,
                          borderWidth: 1,
                          borderColor: tokens().border,
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 10,
                        }}
                      >
                        <EntryIcon
                          kind={entry().kind}
                          extCategory={entry().extCategory}
                          tag={entry().tag}
                          targetPath={entry().targetPath}
                          fullPath={entryFullPath(currentPath(activePaneState()), entry())}
                          size={64}
                          tokens={tokens()}
                        />
                        <Text style={{ color: tokens().text, fontSize: 14, fontWeight: 600 }}>
                          {entry().type}
                        </Text>
                        <Text style={{ color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 12 }}>
                          {activePreview()?.dims ??
                            entry().dims ??
                            `${entry().sizeLabel} · Modified ${entry().modified}`}
                        </Text>
                      </View>
                    }
                  >
                    {(snippet) => (
                      <If
                        when={
                          isMarkdownFile(entry().name, entry().ext) &&
                          activePreview()?.kind !== "archive" &&
                          activePreview()?.kind !== "hex" &&
                          mdMode() === "rendered"
                        }
                        else={
                          <View
                            style={{
                              padding: 12,
                              backgroundColor: tokens().chrome,
                              borderWidth: 1,
                              borderColor: tokens().border,
                              borderRadius: uiRadius(5),
                              gap: 4,
                            }}
                          >
                            <Each of={snippet()} key={(_, idx) => idx}>
                              {(line, i) => (
                                <View style={{ flexDirection: "row", gap: 10 }}>
                                  <Text
                                    style={{
                                      width: 28,
                                      color: tokens().muted,
                                      fontFamily: activeMonoFont(),
                                      fontSize: 11,
                                      textAlign: "right",
                                    }}
                                  >
                                    {i() + 1}
                                  </Text>
                                  <Text style={{ flex: 1, color: tokens().text, fontFamily: activeMonoFont(), fontSize: 12 }}>
                                    {line()}
                                  </Text>
                                </View>
                              )}
                            </Each>
                          </View>
                        }
                      >
                        <View
                          style={{
                            backgroundColor: tokens().bg,
                            borderWidth: 1,
                            borderColor: tokens().border,
                            borderRadius: uiRadius(5),
                          }}
                        >
                          <MarkdownPreview lines={snippet} comfortable />
                        </View>
                      </If>
                    )}
                  </If>
                }
              >
                <View
                  style={{
                    height: 360,
                    backgroundColor: tokens().surface,
                    borderWidth: 1,
                    borderColor: tokens().border,
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 12,
                    gap: 8,
                  }}
                >
                  <Image
                    src={activePreview()!.imageSrc!}
                    style={{ width: "100%", height: 310, objectFit: "contain" }}
                  />
                  <Text style={{ color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 11 }}>
                    {activePreview()?.dims ?? entry().sizeLabel}
                  </Text>
                </View>
              </If>
            </Scroll>
            <View
              style={{
                height: 44,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 8,
                paddingLeft: 14,
                paddingRight: 14,
                backgroundColor: tokens().headerBg,
                borderTopWidth: 1,
                borderColor: tokens().border,
              }}
            >
              <ActionBtn
                label={t("Copy Path")}
                tooltip={t("Copy full item path")}
                onPress={() =>
                  copyTextToClipboard(
                    entryFullPath(currentPath(activePaneState()), entry()),
                    "Copied full path",
                  )
                }
              />
              <ActionBtn
                primary
                label={t("Edit File")}
                tooltip={t("Open in inline text editor")}
                onPress={() => {
                  quickLookOpen.set(false);
                  activeDialog.set({ kind: "fileEditor", editable: true });
                }}
              />
            </View>
          </View>
        )}
      </If>
    </CenteredDialog>
  );
}

export function KeymapHelpOverlay() {
  const rows = [
    ["Ctrl+K / Ctrl+P", "Open Command Palette"],
    ["Ctrl+F", "Open Per-Pane Find Bar"],
    ["Ctrl+L", "Focus & Edit Address Bar"],
    ["Up / Down / Enter", "Move Selection & Open Folder / Preview"],
    ["Backspace / Alt+Up", "Navigate Up One Directory Level"],
    ["Tab", "Cycle Focus Between Open File Panes"],
    ["Ctrl+A", "Select All Visible Items"],
    ["Ctrl+Z / Ctrl+Y", "Undo / Redo File Operation"],
    ["Ctrl+B", "Toggle Left Navigation Dock"],
    ["Ctrl+T", "New Workspace Tab"],
    ["Space", "Quick Look Selected Item"],
    ["F2 / Del / Shift+Del", "Rename / Recycle / Permanent Delete"],
    ["Alt+F5 / Alt+F7", "Pack Selected Files / Global Search"],
    ["Ctrl+C / X / V", "Copy / Cut / Paste Selection"],
    ["Double-Click Divider", "Restore Dock / Pane / Column Width"],
  ];

  return (
    <CenteredDialog
      open={() => keymapHelpOpen()}
      onClose={() => keymapHelpOpen.set(false)}
      width={540}
    >
      <View>
        <View
          style={{
            height: 42,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 16,
            paddingRight: 10,
            backgroundColor: tokens().chrome,
            borderBottomWidth: 1,
            borderColor: tokens().border,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <SvgIcon name="keymap" size={16} color={tokens().accent} />
            <Text
              style={{
                color: tokens().text,
                fontFamily: activeSansFont(),
                fontSize: 13,
                fontWeight: 700,
                textAlignVertical: "center",
              }}
            >
              {t("Keyboard Shortcuts")}
            </Text>
          </View>
          <View
            onPress={() => keymapHelpOpen.set(false)}
            role="button"
            tooltip={tip(t("Close Shortcuts (Esc)"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              width: 26,
              height: 26,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <SvgIcon name="winClose" size={15} color={tokens().iconFg} />
          </View>
        </View>
        <View style={{ padding: 0, gap: 0 }}>
          {rows.map(([keys, desc]) => (
            <View
              style={{
                height: 30,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingLeft: 16,
                paddingRight: 16,
                borderBottomWidth: 1,
                borderColor: tokens().gridLine,
              }}
            >
              <Text
                style={{
                  color: tokens().text,
                  fontFamily: activeSansFont(),
                  fontSize: 12,
                  textAlignVertical: "center",
                }}
              >
                {t(desc)}
              </Text>
              <View
                style={{
                  height: 20,
                  borderRadius: uiRadius(5),
                  paddingLeft: 8,
                  paddingRight: 8,
                  backgroundColor: tokens().surface,
                  borderWidth: 1,
                  borderColor: tokens().borderStrong,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    color: tokens().accent,
                    fontFamily: activeMonoFont(),
                    fontSize: 11,
                    fontWeight: 600,
                    textAlignVertical: "center",
                  }}
                >
                  {keys}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </View>
    </CenteredDialog>
  );
}

export function NewItemOverlay() {
  const value = signal("");
  const lastInitial = signal("");

  const syncValue = () => {
    const m = newItemModal();
    if (m && m.initialValue !== lastInitial()) {
      lastInitial.set(m.initialValue);
      value.set(m.initialValue);
    }
    return value();
  };

  return (
    <CenteredDialog
      open={() => Boolean(newItemModal())}
      onClose={() => {
        newItemModal.set(null);
        lastInitial.set("");
      }}
      width={440}
    >
      <If when={newItemModal()}>
        {(modal) => (
          <View style={{ padding: 16, gap: 12 }}>
            <Text style={{ color: tokens().text, fontFamily: activeSansFont(), fontSize: 14, fontWeight: 700 }}>
              {modal().kind === "folder"
                ? t("Create New Folder")
                : t("Create New File")}
            </Text>
            <View
              style={{
                height: 34,
                borderRadius: uiRadius(5),
                paddingLeft: 10,
                paddingRight: 10,
                backgroundColor: tokens().surface,
                borderWidth: 1,
                borderColor: tokens().accent,
                justifyContent: "center",
              }}
            >
              <Input
                value={syncValue()}
                autoFocus
                selectTextOnFocus
                onChange={(e) => value.set(e.value)}
                onSubmit={(e) => applyNewOrRename(e.text)}
                style={{
                  height: 26,
                  color: tokens().text,
                  caretColor: tokens().accent,
                  fontFamily: activeMonoFont(),
                  fontSize: 12,
                  backgroundColor: "transparent",
                }}
              />
            </View>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <ActionBtn
                label={t("Cancel")}
                tooltip={t("Close Esc")}
                onPress={() => {
                  newItemModal.set(null);
                  lastInitial.set("");
                }}
              />
              <ActionBtn
                primary
                label={t("Confirm")}
                tooltip={t("Enter")}
                onPress={() => applyNewOrRename(value())}
              />
            </View>
          </View>
        )}
      </If>
    </CenteredDialog>
  );
}

function RecentSearchChip(props: {
  idx: () => number;
  item: () => { q: string; mode: number; scope: string; ts: number };
  onRun: () => void;
  onDelete: () => void;
}) {
  const hovered = signal(false);
  let skipRun = false;
  return (
    <View
      testID={`recent-search-chip-${props.idx()}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      style={{
        position: "relative",
        height: 22,
        justifyContent: "center",
      }}
    >
      <View
        testID={`recent-search-body-${props.idx()}`}
        onPress={() => {
          if (skipRun) {
            skipRun = false;
            return;
          }
          props.onRun();
        }}
        role="button"
        tooltip={tip(
          tf('Re-run "{q}" ({scope})', {
            q: props.item().q,
            scope: props.item().scope || t("current"),
          }),
        )}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          height: 22,
          borderRadius: uiRadius(5),
          paddingLeft: 8,
          paddingRight: 8,
          backgroundColor: tokens().raised,
          borderWidth: 1,
          borderColor: hovered() ? tokens().accentBorder : tokens().borderStrong,
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
        }}
      >
        <Text
          style={{
            color: tokens().text,
            fontFamily: activeMonoFont(),
            fontSize: 10,
            textAlignVertical: "center",
          }}
        >
          {props.item().q}
        </Text>
      </View>
      <If when={hovered()}>
        <View
          testID={`recent-search-delete-${props.idx()}`}
          onPressDown={() => {
            skipRun = true;
          }}
          onPress={() => {
            skipRun = false;
            clearActiveTooltip();
            props.onDelete();
          }}
          role="button"
          accessibilityLabel={t("Remove from recent searches")}
          tooltip={tip(t("Remove from recent searches"))}
          hoverStyle={{ opacity: 0.9 }}
          style={{
            position: "absolute",
            top: -5,
            right: -5,
            width: 14,
            height: 14,
            borderRadius: uiRadius(999),
            backgroundColor: tokens().danger,
            alignItems: "center",
            justifyContent: "center",
            zIndex: 5,
            cursor: "pointer",
          }}
        >
          <SvgIcon name="winClose" size={8} color="#ffffff" />
        </View>
      </If>
    </View>
  );
}

/** Height of the Search overlay index strip (integer px, 1px bottom border). */
export const SEARCH_INDEX_STRIP_HEIGHT = 30;

/**
 * Instant-search index strip (decision 0061): source badge, indexed count,
 * last scan duration, last query latency and a Rebuild Index action.
 */
function SearchIndexStrip() {
  const status = () => searchIndexStatus();
  const badge = () => searchIndexBadge(status());
  /** Offer elevation until every indexed volume reads the $MFT. */
  const showElevate = () => {
    const st = status();
    const el = elevationStatus();
    if (el.elevated || el.workerConnected) return false;
    return st.volumes.length === 0 || st.volumes.some((v) => v.mode !== "mft-usn");
  };
  const badgeColors = () => {
    const tk = tokens();
    switch (badge().tone) {
      case "ok":
        return { bg: tk.okSoft, fg: tk.ok, border: tk.ok };
      case "warn":
        return { bg: tk.warnSoft, fg: tk.warn, border: tk.warn };
      case "busy":
        return { bg: tk.accentSoft, fg: tk.accent, border: tk.accent };
      default:
        return { bg: tk.raised, fg: tk.muted, border: tk.borderStrong };
    }
  };
  const badgeTip = () => {
    const st = status();
    const reasons = st.volumes
      .map((v) => (v.fallbackReason ? `${v.root} ${v.fallbackReason}` : `${v.root} ${v.mode}`))
      .join(" · ");
    return reasons || t("No drive has been indexed yet");
  };
  const countLabel = () => {
    const st = status();
    const prog = searchIndexProgress() ?? st.progress ?? null;
    if (st.building && prog) {
      return tf("{n} scanned", { n: formatCount(prog.indexed) });
    }
    return tf("{n} indexed", { n: formatCount(st.entries) });
  };
  const latencyLabel = () => {
    const q = lastSearchLatency();
    if (!q) return t("Query — ms");
    return tf("Query {ms} · {source}", {
      ms: formatLatencyMs(q.ms),
      source: q.source === "index" ? t("Index") : t("Walk"),
    });
  };
  const textStyle = {
    color: tokens().muted,
    fontFamily: activeSansFont(),
    fontSize: 11,
    textAlignVertical: "center" as const,
  };
  return (
    <View
      testID="search-index-strip"
      style={{
        height: SEARCH_INDEX_STRIP_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 16,
        paddingRight: 16,
        gap: 8,
        backgroundColor: tokens().surface,
        borderBottomWidth: 1,
        borderColor: tokens().border,
        flexShrink: 0,
      }}
    >
      <View
        testID="search-index-badge"
        accessibilityValue={{ text: String(uiRadius(5)) }}
        tooltip={tip(badgeTip())}
        style={{
          height: 20,
          borderRadius: uiRadius(5),
          paddingLeft: 7,
          paddingRight: 7,
          backgroundColor: badgeColors().bg,
          borderWidth: 1,
          borderColor: badgeColors().border,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Text
          style={{
            color: badgeColors().fg,
            fontFamily: activeSansFont(),
            fontSize: 10,
            fontWeight: 700,
            textAlignVertical: "center",
          }}
        >
          {t(badge().label)}
        </Text>
      </View>
      <Text testID="search-index-entries" style={{ ...textStyle, color: tokens().text, fontWeight: 600 }}>
        {countLabel()}
      </Text>
      <If when={status().lastScanMs > 0}>
        <Text testID="search-index-scan" style={textStyle}>
          {tf("Last scan {ms}", { ms: formatLatencyMs(status().lastScanMs) })}
        </Text>
      </If>
      <View style={{ flex: 1 }} />
      <Text testID="search-query-latency" style={{ ...textStyle, fontFamily: activeMonoFont() }}>
        {latencyLabel()}
      </Text>
      <If when={showElevate()}>
        <ActionBtn
          testID="search-elevate-index"
          small
          label={t("Elevate / MFT Index")}
          tooltip={t("Allow the elevated helper (UAC) and rebuild the drives from the NTFS $MFT")}
          disabled={() => status().building || elevationBusy()}
          onPress={() => {
            elevateForSearchIndex().catch(() => {});
          }}
        />
      </If>
      <ActionBtn
        testID="search-rebuild-index"
        small
        label={t("Rebuild Index")}
        tooltip={t("Rebuild the instant name index for all local fixed drives")}
        disabled={() => status().building}
        onPress={() => {
          rebuildSearchIndex().catch(() => {});
        }}
      />
    </View>
  );
}


/** Progress bar + live counters + current path of the running search (fixed height, no wrap). */
export function SearchProgressStrip(props: { progress: () => SearchProgressDto | null }) {
  const view = () => searchProgressView(props.progress());
  return (
    <View testID="search-progress" style={{ height: 40, flexShrink: 0, gap: 4, justifyContent: "center" }}>
      <View
        testID="search-progress-track"
        accessibilityValue={{
          text: view().fraction === null ? "indeterminate" : String(Math.round(view().fraction! * 100)),
        }}
        style={{
          height: 4,
          borderRadius: 2,
          overflow: "hidden",
          position: "relative",
          backgroundColor: tokens().border,
        }}
      >
        <View
          testID="search-progress-bar"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: view().fraction === null ? `${Math.round(view().pulse * 75)}%` : "0%",
            width: view().fraction === null ? "25%" : `${Math.max(1, Math.round(view().fraction! * 100))}%`,
            borderRadius: 2,
            backgroundColor: tokens().accent,
            transitionProperty: "all",
            transitionDuration: 120,
            transitionTimingFunction: "linear",
          }}
        />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 16 }}>
        <Text
          testID="search-progress-summary"
          style={{ flexShrink: 0, numberOfLines: 1, color: tokens().text, fontFamily: activeSansFont(), fontSize: 11, fontWeight: 600 }}
        >
          {view().summary}
        </Text>
        <Text
          testID="search-progress-current"
          style={{ flex: 1, minWidth: 0, numberOfLines: 1, color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 11 }}
        >
          {view().current}
        </Text>
      </View>
    </View>
  );
}

export function MultiSearchOverlay() {
  const query = signal("");
  const mode = signal<"name" | "content" | "dupes">("name");
  const scopeKind = signal<"current" | "all_drives" | "drive" | "custom">("current");
  const selectedDrive = signal("");
  const customRoot = signal("");
  const extFilter = signal("");
  const sizePreset = signal<"any" | "gt1m" | "lt100k" | "gt10m">("any");
  const modifiedPreset = signal<"any" | "1" | "7" | "30">("any");
  const useRegex = signal(false);
  const caseSensitive = signal(false);
  const results = signal<SearchHitDto[]>([]);
  const running = signal(false);
  const hasSearched = signal(false);
  const truncated = signal(false);
  const activeTaskId = signal<string | null>(null);
  const selectedIdx = signal(0);
  let debounceTimer: number | undefined;

  const clearDebounce = () => {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
  };

  const resolveRoots = (): string[] => {
    const sk = scopeKind();
    if (sk === "all_drives") {
      const list = drives()
        .map((d) => d.path)
        .filter((p) => detectProvider(p) === "local");
      return list.length > 0 ? list : [currentPath(activePaneState())];
    }
    if (sk === "drive") {
      const d = selectedDrive() || drives()[0]?.path || currentPath(activePaneState());
      return [d];
    }
    if (sk === "custom" && customRoot().trim()) {
      return [customRoot().trim()];
    }
    return [currentPath(activePaneState())];
  };

  const parseGuidedQuery = (raw: string) => {
    let cleanQ = raw.trim();
    let forcedContent = mode() === "content";
    const exts: string[] = extFilter()
      .split(/[;,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    let minBytes: number | undefined =
      sizePreset() === "gt1m"
        ? 1024 * 1024
        : sizePreset() === "gt10m"
          ? 10 * 1024 * 1024
          : undefined;
    let maxBytes: number | undefined =
      sizePreset() === "lt100k" ? 100 * 1024 : undefined;
    let modDays: number | undefined =
      modifiedPreset() === "any" ? undefined : parseInt(modifiedPreset(), 10);

    // Parse inline plain-language condition tokens: contains:, ext:, size>, size<, modified:
    const remaining: string[] = [];
    for (const tok of cleanQ.split(/\s+/)) {
      const low = tok.toLowerCase();
      if (low.startsWith("contains:")) {
        forcedContent = true;
        const val = tok.slice(9).trim();
        if (val) remaining.push(val);
      } else if (low.startsWith("ext:")) {
        for (const e of tok.slice(4).split(/[,;]/)) {
          if (e.trim()) exts.push(e.trim());
        }
      } else if (low.startsWith("size>")) {
        const m = low.slice(5).match(/^([\d.]+)\s*(b|kb|k|mb|m|gb|g)?$/);
        if (m) {
          const n = parseFloat(m[1]);
          const u = m[2] ?? "b";
          const mul = u.startsWith("g") ? 1024 ** 3 : u.startsWith("m") ? 1024 ** 2 : u.startsWith("k") ? 1024 : 1;
          minBytes = Math.round(n * mul);
        }
      } else if (low.startsWith("size<")) {
        const m = low.slice(5).match(/^([\d.]+)\s*(b|kb|k|mb|m|gb|g)?$/);
        if (m) {
          const n = parseFloat(m[1]);
          const u = m[2] ?? "b";
          const mul = u.startsWith("g") ? 1024 ** 3 : u.startsWith("m") ? 1024 ** 2 : u.startsWith("k") ? 1024 : 1;
          maxBytes = Math.round(n * mul);
        }
      } else if (low.startsWith("modified:")) {
        const d = parseInt(low.slice(9).replace(/d$/, ""), 10);
        if (!Number.isNaN(d) && d > 0) modDays = d;
      } else if (tok) {
        remaining.push(tok);
      }
    }
    cleanQ = remaining.join(" ");
    return { cleanQ, forcedContent, exts, minBytes, maxBytes, modDays };
  };

  const cancelRunningSearch = () => {
    clearDebounce();
    const tid = activeTaskId();
    if (tid && backendLive()) {
      backend.cancelTask(tid).catch(() => {});
    }
    running.set(false);
    activeTaskId.set(null);
  };

  const executeSearch = (saveHistory = true) => {
    clearDebounce();
    const prevTid = activeTaskId();
    if (prevTid && backendLive()) {
      backend.cancelTask(prevTid).catch(() => {});
    }
    const roots = resolveRoots();
    const parsed = parseGuidedQuery(query());
    const activeMode = parsed.forcedContent ? "content" : mode();
    if (saveHistory && query().trim()) {
      recordSearchHistory(query().trim(), activeMode, roots[0] ?? "");
    }
    hasSearched.set(true);
    selectedIdx.set(0);

    if (backendLive() && roots.some((r) => detectProvider(r) === "local")) {
      const tid = `multi-search-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      activeTaskId.set(tid);
      running.set(true);
      truncated.set(false);
      const prom =
        activeMode === "dupes"
          ? backend
              .findDuplicates({
                root: roots[0],
                byName: false,
                bySize: true,
                byContent: true,
                taskId: tid,
              })
              .then((res) => ({ hits: res.hits, truncated: false }))
          : backend.runSearch({
              roots,
              query: parsed.cleanQ || "*",
              searchContent: activeMode === "content",
              useRegex: useRegex(),
              caseSensitive: caseSensitive(),
              extensions: parsed.exts,
              minSizeBytes: parsed.minBytes,
              maxSizeBytes: parsed.maxBytes,
              modifiedWithinDays: parsed.modDays,
              maxHits: 300,
              taskId: tid,
            });
      const t0 = Date.now();
      prom
        .then((res) => {
          if (activeTaskId() !== tid) return;
          if (activeMode === "name") {
            const meta = res as { elapsedMs?: number; source?: "index" | "walk" };
            recordSearchLatency(meta.elapsedMs ?? Date.now() - t0, meta.source ?? "walk");
            if (meta.source === "index") refreshSearchIndexStatus().catch(() => {});
          }
          results.set(res.hits);
          truncated.set(Boolean(res.truncated));
        })
        .catch((err) => {
          if (activeTaskId() !== tid) return;
          pushToast(t("Search failed"), err.message, "danger");
        })
        .finally(() => {
          if (activeTaskId() === tid) {
            running.set(false);
            activeTaskId.set(null);
          }
        });
      return;
    }

    // Offline / headless mock search matching real Rust multi-word & Unicode filters
    const mockT0 = Date.now();
    const qNorm = caseSensitive() ? parsed.cleanQ : parsed.cleanQ.toLowerCase();
    const qTokens = qNorm.split(/\s+/).filter(Boolean);
    const cleanExts = parsed.exts.map((e) => e.replace(/^\*?\./, "").toLowerCase());
    const out: SearchHitDto[] = [];
    for (const [dirPath, entries] of Object.entries(dirs())) {
      for (const e of entries) {
        if (cleanExts.length > 0) {
          const ext = e.name.includes(".") ? e.name.split(".").pop()!.toLowerCase() : "";
          if (!cleanExts.includes(ext)) continue;
        }
        if (parsed.minBytes !== undefined && e.sizeBytes < parsed.minBytes) continue;
        if (parsed.maxBytes !== undefined && e.sizeBytes > parsed.maxBytes) continue;
        if (activeMode === "content") {
          const lineMatch = (e.snippet ?? []).find((ln) =>
            caseSensitive() ? ln.includes(qNorm) : ln.toLowerCase().includes(qNorm),
          );
          if (!qNorm || lineMatch) {
            out.push({
              name: e.name,
              path: joinPath(dirPath, e.name),
              dirPath,
              isDir: e.kind === "folder",
              sizeBytes: e.sizeBytes,
              sizeLabel: e.sizeLabel,
              typeLabel: e.type,
              modified: e.modified,
              line: lineMatch ? `L1: ${lineMatch}` : undefined,
            });
          }
        } else {
          const hay = caseSensitive() ? e.name : e.name.toLowerCase();
          const nameMatched =
            !qNorm ||
            qNorm === "*" ||
            (qTokens.length <= 1
              ? hay.includes(qNorm)
              : qTokens.every((tok) => hay.includes(tok)));
          if (nameMatched) {
            out.push({
              name: e.name,
              path: joinPath(dirPath, e.name),
              dirPath,
              isDir: e.kind === "folder",
              sizeBytes: e.sizeBytes,
              sizeLabel: e.sizeLabel,
              typeLabel: e.type,
              modified: e.modified,
            });
          }
        }
      }
    }
    results.set(out.slice(0, 120));
    truncated.set(false);
    if (activeMode === "name") {
      // MockFs stands in for the in-memory name index (decision 0061 parity).
      recordSearchLatency(Date.now() - mockT0, "index");
    }
  };

  const scheduleAutoSearch = (rawVal: string) => {
    clearDebounce();
    const trimmed = rawVal.trim();
    if (trimmed.length < 2 || useRegex() || mode() === "dupes") {
      return;
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      if (searchPopupOpen() && query().trim().length >= 2) {
        executeSearch(false);
      }
    }, 220);
  };

  const openHit = (hit: SearchHitDto) => {
    searchPopupOpen.set(false);
    if (hit.isDir) {
      void navigatePane(activePaneId(), hit.path);
    } else if (backendLive()) {
      backend.shellOpen(hit.path).catch(() => {
        void revealEntryInPane(activePaneId(), hit.dirPath, hit.name);
      });
    } else {
      void revealEntryInPane(activePaneId(), hit.dirPath, hit.name);
    }
  };

  const jumpToHit = (hit: SearchHitDto) => {
    searchPopupOpen.set(false);
    void revealEntryInPane(activePaneId(), hit.dirPath, hit.name);
  };

  const revealHit = (hit: SearchHitDto) => {
    if (backendLive()) {
      backend.shellReveal(hit.path).catch(() => {});
    } else {
      pushToast(t("Reveal in Explorer"), hit.path, "info");
    }
  };

  return (
    <CenteredDialog
      open={() => searchPopupOpen()}
      onClose={() => {
        cancelRunningSearch();
        searchPopupOpen.set(false);
      }}
      width={860}
      height={620}
      bg={() => tokens().bg}
    >
      <View style={{ flex: 1, flexDirection: "column" }}>
        {/* Header Bar */}
        <View
          style={{
            height: 44,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 16,
            paddingRight: 10,
            gap: 10,
            backgroundColor: tokens().chrome,
            borderBottomWidth: 1,
            borderColor: tokens().border,
            flexShrink: 0,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <SvgIcon name="search" size={16} color={tokens().accent} />
            <Text
              style={{
                color: tokens().text,
                fontFamily: activeSansFont(),
                fontSize: uiFs(14),
                fontWeight: 700,
                textAlignVertical: "center",
              }}
            >
              {t("Multi-Function Search")}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {(
              [
                { id: "name", label: t("Names") },
                { id: "content", label: t("Content") },
                { id: "dupes", label: t("Duplicate Files") },
              ] as const
            ).map((tab) => {
              const active = () => mode() === tab.id;
              return (
                <View
                  onPress={() => mode.set(tab.id)}
                  role="button"
                  tooltip={tip(tf("Search mode: {name}", { name: tab.label }))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    height: 24,
                    borderRadius: uiRadius(5),
                    paddingLeft: 9,
                    paddingRight: 9,
                    backgroundColor: active() ? tokens().sel : tokens().raised,
                    borderWidth: 1,
                    borderColor: active() ? tokens().accent : tokens().borderStrong,
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <Text
                    style={{
                      color: active() ? tokens().accent : tokens().text,
                      fontFamily: activeSansFont(),
                      fontSize: 11,
                      fontWeight: active() ? 700 : 400,
                      textAlignVertical: "center",
                    }}
                  >
                    {tab.label}
                  </Text>
                </View>
              );
            })}
          </View>
          <View
            onPress={() => {
              cancelRunningSearch();
              searchPopupOpen.set(false);
            }}
            role="button"
            tooltip={tip(t("Close Search (Esc)"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              width: 28,
              height: 28,
              borderRadius: uiRadius(5),
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <SvgIcon name="winClose" size={15} color={tokens().iconFg} />
          </View>
        </View>

        {/* Main Query Input + Run/Cancel */}
        <View
          style={{
            paddingLeft: 16,
            paddingRight: 16,
            paddingTop: 10,
            paddingBottom: 10,
            gap: 8,
            backgroundColor: tokens().surface,
            borderBottomWidth: 1,
            borderColor: tokens().border,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View
              style={{
                flex: 1,
                height: 34,
                borderRadius: uiRadius(5),
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingLeft: 10,
                paddingRight: 10,
                backgroundColor: tokens().bg,
                borderWidth: 1,
                borderColor: tokens().accent,
              }}
            >
              <SvgIcon name="search" size={15} color={tokens().accent} />
              <Input
                testID="multi-search-input"
                value={query()}
                autoFocus
                placeholder={t("Search names or use contains:text ext:rs,ts size>1mb modified:7d...")}
                onChange={(e) => {
                  query.set(e.value);
                  scheduleAutoSearch(e.value);
                }}
                onSubmit={() => executeSearch(true)}
                style={{
                  flex: 1,
                  height: 26,
                  color: tokens().text,
                  placeholderColor: tokens().faint,
                  caretColor: tokens().accent,
                  fontFamily: activeSansFont(),
                  fontSize: 12,
                  backgroundColor: "transparent",
                }}
              />
            </View>
            <If
              when={running()}
              else={
                <ActionBtn
                  primary
                  label={t("Search")}
                  tooltip={t("Run search across selected scope (Enter)")}
                  onPress={() => executeSearch(true)}
                />
              }
            >
              <ActionBtn
                label={t("Cancel Search")}
                tooltip={t("Stop running search")}
                onPress={cancelRunningSearch}
              />
            </If>
            <ActionBtn
              label={t("Feed to Pane")}
              tooltip={t("Open results inside active pane as search:// view")}
              disabled={() => results().length === 0}
              onPress={() => {
                openSearchHitsInPane(query() || mode(), results());
                searchPopupOpen.set(false);
              }}
            />
          </View>

          {/* Live progress while a bridge search runs (ADR 0066): bar + counters + current path */}
          <If when={running()}>
            <SearchProgressStrip
              progress={() => {
                const p = searchProgress();
                return p && p.taskId === activeTaskId() ? p : null;
              }}
            />
          </If>

          {/* Guided Filter Builder Row 1: Scope + Extension + Flags */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 700 }}>
              {t("Scope:")}
            </Text>
            {(
              [
                { id: "current", label: t("Current Folder") },
                { id: "all_drives", label: t("All Drives") },
                { id: "drive", label: t("Drive") },
                { id: "custom", label: t("Custom Root") },
              ] as const
            ).map((sc) => (
              <View
                onPress={() => scopeKind.set(sc.id)}
                role="button"
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={{
                  height: 22,
                  borderRadius: uiRadius(5),
                  paddingLeft: 7,
                  paddingRight: 7,
                  backgroundColor: scopeKind() === sc.id ? tokens().sel : tokens().raised,
                  borderWidth: 1,
                  borderColor: scopeKind() === sc.id ? tokens().accent : tokens().borderStrong,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <Text
                  style={{
                    color: scopeKind() === sc.id ? tokens().accent : tokens().text,
                    fontSize: 11,
                    fontWeight: scopeKind() === sc.id ? 700 : 400,
                    textAlignVertical: "center",
                  }}
                >
                  {sc.label}
                </Text>
              </View>
            ))}

            <If when={scopeKind() === "drive"}>
              <Each of={drives()} key={(d) => d.id}>
                {(drv) => (
                  <View
                    onPress={() => selectedDrive.set(drv().path)}
                    role="button"
                    style={{
                      height: 22,
                      borderRadius: uiRadius(5),
                      paddingLeft: 6,
                      paddingRight: 6,
                      backgroundColor:
                        (selectedDrive() || drives()[0]?.path) === drv().path
                          ? tokens().accentSoft
                          : tokens().bg,
                      borderWidth: 1,
                      borderColor: tokens().borderStrong,
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <Text style={{ color: tokens().text, fontFamily: activeMonoFont(), fontSize: 10 }}>
                      {drv().path}
                    </Text>
                  </View>
                )}
              </Each>
            </If>

            <If when={scopeKind() === "custom"}>
              <View
                style={{
                  width: 220,
                  height: 24,
                  borderRadius: uiRadius(5),
                  paddingLeft: 6,
                  paddingRight: 6,
                  backgroundColor: tokens().bg,
                  borderWidth: 1,
                  borderColor: tokens().borderStrong,
                  justifyContent: "center",
                }}
              >
                <Input
                  value={customRoot()}
                  placeholder={t("D:\\Projects")}
                  onChange={(e) => customRoot.set(e.value)}
                  style={{
                    height: 20,
                    color: tokens().text,
                    placeholderColor: tokens().faint,
                    fontFamily: activeMonoFont(),
                    fontSize: 11,
                    backgroundColor: "transparent",
                  }}
                />
              </View>
            </If>

            <View style={{ flex: 1 }} />

            <View
              onPress={() => caseSensitive.update((v) => !v)}
              role="button"
              tooltip={tip(t("Case sensitive matching"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                height: 22,
                borderRadius: uiRadius(5),
                paddingLeft: 7,
                paddingRight: 7,
                backgroundColor: caseSensitive() ? tokens().sel : tokens().raised,
                borderWidth: 1,
                borderColor: caseSensitive() ? tokens().accent : tokens().borderStrong,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <Text
                style={{
                  color: caseSensitive() ? tokens().accent : tokens().text,
                  fontFamily: activeMonoFont(),
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                Aa
              </Text>
            </View>
            <View
              onPress={() => useRegex.update((v) => !v)}
              role="button"
              tooltip={tip(t("Use Regular Expression"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                height: 22,
                borderRadius: uiRadius(5),
                paddingLeft: 7,
                paddingRight: 7,
                backgroundColor: useRegex() ? tokens().sel : tokens().raised,
                borderWidth: 1,
                borderColor: useRegex() ? tokens().accent : tokens().borderStrong,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <Text
                style={{
                  color: useRegex() ? tokens().accent : tokens().text,
                  fontFamily: activeMonoFont(),
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                .*
              </Text>
            </View>
          </View>

          {/* Guided Filter Builder Row 2: Ext + Size + Modified */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 700 }}>{t("Ext:")}</Text>
            <View
              style={{
                width: 132,
                height: 24,
                borderRadius: uiRadius(5),
                paddingLeft: 6,
                paddingRight: 6,
                backgroundColor: tokens().bg,
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                justifyContent: "center",
              }}
            >
              <Input
                value={extFilter()}
                placeholder={t("*.rs;*.ts;*.md")}
                onChange={(e) => extFilter.set(e.value)}
                onSubmit={() => executeSearch()}
                style={{
                  height: 20,
                  color: tokens().text,
                  placeholderColor: tokens().faint,
                  fontFamily: activeMonoFont(),
                  fontSize: 11,
                  backgroundColor: "transparent",
                }}
              />
            </View>

            <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 700 }}>{t("Size:")}</Text>
            {(
              [
                { id: "any", label: t("Any") },
                { id: "lt100k", label: "< 100 KB" },
                { id: "gt1m", label: "> 1 MB" },
                { id: "gt10m", label: "> 10 MB" },
              ] as const
            ).map((sz) => (
              <View
                onPress={() => sizePreset.set(sz.id)}
                role="button"
                style={{
                  height: 22,
                  borderRadius: uiRadius(5),
                  paddingLeft: 6,
                  paddingRight: 6,
                  backgroundColor: sizePreset() === sz.id ? tokens().sel : tokens().raised,
                  borderWidth: 1,
                  borderColor: sizePreset() === sz.id ? tokens().accent : tokens().borderStrong,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <Text
                  style={{
                    color: sizePreset() === sz.id ? tokens().accent : tokens().text,
                    fontFamily: activeMonoFont(),
                    fontSize: 10,
                  }}
                >
                  {sz.label}
                </Text>
              </View>
            ))}

            <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 700 }}>{t("Modified:")}</Text>
            {(
              [
                { id: "any", label: t("Any") },
                { id: "1", label: "24h" },
                { id: "7", label: "7d" },
                { id: "30", label: "30d" },
              ] as const
            ).map((md) => (
              <View
                onPress={() => modifiedPreset.set(md.id)}
                role="button"
                style={{
                  height: 22,
                  borderRadius: uiRadius(5),
                  paddingLeft: 6,
                  paddingRight: 6,
                  backgroundColor: modifiedPreset() === md.id ? tokens().sel : tokens().raised,
                  borderWidth: 1,
                  borderColor: modifiedPreset() === md.id ? tokens().accent : tokens().borderStrong,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <Text
                  style={{
                    color: modifiedPreset() === md.id ? tokens().accent : tokens().text,
                    fontFamily: activeMonoFont(),
                    fontSize: 10,
                  }}
                >
                  {md.label}
                </Text>
              </View>
            ))}
          </View>

          {/* Recent Search History Chips (from searches.json) */}
          <If when={searchHistory().length > 0}>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 6,
                paddingTop: 4,
              }}
            >
              <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
                {t("RECENT:")}
              </Text>
              <Each of={searchHistory().slice(0, 8)} key={(h) => `${h.mode}-${h.q.toLowerCase()}`}>
                {(hist, idx) => (
                  <RecentSearchChip
                    idx={idx}
                    item={hist}
                    onRun={() => {
                      query.set(hist().q);
                      mode.set(hist().mode === 1 ? "content" : hist().mode === 2 ? "dupes" : "name");
                      if (hist().scope) {
                        scopeKind.set("custom");
                        customRoot.set(hist().scope);
                      }
                      executeSearch(true);
                    }}
                    onDelete={() => {
                      removeSearchHistory(hist());
                    }}
                  />
                )}
              </Each>
            </View>
          </If>
        </View>

        <SearchIndexStrip />

        {/* Results Table Header */}
        <View
          style={{
            height: 28,
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: 14,
            paddingRight: 14,
            gap: 8,
            backgroundColor: tokens().headerBg,
            borderBottomWidth: 1,
            borderColor: tokens().border,
          }}
        >
          <Text style={{ flex: 1, color: tokens().muted, fontSize: 11, fontWeight: 700 }}>
            {tf("Result ({n}) · {root}", { n: `${results().length}${truncated() ? "+" : ""}`, root: resolveRoots().join(", ") })}
          </Text>
          <Text style={{ width: 84, color: tokens().muted, fontSize: 11, fontWeight: 700, textAlign: "right" }}>
            {t("Size")}
          </Text>
          <Text style={{ width: 96, color: tokens().muted, fontSize: 11, fontWeight: 700, textAlign: "right" }}>
            {t("Modified")}
          </Text>
          <Text style={{ width: 136, color: tokens().muted, fontSize: 11, fontWeight: 700, textAlign: "right" }}>
            {t("Actions")}
          </Text>
        </View>

        {/* Live Results List */}
        <Scroll
          onScroll={() => clearActiveTooltip()}
          onWheel={() => clearActiveTooltip()}
          style={{ flex: 1 }}
          contentStyle={{ padding: 0, gap: 0 }}
        >
          <If
            when={results().length > 0}
            else={
              <View style={{ padding: 36, alignItems: "center", gap: 8 }}>
                <Text style={{ color: tokens().text, fontSize: 13, fontWeight: 600 }}>
                  {running()
                    ? t("Searching...")
                    : hasSearched()
                      ? t("No matching items found")
                      : t("Enter a query or filter condition and press Enter")}
                </Text>
                <Text style={{ color: tokens().muted, fontFamily: activeMonoFont(), fontSize: 11 }}>
                  {t("Supports Names, Content snippets, Duplicates, Regex, ext:, size>, size<, modified:")}
                </Text>
                <If when={!running() && hasSearched() && scopeKind() === "current"}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4 }}>
                    <ActionBtn
                      testID="search-expand-drive"
                      small
                      label={t("Search Current Drive")}
                      tooltip={t("Expand search scope to the current drive")}
                      onPress={() => {
                        const cur = currentPath(activePaneState());
                        const drvMatch = cur.match(/^[A-Za-z]:/);
                        if (drvMatch) {
                          selectedDrive.set(`${drvMatch[0].toUpperCase()}\\`);
                        }
                        scopeKind.set("drive");
                        executeSearch(false);
                      }}
                    />
                    <ActionBtn
                      testID="search-expand-all-drives"
                      small
                      label={t("Search All Drives")}
                      tooltip={t("Expand search scope across all local drives")}
                      onPress={() => {
                        scopeKind.set("all_drives");
                        executeSearch(false);
                      }}
                    />
                  </View>
                </If>
              </View>
            }
          >
            <Each of={results()} key={(h, idx) => `${idx}-${h.path}`}>
              {(hit, idx) => (
                <View
                  onPress={() => {
                    selectedIdx.set(idx());
                    openHit(hit());
                  }}
                  role="button"
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    minHeight: hit().line ? 46 : 34,
                    flexDirection: "row",
                    alignItems: "center",
                    paddingLeft: 14,
                    paddingRight: 14,
                    paddingTop: 5,
                    paddingBottom: 5,
                    gap: 8,
                    backgroundColor: selectedIdx() === idx() ? tokens().selInactive : tokens().bg,
                    borderBottomWidth: 1,
                    borderColor: tokens().gridLine,
                    cursor: "pointer",
                  }}
                >
                  <ShellIcon
                    path={hit().path}
                    isDir={hit().isDir}
                    size={16}
                    fallbackIcon={hit().isDir ? "folderFill" : "fileText"}
                    fallbackColor={hit().isDir ? tokens().folder : tokens().iconFg}
                  />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text
                      style={{
                        numberOfLines: 1,
                        color: tokens().text,
                        fontFamily: activeSansFont(),
                        fontSize: 12,
                        fontWeight: 400,
                      }}
                    >
                      {hit().name}
                    </Text>
                    <Text
                      style={{
                        numberOfLines: 1,
                        color: tokens().muted,
                        fontFamily: activeMonoFont(),
                        fontSize: 10,
                      }}
                    >
                      {hit().line ? `${hit().line} · ${hit().dirPath}` : hit().dirPath}
                    </Text>
                  </View>
                  <Text
                    style={{
                      width: 84,
                      color: tokens().muted,
                      fontFamily: activeMonoFont(),
                      fontSize: 11,
                      textAlign: "right",
                    }}
                  >
                    {hit().sizeLabel}
                  </Text>
                  <Text
                    style={{
                      width: 96,
                      numberOfLines: 1,
                      color: tokens().muted,
                      fontFamily: activeMonoFont(),
                      fontSize: 10,
                      textAlign: "right",
                    }}
                  >
                    {hit().modified ?? "—"}
                  </Text>
                  <View style={{ width: 136, flexDirection: "row", justifyContent: "flex-end", gap: 4 }}>
                    <ActionBtn
                      small
                      label={t("Jump")}
                      tooltip={t("Jump to file in active pane")}
                      onPress={() => jumpToHit(hit())}
                    />
                    <ActionBtn
                      small
                      label={t("Reveal")}
                      tooltip={t("Reveal in Windows Explorer")}
                      onPress={() => revealHit(hit())}
                    />
                  </View>
                </View>
              )}
            </Each>
          </If>
        </Scroll>
      </View>
    </CenteredDialog>
  );
}

export function OwlCompanionOverlay() {
  const pos = () => owlPos();
  const visible = () =>
    (showOwlCompanion() || owlMode() === "leaving") &&
    pos() !== null &&
    owlPose().opacity > 0.01;
  const bubble = () => owlBubble();
  const menuOpen = signal(false);
  const palette = () => owlPaletteFor(tokens());

  const bubbleLayout = () => {
    const p = pos();
    const b = bubble();
    const vp = windowViewport();
    if (!p || !b) return null;
    return computeOwlBubbleLayout(
      p.x,
      p.y,
      vp.width,
      vp.height,
      b.say,
      Boolean(b.detail),
    );
  };

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        pointerEvents: "box-none",
      }}
    >
      {/* Interactive Owl Companion anchored at exact (fx - 46/2, fy - 29 * 0.977) */}
      <If when={visible()}>
        <View
          style={{
            position: "absolute",
            left: Math.round(pos()!.x - OWL_W / 2),
            top: Math.round(pos()!.y - OWL_H * OWL_FOOT),
            width: OWL_W,
            height: OWL_H,
          }}
        >
          {/* Right-click: pet, tricks, plumage, perch, nap, settings, hide */}
          <ContextMenu
            popupStyle={owlMenuPopupStyle()}
            onOpenChange={(ev) => {
              menuOpen.set(ev.open);
              if (ev.open) setOwlHovered(false);
            }}
            trigger={
              <OwlCompanion
                tokens={() => tokens()}
                pose={() => owlPose()}
                bank={() => owlBank()}
                palette={palette}
                testID="owl-companion"
                accessibilityLabel={t("Owl Companion")}
                accessibilityValue={() => t(OWL_EMOTION_LABEL[owlEmotion()])}
                onPress={() => clickOwl()}
                onHoverChange={(h) => setOwlHovered(h)}
              />
            }
          >
            <If when={menuOpen()}>
              <OwlMenuItems />
            </If>
          </ContextMenu>
        </View>
      </If>

      {/* Following Speech Bubble (`render_owl_bubble` parity, hover pauses TTL) */}
      <If when={visible() && Boolean(bubble()) && Boolean(bubbleLayout())}>
        <View
          onMouseEnter={() => setOwlBubbleHovered(true)}
          onMouseLeave={() => setOwlBubbleHovered(false)}
          onPress={dismissOwlBubble}
          role="button"
          style={{
            // A quip never blocks a click on what lies beneath it.
            pointerEvents: bubble()!.passive ? "none" : "auto",
            position: "absolute",
            left: bubbleLayout()!.left,
            right: bubbleLayout()!.right,
            top: bubbleLayout()!.top,
            bottom: bubbleLayout()!.bottom,
            minWidth: bubble()!.say ? 0 : 180,
            maxWidth: 300,
            borderRadius: uiRadius(5),
            backgroundColor: tokens().raised,
            borderWidth: 1,
            borderColor: tokens().border,
            boxShadow: "0 10px 28px rgba(0,0,0,0.28)",
            cursor: "pointer",
          }}
        >
          {/* Tail diamond pointing directly at the Owl */}
          <View
            style={{
              position: "absolute",
              left: bubbleLayout()!.rightMode ? undefined : bubbleLayout()!.tailOffset,
              right: bubbleLayout()!.rightMode ? bubbleLayout()!.tailOffset : undefined,
              top: bubbleLayout()!.below ? -5 : undefined,
              bottom: bubbleLayout()!.below ? undefined : -5,
              width: 10,
              height: 10,
              borderRadius: uiRadius(1),
              backgroundColor: tokens().raised,
              borderRightWidth: bubbleLayout()!.below ? 0 : 1,
              borderBottomWidth: bubbleLayout()!.below ? 0 : 1,
              borderLeftWidth: bubbleLayout()!.below ? 1 : 0,
              borderTopWidth: bubbleLayout()!.below ? 1 : 0,
              borderColor: tokens().border,
              transform: [{ rotate: "45deg" }],
              pointerEvents: "none",
            }}
          />
          <View
            style={{
              paddingLeft: bubble()!.say ? 11 : 12,
              paddingRight: bubble()!.say ? 11 : 10,
              paddingTop: bubble()!.say ? 7 : 10,
              paddingBottom: bubble()!.say ? 7 : 10,
              gap: 2,
            }}
          >
            <Text
              style={{
                color: tokens().text,
                fontFamily: activeSansFont(),
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              {bubble()!.title}
            </Text>
            <If when={!bubble()!.say && Boolean(bubble()!.detail)}>
              <Text
                style={{
                  numberOfLines: 2,
                  color: tokens().muted,
                  fontFamily: activeMonoFont(),
                  fontSize: 12,
                }}
              >
                {bubble()!.detail}
              </Text>
            </If>
          </View>
          <If
            when={
              !bubble()!.say &&
              owlBubbleCountdown() &&
              Number.isFinite(bubble()!.leftMs)
            }
          >
            <View
              style={{
                height: 2,
                width: "100%",
                backgroundColor: tokens().gridLine,
              }}
            >
              <View
                style={{
                  height: 2,
                  width: `${Math.max(0, Math.min(100, Math.round(owlBubbleLife() * 100)))}%`,
                  backgroundColor:
                    bubble()!.tone === "danger"
                      ? tokens().danger
                      : bubble()!.tone === "warn"
                        ? tokens().warn
                        : tokens().accent,
                }}
              />
            </View>
          </If>
        </View>
      </If>

      {/* Floating ♪ ✦ ♥ ? ! z marks (drawn last; never take the pointer) */}
      <If when={visible()}>
        <OwlParticleLayer
          headX={() => pos()?.x ?? 0}
          headY={() => (pos()?.y ?? 0) - OWL_H * OWL_FOOT}
          palette={palette}
          beside={() => Boolean(bubble())}
        />
      </If>
    </View>
  );
}

export function ToastLayer() {
  // Action-feedback floating toast popups are intentionally suppressed;
  // operation feedback is written quietly into StatusBar `statusMsg` + activity log.
  return null;
}

/** Floating cursor-following preview pill for in-app file drags (legacy `.dragghost` parity). */
export function FileDragGhostOverlay() {
  const activeDragState = () => {
    const d = fileDrag();
    if (!d || d.outbound || d.names.length === 0) return null;
    return d;
  };
  const ghostPos = () => {
    const d = activeDragState();
    if (!d) return { left: 0, top: 0 };
    const vp = windowViewport();
    const maxW = Math.max(220, (vp?.width || 1280) - 240);
    const maxH = Math.max(80, (vp?.height || 720) - 44);
    return {
      left: Math.max(8, Math.min(maxW, Math.round(d.x + 16))),
      top: Math.max(8, Math.min(maxH, Math.round(d.y + 16))),
    };
  };
  const targetHint = () => {
    const d = activeDragState();
    if (!d || !d.target) return null;
    const destDir = dropDestination(d.target.paneId, d.target.folderName);
    const entries = dirs()[d.sourceDir] ?? [];
    const sources = d.names.map((n) => {
      const found = entries.find((e) => e.name === n);
      return found ? entryFullPath(d.sourceDir, found) : joinPath(d.sourceDir, n);
    });
    if (dropRefusal(sources, destDir, d.effect === "move")) return null;
    const dest = leafName(destDir) || destDir;
    return tf(
      d.effect === "move" ? "Move {n} item(s) to {dest}" : "Copy {n} item(s) to {dest}",
      { n: d.names.length, dest },
    );
  };
  const previewItems = () => {
    const d = activeDragState();
    if (!d) return [];
    const list = dirs()[d.sourceDir] ?? [];
    return d.names.slice(0, 3).map((name) => {
      const entry = list.find((e) => e.name === name);
      return {
        name,
        kind: (entry?.kind ?? "file") as "folder" | "file",
        extCategory: entry?.extCategory ?? "doc",
        tag: entry?.tag ?? (name.split(".").pop() ?? "FILE").toUpperCase().slice(0, 4),
        fullPath: entry ? entryFullPath(d.sourceDir, entry) : joinPath(d.sourceDir, name),
      };
    });
  };
  const extraCount = () => {
    const d = activeDragState();
    return d && d.names.length > 3 ? d.names.length - 3 : 0;
  };
  const isCopy = () => activeDragState()?.effect === "copy";

  return (
    <If when={activeDragState() !== null}>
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
          testID="file-drag-ghost"
          style={{
            position: "absolute",
            left: ghostPos().left,
            top: ghostPos().top,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingLeft: 6,
            paddingRight: 8,
            paddingTop: 4,
            paddingBottom: 4,
            borderRadius: uiRadius(7),
            borderWidth: 1,
            borderColor: tokens().borderStrong,
            backgroundColor: tokens().raised,
            boxShadow: "0 8px 20px rgba(0,0,0,0.28)",
            pointerEvents: "none",
          }}
        >
          <View
            testID="file-drag-ghost-effect"
            accessibilityValue={{ text: isCopy() ? "copy" : "move" }}
            style={{
              height: 20,
              minWidth: 20,
              paddingLeft: 5,
              paddingRight: 5,
              borderRadius: uiRadius(5),
              backgroundColor: isCopy() ? tokens().accent : tokens().bg,
              borderWidth: 1,
              borderColor: isCopy() ? tokens().accent : tokens().border,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                color: isCopy() ? tokens().accentFg : tokens().text,
                fontFamily: activeSansFont(),
                fontSize: uiFs(11),
                fontWeight: 700,
              }}
            >
              {isCopy() ? "+" : "→"}
            </Text>
          </View>

          <Each of={previewItems()} key={(item) => item.name}>
            {(item) => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  height: 22,
                  maxWidth: 160,
                  paddingLeft: 5,
                  paddingRight: 6,
                  borderRadius: uiRadius(4),
                  borderWidth: 1,
                  borderColor: tokens().border,
                  backgroundColor: tokens().bg,
                }}
              >
                <EntryIcon
                  kind={item().kind}
                  extCategory={item().extCategory}
                  tag={item().tag}
                  fullPath={item().fullPath}
                  size={13}
                  tokens={tokens()}
                />
                <Text
                  style={{
                    numberOfLines: 1,
                    maxWidth: 130,
                    color: tokens().text,
                    fontFamily: activeSansFont(),
                    fontSize: uiFs(11.5),
                    fontWeight: 500,
                  }}
                >
                  {item().name}
                </Text>
              </View>
            )}
          </Each>

          <If when={extraCount() > 0}>
            <View
              style={{
                height: 20,
                paddingLeft: 6,
                paddingRight: 6,
                borderRadius: uiRadius(5),
                backgroundColor: tokens().bg,
                borderWidth: 1,
                borderColor: tokens().border,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  color: tokens().muted,
                  fontFamily: activeSansFont(),
                  fontSize: uiFs(11),
                  fontWeight: 600,
                }}
              >
                {`+${extraCount()}`}
              </Text>
            </View>
          </If>

          <If when={targetHint() !== null}>
            <View
              style={{
                height: 20,
                paddingLeft: 7,
                paddingRight: 7,
                borderRadius: uiRadius(5),
                backgroundColor: isCopy() ? tokens().accent : tokens().sel,
                borderWidth: 1,
                borderColor: tokens().accent,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  numberOfLines: 1,
                  maxWidth: 220,
                  color: isCopy() ? tokens().accentFg : tokens().text,
                  fontFamily: activeSansFont(),
                  fontSize: uiFs(11),
                  fontWeight: 600,
                }}
              >
                {targetHint() ?? ""}
              </Text>
            </View>
          </If>
        </View>
      </Overlay>
    </If>
  );
}
