import { Clipboard, computed, platform, reservedRegions, setColorScheme, signal, windowSize } from "nsh";
import { Haptics } from "nsh/mobile";
import {
  authorizePeerKeyNative,
  checkAllFilesPermissionNative,
  decodeQrFromImageNative,
  discoverLanPeersNative,
  ensureAndroidNativeLoaded,
  extractApkIconNative,
  installApkNative,
  isAndroidNativeJniAvailable,
  openAllFilesPermissionNative,
  openFileWithSystemNative,
  pollLiveQrScanNative,
  setScreenOrientationNative,
  startLiveQrScanNative,
  startPeerHostNative,
  stopLiveQrScanNative,
  type ApkIconResult,
  type LanDiscoveredPeer,
  type MobilePeerHostStatus,
} from "./androidNativeBridge";
import { dispatchOperation, planOperation, type DispatcherContext } from "./dispatcher";
import { tr } from "./i18n";
import {
  CATEGORY_META,
  DEFAULT_SIGNAL_URL,
  LOCAL_HOST_ID,
  LOCAL_HOST_PUB,
  LOCAL_ROOT_URI,
  MOCK_DEMO_PEER_IDS,
  MOCK_DEMO_TRANSFER_IDS,
  computeStorageBreakdown,
  createInitialFs,
  createInitialIncomingShares,
  createInitialPeers,
  createInitialTransfers,
  createInitialVolumes,
  parentUriOf,
  resolveLocation,
} from "./mockData";
import {
  discoverAndroidStorageRoots,
  importViaSystemPicker,
  isRealAndroidRuntime,
  listNativeDirectory,
  nativeCompressToZip,
  nativeCopyOrMove,
  nativeDeleteRecursive,
  nativeExtractZipArchive,
  nativeMkdir,
  nativeRename,
  openSystemAppSettings,
  pickQrImageToTempFile,
  scanAndroidStorageIndex,
  scanExternalAndroidVolumes,
  unlinkFileQuietly,
  uriToNativePath,
} from "./nativeBackend";
import { b64url, createOwlPeerIdentity, unb64url, type OwlPeerIdentity } from "./owlpeerCrypto";
import {
  OwlPeerRpcClient,
  createNativeTcpFramePipe,
  probeSignalingHolePunchReal,
} from "./owlpeerTransport";
import {
  buildCompactFsCacheSnapshot,
  loadCustomExternalDrives,
  loadPersistedFsCache,
  loadPersistedIdentity,
  loadPersistedPeers,
  loadPersistedPlaylist,
  loadPersistedSettings,
  loadPersistedTransfers,
  loadPersistedVolumePaths,
  saveCustomExternalDrives,
  savePersistedFsCache,
  savePersistedIdentity,
  savePersistedPeers,
  savePersistedPlaylist,
  savePersistedSettings,
  savePersistedTransfers,
  savePersistedVolumePaths,
  type CustomExternalDrive,
  type PersistedSettings,
} from "./persistence";
import { formatOwlPeerOffer, parseOwlPeerOffer, runHolePunchNegotiation } from "./p2pHolePunch";
import {
  resetUpdaterStateForTest,
  scheduleStartupOtaCheck,
  setCustomUpdateMirrorUrl,
} from "./updaterService";
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, compileSearchMatcher, matchesEntry, type GlobalSearchHit } from "./searchEngine";
import { radiusFor, resolveMobileTokens, type MobileThemeTokens } from "./theme";
import type {
  AppLanguage,
  ChecksumAlgo,
  ClipboardState,
  ConflictPolicy,
  CornerStyle,
  ExternalVolume,
  FileCategoryId,
  FileEntry,
  FileViewMode,
  FoldableDualPolicy,
  HolePunchDiagnostic,
  IncomingSharePayload,
  ListDensity,
  MainTab,
  MediaPlaylistItem,
  NetworkScenario,
  OperationIntent,
  OperationResult,
  PaneSide,
  PaneState,
  PeerDevice,
  PlaylistRepeatMode,
  PreviewFormFactor,
  SearchScope,
  SearchSizeFilter,
  SearchTimeFilter,
  SortKey,
  TapOpenMode,
  TransferSubTab,
  TransferTask,
} from "./types";

export const SCREEN_ORDER: readonly MainTab[] = ["home", "browse", "transfer", "settings"];

function makePane(
  side: PaneSide,
  initialUri: string,
  sortKey: SortKey = "name",
  sortAsc = true,
  smartCase = true,
  regex = false,
): PaneState {
  return {
    side,
    currentUri: initialUri,
    history: [initialUri],
    historyIndex: 0,
    searchQuery: "",
    filterSmartCase: smartCase,
    filterRegex: regex,
    filterCategory: "all",
    filterExt: "",
    filterSize: "any",
    filterTime: "any",
    filterBarExpanded: false,
    sortKey,
    sortAsc,
    viewMode: "list",
    selectedUris: [],
    multiSelectMode: false,
  };
}

// --- Settings (Ported from desktop app-nsh + Android mobile-specific controls) ---
// 1. Appearance
export const darkMode = signal<boolean>(false);
export const accentPresetId = signal<string>("blue");
export const cornerStyle = signal<CornerStyle>("rounded");
export const listDensity = signal<ListDensity>("comfortable");
export const showFileExtensions = signal<boolean>(true);
export const showHiddenFiles = signal<boolean>(false);

// 2. Browsing & Behavior
export const defaultSortKey = signal<SortKey>("name");
export const defaultSortAsc = signal<boolean>(true);
export const foldersFirst = signal<boolean>(true);
export const tapOpenMode = signal<TapOpenMode>("single");
export const confirmDelete = signal<boolean>(true);
export const toastOnDone = signal<boolean>(true);
export const foldableDualPolicy = signal<FoldableDualPolicy>("external_or_peer");

// 3. Search (PC Smart Case + Regex + Scope defaults)
export const searchSmartCase = signal<boolean>(true);
export const searchRegexDefault = signal<boolean>(false);
export const searchIncludeHidden = signal<boolean>(false);
export const searchIncludeExternal = signal<boolean>(true);

// 4. Cross-Device Transfer & P2P Hole-Punch
export const deviceName = signal<string>("我的 Android 手机");
export const signalServerUrl = signal<string>(DEFAULT_SIGNAL_URL);
export const signalServerToken = signal<string>("owl-local-token-demo");
export const autoResumeTransfers = signal<boolean>(true);
export const conflictPolicy = signal<ConflictPolicy>("rename");
export const wifiOnlyLargeTransfers = signal<boolean>(true);
export const defaultChecksumAlgo = signal<ChecksumAlgo>("SHA-256");

// 5. External Storage & Permissions
export const manageAllFilesGranted = signal<boolean>(true);
export const shareInboxEnabled = signal<boolean>(true);

// 6. Language & Updates
export const autoCheckOta = signal<boolean>(true);
export const customUpdateMirror = signal<string>("");
export const language = signal<AppLanguage>("zh-CN");

export const tokens = computed<MobileThemeTokens>(() =>
  resolveMobileTokens(darkMode(), accentPresetId()),
);

export function uiR(base: number): number {
  return radiusFor(base, cornerStyle());
}

export function inputTextColors(): { color: string; placeholderColor: string; caretColor: string } {
  const tk = tokens();
  return {
    color: darkMode() ? "#f4f6fb" : tk.text,
    placeholderColor: darkMode() ? "#d4d8e2" : tk.muted,
    caretColor: tk.accent,
  };
}

export function rowMinHeight(): number {
  return listDensity() === "compact" ? 48 : 60;
}

export function t(zhText: string): string {
  return tr(zhText, language());
}

export function toggleTheme(): void {
  const next = !darkMode();
  darkMode.set(next);
  try {
    setColorScheme(next ? "dark" : "light");
  } catch {}
  // Persist immediately (no debounce) so killing the app right after switching Light/Dark never loses it
  persistSettingsNow().catch(() => {});
}

export function resetSettingsToDefaults(): void {
  darkMode.set(false);
  try {
    setColorScheme("light");
  } catch {}
  accentPresetId.set("blue");
  cornerStyle.set("rounded");
  listDensity.set("comfortable");
  showFileExtensions.set(true);
  showHiddenFiles.set(false);
  defaultSortKey.set("name");
  defaultSortAsc.set(true);
  foldersFirst.set(true);
  tapOpenMode.set("single");
  confirmDelete.set(true);
  toastOnDone.set(true);
  foldableDualPolicy.set("external_or_peer");
  searchSmartCase.set(true);
  searchRegexDefault.set(false);
  searchIncludeHidden.set(false);
  searchIncludeExternal.set(true);
  deviceName.set("我的 Android 手机");
  autoResumeTransfers.set(true);
  conflictPolicy.set("rename");
  wifiOnlyLargeTransfers.set(true);
  defaultChecksumAlgo.set("SHA-256");
  shareInboxEnabled.set(true);
  autoCheckOta.set(true);
  customUpdateMirror.set("");
  setCustomUpdateMirrorUrl("");
  language.set("zh-CN");
  videoLongPressRate.set(3);
  persistSettingsNow().catch(() => {});
  showToast("已恢复全部移动端默认设置", "ok");
}

// --- Form Factor & Foldable Preview Controls ---
export const previewFormFactor = signal<PreviewFormFactor>("auto");
export const previewToolbarExpanded = signal<boolean>(true);

export const showPreviewControls = computed<boolean>(() => {
  return platform.os !== "android" || previewFormFactor() !== "auto";
});

export const effectiveViewport = computed<{ width: number; height: number }>(() => {
  const mode = previewFormFactor();
  if (mode === "phone") return { width: 390, height: 844 };
  if (mode === "foldable") return { width: 840, height: 960 };
  const ws = windowSize();
  return {
    width: ws.width > 0 ? ws.width : 390,
    height: ws.height > 0 ? ws.height : 844,
  };
});

export const isFoldableExpanded = computed<boolean>(() => effectiveViewport().width >= 720);

export const hingeDivisionWidth = computed<number>(() => {
  const regions = reservedRegions();
  const division = regions.find((r) => r.kind === "division");
  if (!division) return 0;
  return Math.max(0, Math.min(36, Math.round(division.bounds.size.width)));
});

// --- Native Android Runtime State (Dual-Mode: Real FS on Android, Mock on Web/Test) ---
export const nativeModeActive = signal<boolean>(false);
export const nativePrimaryRoot = signal<string>("/storage/emulated/0");
export const nativeStoragePermissionBlocked = signal<boolean>(false);
export const nativeStoragePermissionHint = signal<string>("");
export const storagePermissionPromptOpen = signal<boolean>(false);
export const storagePermissionPromptDismissed = signal<boolean>(false);
export const rescanningStorage = signal<boolean>(false);
export const videoFullscreen = signal<boolean>(false);
export const videoFullscreenOrientation = signal<"landscape" | "portrait">("landscape");
export const videoLongPressRate = signal<2 | 3 | 4 | 5>(3);

export function enterVideoFullscreen(orientation: "landscape" | "portrait" = "landscape"): void {
  videoFullscreenOrientation.set(orientation);
  videoFullscreen.set(true);
  setScreenOrientationNative(orientation);
}

export function exitVideoFullscreen(): void {
  const wasFullscreen = videoFullscreen();
  videoFullscreen.set(false);
  videoFullscreenOrientation.set("landscape");
  if (wasFullscreen) {
    setScreenOrientationNative("unspecified");
  }
}

export function toggleVideoFullscreenOrientation(): void {
  const next: "landscape" | "portrait" = videoFullscreenOrientation() === "landscape" ? "portrait" : "landscape";
  videoFullscreenOrientation.set(next);
  if (videoFullscreen()) {
    setScreenOrientationNative(next);
  }
}
export const settingsHydrated = signal<boolean>(false);
/** Instant-launch category counts hydrated from Storage cache before the fresh background scan completes. */
export const cachedCategoryCounts = signal<Partial<Record<FileCategoryId, number>> | null>(null);
/** Unified audio/video media playback queue persisted to Storage. */
export const mediaPlaylist = signal<MediaPlaylistItem[]>([]);
export const playlistRepeatMode = signal<PlaylistRepeatMode>("list");
export const playlistDrawerOpen = signal<boolean>(false);
export const playlistPickerOpen = signal<boolean>(false);
export const nativeIdentity = signal<OwlPeerIdentity | null>(null);
export const customExternalDrives = signal<CustomExternalDrive[]>([]);
/** Cached real APK app icons extracted via Android PackageManager JNI (`entry.uri -> ApkIconResult`). */
export const apkIconMap = signal<Record<string, ApkIconResult>>({});
const apkIconPending = new Set<string>();

export function requestApkIcon(entry: FileEntry): ApkIconResult | null {
  if (entry.kind !== "file" || entry.ext.toLowerCase() !== "apk") return null;
  const cached = apkIconMap()[entry.uri];
  if (cached) return cached;
  if (apkIconPending.has(entry.uri)) return null;
  const nativePath = uriToNativePath(entry.uri, volumes(), nativePrimaryRoot());
  if (!nativePath) return null;
  apkIconPending.add(entry.uri);
  extractApkIconNative(nativePath)
    .then((res) => {
      if (res.ok && res.uri) {
        apkIconMap.set({ ...apkIconMap(), [entry.uri]: res });
      }
    })
    .catch(() => {})
    .finally(() => {
      apkIconPending.delete(entry.uri);
    });
  return null;
}

