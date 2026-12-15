/**
 * Typed NDJSON IPC client for OwlCommander's headless Rust backend (`owl-bridge.exe`).
 *
 * - On real Windows desktop hosts (`nsh run` or packaged `OwlCommander.exe`), spawns
 *   `owl-bridge.exe` over stdin/stdout pipes and streams responses + push events
 *   (`watch.changed`, `task.update`, `shell.output`).
 * - In headless `nsh test` runs (where `process.dataDir` is null or spawn is
 *   unavailable, or when `OWL_MOCK=1`), falls back transparently to mock mode so
 *   automated UI tests stay fast, deterministic, and offline-safe.
 */

import process from "process";
import type { ChildProcess } from "process";
import type { DriveItem, ExtCategory, FsEntry, PlaceItem } from "./mockFs";

export interface BackendFsEntryDto {
  id: string;
  name: string;
  kind: "folder" | "file";
  sizeBytes: number;
  sizeLabel: string;
  modified: string;
  modifiedOrder: number;
  created: string;
  createdOrder: number;
  ext: string;
  attributes: string;
  typeLabel: string;
  extCategory: string;
  tag: string;
  hidden: boolean;
  targetPath?: string;
  originalPath?: string;
  deletedAt?: string;
  binPath?: string;
  permissions?: string;
  snippet?: string[];
  dims?: string;
  isSymlink: boolean;
}

export interface ListDirResult {
  path: string;
  provider: "local" | "trash" | "archive" | "sftp";
  entries: BackendFsEntryDto[];
  deleteCapability: "recycle" | "permanent" | "unsupported";
  deleteReason?: string;
}

export interface PreviewResult {
  path: string;
  kind: "text" | "image" | "archive" | "hex" | "folder" | "binary" | "error";
  lines?: string[];
  fullText?: string;
  truncated: boolean;
  totalBytes: number;
  imageSrc?: string;
  dims?: string;
  archiveEntries?: string[];
  message?: string;
}

export interface VolumeLockerDto {
  pid: number;
  name: string;
  exePath?: string | null;
  files: string[];
  fileCount: number;
  runsFromVolume: boolean;
  protected: boolean;
}

export interface LockReportDto {
  root: string;
  lockers: VolumeLockerDto[];
  uninspected: number;
}

/** `data.layout` (ADR 0078). */
export interface DataLayoutDto {
  mode: "portable" | "per-user";
  reason: string;
  configDir: string;
  cacheDir: string;
  exeDir: string;
  legacyConfigDir: string;
  legacyCacheDir: string;
  legacyExists: boolean;
  migration: { offered: boolean; completed: boolean; dismissed: boolean; lastRun?: string | null };
  offerMigration: boolean;
}

/** `data.migrate`: what was copied, kept, replaced (backed up) or failed. */
export interface DataMigrationReportDto {
  copied: { rel: string; bytes: number }[];
  skipped: { rel: string; reason: string }[];
  failed: { rel: string; error: string }[];
  replaced: string[];
  bytes: number;
  sources: string[];
  target: string;
  completed: boolean;
}

/** `clipboard.info` (ADR 0076 §5). */
export interface ClipboardInfoDto {
  sequence: number;
  paths: string[];
  effect: "copy" | "move";
  hasVirtual: boolean;
  virtualNames: string[];
}

/** `clipboard.materializeVirtual`: staged top-level paths in the bridge temp area. */
export interface MaterializeReportDto {
  stagingDir: string;
  paths: string[];
  skipped: string[];
}

/** `dnd.dragOut`: what the drop target accepted. */
export interface DragOutOutcomeDto {
  effect: "none" | "copy" | "link" | "move";
  started: boolean;
}

export interface EjectOutcomeDto {
  ejected: boolean;
  message: string;
  lockers?: LockReportDto | null;
}

export interface ConflictItemDto {
  name: string;
  sourcePath: string;
  targetPath: string;
  sourceSize: number;
  targetSize: number;
  sourceModified: string;
  targetModified: string;
}

export interface NewTemplateDto {
  id: string;
  ext: string;
  label: string;
  defaultName: string;
  source: string;
  iconUri?: string | null;
  category: string;
}

export interface CreateFromTemplateResult {
  path: string;
  name: string;
  source: string;
  canUndo: boolean;
  canRedo: boolean;
}

export interface OpenWithAppDto {
  name: string;
  progId?: string;
  invokeName: string;
  iconUri?: string;
  isDefault: boolean;
}

export interface UpdateCheckDto {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  installMode: "installer" | "portable" | string;
  assetKind: "installer-exe" | "portable-zip" | string;
  assetUrl: string;
  assetSize: number;
  sha256Url?: string | null;
  installerUrl?: string | null;
  portableZipUrl?: string | null;
}

export interface UpdateApplyDto {
  started: boolean;
  restartRequired: boolean;
  installMode: "installer" | "portable" | string;
  version: string;
  assetPath: string;
}

export interface ChecksumRowDto {
  name: string;
  path: string;
  hash: string;
  status: "ok" | "mismatch" | "missing" | "error";
  expected?: string;
}

export interface SyncRowDto {
  relPath: string;
  leftSize: string;
  rightSize: string;
  leftBytes: number;
  rightBytes: number;
  action: "copy_right" | "copy_left" | "equal" | "conflict";
  leftPath: string;
  rightPath: string;
}

export interface DiffLineDto {
  ln: number;
  kind: "eq" | "add" | "del" | "mod";
  left: string;
  right: string;
}

/** `sys.telemetry` (decision 0062). Disk rates are `null` without perf counters. */
export interface SysTelemetryDto {
  cpuPercent: number;
  cpuCount: number;
  memUsedBytes: number;
  memTotalBytes: number;
  memPercent: number;
  diskReadBps: number | null;
  diskWriteBps: number | null;
  netRxBps: number;
  netTxBps: number;
  sampleMs: number;
}

/** One row of `sys.processes`. */
export interface ProcessDto {
  pid: number;
  ppid: number;
  name: string;
  exePath?: string | null;
  exeDir?: string | null;
  threads: number;
  workingSetBytes: number;
  workingSetLabel: string;
  /** Commit charge (`PrivateUsage`); null when unavailable. */
  privateBytes?: number | null;
  /** Process start time (Unix ms); null when unknown. */
  startedMs?: number | null;
  createdTicks?: number;
  cpuPercent: number;
  accessible: boolean;
  critical: boolean;
}

/** `sys.kill_process { tree: true }` result. */
export interface KillTreeResultDto {
  pid: number;
  tree: true;
  killed: { pid: number; name: string }[];
  skipped: { pid: number; name: string; reason: string }[];
  failed: { pid: number; name: string }[];
}

/** `sys.elevation_status` (decision 0064). */
export interface ElevationStatusDto {
  elevated: boolean;
  workerAvailable: boolean;
  workerConnected: boolean;
  declined: boolean;
  workerPath?: string | null;
  lastError?: string | null;
}

