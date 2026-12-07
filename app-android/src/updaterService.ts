import { appInfo, openUrl, signal } from "nsh";
import { BackHandler } from "nsh/mobile";
import {
  downloadAndInstallApkMirrorsNative,
  ensureAndroidNativeLoaded,
  getApkDownloadProgressNative,
  restartAndroidAppNative,
} from "./androidNativeBridge";
import {
  checkForPackage,
  checkForUpdate,
  downloadPackage,
  restartToPackage,
  runningPackage,
  shellInfo,
  type AppUpdate,
  type PackageUpdate,
  type RunningPackage,
  type ShellInfo,
  type UpdateProgress,
} from "nsh/updater";

export interface UpdateMirrorEndpoint {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly manifestFile: string;
}

export const GITHUB_ANDROID_OTA_BASE =
  "https://github.com/villatothesea/OwlCommander/releases/download/android-ota";

export const DEFAULT_UPDATE_MIRRORS: readonly UpdateMirrorEndpoint[] = [
  {
    id: "ghfast",
    name: "镜像1 (ghfast)",
    baseUrl: `https://ghfast.top/${GITHUB_ANDROID_OTA_BASE}`,
    manifestFile: "packages-ghfast.json",
  },
  {
    id: "ghproxy",
    name: "镜像2 (gh-proxy)",
    baseUrl: `https://gh-proxy.com/${GITHUB_ANDROID_OTA_BASE}`,
    manifestFile: "packages-ghproxy.json",
  },
  {
    id: "cfpages",
    name: "Cloudflare Pages",
    baseUrl: "https://owlcommander.pages.dev/dl/android",
    manifestFile: "packages.json",
  },
  {
    id: "github",
    name: "GitHub 官方直连",
    baseUrl: GITHUB_ANDROID_OTA_BASE,
    manifestFile: "packages-github.json",
  },
];

export const OTA_PACKAGES_URL = "https://owlcommander.pages.dev/dl/android/packages.json";
export const APK_LATEST_URL = "https://owlcommander.pages.dev/dl/android/latest.json";

const MIRROR_CHECK_TIMEOUT_MS = 8000;
export const HEADER_RECHECK_COOLDOWN_MS = 8000;

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready_restart"
  | "up_to_date"
  | "error";

export const updaterStatus = signal<UpdaterStatus>("idle");
export const updaterMessage = signal<string>("");
export const updaterErrorDetail = signal<string | null>(null);
export const updateModalOpen = signal<boolean>(false);
export const availablePackage = signal<PackageUpdate | null>(null);
export const availableShellUpdate = signal<AppUpdate | null>(null);
export const downloadReceived = signal<number>(0);
export const downloadTotal = signal<number | null>(null);
export const lastCheckedAt = signal<string | null>(null);
export const lastCheckedAtMs = signal<number>(0);
export const activeUpdateMirror = signal<string | null>(null);
export const customUpdateMirrorUrl = signal<string>("");

let startupCheckTimer: number | undefined;
let winningOtaMirrorId: string | null = null;

export function setCustomUpdateMirrorUrl(raw: string): void {
  customUpdateMirrorUrl.set(raw.trim());
}

export function normalizeMirrorBaseUrl(raw: string): string | null {
  const cleaned = raw.trim().replace(/\/+$/, "");
  if (!cleaned) return null;
  if (!(cleaned.startsWith("https://") || cleaned.startsWith("http://"))) {
    return null;
  }
  return cleaned;
}

export function getOrderedUpdateMirrors(customOverride?: string): UpdateMirrorEndpoint[] {
  const customBase = normalizeMirrorBaseUrl(customOverride ?? customUpdateMirrorUrl());
  if (!customBase) {
    return [...DEFAULT_UPDATE_MIRRORS];
  }
  return [
    {
      id: "custom",
      name: "自定义镜像",
      baseUrl: customBase,
      manifestFile: "packages.json",
    },
    ...DEFAULT_UPDATE_MIRRORS,
  ];
}