export function isApkFileEntry(entry: FileEntry): boolean {
  return entry.kind === "file" && entry.ext.toLowerCase() === "apk";
}

export async function installApkEntry(entry: FileEntry): Promise<boolean> {
  if (!isApkFileEntry(entry)) return false;
  const nativePath = uriToNativePath(entry.uri, volumes(), nativePrimaryRoot());
  if (!nativePath) {
    showToast("当前文件不在本地可读路径中，无法直接安装", "warn");
    return false;
  }
  const res = await installApkNative(nativePath);
  if (res.status === "needs_permission") {
    showToast("请在弹出的开关页允许「安装未知应用」，返回后再点一次即可安装", "warn");
    return false;
  }
  if (res.ok) {
    showToast(`正在调起系统安装器：${entry.name}`, "ok");
    return true;
  }
  if (res.error === "native_unavailable") {
    showToast("当前运行环境不支持直接安装 APK（请在 Android 手机端使用）", "info");
    return false;
  }
  showToast(`安装失败：${res.error ?? "未知错误"}`, "danger");
  return false;
}

export async function openEntryWithSystemApp(entry: FileEntry, mimeType = ""): Promise<boolean> {
  if (entry.kind !== "file") return false;
  const nativePath = uriToNativePath(entry.uri, volumes(), nativePrimaryRoot());
  if (!nativePath) {
    showToast("当前文件暂不支持外部应用打开", "warn");
    return false;
  }
  const res = await openFileWithSystemNative(nativePath, mimeType);
  if (res.ok) {
    return true;
  }
  if (res.error === "native_unavailable") {
    showToast("「用其他应用打开」仅在 Android 真机可用", "info");
    return false;
  }
  showToast(`无法用其他应用打开：${res.error ?? "未找到可用应用"}`, "warn");
  return false;
}

/**
 * Primary file tap handler across Browse & Home:
 * - On real Android with `owl-android-native`, tapping an `.apk` directly launches the system installer.
 * - Otherwise opens the rich in-app preview sheet (which also provides an explicit "安装此应用" button for APKs).
 */
export function openFileEntryPrimary(entry: FileEntry): void {
  if (isApkFileEntry(entry) && isRealAndroidRuntime() && isAndroidNativeJniAvailable()) {
    void installApkEntry(entry);
    return;
  }
  previewEntry.set(entry);
}

let runtimeBootstrapped = false;
let testIsolationActive = false;

function currentPersistedSettings() {
  return {
    darkMode: darkMode(),
    accentPresetId: accentPresetId(),
    cornerStyle: cornerStyle(),
    listDensity: listDensity(),
    showFileExtensions: showFileExtensions(),
    showHiddenFiles: showHiddenFiles(),
    defaultSortKey: defaultSortKey(),
    defaultSortAsc: defaultSortAsc(),
    foldersFirst: foldersFirst(),
    tapOpenMode: tapOpenMode(),
    confirmDelete: confirmDelete(),
    toastOnDone: toastOnDone(),
    foldableDualPolicy: foldableDualPolicy(),
    searchSmartCase: searchSmartCase(),
    searchRegexDefault: searchRegexDefault(),
    searchIncludeHidden: searchIncludeHidden(),
    searchIncludeExternal: searchIncludeExternal(),
    deviceName: deviceName(),
    signalServerUrl: signalServerUrl(),
    signalServerToken: signalServerToken(),
    autoResumeTransfers: autoResumeTransfers(),
    conflictPolicy: conflictPolicy(),
    wifiOnlyLargeTransfers: wifiOnlyLargeTransfers(),
    defaultChecksumAlgo: defaultChecksumAlgo(),
    shareInboxEnabled: shareInboxEnabled(),
    autoCheckOta: autoCheckOta(),
    customUpdateMirror: customUpdateMirror(),
    language: language(),
    videoLongPressRate: videoLongPressRate(),
  };
}

export async function persistSettingsNow(): Promise<void> {
  if (testIsolationActive) return;
  if (persistTimer !== undefined) {
    clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  await savePersistedSettings(currentPersistedSettings());
}

export function applyPersistedSettings(savedSettings: Partial<PersistedSettings> | null): void {
  if (!savedSettings) return;
  if (typeof savedSettings.darkMode === "boolean") {
    darkMode.set(savedSettings.darkMode);
    try {
      setColorScheme(savedSettings.darkMode ? "dark" : "light");
    } catch {}
  }
  if (savedSettings.accentPresetId) accentPresetId.set(savedSettings.accentPresetId);
  if (savedSettings.cornerStyle) cornerStyle.set(savedSettings.cornerStyle);
  if (savedSettings.listDensity) listDensity.set(savedSettings.listDensity);
  if (typeof savedSettings.showFileExtensions === "boolean") showFileExtensions.set(savedSettings.showFileExtensions);
  if (typeof savedSettings.showHiddenFiles === "boolean") showHiddenFiles.set(savedSettings.showHiddenFiles);
  if (savedSettings.defaultSortKey) defaultSortKey.set(savedSettings.defaultSortKey);
  if (typeof savedSettings.defaultSortAsc === "boolean") defaultSortAsc.set(savedSettings.defaultSortAsc);
  if (typeof savedSettings.foldersFirst === "boolean") foldersFirst.set(savedSettings.foldersFirst);
  if (savedSettings.tapOpenMode) tapOpenMode.set(savedSettings.tapOpenMode);
  if (typeof savedSettings.confirmDelete === "boolean") confirmDelete.set(savedSettings.confirmDelete);
  if (typeof savedSettings.toastOnDone === "boolean") toastOnDone.set(savedSettings.toastOnDone);
  if (savedSettings.foldableDualPolicy) foldableDualPolicy.set(savedSettings.foldableDualPolicy);
  if (typeof savedSettings.searchSmartCase === "boolean") searchSmartCase.set(savedSettings.searchSmartCase);
  if (typeof savedSettings.searchRegexDefault === "boolean") searchRegexDefault.set(savedSettings.searchRegexDefault);
  if (typeof savedSettings.searchIncludeHidden === "boolean") searchIncludeHidden.set(savedSettings.searchIncludeHidden);
  if (typeof savedSettings.searchIncludeExternal === "boolean") searchIncludeExternal.set(savedSettings.searchIncludeExternal);
  if (savedSettings.deviceName) deviceName.set(savedSettings.deviceName);
  if (savedSettings.signalServerUrl) signalServerUrl.set(savedSettings.signalServerUrl);
  if (typeof savedSettings.signalServerToken === "string") signalServerToken.set(savedSettings.signalServerToken);
  if (typeof savedSettings.autoResumeTransfers === "boolean") autoResumeTransfers.set(savedSettings.autoResumeTransfers);
  if (savedSettings.conflictPolicy) conflictPolicy.set(savedSettings.conflictPolicy);
  if (typeof savedSettings.wifiOnlyLargeTransfers === "boolean") wifiOnlyLargeTransfers.set(savedSettings.wifiOnlyLargeTransfers);
  if (savedSettings.defaultChecksumAlgo) defaultChecksumAlgo.set(savedSettings.defaultChecksumAlgo);
  if (typeof savedSettings.shareInboxEnabled === "boolean") shareInboxEnabled.set(savedSettings.shareInboxEnabled);
  if (typeof savedSettings.autoCheckOta === "boolean") autoCheckOta.set(savedSettings.autoCheckOta);
  if (typeof savedSettings.customUpdateMirror === "string") {
    customUpdateMirror.set(savedSettings.customUpdateMirror);
    setCustomUpdateMirrorUrl(savedSettings.customUpdateMirror);
  }
  if (savedSettings.language) language.set(savedSettings.language);
  if (
    savedSettings.videoLongPressRate === 2 ||
    savedSettings.videoLongPressRate === 3 ||
    savedSettings.videoLongPressRate === 4 ||
    savedSettings.videoLongPressRate === 5
  ) {
    videoLongPressRate.set(savedSettings.videoLongPressRate);
  }
}

let persistTimer: number | undefined;
export function persistAppStateSoon(): void {
  if (testIsolationActive) return;
  if (persistTimer !== undefined) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    savePersistedSettings(currentPersistedSettings()).catch(() => {});
    savePersistedPeers(peers()).catch(() => {});
    savePersistedTransfers(transfers()).catch(() => {});
    savePersistedVolumePaths(rememberedVolumePath).catch(() => {});
  }, 350);
}

export async function refreshNativeDirectory(uri: string): Promise<void> {
  if (!nativeModeActive()) return;
  const nativePath = uriToNativePath(uri, volumes(), nativePrimaryRoot());
  if (!nativePath) return;
  try {
    const entries = await listNativeDirectory(nativePath, uri);
    fsStore.set({
      ...fsStore(),
      [uri]: entries,
    });
  } catch (err: any) {
    const code = String(err?.code ?? "");
    if (code === "EACCES" || code === "EPERM" || code === "ERR_ACCESS_DENIED") {
      nativeStoragePermissionBlocked.set(true);
      nativeStoragePermissionHint.set(`无权限访问 ${nativePath}（${code}）`);
    }
  }
}

export async function refreshNativeVolumes(): Promise<void> {
  if (!nativeModeActive()) {
    showToast("当前为预览模式，可在顶部预览条模拟插拔外接盘", "info");
    return;
  }
  const found = await scanExternalAndroidVolumes(customExternalDrives());
  volumes.set(found);
  for (const vol of found) {
    if (vol.permissionMode !== "needs_grant") {
      refreshNativeDirectory(vol.rootUri).catch(() => {});
    }
  }
  showToast(
    found.length > 0 ? `已扫描到 ${found.length} 个外接存储设备` : "未检测到外接 OTG / USB / SD 存储设备",
    found.length > 0 ? "ok" : "info",
  );
}

export async function registerCustomExternalDrive(
  label: string,
  mountPath: string,
  mediaKind: "USB" | "SSD" | "SD" | "MTP" = "USB",
): Promise<void> {
  const cleanPath = mountPath.trim().replace(/\/+$/, "");
  if (!cleanPath.startsWith("/")) {
    showToast("外接路径必须以 / 开头（例如 /storage/XXXX-XXXX）", "warn");
    return;
  }
  const next: CustomExternalDrive = {
    id: `vol-custom-${Date.now().toString(36)}`,
    label: label.trim() || cleanPath.split("/").pop() || "外接存储",
    mountPath: cleanPath,
    mediaKind,
  };
  const updated = [...customExternalDrives().filter((d) => d.mountPath !== cleanPath), next];
  customExternalDrives.set(updated);
  await saveCustomExternalDrives(updated);
  if (nativeModeActive()) {
    await refreshNativeVolumes();
  }
}

export async function importFilesFromAndroidPicker(side: PaneSide): Promise<void> {
  const pane = getPaneSignal(side)();
  const targetPath = uriToNativePath(pane.currentUri, volumes(), nativePrimaryRoot()) ?? nativePrimaryRoot();
  try {
    const { importedNames, skippedTooLarge } = await importViaSystemPicker(targetPath);
    if (importedNames.length > 0) {
      await refreshNativeDirectory(pane.currentUri);
      showToast(`已通过系统选择器导入 ${importedNames.length} 个文件`, "ok");
    } else if (skippedTooLarge.length > 0) {
      showToast(`已跳过 ${skippedTooLarge.length} 个超过 8 MiB 单次写入上限的文件`, "warn");
    }
  } catch (err) {
    showToast(`系统文件选择失败：${err instanceof Error ? err.message : String(err)}`, "danger");
  }
}

export async function openAndroidStorageSettings(): Promise<void> {
  // 1. Prefer owl-android-native JNI direct jump to per-app "Allow management of all files" toggle
  await ensureAndroidNativeLoaded();
  const nativeRes = openAllFilesPermissionNative();
  if (nativeRes.ok) {
    return;
  }
  // 2. Fallback to NSH app settings
  const opened = await openSystemAppSettings();
  if (!opened) {
    showToast("请在手机「系统设置 → 应用 → OwlCommander → 权限」中开启存储访问权限", "info");
  }
}

export async function importOfferFromClipboard(): Promise<boolean> {
  try {
    const raw = (await Clipboard.readText()).trim();
    if (!raw) {
      showToast("剪贴板为空，请先在电脑端复制配对链接", "warn");
      return false;
    }
    return pairWithOfferUri(raw);
  } catch {
    showToast("读取剪贴板失败，可点击「粘贴链接」手动输入", "warn");
    return false;
  }
}

let rescanInFlight = false;

/**
 * Full re-scan of real Android internal storage + mounted USB/SSD/SD volumes.
 * Automatically triggered on launch, on returning from Android System Settings (`lifecycle()`),
 * and when the user taps Refresh.
 */
