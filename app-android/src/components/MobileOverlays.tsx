import { Animated, Clipboard, Easing, Scroll, Text, View, createAnimatedValue, effect } from "nsh";
import { Input } from "nsh/base";
import { SvgIcon, type IconName } from "../icons";
import { isRealAndroidRuntime } from "../nativeBackend";
import { encodeQrCode, qrMatrixToRowRuns } from "../qrEncoder";
import {
  acceptIncomingShare,
  actionSheetEntry,
  activePaneSide,
  activeTab,
  addToMediaPlaylist,
  attachedVolumes,
  clearSelection,
  clipboard,
  confirmSafeEject,
  conflictPolicy,
  deleteConfirmModal,
  ejectConfirmModal,
  enterMultiSelectWith,
  getPaneSignal,
  getSelectedEntries,
  grantSafPermission,
  importOfferFromClipboard,
  incomingShareModal,
  inputTextColors,
  installApkEntry,
  invertSelectionInPane,
  isApkFileEntry,
  isMediaFileEntry,
  lanPairCodeDraft,
  lanPairError,
  lanPairModalPeer,
  lanPairingBusy,
  myPairingOfferUri,
  newFolderModal,
  openAndroidStorageSettings,
  openEntryWithSystemApp,
  pairWithLanPeerCode,
  pairWithOfferUri,
  pasteClipboardToPane,
  peers,
  pickGalleryQrScan,
  previewEntry,
  qrDecodingBusy,
  qrManualInputOpen,
  qrModalOpen,
  qrModalTab,
  qrPairInput,
  renameModal,
  requestDeleteEntries,
  rescanNativeAndroidStorage,
  rescanningStorage,
  runOperation,
  safGrantModal,
  scannerTorchOn,
  selectAllInPane,
  sendToPeerModal,
  sendToVolumeModal,
  setClipboardEntries,
  showToast,
  startCameraQrScan,
  stopCameraQrScan,
  storagePermissionPromptDismissed,
  storagePermissionPromptOpen,
  toastMessage,
  tokens,
  transferSubTab,
  uiR,
} from "../state";
import { FONT_MONO, formatBytes } from "../theme";
import {
  activeUpdateMirror,
  applyPendingPackageNow,
  availablePackage,
  availableShellUpdate,
  checkAllUpdates,
  downloadPendingPackage,
  downloadReceived,
  downloadTotal,
  getSafeRunningPackage,
  getSafeShellInfo,
  lastCheckedAt,
  openShellApkDownload,
  updateModalOpen,
  updaterErrorDetail,
  updaterMessage,
  updaterStatus,
} from "../updaterService";
import { FilePreviewModal } from "./FilePreviewModal";

function SheetBackdrop(props: { onClose: () => void; testID?: string; children?: any }) {
  const tk = tokens;
  const backdropOpacity = createAnimatedValue(0);
  const sheetY = createAnimatedValue(44);

  effect(() => {
    const raf = requestAnimationFrame(() => {
      void backdropOpacity.timing(1, { duration: 190, easing: Easing.out(Easing.cubic) });
      void sheetY.timing(0, { duration: 225, easing: Easing.out(Easing.cubic) });
    });
    return () => cancelAnimationFrame(raf);
  });

  return (
    <View
      testID={props.testID}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: tk().scrim,
        justifyContent: "flex-end",
        opacity: backdropOpacity,
        zIndex: 50,
      }}
    >
      <View style={{ flex: 1 }} onPress={props.onClose} />
      <View style={{ width: "100%", transform: [{ translateY: sheetY }] }}>{props.children}</View>
    </View>
  );
}

