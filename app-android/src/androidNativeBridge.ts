/**
 * Typed TypeScript bridge to the optional in-process NSH native extension
 * `owl-android-native` (`app-android/native/owl-android-native/`).
 *
 * - Inside our NDK-built Android base APK (`libnsh.so` with `owl-android-native`),
 *   all JNI & Rust stdlib capabilities are live and non-blocking.
 * - Inside `nsh test`, desktop preview, Web, or older prebuilt base APKs,
 *   every method degrades gracefully without throwing.
 */

export interface OwlAndroidNativeRaw {
  isAndroidJniAvailable?: () => boolean;
  is_android_jni_available?: () => boolean;
  capabilitiesJson?: () => string;
  capabilities_json?: () => string;
  hasAllFilesPermission?: () => string;
  has_all_files_permission?: () => string;
  openAllFilesPermission?: () => string;
  open_all_files_permission?: () => string;
  restartApp?: () => string;
  restart_app?: () => string;
  setScreenOrientation?: (mode: string) => string;
  set_screen_orientation?: (mode: string) => string;
  getPdfPageCount?: (path: string) => Promise<string>;
  get_pdf_page_count?: (path: string) => Promise<string>;
  renderPdfPage?: (path: string, pageIndex: number, maxWidth: number) => Promise<string>;
  render_pdf_page?: (path: string, pageIndex: number, maxWidth: number) => Promise<string>;
  extractApkIcon?: (path: string) => Promise<string>;
  extract_apk_icon?: (path: string) => Promise<string>;
  installApk?: (path: string) => Promise<string>;
  install_apk?: (path: string) => Promise<string>;
  downloadAndInstallApk?: (url: string) => Promise<string>;
  download_and_install_apk?: (url: string) => Promise<string>;
  downloadAndInstallApkMirrors?: (mirrorsJson: string) => Promise<string>;
  download_and_install_apk_mirrors?: (mirrorsJson: string) => Promise<string>;
  getApkDownloadProgress?: () => string;
  get_apk_download_progress?: () => string;
  openFileWithSystem?: (path: string, mimeType: string) => Promise<string>;
  open_file_with_system?: (path: string, mimeType: string) => Promise<string>;
  nativeCopyFile?: (src: string, dst: string) => Promise<string>;
  native_copy_file?: (src: string, dst: string) => Promise<string>;
  nativeMoveFile?: (src: string, dst: string) => Promise<string>;
  native_move_file?: (src: string, dst: string) => Promise<string>;
  tcpConnect?: (host: string, port: number, timeoutMs: number) => Promise<string>;
  tcp_connect?: (host: string, port: number, timeoutMs: number) => Promise<string>;
  tcpSendBase64?: (connId: number, dataB64: string) => Promise<string>;
  tcp_send_base64?: (connId: number, dataB64: string) => Promise<string>;
  tcpRecvBase64?: (connId: number, maxBytes: number, timeoutMs: number) => Promise<string>;
  tcp_recv_base64?: (connId: number, maxBytes: number, timeoutMs: number) => Promise<string>;
  tcpClose?: (connId: number) => Promise<string>;
  tcp_close?: (connId: number) => Promise<string>;
  decodeQrFromImage?: (path: string) => Promise<string>;
  decode_qr_from_image?: (path: string) => Promise<string>;
  startLiveQrScan?: () => string;
  start_live_qr_scan?: () => string;
  pollLiveQrScan?: () => string;
  poll_live_qr_scan?: () => string;
  stopLiveQrScan?: () => string;
  stop_live_qr_scan?: () => string;
  startPeerHost?: (configJson: string) => string;
  start_peer_host?: (configJson: string) => string;
  stopPeerHost?: () => string;
  stop_peer_host?: () => string;
  getPeerHostStatus?: () => string;
  get_peer_host_status?: () => string;
  authorizePeerKey?: (pubB64: string) => string;
  authorize_peer_key?: (pubB64: string) => string;
  revokePeerKey?: (pubB64: string) => string;
  revoke_peer_key?: (pubB64: string) => string;
  discoverLanPeers?: (timeoutMs: number) => Promise<string>;
  discover_lan_peers?: (timeoutMs: number) => Promise<string>;
}