export async function rescanNativeAndroidStorage(showFeedback = false): Promise<void> {
  if (rescanInFlight) return;
  if (!isRealAndroidRuntime()) {
    if (showFeedback) {
      rescanInFlight = true;
      rescanningStorage.set(true);
      await new Promise((r) => setTimeout(r, 120));
      rescanningStorage.set(false);
      rescanInFlight = false;
      showToast("已刷新本地文件列表", "ok");
    }
    return;
  }
  rescanInFlight = true;
  rescanningStorage.set(true);
  try {
    // Yield one frame so the button immediately paints "正在扫描…" before I/O begins
    await new Promise((r) => setTimeout(r, 16));
    await ensureAndroidNativeLoaded();
    nativeModeActive.set(true);
    const nativePerm = checkAllFilesPermissionNative();
    const discovery = await discoverAndroidStorageRoots();
    nativePrimaryRoot.set(discovery.primaryRootPath);

    const realVolumes = await scanExternalAndroidVolumes(customExternalDrives());
    volumes.set(realVolumes);

    const nextFs: Record<string, FileEntry[]> = {};
    let blocked = discovery.permissionBlocked || !discovery.readable;
    let hint = discovery.errorDetail ?? "";
    if (nativePerm && nativePerm.supported) {
      manageAllFilesGranted.set(nativePerm.granted);
      if (!nativePerm.granted) {
        blocked = true;
        hint = "Android 11+ 需要授予「允许管理所有文件」权限才能访问手机全部文件";
      }
    }

    if (discovery.readable) {
      const scan = await scanAndroidStorageIndex(discovery.primaryRootPath, LOCAL_ROOT_URI);
      Object.assign(nextFs, scan.fsMap);
      if (scan.scopedStorageSuspected) {
        blocked = true;
        hint = "系统分区存储限制了文件读取，请授予「所有文件访问权限」";
      }
    }

    for (const vol of realVolumes) {
      if (vol.permissionMode !== "needs_grant") {
        try {
          const volScan = await scanAndroidStorageIndex(vol.mountPath, vol.rootUri, 2, 40, 800);
          Object.assign(nextFs, volScan.fsMap);
        } catch {}
      }
    }

    nativeStoragePermissionBlocked.set(blocked);
    nativeStoragePermissionHint.set(hint);
    if (blocked && !storagePermissionPromptDismissed()) {
      storagePermissionPromptOpen.set(true);
    } else if (!blocked) {
      storagePermissionPromptOpen.set(false);
    }
    fsStore.set(nextFs);
    cachedCategoryCounts.set(null);

    // Persist compact startup cache asynchronously so next app launch renders in 0ms
    if (!blocked) {
      const snapshot = buildCompactFsCacheSnapshot(nextFs, LOCAL_ROOT_URI, discovery.primaryRootPath);
      savePersistedFsCache(snapshot).catch(() => {});
    }

    // Refresh current pane paths if they are nested deeper than the BFS depth
    const lp = leftPane().currentUri;
    if (lp && !nextFs[lp] && !lp.startsWith("category://") && !lp.startsWith("owlpeer://")) {
      await refreshNativeDirectory(lp);
    }
    const rp = rightPane().currentUri;
    if (rp && rp !== lp && !nextFs[rp] && !rp.startsWith("category://") && !rp.startsWith("owlpeer://")) {
      await refreshNativeDirectory(rp);
    }

    if (showFeedback) {
      const totalFiles = Object.values(nextFs).reduce(
        (acc, list) => acc + list.filter((e) => e.kind === "file").length,
        0,
      );
      showToast(
        blocked
          ? "未检测到文件访问权限，请在系统设置开启「所有文件访问权限」"
          : `已刷新存储：发现 ${totalFiles} 个文件，${realVolumes.length} 个外接设备`,
        blocked ? "warn" : "ok",
      );
    }
  } finally {
    rescanInFlight = false;
    rescanningStorage.set(false);
  }
}

/**
 * Bootstraps persistent identity, persisted settings/peers/transfers, and on real Android devices
 * discovers internal storage + mounted USB/SSD/SD volumes via `fs/promises` (with zero Mock data).
 */
/**
 * Strips legacy built-in mock demo peers (`Studio`, `办公室工作站`, `备用折叠屏`, etc.)
 * that may have been persisted to Android Storage by earlier preview versions.
 */
export function stripMockPeersForRealDevice(list: readonly PeerDevice[]): PeerDevice[] {
  return list.filter(
    (p) =>
      !MOCK_DEMO_PEER_IDS.has(p.hostId) &&
      p.signalUrl !== DEFAULT_SIGNAL_URL,
  );
}

/**
 * Strips legacy built-in mock demo transfer tasks persisted by earlier preview versions.
 */
export function stripMockTransfersForRealDevice(list: readonly TransferTask[]): TransferTask[] {
  return list.filter(
    (t) =>
      !MOCK_DEMO_TRANSFER_IDS.has(t.id) &&
      (!t.peerId || !MOCK_DEMO_PEER_IDS.has(t.peerId)),
  );
}

export async function bootstrapNativeAndroidRuntime(): Promise<void> {
  if (runtimeBootstrapped || testIsolationActive) return;
  runtimeBootstrapped = true;

  // On real Android, immediately clear in-memory mock peers/transfers/shares before async hydration so frame 0 never flashes demo devices
  if (isRealAndroidRuntime()) {
    ensureAndroidNativeLoaded().catch(() => {});
    peers.set([]);
    activePeerId.set("");
    transfers.set([]);
    incomingShares.set([]);
  }

  // 1. Hydrate user settings + startup file cache + media playlist FIRST in parallel
  try {
    const [savedSettings, savedFsCache, savedPlaylist] = await Promise.all([
      loadPersistedSettings(),
      loadPersistedFsCache(),
      loadPersistedPlaylist(),
    ]);
    applyPersistedSettings(savedSettings);
    settingsHydrated.set(true);
    if (savedPlaylist) {
      mediaPlaylist.set(savedPlaylist.items);
      playlistRepeatMode.set(savedPlaylist.repeatMode);
    }
    if (isRealAndroidRuntime() && savedFsCache) {
      nativeModeActive.set(true);
      nativePrimaryRoot.set(savedFsCache.primaryRoot || "/storage/emulated/0");
      fsStore.set(savedFsCache.fsMap);
      cachedCategoryCounts.set(savedFsCache.categoryCounts ?? null);
    }
  } catch {}

  // 2. Schedule OTA hot-update check immediately on Android (never blocked behind filesystem scanning!)
  if (isRealAndroidRuntime()) {
    scheduleStartupOtaCheck(true, autoCheckOta, language, showToast);
  }

  // 3. Load or create persistent Ed25519 OwlPeer identity + peers/transfers/volume paths
  try {
    const savedId = await loadPersistedIdentity();
    if (savedId && savedId.seedB64) {
      nativeIdentity.set(createOwlPeerIdentity(unb64url(savedId.seedB64)));
    } else {
      const fresh = createOwlPeerIdentity();
      nativeIdentity.set(fresh);
      await savePersistedIdentity({
        version: 1,
        seedB64: b64url(fresh.seed),
        pubB64: fresh.pubB64,
        hostId: fresh.hostId,
        createdAt: Date.now(),
      });
    }
  } catch {
    nativeIdentity.set(createOwlPeerIdentity());
  }

  try {
    const [savedPeers, savedTransfers, savedPaths, savedCustom] = await Promise.all([
      loadPersistedPeers(),
      loadPersistedTransfers(),
      loadPersistedVolumePaths(),
      loadCustomExternalDrives(),
    ]);
    if (savedPeers) {
      if (isRealAndroidRuntime()) {
        const cleanPeers = stripMockPeersForRealDevice(savedPeers);
        peers.set(cleanPeers);
        activePeerId.set(cleanPeers[0]?.hostId ?? "");
        if (cleanPeers.length !== savedPeers.length) {
          savePersistedPeers(cleanPeers).catch(() => {});
        }
      } else {
        peers.set(savedPeers);
        if (savedPeers[0]) activePeerId.set(savedPeers[0].hostId);
      }
    }
    if (savedTransfers) {
      if (isRealAndroidRuntime()) {
        const cleanTransfers = stripMockTransfersForRealDevice(savedTransfers);
        transfers.set(cleanTransfers);
        if (cleanTransfers.length !== savedTransfers.length) {
          savePersistedTransfers(cleanTransfers).catch(() => {});
        }
      } else {
        transfers.set(savedTransfers);
      }
    }
    if (savedPaths?.left) Object.assign(rememberedVolumePath.left, savedPaths.left);
    if (savedPaths?.right) Object.assign(rememberedVolumePath.right, savedPaths.right);
    if (savedCustom.length > 0) customExternalDrives.set(savedCustom);
  } catch {}

  // 4. Activate Real Native Android Filesystem if running on actual Android device (non-blocking background refresh!)
  if (!isRealAndroidRuntime()) return;

  // Start the embedded mobile OwlPeer Host immediately so paired PCs can browse this phone anytime
  ensureMobilePeerHostRunning().catch(() => {});

  nativeModeActive.set(true);
  leftPane.set(
    makePane(
      "left",
      LOCAL_ROOT_URI,
      defaultSortKey(),
      defaultSortAsc(),
      searchSmartCase(),
      searchRegexDefault(),
    ),
  );
  rightPane.set(
    makePane(
      "right",
      volumes()[0]?.rootUri ?? LOCAL_ROOT_URI,
      defaultSortKey(),
      defaultSortAsc(),
      searchSmartCase(),
      searchRegexDefault(),
    ),
  );

  // Run fresh storage scan in background while cached Home content is already interactive
  rescanNativeAndroidStorage(false).catch(() => {});
}

// --- Core Data Stores (Zero Mock Data on Real Android; Mock preserved on Web Preview & Tests) ---
const REAL_ANDROID_BOOT = isRealAndroidRuntime();
export const fsStore = signal<Record<string, FileEntry[]>>(REAL_ANDROID_BOOT ? {} : createInitialFs());
export const volumes = signal<ExternalVolume[]>(REAL_ANDROID_BOOT ? [] : createInitialVolumes());
export const peers = signal<PeerDevice[]>(REAL_ANDROID_BOOT ? [] : createInitialPeers());
export const transfers = signal<TransferTask[]>(REAL_ANDROID_BOOT ? [] : createInitialTransfers());
export const incomingShares = signal<IncomingSharePayload[]>(REAL_ANDROID_BOOT ? [] : createInitialIncomingShares());

// --- 4-Screen Navigation & Swipe State ---
export const activeTab = signal<MainTab>("home");
export const transferSubTab = signal<TransferSubTab>("devices");
export const activePaneSide = signal<PaneSide>("left");
export const leftPane = signal<PaneState>(makePane("left", LOCAL_ROOT_URI));
export const rightPane = signal<PaneState>(
  makePane("right", REAL_ANDROID_BOOT ? LOCAL_ROOT_URI : "ssd://vol-ssd-01"),
);
export const clipboard = signal<ClipboardState | null>(null);

// Gesture isolation timestamp: horizontal scrollers (Volume tabs, Breadcrumbs, PreviewToolbar)
// stamp this on pressDown so outer swipe-between-screens never hijacks horizontal scrolling.
let lastInnerHorizontalTouchAt = 0;
export function markInnerHorizontalTouch(): void {
  lastInnerHorizontalTouchAt = Date.now();
}
export function isInnerHorizontalTouchActive(): boolean {
  return Date.now() - lastInnerHorizontalTouchAt < 380;
}

export function switchScreenByDelta(delta: -1 | 1): boolean {
  const idx = SCREEN_ORDER.indexOf(activeTab());
  const next = idx + delta;
  if (next < 0 || next >= SCREEN_ORDER.length) return false;
  activeTab.set(SCREEN_ORDER[next]);
  return true;
}

// --- Home Screen (Screen 0): Global Search & Multi-Dim Filters ---
export const homeSearchQuery = signal<string>("");
export const homeSearchScope = signal<SearchScope>("all");
export const homeSearchSmartCase = signal<boolean>(true);
export const homeSearchRegex = signal<boolean>(false);
export const homeFilterCategory = signal<FileCategoryId | "all">("all");
export const homeFilterExt = signal<string>("");
export const homeFilterSize = signal<SearchSizeFilter>("any");
export const homeFilterTime = signal<SearchTimeFilter>("any");
export const homeFilterBarExpanded = signal<boolean>(false);
export const homeSearchExpanded = signal<boolean>(false);
export const browseSearchExpanded = signal<boolean>(false);
export const homeSelectedCategory = signal<FileCategoryId | null>(null);
export const homeCategoryViewMode = signal<FileViewMode>("list");

export function toggleHeaderSearch(): void {
  const tab = activeTab();
  if (tab === "browse") {
    const next = !browseSearchExpanded();
    browseSearchExpanded.set(next);
    if (!next) {
      const side = activePaneSide();
      updatePaneState(side, (p) => ({ ...p, searchQuery: "", filterBarExpanded: false }));
      resetPaneFilters(side);
    }
    return;
  }
  if (tab !== "home") {
    activeTab.set("home");
    homeSearchExpanded.set(true);
    return;
  }
  const next = !homeSearchExpanded();
  homeSearchExpanded.set(next);
  if (!next) {
    homeSearchQuery.set("");
    homeFilterBarExpanded.set(false);
    resetHomeFilters();
  }
}