function ModalBackdrop(props: { onClose: () => void; testID?: string; children?: any }) {
  const tk = tokens;
  const backdropOpacity = createAnimatedValue(0);
  const cardY = createAnimatedValue(16);
  const cardScale = createAnimatedValue(0.95);

  effect(() => {
    const raf = requestAnimationFrame(() => {
      void backdropOpacity.timing(1, { duration: 180, easing: Easing.out(Easing.cubic) });
      void cardY.timing(0, { duration: 210, easing: Easing.out(Easing.cubic) });
      void cardScale.timing(1, { duration: 210, easing: Easing.out(Easing.cubic) });
    });
    return () => cancelAnimationFrame(raf);
  });

  return (
    <View
      testID={props.testID}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: tk().scrim,
        justifyContent: "center",
        alignItems: "center",
        padding: 16,
        opacity: backdropOpacity,
        zIndex: 60,
      }}
    >
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        }}
        onPress={props.onClose}
      />
      <View
        style={{
          width: "100%",
          alignItems: "center",
          transform: [{ translateY: cardY }, { scale: cardScale }],
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

function CameraViewfinder() {
  const tk = tokens;
  const realAndroid = isRealAndroidRuntime();
  const scanY = createAnimatedValue(12);

  effect(() => {
    if (realAndroid) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scanY, { toValue: 168, duration: 1600, easing: Easing.inOut(Easing.sin) }),
        Animated.timing(scanY, { toValue: 12, duration: 1600, easing: Easing.inOut(Easing.sin) }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  });

  if (realAndroid) {
    return (
      <View
        testID="qr-camera-viewfinder"
        style={{
          minHeight: 168,
          borderRadius: uiR(5),
          backgroundColor: tk().surface,
          borderWidth: 1,
          borderColor: tk().borderStrong,
          padding: 16,
          alignItems: "center",
          justifyContent: "center",
          gap: 10,
        }}
      >
        <View
          style={{
            width: 46,
            height: 46,
            borderRadius: uiR(6),
            backgroundColor: tk().accentSoft,
            borderWidth: 1,
            borderColor: tk().accentBorder,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <SvgIcon name="qr" size={24} color={tk().accent} />
        </View>
        <Text
          testID="qr-android-honest-notice"
          style={{
            fontSize: 12.5,
            lineHeight: 19,
            color: tk().muted,
            textAlign: "center",
          }}
        >
          {qrDecodingBusy()
            ? "正在通过原生 rqrr 引擎解析二维码…"
            : "无需按快门，对准电脑屏幕上的 OwlPeer 二维码瞬间自动识别并完成双向配对"}
        </Text>
        <View style={{ flexDirection: "row", gap: 8, width: "100%" }}>
          <View
            testID="qr-capture-camera-btn"
            onPress={() => {
              if (!qrDecodingBusy()) void startCameraQrScan();
            }}
            activeStyle={{ opacity: 0.85 }}
            style={{
              flex: 1,
              minHeight: 40,
              borderRadius: uiR(5),
              backgroundColor: tk().primaryBtn,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 8,
            }}
          >
            <Text style={{ fontSize: 12.5, fontWeight: "700", color: tk().primaryBtnFg }}>
              开启实时扫一扫
            </Text>
          </View>
          <View
            testID="qr-pick-gallery-btn"
            onPress={() => {
              if (!qrDecodingBusy()) void pickGalleryQrScan();
            }}
            activeStyle={{ backgroundColor: tk().press }}
            style={{
              flex: 1,
              minHeight: 40,
              borderRadius: uiR(5),
              backgroundColor: tk().raised,
              borderWidth: 1,
              borderColor: tk().borderStrong,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 8,
            }}
          >
            <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().text }}>
              从相册选二维码
            </Text>
          </View>
        </View>
        <View
          testID="qr-toggle-manual"
          onPress={() => qrManualInputOpen.set(!qrManualInputOpen())}
          activeStyle={{ backgroundColor: tk().press }}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: uiR(5),
            backgroundColor: qrManualInputOpen() ? tk().accentSoft : tk().raised,
            borderWidth: 1,
            borderColor: qrManualInputOpen() ? tk().accentBorder : tk().borderStrong,
          }}
        >
          <Text
            style={{
              fontSize: 11.5,
              fontWeight: "600",
              color: qrManualInputOpen() ? tk().accent : tk().text,
            }}
          >
            {qrManualInputOpen() ? "收起手动输入" : "手动粘贴配对链接"}
          </Text>
        </View>
      </View>
    );
  }

  const cornerColor = () => (scannerTorchOn() ? "#fbbf24" : "#22c55e");

  return (
    <View
      testID="qr-camera-viewfinder"
      style={{
        height: 210,
        borderRadius: uiR(5),
        backgroundColor: "#0a0c10",
        borderWidth: 1,
        borderColor: "#262b38",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        position: "relative",
      }}
    >
      {/* Subtle viewfinder frame box */}
      <View
        style={{
          width: 184,
          height: 184,
          position: "relative",
          borderWidth: 1,
          borderColor: "#ffffff18",
        }}
      >
        {/* Top-left bracket */}
        <View style={{ position: "absolute", top: -1, left: -1, width: 22, height: 3, backgroundColor: cornerColor() }} />
        <View style={{ position: "absolute", top: -1, left: -1, width: 3, height: 22, backgroundColor: cornerColor() }} />
        {/* Top-right bracket */}
        <View style={{ position: "absolute", top: -1, right: -1, width: 22, height: 3, backgroundColor: cornerColor() }} />
        <View style={{ position: "absolute", top: -1, right: -1, width: 3, height: 22, backgroundColor: cornerColor() }} />
        {/* Bottom-left bracket */}
        <View style={{ position: "absolute", bottom: -1, left: -1, width: 22, height: 3, backgroundColor: cornerColor() }} />
        <View style={{ position: "absolute", bottom: -1, left: -1, width: 3, height: 22, backgroundColor: cornerColor() }} />
        {/* Bottom-right bracket */}
        <View style={{ position: "absolute", bottom: -1, right: -1, width: 22, height: 3, backgroundColor: cornerColor() }} />
        <View style={{ position: "absolute", bottom: -1, right: -1, width: 3, height: 22, backgroundColor: cornerColor() }} />

        {/* Animated horizontal scan line */}
        <View
          style={{
            position: "absolute",
            left: 10,
            right: 10,
            top: 0,
            height: 2,
            backgroundColor: cornerColor(),
            transform: [{ translateY: scanY }],
          }}
        />

        {/* Center subtle hint */}
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 }}>
          <Text style={{ fontSize: 11.5, color: "#cbd5e1", textAlign: "center" }}>
            {scannerTorchOn() ? "补光已开启 · 对准二维码" : "对准电脑或另一台手机上的配对二维码"}
          </Text>
        </View>
      </View>

      {/* Bottom viewfinder overlay quick actions: Torch / Album / Paste */}
      <View
        style={{
          position: "absolute",
          bottom: 8,
          left: 10,
          right: 10,
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <View
          testID="qr-toggle-flash"
          onPress={() => scannerTorchOn.set(!scannerTorchOn())}
          style={{
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: uiR(5),
            backgroundColor: scannerTorchOn() ? "#fbbf2433" : "#ffffff18",
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
          }}
        >
          <SvgIcon name="flash" size={12} color={scannerTorchOn() ? "#fbbf24" : "#e2e8f0"} />
          <Text style={{ fontSize: 11, color: scannerTorchOn() ? "#fbbf24" : "#e2e8f0" }}>
            手电筒
          </Text>
        </View>

        <View style={{ flexDirection: "row", gap: 6 }}>
          <View
            testID="qr-pick-album"
            onPress={() => showToast("请选择包含配对二维码的图片", "info")}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: uiR(5),
              backgroundColor: "#ffffff18",
            }}
          >
            <Text style={{ fontSize: 11, color: "#e2e8f0" }}>相册</Text>
          </View>
          <View
            testID="qr-toggle-manual"
            onPress={() => qrManualInputOpen.set(!qrManualInputOpen())}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: uiR(5),
              backgroundColor: qrManualInputOpen() ? tk().accent : "#ffffff18",
            }}
          >
            <Text style={{ fontSize: 11, color: "#ffffff" }}>粘贴链接</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