export interface AndroidNativeCapabilities {
  readonly android: boolean;
  readonly jni: boolean;
  readonly restartApp: boolean;
  readonly allFilesPermission: boolean;
  readonly pdfRenderer: boolean;
  readonly apkIcon: boolean;
  readonly apkInstall: boolean;
  readonly apkInAppUpdate?: boolean;
  readonly openWithSystem: boolean;
  readonly qrDecode: boolean;
  readonly qrLiveCamera?: boolean;
  readonly lanDiscovery: boolean;
  readonly peerHost?: boolean;
  readonly screenOrientation?: boolean;
  readonly streamFs: boolean;
  readonly rawTcp: boolean;
}

export interface AllFilesPermissionStatus {
  readonly granted: boolean;
  readonly sdkInt: number;
  readonly supported: boolean;
  readonly error?: string;
}

export interface PdfRenderResult {
  readonly ok: boolean;
  readonly uri?: string;
  readonly width?: number;
  readonly height?: number;
  readonly pageCount?: number;
  readonly pageIndex?: number;
  readonly cached?: boolean;
  readonly error?: string;
}

export interface ApkIconResult {
  readonly ok: boolean;
  readonly uri?: string;
  readonly appLabel?: string;
  readonly packageName?: string;
  readonly versionName?: string;
  readonly cached?: boolean;
  readonly error?: string;
}

export interface ApkInstallResult {
  readonly ok: boolean;
  readonly status?: "started" | "needs_permission" | "error";
  readonly openedSettings?: boolean;
  readonly mode?: string;
  readonly downloadedBytes?: number;
  readonly path?: string;
  readonly mirror?: string;
  readonly error?: string;
}

export interface ApkDownloadProgress {
  readonly active: boolean;
  readonly received: number;
  readonly total: number;
  readonly mirror?: string;
}

export interface OpenWithSystemResult {
  readonly ok: boolean;
  readonly mime?: string;
  readonly source?: string;
  readonly error?: string;
}

export interface QrDecodeResult {
  readonly ok: boolean;
  readonly text?: string;
  readonly error?: string;
}

export interface LiveQrScanState {
  readonly ok: boolean;
  readonly state: "idle" | "scanning" | "decoded" | "cancelled" | "needs_permission" | "error";
  readonly text?: string;
  readonly error?: string;
}

export interface MobilePeerHostStatus {
  readonly ok: boolean;
  readonly running: boolean;
  readonly hostId?: string;
  readonly pub?: string;
  readonly port: number;
  readonly direct: string[];
  readonly authorizedCount: number;
  readonly error?: string;
}

export interface StartMobilePeerHostConfig {
  readonly seedB64: string;
  readonly name: string;
  readonly port?: number;
  readonly primaryRoot: string;
  readonly extraRoots?: { name: string; path: string }[];
  readonly authorizedPubs?: string[];
}

export interface LanDiscoveredPeer {
  readonly hostId: string;
  readonly name: string;
  readonly pub: string;
  readonly port: number;
  readonly ip: string;
  readonly direct: string[];
}

export interface LanDiscoveryResult {
  readonly ok: boolean;
  readonly peers: LanDiscoveredPeer[];
  readonly error?: string;
}

export interface NativeFsTransferResult {
  readonly ok: boolean;
  readonly bytes?: number;
  readonly renamed?: boolean;
  readonly error?: string;
}

export interface NativeTcpConnectResult {
  readonly ok: boolean;
  readonly connId?: number;
  readonly peer?: string;
  readonly error?: string;
}

export interface NativeTcpRecvResult {
  readonly ok: boolean;
  readonly dataB64?: string;
  readonly bytes?: number;
  readonly eof?: boolean;
  readonly timeout?: boolean;
  readonly error?: string;
}