export function closeActiveSearchBar(): boolean {
  if (activeTab() === "home" && (homeSearchExpanded() || homeSearchQuery().trim().length > 0 || hasActiveHomeFilters())) {
    homeSearchQuery.set("");
    homeFilterBarExpanded.set(false);
    resetHomeFilters();
    homeSearchExpanded.set(false);
    return true;
  }
  if (activeTab() === "browse" && browseSearchExpanded()) {
    const side = activePaneSide();
    updatePaneState(side, (p) => ({ ...p, searchQuery: "", filterBarExpanded: false }));
    resetPaneFilters(side);
    browseSearchExpanded.set(false);
    return true;
  }
  return false;
}

export function selectHomeCategory(cat: FileCategoryId | null): void {
  homeSelectedCategory.set(cat);
  if (cat !== null) {
    homeCategoryViewMode.set(cat === "photos" || cat === "videos" ? "grid" : "list");
  }
}

export const hasActiveHomeFilters = computed<boolean>(
  () =>
    homeFilterCategory() !== "all" ||
    homeFilterExt().trim().length > 0 ||
    homeFilterSize() !== "any" ||
    homeFilterTime() !== "any",
);

export function resetHomeFilters(): void {
  homeFilterCategory.set("all");
  homeFilterExt.set("");
  homeFilterSize.set("any");
  homeFilterTime.set("any");
}

export function resetPaneFilters(side: PaneSide): void {
  updatePaneState(side, (p) => ({
    ...p,
    filterCategory: "all",
    filterExt: "",
    filterSize: "any",
    filterTime: "any",
  }));
}

// --- P2P Signaling & Network Simulation State ---
export const networkScenario = signal<NetworkScenario>("lan_direct");
export const activePeerId = signal<string>(REAL_ANDROID_BOOT ? "" : "owl_StudioPC7x9kLm2Q");
export const lastDiagnostic = signal<HolePunchDiagnostic | null>(null);

// --- Modals & BottomSheets ---
export const actionSheetEntry = signal<{ pane: PaneSide; entry: FileEntry } | null>(null);
export const previewEntry = signal<FileEntry | null>(null);
export const qrModalOpen = signal<boolean>(false);
export const qrModalTab = signal<"scan" | "myqr">("scan");
export const scannerTorchOn = signal<boolean>(false);
export const qrManualInputOpen = signal<boolean>(false);
export const qrPairInput = signal<string>("");
export const qrDecodingBusy = signal<boolean>(false);
export const liveQrScanning = signal<boolean>(false);
export const mobileHostStatus = signal<MobilePeerHostStatus | null>(null);

let liveQrPollTimer: ReturnType<typeof setInterval> | null = null;

function clearLiveQrPollTimer(): void {
  if (liveQrPollTimer !== null) {
    clearInterval(liveQrPollTimer);
    liveQrPollTimer = null;
  }
  liveQrScanning.set(false);
}

/**
 * Ensures the embedded Rust `owlpeer-v1` E2EE Host is listening on LAN TCP so paired PCs
 * can browse & transfer files from this Android phone right from PC's left `REMOTE` sidebar.
 */
export async function ensureMobilePeerHostRunning(
  extraAuthorizedPubs: string[] = [],
): Promise<MobilePeerHostStatus | null> {
  const mod = await ensureAndroidNativeLoaded();
  if (!mod || (!mod.startPeerHost && !mod.start_peer_host)) return null;

  let me = nativeIdentity();
  if (!me) {
    me = createOwlPeerIdentity();
    nativeIdentity.set(me);
  }
  const authorizedPubs = Array.from(
    new Set(
      [
        ...peers()
          .map((p) => p.pubKey)
          .filter((k): k is string => Boolean(k && k.trim())),
        ...extraAuthorizedPubs.filter((k) => Boolean(k && k.trim())),
      ],
    ),
  );
  const extraRoots = volumes()
    .filter((v) => v.attached && v.ejectState === "mounted" && v.mountPath && !v.mountPath.startsWith("/storage/emulated"))
    .map((v) => ({ name: v.label || v.shortTabLabel, path: v.mountPath }));

  const st = startPeerHostNative({
    seedB64: b64url(me.seed),
    name: deviceName() || "我的 Android 手机",
    port: 19427,
    primaryRoot: nativePrimaryRoot() || "/storage/emulated/0",
    extraRoots,
    authorizedPubs,
  });
  if (st.ok && st.running) {
    mobileHostStatus.set(st);
    for (const pub of extraAuthorizedPubs) {
      if (pub.trim()) authorizePeerKeyNative(pub.trim());
    }
    return st;
  }
  return null;
}

// --- LAN UDP Auto-Discovery & 6-Digit Short Code Pairing (ADR 0081 Addendum B) ---
export const discoveredLanPeers = signal<LanDiscoveredPeer[]>([]);
export const lanScanning = signal<boolean>(false);
export const lanPairModalPeer = signal<LanDiscoveredPeer | null>(null);
export const lanPairCodeDraft = signal<string>("");
export const lanPairingBusy = signal<boolean>(false);
export const lanPairError = signal<string | null>(null);

export function openQrScanner(tab: "scan" | "myqr" = "scan"): void {
  qrModalTab.set(tab);
  scannerTorchOn.set(false);
  qrManualInputOpen.set(false);
  qrModalOpen.set(true);
}

// Per-pane remembered path per drive root URI so switching Top Volume Tabs restores last visited folder
const rememberedVolumePath: Record<PaneSide, Record<string, string>> = {
  left: {},
  right: {},
};

export function switchPaneToDriveRoot(side: PaneSide, rootUri: string): void {
  const remembered = rememberedVolumePath[side][rootUri];
  const target = remembered && fsStore()[remembered] ? remembered : rootUri;
  navigatePane(side, target);
}
export const sendToPeerModal = signal<{ entries: FileEntry[]; sourcePane: PaneSide } | null>(null);
export const sendToVolumeModal = signal<{ entries: FileEntry[]; sourcePane: PaneSide } | null>(null);
export const newFolderModal = signal<{ pane: PaneSide; parentUri: string; draft: string } | null>(null);
export const renameModal = signal<{ pane: PaneSide; entry: FileEntry; draft: string } | null>(null);
export const deleteConfirmModal = signal<{ pane: PaneSide; entries: FileEntry[] } | null>(null);
export const safGrantModal = signal<ExternalVolume | null>(null);
export const ejectConfirmModal = signal<{ volume: ExternalVolume; warning?: string } | null>(null);
export const incomingShareModal = signal<IncomingSharePayload | null>(null);
export const storageAnalyzerOpen = signal<boolean>(false);
export const toastMessage = signal<{ text: string; tone: "info" | "ok" | "warn" | "danger" } | null>(null);

let toastTimer: number | undefined;
export function showToast(text: string, tone: "info" | "ok" | "warn" | "danger" = "info"): void {
  if (!toastOnDone() && tone === "ok") return;
  toastMessage.set({ text, tone });
  if (toastTimer !== undefined) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastMessage.set(null);
  }, 3200);
}

export function getPaneSignal(side: PaneSide) {
  return side === "left" ? leftPane : rightPane;
}

export function updatePaneState(side: PaneSide, updater: (prev: PaneState) => PaneState): void {
  const sig = getPaneSignal(side);
  sig.set(updater(sig()));
}

export function applyDefaultSortToPanes(key: SortKey, asc: boolean): void {
  defaultSortKey.set(key);
  defaultSortAsc.set(asc);
  updatePaneState("left", (p) => ({ ...p, sortKey: key, sortAsc: asc }));
  updatePaneState("right", (p) => ({ ...p, sortKey: key, sortAsc: asc }));
}

export function applySearchDefaultsToPanes(smart: boolean, regex: boolean): void {
  searchSmartCase.set(smart);
  searchRegexDefault.set(regex);
  homeSearchSmartCase.set(smart);
  homeSearchRegex.set(regex);
  updatePaneState("left", (p) => ({ ...p, filterSmartCase: smart, filterRegex: regex }));
  updatePaneState("right", (p) => ({ ...p, filterSmartCase: smart, filterRegex: regex }));
}

export const attachedVolumes = computed<ExternalVolume[]>(() =>
  volumes().filter((v) => v.attached),
);

export const activeQueueTransfers = computed<TransferTask[]>(() =>
  transfers().filter((t) => t.status !== "completed" && t.status !== "failed"),
);

export const historyTransfers = computed<TransferTask[]>(() =>
  transfers().filter((t) => t.status === "completed" || t.status === "failed"),
);

export const activeTransferCount = computed<number>(() =>
  transfers().filter(
    (t) => t.status === "transferring" || t.status === "negotiating" || t.status === "verifying",
  ).length,
);

export const pendingTransferBadge = computed<number>(() => activeQueueTransfers().length);

export const storageBreakdown = computed(() => computeStorageBreakdown(fsStore()));

export const myPairingOfferUri = computed<string>(() => {
  const id = nativeIdentity();
  return formatOwlPeerOffer({
    version: 1,
    id: id?.hostId ?? LOCAL_HOST_ID,
    pub: id?.pubB64 ?? LOCAL_HOST_PUB,
    lan: ["192.168.31.118:19427", "100.64.0.18:19427"],
    signal: signalServerUrl(),
    token: "pair_9kX2mQ7vR4pL",
    name: deviceName(),
  });
});

function dispatcherCtx(): DispatcherContext {
  return {
    fs: fsStore(),
    volumes: volumes(),
    peers: peers(),
    transfers: transfers(),
    defaultConflictPolicy: conflictPolicy(),
    setFs: (next) => fsStore.set(next),
    setVolumes: (next) => volumes.set(next),
    setTransfers: (next) => transfers.set(next),
  };
}

async function executeNativeIntentAsync(intent: OperationIntent): Promise<void> {
  const vols = volumes();
  const root = nativePrimaryRoot();
  try {
    switch (intent.kind) {
      case "mkdir": {
        const parentPath = uriToNativePath(intent.parentUri, vols, root);
        if (!parentPath) return;
        await nativeMkdir(parentPath, intent.name);
        await refreshNativeDirectory(intent.parentUri);
        showToast(`已创建文件夹「${intent.name.trim()}」`, "ok");
        return;
      }
      case "rename": {
        const fromPath = uriToNativePath(intent.entryUri, vols, root);
        if (!fromPath) return;
        const parentUri = intent.entryUri.slice(0, intent.entryUri.lastIndexOf("/"));
        await nativeRename(fromPath, intent.newName);
        await refreshNativeDirectory(parentUri);
        showToast(`已重命名为「${intent.newName.trim()}」`, "ok");
        return;
      }
      case "delete_permanent": {
        const touchedDirs = new Set<string>();
        for (const e of intent.entries) {
          const p = uriToNativePath(e.uri, vols, root);
          if (p) {
            await nativeDeleteRecursive(p);
            touchedDirs.add(e.parentUri);
          }
        }
        for (const dirUri of touchedDirs) {
          await refreshNativeDirectory(dirUri);
        }
        showToast(`已永久删除 ${intent.entries.length} 项`, "ok");
        return;
      }
      case "copy_or_move": {
        const targetPath = uriToNativePath(intent.targetDirUri, vols, root);
        if (!targetPath) return;
        const srcItems = intent.entries
          .map((e) => ({
            path: uriToNativePath(e.uri, vols, root) ?? "",
            name: e.name,
            isDir: e.kind === "dir",
          }))
          .filter((x) => x.path.length > 0);
        const { written, skipped } = await nativeCopyOrMove(
          intent.mode,
          srcItems,
          targetPath,
          intent.conflictPolicy ?? conflictPolicy(),
        );
        await refreshNativeDirectory(intent.targetDirUri);
        if (intent.mode === "move") {
          const srcDirs = new Set(intent.entries.map((e) => e.parentUri));
          for (const d of srcDirs) await refreshNativeDirectory(d);
        }
        const verb = intent.mode === "move" ? "移动" : "复制";
        const skipNote = skipped > 0 ? `（跳过 ${skipped} 项）` : "";
        showToast(`已${verb} ${written} 项 → ${intent.targetLabel}${skipNote}`, "ok");
        return;
      }
      case "compress_zip": {
        const parentPath = uriToNativePath(intent.parentUri, vols, root);
        if (!parentPath) return;
        const items = intent.entries
          .map((e) => ({ path: uriToNativePath(e.uri, vols, root) ?? "", name: e.name }))
          .filter((x) => x.path.length > 0);
        await nativeCompressToZip(parentPath, items, intent.archiveName);
        await refreshNativeDirectory(intent.parentUri);
        showToast(`已打包生成 ${intent.archiveName}`, "ok");
        return;
      }
      case "extract_archive": {
        const archPath = uriToNativePath(intent.archiveEntry.uri, vols, root);
        const targetPath = uriToNativePath(intent.targetDirUri, vols, root);
        if (!archPath || !targetPath) return;
        const count = await nativeExtractZipArchive(
          archPath,
          targetPath,
          intent.memberPaths,
          intent.conflictPolicy ?? conflictPolicy(),
        );
        await refreshNativeDirectory(intent.targetDirUri);
        showToast(`已解压 ${count} 项到 ${intent.targetLabel}`, "ok");
        return;
      }
      default:
        return;
    }
  } catch (err) {
    showToast(`磁盘操作失败：${err instanceof Error ? err.message : String(err)}`, "danger");
  }
}

