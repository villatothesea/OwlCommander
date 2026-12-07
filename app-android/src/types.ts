export type ProviderKind =
  | "local"
  | "external_usb"
  | "external_ssd"
  | "external_sd"
  | "saf_tree"
  | "owlpeer"
  | "category"
  | "archive";

export interface ProviderCapabilities {
  readonly canRead: boolean;
  readonly canWrite: boolean;
  readonly canRename: boolean;
  readonly canDelete: boolean;
  /** Android has no unified Windows Recycle Bin; always false to stay honest. */
  readonly supportsRecycleBin: false;
  readonly supportsResumableTransfer: boolean;
  readonly requiresSafGrant?: boolean;
}

export interface Location {
  readonly scheme: ProviderKind;
  readonly uri: string;
  readonly displayName: string;
  readonly rootUri: string;
  readonly volumeId?: string;
  readonly peerId?: string;
  readonly capabilities: ProviderCapabilities;
}

export type FileCategoryId =
  | "photos"
  | "videos"
  | "audio"
  | "documents"
  | "apks"
  | "downloads"
  | "archives";

export type EntryKind = "dir" | "file";

export interface ImageMetadata {
  readonly width: number;
  readonly height: number;
  readonly camera?: string;
  readonly colorSpace?: string;
}

export interface ArchiveMemberEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: EntryKind;
  readonly size: number;
  readonly compressedSize: number;
  readonly ext: string;
  readonly previewText?: string;
  readonly imageMeta?: ImageMetadata;
}

export interface FileEntry {
  readonly id: string;
  readonly name: string;
  readonly uri: string;
  readonly parentUri: string;
  readonly kind: EntryKind;
  readonly size: number;
  readonly modifiedAt: string;
  /** Epoch milliseconds for accurate Recent Files & modified:Nd search sorting. */
  readonly modifiedEpoch: number;
  readonly ext: string;
  readonly category?: FileCategoryId;
  readonly itemCount?: number;
  readonly sha256?: string;
  readonly previewText?: string;
  readonly hidden?: boolean;
  /** Optional native media URI seam for NSH <Video> / <Image> / AudioPlayer when bound to real files. */
  readonly mediaSrc?: string;
  readonly imageMeta?: ImageMetadata;
  readonly durationSec?: number;
  readonly resolutionLabel?: string;
  readonly artist?: string;
  readonly pdfPages?: readonly string[];
}

export type ExternalMediaKind = "USB" | "SSD" | "SD" | "MTP";

export type VolumePermissionMode = "manage_all_files" | "saf_tree" | "needs_grant";

export type VolumeEjectState = "mounted" | "busy_transfers" | "unmounting" | "ejected";

export interface ExternalVolume {
  readonly id: string;
  readonly label: string;
  readonly shortTabLabel: string;
  readonly vendorModel: string;
  readonly mediaKind: ExternalMediaKind;
  readonly mountPath: string;
  readonly rootUri: string;
  readonly safTreeUri: string | null;
  readonly permissionMode: VolumePermissionMode;
  readonly fsType: "exFAT" | "FAT32" | "NTFS-RO";
  readonly totalBytes: number;
  readonly usedBytes: number;
  readonly attached: boolean;
  readonly ejectState: VolumeEjectState;
  readonly usbSpeedLabel: string;
}

export type NatType =
  | "open_lan"
  | "full_cone"
  | "restricted_cone"
  | "port_restricted"
  | "symmetric";

export type TransportKind =
  | "lan_direct"
  | "p2p_holepunch"
  | "symmetric_nat_blocked"
  | "offline";

export type NetworkScenario =
  | "lan_direct"
  | "p2p_holepunch"
  | "symmetric_nat_blocked"
  | "offline";

export type HolePunchStage =
  | "idle"
  | "lan_probe"
  | "stun_gather"
  | "signal_exchange"
  | "punch_sync"
  | "e2ee_handshake"
  | "connected_lan"
  | "connected_p2p"
  | "failed_symmetric_nat"
  | "failed_offline";

export interface SignalingLogEntry {
  readonly ts: string;
  readonly stage: HolePunchStage;
  readonly detail: string;
  readonly bytesViaSignal: number;
}

export interface HolePunchDiagnostic {
  readonly localNat: NatType;
  readonly peerNat: NatType;
  readonly transport: TransportKind;
  readonly stage: HolePunchStage;
  readonly localCandidates: string[];
  readonly peerCandidates: string[];
  readonly selectedEndpoint: string | null;
  readonly rttMs: number | null;
  readonly signalingBytesSent: number;
  /** Hard architectural invariant: relay/signaling server never carries file bytes. */
  readonly fileBytesViaRelay: 0;
  readonly e2eeCipher: "Ed25519 + X25519 + ChaCha20-Poly1305";
  readonly sessionFingerprint: string | null;
  readonly advice: string[];
  readonly logs: SignalingLogEntry[];
}

export interface PeerDevice {
  readonly hostId: string;
  readonly name: string;
  readonly platform: "windows" | "android";
  readonly model: string;
  readonly lanEndpoints: string[];
  readonly tailscaleIp: string | null;
  readonly stunEndpoint: string;
  readonly natType: NatType;
  readonly rootUri: string;
  readonly transport: TransportKind;
  readonly rttMs: number | null;
  readonly lastSeen: string;
  readonly paired: boolean;
  readonly signalUrl: string;
  /** Paired remote peer's base64url Ed25519 public key (authorized on mobile OwlPeer Host). */
  readonly pubKey?: string;
}