export type DiskScanMethod = "ntfs-mft" | "fast-scan";

/** Node of the `sys.disk_scan_start` treemap tree. */
export interface DiskScanNodeDto {
  name: string;
  path: string;
  isDir: boolean;
  sizeBytes: number;
  sizeLabel: string;
  /** On-disk allocation (exact for MFT, cluster-rounded estimate otherwise). */
  allocatedBytes?: number;
  allocatedLabel?: string;
  files?: number;
  dirs?: number;
  hasChildren?: boolean;
  aggregate?: boolean;
  /** `null` when beyond the returned depth (re-scan to drill further). */
  children?: DiskScanNodeDto[] | null;
}

export interface DiskScanResultDto {
  scanId: string;
  root: string;
  totalBytes: number;
  files: number;
  dirs: number;
  deniedDirs: number;
  elapsedMs: number;
  cancelled: boolean;
  method?: DiskScanMethod;
  logicalBytes?: number;
  allocatedBytes?: number;
  allocatedEstimated?: boolean;
  totalFiles?: number;
  totalDirs?: number;
  skipped?: number;
  fallbackReason?: string | null;
  elevated?: boolean;
  fromCache?: boolean;
  volumeRoot?: string;
  /** Bridge stage timers in ms (ADR 0069); keys depend on the path taken. */
  timings?: DiskScanTimingsDto;
  tree: DiskScanNodeDto;
}

/** `sys.disk_scan_start` stage timers (ADR 0069). */
export interface DiskScanTimingsDto {
  cacheHit?: boolean;
  elevateMs?: number;
  openVolumeMs?: number;
  mftReadIoMs?: number;
  mftReadWaitMs?: number;
  mftDecodeCpuMs?: number;
  mftReadDecodeMs?: number;
  walkMs?: number;
  treeBuildMs?: number;
  scanMs?: number;
  replyMs?: number;
  ipcSerializeMs?: number;
  replyBytes?: number;
  workers?: number;
  mftBytes?: number;
  totalMs?: number;
}

export interface DiskScanProgressDto {
  scanId: string;
  files: number;
  dirs: number;
  bytes: number;
  elapsedMs: number;
  current: string;
  done?: boolean;
  method?: DiskScanMethod;
  allocatedBytes?: number;
  skipped?: number;
  recordsRead?: number;
  records?: number;
}

/** One indexed root reported by `search.index_status` (decision 0061). */
export interface SearchIndexVolumeDto {
  root: string;
  mode: "mft-usn" | "fast-scan";
  entries: number;
  lastScanMs: number;
  builtAt: number;
  deniedDirs: number;
  fallbackReason?: string | null;
  journalId?: number;
  nextUsn?: number;
  usnNote?: string | null;
}

/** `search.index_status` result and `search.index_status` push event. */
export interface SearchIndexStatusDto {
  state: "empty" | "indexing" | "ready";
  mode: "none" | "mft-usn" | "fast-scan" | "mixed";
  entries: number;
  lastScanMs: number;
  volumes: SearchIndexVolumeDto[];
  indexDir: string;
  building: boolean;
  progress?: { root: string; indexed: number; elapsedMs: number } | null;
  lastQueryMs?: number | null;
  lastQuerySource?: "index" | "walk" | null;
  lastError?: string | null;
  /** Background warm-up enabled (`OWL_SEARCH_AUTO_INDEX`). */
  autoIndex?: boolean;
  /** The running build is a low-priority warm-up. */
  warming?: boolean;
}

/** `search.index_progress` push event. */
export interface SearchIndexProgressDto {
  root: string;
  indexed: number;
  elapsedMs: number;
}

/** `search.progress` event (ADR 0066): throttled live counters of a running search / dupes task. */
export interface SearchProgressDto {
  taskId: string;
  /** `walk` (name walk), `content` (byte scan), `hash` (duplicate hashing). */
  phase: string;
  dirs: number;
  files: number;
  hits: number;
  /** Known number of candidates (index-backed content search, hashing), else null. */
  total?: number | null;
  /** Path being scanned when the event was sent. */
  current: string;
  elapsedMs: number;
  done: boolean;
}

/** `search.run` result; `source`/`elapsedMs` say whether the index answered. */
export interface SearchRunResult {
  hits: SearchHitDto[];
  truncated: boolean;
  taskId?: string;
  source?: "index" | "walk";
  indexMode?: string;
  elapsedMs?: number;
  /** Content search over index candidates: how many files were eligible. */
  candidates?: number | null;
  /** The bridge started warming this (unindexed) scope in the background. */
  warming?: boolean;
}

export interface SearchHitDto {
  name: string;
  path: string;
  dirPath: string;
  isDir: boolean;
  sizeBytes: number;
  sizeLabel: string;
  typeLabel: string;
  modified?: string;
  line?: string;
  group?: number;
}

export interface RemoteBookmarkDto {
  id: string;
  label: string;
  host: string;
  port: number;
  user: string;
  remotePath: string;
  keyPath: string;
  /** sftp | ftp | ftps | ftpes | webdav | webdavs | smb; absent = sftp.
   *  Bookmarks never carry a password (ADR 0063). */
  scheme?: string;
}

/** Remote connection parameters; `password` is session-only and never saved. */
export interface RemoteConnectParams {
  scheme: string;
  host: string;
  port: number;
  user: string;
  remotePath: string;
  keyPath?: string;
  password?: string;
}

export interface TailcatShareDto {
  id: number;
  address: string;
  dir: string;
  readWrite: boolean;
  running?: boolean;
  /** Saved key: the same address on every Start (until "New address"). */
  stable?: boolean;
  /** Client nodekeys allowed to connect; empty = anyone with the address. */
  allow?: string[];
  /** DERP relay region baked into the share's key. */
  region?: TailcatRegionDto | null;
  /** Unix seconds. */
  startedAt?: number;
}

export interface TailcatRegionDto {
  code: string;
  name: string;
}

/** Path of a tailcat forward, from its magicsock log (ADR 0063 addendum). */
export interface TailcatTransportDto {
  kind: "direct" | "derp" | "unknown";
  region: TailcatRegionDto | null;
  /** Direct UDP path, when there is one. */
  path: string | null;
  /** The "direct" path is in the TUN fake-IP range: it goes through a proxy. */
  proxied?: boolean;
}

/** Read-only network hints (the app never reads or writes proxy configuration). */
export interface TailcatDiagnosticsDto {
  /** Proxy environment variable names set for the app (removed for tailcat). */
  proxyEnv: string[];
  /** An up adapter in 198.18.0.0/15: traffic appears to go through a TUN proxy. */
  tunProxy: boolean;
}

export interface TailcatPeerDto {
  id: number;
  port: number;
  url: string;
  running?: boolean;
  transport?: TailcatTransportDto;
  /** Time until the peer's SSH banner (a cold DERP dial: 13–21 s). */
  dialMs?: number;
  startedAt?: number;
}

