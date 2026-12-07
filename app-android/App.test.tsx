import { expect, open, test } from "nsh/test";
import {
  authorizePeerKeyNative,
  checkAllFilesPermissionNative,
  decodeQrFromImageNative,
  discoverLanPeersNative,
  extractApkIconNative,
  installApkNative,
  nativeCopyFileStreaming,
  openAllFilesPermissionNative,
  openFileWithSystemNative,
  pollLiveQrScanNative,
  renderPdfPageNative,
  restartAndroidAppNative,
  setAndroidNativeForTest,
  setScreenOrientationNative,
  startLiveQrScanNative,
  startPeerHostNative,
  stopLiveQrScanNative,
  unwrapAndroidNativeModule,
} from "./src/androidNativeBridge";
import { encodeQrCode, qrMatrixToRowRuns } from "./src/qrEncoder";
import { dispatchOperation, planOperation } from "./src/dispatcher";
import {
  COMMON_ANDROID_MUSIC_PATHS,
  WAVEFORM_BAR_COUNT,
  computeFallbackWaveform,
  scanAndroidStorageIndex,
} from "./src/nativeBackend";
import {
  DEFAULT_SIGNAL_URL,
  LOCAL_HOST_ID,
  LOCAL_HOST_PUB,
  LOCAL_ROOT_URI,
  createInitialFs,
  createInitialPeers,
  createInitialTransfers,
  createInitialVolumes,
} from "./src/mockData";
import {
  b64url,
  bytesEqual,
  chacha20Poly1305Open,
  chacha20Poly1305Seal,
  createOwlPeerIdentity,
  deriveSessionKeys,
  ed25519PublicKeyFromSeed,
  ed25519Sign,
  ed25519Verify,
  hexBytes,
  hostIdForPubKey,
  x25519ScalarMult,
} from "./src/owlpeerCrypto";
import {
  OwlPeerRpcClient,
  createMemoryPipePair,
  createNativeTcpFramePipe,
  serveMemoryOwlPeerHost,
} from "./src/owlpeerTransport";
import {
  canHolePunchNatPair,
  formatOwlPeerOffer,
  isOwlPeerHostId,
  parseOwlPeerOffer,
  runHolePunchNegotiation,
} from "./src/p2pHolePunch";
import {
  AUDIO_EXTENSIONS,
  inferCategoryForEntry,
  isSmartCaseSensitive,
  matchesEntry,
  parseGuidedQuery,
  splitHighlightSpans,
} from "./src/searchEngine";
import { buildCompactFsCacheSnapshot } from "./src/persistence";
import {
  addToMediaPlaylist,
  applyPersistedSettings,
  clearMediaPlaylist,
  cyclePlaylistRepeatMode,
  darkMode,
  enterVideoFullscreen,
  exitVideoFullscreen,
  mediaPlaylist,
  playlistRepeatMode,
  removeFromMediaPlaylist,
  rescanNativeAndroidStorage,
  rescanningStorage,
  resetAllStateForTest,
  resolveAdjacentMediaEntry,
  stripMockPeersForRealDevice,
  stripMockTransfersForRealDevice,
  toggleTheme,
  toggleVideoFullscreenOrientation,
  videoFullscreen,
  videoFullscreenOrientation,
  videoLongPressRate,
} from "./src/state";
import {
  applyPendingPackageNow,
  availableShellUpdate,
  buildApkDownloadMirrorUrls,
  getOrderedUpdateMirrors,
  lastCheckedAtMs,
  openShellApkDownload,
  resetUpdaterStateForTest,
  setCustomUpdateMirrorUrl,
  shouldAutoRecheckOnOpen,
  updateModalOpen,
  updaterMessage,
  updaterStatus,
} from "./src/updaterService";
import { ACCENT_PRESETS, resolveMobileTokens } from "./src/theme";
import {
  buildZipArchive,
  extractZipEntry,
  parseZipCentralDirectory,
  zipRecordsToMembers,
} from "./src/zipEngine";

test("PC-reused searchEngine: Smart Case, Regex, guided tokens (ext:/size>/contains:) and highlight spans", () => {
  expect(isSmartCaseSensitive("owl", true)).toBe(false);
  expect(isSmartCaseSensitive("Owl", true)).toBe(true);
  expect(isSmartCaseSensitive("Owl", false)).toBe(false);

  const guided = parseGuidedQuery("ext:mp4,mov size>10mb contains:打洞 demo");
  expect(guided.exts).toEqual(["mp4", "mov"]);
  expect(guided.minBytes).toBe(10 * 1024 * 1024);
  expect(guided.forcedContent).toBe(true);
  expect(guided.cleanQ).toBe("打洞 demo");

  const fs = createInitialFs();
  const note = fs[`${LOCAL_ROOT_URI}/Download`].find((e) => e.name === "OwlCommander-v0.2.1-Notes.md")!;
  const video = fs["ssd://vol-ssd-01"].find((e) => e.name === "2026-12-Shoot-Reel.mov")!;

  expect(matchesEntry(note, { query: "owlcommander", smartCase: true, useRegex: false }).matched).toBe(true);
  expect(matchesEntry(note, { query: "OWLCOMMANDER", smartCase: true, useRegex: false }).matched).toBe(false);
  expect(matchesEntry(note, { query: "OwlCommander", smartCase: true, useRegex: false }).matched).toBe(true);
  expect(matchesEntry(note, { query: "^Owl.*v0\\.2\\.1", smartCase: true, useRegex: true }).matched).toBe(true);
  expect(Boolean(matchesEntry(note, { query: "[unclosed", smartCase: true, useRegex: true }).regexError)).toBe(true);
  expect(matchesEntry(video, { query: "ext:mov size>1gb", smartCase: true, useRegex: false }).matched).toBe(true);
  expect(matchesEntry(note, { query: "contains:断点续传", smartCase: true, useRegex: false }).matched).toBe(true);

  const spans = splitHighlightSpans("OwlCommander-v0.2.1-Notes.md", "Notes", true, false);
  expect(spans.some((s) => s.matched && s.text === "Notes")).toBe(true);
});

test("P2P Hole-Punch protocol: offer parsing, NAT matrix, and strict zero-file-bytes-via-relay invariant", () => {
  expect(isOwlPeerHostId(LOCAL_HOST_ID)).toBe(true);
  expect(isOwlPeerHostId("owl_short")).toBe(false);

  const rawOffer = formatOwlPeerOffer({
    version: 1,
    id: LOCAL_HOST_ID,
    pub: LOCAL_HOST_PUB,
    lan: ["192.168.31.118:19427"],
    signal: DEFAULT_SIGNAL_URL,
    token: "pair_once_abc123",
    name: "Fold Phone",
  });
  expect(rawOffer.includes("owl-local-token")).toBe(false);

  const parsed = parseOwlPeerOffer(rawOffer);
  expect(parsed).not.toBe(null);
  expect(parsed!.id).toBe(LOCAL_HOST_ID);
  expect(canHolePunchNatPair("open_lan", "symmetric")).toBe(true);
  expect(canHolePunchNatPair("symmetric", "symmetric")).toBe(false);

  const peer = createInitialPeers()[0];
  const lanDiag = runHolePunchNegotiation(LOCAL_HOST_ID, peer, "lan_direct", DEFAULT_SIGNAL_URL);
  expect(lanDiag.transport).toBe("lan_direct");
  expect(lanDiag.signalingBytesSent).toBe(0);
  expect(lanDiag.fileBytesViaRelay).toBe(0);

  const p2pDiag = runHolePunchNegotiation(LOCAL_HOST_ID, peer, "p2p_holepunch", DEFAULT_SIGNAL_URL);
  expect(p2pDiag.transport).toBe("p2p_holepunch");
  expect(p2pDiag.signalingBytesSent > 0 && p2pDiag.signalingBytesSent < 1024).toBe(true);
  expect(p2pDiag.fileBytesViaRelay).toBe(0);

  const blockedDiag = runHolePunchNegotiation(LOCAL_HOST_ID, peer, "symmetric_nat_blocked", DEFAULT_SIGNAL_URL);
  expect(blockedDiag.transport).toBe("symmetric_nat_blocked");
  expect(blockedDiag.fileBytesViaRelay).toBe(0);
  expect(blockedDiag.advice.length >= 3).toBe(true);
});