export function runOperation(intent: OperationIntent): OperationResult {
  if (
    nativeModeActive() &&
    intent.kind !== "eject_volume" &&
    intent.kind !== "send_to_peer"
  ) {
    const plan = planOperation(intent, dispatcherCtx());
    if (plan.blockedReason) {
      showToast(plan.blockedReason, "danger");
      return { ok: false, plan, message: plan.blockedReason };
    }
    showToast(`正在执行：${plan.summary}`, "info");
    executeNativeIntentAsync(intent).catch(() => {});
    return { ok: true, plan, message: plan.summary };
  }
  const res = dispatchOperation(intent, dispatcherCtx());
  showToast(res.message, res.ok ? "ok" : "danger");
  persistAppStateSoon();
  return res;
}

/**
 * Lists and sorts entries in a directory using the PC-reused search/filter core
 * (`searchEngine.ts::matchesEntry`, Smart Case, Regex, guided tokens, folders-first).
 */
export function listEntriesForPane(pane: PaneState): { entries: FileEntry[]; regexError: string | null } {
  const fs = fsStore();
  let items: FileEntry[] = [];

  if (pane.currentUri.startsWith("category://")) {
    const catId = pane.currentUri.slice("category://".length);
    for (const [dirUri, list] of Object.entries(fs)) {
      if (!dirUri.startsWith(LOCAL_ROOT_URI)) continue;
      for (const e of list) {
        if (e.kind !== "file") continue;
        if (catId === "downloads") {
          if (e.parentUri === `${LOCAL_ROOT_URI}/Download`) items.push(e);
        } else if (e.category === catId) {
          items.push(e);
        }
      }
    }
  } else {
    items = [...(fs[pane.currentUri] ?? [])];
  }

  const filterOpts = {
    query: pane.searchQuery,
    smartCase: pane.filterSmartCase,
    useRegex: pane.filterRegex,
    includeHidden: showHiddenFiles(),
    category: pane.filterCategory,
    ext: pane.filterExt,
    sizeFilter: pane.filterSize,
    timeFilter: pane.filterTime,
  };
  const compiled = compileSearchMatcher(filterOpts);
  const regexError = compiled.regexError;

  const filtered = items.filter((e) => matchesEntry(e, filterOpts).matched);

  const keepDirsFirst = foldersFirst();
  const dir = pane.sortAsc ? 1 : -1;
  filtered.sort((a, b) => {
    if (keepDirsFirst && a.kind !== b.kind) {
      return a.kind === "dir" ? -1 : 1;
    }
    switch (pane.sortKey) {
      case "size":
        return (a.size - b.size) * dir;
      case "date":
        return (a.modifiedEpoch - b.modifiedEpoch) * dir;
      case "ext":
        return a.ext.localeCompare(b.ext) * dir;
      default:
        return a.name.localeCompare(b.name) * dir;
    }
  });

  return { entries: filtered, regexError };
}

/**
 * Recent files across internal storage + attached readable external drives, sorted newest first.
 */
export const recentFiles = computed<Array<{ entry: FileEntry; sourceLabel: string }>>(() => {
  const fs = fsStore();
  const vols = attachedVolumes().filter((v) => v.permissionMode !== "needs_grant");
  const all: Array<{ entry: FileEntry; sourceLabel: string }> = [];
  const hiddenOk = showHiddenFiles();

  for (const [dirUri, list] of Object.entries(fs)) {
    const isLocal = dirUri.startsWith(LOCAL_ROOT_URI);
    const vol = !isLocal
      ? vols.find((v) => dirUri === v.rootUri || dirUri.startsWith(`${v.rootUri}/`))
      : undefined;
    if (!isLocal && !vol) continue;
    const sourceLabel = vol ? vol.shortTabLabel : "本机存储";
    for (const e of list) {
      if (e.kind !== "file") continue;
      if (!hiddenOk && (e.hidden || e.name.startsWith("."))) continue;
      all.push({ entry: e, sourceLabel });
    }
  }

  all.sort((a, b) => b.entry.modifiedEpoch - a.entry.modifiedEpoch);
  return all.slice(0, 14);
});

/**
 * Category items for Home screen quick category filtering.
 */
export function filesForCategory(catId: FileCategoryId): Array<{ entry: FileEntry; sourceLabel: string }> {
  const fs = fsStore();
  const vols = attachedVolumes().filter((v) => v.permissionMode !== "needs_grant");
  const out: Array<{ entry: FileEntry; sourceLabel: string }> = [];
  for (const [dirUri, list] of Object.entries(fs)) {
    const isLocal = dirUri.startsWith(LOCAL_ROOT_URI);
    const vol = !isLocal
      ? vols.find((v) => dirUri === v.rootUri || dirUri.startsWith(`${v.rootUri}/`))
      : undefined;
    if (!isLocal && !vol) continue;
    const sourceLabel = vol ? vol.shortTabLabel : "本机存储";
    for (const e of list) {
      if (e.kind !== "file") continue;
      if (catId === "downloads") {
        const lowParent = e.parentUri.toLowerCase();
        if (
          lowParent === `${LOCAL_ROOT_URI}/download` ||
          lowParent.startsWith(`${LOCAL_ROOT_URI}/download/`) ||
          lowParent === `${LOCAL_ROOT_URI}/downloads` ||
          lowParent.startsWith(`${LOCAL_ROOT_URI}/downloads/`)
        ) {
          out.push({ entry: e, sourceLabel });
        }
      } else if (e.category === catId) {
        out.push({ entry: e, sourceLabel });
      }
    }
  }
  out.sort((a, b) => b.entry.modifiedEpoch - a.entry.modifiedEpoch);
  return out;
}

/**
 * Global search across Local + Attached External Drives (reusing PC searchEngine.ts).
 */
export function runGlobalSearch(
  query: string,
  scope: SearchScope,
  smartCase: boolean,
  useRegex: boolean,
  filters?: {
    category?: FileCategoryId | "all";
    ext?: string;
    sizeFilter?: SearchSizeFilter;
    timeFilter?: SearchTimeFilter;
  },
): { hits: GlobalSearchHit[]; regexError: string | null } {
  const trimmed = query.trim();
  const hasFilters =
    Boolean(filters?.category && filters.category !== "all") ||
    Boolean(filters?.ext && filters.ext.trim().length > 0) ||
    Boolean(filters?.sizeFilter && filters.sizeFilter !== "any") ||
    Boolean(filters?.timeFilter && filters.timeFilter !== "any");
  if (!trimmed && !hasFilters) return { hits: [], regexError: null };

  const opts = {
    query: trimmed,
    smartCase,
    useRegex,
    includeHidden: searchIncludeHidden() || showHiddenFiles(),
    category: filters?.category ?? "all",
    ext: filters?.ext ?? "",
    sizeFilter: filters?.sizeFilter ?? "any",
    timeFilter: filters?.timeFilter ?? "any",
  };
  const compiled = compileSearchMatcher(opts);
  if (useRegex && compiled.guided.cleanQ && compiled.regexError) {
    return { hits: [], regexError: compiled.regexError };
  }

  const fs = fsStore();
  const vols = attachedVolumes().filter((v) => v.permissionMode !== "needs_grant");
  const activeUri = getPaneSignal(activePaneSide())().currentUri;
  const allowExternal = scope === "external" || (scope === "all" && searchIncludeExternal());
  const allowLocal = scope === "local" || scope === "all";
  const hits: GlobalSearchHit[] = [];

  for (const [dirUri, list] of Object.entries(fs)) {
    const isLocal = dirUri.startsWith(LOCAL_ROOT_URI);
    const vol = !isLocal
      ? vols.find((v) => dirUri === v.rootUri || dirUri.startsWith(`${v.rootUri}/`))
      : undefined;

    if (scope === "current") {
      if (dirUri !== activeUri && !dirUri.startsWith(`${activeUri}/`)) continue;
    } else {
      if (isLocal && !allowLocal) continue;
      if (vol && !allowExternal) continue;
      if (!isLocal && !vol) continue;
    }

    const sourceLabel = vol ? vol.shortTabLabel : "本机存储";
    const locationType = vol ? "external" : "local";

    for (const e of list) {
      const m = matchesEntry(e, opts);
      if (m.matched) {
        hits.push({
          entry: e,
          sourceLabel,
          locationType,
          matchedLine: m.matchedLine,
        });
      }
    }
  }

  hits.sort((a, b) => b.entry.modifiedEpoch - a.entry.modifiedEpoch);
  return { hits: hits.slice(0, 80), regexError: null };
}

export function locateEntryInBrowse(entry: FileEntry): void {
  const targetDir = entry.kind === "dir" ? entry.uri : entry.parentUri;
  const side: PaneSide = isFoldableExpanded() ? activePaneSide() : "left";
  activeTab.set("browse");
  navigatePane(side, targetDir);
  if (entry.kind === "file") {
    updatePaneState(side, (p) => ({ ...p, selectedUris: [entry.uri], multiSelectMode: false }));
  }
}

export function locateDirInBrowse(dirUri: string): void {
  const side: PaneSide = isFoldableExpanded() ? activePaneSide() : "left";
  activeTab.set("browse");
  navigatePane(side, dirUri);
}

// --- Pane Navigation & Selection ---
export function navigatePane(side: PaneSide, targetUri: string): void {
  const vol = volumes().find(
    (v) => v.attached && (targetUri === v.rootUri || targetUri.startsWith(`${v.rootUri}/`)),
  );
  if (vol && vol.permissionMode === "needs_grant") {
    safGrantModal.set(vol);
    return;
  }
  activePaneSide.set(side);
  const resolved = resolveLocation(targetUri, volumes(), peers());
  if (resolved.scheme !== "category") {
    rememberedVolumePath[side][resolved.rootUri] = targetUri;
  }
  updatePaneState(side, (prev) => {
    if (prev.currentUri === targetUri) return prev;
    const nextHistory = prev.history.slice(0, prev.historyIndex + 1);
    nextHistory.push(targetUri);
    return {
      ...prev,
      currentUri: targetUri,
      history: nextHistory,
      historyIndex: nextHistory.length - 1,
      selectedUris: [],
      multiSelectMode: false,
      searchQuery: "",
    };
  });
  if (nativeModeActive() && !targetUri.startsWith("category://") && !targetUri.startsWith("owlpeer://")) {
    refreshNativeDirectory(targetUri).catch(() => {});
  }
  persistAppStateSoon();
}

export function navigatePaneUp(side: PaneSide): boolean {
  const pane = getPaneSignal(side)();
  const up = parentUriOf(pane.currentUri, volumes(), peers());
  if (!up) return false;
  navigatePane(side, up);
  return true;
}

export function toggleSelectEntry(side: PaneSide, uri: string): void {
  activePaneSide.set(side);
  updatePaneState(side, (prev) => {
    const exists = prev.selectedUris.includes(uri);
    const nextSel = exists
      ? prev.selectedUris.filter((u) => u !== uri)
      : [...prev.selectedUris, uri];
    return {
      ...prev,
      selectedUris: nextSel,
      multiSelectMode: nextSel.length > 0,
    };
  });
}

export function clearSelection(side: PaneSide): void {
  updatePaneState(side, (prev) => ({
    ...prev,
    selectedUris: [],
    multiSelectMode: false,
  }));
}

export function selectAllInPane(side: PaneSide): void {
  const pane = getPaneSignal(side)();
  const all = listEntriesForPane(pane).entries.map((e) => e.uri);
  updatePaneState(side, (prev) => ({
    ...prev,
    selectedUris: all,
    multiSelectMode: all.length > 0,
  }));
}

export function invertSelectionInPane(side: PaneSide): void {
  const pane = getPaneSignal(side)();
  const currentSet = new Set(pane.selectedUris);
  const inverted = listEntriesForPane(pane)
    .entries.map((e) => e.uri)
    .filter((uri) => !currentSet.has(uri));
  updatePaneState(side, (prev) => ({
    ...prev,
    selectedUris: inverted,
    multiSelectMode: inverted.length > 0,
  }));
}

export function enterMultiSelectWith(side: PaneSide, uri: string): void {
  activePaneSide.set(side);
  updatePaneState(side, (prev) => {
    const nextSel = prev.selectedUris.includes(uri) ? prev.selectedUris : [...prev.selectedUris, uri];
    return {
      ...prev,
      selectedUris: nextSel,
      multiSelectMode: true,
    };
  });
}

export function getSelectedEntries(side: PaneSide): FileEntry[] {
  const pane = getPaneSignal(side)();
  const all = listEntriesForPane(pane).entries;
  const set = new Set(pane.selectedUris);
  return all.filter((e) => set.has(e.uri));
}

export function setClipboardEntries(
  mode: "copy" | "move",
  sourcePane: PaneSide,
  entries: FileEntry[],
): void {
  if (entries.length === 0) return;
  clipboard.set({ mode, sourcePane, entries });
  clearSelection(sourcePane);
  showToast(
    `已${mode === "move" ? "剪切" : "复制"} ${entries.length} 项，切换到目标目录或外接驱动器后点击粘贴`,
    "info",
  );
}