export type ScreenOrientationMode = "landscape" | "portrait" | "unspecified";

export interface ScreenOrientationResult {
  readonly ok: boolean;
  readonly mode?: string;
  readonly code?: number;
  readonly statusBarApplied?: boolean;
  readonly error?: string;
}

const NATIVE_MODULE_ID = "owl-android-native";
let cachedModule: OwlAndroidNativeRaw | null = null;
let loadAttempted = false;

function hasNativeMethod(obj: Record<string, unknown>): boolean {
  return (
    typeof obj.isAndroidJniAvailable === "function" ||
    typeof obj.is_android_jni_available === "function" ||
    typeof obj.restartApp === "function" ||
    typeof obj.restart_app === "function" ||
    typeof obj.capabilitiesJson === "function" ||
    typeof obj.capabilities_json === "function" ||
    typeof obj.setScreenOrientation === "function" ||
    typeof obj.set_screen_orientation === "function" ||
    typeof obj.hasAllFilesPermission === "function" ||
    typeof obj.has_all_files_permission === "function" ||
    typeof obj.installApk === "function" ||
    typeof obj.install_apk === "function" ||
    typeof obj.downloadAndInstallApk === "function" ||
    typeof obj.download_and_install_apk === "function" ||
    typeof obj.startLiveQrScan === "function" ||
    typeof obj.start_live_qr_scan === "function" ||
    typeof obj.startPeerHost === "function" ||
    typeof obj.start_peer_host === "function" ||
    typeof obj.discoverLanPeers === "function" ||
    typeof obj.discover_lan_peers === "function"
  );
}

/**
 * Normalizes the NSH native module namespace shape across `import * as mod`,
 * default exports, and `#[module(flat)]` struct exports (`mod.OwlAndroidNative`).
 */
export function unwrapAndroidNativeModule(raw: unknown): OwlAndroidNativeRaw | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const candidates: unknown[] = [
    rec.OwlAndroidNative,
    rec.default,
    rec.default && typeof rec.default === "object"
      ? (rec.default as Record<string, unknown>).OwlAndroidNative
      : null,
    rec,
  ];
  for (const cand of candidates) {
    if (cand && typeof cand === "object" && hasNativeMethod(cand as Record<string, unknown>)) {
      return cand as OwlAndroidNativeRaw;
    }
  }
  const fallback = (rec.OwlAndroidNative ?? rec.default ?? rec) as unknown;
  return fallback && typeof fallback === "object" ? (fallback as OwlAndroidNativeRaw) : null;
}

function readGlobalModule(): OwlAndroidNativeRaw | null {
  const g = globalThis as { __owlAndroidNative?: unknown };
  if (g && g.__owlAndroidNative && typeof g.__owlAndroidNative === "object") {
    return unwrapAndroidNativeModule(g.__owlAndroidNative);
  }
  return null;
}

/**
 * Resolves the in-process `owl-android-native` module if linked into the running
 * NSH Android runner. Safe to call in `nsh test` and Web environments (returns `null`).
 */
export async function ensureAndroidNativeLoaded(): Promise<OwlAndroidNativeRaw | null> {
  const fromGlobal = readGlobalModule();
  if (fromGlobal) {
    cachedModule = fromGlobal;
    return fromGlobal;
  }
  if (cachedModule) return cachedModule;
  if (loadAttempted) return null;
  loadAttempted = true;
  try {
    const spec: string = NATIVE_MODULE_ID;
    const rawMod = (await import(spec)) as unknown;
    const mod = unwrapAndroidNativeModule(rawMod);
    if (mod) {
      cachedModule = mod;
      (globalThis as { __owlAndroidNative?: OwlAndroidNativeRaw }).__owlAndroidNative = mod;
      return mod;
    }
  } catch {
    // Expected under prebuilt runner / Web / nsh test
  }
  return null;
}