test("OperationDispatcher: Copy/Cut/Paste conflict policies (rename/replace/skip), permanent delete, and busy eject guard", () => {
  let fs = createInitialFs();
  let volumes = createInitialVolumes();
  let transfers = createInitialTransfers();
  const peers = createInitialPeers();

  const ctx = {
    get fs() {
      return fs;
    },
    get volumes() {
      return volumes;
    },
    peers,
    get transfers() {
      return transfers;
    },
    setFs: (next: typeof fs) => {
      fs = next;
    },
    setVolumes: (next: typeof volumes) => {
      volumes = next;
    },
    setTransfers: (next: typeof transfers) => {
      transfers = next;
    },
  };

  const srcFile = fs[`${LOCAL_ROOT_URI}/Download`].find((e) => e.name === "Architecture-Spec.pdf")!;

  expect(
    dispatchOperation(
      {
        kind: "copy_or_move",
        mode: "copy",
        entries: [srcFile],
        targetDirUri: "ssd://vol-ssd-01",
        targetLabel: "Samsung T7 · SSD",
        conflictPolicy: "rename",
      },
      ctx,
    ).ok,
  ).toBe(true);
  expect(fs["ssd://vol-ssd-01"].some((e) => e.name === "Architecture-Spec.pdf")).toBe(true);

  dispatchOperation(
    {
      kind: "copy_or_move",
      mode: "copy",
      entries: [srcFile],
      targetDirUri: "ssd://vol-ssd-01",
      targetLabel: "Samsung T7 · SSD",
      conflictPolicy: "rename",
    },
    ctx,
  );
  expect(fs["ssd://vol-ssd-01"].some((e) => e.name === "Architecture-Spec (1).pdf")).toBe(true);

  const countBeforeSkip = fs["ssd://vol-ssd-01"].length;
  dispatchOperation(
    {
      kind: "copy_or_move",
      mode: "copy",
      entries: [srcFile],
      targetDirUri: "ssd://vol-ssd-01",
      targetLabel: "Samsung T7 · SSD",
      conflictPolicy: "skip",
    },
    ctx,
  );
  expect(fs["ssd://vol-ssd-01"].length).toBe(countBeforeSkip);

  const moveTarget = fs[`${LOCAL_ROOT_URI}/Download`].find((e) => e.name === "FieldTrip_VoiceMemo.m4a")!;
  expect(
    dispatchOperation(
      {
        kind: "copy_or_move",
        mode: "move",
        entries: [moveTarget],
        targetDirUri: "usb://vol-usb-02",
        targetLabel: "SanDisk · USB",
        conflictPolicy: "replace",
      },
      ctx,
    ).ok,
  ).toBe(true);
  expect(fs["usb://vol-usb-02"].some((e) => e.name === "FieldTrip_VoiceMemo.m4a")).toBe(true);
  expect(fs[`${LOCAL_ROOT_URI}/Download`].some((e) => e.name === "FieldTrip_VoiceMemo.m4a")).toBe(false);

  const delPlan = planOperation(
    { kind: "delete_permanent", entries: [fs[`${LOCAL_ROOT_URI}/Documents`][0]] },
    ctx,
  );
  expect(delPlan.reversible).toBe(false);

  transfers = [
    {
      ...transfers[0],
      id: "tx-ssd-busy",
      status: "transferring",
      volumeId: "vol-ssd-01",
      targetUri: "ssd://vol-ssd-01/busy.mp4",
      transport: "usb_otg",
    },
  ];
  expect(dispatchOperation({ kind: "eject_volume", volumeId: "vol-ssd-01" }, ctx).ok).toBe(false);
  expect(
    dispatchOperation({ kind: "eject_volume", volumeId: "vol-ssd-01", forcePauseTransfers: true }, ctx)
      .ok,
  ).toBe(true);
});

test("Compact Phone (390x844): Unified TopBar 4 Tabs, ViewPager swipe, no A/B bar, remembered volume paths & Copy/Cut/Paste", async () => {
  resetAllStateForTest();
  const app = await open("./App.tsx", { width: 390, height: 844, platform: "android" });

  // Unified TopBar holds all 4 tabs; bottom nav, left rail & pager dots are removed
  expect(app.shows("id:unified-top-bar")).toBe(true);
  expect(app.shows("id:top-tab-home")).toBe(true);
  expect(app.shows("id:top-tab-browse")).toBe(true);
  expect(app.shows("id:top-tab-transfer")).toBe(true);
  expect(app.shows("id:top-tab-settings")).toBe(true);
  expect(app.shows("id:phone-bottom-nav")).toBe(false);
  expect(app.shows("id:foldable-nav-rail")).toBe(false);
  expect(app.shows("id:screen-pager-dots")).toBe(false);
  // Yellow storage permission banners and stray isolated refresh icons are completely removed
  expect(app.shows("id:home-storage-perm-banner")).toBe(false);
  expect(app.shows("id:home-rescan-btn")).toBe(false);
  // TopBar Underline tab mode: active tab renders bottom underline indicator
  expect(app.shows("id:top-tab-underline-home")).toBe(true);
  expect(app.shows("id:top-tab-underline-browse")).toBe(false);
  // Search bar is hidden by default until TopBar Search button is tapped
  expect(app.shows("id:header-search-btn")).toBe(true);
  expect(app.shows("id:home-search-toolbar")).toBe(false);

  // Header OTA update button sits right next to Light/Dark toggle & opens clean Update Modal (no bottom bar)
  expect(app.shows("id:header-update-btn")).toBe(true);
  await app.press("id:header-update-btn");
  expect(app.shows("id:header-update-modal")).toBe(true);
  expect(app.shows("id:header-update-status")).toBe(true);
  await app.press("id:header-update-close");
  expect(app.shows("id:header-update-modal")).toBe(false);

  // Header light/dark quick toggle works
  await app.press("id:header-theme-toggle");
  await app.press("id:header-theme-toggle");

  // Screen 0: Tap TopBar Search icon -> reveals Home search bar -> search -> close collapses cleanly
  await app.press("id:header-search-btn");
  expect(app.shows("id:home-search-toolbar")).toBe(true);
  await app.type("id:home-search-input", "Shoot-Reel");
  expect(app.shows("id:home-hit-2026-12-Shoot-Reel.mov")).toBe(true);
  await app.press("id:home-search-close");
  expect(app.shows("id:home-search-toolbar")).toBe(false);

  // Real ViewPager follow-finger swipe left: Home -> Browse
  await app.drag("id:swipe-pager-container", { x: -170, y: 0 });
  expect(app.shows("id:top-tab-underline-browse")).toBe(true);
  expect(app.shows("id:pane-left-voltab-local")).toBe(true);
  expect(app.shows("id:pane-left-voltab-vol-ssd-01")).toBe(true);
  expect(app.shows("id:pane-left-perm-bar")).toBe(false);
  expect(app.shows("id:pane-left-scan-volumes")).toBe(false);
  expect(app.shows("id:pane-left-search-bar")).toBe(false);
  // Redundant A/B capsule row is completely gone on Compact Phone!
  expect(app.shows("id:compact-pane-switcher")).toBe(false);

  // Enter Download -> Verify trailing "..." button is removed -> Long-press opens action sheet -> Cut -> Switch SSD -> Paste
  await app.press("id:pane-left-row-Download");
  expect(app.shows("id:pane-left-more-OwlCommander-v0.2.1-Notes.md")).toBe(false);
  await app.longPress("id:pane-left-row-OwlCommander-v0.2.1-Notes.md");
  expect(app.shows("id:file-action-sheet")).toBe(true);
  await app.press("id:sheet-action-cut");
  expect(app.shows("id:floating-clipboard-bar")).toBe(true);

  await app.press("id:pane-left-voltab-vol-ssd-01");
  await app.press("id:clipboard-paste-btn");
  expect(app.shows("id:pane-left-row-OwlCommander-v0.2.1-Notes.md")).toBe(true);

  // Switching back to Local volume tab remembers Download folder!
  await app.press("id:pane-left-voltab-local");
  expect(app.shows("id:pane-left-row-Architecture-Spec.pdf")).toBe(true);

  // ViewPager swipe left: Browse -> Transfer -> Settings -> swipe right back to Transfer
  await app.drag("id:swipe-pager-container", { x: -170, y: 0 });
  expect(app.shows("id:transfer-subtab-devices")).toBe(true);
  // Engineer-style verbose green policy banner is completely gone!
  expect(app.shows("id:zero-relay-policy-banner")).toBe(false);

  await app.drag("id:swipe-pager-container", { x: -170, y: 0 });
  expect(app.shows("id:settings-section-appearance")).toBe(true);

  await app.drag("id:swipe-pager-container", { x: 170, y: 0 });
  expect(app.shows("id:transfer-subtab-devices")).toBe(true);
});