export function FloatingSelectionAndClipboardBars() {
  const tk = tokens;
  const side = () => activePaneSide();
  const pane = () => getPaneSignal(side())();
  const selCount = () => pane().selectedUris.length;
  const clip = () => clipboard();

  return (
    <If when={activeTab() === "browse" && (selCount() > 0 || clip() !== null)}>
      <View
        style={{
          paddingHorizontal: 10,
          paddingTop: 6,
          paddingBottom: 8,
          backgroundColor: tk().toolbar,
          borderTopWidth: 1,
          borderTopColor: tk().border,
          gap: 6,
        }}
      >
        {/* Clipboard Paste Bar */}
        <If when={clip() !== null && selCount() === 0}>
          {() => (
            <View
              testID="floating-clipboard-bar"
              style={{
                backgroundColor: tk().raised,
                borderRadius: uiR(5),
                borderWidth: 1,
                borderColor: clip()!.mode === "move" ? tk().warnBorder : tk().accentBorder,
                paddingHorizontal: 10,
                paddingVertical: 7,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1 }}>
                <View
                  style={{
                    paddingHorizontal: 6,
                    paddingVertical: 1,
                    borderRadius: uiR(4),
                    backgroundColor: clip()!.mode === "move" ? tk().warnSoft : tk().accentSoft,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "700",
                      color: clip()!.mode === "move" ? tk().warn : tk().accent,
                    }}
                  >
                    {clip()!.mode === "move" ? "剪切" : "复制"}
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 12.5,
                    fontWeight: "600",
                    color: tk().text,
                    flexShrink: 1,
                    numberOfLines: 1,
                  }}
                >
                  {clip()!.entries.length} 项待粘贴
                </Text>
              </View>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <View
                  testID="clipboard-paste-btn"
                  onPress={() => pasteClipboardToPane(side())}
                  activeStyle={{ opacity: 0.85 }}
                  style={{
                    minHeight: 32,
                    paddingHorizontal: 12,
                    borderRadius: uiR(5),
                    backgroundColor: clip()!.mode === "move" ? tk().warn : tk().primaryBtn,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "600",
                      color: clip()!.mode === "move" ? "#ffffff" : tk().primaryBtnFg,
                    }}
                  >
                    {clip()!.mode === "move" ? "移动到此" : "粘贴到此"}
                  </Text>
                </View>
                <View
                  testID="clipboard-clear-btn"
                  onPress={() => clipboard.set(null)}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: uiR(5),
                    backgroundColor: tk().surface,
                    borderWidth: 1,
                    borderColor: tk().border,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <SvgIcon name="close" size={14} color={tk().faint} />
                </View>
              </View>
            </View>
          )}
        </If>

        {/* Multi-Select Bottom Action Bar */}
        <If when={selCount() > 0}>
          <View
            testID="floating-multiselect-bar"
            style={{
              backgroundColor: tk().raised,
              borderRadius: uiR(5),
              borderWidth: 1,
              borderColor: tk().borderStrong,
              paddingHorizontal: 8,
              paddingVertical: 8,
              gap: 7,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2, gap: 8 }}>
              <Text testID="multiselect-count" style={{ fontSize: 12, fontWeight: "700", color: tk().accent }}>
                已选 {selCount()} 项
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <If when={getSelectedEntries(side()).some((e) => isMediaFileEntry(e) !== null)}>
                  <View
                    testID="multiselect-add-playlist"
                    onPress={() => {
                      const added = addToMediaPlaylist(getSelectedEntries(side()), true);
                      if (added > 0) clearSelection(side());
                    }}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: uiR(5),
                      backgroundColor: tk().accentSoft,
                      borderWidth: 1,
                      borderColor: tk().accentBorder,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <SvgIcon name="mediaPlaylist" size={12} color={tk().accent} />
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().accent }}>加入列表</Text>
                  </View>
                </If>
                <View
                  testID="multiselect-select-all"
                  onPress={() => selectAllInPane(side())}
                  activeStyle={{ backgroundColor: tk().press }}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: uiR(5),
                    backgroundColor: tk().surface,
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                  }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().text }}>全选</Text>
                </View>
                <View
                  testID="multiselect-invert"
                  onPress={() => invertSelectionInPane(side())}
                  activeStyle={{ backgroundColor: tk().press }}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: uiR(5),
                    backgroundColor: tk().surface,
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                  }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().text }}>反选</Text>
                </View>
                <View
                  testID="multiselect-clear"
                  onPress={() => clearSelection(side())}
                  activeStyle={{ backgroundColor: tk().press }}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: uiR(5),
                    backgroundColor: tk().surface,
                    borderWidth: 1,
                    borderColor: tk().border,
                  }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().faint }}>取消</Text>
                </View>
              </View>
            </View>

            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 5 }}>
              {(
                [
                  {
                    id: "copy",
                    label: "复制",
                    icon: "copy" as IconName,
                    color: tk().text,
                    onPress: () => setClipboardEntries("copy", side(), getSelectedEntries(side())),
                  },
                  {
                    id: "cut",
                    label: "剪切",
                    icon: "cut" as IconName,
                    color: tk().warn,
                    onPress: () => setClipboardEntries("move", side(), getSelectedEntries(side())),
                  },
                  {
                    id: "ext",
                    label: "外接盘",
                    icon: "hdd" as IconName,
                    color: tk().ok,
                    onPress: () =>
                      sendToVolumeModal.set({ entries: getSelectedEntries(side()), sourcePane: side() }),
                  },
                  {
                    id: "send",
                    label: "发设备",
                    icon: "remote" as IconName,
                    color: tk().accent,
                    onPress: () =>
                      sendToPeerModal.set({ entries: getSelectedEntries(side()), sourcePane: side() }),
                  },
                  {
                    id: "zip",
                    label: "压缩",
                    icon: "zip" as IconName,
                    color: tk().amber,
                    onPress: () => {
                      const entries = getSelectedEntries(side());
                      const res = runOperation({
                        kind: "compress_zip",
                        parentUri: pane().currentUri,
                        entries,
                        archiveName: `Archive_${entries.length}items.zip`,
                      });
                      if (res.ok) clearSelection(side());
                    },
                  },
                  {
                    id: "delete",
                    label: "删除",
                    icon: "trash" as IconName,
                    color: tk().danger,
                    onPress: () => requestDeleteEntries(side(), getSelectedEntries(side())),
                  },
                ] as const
              ).map((act) => (
                <View
                  testID={`multiselect-act-${act.id}`}
                  onPress={act.onPress}
                  activeStyle={{ backgroundColor: tk().press }}
                  style={{
                    flex: 1,
                    minHeight: 44,
                    borderRadius: uiR(5),
                    backgroundColor: tk().surface,
                    borderWidth: 1,
                    borderColor: tk().border,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 2,
                    paddingHorizontal: 2,
                  }}
                >
                  <SvgIcon name={act.icon} size={15} color={act.color} />
                  <Text style={{ fontSize: 10.5, fontWeight: "600", color: act.color }}>
                    {act.label}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        </If>
      </View>
    </If>
  );
}

export function MobileOverlays() {
  const tk = tokens;

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        pointerEvents: "box-none",
        zIndex: 45,
      }}
    >
      {/* 1. File Action BottomSheet */}
      <If when={actionSheetEntry() !== null}>
        {() => {
          const target = () => actionSheetEntry()!;
          const close = () => actionSheetEntry.set(null);
          const actions: {
            id: string;
            label: string;
            icon: IconName;
            danger?: boolean;
            onPress: () => void;
          }[] = [
            ...(isApkFileEntry(target().entry)
              ? [
                  {
                    id: "install-apk",
                    label: "安装应用",
                    icon: "apk" as IconName,
                    onPress: () => {
                      const { entry } = target();
                      close();
                      void installApkEntry(entry);
                    },
                  },
                ]
              : []),
            ...(target().entry.kind === "file"
              ? [
                  {
                    id: "open-with",
                    label: "用其他应用打开",
                    icon: "open" as IconName,
                    onPress: () => {
                      const { entry } = target();
                      close();
                      void openEntryWithSystemApp(entry);
                    },
                  },
                ]
              : []),
            ...(isMediaFileEntry(target().entry) !== null
              ? [
                  {
                    id: "playlist",
                    label: "加入播放列表",
                    icon: "mediaPlaylist" as IconName,
                    onPress: () => {
                      const { entry } = target();
                      close();
                      addToMediaPlaylist([entry], true);
                    },
                  },
                ]
              : []),
            {
              id: "copy",
              label: "复制",
              icon: "copy",
              onPress: () => {
                const { pane, entry } = target();
                close();
                setClipboardEntries("copy", pane, [entry]);
                if (activeTab() !== "browse") activeTab.set("browse");
              },
            },
            {
              id: "cut",
              label: "剪切",
              icon: "cut",
              onPress: () => {
                const { pane, entry } = target();
                close();
                setClipboardEntries("move", pane, [entry]);
                if (activeTab() !== "browse") activeTab.set("browse");
              },
            },
            {
              id: "send-ext",
              label: "发送到外接驱动器",
              icon: "hdd",
              onPress: () => {
                const { pane, entry } = target();
                close();
                sendToVolumeModal.set({ entries: [entry], sourcePane: pane });
              },
            },
            {
              id: "send",
              label: "发送到配对设备",
              icon: "remote",
              onPress: () => {
                const { pane, entry } = target();
                close();
                sendToPeerModal.set({ entries: [entry], sourcePane: pane });
              },
            },
            {
              id: "rename",
              label: "重命名",
              icon: "rename",
              onPress: () => {
                const { pane, entry } = target();
                close();
                renameModal.set({ pane, entry, draft: entry.name });
              },
            },
            {
              id: "zip",
              label: "压缩为 ZIP",
              icon: "zip",
              onPress: () => {
                const { entry } = target();
                close();
                runOperation({
                  kind: "compress_zip",
                  parentUri: entry.parentUri,
                  entries: [entry],
                  archiveName: `${entry.name}.zip`,
                });
              },
            },
            {
              id: "multiselect",
              label: "进入多选",
              icon: "check",
              onPress: () => {
                const { pane, entry } = target();
                close();
                if (activeTab() !== "browse") activeTab.set("browse");
                enterMultiSelectWith(pane, entry.uri);
              },
            },
            {
              id: "details",
              label: "预览与属性",
              icon: "info",
              onPress: () => {
                const { entry } = target();
                close();
                previewEntry.set(entry);
              },
            },
            {
              id: "delete",
              label: "永久删除",
              icon: "trash",
              danger: true,
              onPress: () => {
                const { pane, entry } = target();
                close();
                requestDeleteEntries(pane, [entry]);
              },
            },
          ];

          return (
            <SheetBackdrop testID="file-action-sheet" onClose={close}>
              <View
                style={{
                  backgroundColor: tk().raised,
                  borderTopLeftRadius: uiR(6),
                  borderTopRightRadius: uiR(6),
                  borderTopWidth: 1,
                  borderColor: tk().borderStrong,
                  paddingHorizontal: 12,
                  paddingTop: 10,
                  paddingBottom: 16,
                  gap: 4,
                  maxHeight: 520,
                }}
              >
                <View style={{ paddingHorizontal: 4, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: tk().border }}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: tk().text, numberOfLines: 1 }}>
                    {target().entry.name}
                  </Text>
                  <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                    {target().entry.kind === "dir"
                      ? `文件夹 · ${target().entry.modifiedAt}`
                      : `${formatBytes(target().entry.size)} · ${target().entry.modifiedAt}`}
                  </Text>
                </View>

                <Scroll style={{ maxHeight: 400 }}>
                  <View style={{ gap: 2 }}>
                    <Each of={actions} key={(a) => a.id}>
                      {(act) => (
                        <View
                          testID={`sheet-action-${act().id}`}
                          onPress={act().onPress}
                          activeStyle={{ backgroundColor: tk().press }}
                          style={{
                            minHeight: 44,
                            paddingHorizontal: 10,
                            borderRadius: uiR(5),
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 11,
                          }}
                        >
                          <SvgIcon
                            name={act().icon}
                            size={16}
                            color={act().danger ? tk().danger : tk().iconFg}
                          />
                          <Text
                            style={{
                              fontSize: 13.5,
                              fontWeight: "500",
                              color: act().danger ? tk().danger : tk().text,
                            }}
                          >
                            {act().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </Scroll>
              </View>
            </SheetBackdrop>
          );
        }}
      </If>

      {/* 2. Send to External Volume Picker */}
      <If when={sendToVolumeModal() !== null}>
        {() => {
          const payload = () => sendToVolumeModal()!;
          const close = () => sendToVolumeModal.set(null);
          return (
            <SheetBackdrop testID="send-volume-sheet" onClose={close}>
              <View
                style={{
                  backgroundColor: tk().raised,
                  borderTopLeftRadius: uiR(6),
                  borderTopRightRadius: uiR(6),
                  borderTopWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 14,
                  gap: 8,
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: "700", color: tk().text }}>
                  选择目标驱动器 ({payload().entries.length} 项)
                </Text>
                <If
                  when={attachedVolumes().length > 0}
                  else={<Text style={{ fontSize: 12.5, color: tk().faint }}>未检测到外接驱动器</Text>}
                >
                  <Each of={attachedVolumes()} key={(v) => v.id}>
                    {(vol) => (
                      <View
                        testID={`send-ext-target-${vol().id}`}
                        onPress={() => {
                          if (vol().permissionMode === "needs_grant") {
                            close();
                            safGrantModal.set(vol());
                            return;
                          }
                          const res = runOperation({
                            kind: "copy_or_move",
                            mode: "copy",
                            entries: payload().entries,
                            targetDirUri: vol().rootUri,
                            targetLabel: vol().shortTabLabel,
                            conflictPolicy: conflictPolicy(),
                          });
                          close();
                          if (res.ok) clearSelection(payload().sourcePane);
                        }}
                        activeStyle={{ backgroundColor: tk().press }}
                        style={{
                          minHeight: 46,
                          paddingHorizontal: 10,
                          borderRadius: uiR(5),
                          backgroundColor: tk().surface,
                          borderWidth: 1,
                          borderColor: tk().border,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 10,
                        }}
                      >
                        <SvgIcon
                          name={vol().mediaKind === "SSD" ? "hdd" : vol().mediaKind === "SD" ? "sd" : "usb"}
                          size={17}
                          color={tk().ok}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 13, fontWeight: "600", color: tk().text }}>
                            {vol().shortTabLabel}
                          </Text>
                          <Text style={{ fontSize: 11, color: tk().faint }}>
                            {vol().permissionMode === "needs_grant" ? "需授权访问" : vol().fsType}
                          </Text>
                        </View>
                        <SvgIcon name="chevronRight" size={14} color={tk().faint} />
                      </View>
                    )}
                  </Each>
                </If>
              </View>
            </SheetBackdrop>
          );
        }}
      </If>

      {/* 3. Send to Paired Peer Picker */}
      <If when={sendToPeerModal() !== null}>
        {() => {
          const payload = () => sendToPeerModal()!;
          const close = () => sendToPeerModal.set(null);
          return (
            <SheetBackdrop testID="send-peer-sheet" onClose={close}>
              <View
                style={{
                  backgroundColor: tk().raised,
                  borderTopLeftRadius: uiR(6),
                  borderTopRightRadius: uiR(6),
                  borderTopWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 14,
                  gap: 8,
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: "700", color: tk().text }}>
                  发送到设备 ({payload().entries.length} 项)
                </Text>
                <Each of={peers()} key={(p) => p.hostId}>
                  {(p) => (
                    <View
                      testID={`send-target-${p().hostId}`}
                      onPress={() => {
                        const res = runOperation({
                          kind: "send_to_peer",
                          entries: payload().entries,
                          peer: p(),
                          targetDirUri: p().rootUri,
                        });
                        close();
                        clearSelection(payload().sourcePane);
                        if (res.ok) {
                          activeTab.set("transfer");
                          transferSubTab.set("queue");
                        }
                      }}
                      activeStyle={{ backgroundColor: tk().press }}
                      style={{
                        minHeight: 48,
                        paddingHorizontal: 10,
                        borderRadius: uiR(5),
                        backgroundColor: tk().surface,
                        borderWidth: 1,
                        borderColor: tk().border,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <SvgIcon
                        name={p().platform === "windows" ? "monitor" : "phone"}
                        size={17}
                        color={tk().iconFg}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 13, fontWeight: "600", color: tk().text }}>
                          {p().name}
                        </Text>
                        <Text style={{ fontSize: 11, color: tk().faint }}>
                          {p().transport === "lan_direct"
                            ? "LAN 直连"
                            : p().transport === "p2p_holepunch"
                              ? "P2P 直连"
                              : "离线"}
                        </Text>
                      </View>
                      <SvgIcon name="chevronRight" size={14} color={tk().faint} />
                    </View>
                  )}
                </Each>
              </View>
            </SheetBackdrop>
          );
        }}
      </If>

      {/* 4. Camera-First QR Scanner + My QR Dual-Tab Modal */}
      <If when={qrModalOpen()}>
        {() => {
          const qrData = () => encodeQrCode(myPairingOfferUri(), "M");
          const qrCellPx = () => Math.max(2, Math.floor(184 / qrData().size));
          const qrQuietPx = () => qrCellPx() * 4;
          const qrRects = () => {
            const m = qrData();
            const px = qrCellPx();
            const runs = qrMatrixToRowRuns(m);
            const rects: { k: string; top: number; left: number; w: number; h: number }[] = [];
            for (let r = 0; r < runs.length; r++) {
              const row = runs[r];
              for (let i = 0; i < row.length; i++) {
                const run = row[i];
                rects.push({
                  k: `${r}:${run.col}`,
                  top: r * px,
                  left: run.col * px,
                  w: run.len * px,
                  h: px,
                });
              }
            }
            return rects;
          };
          const close = () => {
            stopCameraQrScan();
            qrModalOpen.set(false);
          };
          return (
            <ModalBackdrop testID="qr-pairing-modal" onClose={close}>
              <View
                style={{
                  width: "100%",
                  maxWidth: 380,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(6),
                  borderWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 14,
                  gap: 12,
                }}
              >
                {/* Header + Dual Tabs: 扫一扫 (Default) | 我的二维码 */}
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <View style={{ flexDirection: "row", gap: 4, flex: 1 }}>
                    <View
                      testID="qr-tab-scan"
                      onPress={() => qrModalTab.set("scan")}
                      style={{
                        flex: 1,
                        minHeight: 34,
                        borderRadius: uiR(5),
                        backgroundColor: qrModalTab() === "scan" ? tk().primaryBtn : tk().surface,
                        borderWidth: 1,
                        borderColor: qrModalTab() === "scan" ? tk().primaryBtn : tk().border,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: "600",
                          color: qrModalTab() === "scan" ? tk().primaryBtnFg : tk().muted,
                        }}
                      >
                        扫一扫
                      </Text>
                    </View>
                    <View
                      testID="qr-tab-myqr"
                      onPress={() => qrModalTab.set("myqr")}
                      style={{
                        flex: 1,
                        minHeight: 34,
                        borderRadius: uiR(5),
                        backgroundColor: qrModalTab() === "myqr" ? tk().primaryBtn : tk().surface,
                        borderWidth: 1,
                        borderColor: qrModalTab() === "myqr" ? tk().primaryBtn : tk().border,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: "600",
                          color: qrModalTab() === "myqr" ? tk().primaryBtnFg : tk().muted,
                        }}
                      >
                        我的二维码
                      </Text>
                    </View>
                  </View>

                  <View onPress={close} style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
                    <SvgIcon name="close" size={16} color={tk().faint} />
                  </View>
                </View>

                {/* TAB 1: SCAN CAMERA VIEWFINDER (Default) */}
                <If when={qrModalTab() === "scan"}>
                  <View testID="qr-scan-pane" style={{ gap: 10 }}>
                    <CameraViewfinder />

                    <If when={qrManualInputOpen()}>
                      <View style={{ flexDirection: "row", gap: 6 }}>
                        <Input
                          testID="qr-offer-input"
                          value={qrPairInput()}
                          onChange={(e) => qrPairInput.set(e.value)}
                          placeholder="owlpeer://offer?v=1&id=owl_..."
                          style={{
                            flex: 1,
                            backgroundColor: tk().surface,
                            borderRadius: uiR(5),
                            borderWidth: 1,
                            borderColor: tk().borderStrong,
                            paddingHorizontal: 8,
                            paddingVertical: 6,
                            fontSize: 11.5,
                            fontFamily: FONT_MONO,
                            ...inputTextColors(),
                          }}
                        />
                        <View
                          testID="qr-pair-submit"
                          onPress={() => pairWithOfferUri(qrPairInput())}
                          style={{
                            paddingHorizontal: 12,
                            borderRadius: uiR(5),
                            backgroundColor: tk().accent,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "600", color: tk().accentFg }}>配对</Text>
                        </View>
                      </View>
                    </If>

                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <View
                        testID="qr-import-clipboard"
                        onPress={() => {
                          importOfferFromClipboard().catch(() => {});
                        }}
                        activeStyle={{ opacity: 0.85 }}
                        style={{
                          flex: 1,
                          minHeight: 40,
                          borderRadius: uiR(5),
                          backgroundColor: tk().primaryBtn,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: 12.5, fontWeight: "700", color: tk().primaryBtnFg }}>
                          从剪贴板导入配对
                        </Text>
                      </View>
                      <If when={!isRealAndroidRuntime()}>
                        <View
                          testID="qr-simulate-scan"
                          onPress={() => {
                            pairWithOfferUri(
                              "owlpeer://offer?v=1&id=owl_LaptopPro9aBc3De&pub=z8X2cV5bN7mK1jH4gF6dS9aP0oI3uY2tR5eW8qA1&direct=192.168.31.55:19427&signal=wss%3A%2F%2Fsignal.owl-selfhosted.example%2Fsignal&token=scan_once_7788&name=ThinkPad%20X1",
                            );
                          }}
                          style={{
                            flex: 1,
                            minHeight: 40,
                            borderRadius: uiR(5),
                            backgroundColor: tk().surface,
                            borderWidth: 1,
                            borderColor: tk().borderStrong,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "600", color: tk().accent }}>
                            模拟扫码配对
                          </Text>
                        </View>
                      </If>
                    </View>
                  </View>
                </If>

                {/* TAB 2: MY QR CODE (ISO/IEC 18004 standard scannable QR with >= 4-module Quiet Zone) */}
                <If when={qrModalTab() === "myqr"}>
                  <View testID="qr-myqr-pane" style={{ alignItems: "center", gap: 10 }}>
                    <View
                      testID="qr-myqr-code"
                      style={{
                        padding: qrQuietPx(),
                        borderRadius: uiR(5),
                        backgroundColor: "#ffffff",
                        borderWidth: 1,
                        borderColor: tk().borderStrong,
                      }}
                    >
                      <View
                        style={{
                          width: qrData().size * qrCellPx(),
                          height: qrData().size * qrCellPx(),
                          position: "relative",
                          backgroundColor: "#ffffff",
                        }}
                      >
                        <Each of={qrRects()} key={(rect) => rect.k}>
                          {(rect) => (
                            <View
                              style={{
                                position: "absolute",
                                top: rect().top,
                                left: rect().left,
                                width: rect().w,
                                height: rect().h,
                                backgroundColor: "#000000",
                              }}
                            />
                          )}
                        </Each>
                      </View>
                    </View>
                    <Text style={{ fontSize: 12, color: tk().faint, textAlign: "center" }}>
                      使用另一台手机扫描此二维码建立配对
                    </Text>
                    <View
                      testID="qr-copy-my-link"
                      onPress={async () => {
                        try {
                          await Clipboard.writeText(myPairingOfferUri());
                        } catch {}
                        showToast("已复制配对链接", "ok");
                      }}
                      style={{
                        width: "100%",
                        minHeight: 36,
                        borderRadius: uiR(5),
                        backgroundColor: tk().surface,
                        borderWidth: 1,
                        borderColor: tk().borderStrong,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().text }}>
                        复制配对链接
                      </Text>
                    </View>
                  </View>
                </If>
              </View>
            </ModalBackdrop>
          );
        }}
      </If>

      {/* 4b. LAN 6-Digit Short Code Pairing Modal */}
      <If when={lanPairModalPeer() !== null}>
        {() => {
          const targetPeer = () => lanPairModalPeer()!;
          const close = () => {
            lanPairModalPeer.set(null);
            lanPairError.set(null);
          };
          return (
            <ModalBackdrop testID="lan-pair-code-modal" onClose={close}>
              <View
                style={{
                  width: "100%",
                  maxWidth: 360,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(6),
                  borderWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 16,
                  gap: 12,
                }}
              >
                <View style={{ gap: 3 }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: tk().text }}>
                    配对「{targetPeer().name}」
                  </Text>
                  <Text style={{ fontSize: 11.5, fontFamily: FONT_MONO, color: tk().faint }}>
                    {targetPeer().direct[0] ?? `${targetPeer().ip}:${targetPeer().port}`}
                  </Text>
                </View>

                <Text style={{ fontSize: 12.5, color: tk().muted, lineHeight: 18 }}>
                  请输入电脑端 OwlPeer 窗口中生成的 6 位数字配对码（单次有效，全程端到端加密）：
                </Text>

                <Input
                  testID="lan-pair-code-input"
                  value={lanPairCodeDraft()}
                  onChange={(e) => {
                    lanPairCodeDraft.set(e.value.replace(/[^\d\s]/g, "").slice(0, 7));
                    if (lanPairError()) lanPairError.set(null);
                  }}
                  placeholder="例如 482916"
                  style={{
                    backgroundColor: tk().surface,
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: lanPairError() ? tk().danger : tk().accentBorder,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    fontSize: 22,
                    fontWeight: "700",
                    fontFamily: FONT_MONO,
                    textAlign: "center",
                    letterSpacing: 4,
                    ...inputTextColors(),
                  }}
                />

                <If when={Boolean(lanPairError())}>
                  <Text testID="lan-pair-code-error" style={{ fontSize: 12, color: tk().danger }}>
                    {lanPairError()}
                  </Text>
                </If>

                <View style={{ flexDirection: "row", gap: 8 }}>
                  <View
                    testID="lan-pair-code-cancel"
                    onPress={close}
                    style={{
                      flex: 1,
                      minHeight: 38,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>取消</Text>
                  </View>
                  <View
                    testID="lan-pair-code-submit"
                    onPress={() => {
                      if (!lanPairingBusy()) {
                        void pairWithLanPeerCode(targetPeer(), lanPairCodeDraft());
                      }
                    }}
                    activeStyle={{ opacity: 0.85 }}
                    style={{
                      flex: 1,
                      minHeight: 38,
                      borderRadius: uiR(5),
                      backgroundColor: tk().primaryBtn,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: lanPairingBusy() ? 0.7 : 1,
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "700", color: tk().primaryBtnFg }}>
                      {lanPairingBusy() ? "正在加密握手…" : "连接配对"}
                    </Text>
                  </View>
                </View>
              </View>
            </ModalBackdrop>
          );
        }}
      </If>

      {/* 5. SAF Grant Modal */}
      <If when={safGrantModal() !== null}>
        {() => {
          const vol = () => safGrantModal()!;
          const close = () => safGrantModal.set(null);
          return (
            <ModalBackdrop testID="saf-grant-modal" onClose={close}>
              <View
                style={{
                  width: "100%",
                  maxWidth: 360,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(6),
                  borderWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 15,
                  gap: 11,
                }}
              >
                <Text style={{ fontSize: 14.5, fontWeight: "700", color: tk().text }}>
                  授权访问「{vol().label}」
                </Text>
                <Text style={{ fontSize: 12.5, color: tk().muted }}>
                  首次访问该外接存储需要授予目录读写权限，授权后下次插入自动生效。
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <View
                    onPress={close}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>取消</Text>
                  </View>
                  <View
                    testID="saf-grant-confirm"
                    onPress={() => grantSafPermission(vol().id)}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().primaryBtn,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().primaryBtnFg }}>
                      立即授权
                    </Text>
                  </View>
                </View>
              </View>
            </ModalBackdrop>
          );
        }}
      </If>

      {/* 6. Safe Eject Modal */}
      <If when={ejectConfirmModal() !== null}>
        {() => {
          const modal = () => ejectConfirmModal()!;
          const close = () => ejectConfirmModal.set(null);
          return (
            <ModalBackdrop testID="eject-confirm-modal" onClose={close}>
              <View
                style={{
                  width: "100%",
                  maxWidth: 360,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(6),
                  borderWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 15,
                  gap: 11,
                }}
              >
                <Text style={{ fontSize: 14.5, fontWeight: "700", color: tk().text }}>
                  安全弹出「{modal().volume.label}」
                </Text>
                <If
                  when={Boolean(modal().warning)}
                  else={
                    <Text style={{ fontSize: 12.5, color: tk().muted }}>
                      确认安全卸载 {modal().volume.mountPath} 后再拔出设备。
                    </Text>
                  }
                >
                  <View
                    style={{
                      padding: 9,
                      borderRadius: uiR(5),
                      backgroundColor: tk().warnSoft,
                      borderWidth: 1,
                      borderColor: tk().warnBorder,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: tk().warn, fontWeight: "600" }}>
                      {modal().warning}
                    </Text>
                  </View>
                </If>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <View
                    onPress={close}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>取消</Text>
                  </View>
                  <View
                    testID="eject-confirm-btn"
                    onPress={() => confirmSafeEject(modal().volume.id, Boolean(modal().warning))}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: modal().warning ? tk().warn : tk().primaryBtn,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontWeight: "600",
                        color: modal().warning ? "#ffffff" : tk().primaryBtnFg,
                      }}
                    >
                      {modal().warning ? "暂停并弹出" : "安全弹出"}
                    </Text>
                  </View>
                </View>
              </View>
            </ModalBackdrop>
          );
        }}
      </If>

      {/* 7. Mkdir / Rename / Delete / Share / Preview */}
      <If when={newFolderModal() !== null}>
        {() => {
          const modal = () => newFolderModal()!;
          const close = () => newFolderModal.set(null);
          return (
            <ModalBackdrop testID="mkdir-modal" onClose={close}>
              <View
                style={{
                  width: "100%",
                  maxWidth: 340,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(6),
                  borderWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 14,
                  gap: 11,
                }}
              >
                <Text style={{ fontSize: 14.5, fontWeight: "700", color: tk().text }}>新建文件夹</Text>
                <Input
                  testID="mkdir-input"
                  value={modal().draft}
                  onChange={(e) => newFolderModal.set({ ...modal(), draft: e.value })}
                  placeholder="文件夹名称"
                  style={{
                    backgroundColor: tk().surface,
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                    paddingHorizontal: 9,
                    paddingVertical: 8,
                    fontSize: 13.5,
                    ...inputTextColors(),
                  }}
                />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <View
                    onPress={close}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>取消</Text>
                  </View>
                  <View
                    testID="mkdir-confirm"
                    onPress={() => {
                      const res = runOperation({
                        kind: "mkdir",
                        parentUri: modal().parentUri,
                        name: modal().draft,
                      });
                      if (res.ok) close();
                    }}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().primaryBtn,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().primaryBtnFg }}>创建</Text>
                  </View>
                </View>
              </View>
            </ModalBackdrop>
          );
        }}
      </If>

      <If when={renameModal() !== null}>
        {() => {
          const modal = () => renameModal()!;
          const close = () => renameModal.set(null);
          return (
            <ModalBackdrop testID="rename-modal" onClose={close}>
              <View
                style={{
                  width: "100%",
                  maxWidth: 340,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(6),
                  borderWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 14,
                  gap: 11,
                }}
              >
                <Text style={{ fontSize: 14.5, fontWeight: "700", color: tk().text }}>重命名</Text>
                <Input
                  testID="rename-input"
                  value={modal().draft}
                  onChange={(e) => renameModal.set({ ...modal(), draft: e.value })}
                  style={{
                    backgroundColor: tk().surface,
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                    paddingHorizontal: 9,
                    paddingVertical: 8,
                    fontSize: 13.5,
                    ...inputTextColors(),
                  }}
                />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <View
                    onPress={close}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>取消</Text>
                  </View>
                  <View
                    testID="rename-confirm"
                    onPress={() => {
                      const res = runOperation({
                        kind: "rename",
                        entryUri: modal().entry.uri,
                        newName: modal().draft,
                      });
                      if (res.ok) close();
                    }}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().primaryBtn,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().primaryBtnFg }}>确定</Text>
                  </View>
                </View>
              </View>
            </ModalBackdrop>
          );
        }}
      </If>

      <If when={deleteConfirmModal() !== null}>
        {() => {
          const modal = () => deleteConfirmModal()!;
          const close = () => deleteConfirmModal.set(null);
          return (
            <ModalBackdrop testID="delete-confirm-modal" onClose={close}>
              <View
                style={{
                  width: "100%",
                  maxWidth: 340,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(6),
                  borderWidth: 1,
                  borderColor: tk().dangerBorder,
                  padding: 14,
                  gap: 11,
                }}
              >
                <Text style={{ fontSize: 14.5, fontWeight: "700", color: tk().danger }}>
                  永久删除 {modal().entries.length} 项？
                </Text>
                <Text style={{ fontSize: 12.5, color: tk().muted }}>
                  删除后无法恢复。
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <View
                    onPress={close}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>取消</Text>
                  </View>
                  <View
                    testID="delete-confirm-btn"
                    onPress={() => {
                      const res = runOperation({
                        kind: "delete_permanent",
                        entries: modal().entries,
                      });
                      if (res.ok) {
                        clearSelection(modal().pane);
                        close();
                      }
                    }}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().danger,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: "#ffffff" }}>永久删除</Text>
                  </View>
                </View>
              </View>
            </ModalBackdrop>
          );
        }}
      </If>

      <If when={incomingShareModal() !== null}>
        {() => {
          const payload = () => incomingShareModal()!;
          const close = () => incomingShareModal.set(null);
          return (
            <SheetBackdrop testID="incoming-share-modal" onClose={close}>
              <View
                style={{
                  backgroundColor: tk().raised,
                  borderTopLeftRadius: uiR(6),
                  borderTopRightRadius: uiR(6),
                  borderTopWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 14,
                  gap: 9,
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: "700", color: tk().text }}>
                  收到分享 ({payload().items.length} 个文件)
                </Text>
                <View style={{ gap: 3, padding: 9, borderRadius: uiR(5), backgroundColor: tk().surface, borderWidth: 1, borderColor: tk().border }}>
                  <Each of={payload().items} key={(i) => i.name}>
                    {(it) => (
                      <Text style={{ fontSize: 12, color: tk().text }}>
                        • {it().name} ({formatBytes(it().size)})
                      </Text>
                    )}
                  </Each>
                </View>
                <View style={{ gap: 6 }}>
                  <View
                    testID="share-dest-local"
                    onPress={() => acceptIncomingShare(payload(), "local_download")}
                    style={{
                      minHeight: 38,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().borderStrong,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().text }}>保存到下载目录</Text>
                  </View>
                  <View
                    testID="share-dest-ssd"
                    onPress={() => acceptIncomingShare(payload(), "external_ssd")}
                    style={{
                      minHeight: 38,
                      borderRadius: uiR(5),
                      backgroundColor: tk().okSoft,
                      borderWidth: 1,
                      borderColor: tk().okBorder,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().ok }}>保存到外接 SSD</Text>
                  </View>
                  <View
                    testID="share-dest-peer"
                    onPress={() => acceptIncomingShare(payload(), "peer_studio_pc")}
                    style={{
                      minHeight: 38,
                      borderRadius: uiR(5),
                      backgroundColor: tk().primaryBtn,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().primaryBtnFg }}>发送到 Studio PC</Text>
                  </View>
                </View>
              </View>
            </SheetBackdrop>
          );
        }}
      </If>

      {/* Android All-Files Access Permission Guide Modal */}
      <If when={storagePermissionPromptOpen()}>
        {() => {
          const dismiss = () => {
            storagePermissionPromptDismissed.set(true);
            storagePermissionPromptOpen.set(false);
          };
          return (
            <ModalBackdrop testID="storage-permission-modal" onClose={dismiss}>
              <View
                style={{
                  width: "100%",
                  maxWidth: 380,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(6),
                  borderWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 16,
                  gap: 12,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <SvgIcon name="alert" size={18} color={tk().warn} />
                  <Text style={{ fontSize: 15, fontWeight: "700", color: tk().text, flex: 1 }}>
                    需要「所有文件访问权限」
                  </Text>
                </View>

                <Text style={{ fontSize: 12.5, lineHeight: 19, color: tk().muted }}>
                  Android 11 及以上系统默认会隐藏手机里的所有文件（因此文件数量会显示为 0）。请按以下两步开启权限：
                </Text>

                <View
                  style={{
                    backgroundColor: tk().surface,
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: tk().border,
                    padding: 10,
                    gap: 6,
                  }}
                >
                  <Text style={{ fontSize: 12, lineHeight: 18, color: tk().text }}>
                    1. 点击下方按钮一键直达 OwlCommander 专属「允许管理所有文件」开关页并打开授权。
                  </Text>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: tk().text }}>
                    2. 返回本应用即可自动刷新文件列表（也可点击下方「我已开启，重新扫描」立即扫描）。
                  </Text>
                </View>

                <View style={{ gap: 8 }}>
                  <View
                    testID="storage-perm-open-settings"
                    onPress={() => openAndroidStorageSettings()}
                    activeStyle={{ opacity: 0.85 }}
                    style={{
                      minHeight: 40,
                      borderRadius: uiR(5),
                      backgroundColor: tk().primaryBtn,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: "700", color: tk().primaryBtnFg }}>
                      去系统设置开启
                    </Text>
                  </View>

                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <View
                      testID="storage-perm-rescan"
                      onPress={() => {
                        if (!rescanningStorage()) {
                          rescanNativeAndroidStorage(true);
                        }
                      }}
                      activeStyle={{ backgroundColor: tk().press }}
                      style={{
                        flex: 1,
                        minHeight: 36,
                        borderRadius: uiR(5),
                        backgroundColor: rescanningStorage() ? tk().accentSoft : tk().surface,
                        borderWidth: 1,
                        borderColor: rescanningStorage() ? tk().accentBorder : tk().borderStrong,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: rescanningStorage() ? 0.86 : 1,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: "600",
                          color: rescanningStorage() ? tk().accent : tk().text,
                        }}
                      >
                        {rescanningStorage() ? "正在扫描…" : "我已开启，重新扫描"}
                      </Text>
                    </View>
                    <View
                      testID="storage-perm-dismiss"
                      onPress={dismiss}
                      activeStyle={{ backgroundColor: tk().press }}
                      style={{
                        paddingHorizontal: 14,
                        minHeight: 36,
                        borderRadius: uiR(5),
                        backgroundColor: tk().surface,
                        borderWidth: 1,
                        borderColor: tk().border,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>
                        稍后再说
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            </ModalBackdrop>
          );
        }}
      </If>

      {/* TopBar App / OTA Update Modal */}
      <If when={updateModalOpen()}>
        {() => {
          const close = () => updateModalOpen.set(false);
          const shell = getSafeShellInfo();
          const runPkg = getSafeRunningPackage();
          const st = () => updaterStatus();
          const pct = () => {
            const tot = downloadTotal();
            if (!tot || tot <= 0) return 0;
            return Math.min(100, Math.round((downloadReceived() / tot) * 100));
          };
          const statusBg = () =>
            st() === "ready_restart"
              ? tk().okSoft
              : st() === "error"
                ? tk().dangerSoft
                : st() === "available" || st() === "downloading"
                  ? tk().accentSoft
                  : tk().surface;
          const statusBorder = () =>
            st() === "ready_restart"
              ? tk().okBorder
              : st() === "error"
                ? tk().dangerBorder
                : st() === "available" || st() === "downloading"
                  ? tk().accentBorder
                  : tk().border;
          const statusFg = () =>
            st() === "ready_restart"
              ? tk().ok
              : st() === "error"
                ? tk().danger
                : st() === "available" || st() === "downloading"
                  ? tk().accent
                  : tk().text;

          return (
            <ModalBackdrop testID="header-update-modal" onClose={close}>
              <View
                style={{
                  width: "100%",
                  maxWidth: 380,
                  backgroundColor: tk().raised,
                  borderRadius: uiR(6),
                  borderWidth: 1,
                  borderColor: tk().borderStrong,
                  padding: 16,
                  gap: 12,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <SvgIcon
                      name={
                        st() === "available"
                          ? "download"
                          : st() === "ready_restart"
                            ? "check"
                            : "refresh"
                      }
                      size={17}
                      color={st() === "ready_restart" || st() === "available" ? tk().ok : tk().accent}
                    />
                    <Text style={{ fontSize: 15, fontWeight: "700", color: tk().text }}>
                      应用更新
                    </Text>
                  </View>
                  <View
                    testID="header-update-close-x"
                    onPress={close}
                    style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}
                  >
                    <SvgIcon name="close" size={15} color={tk().faint} />
                  </View>
                </View>

                <View style={{ gap: 2 }}>
                  <Text style={{ fontSize: 12, fontFamily: FONT_MONO, color: tk().muted }}>
                    {`当前版本：v${shell.version ?? "0.2.1"} · 底座 Build ${shell.build ?? 1}${runPkg ? ` · 热更新 Build ${runPkg.build}` : ""}`}
                  </Text>
                  <If when={lastCheckedAt() !== null}>
                    <Text style={{ fontSize: 11, color: tk().faint }}>
                      上次检查：{lastCheckedAt()} · OTA 支持：{shell.packages ? "已启用" : "预览/开发模式"}
                    </Text>
                  </If>
                  <If when={Boolean(activeUpdateMirror())}>
                    <Text testID="header-update-mirror" style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().accent }}>
                      当前线路：{activeUpdateMirror()}
                    </Text>
                  </If>
                </View>

                <View
                  testID="header-update-status"
                  style={{
                    padding: 11,
                    borderRadius: uiR(5),
                    backgroundColor: statusBg(),
                    borderWidth: 1,
                    borderColor: statusBorder(),
                    gap: 6,
                  }}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: "600", lineHeight: 19, color: statusFg() }}>
                    {updaterMessage() || "点击下方按钮检查热更新与新版安装包"}
                  </Text>
                  <If when={st() === "downloading"}>
                    <View style={{ gap: 4 }}>
                      <View
                        style={{
                          height: 5,
                          borderRadius: uiR(4),
                          backgroundColor: tk().border,
                          overflow: "hidden",
                        }}
                      >
                        <View style={{ height: 5, width: `${pct()}%`, backgroundColor: tk().accent }} />
                      </View>
                      <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().muted }}>
                        {formatBytes(downloadReceived())}
                        {downloadTotal() ? ` / ${formatBytes(downloadTotal()!)} (${pct()}%)` : ""}
                      </Text>
                    </View>
                  </If>
                  <If when={Boolean(updaterErrorDetail()) && st() === "error"}>
                    <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().danger }}>
                      {updaterErrorDetail()}
                    </Text>
                  </If>
                </View>

                <View style={{ flexDirection: "row", gap: 8 }}>
                  <If
                    when={st() === "ready_restart"}
                    else={
                      <If
                        when={availablePackage() !== null && st() === "available"}
                        else={
                          <If
                            when={availableShellUpdate() !== null && st() === "available"}
                            else={
                              <View
                                testID="header-update-check"
                                onPress={() => {
                                  if (st() !== "checking" && st() !== "downloading") {
                                    checkAllUpdates({
                                      silent: false,
                                      autoDownload: false,
                                      onToast: showToast,
                                    }).catch(() => {});
                                  }
                                }}
                                activeStyle={{ opacity: 0.85 }}
                                style={{
                                  flex: 1,
                                  minHeight: 38,
                                  borderRadius: uiR(5),
                                  backgroundColor: tk().primaryBtn,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  opacity: st() === "checking" || st() === "downloading" ? 0.65 : 1,
                                }}
                              >
                                <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().primaryBtnFg }}>
                                  {st() === "checking"
                                    ? "正在检查…"
                                    : st() === "downloading"
                                      ? "正在下载…"
                                      : "立即检查更新"}
                                </Text>
                              </View>
                            }
                          >
                            <View
                              testID="header-update-open-apk"
                              onPress={() => {
                                openShellApkDownload(showToast).catch(() => {});
                              }}
                              activeStyle={{ opacity: 0.85 }}
                              style={{
                                flex: 1,
                                minHeight: 38,
                                borderRadius: uiR(5),
                                backgroundColor: tk().ok,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Text style={{ fontSize: 12.5, fontWeight: "600", color: "#ffffff" }}>
                                应用内下载并安装 APK
                              </Text>
                            </View>
                          </If>
                        }
                      >
                        <View
                          testID="header-update-download"
                          onPress={() => {
                            downloadPendingPackage({ silent: false, onToast: showToast }).catch(() => {});
                          }}
                          activeStyle={{ opacity: 0.85 }}
                          style={{
                            flex: 1,
                            minHeight: 38,
                            borderRadius: uiR(5),
                            backgroundColor: tk().ok,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Text style={{ fontSize: 12.5, fontWeight: "600", color: "#ffffff" }}>
                            立即下载更新
                          </Text>
                        </View>
                      </If>
                    }
                  >
                    <View
                      testID="header-update-apply-exit"
                      onPress={() => {
                        applyPendingPackageNow(showToast).catch(() => {});
                      }}
                      activeStyle={{ opacity: 0.85 }}
                      style={{
                        flex: 1,
                        minHeight: 38,
                        borderRadius: uiR(5),
                        backgroundColor: tk().ok,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 12.5, fontWeight: "700", color: "#ffffff" }}>
                        立即退出并更新
                      </Text>
                    </View>
                  </If>

                  {/* Always show explicit Recheck button so the modal never gets stuck on stale cached state */}
                  <View
                    testID="header-update-recheck"
                    onPress={() => {
                      if (st() !== "checking" && st() !== "downloading") {
                        checkAllUpdates({
                          silent: false,
                          autoDownload: false,
                          onToast: showToast,
                        }).catch(() => {});
                      }
                    }}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      paddingHorizontal: 11,
                      minHeight: 38,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().borderStrong,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: st() === "checking" || st() === "downloading" ? 0.55 : 1,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>
                      {st() === "checking" ? "检查中" : "重新检查"}
                    </Text>
                  </View>

                  <View
                    testID="header-update-close"
                    onPress={close}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      paddingHorizontal: 14,
                      minHeight: 38,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().borderStrong,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().muted }}>关闭</Text>
                  </View>
                </View>

                {/* When a same-version higher-build base APK is available alongside OTA, allow direct in-app APK update too */}
                <If
                  when={
                    availableShellUpdate() !== null &&
                    (availablePackage() !== null || st() === "ready_restart") &&
                    st() !== "downloading"
                  }
                >
                  <View
                    testID="header-update-shell-apk-secondary"
                    onPress={() => {
                      openShellApkDownload(showToast).catch(() => {});
                    }}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      minHeight: 36,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().accentBorder,
                      alignItems: "center",
                      justifyContent: "center",
                      paddingHorizontal: 10,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "600", color: tk().accent }}>
                      应用内更新底座 APK · v{availableShellUpdate()!.version}
                    </Text>
                  </View>
                </If>
              </View>
            </ModalBackdrop>
          );
        }}
      </If>

      <FilePreviewModal />

      {/* Toast */}
      <If when={toastMessage() !== null}>
        {() => {
          const msg = () => toastMessage()!;
          const bg = () =>
            msg().tone === "ok"
              ? tk().ok
              : msg().tone === "warn"
                ? tk().warn
                : msg().tone === "danger"
                  ? tk().danger
                  : tk().primaryBtn;
          const fg = () => (msg().tone === "info" ? tk().primaryBtnFg : "#ffffff");
          return (
            <View
              testID="mobile-toast"
              style={{
                position: "absolute",
                bottom: 14,
                left: 14,
                right: 14,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: uiR(5),
                backgroundColor: bg(),
                pointerEvents: "none",
                zIndex: 80,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: fg() }}>
                {msg().text}
              </Text>
            </View>
          );
        }}
      </If>
    </View>
  );
}
