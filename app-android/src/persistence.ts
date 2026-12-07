import { Storage } from "nsh";
import type {
  AppLanguage,
  ChecksumAlgo,
  ConflictPolicy,
  CornerStyle,
  FileCategoryId,
  FileEntry,
  FoldableDualPolicy,
  ListDensity,
  MediaPlaylistItem,
  PeerDevice,
  PlaylistRepeatMode,
  SortKey,
  TapOpenMode,
  TransferTask,
} from "./types";

const STORAGE_KEY_SETTINGS = "owlcommander.android.settings.v1";
const STORAGE_KEY_PEERS = "owlcommander.android.peers.v1";
const STORAGE_KEY_TRANSFERS = "owlcommander.android.transfers.v1";
const STORAGE_KEY_IDENTITY = "owlcommander.android.identity.v1";
const STORAGE_KEY_VOLUME_PATHS = "owlcommander.android.volpaths.v1";
const STORAGE_KEY_CUSTOM_DRIVES = "owlcommander.android.customdrives.v1";
const STORAGE_KEY_FS_CACHE = "owlcommander.android.fscache.v1";
const STORAGE_KEY_PLAYLIST = "owlcommander.android.playlist.v1";

export interface PersistedSettings {
  darkMode: boolean;
  accentPresetId: string;
  cornerStyle: CornerStyle;
  listDensity: ListDensity;
  showFileExtensions: boolean;
  showHiddenFiles: boolean;
  defaultSortKey: SortKey;
  defaultSortAsc: boolean;
  foldersFirst: boolean;
  tapOpenMode: TapOpenMode;
  confirmDelete: boolean;
  toastOnDone: boolean;
  foldableDualPolicy: FoldableDualPolicy;
  searchSmartCase: boolean;
  searchRegexDefault: boolean;
  searchIncludeHidden: boolean;
  searchIncludeExternal: boolean;
  deviceName: string;
  signalServerUrl: string;
  signalServerToken: string;
  autoResumeTransfers: boolean;
  conflictPolicy: ConflictPolicy;
  wifiOnlyLargeTransfers: boolean;
  defaultChecksumAlgo: ChecksumAlgo;
  shareInboxEnabled: boolean;
  autoCheckOta: boolean;
  customUpdateMirror?: string;
  language: AppLanguage;
  videoLongPressRate?: 2 | 3 | 4 | 5;
}

export interface PersistedIdentity {
  version: 1;
  seedB64: string;
  pubB64: string;
  hostId: string;
  createdAt: number;
}

export interface CustomExternalDrive {
  id: string;
  label: string;
  mountPath: string;
  mediaKind: "USB" | "SSD" | "SD" | "MTP";
}

export interface PersistedFsCache {
  version: 1;
  savedAt: number;
  primaryRoot: string;
  fsMap: Record<string, FileEntry[]>;
  categoryCounts: Partial<Record<FileCategoryId, number>>;
}

export interface PersistedMediaPlaylist {
  version: 1;
  items: MediaPlaylistItem[];
  repeatMode: PlaylistRepeatMode;
}

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await Storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  try {
    await Storage.setItem(key, JSON.stringify(value));
  } catch {
    // Headless test environments or quota-restricted browsers may decline writes safely.
  }
}

export async function loadPersistedSettings(): Promise<Partial<PersistedSettings> | null> {
  return readJson<Partial<PersistedSettings>>(STORAGE_KEY_SETTINGS);
}

export async function savePersistedSettings(settings: PersistedSettings): Promise<void> {
  await writeJson(STORAGE_KEY_SETTINGS, settings);
}

export async function loadPersistedPeers(): Promise<PeerDevice[] | null> {
  return readJson<PeerDevice[]>(STORAGE_KEY_PEERS);
}

export async function savePersistedPeers(list: PeerDevice[]): Promise<void> {
  await writeJson(STORAGE_KEY_PEERS, list);
}

export async function loadPersistedTransfers(): Promise<TransferTask[] | null> {
  return readJson<TransferTask[]>(STORAGE_KEY_TRANSFERS);
}

export async function savePersistedTransfers(list: TransferTask[]): Promise<void> {
  // Keep latest 100 tasks to stay well below Storage's 5 MB quota.
  await writeJson(STORAGE_KEY_TRANSFERS, list.slice(0, 100));
}

export async function loadPersistedIdentity(): Promise<PersistedIdentity | null> {
  return readJson<PersistedIdentity>(STORAGE_KEY_IDENTITY);
}