test("Foldable Expanded (840x960): Unified TopBar (no left rail), Dual-Pane independent Top Volume Tabs & cross-pane transfer", async () => {
  resetAllStateForTest();
  const app = await open("./App.tsx", {
    width: 840,
    height: 960,
    platform: "android",
    reservedRegions: [{ kind: "division", bounds: { origin: { x: 412, y: 0 }, size: { width: 16, height: 960 } } }],
  });

  expect(app.shows("id:preview-toolbar")).toBe(false);
  expect(app.shows("id:foldable-nav-rail")).toBe(false);
  expect(app.shows("id:unified-top-bar")).toBe(true);

  // Tap TopBar Browse tab (animates ViewPager smoothly to Browse)
  await app.press("id:top-tab-browse");
  expect(app.shows("id:foldable-dual-pane")).toBe(true);
  expect(app.shows("id:pane-right-row-2026-12-Shoot-Reel.mov")).toBe(true);

  // Copy file from Left (Local Download) -> Right (Samsung T7 SSD)
  await app.press("id:pane-left-row-Download");
  await app.press("id:pane-left-check-Architecture-Spec.pdf");
  await app.press("id:dual-pane-send-right");
  expect(app.shows("id:pane-right-row-Architecture-Spec.pdf")).toBe(true);

  // Fold to 390x844 lands cleanly on active pane without A/B capsule
  await app.setViewport(390, 844);
  expect(app.shows("id:compact-workspace")).toBe(true);
  expect(app.shows("id:compact-pane-switcher")).toBe(false);
});

test("Camera-first QR Scanner (Scan + My QR tabs), Unified Transfer & PC-ported Settings", async () => {
  resetAllStateForTest();
  const app = await open("./App.tsx", { width: 920, height: 980, platform: "windows" });

  // Header QR button opens Camera Scan viewfinder tab by default!
  await app.press("id:header-qr-scan");
  expect(app.shows("id:qr-pairing-modal")).toBe(true);
  expect(app.shows("id:qr-scan-pane")).toBe(true);
  expect(app.shows("id:qr-camera-viewfinder")).toBe(true);
  expect(app.shows("id:qr-myqr-pane")).toBe(false);

  // Toggle torch & switch to "我的二维码" tab for phone-to-phone pairing
  await app.press("id:qr-toggle-flash");
  await app.press("id:qr-tab-myqr");
  expect(app.shows("id:qr-myqr-pane")).toBe(true);
  await app.press("id:qr-tab-scan");
  await app.press("id:qr-simulate-scan");

  // Switch to Transfer tab -> verify newly paired ThinkPad X1 + Queue + History
  await app.press("id:top-tab-transfer");
  expect(app.shows("id:peer-card-owl_LaptopPro9aBc3De")).toBe(true);
  expect(app.shows("id:zero-relay-policy-banner")).toBe(false);

  await app.press("id:transfer-subtab-queue");
  expect(app.shows("id:transfer-card-tx-resumable-01")).toBe(true);
  await app.press("id:transfer-toggle-tx-resumable-01");
  await app.press("id:transfer-finish-tx-resumable-01");

  await app.press("id:transfer-subtab-history");
  expect(app.shows("id:history-card-tx-done-02")).toBe(true);
  expect(app.shows("id:history-card-tx-failed-03")).toBe(true);

  // Switch to Settings tab -> test dark toggle sync, corner style, language switch & analyzer
  await app.press("id:top-tab-settings");
  await app.press("id:setting-corner-square");
  await app.press("id:setting-density-compact");
  await app.press("id:setting-show-ext");

  await app.type("id:settings-search-input", "语言");
  await app.press("id:setting-lang-en");
  expect(app.texts()).toContain("Home");
  expect(app.texts()).toContain("Browse");
  expect(app.texts()).toContain("Transfer");
  expect(app.texts()).toContain("Settings");
  await app.press("id:setting-lang-zh-CN");

  await app.clear("id:settings-search-input");
  await app.type("id:settings-search-input", "存储空间");
  await app.press("id:settings-open-analyzer");
  expect(app.shows("id:storage-analyzer-card")).toBe(true);

  // Verify OTA Updater card & manual Check Update work cleanly in Settings
  await app.clear("id:settings-search-input");
  await app.type("id:settings-search-input", "更新");
  expect(app.shows("id:settings-updater-card")).toBe(true);
  expect(app.shows("id:setting-auto-ota")).toBe(true);
  expect(app.shows("id:setting-check-update")).toBe(true);
  await app.press("id:setting-auto-ota");
  await app.press("id:setting-auto-ota");
  await app.press("id:setting-check-update");
  expect(app.shows("id:settings-updater-status")).toBe(true);
});

test("Settings Accent Dropdown, Home External Drive Eject (removed from Settings), Multi-Select All/Invert & Multi-Dim Search", async () => {
  resetAllStateForTest();
  const app = await open("./App.tsx", { width: 390, height: 844, platform: "android" });

  // 1. Home: no trailing "..." on recent files; external drive card has direct Eject button
  expect(app.shows("id:home-recent-more-OwlCommander-v0.2.1-Notes.md")).toBe(false);
  expect(app.shows("id:home-vol-eject-vol-ssd-01")).toBe(true);

  // Clicking Home drive Eject opens safe eject confirm modal without navigating away from Home
  await app.press("id:home-vol-eject-vol-ssd-01");
  expect(app.shows("id:eject-confirm-modal")).toBe(true);
  await app.press("id:eject-confirm-btn");
  expect(app.shows("id:home-vol-chip-vol-ssd-01")).toBe(false);

  // 2. Multi-dimensional search filters on Home (expand search via TopBar button first)
  expect(app.shows("id:home-search-toolbar")).toBe(false);
  await app.press("id:header-search-btn");
  expect(app.shows("id:home-search-toolbar")).toBe(true);
  await app.press("id:home-search-filter-toggle");
  expect(app.shows("id:home-filter-panel")).toBe(true);
  await app.press("id:home-fext-pdf");
  expect(app.shows("id:home-hit-Architecture-Spec.pdf")).toBe(true);
  expect(app.shows("id:home-hit-Contract-Signed.pdf")).toBe(true);
  await app.press("id:home-fsize-gt_10mb");
  expect(app.shows("id:home-hit-Architecture-Spec.pdf")).toBe(true);
  expect(app.shows("id:home-hit-Contract-Signed.pdf")).toBe(false);
  await app.press("id:home-ftime-today");
  expect(app.shows("id:home-hit-Architecture-Spec.pdf")).toBe(true);
  await app.press("id:home-freset");
  await app.press("id:home-search-close");
  expect(app.shows("id:home-search-toolbar")).toBe(false);

  // 3. Browse: multi-select All & Invert + pane multi-dimensional filters (hidden by default)
  await app.press("id:top-tab-browse");
  await app.press("id:pane-left-row-Download");
  await app.press("id:pane-left-check-Architecture-Spec.pdf");
  expect(app.shows("id:floating-multiselect-bar")).toBe(true);
  expect(app.shows("id:multiselect-select-all")).toBe(true);
  expect(app.shows("id:multiselect-invert")).toBe(true);

  // Download has 5 files: 1 selected -> Invert selects 4 -> Select All selects 5
  await app.press("id:multiselect-invert");
  expect(app.texts()).toContain("已选 4 项");
  await app.press("id:multiselect-select-all");
  expect(app.texts()).toContain("已选 5 项");
  await app.press("id:multiselect-clear");
  expect(app.shows("id:floating-multiselect-bar")).toBe(false);

  // Pane multi-dim filter: expand via TopBar Search button -> category = archives -> close collapses cleanly
  expect(app.shows("id:pane-left-search-bar")).toBe(false);
  await app.press("id:header-search-btn");
  expect(app.shows("id:pane-left-search-bar")).toBe(true);
  await app.press("id:pane-left-filter-toggle");
  await app.press("id:pane-left-fcat-archives");
  expect(app.shows("id:pane-left-row-DesignAssets_2026Q4.zip")).toBe(true);
  expect(app.shows("id:pane-left-row-Architecture-Spec.pdf")).toBe(false);
  await app.press("id:pane-left-freset");
  await app.press("id:pane-left-search-close");
  expect(app.shows("id:pane-left-search-bar")).toBe(false);

  // 4. Settings: Accent color Dropdown (single row trigger -> opens menu -> picks color -> auto-closes)
  //    AND external drive eject buttons are removed from Settings!
  await app.press("id:top-tab-settings");
  expect(app.shows("id:top-tab-underline-settings")).toBe(true);
  expect(app.shows("id:setting-accent-dropdown")).toBe(true);
  expect(app.shows("id:setting-accent-menu")).toBe(false);
  await app.press("id:setting-accent-dropdown");
  expect(app.shows("id:setting-accent-menu")).toBe(true);
  await app.press("id:setting-accent-emerald");
  expect(app.shows("id:setting-accent-menu")).toBe(false);
  expect(app.texts()).toContain("Jade Green");
  expect(app.texts().includes("弹出")).toBe(false);
});