export function shouldAutoRecheckOnOpen(minIntervalMs = HEADER_RECHECK_COOLDOWN_MS): boolean {
  const st = updaterStatus();
  if (st === "checking" || st === "downloading") return false;
  if (st === "idle" || st === "error") return true;
  return Date.now() - lastCheckedAtMs() >= minIntervalMs;
}

export function getSafeShellInfo(): ShellInfo {
  try {
    return shellInfo();
  } catch {
    const info = (() => {
      try {
        return appInfo();
      } catch {
        return { version: "0.1.0", build: 1 };
      }
    })();
    return {
      version: info.version ?? "0.1.0",
      build: info.build ?? 1,
      nshVersion: "0.8.0",
      packages: false,
    };
  }
}

export function getSafeRunningPackage(): RunningPackage | null {
  try {
    return runningPackage();
  } catch {
    return null;
  }
}

function nowClockLabel(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} 超时 (${Math.round(ms / 1000)}s)`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export interface CheckUpdatesOptions {
  readonly silent?: boolean;
  readonly autoDownload?: boolean;
  readonly locale?: string;
  readonly onToast?: (text: string, tone: "info" | "ok" | "warn" | "danger") => void;
}

export async function downloadPendingPackage(opts?: {
  silent?: boolean;
  onToast?: (text: string, tone: "info" | "ok" | "warn" | "danger") => void;
}): Promise<boolean> {
  if (!availablePackage()) return false;
  updaterStatus.set("downloading");
  updaterErrorDetail.set(null);
  downloadReceived.set(0);
  downloadTotal.set(availablePackage()?.size ?? null);

  const mirrors = getOrderedUpdateMirrors();
  const startIdx = winningOtaMirrorId
    ? Math.max(
        0,
        mirrors.findIndex((m) => m.id === winningOtaMirrorId),
      )
    : 0;
  const orderedForDownload = [...mirrors.slice(startIdx), ...mirrors.slice(0, startIdx)];
  const errors: string[] = [];

  for (let i = 0; i < orderedForDownload.length; i++) {
    const mirror = orderedForDownload[i];
    activeUpdateMirror.set(mirror.name);
    updaterMessage.set(
      i === 0
        ? `正在从 ${mirror.name} 下载热更新包…`
        : `已自动切换至 ${mirror.name} 下载热更新包…`,
    );

    try {
      // On failover mirrors, re-run signed checkForPackage against that mirror so downloadPackage uses its signed URL
      if (i > 0) {
        const recheck = await withTimeout(
          checkForPackage({
            url: `${mirror.baseUrl}/${mirror.manifestFile}`,
            locale: "zh-CN",
          }),
          MIRROR_CHECK_TIMEOUT_MS,
          mirror.name,
        );
        if (!recheck) {
          errors.push(`${mirror.name}: 未找到更新包`);
          continue;
        }
        availablePackage.set(recheck);
        downloadTotal.set(recheck.size ?? null);
      }

      downloadReceived.set(0);
      await downloadPackage((p: UpdateProgress) => {
        downloadReceived.set(p.received);
        downloadTotal.set(p.total ?? null);
      });
      winningOtaMirrorId = mirror.id;
      updaterStatus.set("ready_restart");
      updaterErrorDetail.set(null);
      updaterMessage.set(`新版本已就绪（${mirror.name}），点击「立即退出并更新」立即生效`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${mirror.name}: ${msg}`);
    }
  }

  const summary = errors.join("；");
  updaterErrorDetail.set(summary);
  updaterStatus.set("error");
  updaterMessage.set(`所有镜像下载热更新失败：${summary}`);
  return false;
}