/** Share preflight: a root holding the app's keys is refused; key-like files warn. */
export interface TailcatShareCheckDto {
  blocked: string | null;
  keyFiles: string[];
  truncated: boolean;
}

export interface TailcatStatusDto {
  available: boolean;
  path: string | null;
  searched: string[];
  sessions: { shares: TailcatShareDto[]; peers: TailcatPeerDto[] };
  /** With a `dir` param: that folder has a saved stable-address key. */
  stableKey?: boolean;
  /** Relay region nearest this PC (from its time zone). */
  suggestedRegion?: string;
  diagnostics?: TailcatDiagnosticsDto;
}

// --- OwlPeer (ADR 0079) ---

export interface PeerAuthorizedDto {
  pub: string;
  name: string;
  /** Unix seconds. */
  addedAt: number;
}

export type PeerRelayState =
  | "off"
  | "standby"
  | "connecting"
  | "online"
  /** Same relay room as the online endpoint: reachable without a second registration. */
  | "shared"
  | "unreachable"
  /** The relay needs this PC's token (missing or rejected); no retry until it changes. */
  | "tokenRequired"
  /** Host summary only: no relay configured on this PC. */
  | "notConfigured"
  | "error";

/** A relay this PC uses. The token is local: never in an offer. */
export interface PeerRelayEntry {
  url: string;
  token: string;
}

/** One configured relay endpoint (failover order). */
export interface PeerRelayEndpointDto {
  url: string;
  state: PeerRelayState;
  error: string | null;
  lastError: string | null;
  lastErrorAt: number | null;
  onlineSince: number | null;
  /** `host:port (source)` when tunnelled through an HTTP proxy. */
  viaProxy: string | null;
  failures: number;
  /** Clients that can reach this URL reach the host (online or shared). */
  reachable?: boolean;
  /** For "shared": the endpoint whose registration this one reaches. */
  sharedWith?: string | null;
  checkedAt?: number | null;
}

/** Windows Firewall verdict for the direct listener. */
export type PeerFirewallState = "allowed" | "blocked" | "unknown";

export interface PeerRelayProbeDto {
  url: string;
  ok: boolean;
  stage: string;
  error: string | null;
  ms: number;
  viaProxy?: string | null;
  unreachable?: boolean;
  /** blocked = this network cannot reach it; notRelay = answers, but no relay deployed there. */
  verdict?:
    | "reachable"
    | "blocked"
    | "notRelay"
    | "tokenRequired"
    | "tokenRejected"
    | "notConfigured"
    | "error";
  hasToken?: boolean;
}

export interface PeerHostStatusDto {
  running: boolean;
  hostId: string;
  publicKey: string;
  name: string;
  port: number | null;
  /** `ip:port` endpoints. */
  directAddrs: string[];
  /** Endpoint in use (or the first configured). */
  relayUrl: string;
  relayUrls?: string[];
  relayEnabled: boolean;
  relayState: PeerRelayState;
  /** Current problem when not online. */
  relayError: string | null;
  /** Most recent failure, kept after recovery. */
  relayLastError?: string | null;
  relayLastErrorAt?: number | null;
  relays?: PeerRelayEndpointDto[];
  relayProxy?: { enabled: boolean; system: string | null; env: string | null; pac: string | null };
  firewall?: PeerFirewallState;
  firewallDetail?: string;
  firewallChecking?: boolean;
  firewallProgram?: string;
  autoStart: boolean;
  shareRoot: string | null;
  authorized: PeerAuthorizedDto[];
  activeSessions: number;
}

export interface PeerOfferDto {
  uri: string;
  pairCode?: string;
  expiresAt: number;
}

export type PeerLinkStatus = "direct" | "relay" | "offline";

export interface PeerPairedHostDto {
  hostId: string;
  name: string;
  pub: string;
  direct: string[];
  relay: string;
  relays?: string[];
  addedAt: number;
  status: PeerLinkStatus;
  via: string | null;
  lastError: string | null;
}

export interface PeerHostStartParams {
  port?: number;
  relayUrl?: string;
  relayUrls?: string[];
  relays?: PeerRelayEntry[];
  useSystemProxy?: boolean;
  relay?: boolean;
  shareRoot?: string | null;
}

export interface TaskUpdateDto {
  id: string;
  title: string;
  detail: string;
  progress: number;
  speed: string;
  eta: string;
  status: "running" | "paused" | "done" | "cancelled" | "failed";
}

export interface WatchChangedEvent {
  paneId: string;
  path: string;
  revision: number;
}

export interface ShellOutputEvent {
  runId: string;
  stream: "stdout" | "stderr";
  line: string;
}

export interface DependencyStatusDto {
  id: string;
  name: string;
  purpose: string;
  available: boolean;
  resolvedPath?: string;
  version?: string;
  hint: string;
}

export interface YaziMgrConfigDto {
  showHidden: boolean;
  sortDirFirst: boolean;
  sortBy: string;
  sortReverse: boolean;
  linemode: string;
}

export interface LegacyImportSummaryDto {
  found: boolean;
  sourceDir?: string | null;
  alreadyImported: boolean;
  hasAppSettings: boolean;
  hasSession: boolean;
  hasYaziToml: boolean;
  hasKeymapToml: boolean;
  hasSearches: boolean;
  importedTabs: number;
  importedPlaces: number;
  importedFileGroups: number;
  importedAppGroups: number;
  importedMenuItems: number;
  importedSearches: number;
  language?: string | null;
}

export interface LegacyImportPayloadDto {
  summary: LegacyImportSummaryDto;
  settings: Record<string, any> | null;
  session: Record<string, any> | null;
  yaziMgr?: YaziMgrConfigDto | null;
  searches: { q: string; mode?: number; scope?: string; ts?: number }[];
}

export interface BridgePingResult {
  version: string;
  appVersion?: string;
  pid: number;
  arch?: string;
  os?: string;
  staBroker?: string;
  systemColorMode?: "dark" | "light";
  cwd?: string;
  home?: string;
  configDir: string;
  yaziTomlPath?: string;
  keymapPath?: string;
}

export function dtoToFsEntry(d: BackendFsEntryDto): FsEntry {
  const validCats: ExtCategory[] = [
    "folder",
    "app",
    "sys",
    "link",
    "code",
    "script",
    "doc",
    "sheet",
    "slide",
    "text",
    "data",
    "pdf",
    "image",
    "design",
    "video",
    "audio",
    "archive",
    "disc",
    "font",
    "other",
  ];
  const extCategory: ExtCategory = validCats.includes(d.extCategory as ExtCategory)
    ? (d.extCategory as ExtCategory)
    : "other";
  return {
    id: d.id,
    name: d.name,
    kind: d.kind,
    sizeBytes: d.sizeBytes,
    sizeLabel: d.sizeLabel,
    modified: d.modified,
    modifiedOrder: d.modifiedOrder,
    created: d.created,
    createdOrder: d.createdOrder,
    ext: d.ext,
    attributes: d.attributes,
    type: d.typeLabel,
    extCategory,
    tag: d.tag,
    hidden: d.hidden,
    targetPath: d.targetPath,
    originalPath: d.originalPath,
    deletedAt: d.deletedAt,
    binPath: d.binPath,
    permissions: d.permissions,
    snippet: d.snippet,
    dims: d.dims,
    isSymlink: d.isSymlink,
  };
}

