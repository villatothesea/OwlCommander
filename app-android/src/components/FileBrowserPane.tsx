import { computed, Easing, Image, List, Scroll, Text, Video, View, createAnimatedValue, effect, signal } from "nsh";
import { Collapsible, Input } from "nsh/base";
import { SvgIcon, type IconName } from "../icons";
import { LOCAL_ROOT_URI, buildBreadcrumbs, resolveLocation } from "../mockData";
import {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  formatDisplayName,
  splitHighlightSpans,
} from "../searchEngine";
import {
  actionSheetEntry,
  activePaneSide,
  attachedVolumes,
  browseSearchExpanded,
  clearSelection,
  effectiveViewport,
  getPaneSignal,
  inputTextColors,
  isFoldableExpanded,
  listEntriesForPane,
  markInnerHorizontalTouch,
  navigatePane,
  navigatePaneUp,
  newFolderModal,
  openFileEntryPrimary,
  peers,
  previewEntry,
  requestApkIcon,
  requestSafeEject,
  resetPaneFilters,
  rowMinHeight,
  safGrantModal,
  selectAllInPane,
  showFileExtensions,
  switchPaneToDriveRoot,
  tapOpenMode,
  toggleSelectEntry,
  tokens,
  uiR,
  updatePaneState,
  volumes,
} from "../state";
import { FONT_MONO, formatBytes, formatPercent } from "../theme";
import type { FileEntry, PaneSide, SortKey } from "../types";
import { SearchFilterBar } from "./SearchFilterBar";

const MAX_LIVE_VIDEO_THUMBS = 12;

function isImageEntry(entry: FileEntry): boolean {
  return entry.kind === "file" && (entry.category === "photos" || IMAGE_EXTENSIONS.has(entry.ext.toLowerCase()));
}

function isVideoEntry(entry: FileEntry): boolean {
  return entry.kind === "file" && (entry.category === "videos" || VIDEO_EXTENSIONS.has(entry.ext.toLowerCase()));
}