export function pasteClipboardToPane(targetSide: PaneSide): OperationResult | null {
  const clip = clipboard();
  if (!clip || clip.entries.length === 0) return null;
  const targetPane = getPaneSignal(targetSide)();
  const targetLoc = resolveLocation(targetPane.currentUri, volumes(), peers());
  const res = runOperation({
    kind: "copy_or_move",
    mode: clip.mode,
    entries: clip.entries,
    targetDirUri: targetPane.currentUri,
    targetLabel: targetLoc.displayName,
    conflictPolicy: conflictPolicy(),
  });
  if (res.ok && clip.mode === "move") {
    clipboard.set(null);
  }
  return res;
}

export function transferSelectedAcrossPanes(
  fromSide: PaneSide,
  mode: "copy" | "move" = "copy",
): OperationResult | null {
  const entries = getSelectedEntries(fromSide);
  if (entries.length === 0) {
    showToast("请先勾选要跨栏传输的项目", "warn");
    return null;
  }
  const toSide: PaneSide = fromSide === "left" ? "right" : "left";
  const targetPane = getPaneSignal(toSide)();
  const targetLoc = resolveLocation(targetPane.currentUri, volumes(), peers());
  const res = runOperation({
    kind: "copy_or_move",
    mode,
    entries,
    targetDirUri: targetPane.currentUri,
    targetLabel: targetLoc.displayName,
    conflictPolicy: conflictPolicy(),
  });
  if (res.ok) {
    clearSelection(fromSide);
  }
  return res;
}

export function swapDualPanes(): void {
  const l = leftPane();
  const r = rightPane();
  leftPane.set({ ...r, side: "left" });
  rightPane.set({ ...l, side: "right" });
  showToast("已互换左右窗格路径", "info");
}

export function requestDeleteEntries(side: PaneSide, entries: FileEntry[]): void {
  if (entries.length === 0) return;
  if (!confirmDelete()) {
    const res = runOperation({ kind: "delete_permanent", entries });
    if (res.ok) clearSelection(side);
    return;
  }
  deleteConfirmModal.set({ pane: side, entries });
}

export function openVolumeInWorkspace(vol: ExternalVolume, targetSideOverride?: PaneSide): void {
  if (!vol.attached) {
    showToast("该外接设备未连接", "warn");
    return;
  }
  if (vol.permissionMode === "needs_grant") {
    safGrantModal.set(vol);
    return;
  }
  activeTab.set("browse");
  const targetSide: PaneSide =
    targetSideOverride ?? (isFoldableExpanded() ? "right" : activePaneSide());
  navigatePane(targetSide, vol.rootUri);
}

export function openPeerInWorkspace(peer: PeerDevice): void {
  if (peer.transport === "symmetric_nat_blocked" || peer.transport === "offline") {
    activePeerId.set(peer.hostId);
    runPeerDiagnostic(peer.hostId);
    showToast(
      peer.transport === "offline"
        ? `${peer.name} 当前离线`
        : `${peer.name} 对称 NAT 受阻，请查看直连替代方案`,
      "warn",
    );
    return;
  }
  activeTab.set("browse");
  const targetSide: PaneSide = isFoldableExpanded() ? "right" : "right";
  navigatePane(targetSide, peer.rootUri);
  activePaneSide.set(targetSide);
}

// --- External Storage Hot-Plug & SAF Actions ---
export function toggleExternalVolumeAttach(volumeId: string): void {
  const current = volumes().find((v) => v.id === volumeId);
  if (!current) return;
  if (current.attached) {
    requestSafeEject(volumeId);
    return;
  }
  volumes.set(
    volumes().map((v) =>
      v.id === volumeId ? { ...v, attached: true, ejectState: "mounted" } : v,
    ),
  );
  showToast(`已检测到外接设备：${current.label} (${current.mediaKind})`, "ok");
}

export function grantSafPermission(volumeId: string): void {
  const vol = volumes().find((v) => v.id === volumeId);
  if (!vol) return;
  const updated: ExternalVolume = {
    ...vol,
    permissionMode: "saf_tree",
    safTreeUri: `content://com.android.externalstorage.documents/tree/${vol.mountPath.split("/").pop()}%3A`,
  };
  volumes.set(volumes().map((v) => (v.id === volumeId ? updated : v)));
  safGrantModal.set(null);
  showToast(`已通过 SAF 持久化授权「${vol.label}」读写访问`, "ok");
  openVolumeInWorkspace(updated);
}

export function requestSafeEject(volumeId: string): void {
  const vol = volumes().find((v) => v.id === volumeId);
  if (!vol || !vol.attached) return;
  const plan = planOperation({ kind: "eject_volume", volumeId }, dispatcherCtx());
  ejectConfirmModal.set({ volume: vol, warning: plan.warning });
}

export function confirmSafeEject(volumeId: string, forcePauseTransfers: boolean): OperationResult {
  const res = runOperation({ kind: "eject_volume", volumeId, forcePauseTransfers });
  if (res.ok) {
    ejectConfirmModal.set(null);
    const vol = volumes().find((v) => v.id === volumeId);
    if (vol) {
      const prevActiveSide = activePaneSide();
      if (leftPane().currentUri.startsWith(vol.rootUri)) {
        navigatePane("left", LOCAL_ROOT_URI);
      }
      if (rightPane().currentUri.startsWith(vol.rootUri)) {
        navigatePane("right", LOCAL_ROOT_URI);
      }
      activePaneSide.set(prevActiveSide);
    }
  }
  return res;
}

// --- P2P Network Scenario & Hole-Punch Actions ---
export function applyNetworkScenario(scenario: NetworkScenario): void {
  networkScenario.set(scenario);
  peers.set(
    peers().map((p) => {
      if (scenario === "offline") return { ...p, transport: "offline", rttMs: null };
      if (scenario === "lan_direct") return { ...p, transport: "lan_direct", rttMs: p.platform === "windows" ? 3 : 5 };
      if (scenario === "p2p_holepunch") return { ...p, transport: "p2p_holepunch", rttMs: 29 };
      return { ...p, transport: "symmetric_nat_blocked", rttMs: null };
    }),
  );
  runPeerDiagnostic(activePeerId());
}

export function runPeerDiagnostic(hostId: string): HolePunchDiagnostic | null {
  const peer = peers().find((p) => p.hostId === hostId) ?? peers()[0];
  if (!peer) return null;
  activePeerId.set(peer.hostId);
  const myId = nativeIdentity()?.hostId ?? LOCAL_HOST_ID;
  const diag = runHolePunchNegotiation(
    myId,
    peer,
    networkScenario(),
    signalServerUrl(),
  );
  lastDiagnostic.set(diag);
  peers.set(
    peers().map((p) =>
      p.hostId === peer.hostId ? { ...p, transport: diag.transport, rttMs: diag.rttMs } : p,
    ),
  );
  if (nativeModeActive()) {
    probeSignalingHolePunchReal(myId, peer, signalServerUrl(), signalServerToken())
      .then((realDiag) => {
        lastDiagnostic.set(realDiag);
        peers.set(
          peers().map((p) =>
            p.hostId === peer.hostId
              ? { ...p, transport: realDiag.transport, rttMs: realDiag.rttMs }
              : p,
          ),
        );
      })
      .catch(() => {});
  }
  return diag;
}

async function connectAndReverseRegisterWithPc(params: {
  name: string;
  pubB64: string;
  endpoints: string[];
  tokenOrCode: string;
}): Promise<{ ok: boolean; endpoint?: string; reverseRegistered: boolean; error?: string }> {
  let me = nativeIdentity();
  if (!me) {
    me = createOwlPeerIdentity();
    nativeIdentity.set(me);
  }
  const hostInfo = await ensureMobilePeerHostRunning([params.pubB64]);
  const expectPub = unb64url(params.pubB64);
  let lastErr = "无法连接到电脑 TCP 端口";

  for (const ep of params.endpoints) {
    const sep = ep.lastIndexOf(":");
    if (sep <= 0) continue;
    const host = ep.slice(0, sep);
    const port = Number(ep.slice(sep + 1));
    if (!host || !Number.isFinite(port) || port <= 0) continue;
    let pipe: Awaited<ReturnType<typeof createNativeTcpFramePipe>> | null = null;
    try {
      pipe = await createNativeTcpFramePipe(host, port, 4000);
      const rpc = await OwlPeerRpcClient.connect(pipe, me, deviceName(), expectPub, params.tokenOrCode);
      let reverseRegistered = false;
      if (hostInfo && hostInfo.running && hostInfo.port > 0) {
        const rev = await rpc.registerReverse({
          name: deviceName() || "我的 Android 手机",
          port: hostInfo.port,
          direct: hostInfo.direct,
        });
        reverseRegistered = rev.ok;
      }
      try {
        rpc.close();
      } catch {}
      return { ok: true, endpoint: ep, reverseRegistered };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      try {
        pipe?.close();
      } catch {}
    }
  }
  return { ok: false, reverseRegistered: false, error: lastErr };
}

export function pairWithOfferUri(rawUri: string): boolean {
  const offer = parseOwlPeerOffer(rawUri);
  if (!offer) {
    showToast("配对链接或二维码格式无效（需为 owlpeer://offer?...）", "danger");
    return false;
  }
  const exists = peers().some((p) => p.hostId === offer.id);
  const rootUri = `owlpeer://${offer.id}/Shared`;
  const newPeer: PeerDevice = {
    hostId: offer.id,
    name: offer.name,
    platform: offer.name.toLowerCase().includes("android") ? "android" : "windows",
    model: "OwlPeer E2EE Device",
    lanEndpoints: offer.lan.length > 0 ? offer.lan : ["192.168.31.99:19427"],
    tailscaleIp: null,
    stunEndpoint: "120.24.88.15:52311",
    natType: "restricted_cone",
    rootUri,
    transport: networkScenario() === "offline" ? "offline" : networkScenario(),
    rttMs: networkScenario() === "lan_direct" ? 4 : networkScenario() === "p2p_holepunch" ? 31 : null,
    lastSeen: "刚刚配对",
    paired: true,
    signalUrl: offer.signal || signalServerUrl(),
    pubKey: offer.pub || undefined,
  };

  if (exists) {
    peers.set(peers().map((p) => (p.hostId === offer.id ? { ...p, ...newPeer } : p)));
  } else {
    peers.set([newPeer, ...peers()]);
    if (!fsStore()[rootUri]) {
      fsStore.set({
        ...fsStore(),
        [rootUri]: [
          {
            id: `${rootUri}/Welcome-OwlPeer.txt`,
            name: "Welcome-OwlPeer.txt",
            uri: `${rootUri}/Welcome-OwlPeer.txt`,
            parentUri: rootUri,
            kind: "file",
            size: 1024,
            modifiedAt: "刚刚",
            modifiedEpoch: Date.now(),
            ext: "txt",
            category: "documents",
            previewText: `已与 ${offer.name} 完成 Ed25519 公钥配对。`,
          },
        ],
      });
    }
  }
  activePeerId.set(offer.id);
  runPeerDiagnostic(offer.id);
  stopCameraQrScan();
  qrModalOpen.set(false);
  qrModalTab.set("scan");
  scannerTorchOn.set(false);
  qrManualInputOpen.set(false);
  qrPairInput.set("");
  qrDecodingBusy.set(false);
  rememberedVolumePath.left = {};
  rememberedVolumePath.right = {};
  persistAppStateSoon();

  // On real Android with native bridge, immediately execute the real E2EE handshake + reverse registration
  // so PC's left REMOTE sidebar shows this phone right away!
  if (isRealAndroidRuntime() && isAndroidNativeJniAvailable() && offer.pub && offer.lan.length > 0) {
    showToast(`正在与「${offer.name}」建立双向加密连接…`, "info");
    void connectAndReverseRegisterWithPc({
      name: offer.name,
      pubB64: offer.pub,
      endpoints: offer.lan,
      tokenOrCode: offer.token,
    }).then((res) => {
      if (res.ok) {
        peers.set(
          peers().map((p) =>
            p.hostId === offer.id
              ? {
                  ...p,
                  transport: "lan_direct",
                  stunEndpoint: res.endpoint ?? p.stunEndpoint,
                  rttMs: 2,
                  lastSeen: "刚刚双向在线",
                }
              : p,
          ),
        );
        persistAppStateSoon();
        try {
          Haptics.notification("success");
        } catch {}
        showToast(
          res.reverseRegistered
            ? `已双向配对「${offer.name}」，电脑左侧 REMOTE 已可直接浏览手机文件`
            : `已加密配对「${offer.name}」`,
          "ok",
        );
      } else {
        showToast(`配对密钥已保存，直连握手失败：${res.error ?? "请确认同局域网"}`, "warn");
      }
    });
  } else {
    showToast(`已成功配对「${offer.name}」并建立密钥信任`, "ok");
  }
  return true;
}

/**
 * Scans the current Wi-Fi / LAN subnet via UDP broadcast on port 19428
 * (`owlpeer_discover_v1`) to list nearby PCs running OwlPeer host.
 */
export async function scanLanPeersNow(showFeedback = false): Promise<LanDiscoveredPeer[]> {
  if (lanScanning()) return discoveredLanPeers();
  lanScanning.set(true);
  try {
    await ensureAndroidNativeLoaded();
    const res = await discoverLanPeersNative(1200);
    if (res.ok) {
      discoveredLanPeers.set(res.peers);
      if (showFeedback) {
        showToast(
          res.peers.length > 0
            ? `发现 ${res.peers.length} 台附近局域网电脑`
            : "暂未发现附近局域网电脑（请确认电脑已开启 OwlPeer 主机且在同一 Wi-Fi）",
          res.peers.length > 0 ? "ok" : "info",
        );
      }
      return res.peers;
    }
    if (showFeedback && res.error === "native_unavailable") {
      showToast("局域网 UDP 自动发现需在 Android 真机运行", "info");
    }
    return discoveredLanPeers();
  } finally {
    lanScanning.set(false);
  }
}

