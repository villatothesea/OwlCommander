import { createHash } from "crypto";
import * as fsp from "fs/promises";
import * as os from "os";
import { Picker, platform } from "nsh";
import { AppSettings } from "nsh/mobile";
import type { CustomExternalDrive } from "./persistence";
import { nativeCopyFileStreaming, nativeMoveFileStreaming } from "./androidNativeBridge";
import { inferCategoryForEntry } from "./searchEngine";
import type {
  ArchiveMemberEntry,
  ConflictPolicy,
  ExternalMediaKind,
  ExternalVolume,
  FileEntry,
} from "./types";
import {
  buildZipArchive,
  extractZipEntry,
  parseZipCentralDirectory,
  zipRecordsToMembers,
} from "./zipEngine";

/** nsh 0.11.1 fs/promises writeFile single-call safety cap (8 MiB). */
export const NSH_MAX_WRITE_BYTES = 8 * 1024 * 1024;
/** nsh 0.11.1 fs/promises readFile safety cap (64 MiB). */
export const NSH_MAX_READ_BYTES = 64 * 1024 * 1024;
/** Text preview safety cap so huge logs never freeze the UI. */
export const MAX_TEXT_PREVIEW_BYTES = 256 * 1024;

const utf8Dec = new TextDecoder("utf-8", { fatal: false });

export function isRealAndroidRuntime(): boolean {
  try {
    return platform.os === "android" && os.platform() === "android";
  } catch {
    return false;
  }
}

export function formatMtimeLabel(epochMs: number): string {
  const d = new Date(epochMs);
  if (!Number.isFinite(d.getTime())) return "";
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `今天 ${hh}:${mm}`;
  const yesterday = new Date(now.getTime() - 86_400_000);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) return `昨天 ${hh}:${mm}`;
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${mo}-${day} ${hh}:${mm}`;
}

export function toFileUrl(nativePath: string): string {
  const normalized = nativePath.replace(/\\/g, "/");
  const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return `file://${encodeURI(prefixed)}`;
}

export function uriToNativePath(
  uri: string,
  volumes: readonly ExternalVolume[],
  primaryRootPath: string,
): string | null {
  if (uri.startsWith("local://")) {
    const raw = uri.slice("local://".length);
    if (raw === "/storage/emulated/0" || raw.startsWith("/storage/emulated/0/")) {
      const tail = raw.slice("/storage/emulated/0".length);
      return `${primaryRootPath.replace(/\/+$/, "")}${tail}`;
    }
    return raw;
  }
  for (const vol of volumes) {
    if (uri === vol.rootUri) return vol.mountPath;
    if (uri.startsWith(`${vol.rootUri}/`)) {
      const tail = uri.slice(vol.rootUri.length);
      return `${vol.mountPath.replace(/\/+$/, "")}${tail}`;
    }
  }
  return null;
}

export function nativePathToUri(
  nativePath: string,
  parentUri: string,
  name: string,
): string {
  const cleanParent = parentUri.endsWith("/") ? parentUri.slice(0, -1) : parentUri;
  return `${cleanParent}/${name}`;
}

export interface StorageDiscoveryResult {
  readonly primaryRootPath: string;
  readonly readable: boolean;
  readonly permissionBlocked: boolean;
  readonly errorDetail?: string;
}

/**
 * Probes Android internal storage roots in priority order:
 * 1. `/storage/emulated/0` (shared user storage)
 * 2. `/sdcard`
 * 3. `os.homedir()` / app sandbox files dir
 */
