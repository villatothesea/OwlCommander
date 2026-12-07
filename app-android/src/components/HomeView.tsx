import { Easing, Image, Scroll, Text, Video, View, createAnimatedValue, effect, signal } from "nsh";
import { Collapsible, Input } from "nsh/base";
import { SpinningIcon, SvgIcon, type IconName } from "../icons";
import {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  formatDisplayName,
  splitHighlightSpans,
} from "../searchEngine";
import {
  CATEGORY_META,
  actionSheetEntry,
  activePaneSide,
  activeTab,
  attachedVolumes,
  cachedCategoryCounts,
  effectiveViewport,
  filesForCategory,
  hasActiveHomeFilters,
  homeCategoryViewMode,
  homeFilterBarExpanded,
  homeFilterCategory,
  homeFilterExt,
  homeFilterSize,
  homeFilterTime,
  homeSearchExpanded,
  homeSearchQuery,
  homeSearchRegex,
  homeSearchScope,
  homeSearchSmartCase,
  homeSelectedCategory,
  inputTextColors,
  isFoldableExpanded,
  locateEntryInBrowse,
  markInnerHorizontalTouch,
  nativeStoragePermissionBlocked,
  openFileEntryPrimary,
  openVolumeInWorkspace,
  previewEntry,
  recentFiles,
  requestApkIcon,
  requestSafeEject,
  rescanningStorage,
  resetHomeFilters,
  rowMinHeight,
  runGlobalSearch,
  selectHomeCategory,
  showFileExtensions,
  t,
  tokens,
  uiR,
} from "../state";
import { FONT_MONO, formatBytes, formatPercent } from "../theme";
import type { FileEntry, SearchScope } from "../types";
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

function iconForEntry(entry: FileEntry): IconName {
  if (entry.kind === "dir") return "folderFill";
  const ext = entry.ext.toLowerCase();
  if (entry.category === "photos" || IMAGE_EXTENSIONS.has(ext)) return "image";
  if (entry.category === "videos" || VIDEO_EXTENSIONS.has(ext)) return "video";
  if (entry.category === "audio" || AUDIO_EXTENSIONS.has(ext)) return "music";
  if (entry.category === "apks" || ext === "apk") return "apk";
  if (entry.category === "archives" || ["zip", "7z", "tar", "rar", "bin"].includes(ext)) return "zip";
  return "fileText";
}

function colorForEntry(entry: FileEntry, tk: ReturnType<typeof tokens>): string {
  if (entry.kind === "dir") return tk.folder;
  if (entry.category === "photos") return tk.blue;
  if (entry.category === "videos") return tk.rose;
  if (entry.category === "audio") return tk.violet;
  if (entry.category === "apks") return tk.emerald;
  if (entry.category === "archives") return tk.amber;
  return tk.faint;
}