export function openLanPairModal(peer: LanDiscoveredPeer): void {
  lanPairModalPeer.set(peer);
  lanPairCodeDraft.set("");
  lanPairError.set(null);
  lanPairingBusy.set(false);
}

/**
 * Pairs with a LAN-discovered PC using the 6-digit short pairing code shown on
 * the PC's OwlPeer screen. On Android, performs a real E2EE Ed25519+X25519+ChaCha20-Poly1305
 * handshake over native binary TCP (`owl-android-native`).
 */
export async function pairWithLanPeerCode(
  peer: LanDiscoveredPeer,
  rawCode: string,
): Promise<boolean> {
  const digits = rawCode.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(digits)) {
    lanPairError.set("请输入电脑端显示的 6 位数字配对码");
    return false;
  }
  lanPairError.set(null);
  lanPairingBusy.set(true);

  try {
    const useNativeTcp = isRealAndroidRuntime() && isAndroidNativeJniAvailable();
    if (useNativeTcp) {
      const candidates = peer.direct.length > 0 ? peer.direct : [`${peer.ip}:${peer.port}`];
      const conn = await connectAndReverseRegisterWithPc({
        name: peer.name,
        pubB64: peer.pub,
        endpoints: candidates,
        tokenOrCode: digits,
      });

      if (!conn.ok || !conn.endpoint) {
        const lastErr = conn.error ?? "无法连接到电脑 TCP 端口";
        lanPairError.set(
          lastErr.includes("refused") || lastErr.includes("not authorized")
            ? "配对码错误或已过期（连续错 5 次会自动作废，请在电脑重新生成）"
            : `连接失败：${lastErr}`,
        );
        return false;
      }

      const newPeer: PeerDevice = {
        hostId: peer.hostId,
        name: peer.name,
        platform: "windows",
        model: "OwlCommander PC",
        lanEndpoints: candidates,
        tailscaleIp: null,
        stunEndpoint: conn.endpoint,
        natType: "full_cone",
        rootUri: `owlpeer://${peer.hostId}`,
        transport: "lan_direct",
        rttMs: 2,
        lastSeen: conn.reverseRegistered ? "刚刚双向在线" : "刚刚在线",
        paired: true,
        signalUrl: "",
        pubKey: peer.pub,
      };
      const existing = peers().find((p) => p.hostId === peer.hostId);
      if (existing) {
        peers.set(peers().map((p) => (p.hostId === peer.hostId ? newPeer : p)));
      } else {
        peers.set([newPeer, ...peers()]);
      }
      activePeerId.set(peer.hostId);
      lanPairModalPeer.set(null);
      lanPairCodeDraft.set("");
      persistAppStateSoon();
      try {
        Haptics.notification("success");
      } catch {}
      showToast(
        conn.reverseRegistered
          ? `已双向配对「${peer.name}」，电脑左侧 REMOTE 已可直接浏览手机文件`
          : `已通过 6 位短码加密配对「${peer.name}」`,
        "ok",
      );
      return true;
    }

    // Non-Android / preview / test mode fallback via standard offer parser
    const directParam = encodeURIComponent(
      (peer.direct.length > 0 ? peer.direct : [`${peer.ip}:${peer.port}`]).join(","),
    );
    const offerUri = `owlpeer://offer?v=1&id=${peer.hostId}&pub=${peer.pub}&direct=${directParam}&relay=&token=${digits}&name=${encodeURIComponent(peer.name)}`;
    const ok = pairWithOfferUri(offerUri);
    if (ok) {
      lanPairModalPeer.set(null);
      lanPairCodeDraft.set("");
    } else {
      lanPairError.set("配对信息校验失败，请重试");
    }
    return ok;
  } finally {
    lanPairingBusy.set(false);
  }
}

async function decodeAndPairFromQrImagePath(path: string, removeAfter: boolean): Promise<boolean> {
  qrDecodingBusy.set(true);
  try {
    const decoded = await decodeQrFromImageNative(path);
    if (removeAfter) {
      await unlinkFileQuietly(path);
    }
    if (!decoded.ok || !decoded.text) {
      showToast(decoded.error ?? "未在图片中识别到二维码", "warn");
      return false;
    }
    const text = decoded.text.trim();
    if (!text.startsWith("owlpeer://offer")) {
      showToast("识别到的二维码不是 OwlCommander 配对码", "warn");
      return false;
    }
    return pairWithOfferUri(text);
  } finally {
    qrDecodingBusy.set(false);
  }
}

/**
 * Opens the native WeChat-style full-screen 60fps Android Camera2 live QR scanner overlay.
 * Automatically decodes YUV_420_888 Y-planes every ~120ms via Rust `rqrr`, triggers haptic
 * feedback on match, closes the camera overlay, and runs bidirectional E2EE pairing immediately.
 */
export async function startCameraQrScan(): Promise<boolean> {
  await ensureAndroidNativeLoaded();
  clearLiveQrPollTimer();

  const res = startLiveQrScanNative();
  if (res.state === "needs_permission") {
    showToast("请在系统弹窗中允许「相机」权限，授权后再点一次实时扫码", "info");
    return false;
  }
  if (!res.ok) {
    showToast(
      res.error === "native_unavailable"
        ? "实时扫一扫仅在 Android 真机可用，可使用「模拟扫码配对」或「粘贴链接」"
        : `无法开启实时扫码：${res.error ?? "未知错误"}`,
      "warn",
    );
    return false;
  }

  liveQrScanning.set(true);
  liveQrPollTimer = setInterval(() => {
    const st = pollLiveQrScanNative();
    if (st.state === "decoded" && st.text) {
      clearLiveQrPollTimer();
      const text = st.text.trim();
      try {
        Haptics.notification("success");
      } catch {}
      if (!text.startsWith("owlpeer://offer")) {
        showToast("识别到的二维码不是 OwlCommander 配对码", "warn");
        return;
      }
      pairWithOfferUri(text);
      return;
    }
    if (st.state === "cancelled") {
      clearLiveQrPollTimer();
      return;
    }
    if (st.state === "error") {
      clearLiveQrPollTimer();
      if (st.error) {
        showToast(`相机扫码异常：${st.error}`, "warn");
      }
    }
  }, 100);
  return true;
}

/** Stops any active native Camera2 live QR scanner overlay cleanly. */
export function stopCameraQrScan(): void {
  const wasScanning = liveQrScanning();
  clearLiveQrPollTimer();
  if (wasScanning) {
    stopLiveQrScanNative();
  }
}

/** Picks an existing QR screenshot/photo from Android Gallery and decodes it via `rqrr`. */
export async function pickGalleryQrScan(): Promise<boolean> {
  await ensureAndroidNativeLoaded();
  try {
    const tmpPath = await pickQrImageToTempFile();
    if (!tmpPath) {
      return false;
    }
    return await decodeAndPairFromQrImagePath(tmpPath, true);
  } catch (err) {
    showToast(`读取相册图片失败：${err instanceof Error ? err.message : String(err)}`, "warn");
    return false;
  }
}

// --- Transfer Queue & History Controls ---
export function togglePauseResumeTransfer(transferId: string): void {
  const task = transfers().find((t) => t.id === transferId);
  if (!task) return;
  if (task.status === "paused" || task.status === "failed") {
    if (networkScenario() === "symmetric_nat_blocked" && task.transport !== "usb_otg") {
      showToast("当前处于对称 NAT 受阻状态，无法续传；请切同 Wi-Fi 或开热点直连", "warn");
      return;
    }
    const nextOffset = Math.min(task.totalBytes, task.offsetBytes + Math.round(task.totalBytes * 0.35));
    const finished = nextOffset >= task.totalBytes;
    transfers.set(
      transfers().map((t) =>
        t.id === transferId
          ? {
              ...t,
              status: finished ? "completed" : "transferring",
              offsetBytes: nextOffset,
              transferredBytes: nextOffset,
              speedBps: finished ? t.speedBps || 42_000_000 : 48_600_000,
              sha256Verified: finished,
              transport:
                task.transport === "usb_otg"
                  ? "usb_otg"
                  : networkScenario() === "lan_direct"
                    ? "lan_direct"
                    : "p2p_holepunch",
              errorMessage: undefined,
              completedAt: finished ? "刚刚" : undefined,
            }
          : t,
      ),
    );
    showToast(
      finished
        ? `${task.fileName} 断点续传完成，${defaultChecksumAlgo()} 校验通过`
        : `${task.fileName} 已从断点续传（中继流量 0 B）`,
      "ok",
    );
    return;
  }
  if (task.status === "transferring" || task.status === "negotiating") {
    transfers.set(
      transfers().map((t) =>
        t.id === transferId ? { ...t, status: "paused", speedBps: 0 } : t,
      ),
    );
    showToast(`已暂停 ${task.fileName}，断点偏移已保存`, "info");
  }
}

export function finishTransferNow(transferId: string): void {
  const task = transfers().find((t) => t.id === transferId);
  if (!task) return;
  transfers.set(
    transfers().map((t) =>
      t.id === transferId
        ? {
            ...t,
            status: "completed",
            transferredBytes: t.totalBytes,
            offsetBytes: t.totalBytes,
            sha256Verified: true,
            speedBps: t.transport === "lan_direct" ? 68_000_000 : 24_500_000,
            completedAt: "刚刚",
          }
        : t,
    ),
  );
  showToast(`${task.fileName} 传输完成 · ${defaultChecksumAlgo()} 校验一致`, "ok");
}

export function cancelTransfer(transferId: string): void {
  transfers.set(transfers().filter((t) => t.id !== transferId));
  showToast("已移除该传输任务并清理 .owlpeer-part 临时分片", "info");
}

export function clearCompletedHistory(): void {
  transfers.set(transfers().filter((t) => t.status !== "completed"));
  showToast("已清空已完成传输历史", "info");
}

// --- Incoming Android System Share ---
export function triggerSimulatedSystemShare(): void {
  if (!shareInboxEnabled()) {
    showToast("系统分享收件箱已在设置中关闭", "warn");
    return;
  }
  const payload: IncomingSharePayload = {
    id: `share-${Date.now().toString(36)}`,
    sourceApp: "系统相册 / 微信 (ACTION_SEND)",
    receivedAt: "刚刚",
    items: [
      { name: "现场实拍_4K素材.mp4", mime: "video/mp4", size: 215_000_000 },
      { name: "项目交接单.pdf", mime: "application/pdf", size: 3_680_000 },
    ],
  };
  incomingShares.set([payload, ...incomingShares()]);
  incomingShareModal.set(payload);
}

export function acceptIncomingShare(
  payload: IncomingSharePayload,
  destination: "local_download" | "external_ssd" | "peer_studio_pc",
): void {
  const targetUri =
    destination === "external_ssd"
      ? "ssd://vol-ssd-01"
      : destination === "peer_studio_pc"
        ? "owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers"
        : `${LOCAL_ROOT_URI}/Download`;
  const entries: FileEntry[] = payload.items.map((it) => {
    const uri = `share://${payload.id}/${it.name}`;
    const dot = it.name.lastIndexOf(".");
    return {
      id: uri,
      name: it.name,
      uri,
      parentUri: `share://${payload.id}`,
      kind: "file",
      size: it.size,
      modifiedAt: "刚刚",
      modifiedEpoch: Date.now(),
      ext: dot > 0 ? it.name.slice(dot + 1).toLowerCase() : "",
      category: it.mime.startsWith("video/") ? "videos" : "documents",
    };
  });

  if (destination === "peer_studio_pc") {
    const peer = peers()[0];
    if (!peer) return;
    const res = runOperation({
      kind: "send_to_peer",
      entries,
      peer,
      targetDirUri: peer.rootUri,
    });
    if (res.ok) {
      incomingShares.set(incomingShares().filter((s) => s.id !== payload.id));
      incomingShareModal.set(null);
      activeTab.set("transfer");
      transferSubTab.set("queue");
    }
    return;
  }

  const targetLoc = resolveLocation(targetUri, volumes(), peers());
  const res = runOperation({
    kind: "copy_or_move",
    mode: "copy",
    entries,
    targetDirUri: targetUri,
    targetLabel: targetLoc.displayName,
    conflictPolicy: conflictPolicy(),
  });
  if (res.ok) {
    incomingShares.set(incomingShares().filter((s) => s.id !== payload.id));
    incomingShareModal.set(null);
  }
}

// --- Media Playlist (Audio + Video Queue with Storage Persistence) ---
export function isMediaFileEntry(entry: FileEntry): "audio" | "video" | null {
  if (entry.kind !== "file") return null;
  const ext = entry.ext.toLowerCase();
  if (entry.category === "videos" || VIDEO_EXTENSIONS.has(ext)) return "video";
  if (entry.category === "audio" || AUDIO_EXTENSIONS.has(ext)) return "audio";
  return null;
}