test("In-App Full File Previewers: Image, Video, Audio, Document/PDF & Archive Browser with Dispatcher Extraction", async () => {
  resetAllStateForTest();
  const app = await open("./App.tsx", { width: 390, height: 844, platform: "android" });

  await app.press("id:top-tab-browse");

  // 1. Image Viewer: DCIM -> Camera -> IMG_20261206_091005.jpg (zoom 2x + horizontal swipe prev/next)
  await app.press("id:pane-left-row-DCIM");
  await app.press("id:pane-left-row-Camera");
  await app.press("id:pane-left-row-IMG_20261206_091005.jpg");
  expect(app.shows("id:preview-image-viewer")).toBe(true);
  expect(app.shows("id:preview-image-stage")).toBe(true);
  await app.press("id:preview-image-zoom-2x");
  expect(app.texts()).toContain("2x");
  // Swipe left on image stage -> next sibling image
  await app.drag("id:preview-image-stage", { x: -120, y: 0 });
  expect(app.texts()).toContain("IMG_Foldable_Macro.heic");
  expect(app.texts()).toContain("3 / 3");
  // Swipe right on image stage -> previous sibling image
  await app.drag("id:preview-image-stage", { x: 120, y: 0 });
  expect(app.texts()).toContain("IMG_20261206_091005.jpg");
  expect(app.texts()).toContain("2 / 3");
  await app.press("id:preview-close-btn");

  // 2. Video Player: VID_4K60_StudioTour.mp4 (pure media icons, long-press 2x/3x/4x/5x boost bar, MediaSeekBar drag, swipe seek, rate 1.5x, mute, zero-interruption fullscreen)
  await app.press("id:pane-left-row-VID_4K60_StudioTour.mp4");
  expect(app.shows("id:preview-video-player")).toBe(true);
  expect(app.shows("id:preview-video-surface")).toBe(true);
  // Traditional icon-only transport controls (no Chinese text buttons like 播放/暂停/静音/全屏)
  expect(app.texts().includes("播放")).toBe(false);
  expect(app.texts().includes("静音")).toBe(false);
  expect(app.texts().includes("全屏")).toBe(false);
  // Long-press fast-forward boost speed selector defaults to 3x and supports 2x / 3x / 4x / 5x
  expect(app.shows("id:preview-video-boost-bar")).toBe(true);
  expect(app.texts()).toContain("长按快放 · 3x");
  expect(app.shows("id:preview-video-boost-2x")).toBe(true);
  expect(app.shows("id:preview-video-boost-3x")).toBe(true);
  expect(app.shows("id:preview-video-boost-4x")).toBe(true);
  expect(app.shows("id:preview-video-boost-5x")).toBe(true);
  await app.press("id:preview-video-boost-2x");
  expect(app.texts()).toContain("长按快放 · 2x");
  await app.press("id:preview-video-boost-4x");
  expect(app.texts()).toContain("长按快放 · 4x");
  await app.press("id:preview-video-boost-5x");
  expect(app.texts()).toContain("长按快放 · 5x");
  await app.press("id:preview-video-boost-3x");
  expect(app.texts()).toContain("长按快放 · 3x");

  await app.press("id:preview-video-playpause");
  await app.press("id:preview-video-fwd10");
  expect(app.texts()).toContain("00:10");
  // Seamless fullscreen enter & exit preserves playback position and never remounts preview-video-surface
  await app.press("id:preview-video-fullscreen");
  expect(app.shows("id:preview-video-fullscreen-overlay")).toBe(true);
  expect(app.shows("id:preview-video-surface")).toBe(true);
  expect(app.shows("id:preview-video-exit-fullscreen")).toBe(true);
  expect(app.shows("id:preview-close-btn")).toBe(false);
  expect(app.shows("id:preview-video-boost-5x")).toBe(true);
  expect(app.texts()).toContain("00:10");
  expect(app.texts().includes("00:00")).toBe(false);
  await app.press("id:preview-video-boost-5x");
  expect(app.texts()).toContain("长按快放 · 5x");
  await app.press("id:preview-video-exit-fullscreen");
  expect(app.shows("id:preview-video-fullscreen-overlay")).toBe(false);
  expect(app.shows("id:preview-video-surface")).toBe(true);
  expect(app.shows("id:preview-close-btn")).toBe(true);
  expect(app.texts()).toContain("00:10");
  expect(app.texts().includes("00:00")).toBe(false);
  expect(app.texts()).toContain("长按快放 · 5x");
  // Verify persisted videoLongPressRate hydration helper
  expect(videoLongPressRate()).toBe(3);
  applyPersistedSettings({ videoLongPressRate: 4 });
  expect(videoLongPressRate()).toBe(4);
  applyPersistedSettings({ videoLongPressRate: 3 });
  expect(videoLongPressRate()).toBe(3);
  // MediaSeekBar drag jumps playback time immediately
  await app.drag("id:preview-video-scrubber", { x: 90, y: 0 });
  expect(app.texts().includes("00:10")).toBe(false);
  // Horizontal swipe right on video gesture layer seeks forward cleanly
  await app.drag("id:preview-video-gesture-layer", { x: 80, y: 0 });
  await app.press("id:preview-video-rate");
  expect(app.texts()).toContain("1.5x");
  await app.press("id:preview-video-mute");
  await app.press("id:preview-close-btn");

  // 2b. Verify rescanNativeAndroidStorage exposes immediate loading feedback state
  expect(rescanningStorage()).toBe(false);
  const rescanPromise = rescanNativeAndroidStorage(true);
  expect(rescanningStorage()).toBe(true);
  await rescanPromise;
  expect(rescanningStorage()).toBe(false);

  // 3. Navigate to Download -> Long-press Audio -> Add to Playlist -> Open Audio Player (icon-only + MediaSeekBar + Playlist drawer)
  await app.press("id:pane-left-crumb-0");
  await app.press("id:pane-left-row-Download");
  await app.longPress("id:pane-left-row-FieldTrip_VoiceMemo.m4a");
  expect(app.shows("id:sheet-action-playlist")).toBe(true);
  await app.press("id:sheet-action-playlist");

  await app.press("id:pane-left-row-FieldTrip_VoiceMemo.m4a");
  expect(app.shows("id:preview-audio-player")).toBe(true);
  expect(app.texts().includes("上一首")).toBe(false);
  expect(app.texts().includes("下一首")).toBe(false);
  expect(app.texts().includes("播放")).toBe(false);
  // Dense 52-bar interactive waveform renders cleanly and supports direct drag-to-seek synced with MediaSeekBar
  expect(WAVEFORM_BAR_COUNT).toBe(52);
  expect(app.shows("id:preview-audio-waveform")).toBe(true);
  expect(app.shows("id:preview-audio-wf-0")).toBe(true);
  expect(app.shows("id:preview-audio-wf-51")).toBe(true);
  await app.drag("id:preview-audio-waveform", { x: 110, y: 0 });
  expect(app.texts().includes("00:00")).toBe(false);
  await app.press("id:preview-audio-playpause");
  // Drag Audio MediaSeekBar -> stays synced
  await app.drag("id:preview-audio-scrubber", { x: 40, y: 0 });
  await app.press("id:preview-audio-rate");
  expect(app.texts()).toContain("1.25x");
  await app.press("id:preview-audio-repeat");
  // Open in-player Playlist Drawer -> test By Folder mode, Select All / Invert, and By File picker
  await app.press("id:preview-audio-playlist");
  expect(app.shows("id:media-playlist-drawer")).toBe(true);
  expect(app.shows("id:playlist-item-FieldTrip_VoiceMemo.m4a")).toBe(true);
  await app.press("id:playlist-add-media-btn");
  expect(app.shows("id:playlist-picker-list")).toBe(true);
  // Switch to By-Folder mode -> one-tap add entire Music folder
  await app.press("id:playlist-picker-mode-folders");
  expect(app.shows("id:playlist-picker-folder-list")).toBe(true);
  expect(app.shows("id:playlist-pick-folder-Music")).toBe(true);
  await app.press("id:playlist-pick-folder-Music");
  // Test Select All & Invert batch controls
  await app.press("id:playlist-picker-select-all");
  await app.press("id:playlist-picker-invert");
  expect(app.shows("id:playlist-picker-folder-list")).toBe(true);
  // Switch back to By-File mode -> pick video & audio -> Done
  await app.press("id:playlist-picker-mode-files");
  await app.press("id:playlist-pick-FieldTrip_VoiceMemo.m4a");
  await app.press("id:playlist-pick-VID_4K60_StudioTour.mp4");
  await app.press("id:playlist-picker-done");
  expect(app.shows("id:playlist-item-VID_4K60_StudioTour.mp4")).toBe(true);
  await app.press("id:playlist-remove-FieldTrip_VoiceMemo.m4a");
  expect(app.shows("id:playlist-item-FieldTrip_VoiceMemo.m4a")).toBe(false);
  await app.press("id:playlist-play-VID_4K60_StudioTour.mp4");
  expect(app.shows("id:preview-video-player")).toBe(true);
  await app.press("id:preview-close-btn");

  // 4. Markdown / Text Previewer (mode toggle, line numbers, font size +)
  await app.press("id:pane-left-row-OwlCommander-v0.2.1-Notes.md");
  expect(app.shows("id:preview-doc-viewer")).toBe(true);
  await app.press("id:preview-doc-mode");
  expect(app.texts()).toContain("阅读模式");
  await app.press("id:preview-doc-font-inc");
  expect(app.texts()).toContain("13");
  await app.press("id:preview-close-btn");

  // 5. PDF Multi-Page Viewer (Architecture-Spec.pdf -> next page)
  await app.press("id:pane-left-row-Architecture-Spec.pdf");
  expect(app.shows("id:preview-pdf-viewer")).toBe(true);
  expect(app.texts()).toContain("第 1 / 3 页");
  await app.press("id:preview-pdf-next");
  expect(app.texts()).toContain("第 2 / 3 页");
  await app.press("id:preview-close-btn");

  // 6. Archive In-App Browser (DesignAssets_2026Q4.zip -> preview inner README.md -> back -> extract all via Dispatcher)
  await app.press("id:pane-left-row-DesignAssets_2026Q4.zip");
  expect(app.shows("id:preview-archive-viewer")).toBe(true);
  await app.press("id:archive-preview-btn-README.md");
  expect(app.shows("id:archive-member-preview")).toBe(true);
  await app.press("id:archive-member-back");
  await app.press("id:archive-extract-all");
  // Modal closes and extracted files appear directly in Download via OperationDispatcher
  expect(app.shows("id:file-preview-sheet")).toBe(false);
  expect(app.shows("id:pane-left-row-README.md")).toBe(true);
  expect(app.shows("id:pane-left-row-palette.json")).toBe(true);
});