export function HomeView() {
  const tk = tokens;
  const searching = () => homeSearchQuery().trim().length > 0 || hasActiveHomeFilters();
  const searchResult = () =>
    runGlobalSearch(
      homeSearchQuery(),
      homeSearchScope(),
      homeSearchSmartCase(),
      homeSearchRegex(),
      {
        category: homeFilterCategory(),
        ext: homeFilterExt(),
        sizeFilter: homeFilterSize(),
        timeFilter: homeFilterTime(),
      },
    );

  const scopeOptions: { id: SearchScope; label: string }[] = [
    { id: "all", label: "全部" },
    { id: "local", label: "本机" },
    { id: "external", label: "外接驱动器" },
  ];

  const renderHighlightedName = (entry: FileEntry, q: string) => {
    const text = formatDisplayName(entry, showFileExtensions());
    if (!q.trim()) {
      return (
        <Text style={{ fontSize: 13.5, fontWeight: "500", color: tk().text, numberOfLines: 1 }}>
          {text}
        </Text>
      );
    }
    const spans = splitHighlightSpans(text, q, homeSearchSmartCase(), homeSearchRegex());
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

  const searchOpen = () => homeSearchExpanded() || searching();
  const searchOpacity = createAnimatedValue(searchOpen() ? 1 : 0);
  const searchTranslateY = createAnimatedValue(searchOpen() ? 0 : -8);

  effect(() => {
    const open = searchOpen();
    if (open) {
      searchOpacity.set(0);
      searchTranslateY.set(-8);
      const raf = requestAnimationFrame(() => {
        void searchOpacity.timing(1, { duration: 190, easing: Easing.out(Easing.cubic) });
        void searchTranslateY.timing(0, { duration: 200, easing: Easing.out(Easing.cubic) });
      });
      return () => cancelAnimationFrame(raf);
    } else {
      searchOpacity.set(0);
      searchTranslateY.set(-8);
    }
  });

  // Smooth horizontal + opacity transition when entering a category or returning to Home grid
  const stageOpacity = createAnimatedValue(1);
  const stageTranslateX = createAnimatedValue(0);
  let lastStageCat = homeSelectedCategory();

  effect(() => {
    const curCat = homeSelectedCategory();
    if (curCat === lastStageCat) return;
    const enteringCategory = curCat !== null;
    lastStageCat = curCat;
    stageOpacity.stop().catch(() => {});
    stageTranslateX.stop().catch(() => {});
    stageOpacity.set(0);
    stageTranslateX.set(enteringCategory ? 28 : -22);
    const raf = requestAnimationFrame(() => {
      void stageOpacity.timing(1, { duration: 220, easing: Easing.out(Easing.cubic) });
      void stageTranslateX.timing(0, { duration: 220, easing: Easing.out(Easing.cubic) });
    });
    return () => cancelAnimationFrame(raf);
  });

  return (
    <View testID="screen-home" style={{ flex: 1, backgroundColor: tk().bg }}>
      {/* Collapsible Search Toolbar with smooth native spring reveal + fade/slide */}
      <Collapsible
        open={searchOpen()}
        reveal
        content={
          <View
            testID="home-search-toolbar"
            style={{
              backgroundColor: tk().chrome,
              borderBottomWidth: 1,
              borderBottomColor: tk().border,
              paddingHorizontal: 12,
              paddingTop: 4,
              paddingBottom: 8,
              gap: 7,
              opacity: searchOpacity,
              transform: [{ translateY: searchTranslateY }],
            }}
          >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
              style={{
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: tk().raised,
                borderRadius: uiR(5),
                borderWidth: 1,
                borderColor: searching() ? tk().accent : tk().borderStrong,
                paddingHorizontal: 9,
                minHeight: 38,
              }}
            >
              <SvgIcon name="search" size={15} color={searching() ? tk().accent : tk().faint} />
              <Input
                testID="home-search-input"
                value={homeSearchQuery()}
                onChange={(e) => homeSearchQuery.set(e.value)}
                placeholder={t("搜索本机与外接驱动器文件…")}
                style={{
                  flex: 1,
                  fontSize: 13,
                  ...inputTextColors(),
                  backgroundColor: "transparent",
                  borderWidth: 0,
                  paddingVertical: 5,
                }}
              />
              <If when={homeSearchQuery().length > 0 || hasActiveHomeFilters()}>
                <View
                  testID="home-search-clear"
                  onPress={() => {
                    homeSearchQuery.set("");
                    resetHomeFilters();
                  }}
                  style={{ padding: 4 }}
                >
                  <SvgIcon name="close" size={13} color={tk().faint} />
                </View>
              </If>
              <View
                testID="home-search-filter-toggle"
                onPress={() => homeFilterBarExpanded.set(!homeFilterBarExpanded())}
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: uiR(4),
                  backgroundColor:
                    homeFilterBarExpanded() || hasActiveHomeFilters() ? tk().accentSoft : tk().surface,
                  borderWidth: 1,
                  borderColor:
                    homeFilterBarExpanded() || hasActiveHomeFilters() ? tk().accentBorder : tk().border,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color:
                      homeFilterBarExpanded() || hasActiveHomeFilters() ? tk().accent : tk().faint,
                  }}
                >
                  筛选
                </Text>
              </View>
              <View
                testID="home-search-smartcase"
                onPress={() => homeSearchSmartCase.set(!homeSearchSmartCase())}
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: uiR(4),
                  backgroundColor: homeSearchSmartCase() ? tk().accentSoft : tk().surface,
                  borderWidth: 1,
                  borderColor: homeSearchSmartCase() ? tk().accentBorder : tk().border,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontFamily: FONT_MONO,
                    fontWeight: "600",
                    color: homeSearchSmartCase() ? tk().accent : tk().faint,
                  }}
                >
                  Aa
                </Text>
              </View>
              <View
                testID="home-search-regex"
                onPress={() => homeSearchRegex.set(!homeSearchRegex())}
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: uiR(4),
                  backgroundColor: homeSearchRegex() ? tk().accentSoft : tk().surface,
                  borderWidth: 1,
                  borderColor: homeSearchRegex() ? tk().accentBorder : tk().border,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontFamily: FONT_MONO,
                    fontWeight: "600",
                    color: homeSearchRegex() ? tk().accent : tk().faint,
                  }}
                >
                  .*
                </Text>
              </View>
            </View>

            <View
              testID="home-search-close"
              role="button"
              accessibilityLabel="收起搜索"
              onPress={() => {
                homeSearchQuery.set("");
                homeFilterBarExpanded.set(false);
                resetHomeFilters();
                homeSearchExpanded.set(false);
              }}
              activeStyle={{ opacity: 0.7 }}
              style={{
                paddingHorizontal: 6,
                minHeight: 36,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>取消</Text>
            </View>
          </View>

          <If when={searching() || homeFilterBarExpanded()}>
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <Each of={scopeOptions} key={(s) => s.id}>
                    {(sc) => {
                      const active = () => homeSearchScope() === sc().id;
                      return (
                        <View
                          testID={`home-scope-${sc().id}`}
                          onPress={() => homeSearchScope.set(sc().id)}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 4,
                            borderRadius: uiR(5),
                            backgroundColor: active() ? tk().sel : tk().raised,
                            borderWidth: 1,
                            borderColor: active() ? tk().accentBorder : tk().border,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 11.5,
                              fontWeight: active() ? "600" : "500",
                              color: active() ? tk().accent : tk().muted,
                            }}
                          >
                            {sc().label}
                          </Text>
                        </View>
                      );
                    }}
                  </Each>
                </View>
                <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                  ext: · size&gt; · contains:
                </Text>
              </View>

              <If when={homeFilterBarExpanded() || hasActiveHomeFilters()}>
                <SearchFilterBar
                  prefix="home"
                  category={homeFilterCategory}
                  onCategory={(next) => homeFilterCategory.set(next)}
                  ext={homeFilterExt}
                  onExt={(next) => homeFilterExt.set(next)}
                  sizeFilter={homeFilterSize}
                  onSizeFilter={(next) => homeFilterSize.set(next)}
                  timeFilter={homeFilterTime}
                  onTimeFilter={(next) => homeFilterTime.set(next)}
                  onReset={resetHomeFilters}
                />
              </If>
            </View>
          </If>
        </View>
        }
      />

      <Scroll testID="home-scroll" style={{ flex: 1 }}>
        <View style={{ padding: 12, gap: 14, paddingBottom: 28 }}>
          {/* GLOBAL SEARCH RESULTS */}
          <If when={searching()}>
            <View testID="home-search-results" style={{ gap: 6 }}>
              <If when={Boolean(searchResult().regexError)}>
                <View
                  style={{
                    padding: 8,
                    borderRadius: uiR(5),
                    backgroundColor: tk().dangerSoft,
                    borderWidth: 1,
                    borderColor: tk().dangerBorder,
                  }}
                >
                  <Text style={{ fontSize: 12, color: tk().danger }}>
                    正则表达式语法错误：{searchResult().regexError}
                  </Text>
                </View>
              </If>

              <Text style={{ fontSize: 12, fontWeight: "600", color: tk().faint }}>
                匹配结果 ({searchResult().hits.length})
              </Text>

              <If
                when={searchResult().hits.length > 0}
                else={
                  <View
                    style={{
                      padding: 20,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: "600", color: tk().muted }}>
                      未找到匹配的文件
                    </Text>
                  </View>
                }
              >
                <View
                  style={{
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: tk().border,
                    backgroundColor: tk().raised,
                    overflow: "hidden",
                  }}
                >
                  <Each of={searchResult().hits} key={(h) => h.entry.uri}>
                    {(hit, idx) => (
                      <View
                        testID={`home-hit-${hit().entry.name}`}
                        style={{
                          minHeight: rowMinHeight(),
                          paddingHorizontal: 10,
                          paddingVertical: 7,
                          borderTopWidth: idx() === 0 ? 0 : 1,
                          borderTopColor: tk().gridLine,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 10,
                        }}
                      >
                        <SvgIcon
                          name={iconForEntry(hit().entry)}
                          size={19}
                          color={colorForEntry(hit().entry, tk())}
                        />
                        <View
                          onPress={() =>
                            hit().entry.kind === "dir"
                              ? locateEntryInBrowse(hit().entry)
                              : openFileEntryPrimary(hit().entry)
                          }
                          onLongPress={() =>
                            actionSheetEntry.set({ pane: activePaneSide(), entry: hit().entry })
                          }
                          onContextMenu={() =>
                            actionSheetEntry.set({ pane: activePaneSide(), entry: hit().entry })
                          }
                          style={{ flex: 1, gap: 2 }}
                        >
                          {renderHighlightedName(hit().entry, homeSearchQuery())}
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: "600",
                                color: hit().locationType === "external" ? tk().ok : tk().faint,
                              }}
                            >
                              {hit().sourceLabel}
                            </Text>
                            <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                              {hit().entry.kind === "dir" ? "文件夹" : formatBytes(hit().entry.size)}
                            </Text>
                          </View>
                        </View>
                        <View
                          testID={`home-hit-locate-${hit().entry.name}`}
                          onPress={() => locateEntryInBrowse(hit().entry)}
                          activeStyle={{ backgroundColor: tk().press }}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 5,
                            borderRadius: uiR(5),
                            backgroundColor: tk().surface,
                            borderWidth: 1,
                            borderColor: tk().border,
                          }}
                        >
                          <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().muted }}>定位</Text>
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </If>

          {/* DEFAULT HOME CONTENT (with smooth horizontal + fade stage transition) */}
          <If when={!searching()}>
            <View
              testID="home-category-transition-stage"
              style={{
                opacity: stageOpacity,
                transform: [{ translateX: stageTranslateX }],
              }}
            >
              <If
                when={homeSelectedCategory() !== null}
              else={
                <View style={{ gap: 14 }}>
                  {/* 1. Categories Grid */}
                  <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={{ fontSize: 13, fontWeight: "700", color: tk().text }}>
                          {t("文件分类")}
                        </Text>
                        <If when={rescanningStorage()}>
                          <SpinningIcon
                            testID="home-bg-scan-indicator"
                            name="refresh"
                            spinning={() => true}
                            size={11}
                            color={tk().accent}
                          />
                        </If>
                      </View>
                      <View
                        testID="home-goto-browse"
                        onPress={() => activeTab.set("browse")}
                        style={{ flexDirection: "row", alignItems: "center", gap: 2 }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "600", color: tk().accent }}>
                          全部目录
                        </Text>
                        <SvgIcon name="chevronRight" size={13} color={tk().accent} />
                      </View>
                    </View>

                    <View
                      testID="home-category-grid"
                      style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
                    >
                      <Each of={CATEGORY_META} key={(c) => c.id}>
                        {(cat) => {
                          const count = () => {
                            const live = filesForCategory(cat().id).length;
                            const cached = cachedCategoryCounts()?.[cat().id];
                            return cached !== undefined && cached > live ? cached : live;
                          };
                          return (
                            <View
                              testID={`home-cat-${cat().id}`}
                              onPress={() => selectHomeCategory(cat().id)}
                              activeStyle={{ backgroundColor: tk().press }}
                              style={{
                                width: isFoldableExpanded() ? "24%" : "23.5%",
                                minWidth: 78,
                                paddingVertical: 10,
                                paddingHorizontal: 8,
                                borderRadius: uiR(5),
                                backgroundColor: tk().surface,
                                borderWidth: 1,
                                borderColor: tk().border,
                                alignItems: "center",
                                gap: 5,
                              }}
                            >
                              <SvgIcon
                                name={cat().icon}
                                size={19}
                                color={tk()[cat().accentKey]}
                              />
                              <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>
                                {t(cat().label)}
                              </Text>
                              <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tk().faint }}>
                                {count()}
                              </Text>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>

                  {/* 2. Connected External Drives Quick Strip */}
                  <If when={attachedVolumes().length > 0}>
                    <View style={{ gap: 7 }}>
                      <Text style={{ fontSize: 13, fontWeight: "700", color: tk().text }}>
                        外部驱动器 ({attachedVolumes().length})
                      </Text>
                      <Scroll horizontal scrollbar={false} onPressDown={markInnerHorizontalTouch}>
                        <View style={{ flexDirection: "row", gap: 8 }}>
                          <Each of={attachedVolumes()} key={(v) => v.id}>
                            {(vol) => {
                              const pct = () => formatPercent(vol().usedBytes, vol().totalBytes);
                              return (
                                <View
                                  testID={`home-vol-chip-${vol().id}`}
                                  style={{
                                    minWidth: 196,
                                    padding: 10,
                                    borderRadius: uiR(5),
                                    backgroundColor: tk().surface,
                                    borderWidth: 1,
                                    borderColor:
                                      vol().permissionMode === "needs_grant"
                                        ? tk().warnBorder
                                        : tk().border,
                                    gap: 7,
                                  }}
                                >
                                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                    <View
                                      testID={`home-vol-open-${vol().id}`}
                                      onPress={() => openVolumeInWorkspace(vol())}
                                      activeStyle={{ opacity: 0.75 }}
                                      style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}
                                    >
                                      <SvgIcon
                                        name={vol().mediaKind === "SSD" ? "hdd" : vol().mediaKind === "SD" ? "sd" : "usb"}
                                        size={15}
                                        color={vol().mediaKind === "SSD" ? tk().accent : tk().ok}
                                      />
                                      <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().text, numberOfLines: 1, flex: 1 }}>
                                        {vol().shortTabLabel}
                                      </Text>
                                    </View>
                                    <View
                                      testID={`home-vol-eject-${vol().id}`}
                                      onPress={() => requestSafeEject(vol().id)}
                                      activeStyle={{ backgroundColor: tk().press }}
                                      style={{
                                        paddingHorizontal: 7,
                                        paddingVertical: 3,
                                        borderRadius: uiR(5),
                                        backgroundColor: tk().raised,
                                        borderWidth: 1,
                                        borderColor: tk().borderStrong,
                                        flexDirection: "row",
                                        alignItems: "center",
                                        gap: 3,
                                      }}
                                    >
                                      <SvgIcon name="eject" size={11} color={tk().iconFg} />
                                      <Text style={{ fontSize: 11, fontWeight: "600", color: tk().muted }}>
                                        弹出
                                      </Text>
                                    </View>
                                  </View>
                                  <View
                                    onPress={() => openVolumeInWorkspace(vol())}
                                    activeStyle={{ opacity: 0.78 }}
                                    style={{ gap: 5 }}
                                  >
                                    <View style={{ height: 4, borderRadius: uiR(4), backgroundColor: tk().border, overflow: "hidden" }}>
                                      <View style={{ height: 4, width: `${pct()}%`, backgroundColor: tk().accent }} />
                                    </View>
                                    <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                                      {vol().permissionMode === "needs_grant"
                                        ? "需授权访问"
                                        : `${formatBytes(vol().usedBytes)} / ${formatBytes(vol().totalBytes)}`}
                                    </Text>
                                  </View>
                                </View>
                              );
                            }}
                          </Each>
                        </View>
                      </Scroll>
                    </View>
                  </If>

                  {/* 3. Recent Files (PC-style crisp hairline list) */}
                  <View testID="home-recent-section" style={{ gap: 7 }}>
                    <Text style={{ fontSize: 13, fontWeight: "700", color: tk().text }}>
                      {t("最近的文件")}
                    </Text>

                    <If
                      when={recentFiles().length > 0}
                      else={
                        <View
                          testID="home-recent-empty"
                          style={{
                            padding: 20,
                            borderRadius: uiR(5),
                            backgroundColor: tk().surface,
                            borderWidth: 1,
                            borderColor: tk().border,
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>
                            {nativeStoragePermissionBlocked()
                              ? "授予「所有文件访问权限」后显示最近文件"
                              : "暂无最近文件"}
                          </Text>
                        </View>
                      }
                    >
                      <View
                        style={{
                          borderRadius: uiR(5),
                          borderWidth: 1,
                          borderColor: tk().border,
                          backgroundColor: tk().raised,
                          overflow: "hidden",
                        }}
                      >
                        <Each of={recentFiles()} key={(r) => r.entry.uri}>
                          {(row, idx) => (
                            <View
                              testID={`home-recent-row-${row().entry.name}`}
                              style={{
                                minHeight: rowMinHeight(),
                                paddingHorizontal: 10,
                                paddingVertical: 7,
                                borderTopWidth: idx() === 0 ? 0 : 1,
                                borderTopColor: tk().gridLine,
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 10,
                              }}
                            >
                              <SvgIcon
                                name={iconForEntry(row().entry)}
                                size={19}
                                color={colorForEntry(row().entry, tk())}
                              />

                              <View
                                testID={`home-recent-main-${row().entry.name}`}
                                onPress={() => openFileEntryPrimary(row().entry)}
                                onLongPress={() =>
                                  actionSheetEntry.set({ pane: activePaneSide(), entry: row().entry })
                                }
                                onContextMenu={() =>
                                  actionSheetEntry.set({ pane: activePaneSide(), entry: row().entry })
                                }
                                style={{ flex: 1, gap: 2 }}
                              >
                                <Text style={{ fontSize: 13.5, fontWeight: "500", color: tk().text, numberOfLines: 1 }}>
                                  {formatDisplayName(row().entry, showFileExtensions())}
                                </Text>
                                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                  <Text
                                    style={{
                                      fontSize: 11,
                                      fontWeight: "600",
                                      color: row().sourceLabel === "本机存储" ? tk().faint : tk().ok,
                                    }}
                                  >
                                    {row().sourceLabel}
                                  </Text>
                                  <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                                    {formatBytes(row().entry.size)}
                                  </Text>
                                  <Text style={{ fontSize: 11, color: tk().faint }}>· {row().entry.modifiedAt}</Text>
                                </View>
                              </View>

                              <View
                                testID={`home-recent-locate-${row().entry.name}`}
                                onPress={() => locateEntryInBrowse(row().entry)}
                                activeStyle={{ backgroundColor: tk().press }}
                                style={{
                                  paddingHorizontal: 8,
                                  paddingVertical: 5,
                                  borderRadius: uiR(5),
                                  backgroundColor: tk().surface,
                                  borderWidth: 1,
                                  borderColor: tk().border,
                                }}
                              >
                                <Text style={{ fontSize: 11, fontWeight: "600", color: tk().muted }}>定位</Text>
                              </View>
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>
                </View>
              }
            >
              {/* Category Filtered View */}
              {() => {
                const catId = () => homeSelectedCategory()!;
                const meta = () => CATEGORY_META.find((c) => c.id === catId());
                const list = () => filesForCategory(catId());
                const isGrid = () => homeCategoryViewMode() === "grid";
                const measuredGridW = signal(0);
                const gridCols = () => (isFoldableExpanded() ? 5 : 3);
                const gridGap = 6;
                const tileSize = () => {
                  const rawW = measuredGridW() > 120 ? measuredGridW() : Math.max(300, effectiveViewport().width - 24);
                  const cols = gridCols();
                  return Math.max(82, Math.floor((rawW - gridGap * (cols - 1)) / cols));
                };

                return (
                  <View testID={`home-cat-view-${catId()}`} style={{ gap: 10 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                        <View
                          testID="home-cat-back"
                          onPress={() => selectHomeCategory(null)}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 5,
                            borderRadius: uiR(5),
                            backgroundColor: tk().surface,
                            borderWidth: 1,
                            borderColor: tk().borderStrong,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 3,
                          }}
                        >
                          <SvgIcon name="chevronLeft" size={14} color={tk().text} />
                          <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>返回</Text>
                        </View>
                        <Text style={{ fontSize: 14, fontWeight: "700", color: tk().text, numberOfLines: 1 }}>
                          {meta()?.label ?? catId()} ({list().length})
                        </Text>
                      </View>

                      <View
                        testID="home-cat-viewmode"
                        onPress={() => homeCategoryViewMode.set(isGrid() ? "list" : "grid")}
                        activeStyle={{ backgroundColor: tk().press }}
                        style={{
                          minHeight: 30,
                          paddingHorizontal: 9,
                          borderRadius: uiR(5),
                          backgroundColor: isGrid() ? tk().accentSoft : tk().surface,
                          borderWidth: 1,
                          borderColor: isGrid() ? tk().accentBorder : tk().borderStrong,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                        }}
                      >
                        <SvgIcon
                          name={isGrid() ? "list" : "grid"}
                          size={13}
                          color={isGrid() ? tk().accent : tk().iconFg}
                        />
                        <Text
                          style={{
                            fontSize: 11.5,
                            fontWeight: "600",
                            color: isGrid() ? tk().accent : tk().muted,
                          }}
                        >
                          {isGrid() ? "列表" : "网格"}
                        </Text>
                      </View>
                    </View>

                    <If
                      when={list().length > 0}
                      else={
                        <View
                          style={{
                            padding: 24,
                            borderRadius: uiR(5),
                            backgroundColor: tk().surface,
                            borderWidth: 1,
                            borderColor: tk().border,
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          <Text style={{ fontSize: 13, fontWeight: "600", color: tk().muted }}>
                            当前分类暂无文件
                          </Text>
                        </View>
                      }
                    >
                      <If
                        when={isGrid()}
                        else={
                          <View
                            testID="home-cat-list"
                            style={{
                              borderRadius: uiR(5),
                              borderWidth: 1,
                              borderColor: tk().border,
                              backgroundColor: tk().raised,
                              overflow: "hidden",
                            }}
                          >
                            <Each of={list()} key={(r) => r.entry.uri}>
                              {(row, idx) => (
                                <View
                                  testID={`home-cat-row-${row().entry.name}`}
                                  style={{
                                    minHeight: rowMinHeight(),
                                    paddingHorizontal: 10,
                                    paddingVertical: 7,
                                    borderTopWidth: idx() === 0 ? 0 : 1,
                                    borderTopColor: tk().gridLine,
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: 10,
                                  }}
                                >
                                  {(() => {
                                    const apkInfo = () => requestApkIcon(row().entry);
                                    return (
                                      <If
                                        when={Boolean(apkInfo()?.uri)}
                                        else={
                                          <SvgIcon
                                            name={iconForEntry(row().entry)}
                                            size={19}
                                            color={colorForEntry(row().entry, tk())}
                                          />
                                        }
                                      >
                                        <Image
                                          src={apkInfo()!.uri!}
                                          style={{ width: 24, height: 24, borderRadius: 5, objectFit: "cover" }}
                                        />
                                      </If>
                                    );
                                  })()}
                                  <View
                                    onPress={() => openFileEntryPrimary(row().entry)}
                                    onLongPress={() =>
                                      actionSheetEntry.set({ pane: activePaneSide(), entry: row().entry })
                                    }
                                    onContextMenu={() =>
                                      actionSheetEntry.set({ pane: activePaneSide(), entry: row().entry })
                                    }
                                    style={{ flex: 1, gap: 2 }}
                                  >
                                    <Text style={{ fontSize: 13.5, fontWeight: "500", color: tk().text, numberOfLines: 1 }}>
                                      {formatDisplayName(row().entry, showFileExtensions())}
                                    </Text>
                                    <Text style={{ fontSize: 11, color: tk().faint }}>
                                      {row().sourceLabel} · {formatBytes(row().entry.size)} · {row().entry.modifiedAt}
                                    </Text>
                                  </View>
                                  <View
                                    onPress={() => locateEntryInBrowse(row().entry)}
                                    style={{
                                      paddingHorizontal: 8,
                                      paddingVertical: 5,
                                      borderRadius: uiR(5),
                                      backgroundColor: tk().surface,
                                      borderWidth: 1,
                                      borderColor: tk().border,
                                    }}
                                  >
                                    <Text style={{ fontSize: 11, fontWeight: "600", color: tk().muted }}>定位</Text>
                                  </View>
                                </View>
                              )}
                            </Each>
                          </View>
                        }
                      >
                        <View
                          testID="home-cat-grid"
                          onLayout={(e) => {
                            const w = Math.round(e.bounds.size.width);
                            if (w > 120 && w !== measuredGridW()) measuredGridW.set(w);
                          }}
                          style={{
                            flexDirection: "row",
                            flexWrap: "wrap",
                            gap: gridGap,
                          }}
                        >
                          {(() => {
                            const liveVideoUris = () => {
                              const set = new Set<string>();
                              for (const r of list()) {
                                if (set.size >= MAX_LIVE_VIDEO_THUMBS) break;
                                if (isVideoEntry(r.entry) && r.entry.mediaSrc) {
                                  set.add(r.entry.uri);
                                }
                              }
                              return set;
                            };
                            return (
                              <Each of={list()} key={(r) => r.entry.uri}>
                                {(row) => {
                                  const entry = () => row().entry;
                                  const isImg = () => isImageEntry(entry());
                                  const isVid = () => isVideoEntry(entry());
                                  const isMedia = () => isImg() || isVid();
                                  const showLiveVid = () =>
                                    isVid() && Boolean(entry().mediaSrc) && liveVideoUris().has(entry().uri);
                                  return (
                                    <View
                                      testID={`home-cat-tile-${entry().name}`}
                                      onPress={() => openFileEntryPrimary(entry())}
                                      onLongPress={() =>
                                        actionSheetEntry.set({ pane: activePaneSide(), entry: entry() })
                                      }
                                      onContextMenu={() =>
                                        actionSheetEntry.set({ pane: activePaneSide(), entry: entry() })
                                      }
                                      activeStyle={{ opacity: 0.82 }}
                                      style={{
                                        width: tileSize(),
                                        height: tileSize(),
                                        borderRadius: uiR(5),
                                        backgroundColor: isMedia() ? "#11141d" : tk().surface,
                                        borderWidth: 1,
                                        borderColor: tk().border,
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
                                                            name={iconForEntry(entry())}
                                                            size={26}
                                                            color={colorForEntry(entry(), tk())}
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
                                                  <If when={Boolean(entry().ext)}>
                                                    <Text
                                                      style={{
                                                        fontSize: 9.5,
                                                        fontFamily: FONT_MONO,
                                                        color: isImg() ? "#94a3b8" : tk().faint,
                                                      }}
                                                    >
                                                      {entry().ext.toUpperCase()}
                                                    </Text>
                                                  </If>
                                                </If>
                                              </View>
                                            }
                                          >
                                            <Video
                                              testID={`home-cat-vidthumb-${entry().name}`}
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
                                          testID={`home-cat-vidplay-${entry().name}`}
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
                                            fontWeight: "500",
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
                            );
                          })()}
                        </View>
                      </If>
                    </If>
                  </View>
                );
              }}
              </If>
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