export async function checkAllUpdates(opts: CheckUpdatesOptions = {}): Promise<void> {
  if (updaterStatus() === "checking" || updaterStatus() === "downloading") return;

  const locale = opts.locale ?? "zh-CN";
  const mirrors = getOrderedUpdateMirrors();
  updaterStatus.set("checking");
  updaterErrorDetail.set(null);
  updaterMessage.set(`正在通过 ${mirrors[0].name} 检查更新…`);

  let pkgUpdate: PackageUpdate | null = null;
  let shellUpdate: AppUpdate | null = null;
  let otaCheckSucceeded = false;
  let winningMirror: UpdateMirrorEndpoint | null = null;
  const otaErrors: string[] = [];

  // 1. Multi-mirror signed OTA check (Ed25519 root.pub verified on every mirror)
  for (let i = 0; i < mirrors.length; i++) {
    const mirror = mirrors[i];
    const manifestUrl = `${mirror.baseUrl}/${mirror.manifestFile}`;
    activeUpdateMirror.set(mirror.name);
    updaterMessage.set(
      i === 0
        ? `正在通过 ${mirror.name} 检查更新…`
        : `已自动切换至 ${mirror.name} 检查更新…`,
    );
    try {
      pkgUpdate = await withTimeout(
        checkForPackage({ url: manifestUrl, locale }),
        MIRROR_CHECK_TIMEOUT_MS,
        mirror.name,
      );
      otaCheckSucceeded = true;
      winningMirror = mirror;
      winningOtaMirrorId = mirror.id;
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      otaErrors.push(`${mirror.name}(${msg})`);
    }
  }

  // Final fallback to NSH manifest default if all mirror URLs failed
  if (!otaCheckSucceeded) {
    try {
      pkgUpdate = await withTimeout(
        checkForPackage({ locale }),
        MIRROR_CHECK_TIMEOUT_MS,
        "默认源",
      );
      otaCheckSucceeded = true;
      activeUpdateMirror.set("默认源");
    } catch (err) {
      otaErrors.push(`默认源(${err instanceof Error ? err.message : String(err)})`);
    }
  }

  // 2. Check full APK shell update via NSH checkForUpdate (higher semver version)
  try {
    shellUpdate = await withTimeout(
      checkForUpdate({ locale }),
      MIRROR_CHECK_TIMEOUT_MS,
      "APK检查",
    );
  } catch {
    // Covered below by multi-mirror build-number check
  }

  // 2b. Multi-mirror same-version higher-build base APK check (allows updating base APK
  //     without bumping semver `version`: compares remote `package.build` > local `shellInfo().build`).
  const localShellBuild = getSafeShellInfo().build ?? 0;
  if (!shellUpdate && localShellBuild > 0) {
    const manifestProbeOrder = winningMirror
      ? [winningMirror, ...mirrors.filter((m) => m.id !== winningMirror!.id)]
      : mirrors;
    for (const mirror of manifestProbeOrder) {
      try {
        const resp = await withTimeout(
          fetch(`${mirror.baseUrl}/${mirror.manifestFile}`, { cache: "no-store" } as RequestInit),
          MIRROR_CHECK_TIMEOUT_MS,
          mirror.name,
        );
        if (!resp.ok) continue;
        const manifest = (await resp.json()) as {
          version?: string;
          platforms?: { android?: { url?: string } };
          package?: { version?: string; build?: number };
        };
        const remoteBuild = Number(manifest?.package?.build ?? 0);
        const remoteVer = manifest?.version ?? manifest?.package?.version ?? "0.1.0";
        const remoteUrl = manifest?.platforms?.android?.url ?? `${mirror.baseUrl}/OwlCommander.apk`;
        if (remoteBuild > localShellBuild && typeof remoteUrl === "string" && remoteUrl.startsWith("http")) {
          shellUpdate = {
            version: `${remoteVer} (Build ${remoteBuild})`,
            url: remoteUrl,
            notes: `发现新版底座 APK v${remoteVer} (Build ${remoteBuild})`,
            canInstall: false,
            shell: true,
          };
          if (!winningMirror) {
            winningMirror = mirror;
            activeUpdateMirror.set(mirror.name);
          }
        }
        break;
      } catch {
        // Try next mirror
      }
    }
  }

  const nowMs = Date.now();
  lastCheckedAtMs.set(nowMs);
  lastCheckedAt.set(nowClockLabel());
  availablePackage.set(pkgUpdate);
  availableShellUpdate.set(shellUpdate);

  if (pkgUpdate) {
    updaterErrorDetail.set(null);
    updaterStatus.set("available");
    updaterMessage.set(
      `发现热更新 v${pkgUpdate.version} (Build ${pkgUpdate.build})${winningMirror ? ` · ${winningMirror.name}` : ""}`,
    );
    if (opts.autoDownload) {
      await downloadPendingPackage({ silent: true });
    }
    return;
  }

  if (shellUpdate) {
    updaterErrorDetail.set(null);
    updaterStatus.set("available");
    updaterMessage.set(
      `发现新版底座 APK v${shellUpdate.version}${winningMirror ? ` · ${winningMirror.name}` : ""}`,
    );
    return;
  }

  if (!otaCheckSucceeded && otaErrors.length > 0) {
    const detail = otaErrors.join("；");
    updaterErrorDetail.set(detail);
    updaterStatus.set("error");
    updaterMessage.set(`检查更新失败（已尝试 ${mirrors.length} 个镜像源）`);
    return;
  }

  updaterErrorDetail.set(null);
  updaterStatus.set("up_to_date");
  updaterMessage.set(
    `当前已是最新版本${winningMirror ? `（${winningMirror.name}）` : ""}`,
  );
}

