import {
  Easing,
  PanResponder,
  Text,
  UrlScheme,
  View,
  createAnimatedValue,
  effect,
  lifecycle,
  mount,
  platform,
  safeArea,
  signal,
} from "nsh";
import { Window } from "nsh/desktop";
import { BackHandler } from "nsh/mobile";
import { DualPaneWorkspace } from "./src/components/DualPaneWorkspace";
import { HomeView } from "./src/components/HomeView";
import { FloatingSelectionAndClipboardBars, MobileOverlays } from "./src/components/MobileOverlays";
import { PreviewToolbar } from "./src/components/PreviewToolbar";
import { SettingsView } from "./src/components/SettingsView";
import { TransferCenterView } from "./src/components/TransferCenterView";
import { SpinningIcon, SvgIcon } from "./src/icons";
import {
  SCREEN_ORDER,
  accentPresetId,
  actionSheetEntry,
  activePaneSide,
  activeTab,
  autoCheckOta,
  autoResumeTransfers,
  bootstrapNativeAndroidRuntime,
  browseSearchExpanded,
  clearSelection,
  closeActiveSearchBar,
  confirmDelete,
  conflictPolicy,
  cornerStyle,
  customUpdateMirror,
  darkMode,
  defaultChecksumAlgo,
  defaultSortAsc,
  defaultSortKey,
  deleteConfirmModal,
  deviceName,
  effectiveViewport,
  ejectConfirmModal,
  exitVideoFullscreen,
  foldableDualPolicy,
  foldersFirst,
  getPaneSignal,
  homeSearchExpanded,
  homeSelectedCategory,
  incomingShareModal,
  isInnerHorizontalTouchActive,
  lanPairModalPeer,
  language,
  listDensity,
  nativeModeActive,
  navigatePaneUp,
  newFolderModal,
  openQrScanner,
  pairWithOfferUri,
  pendingTransferBadge,
  persistSettingsNow,
  playlistDrawerOpen,
  playlistPickerOpen,
  previewEntry,
  previewFormFactor,
  qrModalOpen,
  renameModal,
  rescanNativeAndroidStorage,
  safGrantModal,
  searchIncludeExternal,
  searchIncludeHidden,
  searchRegexDefault,
  searchSmartCase,
  sendToPeerModal,
  sendToVolumeModal,
  settingsHydrated,
  shareInboxEnabled,
  showFileExtensions,
  showHiddenFiles,
  showPreviewControls,
  showToast,
  stopCameraQrScan,
  t,
  tapOpenMode,
  toastOnDone,
  toggleHeaderSearch,
  toggleTheme,
  tokens,
  transferSubTab,
  uiR,
  videoFullscreen,
  videoLongPressRate,
  wifiOnlyLargeTransfers,
} from "./src/state";
import type { MainTab } from "./src/types";
import {
  checkAllUpdates,
  shouldAutoRecheckOnOpen,
  updateModalOpen,
  updaterStatus,
} from "./src/updaterService";

const NAV_ITEMS: readonly { id: MainTab; label: string }[] = [
  { id: "home", label: "首页" },
  { id: "browse", label: "浏览" },
  { id: "transfer", label: "传输" },
  { id: "settings", label: "设置" },
];