export async function discoverAndroidStorageRoots(): Promise<StorageDiscoveryResult> {
  const candidates: string[] = ["/storage/emulated/0", "/sdcard"];
  try {
    const hd = os.homedir();
    if (hd && !candidates.includes(hd)) candidates.push(hd);
  } catch {}
  candidates.push("/data/user/0/com.owlcommander.mobile/files");

  let permissionBlocked = false;
  let lastError: string | undefined;

  for (const candidate of candidates) {
    try {
      await fsp.readdir(candidate);
      return {
        primaryRootPath: candidate,
        readable: true,
        permissionBlocked: candidate !== "/storage/emulated/0" && permissionBlocked,
        errorDetail: lastError,
      };
    } catch (err: any) {
      const code = String(err?.code ?? "");
      if (code === "EACCES" || code === "EPERM" || code === "ERR_ACCESS_DENIED") {
        if (candidate === "/storage/emulated/0") {
          permissionBlocked = true;
          lastError = `无法直接读取 ${candidate}（${code}），请在系统设置开启存储权限或通过文件选择器导入`;
        }
      } else {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  return {
    primaryRootPath: candidates[0],
    readable: false,
    permissionBlocked: true,
    errorDetail: lastError ?? "未获取到本机存储读写权限",
  };
}

function classifyExternalVolume(name: string, fullPath: string): {
  mediaKind: ExternalMediaKind;
  shortLabel: string;
} {
  const upper = `${name} ${fullPath}`.toUpperCase();
  if (upper.includes("SSD") || upper.includes("T7") || upper.includes("NVME")) {
    return { mediaKind: "SSD", shortLabel: `${name} · SSD` };
  }
  if (upper.includes("SD") || /^[0-9A-F]{4}-[0-9A-F]{4}$/.test(name)) {
    return { mediaKind: "USB", shortLabel: `${name} · 外接盘` };
  }
  if (upper.includes("USB")) {
    return { mediaKind: "USB", shortLabel: `${name} · USB` };
  }
  return { mediaKind: "USB", shortLabel: `${name} · OTG` };
}

/**
 * Scans real Android external mount directories (`/storage`, `/mnt/media_rw`, `/mnt/usb*`)
 * plus user-registered custom drive paths into live `ExternalVolume` entries.
 */
export async function scanExternalAndroidVolumes(
  customDrives: readonly CustomExternalDrive[] = [],
): Promise<ExternalVolume[]> {
  const found = new Map<string, ExternalVolume>();
  const scanRoots = ["/storage", "/mnt/media_rw", "/mnt/usb", "/mnt/usb_storage"];
  const skipNames = new Set(["emulated", "self", "enc_emulated", "knox-emulated", "runtime"]);

  for (const root of scanRoots) {
    let entries: string[] = [];
    try {
      entries = await fsp.readdir(root);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!name || skipNames.has(name.toLowerCase())) continue;
      const mountPath = `${root}/${name}`;
      if (found.has(mountPath)) continue;

      let readable = false;
      try {
        const st = await fsp.stat(mountPath);
        if (!st.isDirectory()) continue;
        await fsp.readdir(mountPath);
        readable = true;
      } catch {
        // Mount directory exists (e.g. visible under /storage/<UUID>) but needs permission grant
        try {
          const st = await fsp.stat(mountPath);
          if (!st.isDirectory()) continue;
        } catch {
          continue;
        }
      }

      const { mediaKind, shortLabel } = classifyExternalVolume(name, mountPath);
      const id = `vol-real-${name.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
      const scheme = mediaKind === "SSD" ? "ssd" : mediaKind === "SD" ? "sd" : "usb";
      found.set(mountPath, {
        id,
        label: `外接设备 (${name})`,
        shortTabLabel: shortLabel,
        vendorModel: mountPath,
        mediaKind,
        mountPath,
        rootUri: `${scheme}://${id}`,
        safTreeUri: null,
        permissionMode: readable ? "manage_all_files" : "needs_grant",
        fsType: "exFAT",
        totalBytes: 0,
        usedBytes: 0,
        attached: true,
        ejectState: "mounted",
        usbSpeedLabel: "USB OTG",
      });
    }
  }

  for (const custom of customDrives) {
    if (found.has(custom.mountPath)) continue;
    let readable = false;
    try {
      await fsp.readdir(custom.mountPath);
      readable = true;
    } catch {
      readable = false;
    }
    const scheme = custom.mediaKind === "SSD" ? "ssd" : custom.mediaKind === "SD" ? "sd" : "usb";
    found.set(custom.mountPath, {
      id: custom.id,
      label: custom.label,
      shortTabLabel: `${custom.label} · ${custom.mediaKind}`,
      vendorModel: custom.mountPath,
      mediaKind: custom.mediaKind,
      mountPath: custom.mountPath,
      rootUri: `${scheme}://${custom.id}`,
      safTreeUri: null,
      permissionMode: readable ? "manage_all_files" : "needs_grant",
      fsType: "exFAT",
      totalBytes: 0,
      usedBytes: 0,
      attached: true,
      ejectState: "mounted",
      usbSpeedLabel: "外部挂载点",
    });
  }

  return Array.from(found.values());
}

/**
 * Lists a real directory via `fs/promises` and builds `FileEntry[]` with `file://` media URIs.
 * When `countSubdirItems` is false (default for fast BFS indexing), skips extra child `readdir` calls;
 * callers can backfill `itemCount` from `fsMap[dir.uri]?.length` in O(1).
 */