export function buildApkDownloadMirrorUrls(primaryUrl?: string | null): { name: string; url: string }[] {
  const mirrors = getOrderedUpdateMirrors();
  const ordered = mirrors.map((m) => ({
    name: m.name,
    url: `${m.baseUrl}/OwlCommander.apk`,
  }));
  // Prefer winning mirror first if we already proved it's fastest/reachable in this session
  if (winningOtaMirrorId) {
    const winIdx = mirrors.findIndex((m) => m.id === winningOtaMirrorId);
    if (winIdx > 0) {
      const [win] = ordered.splice(winIdx, 1);
      ordered.unshift(win);
    }
  }
  const trimmedPrimary = primaryUrl?.trim();
  if (trimmedPrimary && !ordered.some((o) => o.url === trimmedPrimary)) {
    ordered.push({ name: "清单指定地址", url: trimmedPrimary });
  }
  return ordered;
}

export async function openShellApkDownload(
  onToast?: (text: string, tone: "info" | "ok" | "warn" | "danger") => void,
): Promise<boolean> {
  if (updaterStatus() === "downloading") return false;
  const upd = availableShellUpdate();
  const targetUrl = upd?.url;
  if (!targetUrl) return false;

  const mirrorUrls = buildApkDownloadMirrorUrls(targetUrl);

  // 1. Prefer in-app native streaming APK download across all mirrors + immediate Android installer
  const nativeMod = await ensureAndroidNativeLoaded();
  const hasNativeDownloader = Boolean(
    nativeMod &&
      (nativeMod.downloadAndInstallApkMirrors ||
        nativeMod.download_and_install_apk_mirrors ||
        nativeMod.downloadAndInstallApk ||
        nativeMod.download_and_install_apk),
  );
  if (hasNativeDownloader) {
    updaterStatus.set("downloading");
    updaterErrorDetail.set(null);
    downloadReceived.set(0);
    downloadTotal.set(null);
    activeUpdateMirror.set(mirrorUrls[0]?.name ?? "镜像1");
    updaterMessage.set(`正在从 ${mirrorUrls[0]?.name ?? "镜像源"} 下载新版 APK…`);

    const pollHandle = setInterval(() => {
      const prog = getApkDownloadProgressNative();
      if (prog.mirror && prog.mirror !== activeUpdateMirror()) {
        activeUpdateMirror.set(prog.mirror);
        updaterMessage.set(`正在从 ${prog.mirror} 下载新版 APK…`);
      }
      if (prog.received > 0) {
        downloadReceived.set(prog.received);
      }
      if (prog.total > 0) {
        downloadTotal.set(prog.total);
      }
    }, 200);

    try {
      const res = await downloadAndInstallApkMirrorsNative(mirrorUrls, (mirrorName) => {
        activeUpdateMirror.set(mirrorName);
        updaterMessage.set(`正在从 ${mirrorName} 下载新版 APK…`);
      });
      if (res.ok) {
        if (res.mirror) activeUpdateMirror.set(res.mirror);
        if (typeof res.downloadedBytes === "number" && res.downloadedBytes > 0) {
          downloadReceived.set(res.downloadedBytes);
          downloadTotal.set(res.downloadedBytes);
        }
        updaterStatus.set("available");
        updaterErrorDetail.set(null);
        updaterMessage.set(
          `新版安装包已就绪${res.mirror ? `（${res.mirror}）` : ""}，请在系统弹窗中确认更新`,
        );
        onToast?.("安装包已下载，正在拉起系统安装器…", "ok");
        return true;
      }
      if (res.status === "needs_permission") {
        updaterStatus.set("available");
        updaterErrorDetail.set(null);
        updaterMessage.set("请先开启「允许安装未知应用」权限，返回后再点击安装");
        onToast?.("请先授权「允许安装未知应用」，返回后重试", "warn");
        return false;
      }
      if (res.error !== "native_unavailable" && res.error !== "android_only") {
        const msg = res.error ?? "未知错误";
        updaterStatus.set("error");
        updaterErrorDetail.set(msg);
        updaterMessage.set(`应用内下载 APK 失败：${msg}`);
        onToast?.(`下载新版 APK 失败：${msg}`, "danger");
        return false;
      }
    } finally {
      clearInterval(pollHandle);
    }
    updaterStatus.set("available");
  }

  // 2. Fallback for legacy pre-NDK base APKs / web preview only
  try {
    const res = await openUrl(mirrorUrls[0]?.url ?? targetUrl);
    if (!res.opened) {
      onToast?.("未能打开浏览器下载链接", "warn");
    }
    return res.opened;
  } catch (err) {
    onToast?.(`打开下载链接失败：${err instanceof Error ? err.message : String(err)}`, "danger");
    return false;
  }
}