function fileEntryToPlaylistItem(entry: FileEntry, mediaKind: "audio" | "video"): MediaPlaylistItem {
  return {
    uri: entry.uri,
    parentUri: entry.parentUri,
    name: entry.name,
    ext: entry.ext,
    mediaKind,
    size: entry.size,
    modifiedAt: entry.modifiedAt,
    modifiedEpoch: entry.modifiedEpoch,
    mediaSrc: entry.mediaSrc,
    durationSec: entry.durationSec,
    artist: entry.artist,
    resolutionLabel: entry.resolutionLabel,
  };
}

export function playlistItemToFileEntry(item: MediaPlaylistItem): FileEntry {
  const dirList = fsStore()[item.parentUri];
  const live = dirList?.find((e) => e.uri === item.uri);
  if (live) return live;
  return {
    id: item.uri,
    name: item.name,
    uri: item.uri,
    parentUri: item.parentUri,
    kind: "file",
    size: item.size,
    modifiedAt: item.modifiedAt,
    modifiedEpoch: item.modifiedEpoch,
    ext: item.ext,
    category: item.mediaKind === "video" ? "videos" : "audio",
    mediaSrc: item.mediaSrc,
    durationSec: item.durationSec,
    artist: item.artist,
    resolutionLabel: item.resolutionLabel,
  };
}

export function getAllScannedMediaEntries(): FileEntry[] {
  const seen = new Set<string>();
  const out: FileEntry[] = [];
  for (const list of Object.values(fsStore())) {
    for (const e of list) {
      if (e.hidden || e.name.startsWith(".") || seen.has(e.uri)) continue;
      if (isMediaFileEntry(e) !== null) {
        seen.add(e.uri);
        out.push(e);
      }
    }
  }
  out.sort((a, b) => b.modifiedEpoch - a.modifiedEpoch);
  return out;
}

function persistPlaylistNow(): void {
  if (testIsolationActive) return;
  savePersistedPlaylist({
    version: 1,
    items: mediaPlaylist(),
    repeatMode: playlistRepeatMode(),
  }).catch(() => {});
}

export function addToMediaPlaylist(entries: readonly FileEntry[], showFeedback = true): number {
  const current = mediaPlaylist();
  const existingUris = new Set(current.map((it) => it.uri));
  const additions: MediaPlaylistItem[] = [];
  for (const e of entries) {
    const kind = isMediaFileEntry(e);
    if (!kind || existingUris.has(e.uri)) continue;
    existingUris.add(e.uri);
    additions.push(fileEntryToPlaylistItem(e, kind));
  }
  if (additions.length === 0) {
    if (showFeedback) {
      showToast(entries.some((e) => isMediaFileEntry(e) !== null) ? "已在播放列表中" : "仅支持将音频或视频加入播放列表", "info");
    }
    return 0;
  }
  mediaPlaylist.set([...current, ...additions]);
  persistPlaylistNow();
  if (showFeedback) {
    showToast(`已加入播放列表（+${additions.length}）`, "ok");
  }
  return additions.length;
}

export function removeFromMediaPlaylist(uri: string): void {
  const next = mediaPlaylist().filter((it) => it.uri !== uri);
  if (next.length === mediaPlaylist().length) return;
  mediaPlaylist.set(next);
  persistPlaylistNow();
}

export interface MediaFolderSummary {
  readonly dirUri: string;
  readonly dirName: string;
  readonly parentPath: string;
  readonly items: FileEntry[];
  readonly audioCount: number;
  readonly videoCount: number;
}

export function getMediaFoldersSummary(): MediaFolderSummary[] {
  const byDir = new Map<string, FileEntry[]>();
  const seenUris = new Set<string>();
  for (const [dirUri, list] of Object.entries(fsStore())) {
    for (const e of list) {
      if (e.hidden || e.name.startsWith(".") || seenUris.has(e.uri)) continue;
      if (isMediaFileEntry(e) === null) continue;
      seenUris.add(e.uri);
      const bucket = byDir.get(dirUri) ?? [];
      bucket.push(e);
      byDir.set(dirUri, bucket);
    }
  }
  const out: MediaFolderSummary[] = [];
  for (const [dirUri, items] of byDir.entries()) {
    const clean = dirUri.replace(/^[a-z]+:\/\//, "").replace(/^\/+/, "");
    const segs = clean.split("/").filter(Boolean);
    const dirName = segs[segs.length - 1] || "本机存储";
    const parentPath =
      segs.length > 1
        ? segs.slice(Math.max(0, segs.length - 3), segs.length - 1).join(" / ")
        : "根目录";
    let audioCount = 0;
    let videoCount = 0;
    for (const it of items) {
      if (isMediaFileEntry(it) === "video") videoCount += 1;
      else audioCount += 1;
    }
    out.push({ dirUri, dirName, parentPath, items, audioCount, videoCount });
  }
  out.sort((a, b) => b.items.length - a.items.length || a.dirName.localeCompare(b.dirName));
  return out;
}

export function removeManyFromMediaPlaylist(uris: readonly string[]): number {
  const drop = new Set(uris);
  const before = mediaPlaylist();
  const next = before.filter((it) => !drop.has(it.uri));
  const removed = before.length - next.length;
  if (removed > 0) {
    mediaPlaylist.set(next);
    persistPlaylistNow();
  }
  return removed;
}

export function invertMediaPlaylistSelection(entries: readonly FileEntry[]): void {
  const current = mediaPlaylist();
  const existing = new Set(current.map((it) => it.uri));
  const toRemove = new Set<string>();
  const toAdd: MediaPlaylistItem[] = [];
  const seen = new Set<string>();

  for (const e of entries) {
    if (seen.has(e.uri)) continue;
    seen.add(e.uri);
    const kind = isMediaFileEntry(e);
    if (!kind) continue;
    if (existing.has(e.uri)) {
      toRemove.add(e.uri);
    } else {
      toAdd.push(fileEntryToPlaylistItem(e, kind));
    }
  }

  const next = [...current.filter((it) => !toRemove.has(it.uri)), ...toAdd];
  mediaPlaylist.set(next);
  persistPlaylistNow();
}

export function clearMediaPlaylist(): void {
  if (mediaPlaylist().length === 0) return;
  mediaPlaylist.set([]);
  persistPlaylistNow();
  showToast("已清空播放列表", "info");
}

export function cyclePlaylistRepeatMode(): PlaylistRepeatMode {
  const cur = playlistRepeatMode();
  const next: PlaylistRepeatMode = cur === "list" ? "one" : cur === "one" ? "shuffle" : "list";
  playlistRepeatMode.set(next);
  persistPlaylistNow();
  return next;
}

export function playFromPlaylist(uri: string): boolean {
  const item = mediaPlaylist().find((it) => it.uri === uri);
  if (!item) return false;
  const entry = playlistItemToFileEntry(item);
  previewEntry.set(entry);
  playlistDrawerOpen.set(false);
  playlistPickerOpen.set(false);
  return true;
}

function getActiveMediaQueue(current: FileEntry): FileEntry[] {
  const pl = mediaPlaylist();
  if (pl.some((it) => it.uri === current.uri)) {
    return pl.map(playlistItemToFileEntry);
  }
  const kind = isMediaFileEntry(current);
  const siblings = (fsStore()[current.parentUri] ?? []).filter(
    (e) => e.kind === "file" && isMediaFileEntry(e) === kind,
  );
  if (siblings.length > 0) {
    return siblings.some((e) => e.uri === current.uri) ? siblings : [current, ...siblings];
  }
  return [current];
}

export function resolveAdjacentMediaEntry(
  current: FileEntry,
  direction: "next" | "prev",
  autoAdvance = false,
): FileEntry | null {
  const mode = playlistRepeatMode();
  if (autoAdvance && mode === "one") {
    return current;
  }
  const queue = getActiveMediaQueue(current);
  if (queue.length <= 1) {
    return autoAdvance && mode === "list" ? current : null;
  }
  const idx = Math.max(0, queue.findIndex((e) => e.uri === current.uri));
  if (mode === "shuffle") {
    let pick = Math.floor(Math.random() * (queue.length - 1));
    if (pick >= idx) pick += 1;
    return queue[pick] ?? queue[(idx + 1) % queue.length];
  }
  const delta = direction === "next" ? 1 : -1;
  return queue[(idx + delta + queue.length) % queue.length];
}

export function playNextInPlaylist(autoAdvance = false): FileEntry | null {
  const cur = previewEntry();
  if (!cur) return null;
  const next = resolveAdjacentMediaEntry(cur, "next", autoAdvance);
  if (!next) return null;
  if (next.uri !== cur.uri) {
    previewEntry.set(next);
  }
  return next;
}

export function playPrevInPlaylist(): FileEntry | null {
  const cur = previewEntry();
  if (!cur) return null;
  const prev = resolveAdjacentMediaEntry(cur, "prev", false);
  if (!prev) return null;
  if (prev.uri !== cur.uri) {
    previewEntry.set(prev);
  }
  return prev;
}

export function resetAllStateForTest(): void {
  testIsolationActive = true;
  runtimeBootstrapped = false;
  nativeModeActive.set(false);
  nativePrimaryRoot.set("/storage/emulated/0");
  nativeStoragePermissionBlocked.set(false);
  nativeStoragePermissionHint.set("");
  storagePermissionPromptOpen.set(false);
  storagePermissionPromptDismissed.set(false);
  rescanningStorage.set(false);
  videoFullscreen.set(false);
  videoFullscreenOrientation.set("landscape");
  videoLongPressRate.set(3);
  settingsHydrated.set(false);
  cachedCategoryCounts.set(null);
  mediaPlaylist.set([]);
  playlistRepeatMode.set("list");
  playlistDrawerOpen.set(false);
  playlistPickerOpen.set(false);
  nativeIdentity.set(null);
  customExternalDrives.set([]);
  apkIconMap.set({});
  apkIconPending.clear();
  darkMode.set(false);
  accentPresetId.set("blue");
  cornerStyle.set("rounded");
  listDensity.set("comfortable");
  showFileExtensions.set(true);
  showHiddenFiles.set(false);
  defaultSortKey.set("name");
  defaultSortAsc.set(true);
  foldersFirst.set(true);
  tapOpenMode.set("single");
  confirmDelete.set(true);
  toastOnDone.set(true);
  foldableDualPolicy.set("external_or_peer");
  searchSmartCase.set(true);
  searchRegexDefault.set(false);
  searchIncludeHidden.set(false);
  searchIncludeExternal.set(true);
  deviceName.set("我的 Android 手机");
  signalServerUrl.set(DEFAULT_SIGNAL_URL);
  signalServerToken.set("owl-local-token-demo");
  autoResumeTransfers.set(true);
  conflictPolicy.set("rename");
  wifiOnlyLargeTransfers.set(true);
  defaultChecksumAlgo.set("SHA-256");
  manageAllFilesGranted.set(true);
  shareInboxEnabled.set(true);
  autoCheckOta.set(true);
  customUpdateMirror.set("");
  language.set("zh-CN");
  resetUpdaterStateForTest();
  previewFormFactor.set("auto");
  previewToolbarExpanded.set(true);
  fsStore.set(createInitialFs());
  volumes.set(createInitialVolumes());
  peers.set(createInitialPeers());
  transfers.set(createInitialTransfers());
  incomingShares.set(createInitialIncomingShares());
  activeTab.set("home");
  transferSubTab.set("devices");
  activePaneSide.set("left");
  leftPane.set(makePane("left", LOCAL_ROOT_URI));
  rightPane.set(makePane("right", "ssd://vol-ssd-01"));
  clipboard.set(null);
  homeSearchQuery.set("");
  homeSearchScope.set("all");
  homeSearchSmartCase.set(true);
  homeSearchRegex.set(false);
  homeFilterCategory.set("all");
  homeFilterExt.set("");
  homeFilterSize.set("any");
  homeFilterTime.set("any");
  homeFilterBarExpanded.set(false);
  homeSearchExpanded.set(false);
  browseSearchExpanded.set(false);
  homeSelectedCategory.set(null);
  homeCategoryViewMode.set("list");
  networkScenario.set("lan_direct");
  activePeerId.set("owl_StudioPC7x9kLm2Q");
  lastDiagnostic.set(null);
  actionSheetEntry.set(null);
  previewEntry.set(null);
  qrModalOpen.set(false);
  qrModalTab.set("scan");
  scannerTorchOn.set(false);
  qrManualInputOpen.set(false);
  qrPairInput.set("");
  clearLiveQrPollTimer();
  qrDecodingBusy.set(false);
  mobileHostStatus.set(null);
  discoveredLanPeers.set([]);
  lanScanning.set(false);
  lanPairModalPeer.set(null);
  lanPairCodeDraft.set("");
  lanPairingBusy.set(false);
  lanPairError.set(null);
  rememberedVolumePath.left = {};
  rememberedVolumePath.right = {};
  sendToPeerModal.set(null);
  sendToVolumeModal.set(null);
  newFolderModal.set(null);
  renameModal.set(null);
  deleteConfirmModal.set(null);
  safGrantModal.set(null);
  ejectConfirmModal.set(null);
  incomingShareModal.set(null);
  storageAnalyzerOpen.set(false);
  toastMessage.set(null);
}

export { CATEGORY_META };