export async function listNativeDirectory(
  nativePath: string,
  parentUri: string,
  countSubdirItems = false,
): Promise<FileEntry[]> {
  const dirents = await fsp.readdir(nativePath, { withFileTypes: true });
  const results: FileEntry[] = [];
  const cleanDir = nativePath.replace(/\/+$/, "");

  for (const d of dirents) {
    const fullPath = `${cleanDir}/${d.name}`;
    let size = 0;
    let modifiedEpoch = Date.now();
    let isDir = d.isDirectory();
    try {
      const st = await fsp.stat(fullPath);
      isDir = st.isDirectory();
      size = isDir ? 0 : st.size;
      modifiedEpoch = st.mtimeMs || Date.now();
    } catch {
      // Unstatable entry (e.g. broken symlink or restricted dir) keeps dirent info.
    }

    const dot = !isDir ? d.name.lastIndexOf(".") : -1;
    const ext = dot > 0 ? d.name.slice(dot + 1).toLowerCase() : "";
    const uri = nativePathToUri(fullPath, parentUri, d.name);

    let itemCount: number | undefined;
    if (countSubdirItems && isDir && !d.name.startsWith(".")) {
      try {
        const sub = await fsp.readdir(fullPath);
        itemCount = sub.length;
      } catch {
        itemCount = 0;
      }
    }

    const base: FileEntry = {
      id: uri,
      name: d.name,
      uri,
      parentUri,
      kind: isDir ? "dir" : "file",
      size,
      modifiedAt: formatMtimeLabel(modifiedEpoch),
      modifiedEpoch,
      ext,
      itemCount,
      hidden: d.name.startsWith("."),
      mediaSrc: isDir ? undefined : toFileUrl(fullPath),
    };
    results.push({
      ...base,
      category: inferCategoryForEntry(base),
    });
  }

  return results;
}

export interface StorageIndexScanResult {
  readonly fsMap: Record<string, FileEntry[]>;
  readonly totalFilesFound: number;
  readonly totalDirsFound: number;
  /** True when directories are visible but Android Scoped Storage hides user files. */
  readonly scopedStorageSuspected: boolean;
}

const SCAN_SKIP_DIRS = new Set([
  "android",
  "lost.dir",
  ".thumbnails",
  ".trash",
  ".trashed",
  ".cache",
  ".owl-cache",
]);

/** Common mobile music & audio app directories probed explicitly before huge photo folders. */
export const COMMON_ANDROID_MUSIC_PATHS: readonly string[] = [
  "Music",
  "Sounds",
  "Recordings",
  "Audiobooks",
  "Podcasts",
  "Audio",
  "netease/cloudmusic",
  "CloudMusic",
  "qqmusic",
  "Tencent/QQMusic",
  "kgmusic",
  "kugou",
  "KuwoMusic",
  "KwDownload",
  "MIUI/music",
  "MIUI/sound_recorder",
  "Alarms",
  "Ringtones",
  "Notifications",
];

const MUSIC_PRIORITY_TOP_DIRS = new Set([
  "music",
  "sounds",
  "recordings",
  "audiobooks",
  "podcasts",
  "audio",
  "netease",
  "cloudmusic",
  "qqmusic",
  "kgmusic",
  "kugou",
  "kuwomusic",
  "kwdownload",
  "miui",
  "alarms",
  "ringtones",
  "notifications",
]);

const GENERAL_PRIORITY_TOP_DIRS = new Set([
  "download",
  "downloads",
  "documents",
  "movies",
  "apks",
]);

const PHOTO_HEAVY_TOP_DIRS = new Set(["dcim", "pictures"]);

function topDirPriorityRank(name: string): number {
  const low = name.toLowerCase();
  if (MUSIC_PRIORITY_TOP_DIRS.has(low)) return 0;
  if (GENERAL_PRIORITY_TOP_DIRS.has(low)) return 1;
  if (PHOTO_HEAVY_TOP_DIRS.has(low)) return 3;
  return 2;
}

/**
 * Bounded, fair-quota BFS scan of Android user storage:
 * - Raises limits (`maxDepth = 5`, `maxDirs = 450`, `maxFiles = 10000`)
 * - Explicitly probes common music & Chinese music-app directories (`netease/cloudmusic`, `qqmusic`, `kgmusic`, `KuwoMusic`, `MIUI/music`, etc.)
 * - Assigns per-top-level-directory sub-quotas and scans Music/Documents/Download BEFORE huge DCIM/Pictures folders
 *   so thousands of camera photos never starve music or document indexing.
 */
export interface StorageScanOps {
  readonly isDirectory: (nativePath: string) => Promise<boolean>;
  readonly listDirectory: (nativePath: string, parentUri: string) => Promise<FileEntry[]>;
}

const DEFAULT_STORAGE_SCAN_OPS: StorageScanOps = {
  isDirectory: async (nativePath) => {
    try {
      const st = await fsp.stat(nativePath);
      return st.isDirectory();
    } catch {
      return false;
    }
  },
  listDirectory: (nativePath, parentUri) => listNativeDirectory(nativePath, parentUri, false),
};