/**
 * Applies the already-downloaded signed OTA package by restarting where supported,
 * or cleanly exiting on Android so the next tap on the app icon launches the new build
 * without needing to swipe the app away from recents.
 */
export async function applyPendingPackageNow(
  onToast?: (text: string, tone: "info" | "ok" | "warn" | "danger") => void,
): Promise<void> {
  updateModalOpen.set(false);
  await ensureAndroidNativeLoaded();
  const nativeRestart = restartAndroidAppNative();
  if (nativeRestart.ok) {
    return;
  }
  if (nativeRestart.error && nativeRestart.error !== "native_unavailable") {
    onToast?.(`自动重启失败：${nativeRestart.error}，尝试退出重开`, "warn");
  }
  try {
    await restartToPackage();
    return;
  } catch {
    // Prebuilt Android runtime without native extension does not support self-restart; exit cleanly instead.
  }
  try {
    BackHandler.exitApp();
  } catch {
    onToast?.("请退出后重新打开应用以生效", "info");
  }
}

export function scheduleStartupOtaCheck(
  isRealAndroid: boolean,
  autoEnabled: () => boolean,
  locale: () => string,
  onToast: (text: string, tone: "info" | "ok" | "warn" | "danger") => void,
): void {
  if (!isRealAndroid) return;
  if (startupCheckTimer !== undefined) clearTimeout(startupCheckTimer);
  startupCheckTimer = setTimeout(() => {
    if (!autoEnabled()) return;
    checkAllUpdates({
      silent: true,
      autoDownload: true,
      locale: locale(),
      onToast,
    }).catch(() => {});
  }, 1200);
}

export function resetUpdaterStateForTest(): void {
  if (startupCheckTimer !== undefined) {
    clearTimeout(startupCheckTimer);
    startupCheckTimer = undefined;
  }
  winningOtaMirrorId = null;
  updaterStatus.set("idle");
  updaterMessage.set("");
  updaterErrorDetail.set(null);
  updateModalOpen.set(false);
  availablePackage.set(null);
  availableShellUpdate.set(null);
  downloadReceived.set(0);
  downloadTotal.set(null);
  lastCheckedAt.set(null);
  lastCheckedAtMs.set(0);
  activeUpdateMirror.set(null);
  customUpdateMirrorUrl.set("");
}