function setupMobileSystemHandlers() {
  try {
    BackHandler.on("press", () => {
      if (actionSheetEntry()) {
        actionSheetEntry.set(null);
        return true;
      }
      if (updateModalOpen()) {
        updateModalOpen.set(false);
        return true;
      }
      if (playlistDrawerOpen()) {
        playlistPickerOpen.set(false);
        playlistDrawerOpen.set(false);
        return true;
      }
      if (videoFullscreen()) {
        exitVideoFullscreen();
        return true;
      }
      if (previewEntry()) {
        exitVideoFullscreen();
        previewEntry.set(null);
        return true;
      }
      if (sendToVolumeModal()) {
        sendToVolumeModal.set(null);
        return true;
      }
      if (sendToPeerModal()) {
        sendToPeerModal.set(null);
        return true;
      }
      if (lanPairModalPeer()) {
        lanPairModalPeer.set(null);
        return true;
      }
      if (qrModalOpen()) {
        stopCameraQrScan();
        qrModalOpen.set(false);
        return true;
      }
      if (safGrantModal()) {
        safGrantModal.set(null);
        return true;
      }
      if (ejectConfirmModal()) {
        ejectConfirmModal.set(null);
        return true;
      }
      if (newFolderModal()) {
        newFolderModal.set(null);
        return true;
      }
      if (renameModal()) {
        renameModal.set(null);
        return true;
      }
      if (deleteConfirmModal()) {
        deleteConfirmModal.set(null);
        return true;
      }
      if (incomingShareModal()) {
        incomingShareModal.set(null);
        return true;
      }
      if (closeActiveSearchBar()) {
        return true;
      }
      if (activeTab() === "home" && homeSelectedCategory()) {
        homeSelectedCategory.set(null);
        return true;
      }
      const side = activePaneSide();
      if (activeTab() === "browse" && getPaneSignal(side)().selectedUris.length > 0) {
        clearSelection(side);
        return true;
      }
      if (activeTab() === "browse" && navigatePaneUp(side)) {
        return true;
      }
      if (activeTab() !== "home") {
        activeTab.set("home");
        return true;
      }
      return false;
    });
  } catch {}

  try {
    UrlScheme.on("open", ({ url }) => {
      if (url.startsWith("owlpeer://offer?")) {
        activeTab.set("transfer");
        transferSubTab.set("devices");
        pairWithOfferUri(url);
      }
    });
  } catch {}
}