export async function scanAndroidStorageIndex(
  primaryRootPath: string,
  rootUri: string,
  maxDepth = 5,
  maxDirs = 450,
  maxFiles = 10000,
  ops: StorageScanOps = DEFAULT_STORAGE_SCAN_OPS,
): Promise<StorageIndexScanResult> {
  const fsMap: Record<string, FileEntry[]> = {};
  const visitedUris = new Set<string>();
  const bucketFileCounts = new Map<string, number>();
  const bucketDirCounts = new Map<string, number>();

  const cleanRootPath = primaryRootPath.replace(/\/+$/, "");
  const cleanRootUri = rootUri.replace(/\/+$/, "");

  let totalFilesFound = 0;
  let totalDirsFound = 0;
  let dirsScanned = 0;

  interface ScanNode {
    path: string;
    uri: string;
    depth: number;
    bucket: string;
    priority: number;
  }

  const bucketFileLimit = (bucket: string): number => {
    const low = bucket.toLowerCase();
    if (PHOTO_HEAVY_TOP_DIRS.has(low)) {
      return Math.max(1200, Math.floor(maxFiles * 0.4));
    }
    return Math.max(1500, Math.floor(maxFiles * 0.45));
  };

  const bucketDirLimit = (bucket: string): number => {
    const low = bucket.toLowerCase();
    if (PHOTO_HEAVY_TOP_DIRS.has(low)) {
      return Math.max(40, Math.floor(maxDirs * 0.35));
    }
    return Math.max(60, Math.floor(maxDirs * 0.4));
  };

  const enqueueUnique = (list: ScanNode[], node: ScanNode) => {
    if (visitedUris.has(node.uri)) return;
    visitedUris.add(node.uri);
    list.push(node);
  };

  // Phase 1: Scan storage root directory
  const rootEntries = await ops.listDirectory(cleanRootPath, cleanRootUri).catch(() => [] as FileEntry[]);
  fsMap[cleanRootUri] = rootEntries;
  visitedUris.add(cleanRootUri);
  dirsScanned += 1;

  for (const e of rootEntries) {
    if (e.kind === "file") totalFilesFound += 1;
    else totalDirsFound += 1;
  }

  // Phase 2: Build priority-ordered frontier (probed music paths FIRST, then root subdirs ordered Music -> Docs/DL -> Other -> DCIM/Pictures)
  const priorityQueue: ScanNode[] = [];
  const deferredPhotoQueue: ScanNode[] = [];

  for (const relPath of COMMON_ANDROID_MUSIC_PATHS) {
    const fullPath = `${cleanRootPath}/${relPath}`;
    if (!(await ops.isDirectory(fullPath))) continue;
    const topSeg = relPath.split("/")[0];
    const relDepth = relPath.split("/").length;
    enqueueUnique(priorityQueue, {
      path: fullPath,
      uri: `${cleanRootUri}/${relPath}`,
      depth: relDepth,
      bucket: topSeg.toLowerCase(),
      priority: 0,
    });
  }

  const rootSubdirs = rootEntries
    .filter((e) => e.kind === "dir" && !e.name.startsWith(".") && !SCAN_SKIP_DIRS.has(e.name.toLowerCase()))
    .sort((a, b) => topDirPriorityRank(a.name) - topDirPriorityRank(b.name));

  for (const dir of rootSubdirs) {
    const rank = topDirPriorityRank(dir.name);
    const node: ScanNode = {
      path: `${cleanRootPath}/${dir.name}`,
      uri: dir.uri,
      depth: 1,
      bucket: dir.name.toLowerCase(),
      priority: rank,
    };
    if (rank >= 3) {
      enqueueUnique(deferredPhotoQueue, node);
    } else {
      enqueueUnique(priorityQueue, node);
    }
  }

  const BATCH_SIZE = 8;

  const drainQueue = async (queue: ScanNode[]) => {
    while (queue.length > 0 && dirsScanned < maxDirs && totalFilesFound < maxFiles) {
      const batch: ScanNode[] = [];
      while (batch.length < BATCH_SIZE && queue.length > 0 && dirsScanned + batch.length < maxDirs) {
        const cand = queue.shift()!;
        const curBucketFiles = bucketFileCounts.get(cand.bucket) ?? 0;
        const curBucketDirs = bucketDirCounts.get(cand.bucket) ?? 0;
        if (curBucketFiles >= bucketFileLimit(cand.bucket) || curBucketDirs >= bucketDirLimit(cand.bucket)) {
          continue;
        }
        bucketDirCounts.set(cand.bucket, curBucketDirs + 1);
        batch.push(cand);
      }
      if (batch.length === 0) break;

      dirsScanned += batch.length;

      const batchResults = await Promise.all(
        batch.map(async (node) => {
          try {
            const entries = await ops.listDirectory(node.path, node.uri);
            return { node, entries };
          } catch {
            return { node, entries: null as FileEntry[] | null };
          }
        }),
      );

      for (const { node, entries } of batchResults) {
        if (!entries) continue;
        fsMap[node.uri] = entries;

        let addedFiles = 0;
        const childDirs: FileEntry[] = [];
        for (const e of entries) {
          if (e.kind === "file") {
            addedFiles += 1;
            totalFilesFound += 1;
          } else {
            totalDirsFound += 1;
            if (node.depth < maxDepth && !e.name.startsWith(".") && !SCAN_SKIP_DIRS.has(e.name.toLowerCase())) {
              childDirs.push(e);
            }
          }
        }
        const prevBucketFiles = bucketFileCounts.get(node.bucket) ?? 0;
        bucketFileCounts.set(node.bucket, prevBucketFiles + addedFiles);

        if (prevBucketFiles + addedFiles >= bucketFileLimit(node.bucket) || totalFilesFound >= maxFiles) {
          continue;
        }

        for (const dir of childDirs) {
          enqueueUnique(queue, {
            path: `${node.path}/${dir.name}`,
            uri: dir.uri,
            depth: node.depth + 1,
            bucket: node.bucket,
            priority: node.priority,
          });
        }
      }
    }
  };

  // Scan music / docs / downloads / general user folders FIRST, then DCIM / Pictures
  await drainQueue(priorityQueue);
  await drainQueue(deferredPhotoQueue);

  // O(N) in-memory backfill of directory itemCount from already-scanned fsMap (zero extra readdir I/O)
  for (const [parentUri, list] of Object.entries(fsMap)) {
    let changed = false;
    const updated = list.map((e) => {
      if (e.kind === "dir" && e.itemCount === undefined && fsMap[e.uri]) {
        changed = true;
        return { ...e, itemCount: fsMap[e.uri].length };
      }
      return e;
    });
    if (changed) fsMap[parentUri] = updated;
  }

  return {
    fsMap,
    totalFilesFound,
    totalDirsFound,
    scopedStorageSuspected: totalDirsFound > 0 && totalFilesFound === 0,
  };
}