function fromHex(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

test("Real ZIP engine: build (STORE + DEFLATE), parse Central Directory, CRC-32 verify & extract", () => {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const smallBytes = enc.encode("hello owl");
  const bigMarkdown = enc.encode("# OwlCommander\n".repeat(400));

  const zipBytes = buildZipArchive([
    { path: "hello.txt", data: smallBytes },
    { path: "docs/README.md", data: bigMarkdown },
  ]);

  const records = parseZipCentralDirectory(zipBytes);
  expect(records.length).toBe(2);
  expect(records[0].path).toBe("hello.txt");
  expect(records[0].method).toBe(0); // STORE
  expect(records[1].path).toBe("docs/README.md");
  expect(records[1].method).toBe(8); // DEFLATE
  expect(records[1].compressedSize < bigMarkdown.length).toBe(true);

  expect(dec.decode(extractZipEntry(zipBytes, records[0]))).toBe("hello owl");
  expect(bytesEqual(extractZipEntry(zipBytes, records[1]), bigMarkdown)).toBe(true);

  const members = zipRecordsToMembers(zipBytes, records);
  expect(members.length).toBe(2);
  expect(members[0].previewText).toBe("hello owl");
});

test("Wire-compatible OwlPeer v1 crypto: desktop hostId vector, RFC 7748 X25519, RFC 8032 Ed25519, RFC 8439 ChaCha20-Poly1305 & E2EE RPC", async () => {
  // 1. Desktop owlpeer/crypto.rs known vector: host_id_for([0u8; 32]) === "owl_Zmh6rfhivXdsj8GL"
  expect(hostIdForPubKey(new Uint8Array(32))).toBe("owl_Zmh6rfhivXdsj8GL");

  // 2. RFC 7748 Section 6.1 X25519 official test vector
  const xScalar = fromHex("a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4");
  const xU = fromHex("e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c");
  const xOut = x25519ScalarMult(xScalar, xU);
  expect(hexBytes(xOut)).toBe("c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552");

  // 3. RFC 8032 Section 7.1 Ed25519 Test 1 (empty message)
  const edSeed = fromHex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60");
  const edPub = ed25519PublicKeyFromSeed(edSeed);
  expect(hexBytes(edPub)).toBe("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
  const edSig = ed25519Sign(edSeed, new Uint8Array(0));
  expect(hexBytes(edSig)).toBe(
    "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155" +
      "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
  );
  expect(ed25519Verify(edPub, new Uint8Array(0), edSig)).toBe(true);
  expect(ed25519Verify(edPub, new Uint8Array([1]), edSig)).toBe(false);

  // 4. RFC 8439 Section 2.8.2 ChaCha20-Poly1305 AEAD official vector
  const aeadKey = fromHex("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f");
  const aeadNonce = fromHex("070000004041424344454647");
  const aeadAad = fromHex("50515253c0c1c2c3c4c5c6c7");
  const aeadPlain = new TextEncoder().encode(
    "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.",
  );
  const sealed = chacha20Poly1305Seal(aeadKey, aeadNonce, aeadAad, aeadPlain);
  const expectedTag = "1ae10b594f09e26a7e902ecbd0600691";
  expect(hexBytes(sealed.subarray(sealed.length - 16))).toBe(expectedTag);
  expect(bytesEqual(chacha20Poly1305Open(aeadKey, aeadNonce, aeadAad, sealed), aeadPlain)).toBe(true);

  // 5. Directional replay & tamper rejection (matching desktop crypto.rs)
  const th = new Uint8Array(32).fill(7);
  const shared = new Uint8Array(32).fill(9);
  const cKeys = deriveSessionKeys(shared, th, true);
  const sKeys = deriveSessionKeys(shared, th, false);
  const f0 = cKeys.send.seal(new TextEncoder().encode("zero"));
  const f1 = cKeys.send.seal(new TextEncoder().encode("one"));
  expect(new TextDecoder().decode(sKeys.recv.open(f0))).toBe("zero");
  let replayFailed = false;
  try {
    sKeys.recv.open(f0);
  } catch {
    replayFailed = true;
  }
  expect(replayFailed).toBe(true);
  expect(f1.length > 16).toBe(true);

  // 6. Full E2EE Mutual-Auth Handshake + Multi-Chunk (>256 KiB) Upload & Download RPC
  const clientId = createOwlPeerIdentity();
  const hostId = createOwlPeerIdentity();
  expect(b64url(hostId.pubKey)).toBe(hostId.pubB64);

  const [clientPipe, hostPipe] = createMemoryPipePair();
  const hostFiles = new Map<string, Uint8Array>();
  const serverTask = serveMemoryOwlPeerHost(hostPipe, hostId, "Desktop Test PC", hostFiles, "pair_tok_1");

  const rpc = await OwlPeerRpcClient.connect(
    clientPipe,
    clientId,
    "Android Fold",
    hostId.pubKey,
    "pair_tok_1",
  );
  const info = await rpc.info();
  expect(info.hostId).toBe(hostId.hostId);
  expect(info.name).toBe("Desktop Test PC");

  // Upload 300 KiB payload (2 chunks: 256 KiB + 44 KiB) with SHA-256 verification
  const payload = new Uint8Array(300 * 1024);
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 31) & 0xff;
  const up = await rpc.uploadFile("/big-sample.bin", payload);
  const listed = await rpc.list("/");
  expect(listed.some((it) => it.name === "big-sample.bin" && it.size === payload.length)).toBe(true);

  const dl = await rpc.downloadFile("/big-sample.bin");
  expect(dl.sha256Hex).toBe(up.sha256Hex);
  expect(bytesEqual(dl.bytes, payload)).toBe(true);
  expect(await rpc.hash("/big-sample.bin")).toBe(up.sha256Hex);

  rpc.close();
  await serverTask;
});

test("Photos default Grid View, Browse List/Grid toggle with multi-select check badge, and theme-adaptive Owl SVG logo", async () => {
  resetAllStateForTest();
  const app = await open("./App.tsx", { width: 390, height: 844, platform: "android" });

  // Theme-adaptive Owl SVG logo present in header
  expect(app.shows("id:header-owl-logo")).toBe(true);

  // Home -> Photos category defaults to Grid View inside animated transition stage
  expect(app.shows("id:home-category-transition-stage")).toBe(true);
  await app.press("id:home-cat-photos");
  expect(app.shows("id:home-cat-view-photos")).toBe(true);
  expect(app.shows("id:home-cat-grid")).toBe(true);
  expect(app.shows("id:home-cat-tile-IMG_20261206_091005.jpg")).toBe(true);

  // Tapping a grid photo tile opens the swipeable Image Previewer
  await app.press("id:home-cat-tile-IMG_20261206_091005.jpg");
  expect(app.shows("id:preview-image-viewer")).toBe(true);
  await app.press("id:preview-close-btn");

  // Toggle Home category Grid -> List -> Grid
  await app.press("id:home-cat-viewmode");
  expect(app.shows("id:home-cat-list")).toBe(true);
  expect(app.shows("id:home-cat-grid")).toBe(false);
  await app.press("id:home-cat-viewmode");
  expect(app.shows("id:home-cat-grid")).toBe(true);
  await app.press("id:home-cat-back");

  // Home -> Videos category also defaults to Grid View with play badge overlay
  await app.press("id:home-cat-videos");
  expect(app.shows("id:home-cat-grid")).toBe(true);
  expect(app.shows("id:home-cat-vidplay-VID_4K60_StudioTour.mp4")).toBe(true);
  await app.press("id:home-cat-back");

  // Browse -> DCIM -> Camera -> toggle List/Grid -> verify photo + video tiles & multi-select check circles
  await app.press("id:top-tab-browse");
  await app.press("id:pane-left-row-DCIM");
  await app.press("id:pane-left-row-Camera");
  expect(app.shows("id:pane-left-viewmode")).toBe(true);
  await app.press("id:pane-left-viewmode");
  expect(app.shows("id:pane-left-grid")).toBe(true);
  expect(app.shows("id:pane-left-tile-IMG_20261206_091005.jpg")).toBe(true);
  expect(app.shows("id:pane-left-vidplay-VID_4K60_StudioTour.mp4")).toBe(true);

  // Enter multi-select in Grid View -> top-right check circles appear and toggle cleanly
  await app.press("id:pane-left-multiselect");
  expect(app.shows("id:pane-left-gridcheck-IMG_20261206_091005.jpg")).toBe(true);
  expect(app.shows("id:floating-multiselect-bar")).toBe(true);
  await app.press("id:multiselect-clear");

  // Switch back to List View
  await app.press("id:pane-left-viewmode");
  expect(app.shows("id:pane-left-grid")).toBe(false);
  expect(app.shows("id:pane-left-row-IMG_20261206_091005.jpg")).toBe(true);

  // Settings -> Accent Dropdown includes NSH Neon & full PC theme families with legible contrast
  await app.press("id:top-tab-settings");
  await app.press("id:setting-accent-dropdown");
  expect(app.shows("id:setting-accent-nsh")).toBe(true);
  await app.press("id:setting-accent-nsh");
  expect(app.texts()).toContain("NSH Neon");

  const neonDark = resolveMobileTokens(true, "nsh");
  expect(neonDark.accent).toBe("#a9d63f");
  expect(neonDark.accentFg).toBe("#0d1117");
  expect(neonDark.primaryBtn).toBe("#a9d63f");
  expect(neonDark.primaryBtnFg).toBe("#0d1117");
  const neonLight = resolveMobileTokens(false, "nsh");
  expect(neonLight.accent).toBe("#4a6d0a");
  expect(neonLight.accentFg).toBe("#ffffff");
  expect(ACCENT_PRESETS.length >= 18).toBe(true);
});

test("Music scan completeness: all 19 audio extensions, common music app paths, and DCIM-proof fair scan priority", async () => {
  const expectedAudioExts = [
    "mp3",
    "flac",
    "wav",
    "aac",
    "m4a",
    "ogg",
    "opus",
    "wma",
    "ape",
    "alac",
    "amr",
    "aiff",
    "aif",
    "mid",
    "midi",
    "mka",
    "wv",
    "dsf",
    "dff",
  ];
  for (const ext of expectedAudioExts) {
    expect(AUDIO_EXTENSIONS.has(ext)).toBe(true);
    expect(
      inferCategoryForEntry({
        id: `local:///Music/track.${ext}`,
        name: `track.${ext}`,
        uri: `local:///Music/track.${ext}`,
        parentUri: "local:///Music",
        kind: "file",
        size: 1024,
        modifiedAt: "今天 10:00",
        modifiedEpoch: Date.now(),
        ext,
      }),
    ).toBe("audio");
  }

  expect(COMMON_ANDROID_MUSIC_PATHS).toContain("netease/cloudmusic");
  expect(COMMON_ANDROID_MUSIC_PATHS).toContain("qqmusic");
  expect(COMMON_ANDROID_MUSIC_PATHS).toContain("kgmusic");
  expect(COMMON_ANDROID_MUSIC_PATHS).toContain("KuwoMusic");
  expect(COMMON_ANDROID_MUSIC_PATHS).toContain("MIUI/music");
  expect(COMMON_ANDROID_MUSIC_PATHS).toContain("Podcasts");
  expect(COMMON_ANDROID_MUSIC_PATHS).toContain("Audio");

  // Simulate an Android storage layout where DCIM/Camera has 500 photos (far exceeding maxFiles = 60)
  // and verify Music, netease/cloudmusic, and qqmusic are ALL scanned first and never starved!
  const mkDir = (parentUri: string, name: string) => ({
    id: `${parentUri}/${name}`,
    name,
    uri: `${parentUri}/${name}`,
    parentUri,
    kind: "dir" as const,
    size: 0,
    modifiedAt: "今天 10:00",
    modifiedEpoch: Date.now(),
    ext: "",
  });
  const mkFile = (parentUri: string, name: string) => {
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    const base = {
      id: `${parentUri}/${name}`,
      name,
      uri: `${parentUri}/${name}`,
      parentUri,
      kind: "file" as const,
      size: 4096,
      modifiedAt: "今天 10:00",
      modifiedEpoch: Date.now(),
      ext,
    };
    return { ...base, category: inferCategoryForEntry(base) };
  };

  const rootPath = "/storage/emulated/0";
  const rootUri = "local:///storage/emulated/0";
  const mockTree: Record<string, ReturnType<typeof mkDir | typeof mkFile>[]> = {
    [rootPath]: [
      mkDir(rootUri, "DCIM"),
      mkDir(rootUri, "Music"),
      mkDir(rootUri, "netease"),
      mkDir(rootUri, "qqmusic"),
    ],
    [`${rootPath}/DCIM`]: [mkDir(`${rootUri}/DCIM`, "Camera")],
    [`${rootPath}/DCIM/Camera`]: Array.from({ length: 500 }, (_, i) =>
      mkFile(`${rootUri}/DCIM/Camera`, `IMG_${String(i).padStart(4, "0")}.jpg`),
    ),
    [`${rootPath}/Music`]: [mkDir(`${rootUri}/Music`, "HiRes")],
    [`${rootPath}/Music/HiRes`]: [
      mkFile(`${rootUri}/Music/HiRes`, "symphony.dsf"),
      mkFile(`${rootUri}/Music/HiRes`, "lossless.ape"),
    ],
    [`${rootPath}/netease`]: [mkDir(`${rootUri}/netease`, "cloudmusic")],
    [`${rootPath}/netease/cloudmusic`]: [mkDir(`${rootUri}/netease/cloudmusic`, "Music")],
    [`${rootPath}/netease/cloudmusic/Music`]: [
      mkFile(`${rootUri}/netease/cloudmusic/Music`, "night.flac"),
    ],
    [`${rootPath}/qqmusic`]: [mkDir(`${rootUri}/qqmusic`, "song")],
    [`${rootPath}/qqmusic/song`]: [mkFile(`${rootUri}/qqmusic/song`, "classic.wma")],
  };

  const scan = await scanAndroidStorageIndex(rootPath, rootUri, 5, 120, 60, {
    isDirectory: async (p) => Object.prototype.hasOwnProperty.call(mockTree, p),
    listDirectory: async (p) => mockTree[p] ?? [],
  });
  const allFiles = Object.values(scan.fsMap).flat().filter((e) => e.kind === "file");
  const audioNames = allFiles.filter((e) => e.category === "audio").map((e) => e.name);

  expect(audioNames).toContain("symphony.dsf");
  expect(audioNames).toContain("lossless.ape");
  expect(audioNames).toContain("night.flac");
  expect(audioNames).toContain("classic.wma");

  // Verify O(N) in-memory itemCount backfill populated directory counts without redundant readdir
  const rootDirs = scan.fsMap[rootUri] ?? [];
  const musicDir = rootDirs.find((e) => e.name === "Music");
  expect(musicDir?.itemCount).toBe(1);

  // Verify compact startup cache snapshot preserves root entries, recent files (<= 200), and category counts
  const cache = buildCompactFsCacheSnapshot(scan.fsMap, rootUri, rootPath, 200);
  expect(cache.version).toBe(1);
  expect((cache.fsMap[rootUri] ?? []).length).toBe(4);
  expect(cache.categoryCounts.audio).toBe(4);

  // Verify Light/Dark theme persistence roundtrip never reverts Light back to Dark
  resetAllStateForTest();
  darkMode.set(true);
  toggleTheme();
  expect(darkMode()).toBe(false);
  darkMode.set(true);
  applyPersistedSettings({ darkMode: false });
  expect(darkMode()).toBe(false);

  // Verify Media Playlist CRUD + Repeat Mode cycling (list -> one -> shuffle -> list) + auto-advance
  const fs = createInitialFs();
  const audio1 = fs[`${LOCAL_ROOT_URI}/Download`].find((e) => e.name === "FieldTrip_VoiceMemo.m4a")!;
  const video1 = fs[`${LOCAL_ROOT_URI}/DCIM/Camera`].find((e) => e.name === "VID_4K60_StudioTour.mp4")!;
  const doc1 = fs[`${LOCAL_ROOT_URI}/Download`].find((e) => e.name === "Architecture-Spec.pdf")!;
  expect(addToMediaPlaylist([audio1, video1, doc1], false)).toBe(2);
  expect(addToMediaPlaylist([audio1], false)).toBe(0); // deduplicated
  expect(mediaPlaylist().length).toBe(2);

  expect(playlistRepeatMode()).toBe("list");
  expect(resolveAdjacentMediaEntry(audio1, "next", true)?.uri).toBe(video1.uri);
  expect(resolveAdjacentMediaEntry(video1, "next", true)?.uri).toBe(audio1.uri);

  expect(cyclePlaylistRepeatMode()).toBe("one");
  expect(resolveAdjacentMediaEntry(audio1, "next", true)?.uri).toBe(audio1.uri);

  expect(cyclePlaylistRepeatMode()).toBe("shuffle");
  expect(resolveAdjacentMediaEntry(audio1, "next", true)?.uri).toBe(video1.uri);

  expect(cyclePlaylistRepeatMode()).toBe("list");
  removeFromMediaPlaylist(audio1.uri);
  expect(mediaPlaylist().length).toBe(1);
  clearMediaPlaylist();
  expect(mediaPlaylist().length).toBe(0);

  // Verify real-Android migration strips all legacy persisted mock peers (Studio / 办公室工作站) & mock transfers while preserving real user-paired devices
  const mixedPeers = [
    ...createInitialPeers(),
    {
      hostId: "owl_RealHomePC88aBcDeF",
      name: "My Real Desktop",
      platform: "windows" as const,
      model: "OwlCommander Desktop",
      lanEndpoints: ["192.168.1.99:19427"],
      tailscaleIp: null,
      stunEndpoint: "",
      natType: "restricted_cone" as const,
      rootUri: "owlpeer://owl_RealHomePC88aBcDeF/",
      transport: "lan_direct" as const,
      rttMs: 2,
      lastSeen: "刚刚在线",
      paired: true,
      signalUrl: "wss://my-real-relay.example/signal",
    },
  ];
  const cleanedPeers = stripMockPeersForRealDevice(mixedPeers);
  expect(cleanedPeers.length).toBe(1);
  expect(cleanedPeers[0].hostId).toBe("owl_RealHomePC88aBcDeF");

  const mixedTransfers = [
    ...createInitialTransfers(),
    {
      ...createInitialTransfers()[0],
      id: "tx-real-user-01",
      peerId: "owl_RealHomePC88aBcDeF",
    },
  ];
  const cleanedTransfers = stripMockTransfersForRealDevice(mixedTransfers);
  expect(cleanedTransfers.length).toBe(1);
  expect(cleanedTransfers[0].id).toBe("tx-real-user-01");

  // Verify lightweight 52-bar audio loudness envelope produces natural dynamic variation in [0.18, 1.0]
  const env = computeFallbackWaveform("LoFi-Focus-Session.flac", 245, WAVEFORM_BAR_COUNT);
  expect(env.length).toBe(52);
  expect(env.every((v) => v >= 0.18 && v <= 1)).toBe(true);
  expect(Math.max(...env) - Math.min(...env) > 0.25).toBe(true);
});

test("owl-android-native bridge: graceful non-Android fallback + full JNI/FS/PDF/APK/TCP contract", async () => {
  setAndroidNativeForTest(null);
  expect(checkAllFilesPermissionNative()).toBe(null);
  expect(openAllFilesPermissionNative().ok).toBe(false);
  expect(restartAndroidAppNative().ok).toBe(false);
  expect((await renderPdfPageNative("/storage/emulated/0/test.pdf", 0, 1080)).ok).toBe(false);
  expect((await extractApkIconNative("/storage/emulated/0/app.apk")).ok).toBe(false);
  expect((await installApkNative("/storage/emulated/0/app.apk")).ok).toBe(false);
  expect((await openFileWithSystemNative("/storage/emulated/0/doc.pdf")).ok).toBe(false);
  expect((await decodeQrFromImageNative("/tmp/qr.png")).ok).toBe(false);
  expect(startLiveQrScanNative().ok).toBe(false);
  expect(startPeerHostNative({ seedB64: "", name: "Phone", primaryRoot: "/storage/emulated/0" }).ok).toBe(false);
  expect((await discoverLanPeersNative(400)).ok).toBe(false);
  expect((await nativeCopyFileStreaming("/a", "/b")).ok).toBe(false);

  // ISO/IEC 18004 pure-TS QR encoder produces valid Version 1..20 matrices with finder patterns
  const offerUri =
    "owlpeer://offer?v=1&id=owl_StudioPC7x9kLm2Q&pub=m0ckThisPcEd25519PublicKeyBase64urlAAAAAAAA&direct=192.168.1.102:19427&relay=&token=tok_e2e_test_998877&name=VILLA-PC";
  const qr = encodeQrCode(offerUri, "M");
  expect(qr.version >= 8 && qr.version <= 14).toBe(true);
  expect(qr.size).toBe(qr.version * 4 + 17);
  expect(qr.modules[0][0]).toBe(true); // top-left finder outer dark corner
  expect(qr.modules[0][qr.size - 1]).toBe(true); // top-right finder outer dark corner
  expect(qr.modules[qr.size - 1][0]).toBe(true); // bottom-left finder outer dark corner
  expect(qrMatrixToRowRuns(qr).length).toBe(qr.size);

  // Inject mock owl-android-native module to verify full bridge + length-prefixed raw binary TCP framing
  let lastSentB64 = "";
  let installAttempts = 0;
  const recvQueue: string[] = [];
  setAndroidNativeForTest({
    isAndroidJniAvailable: () => true,
    hasAllFilesPermission: () => JSON.stringify({ granted: true, sdkInt: 34, supported: true }),
    openAllFilesPermission: () => JSON.stringify({ ok: true, mode: "app_all_files" }),
    restartApp: () => JSON.stringify({ ok: true }),
    renderPdfPage: async (_path, idx, w) =>
      JSON.stringify({ ok: true, uri: `file:///cache/pdf_${idx}.png`, width: w, height: 1440, pageCount: 5, pageIndex: idx }),
    extractApkIcon: async () =>
      JSON.stringify({ ok: true, uri: "file:///cache/apk_icon.png", appLabel: "OwlCommander", packageName: "com.owlcommander.mobile" }),
    installApk: async () => {
      installAttempts += 1;
      return installAttempts === 1
        ? JSON.stringify({ ok: false, status: "needs_permission", openedSettings: true })
        : JSON.stringify({ ok: true, status: "started", mode: "files_provider_view" });
    },
    openFileWithSystem: async (_path, mime) =>
      JSON.stringify({ ok: true, mime: mime || "application/pdf", source: "mediastore" }),
    decodeQrFromImage: async () => JSON.stringify({ ok: true, text: offerUri }),
    startLiveQrScan: () => JSON.stringify({ ok: true, state: "scanning", text: "", error: "" }),
    pollLiveQrScan: () => JSON.stringify({ ok: true, state: "decoded", text: offerUri, error: "" }),
    stopLiveQrScan: () => JSON.stringify({ ok: true }),
    startPeerHost: () =>
      JSON.stringify({
        ok: true,
        running: true,
        hostId: "owl_MobilePhoneHost01",
        pub: "m0ckMobilePhonePubKeyBase64urlAAAAAAAAAAAAAA",
        port: 19427,
        direct: ["192.168.1.105:19427"],
        authorizedCount: 1,
      }),
    authorizePeerKey: () => JSON.stringify({ ok: true, authorizedCount: 2 }),
    discoverLanPeers: async () =>
      JSON.stringify({
        ok: true,
        peers: [
          {
            hostId: "owl_LanDeskHost0001",
            name: "VILLA-PC",
            pub: "m0ckLanPcPublicKeyBase64urlAAAAAAAAAAAAAAAA",
            port: 19427,
            ip: "192.168.1.102",
            direct: ["192.168.1.102:19427"],
          },
        ],
      }),
    nativeCopyFile: async () => JSON.stringify({ ok: true, bytes: 128 * 1024 * 1024 }),
    tcpConnect: async () => JSON.stringify({ ok: true, connId: 7, peer: "192.168.1.10:19427" }),
    tcpSendBase64: async (_id, b64) => {
      lastSentB64 = b64;
      recvQueue.push(b64);
      return JSON.stringify({ ok: true, bytes: b64.length });
    },
    tcpRecvBase64: async () => {
      const next = recvQueue.shift() ?? "";
      return JSON.stringify({ ok: true, dataB64: next, bytes: next.length, eof: next.length === 0 });
    },
    tcpClose: async () => JSON.stringify({ ok: true }),
  });

  try {
    expect(checkAllFilesPermissionNative()?.granted).toBe(true);
    expect(openAllFilesPermissionNative().mode).toBe("app_all_files");
    expect(restartAndroidAppNative().ok).toBe(true);
    const pdf = await renderPdfPageNative("/storage/emulated/0/doc.pdf", 2, 1080);
    expect(pdf.ok).toBe(true);
    expect(pdf.pageCount).toBe(5);
    expect(pdf.uri).toBe("file:///cache/pdf_2.png");
    const apk = await extractApkIconNative("/storage/emulated/0/app.apk");
    expect(apk.ok).toBe(true);
    expect(apk.appLabel).toBe("OwlCommander");
    const installFirst = await installApkNative("/storage/emulated/0/app.apk");
    expect(installFirst.ok).toBe(false);
    expect(installFirst.status).toBe("needs_permission");
    const installSecond = await installApkNative("/storage/emulated/0/app.apk");
    expect(installSecond.ok).toBe(true);
    expect(installSecond.status).toBe("started");
    const openSys = await openFileWithSystemNative("/storage/emulated/0/doc.pdf", "application/pdf");
    expect(openSys.ok).toBe(true);
    expect(openSys.source).toBe("mediastore");
    const qrDecoded = await decodeQrFromImageNative("/cache/nsh-output/owl-qr-1.jpg");
    expect(qrDecoded.ok).toBe(true);
    expect(qrDecoded.text).toBe(offerUri);
    expect(startLiveQrScanNative().state).toBe("scanning");
    const livePoll = pollLiveQrScanNative();
    expect(livePoll.state).toBe("decoded");
    expect(livePoll.text).toBe(offerUri);
    expect(stopLiveQrScanNative().ok).toBe(true);
    const mobileHost = startPeerHostNative({
      seedB64: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      name: "My Android Phone",
      primaryRoot: "/storage/emulated/0",
    });
    expect(mobileHost.ok).toBe(true);
    expect(mobileHost.running).toBe(true);
    expect(mobileHost.port).toBe(19427);
    expect(authorizePeerKeyNative("m0ckLanPcPublicKeyBase64urlAAAAAAAAAAAAAAAA").authorizedCount).toBe(2);
    const lanDisc = await discoverLanPeersNative(500);
    expect(lanDisc.ok).toBe(true);
    expect(lanDisc.peers.length).toBe(1);
    expect(lanDisc.peers[0].name).toBe("VILLA-PC");
    const cp = await nativeCopyFileStreaming("/a", "/b");
    expect(cp.ok).toBe(true);
    expect(cp.bytes).toBe(128 * 1024 * 1024);

    // Raw binary TCP FramePipe preserves arbitrary non-UTF8 bytes (0x00, 0xff, 0x80...)
    const pipe = await createNativeTcpFramePipe("192.168.1.10", 19427, 2000);
    const payload = new Uint8Array([0x00, 0xff, 0x7f, 0x80, 0xde, 0xad, 0xbe, 0xef]);
    await pipe.send(payload);
    expect(lastSentB64.length > 0).toBe(true);
    const echoed = await pipe.recv();
    expect(echoed !== null).toBe(true);
    expect(Array.from(echoed!)).toEqual([0x00, 0xff, 0x7f, 0x80, 0xde, 0xad, 0xbe, 0xef]);
    await pipe.close();
  } finally {
    setAndroidNativeForTest(null);
  }
});

test("v0.2.3 OTA native bridge unwrap, cold-restart modal dismissal, Settings bridge status, and true landscape video fullscreen rotation", async () => {
  resetAllStateForTest();
  resetUpdaterStateForTest();

  // 1. Namespace unwrapping supports flat, default, and OwlAndroidNative wrapper exports
  const orientationCalls: string[] = [];
  const apkDownloadUrls: string[] = [];
  let restartCalls = 0;
  const wrappedMod = {
    OwlAndroidNative: {
      isAndroidJniAvailable: () => true,
      restartApp: () => {
        restartCalls += 1;
        return JSON.stringify({ ok: true });
      },
      setScreenOrientation: (mode: string) => {
        orientationCalls.push(mode);
        return JSON.stringify({ ok: true, mode, code: mode === "landscape" ? 6 : mode === "portrait" ? 7 : -1 });
      },
      downloadAndInstallApk: async (url: string) => {
        apkDownloadUrls.push(url);
        return JSON.stringify({
          ok: true,
          status: "started",
          mode: "files_provider_view",
          downloadedBytes: 16_231_273,
          path: "/data/cache/owl_apk_install/OwlCommander-update.apk",
        });
      },
      getApkDownloadProgress: () => JSON.stringify({ active: true, received: 8_000_000, total: 16_231_273 }),
    },
  };
  const unwrapped = unwrapAndroidNativeModule(wrappedMod);
  expect(unwrapped !== null).toBe(true);
  setAndroidNativeForTest(wrappedMod);

  try {
    // 2. applyPendingPackageNow closes updateModalOpen immediately and triggers native restart
    updateModalOpen.set(true);
    await applyPendingPackageNow();
    expect(updateModalOpen()).toBe(false);
    expect(restartCalls).toBe(1);

    // 2b. openShellApkDownload streams APK in-app via multi-mirror failover without browser bounce
    const defaultMirrors = getOrderedUpdateMirrors();
    expect(defaultMirrors.map((m) => m.id)).toEqual(["ghfast", "ghproxy", "cfpages", "github"]);
    setCustomUpdateMirrorUrl("https://my-lan-mirror.local/android/");
    const withCustom = getOrderedUpdateMirrors();
    expect(withCustom[0].id).toBe("custom");
    expect(withCustom[0].baseUrl).toBe("https://my-lan-mirror.local/android");
    expect(buildApkDownloadMirrorUrls()[0].url).toBe("https://my-lan-mirror.local/android/OwlCommander.apk");
    setCustomUpdateMirrorUrl("");

    // 2c. Header update modal recheck unlocks after 8s even in available / ready_restart states
    updaterStatus.set("ready_restart");
    lastCheckedAtMs.set(Date.now());
    expect(shouldAutoRecheckOnOpen(8000)).toBe(false);
    lastCheckedAtMs.set(Date.now() - 9000);
    expect(shouldAutoRecheckOnOpen(8000)).toBe(true);
    updaterStatus.set("available");
    expect(shouldAutoRecheckOnOpen(8000)).toBe(true);
    updaterStatus.set("downloading");
    expect(shouldAutoRecheckOnOpen(8000)).toBe(false);
    updaterStatus.set("available");

    availableShellUpdate.set({
      version: "0.2.3 (Build 13)",
      url: "https://owlcommander.pages.dev/dl/android/OwlCommander.apk",
      notes: "v0.2.3",
      canInstall: false,
      shell: true,
    });
    const inAppOk = await openShellApkDownload();
    expect(inAppOk).toBe(true);
    expect(apkDownloadUrls[0]).toBe(
      "https://ghfast.top/https://github.com/villatothesea/OwlCommander/releases/download/android-ota/OwlCommander.apk",
    );
    expect(updaterMessage().includes("确认更新")).toBe(true);

    // 3. Video fullscreen orientation state helpers drive native setScreenOrientation
    expect(setScreenOrientationNative("landscape").ok).toBe(true);
    orientationCalls.length = 0;
    enterVideoFullscreen("landscape");
    expect(videoFullscreen()).toBe(true);
    expect(videoFullscreenOrientation()).toBe("landscape");
    toggleVideoFullscreenOrientation();
    expect(videoFullscreenOrientation()).toBe("portrait");
    toggleVideoFullscreenOrientation();
    expect(videoFullscreenOrientation()).toBe("landscape");
    exitVideoFullscreen();
    expect(videoFullscreen()).toBe(false);
    expect(orientationCalls).toEqual(["landscape", "portrait", "landscape", "unspecified"]);
  } finally {
    setAndroidNativeForTest(null);
  }

  // 4. Live UI: Settings card shows native bridge diagnostic & Video fullscreen renders rotate + exit buttons
  resetAllStateForTest();
  const app = await open("./App.tsx", { width: 390, height: 844, platform: "android" });

  await app.press("id:top-tab-settings");
  expect(app.shows("id:settings-native-bridge-status")).toBe(true);
  expect(app.shows("id:setting-custom-mirror-input")).toBe(true);
  expect(app.texts().some((t) => t.includes("原生桥接："))).toBe(true);

  // Opening update modal always exposes explicit Recheck button
  await app.press("id:header-update-btn");
  expect(app.shows("id:header-update-recheck")).toBe(true);
  await app.press("id:header-update-close");

  await app.press("id:top-tab-home");
  await app.press("id:home-cat-videos");
  await app.press("id:home-cat-tile-VID_4K60_StudioTour.mp4");
  expect(app.shows("id:preview-video-player")).toBe(true);
  await app.press("id:preview-video-fullscreen");
  expect(app.shows("id:preview-video-fullscreen-topbar")).toBe(true);
  expect(app.shows("id:preview-video-rotate")).toBe(true);
  await app.press("id:preview-video-rotate");
  expect(app.shows("id:preview-video-rotate")).toBe(true);
  await app.press("id:preview-video-exit-fullscreen");
  expect(app.shows("id:preview-video-fullscreen-topbar")).toBe(false);
  await app.press("id:preview-close-btn");
});