export async function savePersistedIdentity(identity: PersistedIdentity): Promise<void> {
  await writeJson(STORAGE_KEY_IDENTITY, identity);
}

export async function loadPersistedVolumePaths(): Promise<Record<string, Record<string, string>> | null> {
  return readJson<Record<string, Record<string, string>>>(STORAGE_KEY_VOLUME_PATHS);
}

export async function savePersistedVolumePaths(
  paths: Record<string, Record<string, string>>,
): Promise<void> {
  await writeJson(STORAGE_KEY_VOLUME_PATHS, paths);
}

export async function loadCustomExternalDrives(): Promise<CustomExternalDrive[]> {
  return (await readJson<CustomExternalDrive[]>(STORAGE_KEY_CUSTOM_DRIVES)) ?? [];
}

export async function saveCustomExternalDrives(list: CustomExternalDrive[]): Promise<void> {
  await writeJson(STORAGE_KEY_CUSTOM_DRIVES, list);
}

/**
 * Builds a compact startup cache (< ~50 KB) holding root directory entries,
 * up to 200 most recent files across all categories, and exact category counts
 * so Home renders instantaneously on app launch while fresh scan runs in background.
 */
export function buildCompactFsCacheSnapshot(
  fullFs: Record<string, FileEntry[]>,
  rootUri: string,
  primaryRoot: string,
  maxCachedFiles = 200,
): PersistedFsCache {
  const compactMap: Record<string, FileEntry[]> = {};
  const categoryCounts: Partial<Record<FileCategoryId, number>> = {};

  const stripEntry = (e: FileEntry): FileEntry => ({
    id: e.id,
    name: e.name,
    uri: e.uri,
    parentUri: e.parentUri,
    kind: e.kind,
    size: e.size,
    modifiedAt: e.modifiedAt,
    modifiedEpoch: e.modifiedEpoch,
    ext: e.ext,
    itemCount: e.itemCount,
    hidden: e.hidden,
    category: e.category,
    mediaSrc: e.mediaSrc,
  });

  if (fullFs[rootUri]) {
    compactMap[rootUri] = fullFs[rootUri].map(stripEntry);
  }

  const allFiles: FileEntry[] = [];
  for (const list of Object.values(fullFs)) {
    for (const e of list) {
      if (e.kind !== "file" || e.hidden || e.name.startsWith(".")) continue;
      if (e.category) {
        categoryCounts[e.category] = (categoryCounts[e.category] ?? 0) + 1;
      }
      if (e.parentUri.endsWith("/Download") || e.category === "downloads") {
        categoryCounts.downloads = (categoryCounts.downloads ?? 0) + 1;
      }
      allFiles.push(e);
    }
  }

  allFiles.sort((a, b) => b.modifiedEpoch - a.modifiedEpoch);
  const picked = allFiles.slice(0, maxCachedFiles);

  const seenUris = new Set<string>((compactMap[rootUri] ?? []).map((e) => e.uri));
  for (const e of picked) {
    if (seenUris.has(e.uri)) continue;
    seenUris.add(e.uri);
    const bucket = compactMap[e.parentUri] ?? (compactMap[e.parentUri] = []);
    bucket.push(stripEntry(e));
  }

  return {
    version: 1,
    savedAt: Date.now(),
    primaryRoot,
    fsMap: compactMap,
    categoryCounts,
  };
}

export async function loadPersistedFsCache(): Promise<PersistedFsCache | null> {
  const data = await readJson<PersistedFsCache>(STORAGE_KEY_FS_CACHE);
  if (!data || data.version !== 1 || !data.fsMap || typeof data.fsMap !== "object") return null;
  return data;
}

export async function savePersistedFsCache(cache: PersistedFsCache): Promise<void> {
  await writeJson(STORAGE_KEY_FS_CACHE, cache);
}

export async function loadPersistedPlaylist(): Promise<PersistedMediaPlaylist | null> {
  const data = await readJson<PersistedMediaPlaylist>(STORAGE_KEY_PLAYLIST);
  if (!data || data.version !== 1 || !Array.isArray(data.items)) return null;
  const repeatMode: PlaylistRepeatMode =
    data.repeatMode === "one" || data.repeatMode === "shuffle" ? data.repeatMode : "list";
  return {
    version: 1,
    items: data.items.slice(0, 300),
    repeatMode,
  };
}

export async function savePersistedPlaylist(data: PersistedMediaPlaylist): Promise<void> {
  await writeJson(STORAGE_KEY_PLAYLIST, {
    version: 1,
    items: data.items.slice(0, 300),
    repeatMode: data.repeatMode,
  });
}