export const WAVEFORM_BAR_COUNT = 52;
const MAX_WAVEFORM_READ_BYTES = 32 * 1024 * 1024;
const waveformCache = new Map<string, number[]>();

/**
 * Deterministic musical loudness envelope fallback (natural intro/verse/chorus/outro dynamics)
 * normalized to [0.18, 1.0]. Used instantaneously before async file sampling or for oversized files.
 */
export function computeFallbackWaveform(
  seedKey: string,
  durationSec: number,
  bars = WAVEFORM_BAR_COUNT,
): number[] {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedKey.length; i++) {
    h ^= seedKey.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= Math.floor(durationSec * 31) >>> 0;
  const rand = () => {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    return h / 0xffffffff;
  };

  const raw: number[] = [];
  for (let i = 0; i < bars; i++) {
    const t = i / Math.max(1, bars - 1);
    // Natural song contour: gentle intro -> verse -> chorus peak -> bridge -> final chorus -> fade
    const macro =
      0.42 +
      0.32 * Math.sin(t * Math.PI) +
      0.16 * Math.sin(t * Math.PI * 3 - 0.6) +
      0.1 * Math.cos(t * Math.PI * 6 + 0.4);
    const detail = (rand() - 0.5) * 0.34;
    raw.push(Math.max(0.16, Math.min(1, macro + detail)));
  }

  // Mild 3-tap smoothing for pleasing natural transitions
  const smooth: number[] = [];
  for (let i = 0; i < bars; i++) {
    const prev = raw[Math.max(0, i - 1)];
    const cur = raw[i];
    const next = raw[Math.min(bars - 1, i + 1)];
    smooth.push(Math.max(0.18, Math.min(1, prev * 0.18 + cur * 0.64 + next * 0.18)));
  }
  return smooth;
}

/**
 * Lightweight audio file energy envelope sampler (52 evenly spaced windows, skips ID3/container header,
 * <= 32 MiB cap, cached in memory). Never blocks UI; falls back cleanly to musical contour on error/large file.
 */