export interface OwlPeerOffer {
  readonly version: number;
  readonly id: string;
  readonly pub: string;
  readonly lan: string[];
  readonly signal: string;
  readonly token: string;
  readonly name: string;
}

export type TransferStatus =
  | "queued"
  | "negotiating"
  | "transferring"
  | "paused"
  | "verifying"
  | "completed"
  | "failed";

export interface TransferTask {
  readonly id: string;
  readonly fileName: string;
  readonly sourceUri: string;
  readonly targetUri: string;
  readonly targetDirUri: string;
  readonly sourceLabel: string;
  readonly targetLabel: string;
  readonly direction: "upload" | "download" | "external_copy";
  readonly totalBytes: number;
  readonly transferredBytes: number;
  readonly offsetBytes: number;
  readonly chunkSizeBytes: number;
  readonly speedBps: number;
  readonly sha256Expected: string;
  readonly sha256Verified: boolean;
  readonly transport: TransportKind | "usb_otg";
  readonly fileBytesViaRelay: 0;
  readonly status: TransferStatus;
  readonly volumeId?: string;
  readonly peerId?: string;
  readonly errorMessage?: string;
  readonly startedAt: string;
  readonly completedAt?: string;
}

export type PaneSide = "left" | "right";

export type SortKey = "name" | "size" | "date" | "ext";

export type FileViewMode = "list" | "grid";

export type PlaylistRepeatMode = "list" | "one" | "shuffle";

export interface MediaPlaylistItem {
  readonly uri: string;
  readonly parentUri: string;
  readonly name: string;
  readonly ext: string;
  readonly mediaKind: "audio" | "video";
  readonly size: number;
  readonly modifiedAt: string;
  readonly modifiedEpoch: number;
  readonly mediaSrc?: string;
  readonly durationSec?: number;
  readonly artist?: string;
  readonly resolutionLabel?: string;
}

export type ConflictPolicy = "rename" | "replace" | "skip";

export type CornerStyle = "rounded" | "square";

export type ListDensity = "comfortable" | "compact";

export type TapOpenMode = "single" | "double";

export type FoldableDualPolicy = "external_or_peer" | "local_dual" | "last_used";

export type ChecksumAlgo = "SHA-256" | "BLAKE3" | "MD5";

export type AppLanguage = "zh-CN" | "en";

export type SearchScope = "all" | "local" | "external" | "current";

export type SearchSizeFilter = "any" | "gt_10mb" | "gt_100mb" | "lt_1mb";

export type SearchTimeFilter = "any" | "today" | "week";

export interface PaneState {
  readonly side: PaneSide;
  readonly currentUri: string;
  readonly history: string[];
  readonly historyIndex: number;
  readonly searchQuery: string;
  readonly filterSmartCase: boolean;
  readonly filterRegex: boolean;
  readonly filterCategory: FileCategoryId | "all";
  readonly filterExt: string;
  readonly filterSize: SearchSizeFilter;
  readonly filterTime: SearchTimeFilter;
  readonly filterBarExpanded: boolean;
  readonly sortKey: SortKey;
  readonly sortAsc: boolean;
  readonly viewMode: FileViewMode;
  readonly selectedUris: string[];
  readonly multiSelectMode: boolean;
}

export interface ClipboardState {
  readonly mode: "copy" | "move";
  readonly sourcePane: PaneSide;
  readonly entries: FileEntry[];
}

export interface IncomingSharePayload {
  readonly id: string;
  readonly sourceApp: string;
  readonly receivedAt: string;
  readonly items: Array<{
    readonly name: string;
    readonly mime: string;
    readonly size: number;
  }>;
}

export interface StorageBreakdownItem {
  readonly id: string;
  readonly label: string;
  readonly bytes: number;
  readonly colorKey: "blue" | "emerald" | "violet" | "amber" | "rose" | "muted";
  readonly targetUri: string;
  readonly fileCount: number;
}

export type OperationIntent =
  | { kind: "mkdir"; parentUri: string; name: string }
  | { kind: "rename"; entryUri: string; newName: string }
  | { kind: "delete_permanent"; entries: FileEntry[] }
  | { kind: "compress_zip"; parentUri: string; entries: FileEntry[]; archiveName: string }
  | {
      kind: "extract_archive";
      archiveEntry: FileEntry;
      memberPaths: string[] | "all";
      targetDirUri: string;
      targetLabel: string;
      conflictPolicy?: ConflictPolicy;
    }
  | {
      kind: "copy_or_move";
      mode: "copy" | "move";
      entries: FileEntry[];
      targetDirUri: string;
      targetLabel: string;
      conflictPolicy?: ConflictPolicy;
    }
  | { kind: "send_to_peer"; entries: FileEntry[]; peer: PeerDevice; targetDirUri: string }
  | { kind: "eject_volume"; volumeId: string; forcePauseTransfers?: boolean };

export interface OperationPlan {
  readonly id: string;
  readonly intent: OperationIntent;
  readonly executor: "local_fs" | "saf_volume" | "owlpeer_p2p" | "volume_manager";
  readonly reversible: false;
  readonly warning?: string;
  readonly blockedReason?: string;
  readonly summary: string;
}

export interface OperationResult {
  readonly ok: boolean;
  readonly plan: OperationPlan;
  readonly message: string;
  readonly createdTransferIds?: string[];
}

/** 4-screen primary mobile navigation structure. */
export type MainTab = "home" | "browse" | "transfer" | "settings";
export type TransferSubTab = "devices" | "queue" | "history";
export type PreviewFormFactor = "auto" | "phone" | "foldable";