export function getAndroidNativeSync(): OwlAndroidNativeRaw | null {
  if (cachedModule) return cachedModule;
  const fromGlobal = readGlobalModule();
  if (fromGlobal) {
    cachedModule = fromGlobal;
    return fromGlobal;
  }
  return null;
}

/** Test hook to inject or clear a mock native module implementation. */
export function setAndroidNativeForTest(
  mod: OwlAndroidNativeRaw | { OwlAndroidNative?: OwlAndroidNativeRaw; default?: OwlAndroidNativeRaw } | null,
): void {
  const unwrapped = mod ? unwrapAndroidNativeModule(mod) : null;
  cachedModule = unwrapped;
  loadAttempted = unwrapped !== null;
  (globalThis as { __owlAndroidNative?: OwlAndroidNativeRaw | null }).__owlAndroidNative = unwrapped;
}

function parseJsonSafe<T>(raw: string | undefined | null, fallback: T): T {
  if (!raw || typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function isAndroidNativeJniAvailable(): boolean {
  const mod = getAndroidNativeSync();
  if (!mod) return false;
  const fn = mod.isAndroidJniAvailable ?? mod.is_android_jni_available;
  if (!fn) return false;
  try {
    return Boolean(fn());
  } catch {
    return false;
  }
}

export function getAndroidNativeCapabilities(): AndroidNativeCapabilities {
  const fallback: AndroidNativeCapabilities = {
    android: false,
    jni: false,
    restartApp: false,
    allFilesPermission: false,
    pdfRenderer: false,
    apkIcon: false,
    apkInstall: false,
    apkInAppUpdate: false,
    openWithSystem: false,
    qrDecode: false,
    qrLiveCamera: false,
    lanDiscovery: false,
    peerHost: false,
    screenOrientation: false,
    streamFs: false,
    rawTcp: false,
  };
  const mod = getAndroidNativeSync();
  if (!mod) return fallback;
  const fn = mod.capabilitiesJson ?? mod.capabilities_json;
  if (!fn) return fallback;
  try {
    return parseJsonSafe<AndroidNativeCapabilities>(fn(), fallback);
  } catch {
    return fallback;
  }
}

export function checkAllFilesPermissionNative(): AllFilesPermissionStatus | null {
  const mod = getAndroidNativeSync();
  if (!mod) return null;
  const fn = mod.hasAllFilesPermission ?? mod.has_all_files_permission;
  if (!fn) return null;
  try {
    return parseJsonSafe<AllFilesPermissionStatus>(fn(), {
      granted: false,
      sdkInt: 0,
      supported: false,
    });
  } catch {
    return null;
  }
}

export function openAllFilesPermissionNative(): { ok: boolean; mode?: string; error?: string } {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, error: "native_unavailable" };
  const fn = mod.openAllFilesPermission ?? mod.open_all_files_permission;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    return parseJsonSafe<{ ok: boolean; mode?: string; error?: string }>(fn(), {
      ok: false,
      error: "invalid_json",
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function restartAndroidAppNative(): { ok: boolean; error?: string } {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, error: "native_unavailable" };
  const fn = mod.restartApp ?? mod.restart_app;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    return parseJsonSafe<{ ok: boolean; error?: string }>(fn(), {
      ok: false,
      error: "invalid_json",
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function setScreenOrientationNative(mode: ScreenOrientationMode): ScreenOrientationResult {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, error: "native_unavailable" };
  const fn = mod.setScreenOrientation ?? mod.set_screen_orientation;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    return parseJsonSafe<ScreenOrientationResult>(fn(mode), {
      ok: false,
      error: "invalid_json",
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function getPdfPageCountNative(path: string): Promise<{ ok: boolean; pageCount?: number; error?: string }> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.getPdfPageCount ?? mod?.get_pdf_page_count;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(path);
    return parseJsonSafe<{ ok: boolean; pageCount?: number; error?: string }>(raw, {
      ok: false,
      error: "invalid_json",
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function renderPdfPageNative(
  path: string,
  pageIndex: number,
  maxWidth = 1080,
): Promise<PdfRenderResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.renderPdfPage ?? mod?.render_pdf_page;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(path, Math.max(0, Math.floor(pageIndex)), Math.round(maxWidth));
    return parseJsonSafe<PdfRenderResult>(raw, { ok: false, error: "invalid_json" });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

const apkIconCache = new Map<string, ApkIconResult>();

export async function extractApkIconNative(path: string): Promise<ApkIconResult> {
  const cached = apkIconCache.get(path);
  if (cached) return cached;
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.extractApkIcon ?? mod?.extract_apk_icon;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(path);
    const parsed = parseJsonSafe<ApkIconResult>(raw, { ok: false, error: "invalid_json" });
    if (parsed.ok) apkIconCache.set(path, parsed);
    return parsed;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function installApkNative(path: string): Promise<ApkInstallResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.installApk ?? mod?.install_apk;
  if (!fn) return { ok: false, status: "error", error: "native_unavailable" };
  try {
    const raw = await fn(path);
    return parseJsonSafe<ApkInstallResult>(raw, { ok: false, status: "error", error: "invalid_json" });
  } catch (err) {
    return { ok: false, status: "error", error: err instanceof Error ? err.message : String(err) };
  }
}

export async function downloadAndInstallApkNative(url: string): Promise<ApkInstallResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.downloadAndInstallApk ?? mod?.download_and_install_apk;
  if (!fn) return { ok: false, status: "error", error: "native_unavailable" };
  try {
    const raw = await fn(url);
    return parseJsonSafe<ApkInstallResult>(raw, { ok: false, status: "error", error: "invalid_json" });
  } catch (err) {
    return { ok: false, status: "error", error: err instanceof Error ? err.message : String(err) };
  }
}

export async function downloadAndInstallApkMirrorsNative(
  mirrors: readonly { name: string; url: string }[],
  onMirrorAttempt?: (name: string) => void,
): Promise<ApkInstallResult> {
  const mod = await ensureAndroidNativeLoaded();
  const multiFn = mod?.downloadAndInstallApkMirrors ?? mod?.download_and_install_apk_mirrors;
  if (multiFn) {
    try {
      const raw = await multiFn(JSON.stringify(mirrors));
      return parseJsonSafe<ApkInstallResult>(raw, { ok: false, status: "error", error: "invalid_json" });
    } catch (err) {
      return { ok: false, status: "error", error: err instanceof Error ? err.message : String(err) };
    }
  }
  // Fallback for v0.2.3 Build 11/12 bases that have single-URL downloadAndInstallApk:
  // still gets full multi-mirror failover via sequential JS attempts!
  const singleFn = mod?.downloadAndInstallApk ?? mod?.download_and_install_apk;
  if (!singleFn) return { ok: false, status: "error", error: "native_unavailable" };
  const errors: string[] = [];
  for (const m of mirrors) {
    onMirrorAttempt?.(m.name);
    try {
      const raw = await singleFn(m.url);
      const parsed = parseJsonSafe<ApkInstallResult>(raw, { ok: false, status: "error", error: "invalid_json" });
      if (parsed.ok || parsed.status === "needs_permission") {
        return { ...parsed, mirror: parsed.mirror ?? m.name };
      }
      if (parsed.error === "native_unavailable" || parsed.error === "android_only") {
        return parsed;
      }
      errors.push(`${m.name}: ${parsed.error ?? "失败"}`);
    } catch (err) {
      errors.push(`${m.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { ok: false, status: "error", error: `所有镜像下载失败（${errors.join("；")}）` };
}

export function getApkDownloadProgressNative(): ApkDownloadProgress {
  const mod = getAndroidNativeSync();
  const fn = mod?.getApkDownloadProgress ?? mod?.get_apk_download_progress;
  if (!fn) return { active: false, received: 0, total: 0, mirror: "" };
  try {
    return parseJsonSafe<ApkDownloadProgress>(fn(), { active: false, received: 0, total: 0, mirror: "" });
  } catch {
    return { active: false, received: 0, total: 0, mirror: "" };
  }
}

export async function openFileWithSystemNative(
  path: string,
  mimeType = "",
): Promise<OpenWithSystemResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.openFileWithSystem ?? mod?.open_file_with_system;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(path, mimeType);
    return parseJsonSafe<OpenWithSystemResult>(raw, { ok: false, error: "invalid_json" });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function nativeCopyFileStreaming(src: string, dst: string): Promise<NativeFsTransferResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.nativeCopyFile ?? mod?.native_copy_file;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(src, dst);
    return parseJsonSafe<NativeFsTransferResult>(raw, { ok: false, error: "invalid_json" });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function nativeMoveFileStreaming(src: string, dst: string): Promise<NativeFsTransferResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.nativeMoveFile ?? mod?.native_move_file;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(src, dst);
    return parseJsonSafe<NativeFsTransferResult>(raw, { ok: false, error: "invalid_json" });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function nativeTcpConnect(
  host: string,
  port: number,
  timeoutMs = 5000,
): Promise<NativeTcpConnectResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.tcpConnect ?? mod?.tcp_connect;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(host, Math.floor(port), Math.floor(timeoutMs));
    return parseJsonSafe<NativeTcpConnectResult>(raw, { ok: false, error: "invalid_json" });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function nativeTcpSendBase64(
  connId: number,
  dataB64: string,
): Promise<{ ok: boolean; bytes?: number; error?: string }> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.tcpSendBase64 ?? mod?.tcp_send_base64;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(connId, dataB64);
    return parseJsonSafe<{ ok: boolean; bytes?: number; error?: string }>(raw, {
      ok: false,
      error: "invalid_json",
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function nativeTcpRecvBase64(
  connId: number,
  maxBytes = 65536,
  timeoutMs = 5000,
): Promise<NativeTcpRecvResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.tcpRecvBase64 ?? mod?.tcp_recv_base64;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(connId, Math.floor(maxBytes), Math.floor(timeoutMs));
    return parseJsonSafe<NativeTcpRecvResult>(raw, { ok: false, error: "invalid_json" });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function nativeTcpClose(connId: number): Promise<{ ok: boolean; error?: string }> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.tcpClose ?? mod?.tcp_close;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(connId);
    return parseJsonSafe<{ ok: boolean; error?: string }>(raw, {
      ok: false,
      error: "invalid_json",
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function decodeQrFromImageNative(path: string): Promise<QrDecodeResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.decodeQrFromImage ?? mod?.decode_qr_from_image;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    const raw = await fn(path);
    return parseJsonSafe<QrDecodeResult>(raw, { ok: false, error: "invalid_json" });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function startLiveQrScanNative(): LiveQrScanState {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, state: "error", error: "native_unavailable" };
  const fn = mod.startLiveQrScan ?? mod.start_live_qr_scan;
  if (!fn) return { ok: false, state: "error", error: "native_unavailable" };
  try {
    return parseJsonSafe<LiveQrScanState>(fn(), { ok: false, state: "error", error: "invalid_json" });
  } catch (err) {
    return { ok: false, state: "error", error: err instanceof Error ? err.message : String(err) };
  }
}

export function pollLiveQrScanNative(): LiveQrScanState {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, state: "idle", error: "native_unavailable" };
  const fn = mod.pollLiveQrScan ?? mod.poll_live_qr_scan;
  if (!fn) return { ok: false, state: "idle", error: "native_unavailable" };
  try {
    return parseJsonSafe<LiveQrScanState>(fn(), { ok: false, state: "idle", error: "invalid_json" });
  } catch (err) {
    return { ok: false, state: "error", error: err instanceof Error ? err.message : String(err) };
  }
}

export function stopLiveQrScanNative(): { ok: boolean; error?: string } {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, error: "native_unavailable" };
  const fn = mod.stopLiveQrScan ?? mod.stop_live_qr_scan;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    return parseJsonSafe<{ ok: boolean; error?: string }>(fn(), { ok: true });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function startPeerHostNative(cfg: StartMobilePeerHostConfig): MobilePeerHostStatus {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, running: false, port: 0, direct: [], authorizedCount: 0, error: "native_unavailable" };
  const fn = mod.startPeerHost ?? mod.start_peer_host;
  if (!fn) return { ok: false, running: false, port: 0, direct: [], authorizedCount: 0, error: "native_unavailable" };
  try {
    return parseJsonSafe<MobilePeerHostStatus>(fn(JSON.stringify(cfg)), {
      ok: false,
      running: false,
      port: 0,
      direct: [],
      authorizedCount: 0,
      error: "invalid_json",
    });
  } catch (err) {
    return {
      ok: false,
      running: false,
      port: 0,
      direct: [],
      authorizedCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function stopPeerHostNative(): { ok: boolean; running: boolean; error?: string } {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, running: false, error: "native_unavailable" };
  const fn = mod.stopPeerHost ?? mod.stop_peer_host;
  if (!fn) return { ok: false, running: false, error: "native_unavailable" };
  try {
    return parseJsonSafe<{ ok: boolean; running: boolean; error?: string }>(fn(), { ok: true, running: false });
  } catch (err) {
    return { ok: false, running: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function getPeerHostStatusNative(): MobilePeerHostStatus {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, running: false, port: 0, direct: [], authorizedCount: 0, error: "native_unavailable" };
  const fn = mod.getPeerHostStatus ?? mod.get_peer_host_status;
  if (!fn) return { ok: false, running: false, port: 0, direct: [], authorizedCount: 0, error: "native_unavailable" };
  try {
    return parseJsonSafe<MobilePeerHostStatus>(fn(), {
      ok: false,
      running: false,
      port: 0,
      direct: [],
      authorizedCount: 0,
    });
  } catch (err) {
    return {
      ok: false,
      running: false,
      port: 0,
      direct: [],
      authorizedCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function authorizePeerKeyNative(pubB64: string): { ok: boolean; authorizedCount?: number; error?: string } {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, error: "native_unavailable" };
  const fn = mod.authorizePeerKey ?? mod.authorize_peer_key;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    return parseJsonSafe<{ ok: boolean; authorizedCount?: number; error?: string }>(fn(pubB64), {
      ok: false,
      error: "invalid_json",
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function revokePeerKeyNative(pubB64: string): { ok: boolean; removed?: boolean; error?: string } {
  const mod = getAndroidNativeSync();
  if (!mod) return { ok: false, error: "native_unavailable" };
  const fn = mod.revokePeerKey ?? mod.revoke_peer_key;
  if (!fn) return { ok: false, error: "native_unavailable" };
  try {
    return parseJsonSafe<{ ok: boolean; removed?: boolean; error?: string }>(fn(pubB64), {
      ok: false,
      error: "invalid_json",
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function discoverLanPeersNative(timeoutMs = 1200): Promise<LanDiscoveryResult> {
  const mod = await ensureAndroidNativeLoaded();
  const fn = mod?.discoverLanPeers ?? mod?.discover_lan_peers;
  if (!fn) return { ok: false, peers: [], error: "native_unavailable" };
  try {
    const raw = await fn(Math.floor(timeoutMs));
    const parsed = parseJsonSafe<{ ok: boolean; peers?: LanDiscoveredPeer[]; error?: string }>(
      raw,
      { ok: false, peers: [], error: "invalid_json" },
    );
    return {
      ok: Boolean(parsed.ok),
      peers: Array.isArray(parsed.peers) ? parsed.peers : [],
      error: parsed.error,
    };
  } catch (err) {
    return { ok: false, peers: [], error: err instanceof Error ? err.message : String(err) };
  }
}