export async function extractAudioWaveformEnvelope(
  nativePath: string | null,
  fileSize: number,
  seedKey: string,
  durationSec: number,
  bars = WAVEFORM_BAR_COUNT,
): Promise<number[]> {
  if (nativePath && waveformCache.has(nativePath)) {
    return waveformCache.get(nativePath)!;
  }
  if (!isRealAndroidRuntime() || !nativePath || fileSize <= 0 || fileSize > MAX_WAVEFORM_READ_BYTES) {
    return computeFallbackWaveform(seedKey, durationSec, bars);
  }

  try {
    // Yield one macro-task so player opens smoothly on frame 0 before reading audio bytes
    await new Promise((r) => setTimeout(r, 16));
    const bytes = await fsp.readFile(nativePath);
    const total = bytes.byteLength;
    if (total < 2048) {
      return computeFallbackWaveform(seedKey, durationSec, bars);
    }

    const headerSkip = Math.min(4096, Math.floor(total * 0.04));
    const payloadLen = total - headerSkip;
    const winSize = Math.max(1, Math.floor(payloadLen / bars));
    const samplesPerWindow = Math.min(512, winSize);
    const step = Math.max(1, Math.floor(winSize / samplesPerWindow));

    const energies: number[] = [];
    let minE = Infinity;
    let maxE = 0;

    for (let i = 0; i < bars; i++) {
      const start = headerSkip + i * winSize;
      const end = Math.min(total, start + winSize);
      let acc = 0;
      let count = 0;
      let prev = bytes[start];
      for (let p = start + step; p < end; p += step) {
        const b = bytes[p];
        const diff = Math.abs(b - prev);
        acc += diff;
        prev = b;
        count += 1;
      }
      const mean = count > 0 ? acc / count : 0;
      energies.push(mean);
      if (mean < minE) minE = mean;
      if (mean > maxE) maxE = mean;
    }

    const span = maxE - minE;
    if (!Number.isFinite(span) || span < 1.5) {
      return computeFallbackWaveform(seedKey, durationSec, bars);
    }

    const norm = energies.map((e) => 0.18 + 0.82 * Math.pow((e - minE) / span, 0.85));
    const smooth = norm.map((v, i) => {
      const p = norm[Math.max(0, i - 1)];
      const n = norm[Math.min(bars - 1, i + 1)];
      return Math.max(0.18, Math.min(1, p * 0.2 + v * 0.6 + n * 0.2));
    });

    if (waveformCache.size > 80) waveformCache.clear();
    waveformCache.set(nativePath, smooth);
    return smooth;
  } catch {
    return computeFallbackWaveform(seedKey, durationSec, bars);
  }
}

export async function readNativeTextPreview(nativePath: string): Promise<string> {
  const st = await fsp.stat(nativePath);
  if (st.size > NSH_MAX_READ_BYTES) {
    return `文件体积为 ${(st.size / (1024 * 1024)).toFixed(1)} MB，超过单次文本预览上限。`;
  }
  const raw = await fsp.readFile(nativePath);
  if (raw.byteLength > MAX_TEXT_PREVIEW_BYTES) {
    const head = utf8Dec.decode(raw.subarray(0, MAX_TEXT_PREVIEW_BYTES));
    return `${head}\n\n…（已截断：仅显示前 256 KiB，完整大小 ${(raw.byteLength / 1024).toFixed(1)} KiB）`;
  }
  return utf8Dec.decode(raw);
}

export async function readNativeZipMembers(nativePath: string): Promise<ArchiveMemberEntry[]> {
  const st = await fsp.stat(nativePath);
  if (st.size > NSH_MAX_READ_BYTES) {
    throw new Error("压缩包大于 64 MiB，超过单次应用内解析上限");
  }
  const bytes = await fsp.readFile(nativePath);
  const records = parseZipCentralDirectory(bytes);
  return zipRecordsToMembers(bytes, records);
}

export async function computeNativeFileSha256(nativePath: string): Promise<string> {
  const bytes = await fsp.readFile(nativePath);
  return createHash("sha256").update(bytes).digest("hex");
}

function deduplicateDiskName(name: string, existingLower: Set<string>, isDir: boolean): string {
  if (!existingLower.has(name.toLowerCase())) return name;
  const dot = !isDir ? name.lastIndexOf(".") : -1;
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 1; i < 999; i++) {
    const cand = `${stem} (${i})${ext}`;
    if (!existingLower.has(cand.toLowerCase())) return cand;
  }
  return `${stem}_${Date.now()}${ext}`;
}

export async function nativeMkdir(parentPath: string, name: string): Promise<string> {
  const target = `${parentPath.replace(/\/+$/, "")}/${name.trim()}`;
  await fsp.mkdir(target, { recursive: true });
  return target;
}

export async function nativeRename(fromPath: string, newName: string): Promise<string> {
  const lastSlash = fromPath.lastIndexOf("/");
  const parent = lastSlash > 0 ? fromPath.slice(0, lastSlash) : "";
  const toPath = `${parent}/${newName.trim()}`;
  await fsp.rename(fromPath, toPath);
  return toPath;
}

export async function nativeDeleteRecursive(targetPath: string): Promise<void> {
  const st = await fsp.lstat(targetPath);
  if (st.isDirectory() && !st.isSymbolicLink()) {
    const children = await fsp.readdir(targetPath);
    for (const child of children) {
      await nativeDeleteRecursive(`${targetPath.replace(/\/+$/, "")}/${child}`);
    }
    await fsp.rmdir(targetPath);
  } else {
    await fsp.unlink(targetPath);
  }
}