function formatVideoBadge(entry: FileEntry): string {
  if (entry.durationSec && entry.durationSec > 0) {
    const s = Math.floor(entry.durationSec);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return entry.ext ? entry.ext.toUpperCase() : "VIDEO";
}

function entryIconName(entry: FileEntry): IconName {
  if (entry.kind === "dir") return "folderFill";
  const ext = entry.ext.toLowerCase();
  if (entry.category === "photos" || IMAGE_EXTENSIONS.has(ext)) return "image";
  if (entry.category === "videos" || VIDEO_EXTENSIONS.has(ext)) return "video";
  if (entry.category === "audio" || AUDIO_EXTENSIONS.has(ext)) return "music";
  if (entry.category === "apks" || ext === "apk") return "apk";
  if (entry.category === "archives" || ["zip", "7z", "tar", "rar", "bin"].includes(ext)) return "zip";
  return "fileText";
}

function entryAccentColor(entry: FileEntry, tk: ReturnType<typeof tokens>): string {
  if (entry.kind === "dir") return tk.folder;
  if (entry.category === "photos") return tk.blue;
  if (entry.category === "videos") return tk.rose;
  if (entry.category === "audio") return tk.violet;
  if (entry.category === "apks") return tk.emerald;
  if (entry.category === "archives") return tk.amber;
  return tk.faint;
}

export function FileBrowserPane(props: { side: PaneSide }) {
  const tk = tokens;
  const paneSig = () => getPaneSignal(props.side)();
  const loc = () => resolveLocation(paneSig().currentUri, volumes(), peers());
  const crumbs = () => buildBreadcrumbs(paneSig().currentUri, volumes(), peers());
  const listed = () => listEntriesForPane(paneSig());
  const entries = () => listed().entries;
  const regexError = () => listed().regexError;
  const isActive = () => activePaneSide() === props.side;
  const isGrid = () => paneSig().viewMode === "grid";
  const measuredPaneW = signal(0);
  const gridGap = 6;
  const gridCols = () => {
    if (!isFoldableExpanded()) return 3;
    return measuredPaneW() >= 680 ? 5 : 4;
  };
  const gridTileSize = () => {
    const fallbackW = isFoldableExpanded()
      ? Math.max(360, Math.floor(effectiveViewport().width / 2) - 20)
      : Math.max(300, effectiveViewport().width - 20);
    const innerW = measuredPaneW() > 140 ? measuredPaneW() : fallbackW;
    const cols = gridCols();
    return Math.max(76, Math.floor((innerW - gridGap * (cols - 1)) / cols));
  };
  const selectedUriSet = computed(() => new Set(paneSig().selectedUris));
  const gridRows = computed<FileEntry[][]>(() => {
    if (!isGrid()) return [];
    const list = entries();
    const cols = Math.max(1, gridCols());
    const rows: FileEntry[][] = [];
    for (let i = 0; i < list.length; i += cols) {
      rows.push(list.slice(i, i + cols));
    }
    return rows;
  });
  const liveVideoUris = computed<ReadonlySet<string>>(() => {
    if (!isGrid()) return new Set<string>();
    const set = new Set<string>();
    for (const item of entries()) {
      if (set.size >= MAX_LIVE_VIDEO_THUMBS) break;
      if (isVideoEntry(item) && item.mediaSrc) {
        set.add(item.uri);
      }
    }
    return set;
  });

  const toggleViewMode = () => {
    activePaneSide.set(props.side);
    updatePaneState(props.side, (p) => ({
      ...p,
      viewMode: p.viewMode === "grid" ? "list" : "grid",
    }));
  };

  const activeExternalVol = () => {
    const vid = loc().volumeId;
    if (!vid) return null;
    return volumes().find((v) => v.id === vid && v.attached) ?? null;
  };

  const cycleSort = () => {
    const order: SortKey[] = ["name", "size", "date", "ext"];
    const nextIdx = (order.indexOf(paneSig().sortKey) + 1) % order.length;
    updatePaneState(props.side, (p) => ({ ...p, sortKey: order[nextIdx] }));
  };

  const sortLabel = () => {
    switch (paneSig().sortKey) {
      case "size":
        return "大小";
      case "date":
        return "时间";
      case "ext":
        return "扩展名";
      default:
        return "名称";
    }
  };

  const handleRowPress = (entry: FileEntry) => {
    activePaneSide.set(props.side);
    if (paneSig().multiSelectMode) {
      toggleSelectEntry(props.side, entry.uri);
      return;
    }
    if (tapOpenMode() === "double" && !selectedUriSet().has(entry.uri)) {
      updatePaneState(props.side, (p) => ({ ...p, selectedUris: [entry.uri] }));
      return;
    }
    if (entry.kind === "dir") {
      navigatePane(props.side, entry.uri);
    } else {
      openFileEntryPrimary(entry);
    }
  };

  const handleRowLongPress = (entry: FileEntry) => {
    activePaneSide.set(props.side);
    actionSheetEntry.set({ pane: props.side, entry });
  };

  const hasActivePaneFilters = () =>
    paneSig().filterCategory !== "all" ||
    paneSig().filterExt.trim().length > 0 ||
    paneSig().filterSize !== "any" ||
    paneSig().filterTime !== "any";

  const paneSearchOpen = () =>
    browseSearchExpanded() || paneSig().searchQuery.length > 0 || hasActivePaneFilters();
  const paneSearchOpacity = createAnimatedValue(paneSearchOpen() ? 1 : 0);
  const paneSearchY = createAnimatedValue(paneSearchOpen() ? 0 : -6);

  effect(() => {
    if (paneSearchOpen()) {
      paneSearchOpacity.set(0);
      paneSearchY.set(-6);
      const raf = requestAnimationFrame(() => {
        void paneSearchOpacity.timing(1, { duration: 190, easing: Easing.out(Easing.cubic) });
        void paneSearchY.timing(0, { duration: 200, easing: Easing.out(Easing.cubic) });
      });
      return () => cancelAnimationFrame(raf);
    } else {
      paneSearchOpacity.set(0);
      paneSearchY.set(-6);
    }
  });

  const renderEntryName = (entry: FileEntry) => {
    const display = formatDisplayName(entry, showFileExtensions());
    const q = paneSig().searchQuery.trim();
    if (!q) {
      return (
        <Text
          style={{
            fontSize: 13.5,
            fontWeight: entry.kind === "dir" ? "600" : "500",
            color: tk().text,
            numberOfLines: 1,
          }}
        >
          {display}
        </Text>
      );
    }
    const spans = splitHighlightSpans(
      display,
      q,
      paneSig().filterSmartCase,
      paneSig().filterRegex,
    );
    return (
      <Text style={{ fontSize: 13.5, fontWeight: "500", color: tk().text, numberOfLines: 1 }}>
        <Each of={spans} key={(_, i) => i}>
          {(sp) => (
            <Text
              style={{
                fontSize: 13.5,
                fontWeight: sp().matched ? "700" : "500",
                color: sp().matched ? tk().accent : tk().text,
                backgroundColor: sp().matched ? tk().accentSoft : "transparent",
              }}
            >
              {sp().text}
            </Text>
          )}
        </Each>
      </Text>
    );
  };

  return (
    <View
      testID={`pane-${props.side}`}
      onPressDown={() => activePaneSide.set(props.side)}
      style={{
        flex: 1,
        backgroundColor: tk().bg,
        borderWidth: isFoldableExpanded() ? 1 : 0,
        borderColor: isFoldableExpanded() && isActive() ? tk().accentBorder : tk().border,
        borderRadius: isFoldableExpanded() ? uiR(5) : 0,
        overflow: "hidden",
      }}
    >
      {/* 1. TOP VOLUME TABS (Internal + External Drives + Remote PC) */}
      <View
        testID={`pane-${props.side}-volume-tabs`}
        style={{
          backgroundColor: tk().chrome,
          borderBottomWidth: 1,
          borderBottomColor: tk().border,
          paddingHorizontal: 10,
          paddingVertical: 6,
          gap: 6,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <If when={isFoldableExpanded()}>
            <View
              style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: uiR(4),
                backgroundColor: isActive() ? tk().accentSoft : tk().toolbar,
                borderWidth: 1,
                borderColor: isActive() ? tk().accentBorder : tk().border,
              }}
            >
              <Text
                style={{
                  fontSize: 10.5,
                  fontWeight: "700",
                  color: isActive() ? tk().accent : tk().faint,
                }}
              >
                {props.side === "left" ? "左" : "右"}
              </Text>
            </View>
          </If>

          <Scroll
            horizontal
            scrollbar={false}
            onPressDown={markInnerHorizontalTouch}
            style={{ flex: 1 }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              {/* Internal Storage Tab */}
              <View
                testID={`pane-${props.side}-voltab-local`}
                onPress={() => switchPaneToDriveRoot(props.side, LOCAL_ROOT_URI)}
                style={{
                  minHeight: 32,
                  paddingHorizontal: 10,
                  borderRadius: uiR(5),
                  backgroundColor: loc().scheme === "local" ? tk().raised : "transparent",
                  borderWidth: 1,
                  borderColor: loc().scheme === "local" ? tk().accent : tk().border,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <SvgIcon
                  name="phone"
                  size={13}
                  color={loc().scheme === "local" ? tk().accent : tk().faint}
                />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: loc().scheme === "local" ? "700" : "500",
                    color: loc().scheme === "local" ? tk().text : tk().muted,
                  }}
                >
                  本机存储
                </Text>
              </View>

              {/* External Volume Tabs */}
              <Each of={attachedVolumes()} key={(v) => v.id}>
                {(vol) => {
                  const selected = () => loc().volumeId === vol().id;
                  const needsGrant = () => vol().permissionMode === "needs_grant";
                  const pct = () => formatPercent(vol().usedBytes, vol().totalBytes);
                  return (
                    <View
                      testID={`pane-${props.side}-voltab-${vol().id}`}
                      onPress={() =>
                        needsGrant()
                          ? safGrantModal.set(vol())
                          : switchPaneToDriveRoot(props.side, vol().rootUri)
                      }
                      style={{
                        minHeight: 32,
                        paddingHorizontal: 9,
                        borderRadius: uiR(5),
                        backgroundColor: selected()
                          ? tk().raised
                          : needsGrant()
                            ? tk().warnSoft
                            : "transparent",
                        borderWidth: 1,
                        borderColor: selected()
                          ? tk().ok
                          : needsGrant()
                            ? tk().warnBorder
                            : tk().border,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 5,
                      }}
                    >
                      <SvgIcon
                        name={vol().mediaKind === "SSD" ? "hdd" : vol().mediaKind === "SD" ? "sd" : "usb"}
                        size={13}
                        color={needsGrant() ? tk().warn : tk().ok}
                      />
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: selected() ? "700" : "500",
                          color: needsGrant() ? tk().warn : tk().text,
                        }}
                      >
                        {vol().shortTabLabel}
                      </Text>
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontFamily: FONT_MONO,
                          color: needsGrant() ? tk().warn : tk().faint,
                        }}
                      >
                        {needsGrant() ? "需授权" : `${pct()}%`}
                      </Text>
                    </View>
                  );
                }}
              </Each>

              {/* Remote PC Tabs */}
              <Each of={peers().slice(0, 2)} key={(p) => p.hostId}>
                {(peer) => {
                  const selected = () => loc().peerId === peer().hostId;
                  return (
                    <View
                      testID={`pane-${props.side}-voltab-${peer().hostId}`}
                      onPress={() => switchPaneToDriveRoot(props.side, peer().rootUri)}
                      style={{
                        minHeight: 32,
                        paddingHorizontal: 9,
                        borderRadius: uiR(5),
                        backgroundColor: selected() ? tk().raised : "transparent",
                        borderWidth: 1,
                        borderColor: selected() ? tk().violet : tk().border,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 5,
                      }}
                    >
                      <SvgIcon
                        name={peer().platform === "windows" ? "monitor" : "phone"}
                        size={13}
                        color={selected() ? tk().violet : tk().faint}
                      />
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: selected() ? "700" : "500",
                          color: selected() ? tk().text : tk().muted,
                        }}
                      >
                        {peer().name.split(" ")[0]}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </Scroll>
        </View>

        {/* Active External Volume Info & Safe Eject Bar */}
        <If when={activeExternalVol() !== null}>
          {() => {
            const vol = () => activeExternalVol()!;
            const pct = () => formatPercent(vol().usedBytes, vol().totalBytes);
            return (
              <View
                testID={`pane-${props.side}-ext-banner`}
                style={{
                  backgroundColor: tk().toolbar,
                  borderRadius: uiR(5),
                  borderWidth: 1,
                  borderColor: tk().border,
                  paddingHorizontal: 9,
                  paddingVertical: 6,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().text }}>
                      {vol().vendorModel}
                    </Text>
                    <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tk().faint }}>
                      {vol().fsType}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <View style={{ flex: 1, maxWidth: 120, height: 4, borderRadius: uiR(4), backgroundColor: tk().border, overflow: "hidden" }}>
                      <View style={{ height: 4, width: `${pct()}%`, backgroundColor: tk().ok }} />
                    </View>
                    <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tk().faint }}>
                      {formatBytes(vol().usedBytes)} / {formatBytes(vol().totalBytes)}
                    </Text>
                  </View>
                </View>

                <View
                  testID={`pane-${props.side}-vol-eject-${vol().id}`}
                  onPress={() => requestSafeEject(vol().id)}
                  activeStyle={{ backgroundColor: tk().press }}
                  style={{
                    minHeight: 30,
                    paddingHorizontal: 9,
                    borderRadius: uiR(5),
                    backgroundColor: tk().raised,
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <SvgIcon name="eject" size={12} color={tk().iconFg} />
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().muted }}>弹出</Text>
                </View>
              </View>
            );
          }}
        </If>
      </View>

      {/* 2. BREADCRUMB + TOOLBAR + INLINE FILTER */}
      <View
        style={{
          backgroundColor: tk().toolbar,
          borderBottomWidth: 1,
          borderBottomColor: tk().border,
          paddingHorizontal: 10,
          paddingVertical: 6,
          gap: 6,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <If when={crumbs().length > 1}>
            <View
              testID={`pane-${props.side}-up`}
              onPress={() => navigatePaneUp(props.side)}
              activeStyle={{ backgroundColor: tk().press }}
              style={{
                width: 30,
                height: 30,
                borderRadius: uiR(5),
                backgroundColor: tk().raised,
                borderWidth: 1,
                borderColor: tk().border,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SvgIcon name="chevronLeft" size={15} color={tk().iconFg} />
            </View>
          </If>

          <Scroll
            horizontal
            scrollbar={false}
            onPressDown={markInnerHorizontalTouch}
            style={{ flex: 1 }}
          >
            <View
              testID={`pane-${props.side}-breadcrumbs`}
              style={{ flexDirection: "row", alignItems: "center", gap: 3 }}
            >
              <Each of={crumbs()} key={(c) => c.uri}>
                {(c, idx) => {
                  const isLast = () => idx() === crumbs().length - 1;
                  return (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                      <If when={idx() > 0}>
                        <SvgIcon name="chevronRight" size={11} color={tk().faint} />
                      </If>
                      <View
                        testID={`pane-${props.side}-crumb-${idx()}`}
                        onPress={() => navigatePane(props.side, c().uri)}
                        style={{
                          paddingHorizontal: 7,
                          paddingVertical: 4,
                          borderRadius: uiR(5),
                          backgroundColor: isLast() ? tk().raised : "transparent",
                          borderWidth: isLast() ? 1 : 0,
                          borderColor: tk().border,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: isLast() ? "600" : "500",
                            color: isLast() ? tk().text : tk().faint,
                          }}
                        >
                          {c().label}
                        </Text>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          </Scroll>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View
              testID={`pane-${props.side}-viewmode`}
              onPress={toggleViewMode}
              activeStyle={{ backgroundColor: tk().press }}
              style={{
                width: 30,
                height: 30,
                borderRadius: uiR(5),
                backgroundColor: isGrid() ? tk().accentSoft : tk().raised,
                borderWidth: 1,
                borderColor: isGrid() ? tk().accentBorder : tk().border,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SvgIcon
                name={isGrid() ? "list" : "grid"}
                size={14}
                color={isGrid() ? tk().accent : tk().iconFg}
              />
            </View>
            <View
              testID={`pane-${props.side}-sort`}
              onPress={cycleSort}
              activeStyle={{ backgroundColor: tk().press }}
              style={{
                minHeight: 30,
                paddingHorizontal: 7,
                borderRadius: uiR(5),
                backgroundColor: tk().raised,
                borderWidth: 1,
                borderColor: tk().border,
                flexDirection: "row",
                alignItems: "center",
                gap: 3,
              }}
            >
              <SvgIcon name="sort" size={13} color={tk().iconFg} />
              <Text style={{ fontSize: 11, fontWeight: "600", color: tk().muted }}>{sortLabel()}</Text>
            </View>
            <If when={loc().capabilities.canWrite}>
              <View
                testID={`pane-${props.side}-mkdir`}
                onPress={() =>
                  newFolderModal.set({
                    pane: props.side,
                    parentUri: paneSig().currentUri,
                    draft: "",
                  })
                }
                activeStyle={{ backgroundColor: tk().press }}
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: uiR(5),
                  backgroundColor: tk().raised,
                  borderWidth: 1,
                  borderColor: tk().border,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <SvgIcon name="newFolder" size={14} color={tk().iconFg} />
              </View>
            </If>
            <View
              testID={`pane-${props.side}-multiselect`}
              onPress={() =>
                paneSig().multiSelectMode
                  ? clearSelection(props.side)
                  : selectAllInPane(props.side)
              }
              activeStyle={{ backgroundColor: tk().press }}
              style={{
                width: 30,
                height: 30,
                borderRadius: uiR(5),
                backgroundColor: paneSig().multiSelectMode ? tk().accentSoft : tk().raised,
                borderWidth: 1,
                borderColor: paneSig().multiSelectMode ? tk().accentBorder : tk().border,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SvgIcon
                name="check"
                size={14}
                color={paneSig().multiSelectMode ? tk().accent : tk().iconFg}
              />
            </View>
          </View>
        </View>

        {/* Collapsible Inline Filter Bar with smooth native spring reveal */}
        <Collapsible
          open={paneSearchOpen()}
          reveal
          content={
            <View
              style={{
                gap: 6,
                paddingTop: 4,
                opacity: paneSearchOpacity,
                transform: [{ translateY: paneSearchY }],
              }}
            >
              <View
                testID={`pane-${props.side}-search-bar`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(5),
                  paddingHorizontal: 8,
                  minHeight: 34,
                  borderWidth: 1,
                  borderColor: regexError() ? tk().danger : tk().border,
                }}
              >
            <SvgIcon name="search" size={13} color={tk().faint} />
            <Input
              testID={`pane-${props.side}-search`}
              value={paneSig().searchQuery}
              onChange={(e) =>
                updatePaneState(props.side, (p) => ({ ...p, searchQuery: e.value }))
              }
              placeholder={`筛选 ${loc().displayName}…`}
              style={{
                flex: 1,
                fontSize: 12.5,
                ...inputTextColors(),
                backgroundColor: "transparent",
                borderWidth: 0,
                paddingVertical: 4,
              }}
            />
            <If when={paneSig().searchQuery.length > 0 || hasActivePaneFilters()}>
              <View
                testID={`pane-${props.side}-search-clear`}
                onPress={() => {
                  updatePaneState(props.side, (p) => ({ ...p, searchQuery: "" }));
                  resetPaneFilters(props.side);
                }}
                style={{ padding: 3 }}
              >
                <SvgIcon name="close" size={12} color={tk().faint} />
              </View>
            </If>
            <View
              testID={`pane-${props.side}-filter-toggle`}
              onPress={() =>
                updatePaneState(props.side, (p) => ({
                  ...p,
                  filterBarExpanded: !p.filterBarExpanded,
                }))
              }
              style={{
                paddingHorizontal: 5,
                paddingVertical: 2,
                borderRadius: uiR(4),
                backgroundColor:
                  paneSig().filterBarExpanded || hasActivePaneFilters()
                    ? tk().accentSoft
                    : tk().surface,
                borderWidth: 1,
                borderColor:
                  paneSig().filterBarExpanded || hasActivePaneFilters()
                    ? tk().accentBorder
                    : tk().border,
              }}
            >
              <Text
                style={{
                  fontSize: 10.5,
                  fontWeight: "600",
                  color:
                    paneSig().filterBarExpanded || hasActivePaneFilters() ? tk().accent : tk().faint,
                }}
              >
                筛选
              </Text>
            </View>
            <View
              testID={`pane-${props.side}-smartcase`}
              onPress={() =>
                updatePaneState(props.side, (p) => ({
                  ...p,
                  filterSmartCase: !p.filterSmartCase,
                }))
              }
              style={{
                paddingHorizontal: 5,
                paddingVertical: 2,
                borderRadius: uiR(4),
                backgroundColor: paneSig().filterSmartCase ? tk().accentSoft : tk().surface,
                borderWidth: 1,
                borderColor: paneSig().filterSmartCase ? tk().accentBorder : tk().border,
              }}
            >
              <Text
                style={{
                  fontSize: 10.5,
                  fontFamily: FONT_MONO,
                  fontWeight: "600",
                  color: paneSig().filterSmartCase ? tk().accent : tk().faint,
                }}
              >
                Aa
              </Text>
            </View>
            <View
              testID={`pane-${props.side}-regex`}
              onPress={() =>
                updatePaneState(props.side, (p) => ({
                  ...p,
                  filterRegex: !p.filterRegex,
                }))
              }
              style={{
                paddingHorizontal: 5,
                paddingVertical: 2,
                borderRadius: uiR(4),
                backgroundColor: paneSig().filterRegex ? tk().accentSoft : tk().surface,
                borderWidth: 1,
                borderColor: paneSig().filterRegex ? tk().accentBorder : tk().border,
              }}
            >
              <Text
                style={{
                  fontSize: 10.5,
                  fontFamily: FONT_MONO,
                  fontWeight: "600",
                  color: paneSig().filterRegex ? tk().accent : tk().faint,
                }}
              >
                .*
              </Text>
            </View>
            <View
              testID={`pane-${props.side}-search-close`}
              role="button"
              accessibilityLabel="收起搜索"
              onPress={() => {
                updatePaneState(props.side, (p) => ({ ...p, searchQuery: "", filterBarExpanded: false }));
                resetPaneFilters(props.side);
                browseSearchExpanded.set(false);
              }}
              style={{ paddingHorizontal: 4, paddingVertical: 2 }}
            >
              <Text style={{ fontSize: 11, fontWeight: "600", color: tk().muted }}>取消</Text>
            </View>
          </View>

          <If when={paneSig().filterBarExpanded || hasActivePaneFilters()}>
            <SearchFilterBar
              prefix={`pane-${props.side}`}
              category={() => paneSig().filterCategory}
              onCategory={(next) =>
                updatePaneState(props.side, (p) => ({ ...p, filterCategory: next }))
              }
              ext={() => paneSig().filterExt}
              onExt={(next) => updatePaneState(props.side, (p) => ({ ...p, filterExt: next }))}
              sizeFilter={() => paneSig().filterSize}
              onSizeFilter={(next) =>
                updatePaneState(props.side, (p) => ({ ...p, filterSize: next }))
              }
              timeFilter={() => paneSig().filterTime}
              onTimeFilter={(next) =>
                updatePaneState(props.side, (p) => ({ ...p, filterTime: next }))
              }
              onReset={() => resetPaneFilters(props.side)}
            />
          </If>
            </View>
          }
        />
      </View>

      {/* 3. CRISP PC-STYLE VIRTUALIZED FILE LIST OR ROW-CHUNKED THUMBNAIL GRID */}
      <View
        onLayout={(e) => {
          const w = Math.round(e.bounds.size.width) - 20;
          if (w > 140 && w !== measuredPaneW()) measuredPaneW.set(w);
        }}
        style={{ flex: 1, minHeight: 0 }}
      >
        <If
          when={entries().length > 0}
          else={
            <View testID={`pane-${props.side}-scroll`} style={{ flex: 1, padding: 28, alignItems: "center", gap: 6 }}>
              <SvgIcon name="folder" size={24} color={tk().faint} />
              <Text style={{ fontSize: 13, fontWeight: "600", color: tk().muted }}>
                {regexError() ? `正则错误：${regexError()}` : "空文件夹"}
              </Text>
            </View>
          }
        >
          <If
            when={isGrid()}
            else={
              <List
                testID={`pane-${props.side}-scroll`}
                each={entries()}
                keyExtractor={(e) => e.uri}
                estimatedItemSize={rowMinHeight()}
                style={{ flex: 1, minHeight: 0 }}
                contentStyle={{ paddingBottom: 24, gap: 0 }}
              >
                {(entry) => {
                  const selected = () => selectedUriSet().has(entry().uri);
                  const accent = () => entryAccentColor(entry(), tk());
                  return (
                    <View
                      style={{
                        minHeight: rowMinHeight(),
                        paddingHorizontal: 10,
                        paddingVertical: rowMinHeight() <= 50 ? 5 : 7,
                        backgroundColor: selected() ? tk().sel : tk().bg,
                        borderBottomWidth: 1,
                        borderBottomColor: tk().gridLine,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      {/* Leading Icon / Selection Checkbox */}
                      <View
                        testID={`pane-${props.side}-check-${entry().name}`}
                        onPress={() => toggleSelectEntry(props.side, entry().uri)}
                        activeStyle={{ opacity: 0.78 }}
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: uiR(5),
                          backgroundColor: selected() ? tk().accent : tk().surface,
                          borderWidth: 1,
                          borderColor: selected() ? tk().accent : tk().border,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <If
                          when={selected()}
                          else={(() => {
                            const apkInfo = () => requestApkIcon(entry());
                            return (
                              <If
                                when={Boolean(apkInfo()?.uri)}
                                else={<SvgIcon name={entryIconName(entry())} size={18} color={accent()} />}
                              >
                                <Image
                                  src={apkInfo()!.uri!}
                                  style={{ width: 24, height: 24, borderRadius: 5, objectFit: "cover" }}
                                />
                              </If>
                            );
                          })()}
                        >
                          <SvgIcon name="check" size={16} color={tk().accentFg} />
                        </If>
                      </View>

                      {/* Primary Name + Metadata (Long-Press or Right-Click opens Action Menu) */}
                      <View
                        testID={`pane-${props.side}-row-${entry().name}`}
                        onPress={() => handleRowPress(entry())}
                        onLongPress={() => handleRowLongPress(entry())}
                        onContextMenu={() => handleRowLongPress(entry())}
                        activeStyle={{ opacity: 0.78 }}
                        style={{ flex: 1, gap: 2, paddingVertical: 2 }}
                      >
                        {renderEntryName(entry())}
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Text
                            style={{
                              fontSize: 11,
                              fontFamily: entry().kind === "file" ? FONT_MONO : undefined,
                              color: tk().faint,
                            }}
                          >
                            {entry().kind === "dir"
                              ? `${entry().itemCount ?? 0} 项`
                              : formatBytes(entry().size)}
                          </Text>
                          <Text style={{ fontSize: 11, color: tk().faint }}>·</Text>
                          <Text style={{ fontSize: 11, color: tk().faint }}>
                            {entry().modifiedAt}
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                }}
              </List>
            }
          >
            <View testID={`pane-${props.side}-grid`} style={{ flex: 1, minHeight: 0 }}>
              <List
                testID={`pane-${props.side}-scroll`}
                each={gridRows()}
                keyExtractor={(_row, idx) => String(idx)}
                estimatedItemSize={gridTileSize() + gridGap}
                style={{ flex: 1, minHeight: 0 }}
                contentStyle={{ padding: 10, gap: gridGap, paddingBottom: 24 }}
              >
                {(row) => (
                  <View style={{ flexDirection: "row", gap: gridGap }}>
                    <Each of={row()} key={(_, idx) => idx}>
                      {(entry) => {
                        const selected = () => selectedUriSet().has(entry().uri);
                        const accent = () => entryAccentColor(entry(), tk());
                        const isImg = () => isImageEntry(entry());
                        const isVid = () => isVideoEntry(entry());
                        const isMedia = () => isImg() || isVid();
                        const showLiveVid = () =>
                          isVid() && Boolean(entry().mediaSrc) && liveVideoUris().has(entry().uri);
                        const showCheckCircle = () => paneSig().multiSelectMode || selected();
                        return (
                          <View
                            testID={`pane-${props.side}-tile-${entry().name}`}
                            onPress={() => handleRowPress(entry())}
                            onLongPress={() => handleRowLongPress(entry())}
                            onContextMenu={() => handleRowLongPress(entry())}
                            activeStyle={{ opacity: 0.82 }}
                            style={{
                              width: gridTileSize(),
                              height: gridTileSize(),
                              borderRadius: uiR(5),
                              backgroundColor: selected()
                                ? tk().sel
                                : isMedia()
                                  ? "#11141d"
                                  : tk().surface,
                              borderWidth: selected() ? 2 : 1,
                              borderColor: selected() ? tk().accent : tk().border,
                              overflow: "hidden",
                              position: "relative",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <If
                              when={isImg() && Boolean(entry().mediaSrc)}
                              else={
                                <If
                                  when={showLiveVid()}
                                  else={
                                    <View
                                      style={{
                                        flex: 1,
                                        width: "100%",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        paddingHorizontal: 6,
                                        paddingBottom: 18,
                                        gap: 4,
                                      }}
                                    >
                                      <If when={!isVid()}>
                                        {(() => {
                                          const apkInfo = () => requestApkIcon(entry());
                                          return (
                                            <If
                                              when={Boolean(apkInfo()?.uri)}
                                              else={
                                                <SvgIcon
                                                  name={entryIconName(entry())}
                                                  size={26}
                                                  color={accent()}
                                                />
                                              }
                                            >
                                              <Image
                                                src={apkInfo()!.uri!}
                                                style={{ width: 42, height: 42, borderRadius: 9, objectFit: "cover" }}
                                              />
                                            </If>
                                          );
                                        })()}
                                        <Text
                                          style={{
                                            fontSize: 9.5,
                                            fontFamily: FONT_MONO,
                                            color: isImg() ? "#94a3b8" : tk().faint,
                                          }}
                                        >
                                          {entry().kind === "dir"
                                            ? `${entry().itemCount ?? 0} 项`
                                            : entry().ext
                                              ? entry().ext.toUpperCase()
                                              : formatBytes(entry().size)}
                                        </Text>
                                      </If>
                                    </View>
                                  }
                                >
                                  <Video
                                    testID={`pane-${props.side}-vidthumb-${entry().name}`}
                                    src={entry().mediaSrc!}
                                    paused={true}
                                    muted={true}
                                    controls={false}
                                    style={{ width: "100%", height: "100%", pointerEvents: "none" }}
                                  />
                                </If>
                              }
                            >
                              <Image
                                src={entry().mediaSrc!}
                                style={{ width: "100%", height: "100%", objectFit: "cover" }}
                              />
                            </If>

                            {/* Video Centered Play Overlay + Bottom-Right Duration/Format Badge */}
                            <If when={isVid()}>
                              <View
                                testID={`pane-${props.side}-vidplay-${entry().name}`}
                                style={{
                                  position: "absolute",
                                  width: 30,
                                  height: 30,
                                  borderRadius: 15,
                                  backgroundColor: "#00000088",
                                  borderWidth: 1,
                                  borderColor: "#ffffff55",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  pointerEvents: "none",
                                }}
                              >
                                <SvgIcon name="play" size={12} color="#ffffff" />
                              </View>
                              <View
                                style={{
                                  position: "absolute",
                                  right: 4,
                                  bottom: 23,
                                  paddingHorizontal: 4,
                                  paddingVertical: 1,
                                  borderRadius: 3,
                                  backgroundColor: "#000000b3",
                                  pointerEvents: "none",
                                }}
                              >
                                <Text style={{ fontSize: 9, fontFamily: FONT_MONO, fontWeight: "600", color: "#f8fafc" }}>
                                  {formatVideoBadge(entry())}
                                </Text>
                              </View>
                            </If>

                            {/* Top-Right Multi-Select Circle */}
                            <If when={showCheckCircle()}>
                              <View
                                testID={`pane-${props.side}-gridcheck-${entry().name}`}
                                onPress={() => toggleSelectEntry(props.side, entry().uri)}
                                style={{
                                  position: "absolute",
                                  top: 5,
                                  right: 5,
                                  width: 22,
                                  height: 22,
                                  borderRadius: 11,
                                  backgroundColor: selected() ? tk().accent : "#00000077",
                                  borderWidth: 1.5,
                                  borderColor: selected() ? tk().accent : "#ffffffcc",
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <If when={selected()}>
                                  <SvgIcon name="check" size={12} color={tk().accentFg} />
                                </If>
                              </View>
                            </If>

                            {/* Bottom Filename Caption Bar */}
                            <View
                              style={{
                                position: "absolute",
                                left: 0,
                                right: 0,
                                bottom: 0,
                                paddingHorizontal: 5,
                                paddingVertical: 3,
                                backgroundColor: isMedia() ? "#00000099" : tk().raised,
                                borderTopWidth: isMedia() ? 0 : 1,
                                borderTopColor: tk().gridLine,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 10,
                                  fontWeight: entry().kind === "dir" ? "600" : "500",
                                  color: isMedia() ? "#f1f5f9" : tk().text,
                                  numberOfLines: 1,
                                }}
                              >
                                {formatDisplayName(entry(), showFileExtensions())}
                              </Text>
                            </View>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                )}
              </List>
            </View>
          </If>
        </If>
      </View>
    </View>
  );
}