interface PendingCall {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
}

type EventHandler = (data: any) => void;

function fileUrlToWinPath(urlStr: string): string | null {
  try {
    if (!urlStr.startsWith("file://")) return null;
    let p = decodeURIComponent(urlStr.replace(/^file:\/\//, ""));
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return p.replace(/\//g, "\\");
  } catch {
    return null;
  }
}

function appDirFromMeta(): string | null {
  try {
    const u = import.meta?.url;
    if (!u) return null;
    const full = fileUrlToWinPath(u);
    if (!full) return null;
    // src/backend.ts -> parent is src -> parent is app-nsh (or bundle root)
    const parts = full.split("\\");
    parts.pop(); // filename
    if (parts[parts.length - 1]?.toLowerCase() === "src") {
      parts.pop();
    }
    return parts.join("\\");
  } catch {
    return null;
  }
}

export function candidateBridgePaths(execPathOverride?: string): string[] {
  const out: string[] = [];
  try {
    const envPath = process.env?.OWL_BRIDGE_PATH;
    if (envPath) out.push(envPath);
  } catch {}

  try {
    const rawExec =
      execPathOverride ??
      (typeof process !== "undefined"
        ? (process as { execPath?: unknown })?.execPath
        : undefined);
    if (rawExec && typeof rawExec === "string") {
      const normExec = rawExec.replace(/\//g, "\\");
      const execDir = normExec.replace(/\\[^\\]+$/, "");
      if (execDir && execDir !== normExec) {
        out.push(`${execDir}\\owl-bridge.exe`);
        out.push(`${execDir}\\bin\\owl-bridge.exe`);
      }
    }
  } catch {}

  const appDir = appDirFromMeta();
  if (appDir) {
    out.push(`${appDir}\\owl-bridge.exe`);
    out.push(`${appDir}\\bin\\owl-bridge.exe`);
    out.push(`${appDir}\\assets\\bin\\owl-bridge.exe`);
    const parent = appDir.replace(/\\[^\\]+$/, "");
    if (parent && parent !== appDir) {
      out.push(`${parent}\\target\\release\\owl-bridge.exe`);
      out.push(`${parent}\\target\\debug\\owl-bridge.exe`);
    }
  }
  out.push("owl-bridge.exe");
  return [...new Set(out)];
}

export function candidateIconPaths(): string[] {
  const out: string[] = [];
  const appDir = appDirFromMeta();
  if (appDir) {
    out.push(`${appDir}\\assets\\owl-logo.ico`);
    out.push(`${appDir}\\owl-logo.ico`);
  }
  return [...new Set(out)];
}

/**
 * In-process `owl-native` transport (single-exe build): the same newline-free JSON protocol the
 * `owl-bridge.exe` subprocess speaks on stdin/stdout, without a process.
 * - `start(onLine)` begins delivering response (`{"id","ok","result"|"error"}`) and event
 *   (`{"event","data"}`) lines to `onLine`; `false` means the native side is unavailable.
 * - `send(requestJson)` takes one request line `{"id","method","params"}`; `false` means rejected.
 * - `shutdown()` stops delivery and releases the native bridge.
 */
export interface NativeInProcessBridge {
  start(onLine: (line: string) => void): boolean;
  send(requestJson: string): boolean;
  shutdown?(): void;
}

/** Synthetic bridge path reported while the in-process transport is live. */
export const IN_PROCESS_BRIDGE_PATH = "in-process://owl-native";

function isNativeBridge(v: unknown): v is NativeInProcessBridge {
  return (
    !!v &&
    (typeof v === "object" || typeof v === "function") &&
    typeof (v as NativeInProcessBridge).start === "function" &&
    typeof (v as NativeInProcessBridge).send === "function"
  );
}

/**
 * Finds the in-process bridge the `owl-native` module installs on `globalThis.__owlNative`,
 * either as its `OwlNativeBridge` export or as the methods directly. `null` when absent,
 * malformed, or when reading it throws.
 */
export function resolveInProcessBridge(source?: unknown): NativeInProcessBridge | null {
  try {
    const mod =
      arguments.length > 0
        ? source
        : (globalThis as { __owlNative?: unknown }).__owlNative;
    if (!mod) return null;
    const nested = (mod as { OwlNativeBridge?: unknown }).OwlNativeBridge;
    if (isNativeBridge(nested)) return nested;
    if (isNativeBridge(mod)) return mod;
    return null;
  } catch {
    return null;
  }
}

/** Test / host hooks for `OwlBackendClient` (production uses the defaults). */
export interface OwlBackendClientOptions {
  /** Supplies the in-process bridge (default: `resolveInProcessBridge()`). */
  inProcessBridge?: () => NativeInProcessBridge | null;
  /** Skip the platform / `OWL_MOCK` / `NSH_TEST` / `dataDir` gates (unit tests only). */
  bypassHostChecks?: boolean;
  /** Fall back to spawning `owl-bridge.exe` candidates (default `true`). */
  allowSpawn?: boolean;
  /** `bridge.ping` deadline per transport attempt, ms (default 2000). */
  pingTimeoutMs?: number;
}

export class OwlBackendClient {
  private child: ChildProcess | null = null;
  private nativeBridge: NativeInProcessBridge | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private listeners = new Map<string, Set<EventHandler>>();
  private connected = false;
  private initAttempted = false;
  private mockOnly = false;
  private bridgePath = "";
  private readonly opts: OwlBackendClientOptions;

  constructor(opts: OwlBackendClientOptions = {}) {
    this.opts = opts;
  }

  isLive(): boolean {
    return (
      this.connected &&
      (this.child !== null || this.nativeBridge !== null) &&
      !this.mockOnly
    );
  }

  /** `"in-process"` (owl-native), `"subprocess"` (owl-bridge.exe) or `"mock"`. */
  transport(): "in-process" | "subprocess" | "mock" {
    if (!this.isLive()) return "mock";
    return this.nativeBridge ? "in-process" : "subprocess";
  }

  isMockMode(): boolean {
    return !this.isLive();
  }

  resolvedPath(): string {
    return this.bridgePath;
  }

  on(event: string, handler: EventHandler): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  /**
   * Shared protocol line handler for both transports (subprocess stdout and in-process
   * `onLine`): `{"event","data"}` lines go to listeners, `{"id","ok",...}` lines settle calls.
   * Blank, malformed and unknown-id lines are ignored.
   */
  private handleBridgeLine(line: string) {
    const trimmed = typeof line === "string" ? line.trim() : "";
    if (!trimmed) return;
    let msg: any;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    if (typeof msg.event === "string") {
      this.dispatchEvent(msg.event, msg.data);
      return;
    }
    if (typeof msg.id === "number") {
      const call = this.pending.get(msg.id);
      if (!call) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        call.resolve(msg.result);
      } else {
        call.reject(new Error(msg.error ?? "Backend error"));
      }
    }
  }

  private rejectAllPending(reason: string) {
    for (const [, p] of this.pending) {
      p.reject(new Error(reason));
    }
    this.pending.clear();
  }

  /** Writes one request line on the live transport; throws when there is none or it refuses. */
  private sendRaw(line: string) {
    if (this.nativeBridge) {
      if (!this.nativeBridge.send(line)) {
        throw new Error("owl-native rejected request");
      }
      return;
    }
    if (this.child) {
      this.child.write(`${line}\n`);
      return;
    }
    throw new Error("owl-bridge not connected");
  }

  private pingWithDeadline(): Promise<unknown> {
    const ms = this.opts.pingTimeoutMs ?? 2000;
    let timer: number | undefined;
    return Promise.race([
      this.rawCall("bridge.ping", {}),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("bridge ping timeout")), ms);
      }),
    ]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
  }

  /** Starts the in-process owl-native bridge and verifies it with `bridge.ping`. */
  private async tryInProcess(): Promise<boolean> {
    let native: NativeInProcessBridge | null = null;
    try {
      native = (this.opts.inProcessBridge ?? resolveInProcessBridge)();
    } catch (e) {
      console.warn("[owl-native] lookup threw:", String(e));
      return false;
    }
    if (!native) return false;
    try {
      if (native.start((line) => this.handleBridgeLine(line)) !== true) {
        console.warn("[owl-native] start() declined; trying owl-bridge.exe");
        return false;
      }
    } catch (e) {
      console.warn("[owl-native] start() threw:", String(e));
      return false;
    }
    this.nativeBridge = native;
    try {
      await this.pingWithDeadline();
      return true;
    } catch (e) {
      console.warn("[owl-native] ping failed:", String(e));
      this.nativeBridge = null;
      this.rejectAllPending("owl-native unavailable");
      try {
        native.shutdown?.();
      } catch {}
      return false;
    }
  }

  private dispatchEvent(event: string, data: any) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const h of set) {
      try {
        h(data);
      } catch {}
    }
  }

  /**
   * Host gates: Windows only, not `OWL_MOCK` / `NSH_TEST`, and a real `dataDir` (null headless).
   * `true` means a live backend may come up, so startup may wait for it.
   */
  hostAllowsBridge(): boolean {
    try {
      if (process.platform !== "windows") {
        console.warn("[owl-bridge] mock mode: platform=", process.platform);
        return false;
      }
      const env = process.env ?? {};
      if (env.OWL_MOCK === "1" || env.NSH_TEST === "1") return false;
      // In `nsh test` headless harness, `process.dataDir` is null.
      if (!process.dataDir) return false;
      return true;
    } catch (e) {
      console.warn("[owl-bridge] init check threw:", String(e));
      return false;
    }
  }

  /**
   * Connects the in-process owl-native bridge, else starts `owl-bridge.exe`; verifies with `bridge.ping`.
   * Returns `true` when real Rust backend is online, `false` in headless/mock mode.
   */
  async connect(): Promise<boolean> {
    if (this.connected) return true;
    if (this.initAttempted) return false;
    this.initAttempted = true;

    if (!this.opts.bypassHostChecks && !this.hostAllowsBridge()) {
      this.mockOnly = true;
      return false;
    }

    // Single-exe build: the in-process owl-native bridge, before any subprocess.
    if (await this.tryInProcess()) {
      this.bridgePath = IN_PROCESS_BRIDGE_PATH;
      this.connected = true;
      console.log("[owl-bridge] connected:", IN_PROCESS_BRIDGE_PATH);
      return true;
    }
    if (this.opts.allowSpawn === false) {
      this.mockOnly = true;
      return false;
    }

    const candidates = candidateBridgePaths();
    console.log("[owl-bridge] dataDir=", process.dataDir, "trying candidates:", candidates.join(" | "));
    for (const candidate of candidates) {
      const ok = await this.trySpawn(candidate);
      if (ok) {
        this.bridgePath = candidate;
        this.connected = true;
        console.log("[owl-bridge] connected:", candidate);
        return true;
      }
    }

    console.warn("[owl-bridge] all candidates failed, falling back to mock mode");
    this.mockOnly = true;
    return false;
  }

  private async trySpawn(exePath: string): Promise<boolean> {
    let proc: ChildProcess | null = null;
    try {
      proc = process.spawn(exePath, [], {
        stdin: "pipe",
        lines: true,
      });
    } catch (e: any) {
      console.warn("[owl-bridge] spawn failed for", exePath, "->", e?.code ?? "", String(e));
      return false;
    }

    this.child = proc;
    proc.on("stdout", (line: string) => this.handleBridgeLine(line));

    proc.on("exit", () => {
      if (this.child === proc) {
        this.child = null;
        this.connected = false;
        this.rejectAllPending("owl-bridge exited");
      }
    });

    try {
      await this.pingWithDeadline();
      return true;
    } catch {
      try {
        proc.kill();
      } catch {}
      if (this.child === proc) this.child = null;
      return false;
    }
  }

  private rawCall<T = any>(method: string, params: Record<string, any>): Promise<T> {
    if (!this.child && !this.nativeBridge) {
      return Promise.reject(new Error("owl-bridge not connected"));
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params });
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.sendRaw(payload);
      } catch (e) {
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  async call<T = any>(method: string, params: Record<string, any> = {}): Promise<T> {
    if (!this.connected) {
      throw new Error("owl-bridge offline");
    }
    return this.rawCall<T>(method, params);
  }

  shutdown() {
    if (this.nativeBridge) {
      const native = this.nativeBridge;
      this.nativeBridge = null;
      try {
        native.shutdown?.();
      } catch {}
    }
    if (this.child) {
      try {
        this.child.end();
        this.child.kill();
      } catch {}
      this.child = null;
    }
    this.connected = false;
    this.rejectAllPending("owl-bridge shut down");
  }

  // --- Typed Convenience Methods ---

  ping() {
    return this.call<BridgePingResult>("bridge.ping");
  }

  checkDeps() {
    return this.call<{ items: DependencyStatusDto[] }>("deps.check");
  }

  getIcon(path: string, isDir: boolean, size = 64) {
    return this.call<{ uri: string | null; accent?: string | null }>(
      "icon.get",
      { path, isDir, size },
    );
  }

  getIconsBatch(items: { key: string; path: string; isDir: boolean; size?: number }[]) {
    return this.call<{
      icons: Record<string, string>;
      accents?: Record<string, string>;
    }>("icon.batch", { items });
  }

  dirSize(paths: string[], scope: "folder" | "selection" = "folder") {
    return this.call<{
      bytes: number;
      files: number;
      truncated: boolean;
      cancelled: boolean;
    }>("fs.dirSize", { paths, scope });
  }

  getSystemTheme() {
    return this.call<{ mode: "dark" | "light" }>("system.theme", {});
  }

  openConfigDir() {
    return this.call<{ opened: boolean; path: string }>("config.openDir");
  }

  /** Portable vs per-user data layout and the one-time migration offer (ADR 0078). */
  dataLayout() {
    return this.call<DataLayoutDto>("data.layout");
  }

  /** Copy-first migration of per-user data into portable `Data\` (bridge-side writes). */
  migrateData(includeCaches: boolean) {
    return this.call<DataMigrationReportDto>("data.migrate", { includeCaches });
  }

  /** Never offer the migration again (Settings can still run it). */
  dismissDataMigration() {
    return this.call<{ ok: boolean }>("data.dismissMigration");
  }

  openKeymap(reveal = false) {
    return this.call<{ opened: boolean; path: string }>("config.openKeymap", {
      reveal,
    });
  }

  loadYaziMgrConfig() {
    return this.call<YaziMgrConfigDto>("config.yazi.load");
  }

  saveYaziMgrConfig(cfg: YaziMgrConfigDto) {
    return this.call<{ saved: boolean; path: string }>("config.yazi.save", cfg);
  }

  importLegacyConfig(path?: string, force = false) {
    return this.call<LegacyImportPayloadDto>("config.importLegacy", {
      path,
      force,
    });
  }

  listDrives() {
    return this.call<DriveItem[]>("fs.drives");
  }

  listPlaces() {
    return this.call<PlaceItem[]>("fs.places");
  }

  listDir(path: string, keyPath?: string) {
    return this.call<ListDirResult>("fs.list", { path, keyPath });
  }

  listSubdirs(path: string) {
    return this.call<{ items: { name: string; path: string }[] }>("fs.subdirs", {
      path,
    });
  }

  watchPane(paneId: string, path: string) {
    return this.call("fs.watch", { paneId, path });
  }

  checkConflicts(sources: string[], destDir: string) {
    return this.call<ConflictItemDto[]>("ops.checkConflicts", {
      sources,
      destDir,
    });
  }

  copyItems(
    sources: string[],
    destDir: string,
    conflictPolicy: "rename" | "replace" | "skip" = "rename",
  ) {
    return this.call<{
      taskId: number;
      count: number;
      canUndo: boolean;
      canRedo: boolean;
    }>("ops.copy", { sources, destDir, conflictPolicy });
  }

  moveItems(
    sources: string[],
    destDir: string,
    conflictPolicy: "rename" | "replace" | "skip" = "rename",
  ) {
    return this.call<{
      taskId: number;
      count: number;
      canUndo: boolean;
      canRedo: boolean;
    }>("ops.move", { sources, destDir, conflictPolicy });
  }

  renameItem(source: string, newName: string) {
    return this.call<{ taskId: number; canUndo: boolean; canRedo: boolean }>(
      "ops.rename",
      { source, newName },
    );
  }

  bulkRename(pairs: { source: string; newName: string }[]) {
    return this.call<{ renamed: number; canUndo: boolean; canRedo: boolean }>(
      "ops.bulkRename",
      { pairs },
    );
  }

  deleteItems(sources: string[], permanent: boolean, confirmed: boolean) {
    return this.call<{ taskId: number; count: number; permanent: boolean }>(
      "ops.delete",
      { sources, permanent, confirmed },
    );
  }

  createItems(dirPath: string, names: string[], isFolder: boolean) {
    return this.call<{ created: string[]; canUndo: boolean; canRedo: boolean }>(
      "ops.create",
      { dirPath, names, isFolder },
    );
  }

  createLink(
    source: string,
    destDir: string,
    linkName: string,
    kind: "symlink" | "hardlink" | "relative",
  ) {
    return this.call<{ taskId: number; canUndo: boolean; canRedo: boolean }>(
      "ops.link",
      { source, destDir, linkName, kind },
    );
  }

  undo() {
    return this.call<{ message: string; canUndo: boolean; canRedo: boolean }>(
      "ops.undo",
    );
  }

  redo() {
    return this.call<{ message: string; canUndo: boolean; canRedo: boolean }>(
      "ops.redo",
    );
  }

  cancelTask(taskId: string) {
    return this.call<{ cancelled: boolean }>("task.cancel", { taskId });
  }

  restoreTrash(binPaths: string[]) {
    return this.call<{ restored: number }>("trash.restore", { binPaths });
  }

  purgeTrash(binPaths: string[]) {
    return this.call<{ taskId: number; purged: number }>("trash.purge", {
      binPaths,
      confirmed: true,
    });
  }

  emptyTrash() {
    return this.call<{ emptied: boolean }>("trash.empty", { confirmed: true });
  }

  packArchive(sources: string[], outputPath: string, format: string) {
    return this.call<{ packed: number; outputPath: string }>("archive.pack", {
      sources,
      outputPath,
      format,
    });
  }

  extractArchive(archivePath: string, destDir: string) {
    return this.call<{ extracted: number; destDir: string }>("archive.extract", {
      archivePath,
      destDir,
    });
  }

  readPreview(path: string, limitKb = 256, includeFullText = false) {
    return this.call<PreviewResult>("preview.read", {
      path,
      limitKb,
      includeFullText,
    });
  }

  saveFile(path: string, content: string) {
    return this.call<{ saved: boolean; bytes: number }>("preview.save", {
      path,
      content,
    });
  }

  shellOpen(path: string) {
    return this.call("shell.open", { path });
  }

  shellRunAdmin(path: string) {
    return this.call("shell.run_admin", { path });
  }

  shellReveal(path: string) {
    return this.call("shell.reveal", { path });
  }

  shellProperties(path: string) {
    return this.call("shell.properties", { path });
  }

  shellContextMenu(path: string, background = false) {
    return this.call("shell.contextMenu", { path, background });
  }

  shellNewTemplates() {
    return this.call<NewTemplateDto[]>("shell.newTemplates", {});
  }

  createFromTemplate(dirPath: string, ext: string, name?: string) {
    return this.call<CreateFromTemplateResult>("ops.createFromTemplate", {
      dirPath,
      ext,
      name,
    });
  }

  checkUpdate() {
    return this.call<UpdateCheckDto>("update.check", {});
  }

  applyUpdate() {
    return this.call<UpdateApplyDto>("update.apply", {});
  }

  openWithList(path: string) {
    return this.call<OpenWithAppDto[]>("shell.openWithList", { path });
  }

  openWithInvoke(
    path: string,
    invokeName: string,
    systemDialog = false,
    progId?: string,
    makeDefault = false,
  ) {
    return this.call("shell.openWithInvoke", {
      path,
      invokeName,
      systemDialog,
      progId,
      makeDefault,
    });
  }

  openTerminal(dir: string, kind: "powershell" | "terminal" = "powershell") {
    return this.call("shell.openTerminal", { dir, kind });
  }

  /** Lock-aware eject (ADR 0075 §7): an in-use volume returns its lockers instead. */
  ejectDrive(path: string) {
    return this.call<EjectOutcomeDto>("shell.ejectDrive", { path });
  }

  driveLockers(path: string) {
    return this.call<LockReportDto>("drive.lockers", { path });
  }

  /** Graceful close (Restart Manager); `force` ends processes and needs `confirmed`. */
  releaseDriveLockers(pids: number[], force: boolean, confirmed: boolean) {
    return this.call<{ closed: number[]; failed: [number, string][] }>("drive.releaseLockers", {
      pids,
      force,
      confirmed,
    });
  }

  /** CF_HDROP + `Preferred DropEffect` (Cut = move); resolves the clipboard sequence after the write (ADR 0076). */
  setClipboardFiles(paths: string[], effect: "copy" | "move" = "copy") {
    return this.call<{ ok: boolean; sequence?: number }>("clipboard.setFiles", { paths, effect });
  }

  /** System clipboard snapshot: sequence number, CF_HDROP paths, drop effect and virtual files. */
  clipboardInfo() {
    return this.call<ClipboardInfoDto>("clipboard.info");
  }

  /** Stage virtual clipboard files (FileGroupDescriptorW/FileContents) in the bridge's temp area. */
  materializeVirtualClipboard() {
    return this.call<MaterializeReportDto>("clipboard.materializeVirtual");
  }

  /** Hand a drag that left the window to Windows (`DoDragDrop`, COPY|LINK only) on the OLE STA broker. */
  dragOut(paths: string[]) {
    return this.call<DragOutOutcomeDto>("dnd.dragOut", { paths });
  }

  getClipboardFiles() {
    return this.call<{ paths: string[] }>("clipboard.getFiles");
  }

  setClipboardText(text: string) {
    return this.call("clipboard.setText", { text });
  }

  /** Native "Choose Folder" dialog; `path` is absolute, null on Cancel. */
  shellPickFolder(initial?: string, title?: string) {
    return this.call<{ path: string | null }>("shell.pickFolder", { initial, title });
  }

  /**
   * Arms the one-shot startup transition guard (ADR 0073): the window's
   * startup maximize runs without DWM's second (maximize) animation. Only
   * meaningful in-process, where the bridge shares the window's process.
   */
  armStartupWindowGuard() {
    return this.call<{ status: string }>("window.armStartupGuard", {});
  }

  applyWindowIcon(icoPath: string, titleContains = "OwlCommander") {
    return this.call<{ matched: number }>("window.applyIcon", {
      icoPath,
      titleContains,
    });
  }

  /** Whether the OS pointer currently sits over another application's window above us. */
  cursorOverOtherWindow() {
    return this.call<{ overOther: boolean }>("window.cursorOverOther", {});
  }

  testRemote(params: RemoteConnectParams) {
    return this.call<{ message: string; url: string }>("remote.test", params);
  }

  /** Stores the password in the bridge's in-memory session store and
   *  returns the URL to open (UNC for SMB). */
  remoteConnect(params: RemoteConnectParams) {
    return this.call<{ url: string; scheme: string }>("remote.connect", params);
  }

  remoteDisconnect(url: string) {
    return this.call<{ disconnected: boolean; forgotPassword: boolean }>(
      "remote.disconnect",
      { url },
    );
  }

  tailcatStatus(dir?: string) {
    return this.call<TailcatStatusDto>("tailcat.status", dir ? { dir } : {});
  }

  /** Read-only unless `readWrite`; `allow` = client nodekeys (empty = anyone with the address). */
  /** `region`: nyc|sfo|fra|tok, or "auto" (tailcat's own pick) — for a new key only. */
  tailcatShareStart(
    dir: string,
    readWrite: boolean,
    stable = false,
    allow: string[] = [],
    region = "auto",
  ) {
    return this.call<TailcatShareDto>("tailcat.share_start", {
      dir,
      readWrite,
      stable,
      allow,
      region,
    });
  }

  tailcatShareCheck(dir: string) {
    return this.call<TailcatShareCheckDto>("tailcat.share_check", { dir });
  }

  /** This PC's tailcat client key (public part), created on first use. */
  tailcatClientKey() {
    return this.call<{ publicKey: string }>("tailcat.client_key");
  }

  /** Forget `dir`'s saved stable-address key (refused while that share runs). */
  tailcatShareNewAddress(dir: string) {
    return this.call<{ rotated: boolean }>("tailcat.share_new_address", { dir });
  }

  tailcatShareStop(id: number) {
    return this.call<{ stopped: boolean }>("tailcat.share_stop", { id });
  }

  tailcatConnect(address: string) {
    return this.call<TailcatPeerDto>("tailcat.connect", { address });
  }

  tailcatDisconnect(id: number) {
    return this.call<{ disconnected: boolean }>("tailcat.disconnect", { id });
  }

  peerHostStatus() {
    return this.call<PeerHostStatusDto>("peer.host.status");
  }

  peerHostStart(params: PeerHostStartParams = {}) {
    return this.call<PeerHostStatusDto>("peer.host.start", params);
  }

  peerHostStop() {
    return this.call<PeerHostStatusDto>("peer.host.stop");
  }

  peerHostOffer(name?: string) {
    return this.call<PeerOfferDto>("peer.host.offer", name ? { name } : {});
  }

  peerHostRevoke(pub: string) {
    return this.call<{ revoked: boolean }>("peer.host.revoke", { pub });
  }

  peerHostAutostart(enabled: boolean) {
    return this.call<{ autoStart: boolean }>("peer.host.autostart", { enabled });
  }

  peerFirewallCheck() {
    return this.call<PeerHostStatusDto>("peer.firewall.check");
  }

  /** Shows the UAC prompt; only from an explicit click. */
  peerFirewallAllow() {
    return this.call<PeerHostStatusDto>("peer.firewall.allow");
  }

  peerRelayProbe(
    params: { hostId?: string; relayUrl?: string; relayUrls?: string[]; relays?: PeerRelayEntry[] } = {},
  ) {
    return this.call<{ results: PeerRelayProbeDto[] }>("peer.relay.probe", params);
  }

  peerRelayConfig(params: {
    useSystemProxy?: boolean;
    relayUrl?: string;
    relayUrls?: string[];
    relays?: PeerRelayEntry[];
  }) {
    return this.call<{
      relayUrls: string[];
      relays: { url: string; hasToken: boolean }[];
      useSystemProxy: boolean;
    }>(
      "peer.relay.config",
      params,
    );
  }

  peerPairedList() {
    return this.call<PeerPairedHostDto[]>("peer.paired.list");
  }

  peerPair(offer: string) {
    return this.call<PeerPairedHostDto>("peer.paired.pair", { offer });
  }

  peerConnect(hostId: string) {
    return this.call<PeerPairedHostDto & { url: string }>("peer.paired.connect", {
      hostId,
    });
  }

  peerDisconnect(hostId: string) {
    return this.call<{ disconnected: boolean }>("peer.paired.disconnect", { hostId });
  }

  peerRemove(hostId: string) {
    return this.call<{ removed: boolean }>("peer.paired.remove", { hostId });
  }

  peerRename(hostId: string, name: string) {
    return this.call<PeerPairedHostDto>("peer.paired.rename", { hostId, name });
  }

  listRemoteBookmarks() {
    return this.call<RemoteBookmarkDto[]>("remote.bookmarks.list");
  }

  saveRemoteBookmarks(bookmarks: RemoteBookmarkDto[]) {
    return this.call<{ saved: number }>("remote.bookmarks.save", { bookmarks });
  }

  computeChecksums(paths: string[], algo: string, writeManifestDir?: string) {
    return this.call<{ rows: ChecksumRowDto[]; manifestPath?: string }>(
      "checksums.compute",
      { paths, algo, writeManifestDir },
    );
  }

  verifyChecksums(manifestPath: string, algo?: string) {
    return this.call<{ rows: ChecksumRowDto[] }>("checksums.verify", {
      manifestPath,
      algo,
    });
  }

  syncCompare(leftDir: string, rightDir: string) {
    return this.call<{ rows: SyncRowDto[] }>("sync.compare", {
      leftDir,
      rightDir,
    });
  }

  syncExecute(actions: { source: string; destDir: string }[]) {
    return this.call<{ synced: number }>("sync.execute", { actions });
  }

  diffFiles(leftPath: string, rightPath: string) {
    return this.call<{ lines: DiffLineDto[] }>("diff.compare", {
      leftPath,
      rightPath,
    });
  }

  splitFile(sourcePath: string, partSizeBytes: number) {
    return this.call<{ parts: string[] }>("split.split", {
      sourcePath,
      partSizeBytes,
    });
  }

  combineFiles(firstPartPath: string) {
    return this.call<{ outputPath: string; partsCount: number; crcOk: boolean }>(
      "split.combine",
      { firstPartPath },
    );
  }

  runSearch(params: {
    root?: string;
    roots?: string[];
    query: string;
    searchContent?: boolean;
    useRegex?: boolean;
    caseSensitive?: boolean;
    extensions?: string[];
    minSizeBytes?: number;
    maxSizeBytes?: number;
    modifiedWithinDays?: number;
    maxHits?: number;
    taskId?: string;
    /** Default `true`: answer from the name index when it covers every root. */
    useIndex?: boolean;
  }) {
    return this.call<SearchRunResult>("search.run", params);
  }

  /** CPU / RAM / disk / network rates since the previous call. */
  sysTelemetry() {
    return this.call<SysTelemetryDto>("sys.telemetry", {});
  }

  sysProcesses() {
    return this.call<{
      processes: ProcessDto[];
      cpuCount: number;
      memTotalBytes: number;
      /** `false` on the first call: CPU % needs a second sample. */
      cpuSampled?: boolean;
    }>(
      "sys.processes",
      {},
    );
  }

  /** Guarded termination; the bridge refuses unconfirmed / critical / reused PIDs. */
  killProcess(pid: number, name: string, confirmed: boolean) {
    return this.call<{ killed: boolean; pid: number; name: string }>("sys.kill_process", {
      pid,
      expectedName: name,
      confirmed,
    });
  }

  /** End a process and its descendants (deepest first, guarded in the bridge). */
  killProcessTree(pid: number, name: string, confirmed: boolean) {
    return this.call<KillTreeResultDto>("sys.kill_process", {
      pid,
      expectedName: name,
      confirmed,
      tree: true,
    });
  }

  elevationStatus() {
    return this.call<ElevationStatusDto>("sys.elevation_status", {});
  }

  /** Start the UAC handle-donation worker (shows the UAC prompt). */
  elevateWorker() {
    return this.call<ElevationStatusDto>("sys.elevate_worker", {});
  }

  /** Packaged single-EXE fallback: relaunch the app elevated after it quits. */
  relaunchElevated(exePath?: string) {
    return this.call<{ launched: boolean; quitRequired: boolean }>("sys.relaunch_elevated", {
      exePath,
    });
  }

  diskScanStart(params: {
    root: string;
    scanId: string;
    maxDepth?: number;
    maxChildren?: number;
    method?: "auto" | "fast";
    useCache?: boolean;
    /** Start the elevated worker (UAC) if the volume is refused (ADR 0069). */
    autoElevate?: boolean;
  }) {
    return this.call<DiskScanResultDto>("sys.disk_scan_start", params);
  }

  diskScanCancel(scanId: string) {
    return this.call<{ cancelled: boolean }>("sys.disk_scan_cancel", { scanId });
  }

  /** Index state, entry counts, source mode and last query latency. */
  searchIndexStatus() {
    return this.call<SearchIndexStatusDto>("search.index_status", {});
  }

  /**
   * Low-priority background warm-up of unindexed search roots: the whole
   * drive when its $MFT is readable, else just the folder (decision 0061).
   */
  searchWarm(roots: string[]) {
    return this.call<{ started: boolean; status: SearchIndexStatusDto }>("search.warm", { roots });
  }

  /** Start a background rebuild (all local fixed drives when `roots` is empty). */
  searchReindex(roots: string[] = [], taskId?: string) {
    return this.call<{
      started: boolean;
      alreadyRunning: boolean;
      taskId: string;
      status: SearchIndexStatusDto;
    }>("search.reindex", taskId ? { roots, taskId } : { roots });
  }

  findDuplicates(params: {
    root: string;
    byName: boolean;
    bySize: boolean;
    byContent: boolean;
    taskId?: string;
  }) {
    return this.call<{ hits: SearchHitDto[]; taskId?: string }>("dupes.find", params);
  }

  execShell(params: {
    command: string;
    cwd: string;
    selectedPaths: string[];
    runId?: string;
  }) {
    return this.call<{ exitCode: number; lines: string[] }>(
      "shell.exec",
      params,
    );
  }

  loadStorage<T = any>(key: string) {
    return this.call<{ value: T | null }>("storage.load", { key });
  }

  saveStorage(key: string, value: any) {
    return this.call<{ saved: boolean; path: string }>("storage.save", {
      key,
      value,
    });
  }
}

export const backend = new OwlBackendClient();