async function copyFileBounded(srcPath: string, destPath: string): Promise<void> {
  // Prefer Rust streaming copy in owl-android-native (256 KiB chunks, supports arbitrary multi-GB files)
  const nativeRes = await nativeCopyFileStreaming(srcPath, destPath);
  if (nativeRes.ok) {
    return;
  }
  if (nativeRes.error && nativeRes.error !== "native_unavailable") {
    throw new Error(nativeRes.error);
  }
  const st = await fsp.stat(srcPath);
  if (st.size > NSH_MAX_WRITE_BYTES) {
    throw new Error(
      `文件 ${srcPath.split("/").pop()} 体积为 ${(st.size / (1024 * 1024)).toFixed(1)} MB，超过当前 NSH fs.writeFile 单次 8 MiB 上限（同卷请改用剪切/移动）`,
    );
  }
  const bytes = await fsp.readFile(srcPath);
  await fsp.writeFile(destPath, bytes);
}

async function copyEntryRecursive(srcPath: string, destPath: string): Promise<void> {
  const st = await fsp.stat(srcPath);
  if (st.isDirectory()) {
    await fsp.mkdir(destPath, { recursive: true });
    const children = await fsp.readdir(srcPath);
    for (const child of children) {
      await copyEntryRecursive(
        `${srcPath.replace(/\/+$/, "")}/${child}`,
        `${destPath.replace(/\/+$/, "")}/${child}`,
      );
    }
  } else {
    await copyFileBounded(srcPath, destPath);
  }
}

export async function nativeCopyOrMove(
  mode: "copy" | "move",
  srcPaths: Array<{ path: string; name: string; isDir: boolean }>,
  targetDirPath: string,
  policy: ConflictPolicy,
): Promise<{ written: number; skipped: number }> {
  const existing = new Set<string>();
  try {
    const names = await fsp.readdir(targetDirPath);
    for (const n of names) existing.add(n.toLowerCase());
  } catch {
    await fsp.mkdir(targetDirPath, { recursive: true });
  }

  let written = 0;
  let skipped = 0;
  const cleanTarget = targetDirPath.replace(/\/+$/, "");

  for (const item of srcPaths) {
    const srcParent = item.path.slice(0, item.path.lastIndexOf("/"));
    const sameDir = srcParent === cleanTarget;
    if (sameDir && mode === "move") {
      skipped += 1;
      continue;
    }

    let finalName = item.name;
    const conflict = existing.has(finalName.toLowerCase());
    if (conflict) {
      if (policy === "skip") {
        skipped += 1;
        continue;
      }
      if (policy === "rename" || sameDir) {
        finalName = deduplicateDiskName(finalName, existing, item.isDir);
      }
    }

    const destPath = `${cleanTarget}/${finalName}`;
    if (mode === "move") {
      try {
        if (conflict && policy === "replace") {
          await nativeDeleteRecursive(destPath).catch(() => {});
        }
        if (!item.isDir) {
          const moved = await nativeMoveFileStreaming(item.path, destPath);
          if (moved.ok) {
            existing.add(finalName.toLowerCase());
            written += 1;
            continue;
          }
        }
        await fsp.rename(item.path, destPath);
      } catch {
        // Cross-volume fallback: copy first, delete source ONLY after copy succeeds.
        await copyEntryRecursive(item.path, destPath);
        await nativeDeleteRecursive(item.path);
      }
    } else {
      if (conflict && policy === "replace") {
        await nativeDeleteRecursive(destPath).catch(() => {});
      }
      await copyEntryRecursive(item.path, destPath);
    }
    existing.add(finalName.toLowerCase());
    written += 1;
  }

  return { written, skipped };
}

async function collectFilesForZip(
  basePath: string,
  relPrefix: string,
  out: Array<{ path: string; data: Uint8Array }>,
): Promise<void> {
  const st = await fsp.stat(basePath);
  if (st.isDirectory()) {
    const children = await fsp.readdir(basePath);
    for (const child of children) {
      await collectFilesForZip(
        `${basePath.replace(/\/+$/, "")}/${child}`,
        relPrefix ? `${relPrefix}/${child}` : child,
        out,
      );
    }
  } else {
    const bytes = await fsp.readFile(basePath);
    out.push({ path: relPrefix, data: bytes });
  }
}