function MobileAppShell() {
  const tk = tokens;
  const insets = safeArea;

  // Measured pager width for exact ViewPager horizontal track alignment
  const measuredPagerWidth = signal<number>(0);
  const pageWidth = () => {
    const m = measuredPagerWidth();
    if (m > 100) return m;
    return Math.max(320, effectiveViewport().width);
  };

  // Animated translateX relative to the active page (always settles at 0 so layout bounds & hit-testing stay exact).
  // All 4 pages live inside swipe-pager-track's [0..4*w] bounds (flexDirection: "row") so Android ViewGroup never clips
  // off-screen pages during the slide, and requestAnimationFrame separates initial offset from native timing().
  const dragOffsetX = createAnimatedValue(0);
  let lastRenderedIndex = SCREEN_ORDER.indexOf(activeTab());
  let dragStartIndex = 0;
  let currentDragDx = 0;
  let isDraggingPager = false;
  let animGen = 0;

  effect(() => {
    setupMobileSystemHandlers();
    bootstrapNativeAndroidRuntime().catch(() => {});
  });

  // Immediately persist any setting change after initial Storage hydration (prevents losing Light/Dark or other settings on quick kill)
  let hydratedSaveArmed = false;
  effect(() => {
    const hydrated = settingsHydrated();
    // Subscribe to all user settings signals
    darkMode();
    accentPresetId();
    cornerStyle();
    listDensity();
    showFileExtensions();
    showHiddenFiles();
    defaultSortKey();
    defaultSortAsc();
    foldersFirst();
    tapOpenMode();
    confirmDelete();
    toastOnDone();
    foldableDualPolicy();
    searchSmartCase();
    searchRegexDefault();
    searchIncludeHidden();
    searchIncludeExternal();
    deviceName();
    autoResumeTransfers();
    conflictPolicy();
    wifiOnlyLargeTransfers();
    defaultChecksumAlgo();
    shareInboxEnabled();
    autoCheckOta();
    customUpdateMirror();
    language();
    videoLongPressRate();
    if (!hydrated) {
      hydratedSaveArmed = false;
      return;
    }
    if (!hydratedSaveArmed) {
      hydratedSaveArmed = true;
      return;
    }
    persistSettingsNow().catch(() => {});
  });

  // Automatically rescan Android storage on foreground resume
  let prevLifecycle: string = lifecycle();
  effect(() => {
    const curr = lifecycle();
    if (prevLifecycle !== "active" && curr === "active") {
      if (nativeModeActive()) {
        rescanNativeAndroidStorage(false).catch(() => {});
      }
    }
    prevLifecycle = curr;
  });

  // Smooth horizontal ViewPager slide whenever activeTab changes via TopBar tab click or deep jump
  effect(() => {
    const idx = SCREEN_ORDER.indexOf(activeTab());
    if (isDraggingPager) return;
    if (idx !== lastRenderedIndex) {
      const delta = idx - lastRenderedIndex;
      lastRenderedIndex = idx;
      const w = pageWidth();
      const gen = ++animGen;
      dragOffsetX.stop().catch(() => {});
      dragOffsetX.set(delta * w);
      requestAnimationFrame(() => {
        if (gen !== animGen) return;
        void dragOffsetX.timing(0, {
          duration: 240,
          easing: Easing.out(Easing.cubic),
        });
      });
    }
  });

  const settleAfterDrag = (targetIdx: number, releasedDx: number) => {
    const clamped = Math.max(0, Math.min(SCREEN_ORDER.length - 1, targetIdx));
    const w = pageWidth();
    const delta = clamped - dragStartIndex;
    isDraggingPager = false;
    currentDragDx = 0;
    const gen = ++animGen;

    if (delta !== 0) {
      lastRenderedIndex = clamped;
      activeTab.set(SCREEN_ORDER[clamped]);
      // Preserve exact visual continuity from finger release point, then decelerate smoothly to 0 on next VSync
      dragOffsetX.set(delta * w + releasedDx);
      requestAnimationFrame(() => {
        if (gen !== animGen) return;
        void dragOffsetX.timing(0, {
          duration: 230,
          easing: Easing.out(Easing.cubic),
        });
      });
    } else {
      void dragOffsetX.timing(0, {
        duration: 200,
        easing: Easing.out(Easing.cubic),
      });
    }
  };

  // Real Android ViewPager PanResponder: live follow-finger translateX + soft edge rubber-band damping
  const screenSwipeResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_evt, gs) => {
      if (isInnerHorizontalTouchActive()) return false;
      const absX = Math.abs(gs.dx);
      const absY = Math.abs(gs.dy);
      return absX > 18 && absX > absY * 1.45;
    },
    onPanResponderGrant: () => {
      animGen++;
      isDraggingPager = true;
      dragStartIndex = SCREEN_ORDER.indexOf(activeTab());
      currentDragDx = 0;
      dragOffsetX.stop().catch(() => {});
    },
    onPanResponderMove: (_evt, gs) => {
      if (isInnerHorizontalTouchActive()) return;
      let dx = gs.dx;
      if ((dragStartIndex === 0 && dx > 0) || (dragStartIndex === SCREEN_ORDER.length - 1 && dx < 0)) {
        dx = dx * 0.28;
      }
      currentDragDx = dx;
      dragOffsetX.set(dx);
    },
    onPanResponderRelease: (_evt, gs) => {
      if (isInnerHorizontalTouchActive()) {
        settleAfterDrag(dragStartIndex, currentDragDx);
        return;
      }
      const w = pageWidth();
      const threshold = Math.min(82, w * 0.2);
      let nextIdx = dragStartIndex;
      if (gs.dx < -threshold || gs.vx < -0.35) {
        nextIdx = Math.min(SCREEN_ORDER.length - 1, dragStartIndex + 1);
      } else if (gs.dx > threshold || gs.vx > 0.35) {
        nextIdx = Math.max(0, dragStartIndex - 1);
      }
      settleAfterDrag(nextIdx, currentDragDx);
    },
    onPanResponderTerminate: () => {
      settleAfterDrag(dragStartIndex, currentDragDx);
    },
  });

  const activeIdx = () => SCREEN_ORDER.indexOf(activeTab());

  const isFramedPreview = () =>
    showPreviewControls() && (previewFormFactor() === "phone" || previewFormFactor() === "foldable");

  return (
    <View
      testID="owl-android-root"
      style={{
        flex: 1,
        backgroundColor: isFramedPreview() ? tk().chrome : tk().bg,
        paddingTop: insets().top,
      }}
    >
      <If when={showPreviewControls()}>
        <PreviewToolbar />
      </If>

      <View
        style={{
          flex: 1,
          alignItems: isFramedPreview() ? "center" : "stretch",
          justifyContent: isFramedPreview() ? "center" : "flex-start",
          padding: isFramedPreview() ? 10 : 0,
        }}
      >
        <View
          testID="device-surface"
          style={{
            flex: isFramedPreview() ? undefined : 1,
            width: isFramedPreview() ? effectiveViewport().width : "100%",
            height: isFramedPreview() ? effectiveViewport().height : "100%",
            maxWidth: "100%",
            maxHeight: "100%",
            backgroundColor: tk().bg,
            borderRadius: isFramedPreview() ? 14 : 0,
            borderWidth: isFramedPreview() ? 1 : 0,
            borderColor: tk().borderStrong,
            overflow: "hidden",
            position: "relative",
          }}
        >
          {/* UNIFIED PC-STYLE TOP BAR: Logo + 4 Main Tabs + Update + Dark/Light Toggle + QR Scanner */}
          <View
            testID="unified-top-bar"
            style={{
              height: 46,
              backgroundColor: tk().chrome,
              borderBottomWidth: 0,
              paddingHorizontal: 8,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
            }}
          >
            {/* Left: Owl Logo (theme-adaptive SVG silhouette) + 4 Compact Main Tabs */}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
              <SvgIcon testID="header-owl-logo" name="owlLogo" size={20} color={tk().text} />

              <View
                testID="top-nav-tabs"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 2,
                  flex: 1,
                  height: 46,
                }}
              >
                <Each of={NAV_ITEMS} key={(item) => item.id}>
                  {(item) => {
                    const active = () => activeTab() === item().id;
                    const showBadge = () =>
                      item().id === "transfer" && pendingTransferBadge() > 0;
                    return (
                      <View
                        testID={`top-tab-${item().id}`}
                        onPress={() => activeTab.set(item().id)}
                        activeStyle={{ opacity: 0.75 }}
                        style={{
                          height: 46,
                          paddingHorizontal: 9,
                          backgroundColor: "transparent",
                          borderWidth: 0,
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 4,
                          position: "relative",
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: active() ? "700" : "500",
                            color: active() ? tk().text : tk().muted,
                          }}
                        >
                          {t(item().label)}
                        </Text>
                        <If when={showBadge()}>
                          <View
                            style={{
                              minWidth: 15,
                              height: 15,
                              borderRadius: uiR(4),
                              backgroundColor: tk().accentSoft,
                              borderWidth: 1,
                              borderColor: tk().accentBorder,
                              alignItems: "center",
                              justifyContent: "center",
                              paddingHorizontal: 3,
                            }}
                          >
                            <Text style={{ fontSize: 9.5, fontWeight: "700", color: tk().accent }}>
                              {pendingTransferBadge()}
                            </Text>
                          </View>
                        </If>
                        <If when={active()}>
                          <View
                            testID={`top-tab-underline-${item().id}`}
                            style={{
                              position: "absolute",
                              left: 7,
                              right: 7,
                              bottom: 0,
                              height: 2,
                              borderRadius: 1,
                              backgroundColor: tk().accent,
                            }}
                          />
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </View>

            {/* Right: Search Toggle + OTA Update Button + Light/Dark Theme Switch + Camera QR Scanner */}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
              {(() => {
                const searchActive = () =>
                  (activeTab() === "home" && homeSearchExpanded()) ||
                  (activeTab() === "browse" && browseSearchExpanded());
                return (
                  <View
                    testID="header-search-btn"
                    role="button"
                    accessibilityLabel="搜索"
                    onPress={() => toggleHeaderSearch()}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: uiR(5),
                      backgroundColor: searchActive() ? tk().accentSoft : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <SvgIcon
                      name="search"
                      size={16}
                      color={searchActive() ? tk().accent : tk().iconFg}
                    />
                  </View>
                );
              })()}

              <View
                testID="header-update-btn"
                role="button"
                accessibilityLabel="检查更新"
                onPress={() => {
                  updateModalOpen.set(true);
                  if (shouldAutoRecheckOnOpen()) {
                    checkAllUpdates({
                      silent: false,
                      autoDownload: false,
                      onToast: showToast,
                    }).catch(() => {});
                  }
                }}
                activeStyle={{ backgroundColor: tk().press }}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: uiR(5),
                  backgroundColor: "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                  position: "relative",
                }}
              >
                <If
                  when={updaterStatus() === "checking" || updaterStatus() === "downloading"}
                  else={
                    <SvgIcon
                      name={
                        updaterStatus() === "available"
                          ? "download"
                          : updaterStatus() === "ready_restart"
                            ? "check"
                            : "refresh"
                      }
                      size={16}
                      color={
                        updaterStatus() === "available" || updaterStatus() === "ready_restart"
                          ? tk().ok
                          : updaterStatus() === "error"
                            ? tk().warn
                            : tk().iconFg
                      }
                    />
                  }
                >
                  <SpinningIcon
                    testID="header-update-spin"
                    name="refresh"
                    spinning={() => true}
                    size={15}
                    color={tk().accent}
                  />
                </If>
                <If
                  when={
                    updaterStatus() === "available" ||
                    updaterStatus() === "ready_restart" ||
                    updaterStatus() === "error"
                  }
                >
                  <View
                    testID="header-update-dot"
                    style={{
                      position: "absolute",
                      top: 5,
                      right: 5,
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      backgroundColor:
                        updaterStatus() === "error" ? tk().warn : tk().ok,
                    }}
                  />
                </If>
              </View>

              <View
                testID="header-theme-toggle"
                role="button"
                accessibilityLabel={darkMode() ? "切换浅色模式" : "切换深色模式"}
                onPress={toggleTheme}
                activeStyle={{ backgroundColor: tk().press }}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: uiR(5),
                  backgroundColor: "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <SvgIcon
                  name={darkMode() ? "sun" : "moon"}
                  size={16}
                  color={darkMode() ? tk().warn : tk().iconFg}
                />
              </View>

              <View
                testID="header-qr-scan"
                role="button"
                accessibilityLabel="扫一扫"
                onPress={() => openQrScanner("scan")}
                activeStyle={{ backgroundColor: tk().press }}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: uiR(5),
                  backgroundColor: "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <SvgIcon name="qr" size={16} color={tk().iconFg} />
              </View>
            </View>
          </View>

          {/* FULL-HEIGHT 4-SCREEN VIEWPAGER WITH FOLLOW-FINGER SWIPE */}
          <View style={{ flex: 1, paddingBottom: insets().bottom }}>
            <View
              testID="swipe-pager-container"
              onLayout={(e) => {
                const w = Math.round(e.bounds.size.width);
                if (w > 100 && w !== measuredPagerWidth()) {
                  measuredPagerWidth.set(w);
                }
              }}
              {...screenSwipeResponder.panHandlers}
              style={{
                flex: 1,
                overflow: "hidden",
                position: "relative",
              }}
            >
              <View
                testID="swipe-pager-track"
                style={{
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  left: -activeIdx() * pageWidth(),
                  width: pageWidth() * SCREEN_ORDER.length,
                  flexDirection: "row",
                  transform: [{ translateX: dragOffsetX }],
                }}
              >
                <View style={{ width: pageWidth(), height: "100%" }}>
                  <HomeView />
                </View>
                <View style={{ width: pageWidth(), height: "100%" }}>
                  <DualPaneWorkspace />
                </View>
                <View style={{ width: pageWidth(), height: "100%" }}>
                  <TransferCenterView />
                </View>
                <View style={{ width: pageWidth(), height: "100%" }}>
                  <SettingsView />
                </View>
              </View>
            </View>

            <FloatingSelectionAndClipboardBars />
          </View>

          <MobileOverlays />
        </View>
      </View>
    </View>
  );
}

function Root() {
  if (platform.os === "windows" || platform.os === "macos" || platform.os === "linux") {
    return (
      <Window
        id="main"
        title="OwlCommander Android"
        defaultSize={{ width: 960, height: 1020 }}
        minSize={{ width: 410, height: 680 }}
        resizable
        minimizable
        maximizable
        closable
      >
        <MobileAppShell />
      </Window>
    );
  }
  return <MobileAppShell />;
}

mount(Root);