export async function nativeCompressToZip(
  parentPath: string,
  items: Array<{ path: string; name: string }>,
  archiveName: string,
): Promise<string> {
  const files: Array<{ path: string; data: Uint8Array }> = [];
  for (const it of items) {
    await collectFilesForZip(it.path, it.name, files);
  }
  const zipBytes = buildZipArchive(files);
  if (zipBytes.byteLength > NSH_MAX_WRITE_BYTES) {
    throw new Error("生成的压缩包大于 8 MiB，超过当前 NSH writeFile 单次写入上限");
  }
  const finalName = archiveName.endsWith(".zip") ? archiveName : `${archiveName}.zip`;
  const dest = `${parentPath.replace(/\/+$/, "")}/${finalName}`;
  await fsp.writeFile(dest, zipBytes);
  return dest;
}

export async function nativeExtractZipArchive(
  archivePath: string,
  targetDirPath: string,
  memberPaths: string[] | "all",
  policy: ConflictPolicy,
): Promise<number> {
  const bytes = await fsp.readFile(archivePath);
  const records = parseZipCentralDirectory(bytes).filter((r) => !r.isDir);
  const selected =
    memberPaths === "all" ? records : records.filter((r) => memberPaths.includes(r.path));

  const existing = new Set<string>();
  try {
    const names = await fsp.readdir(targetDirPath);
    for (const n of names) existing.add(n.toLowerCase());
  } catch {
    await fsp.mkdir(targetDirPath, { recursive: true });
  }

  let extracted = 0;
  const cleanTarget = targetDirPath.replace(/\/+$/, "");
  for (const rec of selected) {
    const raw = extractZipEntry(bytes, rec);
    if (raw.byteLength > NSH_MAX_WRITE_BYTES) {
      throw new Error(`压缩项 ${rec.name} 解压后超过 8 MiB 单次写入上限`);
    }
    let finalName = rec.name;
    const conflict = existing.has(finalName.toLowerCase());
    if (conflict) {
      if (policy === "skip") continue;
      if (policy === "rename") {
        finalName = deduplicateDiskName(finalName, existing, false);
      }
    }
    await fsp.writeFile(`${cleanTarget}/${finalName}`, raw);
    existing.add(finalName.toLowerCase());
    extracted += 1;
  }
  return extracted;
}

/**
 * Opens Android's native system file picker (`Picker.pickFiles`, SAF document picker — needs no storage permission)
 * and imports picked files into `targetDirPath`.
 */
export async function importViaSystemPicker(
  targetDirPath: string,
): Promise<{ importedNames: string[]; skippedTooLarge: string[] }> {
  const picked = await Picker.pickFiles({ multiple: true, maxSize: NSH_MAX_WRITE_BYTES });
  const importedNames: string[] = [];
  const skippedTooLarge: string[] = [];
  const cleanDir = targetDirPath.replace(/\/+$/, "");

  for (const item of picked) {
    if (item.status === "tooLarge" || !item.file) {
      skippedTooLarge.push(item.name);
      continue;
    }
    const bytes = new Uint8Array(await item.file.arrayBuffer());
    if (bytes.byteLength > NSH_MAX_WRITE_BYTES) {
      skippedTooLarge.push(item.name);
      continue;
    }
    await fsp.writeFile(`${cleanDir}/${item.name}`, bytes);
    importedNames.push(item.name);
  }
  return { importedNames, skippedTooLarge };
}

/**
 * Picks a single image from the Android Gallery / system document picker and stages it
 * into the app's private home directory so `rqrr` (`decodeQrFromImageNative`) can read it
 * even without `MANAGE_EXTERNAL_STORAGE`.
 */
export async function pickQrImageToTempFile(): Promise<string | null> {
  const picked = await Picker.pickFiles({ multiple: false, maxSize: NSH_MAX_WRITE_BYTES });
  const item = picked[0];
  if (!item || item.status === "tooLarge" || !item.file) {
    return null;
  }
  const bytes = new Uint8Array(await item.file.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > NSH_MAX_WRITE_BYTES) {
    return null;
  }
  let baseDir = "/data/user/0/com.owlcommander.mobile/files";
  try {
    const hd = os.homedir();
    if (hd) baseDir = hd;
  } catch {}
  const ext = item.name.toLowerCase().endsWith(".png") ? "png" : "jpg";
  const tmpPath = `${baseDir.replace(/\/+$/, "")}/owl-qr-pick-${Date.now()}.${ext}`;
  await fsp.writeFile(tmpPath, bytes);
  return tmpPath;
}

export async function statFileSizeSafe(path: string): Promise<number> {
  try {
    const st = await fsp.stat(path);
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

export async function unlinkFileQuietly(path: string): Promise<void> {
  try {
    await fsp.unlink(path);
  } catch {}
}

export async function openSystemAppSettings(): Promise<boolean> {
  try {
    const avail = await AppSettings.available();
    if (!avail) return false;
    const res = await AppSettings.open();
    return res.opened;
  } catch {
    return false;
  }
}
