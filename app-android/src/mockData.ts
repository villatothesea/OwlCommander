import type {
  ArchiveMemberEntry,
  ExternalVolume,
  FileCategoryId,
  FileEntry,
  IncomingSharePayload,
  Location,
  PeerDevice,
  ProviderCapabilities,
  ProviderKind,
  StorageBreakdownItem,
  TransferTask,
} from "./types";

export const LOCAL_ROOT_URI = "local:///storage/emulated/0";
export const LOCAL_HOST_ID = "owl_AndFold9xQ2mK7pR";
export const LOCAL_HOST_PUB = "m9K2vLpQ7wX4nB8zR5tY1cF6hJ3sD0aG8eU4iO2qW9E";
export const DEFAULT_SIGNAL_URL = "wss://signal.owl-selfhosted.example/signal";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

export const CATEGORY_META: readonly {
  id: FileCategoryId;
  label: string;
  uri: string;
  icon: "image" | "video" | "music" | "fileText" | "apk" | "download" | "zip";
  accentKey: "blue" | "rose" | "violet" | "emerald" | "amber" | "ok" | "warn";
}[] = [
  { id: "photos", label: "相册", uri: "category://photos", icon: "image", accentKey: "blue" },
  { id: "videos", label: "视频", uri: "category://videos", icon: "video", accentKey: "rose" },
  { id: "audio", label: "音频", uri: "category://audio", icon: "music", accentKey: "violet" },
  { id: "documents", label: "文档", uri: "category://documents", icon: "fileText", accentKey: "emerald" },
  { id: "archives", label: "压缩包", uri: "category://archives", icon: "zip", accentKey: "warn" },
  { id: "apks", label: "安装包", uri: "category://apks", icon: "apk", accentKey: "amber" },
  { id: "downloads", label: "下载", uri: "category://downloads", icon: "download", accentKey: "ok" },
];

export function createInitialVolumes(): ExternalVolume[] {
  return [
    {
      id: "vol-ssd-01",
      label: "Samsung T7 Shield SSD",
      shortTabLabel: "Samsung T7 · SSD",
      vendorModel: "Samsung Portable SSD T7 1TB",
      mediaKind: "SSD",
      mountPath: "/storage/A4F2-9C10",
      rootUri: "ssd://vol-ssd-01",
      safTreeUri: "content://com.android.externalstorage.documents/tree/A4F2-9C10%3A",
      permissionMode: "manage_all_files",
      fsType: "exFAT",
      totalBytes: 1_000_204_886_016,
      usedBytes: 412_850_000_000,
      attached: true,
      ejectState: "mounted",
      usbSpeedLabel: "USB 3.2 · 10 Gbps",
    },
    {
      id: "vol-usb-02",
      label: "SanDisk Ultra USB-C",
      shortTabLabel: "SanDisk · USB",
      vendorModel: "SanDisk Ultra Dual Drive 128GB",
      mediaKind: "USB",
      mountPath: "/storage/7B1E-3304",
      rootUri: "usb://vol-usb-02",
      safTreeUri: "content://com.android.externalstorage.documents/tree/7B1E-3304%3A",
      permissionMode: "saf_tree",
      fsType: "exFAT",
      totalBytes: 128_000_000_000,
      usedBytes: 46_200_000_000,
      attached: true,
      ejectState: "mounted",
      usbSpeedLabel: "USB 3.1 · 5 Gbps",
    },
    {
      id: "vol-sd-03",
      label: "相机 SD 读卡器",
      shortTabLabel: "SD 卡",
      vendorModel: "Lexar Pro 1667x microSDXC 256GB",
      mediaKind: "SD",
      mountPath: "/storage/990C-11FA",
      rootUri: "sd://vol-sd-03",
      safTreeUri: null,
      permissionMode: "needs_grant",
      fsType: "exFAT",
      totalBytes: 256_000_000_000,
      usedBytes: 184_500_000_000,
      attached: false,
      ejectState: "ejected",
      usbSpeedLabel: "UHS-II 读卡器",
    },
  ];
}

export const MOCK_DEMO_PEER_IDS: ReadonlySet<string> = new Set([
  "owl_StudioPC7x9kLm2Q",
  "owl_WorkDesk4vRt8Yz1",
  "owl_PixelFold8mNp4Qr",
  "owl_LaptopPro9aBc3De",
  "peer_studio_pc",
  "peer_office_ws",
  "peer_ipad_pro",
]);

export const MOCK_DEMO_TRANSFER_IDS: ReadonlySet<string> = new Set([
  "tx-resumable-01",
  "tx-done-02",
  "tx-failed-03",
]);

export function createInitialPeers(): PeerDevice[] {
  return [
    {
      hostId: "owl_StudioPC7x9kLm2Q",
      name: "Studio PC (Windows 11)",
      platform: "windows",
      model: "OwlCommander Desktop v0.2.1",
      lanEndpoints: ["192.168.31.20:19427", "100.64.0.9:19427"],
      tailscaleIp: "100.64.0.9:19427",
      stunEndpoint: "58.247.19.104:49122",
      natType: "restricted_cone",
      rootUri: "owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers",
      transport: "lan_direct",
      rttMs: 3,
      lastSeen: "刚刚在线",
      paired: true,
      signalUrl: DEFAULT_SIGNAL_URL,
    },
    {
      hostId: "owl_WorkDesk4vRt8Yz1",
      name: "办公室工作站 (Win11)",
      platform: "windows",
      model: "OwlCommander Desktop v0.2.1",
      lanEndpoints: ["10.12.8.44:19427"],
      tailscaleIp: null,
      stunEndpoint: "202.96.128.45:51034",
      natType: "restricted_cone",
      rootUri: "owlpeer://owl_WorkDesk4vRt8Yz1/E:/Projects",
      transport: "p2p_holepunch",
      rttMs: 29,
      lastSeen: "2 分钟前",
      paired: true,
      signalUrl: DEFAULT_SIGNAL_URL,
    },
    {
      hostId: "owl_PixelFold8mNp4Qr",
      name: "备用折叠屏 (Android 15)",
      platform: "android",
      model: "OwlCommander Mobile",
      lanEndpoints: ["192.168.31.86:19427"],
      tailscaleIp: "100.64.0.21:19427",
      stunEndpoint: "113.88.24.71:48210",
      natType: "port_restricted",
      rootUri: "owlpeer://owl_PixelFold8mNp4Qr/storage/emulated/0/Download",
      transport: "lan_direct",
      rttMs: 5,
      lastSeen: "刚刚在线",
      paired: true,
      signalUrl: DEFAULT_SIGNAL_URL,
    },
  ];
}

function makeEntry(
  parentUri: string,
  name: string,
  kind: "dir" | "file",
  size: number,
  modifiedAt: string,
  modifiedEpoch: number,
  extra?: Partial<FileEntry>,
): FileEntry {
  const cleanParent = parentUri.endsWith("/") ? parentUri.slice(0, -1) : parentUri;
  const uri = `${cleanParent}/${name}`;
  const dot = kind === "file" ? name.lastIndexOf(".") : -1;
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return {
    id: uri,
    name,
    uri,
    parentUri: cleanParent,
    kind,
    size,
    modifiedAt,
    modifiedEpoch,
    ext,
    ...extra,
  };
}

export function createInitialFs(): Record<string, FileEntry[]> {
  const BASE_EPOCH = Date.now();
  return {
    [LOCAL_ROOT_URI]: [
      makeEntry(LOCAL_ROOT_URI, "DCIM", "dir", 0, "今天 09:42", BASE_EPOCH - 38 * MIN, { itemCount: 2 }),
      makeEntry(LOCAL_ROOT_URI, "Download", "dir", 0, "今天 10:15", BASE_EPOCH - 5 * MIN, { itemCount: 5 }),
      makeEntry(LOCAL_ROOT_URI, "Documents", "dir", 0, "昨天 21:30", BASE_EPOCH - 13 * HOUR, { itemCount: 4 }),
      makeEntry(LOCAL_ROOT_URI, "Movies", "dir", 0, "12-04 18:10", BASE_EPOCH - 2 * DAY, { itemCount: 2 }),
      makeEntry(LOCAL_ROOT_URI, "Music", "dir", 0, "12-01 14:22", BASE_EPOCH - 5 * DAY, { itemCount: 2 }),
      makeEntry(LOCAL_ROOT_URI, "APKs", "dir", 0, "12-03 11:05", BASE_EPOCH - 3 * DAY, { itemCount: 2 }),
      makeEntry(LOCAL_ROOT_URI, ".owl-cache", "dir", 0, "今天 08:00", BASE_EPOCH - 2 * HOUR, {
        itemCount: 0,
        hidden: true,
      }),
    ],
    [`${LOCAL_ROOT_URI}/DCIM`]: [
      makeEntry(`${LOCAL_ROOT_URI}/DCIM`, "Camera", "dir", 0, "今天 09:42", BASE_EPOCH - 38 * MIN, { itemCount: 4 }),
      makeEntry(`${LOCAL_ROOT_URI}/DCIM`, "Screenshots", "dir", 0, "今天 08:11", BASE_EPOCH - 2 * HOUR, { itemCount: 2 }),
    ],
    [`${LOCAL_ROOT_URI}/DCIM/Camera`]: [
      makeEntry(`${LOCAL_ROOT_URI}/DCIM/Camera`, "PXL_20261206_094211.dng", "file", 38_420_000, "今天 09:42", BASE_EPOCH - 38 * MIN, {
        category: "photos",
        imageMeta: { width: 8160, height: 6144, camera: "Pixel 9 Pro · 50MP RAW", colorSpace: "Display P3" },
        sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/DCIM/Camera`, "IMG_20261206_091005.jpg", "file", 6_840_000, "今天 09:10", BASE_EPOCH - 70 * MIN, {
        category: "photos",
        imageMeta: { width: 4080, height: 3072, camera: "24mm f/1.7 · ISO 64", colorSpace: "sRGB" },
        sha256: "7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/DCIM/Camera`, "VID_4K60_StudioTour.mp4", "file", 1_480_000_000, "昨天 19:25", BASE_EPOCH - 15 * HOUR, {
        category: "videos",
        durationSec: 214,
        resolutionLabel: "3840×2160 · 60fps · HEVC",
        sha256: "a8f5f167f44f4964e6c998dee827110c4c2f9a3d11b8d421e773c2019c5d102a",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/DCIM/Camera`, "IMG_Foldable_Macro.heic", "file", 4_320_000, "12-04 16:08", BASE_EPOCH - 2 * DAY, {
        category: "photos",
        imageMeta: { width: 4000, height: 3000, camera: "Macro 13mm f/2.2", colorSpace: "Display P3" },
        sha256: "9b71d224bd62f3785d96d46ad3ea3d73319bfbc2890caadae2dff72519673ca7",
      }),
    ],
    [`${LOCAL_ROOT_URI}/DCIM/Screenshots`]: [
      makeEntry(`${LOCAL_ROOT_URI}/DCIM/Screenshots`, "Screenshot_OwlPeer_NAT.png", "file", 1_240_000, "今天 08:11", BASE_EPOCH - 2 * HOUR, {
        category: "photos",
        imageMeta: { width: 1080, height: 2400, colorSpace: "sRGB" },
      }),
      makeEntry(`${LOCAL_ROOT_URI}/DCIM/Screenshots`, "Screenshot_DualPane.png", "file", 1_890_000, "昨天 23:02", BASE_EPOCH - 11 * HOUR, {
        category: "photos",
        imageMeta: { width: 2208, height: 1840, colorSpace: "sRGB" },
      }),
    ],
    [`${LOCAL_ROOT_URI}/Download`]: [
      makeEntry(`${LOCAL_ROOT_URI}/Download`, "OwlCommander-v0.2.1-Notes.md", "file", 24_800, "今天 10:15", BASE_EPOCH - 5 * MIN, {
        category: "downloads",
        previewText:
          "# OwlCommander Android 发布说明\n\n- 直连优先：同局域网自动发现，高速互传\n- 跨公网直连：打洞建立加密通道，端到端加密\n- 断点续传：分片传输 + SHA-256 完整性校验\n- 支持 USB OTG / 移动固态硬盘 / SD 卡读卡器\n\n## 快捷键与手势\n\n1. 左右滑动切换主视图\n2. 长按任意文件或右键呼出操作菜单\n3. 点击多选后支持一键全选与反选",
        sha256: "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/Download`, "DesignAssets_2026Q4.zip", "file", 268_400_000, "今天 09:30", BASE_EPOCH - 50 * MIN, {
        category: "archives",
        sha256: "4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/Download`, "Architecture-Spec.pdf", "file", 14_200_000, "昨天 17:40", BASE_EPOCH - 17 * HOUR, {
        category: "documents",
        pdfPages: [
          "第 1 页 · 目录与概览\n\n1. 多端统一核心与存储抽象\n2. 外接移动存储安全访问与热插拔\n3. 端到端加密直连传输协议\n4. 折叠屏双栏协同工作流",
          "第 2 页 · 存储抽象与安全写入\n\n所有文件写入操作均经过统一计划与调度管线执行。\n支持重命名、替换与跳过三种同名冲突策略，并在移动操作时严格保证目标写入成功后才移除源文件。",
          "第 3 页 · 跨端直连与完整性校验\n\n局域网内通过 mDNS/NSD 自动发现设备；公网环境下通过信令交换候选地址并同步打洞。\n每个分片均执行 SHA-256 校验，确保大文件传输零损坏。",
        ],
      }),
      makeEntry(`${LOCAL_ROOT_URI}/Download`, "FieldTrip_VoiceMemo.m4a", "file", 18_500_000, "12-04 12:18", BASE_EPOCH - 2 * DAY, {
        category: "audio",
        durationSec: 186,
        artist: "现场录音 · 48kHz AAC",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/Download`, "OwlCommander-debug-arm64.apk", "file", 34_600_000, "12-03 22:00", BASE_EPOCH - 3 * DAY, {
        category: "apks",
      }),
    ],
    [`${LOCAL_ROOT_URI}/Documents`]: [
      makeEntry(`${LOCAL_ROOT_URI}/Documents`, "Q4-Release-Checklist.md", "file", 12_400, "今天 10:02", BASE_EPOCH - 18 * MIN, {
        category: "documents",
        previewText:
          "# 发布前检查清单\n\n1. 四屏滑动切换流畅跟手\n2. 浏览页上方外部驱动器页签切换无误\n3. 本机 ↔ 外接 SSD 复制/剪切/粘贴冲突策略生效\n4. Smart Case、正则与多维筛选结果准确",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/Documents`, "Contract-Signed.pdf", "file", 3_420_000, "12-02 15:20", BASE_EPOCH - 4 * DAY, {
        category: "documents",
        pdfPages: [
          "第 1 页 · 项目合作协议（已签署）\n\n甲方：OwlStudio\n乙方：移动客户端工程组\n签署日期：2026-12-02\n\n核心交付内容：Android 客户端预览版与外接存储高速同步模块。",
          "第 2 页 · 验收标准与签章页\n\n- 支持 USB OTG / SSD / SD 卡热插拔与安全弹出\n- 支持应用内图片、音视频、文档及压缩包直接预览\n- 双方确认无异议并完成电子签署。",
        ],
      }),
      makeEntry(`${LOCAL_ROOT_URI}/Documents`, "Budget-2027.xlsx", "file", 890_000, "11-29 10:05", BASE_EPOCH - 7 * DAY, {
        category: "documents",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/Documents`, "Meeting-Notes.txt", "file", 8_200, "11-28 09:14", BASE_EPOCH - 8 * DAY, {
        category: "documents",
        previewText: "周会纪要：Android 版优先确保外接移动固态硬盘直接拷贝素材与跨端直连传输体验。",
      }),
    ],
    [`${LOCAL_ROOT_URI}/Movies`]: [
      makeEntry(`${LOCAL_ROOT_URI}/Movies`, "ProductDemo_Cut_v3.mp4", "file", 920_000_000, "12-04 18:10", BASE_EPOCH - 2 * DAY, {
        category: "videos",
        durationSec: 148,
        resolutionLabel: "3840×2160 · 30fps · H.264",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/Movies`, "B-Roll_Raw_Clip02.mov", "file", 1_850_000_000, "12-02 20:40", BASE_EPOCH - 4 * DAY, {
        category: "videos",
        durationSec: 312,
        resolutionLabel: "4096×2160 · 60fps · ProRes",
      }),
    ],
    [`${LOCAL_ROOT_URI}/Music`]: [
      makeEntry(`${LOCAL_ROOT_URI}/Music`, "LoFi-Focus-Session.flac", "file", 42_500_000, "12-01 14:22", BASE_EPOCH - 5 * DAY, {
        category: "audio",
        durationSec: 245,
        artist: "OwlBeats · 24-bit / 96kHz FLAC",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/Music`, "Podcast-Ep42.mp3", "file", 64_100_000, "11-26 08:30", BASE_EPOCH - 10 * DAY, {
        category: "audio",
        durationSec: 2180,
        artist: "Tech Talk · 320kbps MP3",
      }),
    ],
    [`${LOCAL_ROOT_URI}/APKs`]: [
      makeEntry(`${LOCAL_ROOT_URI}/APKs`, "OwlCommander-0.2.1-arm64.apk", "file", 34_600_000, "12-03 11:05", BASE_EPOCH - 3 * DAY, {
        category: "apks",
      }),
      makeEntry(`${LOCAL_ROOT_URI}/APKs`, "Tailscale-1.78-arm64.apk", "file", 41_200_000, "11-30 16:40", BASE_EPOCH - 6 * DAY, {
        category: "apks",
      }),
    ],

    // External SSD (Samsung T7 Shield 1TB exFAT)
    ["ssd://vol-ssd-01"]: [
      makeEntry("ssd://vol-ssd-01", "CameraRAW_Backup", "dir", 0, "今天 09:05", BASE_EPOCH - 75 * MIN, { itemCount: 2 }),
      makeEntry("ssd://vol-ssd-01", "DaVinci_Proxy", "dir", 0, "昨天 22:14", BASE_EPOCH - 12 * HOUR, { itemCount: 2 }),
      makeEntry("ssd://vol-ssd-01", "2026-12-Shoot-Reel.mov", "file", 4_280_000_000, "今天 09:55", BASE_EPOCH - 25 * MIN, {
        category: "videos",
        durationSec: 428,
        resolutionLabel: "4096×2160 · 60fps · ProRes 422",
        sha256: "f4a3c192b1e74d56c23b89a0f1d2e3c4b5a697887766554433221100ffeeddcc",
      }),
      makeEntry("ssd://vol-ssd-01", "SSD-Transfer-Manifest.json", "file", 6_420, "昨天 20:10", BASE_EPOCH - 14 * HOUR, {
        category: "documents",
        previewText: '{\n  "volume": "Samsung T7 Shield 1TB",\n  "fs": "exFAT",\n  "mode": "MANAGE_EXTERNAL_STORAGE + SAF"\n}',
      }),
    ],
    ["ssd://vol-ssd-01/CameraRAW_Backup"]: [
      makeEntry("ssd://vol-ssd-01/CameraRAW_Backup", "A7RV_00481.ARW", "file", 124_000_000, "今天 09:05", BASE_EPOCH - 75 * MIN, {
        category: "photos",
      }),
      makeEntry("ssd://vol-ssd-01/CameraRAW_Backup", "A7RV_00482.ARW", "file", 128_500_000, "今天 09:04", BASE_EPOCH - 76 * MIN, {
        category: "photos",
      }),
    ],
    ["ssd://vol-ssd-01/DaVinci_Proxy"]: [
      makeEntry("ssd://vol-ssd-01/DaVinci_Proxy", "Timeline_01_ProRes.mov", "file", 2_140_000_000, "昨天 22:14", BASE_EPOCH - 12 * HOUR, {
        category: "videos",
      }),
      makeEntry("ssd://vol-ssd-01/DaVinci_Proxy", "LUTs_Pack.zip", "file", 48_900_000, "12-01 11:00", BASE_EPOCH - 5 * DAY, {
        category: "archives",
      }),
    ],

    // External USB Flash Drive (SanDisk Ultra 128GB)
    ["usb://vol-usb-02"]: [
      makeEntry("usb://vol-usb-02", "Deck-Presentation-2026.pptx", "file", 38_400_000, "今天 09:20", BASE_EPOCH - 60 * MIN, {
        category: "documents",
      }),
      makeEntry("usb://vol-usb-02", "Firmware-Dump.bin", "file", 128_000_000, "12-02 10:11", BASE_EPOCH - 4 * DAY, {
        category: "archives",
      }),
      makeEntry("usb://vol-usb-02", "ClientDeliverables", "dir", 0, "12-01 09:00", BASE_EPOCH - 5 * DAY, { itemCount: 1 }),
    ],
    ["usb://vol-usb-02/ClientDeliverables"]: [
      makeEntry("usb://vol-usb-02/ClientDeliverables", "Final_Export_4K.mp4", "file", 890_000_000, "12-01 09:00", BASE_EPOCH - 5 * DAY, {
        category: "videos",
      }),
    ],

    // External SD Card Reader (Lexar 256GB)
    ["sd://vol-sd-03"]: [
      makeEntry("sd://vol-sd-03", "DCIM", "dir", 0, "今天 07:50", BASE_EPOCH - 3 * HOUR, { itemCount: 2 }),
      makeEntry("sd://vol-sd-03", "DJI_Drone_Clip_01.mp4", "file", 1_640_000_000, "昨天 17:30", BASE_EPOCH - 17 * HOUR, {
        category: "videos",
      }),
    ],
    ["sd://vol-sd-03/DCIM"]: [
      makeEntry("sd://vol-sd-03/DCIM", "DSC09120.JPG", "file", 18_200_000, "今天 07:50", BASE_EPOCH - 3 * HOUR, { category: "photos" }),
      makeEntry("sd://vol-sd-03/DCIM", "DSC09121.ARW", "file", 86_400_000, "今天 07:49", BASE_EPOCH - 3 * HOUR, { category: "photos" }),
    ],

    // Remote Peer 1: Studio PC (Windows 11)
    ["owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers"]: [
      makeEntry("owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers", "FromPhone", "dir", 0, "今天 09:50", BASE_EPOCH - 30 * MIN, { itemCount: 1 }),
      makeEntry("owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers", "OwlCommander-v0.2.1-Portable.zip", "file", 18_400_000, "今天 08:20", BASE_EPOCH - 2 * HOUR, {
        category: "archives",
        sha256: "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92",
      }),
      makeEntry("owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers", "RenderOutput_Final.mp4", "file", 2_350_000_000, "昨天 23:15", BASE_EPOCH - 11 * HOUR, {
        category: "videos",
      }),
      makeEntry("owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers", "ReleaseNotes_CN.md", "file", 14_200, "昨天 20:05", BASE_EPOCH - 14 * HOUR, {
        category: "documents",
        previewText: "# Studio PC 共享目录\n\n通过 OwlPeer LAN 直连 / P2P 打洞安全访问，全程 ChaCha20-Poly1305 端到端加密。",
      }),
    ],
    ["owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers/FromPhone"]: [
      makeEntry("owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers/FromPhone", "PXL_20261205_181200.jpg", "file", 7_100_000, "今天 09:50", BASE_EPOCH - 30 * MIN, {
        category: "photos",
      }),
    ],

    // Remote Peer 2: WorkDesk PC
    ["owlpeer://owl_WorkDesk4vRt8Yz1/E:/Projects"]: [
      makeEntry("owlpeer://owl_WorkDesk4vRt8Yz1/E:/Projects", "Q4-Metrics.pdf", "file", 9_400_000, "昨天 18:00", BASE_EPOCH - 16 * HOUR, {
        category: "documents",
      }),
      makeEntry("owlpeer://owl_WorkDesk4vRt8Yz1/E:/Projects", "Build-Artifacts.zip", "file", 412_000_000, "12-03 15:40", BASE_EPOCH - 3 * DAY, {
        category: "archives",
      }),
    ],

    // Remote Peer 3: Pixel Fold 2
    ["owlpeer://owl_PixelFold8mNp4Qr/storage/emulated/0/Download"]: [
      makeEntry("owlpeer://owl_PixelFold8mNp4Qr/storage/emulated/0/Download", "Travel-Vlog-Cut.mp4", "file", 540_000_000, "今天 09:10", BASE_EPOCH - 70 * MIN, {
        category: "videos",
      }),
      makeEntry("owlpeer://owl_PixelFold8mNp4Qr/storage/emulated/0/Download", "Offline-Maps.zip", "file", 312_000_000, "12-02 11:20", BASE_EPOCH - 4 * DAY, {
        category: "archives",
      }),
    ],
  };
}

export function createInitialTransfers(): TransferTask[] {
  return [
    {
      id: "tx-resumable-01",
      fileName: "VID_4K60_StudioTour.mp4",
      sourceUri: `${LOCAL_ROOT_URI}/DCIM/Camera/VID_4K60_StudioTour.mp4`,
      targetUri: "owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers/VID_4K60_StudioTour.mp4",
      targetDirUri: "owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers",
      sourceLabel: "本机 / DCIM / Camera",
      targetLabel: "Studio PC / D:/Transfers",
      direction: "upload",
      totalBytes: 1_480_000_000,
      transferredBytes: 505_937_920,
      offsetBytes: 505_937_920,
      chunkSizeBytes: 262_144,
      speedBps: 0,
      sha256Expected: "a8f5f167f44f4964e6c998dee827110c4c2f9a3d11b8d421e773c2019c5d102a",
      sha256Verified: false,
      transport: "p2p_holepunch",
      fileBytesViaRelay: 0,
      status: "paused",
      peerId: "owl_StudioPC7x9kLm2Q",
      startedAt: "今天 10:12",
    },
    {
      id: "tx-done-02",
      fileName: "DesignAssets_2026Q4.zip",
      sourceUri: "owlpeer://owl_StudioPC7x9kLm2Q/D:/Transfers/DesignAssets_2026Q4.zip",
      targetUri: `${LOCAL_ROOT_URI}/Download/DesignAssets_2026Q4.zip`,
      targetDirUri: `${LOCAL_ROOT_URI}/Download`,
      sourceLabel: "Studio PC / D:/Transfers",
      targetLabel: "本机 / Download",
      direction: "download",
      totalBytes: 268_400_000,
      transferredBytes: 268_400_000,
      offsetBytes: 268_400_000,
      chunkSizeBytes: 262_144,
      speedBps: 64_800_000,
      sha256Expected: "4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce",
      sha256Verified: true,
      transport: "lan_direct",
      fileBytesViaRelay: 0,
      status: "completed",
      peerId: "owl_StudioPC7x9kLm2Q",
      startedAt: "今天 09:30",
      completedAt: "今天 09:30",
    },
    {
      id: "tx-failed-03",
      fileName: "Build-Artifacts.zip",
      sourceUri: "owlpeer://owl_WorkDesk4vRt8Yz1/E:/Projects/Build-Artifacts.zip",
      targetUri: `${LOCAL_ROOT_URI}/Download/Build-Artifacts.zip`,
      targetDirUri: `${LOCAL_ROOT_URI}/Download`,
      sourceLabel: "办公室工作站 / E:/Projects",
      targetLabel: "本机 / Download",
      direction: "download",
      totalBytes: 412_000_000,
      transferredBytes: 125_829_120,
      offsetBytes: 125_829_120,
      chunkSizeBytes: 262_144,
      speedBps: 0,
      sha256Expected: "c23b89a0f1d2e3c4b5a697887766554433221100ffeeddcc1122334455667788",
      sha256Verified: false,
      transport: "p2p_holepunch",
      fileBytesViaRelay: 0,
      status: "failed",
      peerId: "owl_WorkDesk4vRt8Yz1",
      errorMessage: "对端休眠导致 UDP 打洞保活超时（已保留 120 MB 断点）",
      startedAt: "昨天 18:14",
    },
  ];
}

export function createInitialIncomingShares(): IncomingSharePayload[] {
  return [
    {
      id: "share-01",
      sourceApp: "微信 (ACTION_SEND_MULTIPLE)",
      receivedAt: "今天 10:18",
      items: [
        { name: "合同扫描件_终版.pdf", mime: "application/pdf", size: 4_820_000 },
        { name: "现场验收照片_01.jpg", mime: "image/jpeg", size: 5_140_000 },
      ],
    },
  ];
}

export function resolveLocation(
  uri: string,
  volumes: ExternalVolume[],
  peers: PeerDevice[],
): Location {
  if (uri.startsWith("category://")) {
    const id = uri.slice("category://".length);
    const meta = CATEGORY_META.find((c) => c.id === id);
    return {
      scheme: "category",
      uri,
      displayName: meta ? `分类 · ${meta.label}` : "分类",
      rootUri: uri,
      capabilities: {
        canRead: true,
        canWrite: false,
        canRename: false,
        canDelete: true,
        supportsRecycleBin: false,
        supportsResumableTransfer: true,
      },
    };
  }
  if (uri.startsWith("owlpeer://")) {
    const rest = uri.slice("owlpeer://".length);
    const hostId = rest.split("/")[0] ?? "";
    const peer = peers.find((p) => p.hostId === hostId);
    return {
      scheme: "owlpeer",
      uri,
      displayName: peer ? peer.name : hostId,
      rootUri: peer?.rootUri ?? `owlpeer://${hostId}`,
      peerId: hostId,
      capabilities: {
        canRead: true,
        canWrite: peer ? peer.transport !== "symmetric_nat_blocked" && peer.transport !== "offline" : true,
        canRename: true,
        canDelete: true,
        supportsRecycleBin: false,
        supportsResumableTransfer: true,
      },
    };
  }
  for (const vol of volumes) {
    if (uri === vol.rootUri || uri.startsWith(`${vol.rootUri}/`)) {
      const scheme: ProviderKind =
        vol.mediaKind === "SSD"
          ? "external_ssd"
          : vol.mediaKind === "SD"
            ? "external_sd"
            : "external_usb";
      const writable = vol.attached && vol.permissionMode !== "needs_grant" && vol.fsType !== "NTFS-RO";
      const caps: ProviderCapabilities = {
        canRead: vol.attached && vol.permissionMode !== "needs_grant",
        canWrite: writable,
        canRename: writable,
        canDelete: writable,
        supportsRecycleBin: false,
        supportsResumableTransfer: true,
        requiresSafGrant: vol.permissionMode === "needs_grant",
      };
      return {
        scheme,
        uri,
        displayName: vol.shortTabLabel,
        rootUri: vol.rootUri,
        volumeId: vol.id,
        capabilities: caps,
      };
    }
  }
  return {
    scheme: "local",
    uri,
    displayName: "本机存储",
    rootUri: LOCAL_ROOT_URI,
    capabilities: {
      canRead: true,
      canWrite: true,
      canRename: true,
      canDelete: true,
      supportsRecycleBin: false,
      supportsResumableTransfer: true,
    },
  };
}

export interface BreadcrumbSegment {
  readonly label: string;
  readonly uri: string;
}

export function buildBreadcrumbs(
  uri: string,
  volumes: ExternalVolume[],
  peers: PeerDevice[],
): BreadcrumbSegment[] {
  const loc = resolveLocation(uri, volumes, peers);
  if (loc.scheme === "category") {
    return [
      { label: "本机存储", uri: LOCAL_ROOT_URI },
      { label: loc.displayName, uri },
    ];
  }
  const root = loc.rootUri;
  const segs: BreadcrumbSegment[] = [{ label: loc.displayName, uri: root }];
  if (uri === root || !uri.startsWith(root)) return segs;
  const tail = uri.slice(root.length).replace(/^\/+/, "");
  if (!tail) return segs;
  let acc = root;
  for (const part of tail.split("/")) {
    if (!part) continue;
    acc = `${acc}/${part}`;
    segs.push({ label: part, uri: acc });
  }
  return segs;
}

export function parentUriOf(
  uri: string,
  volumes: ExternalVolume[],
  peers: PeerDevice[],
): string | null {
  const crumbs = buildBreadcrumbs(uri, volumes, peers);
  if (crumbs.length <= 1) return null;
  return crumbs[crumbs.length - 2].uri;
}

export function computeStorageBreakdown(fsMap: Record<string, FileEntry[]>): StorageBreakdownItem[] {
  const buckets: Record<string, { bytes: number; count: number }> = {
    videos: { bytes: 0, count: 0 },
    photos: { bytes: 0, count: 0 },
    archives: { bytes: 0, count: 0 },
    audio: { bytes: 0, count: 0 },
    apks: { bytes: 0, count: 0 },
    documents: { bytes: 0, count: 0 },
  };
  for (const [dirUri, list] of Object.entries(fsMap)) {
    if (!dirUri.startsWith(LOCAL_ROOT_URI)) continue;
    for (const item of list) {
      if (item.kind !== "file") continue;
      const cat = item.category && buckets[item.category] ? item.category : "documents";
      buckets[cat].bytes += item.size;
      buckets[cat].count += 1;
    }
  }
  const items: StorageBreakdownItem[] = [
    { id: "videos", label: "视频素材", bytes: buckets.videos.bytes, colorKey: "rose", targetUri: "category://videos", fileCount: buckets.videos.count },
    { id: "archives", label: "压缩包", bytes: buckets.archives.bytes, colorKey: "amber", targetUri: "category://archives", fileCount: buckets.archives.count },
    { id: "audio", label: "音频文件", bytes: buckets.audio.bytes, colorKey: "violet", targetUri: "category://audio", fileCount: buckets.audio.count },
    { id: "apks", label: "APK 安装包", bytes: buckets.apks.bytes, colorKey: "emerald", targetUri: "category://apks", fileCount: buckets.apks.count },
    { id: "photos", label: "照片与 RAW", bytes: buckets.photos.bytes, colorKey: "blue", targetUri: "category://photos", fileCount: buckets.photos.count },
    { id: "documents", label: "文档与其他", bytes: buckets.documents.bytes, colorKey: "muted", targetUri: "category://documents", fileCount: buckets.documents.count },
  ];
  return items.sort((a, b) => b.bytes - a.bytes);
}

const ARCHIVE_CATALOG: Record<string, ArchiveMemberEntry[]> = {
  "DesignAssets_2026Q4.zip": [
    {
      path: "README.md",
      name: "README.md",
      kind: "file",
      size: 6_420,
      compressedSize: 2_380,
      ext: "md",
      previewText:
        "# DesignAssets 2026 Q4\n\n包含品牌图标、Pure Original 色板规范与移动端切图资源。\n\n- icons/ — 矢量 SVG 图标集\n- palette.json — 浅色与深色模式 Token\n- hero-banner.png — 2400×1200 展示图",
    },
    {
      path: "palette.json",
      name: "palette.json",
      kind: "file",
      size: 4_120,
      compressedSize: 1_240,
      ext: "json",
      previewText:
        '{\n  "theme": "Pure Original",\n  "radius": 5,\n  "light": { "bg": "#ffffff", "surface": "#f5f6f8", "accent": "#165dff" },\n  "dark": { "bg": "#15171c", "surface": "#1c1f26", "accent": "#4d8bff" }\n}',
    },
    {
      path: "preview/hero-banner.png",
      name: "hero-banner.png",
      kind: "file",
      size: 18_600_000,
      compressedSize: 16_900_000,
      ext: "png",
      imageMeta: { width: 2400, height: 1200, colorSpace: "Display P3" },
    },
    {
      path: "preview/app-icons-grid.jpg",
      name: "app-icons-grid.jpg",
      kind: "file",
      size: 4_850_000,
      compressedSize: 4_120_000,
      ext: "jpg",
      imageMeta: { width: 1920, height: 1080, colorSpace: "sRGB" },
    },
    {
      path: "source/OwlCommander-Mobile.fig",
      name: "OwlCommander-Mobile.fig",
      kind: "file",
      size: 292_400_000,
      compressedSize: 247_376_380,
      ext: "fig",
    },
  ],
  "OwlCommander-v0.2.1-Portable.zip": [
    {
      path: "OwlCommander.exe",
      name: "OwlCommander.exe",
      kind: "file",
      size: 26_400_000,
      compressedSize: 14_200_000,
      ext: "exe",
    },
    {
      path: "CHANGELOG.md",
      name: "CHANGELOG.md",
      kind: "file",
      size: 9_800,
      compressedSize: 3_410,
      ext: "md",
      previewText:
        "# Changelog v0.2.1\n\n- 新增 OwlPeer 局域网直连与跨网打洞支持\n- 改进双栏文件列表滚动性能\n- 修复大压缩包浏览内存占用",
    },
    {
      path: "config/default.toml",
      name: "default.toml",
      kind: "file",
      size: 2_640,
      compressedSize: 980,
      ext: "toml",
      previewText: '[appearance]\ntheme = "pure_original"\ncorner_radius = 5\n\n[search]\nsmart_case = true\n',
    },
  ],
  "LUTs_Pack.zip": [
    {
      path: "Cinematic_Warm.cube",
      name: "Cinematic_Warm.cube",
      kind: "file",
      size: 16_400_000,
      compressedSize: 12_100_000,
      ext: "cube",
      previewText: 'TITLE "Cinematic Warm 65pt"\nLUT_3D_SIZE 65\nDOMAIN_MIN 0.0 0.0 0.0\nDOMAIN_MAX 1.0 1.0 1.0\n',
    },
    {
      path: "SLog3_To_Rec709.cube",
      name: "SLog3_To_Rec709.cube",
      kind: "file",
      size: 18_200_000,
      compressedSize: 13_400_000,
      ext: "cube",
    },
    {
      path: "Sample_Frame.jpg",
      name: "Sample_Frame.jpg",
      kind: "file",
      size: 6_200_000,
      compressedSize: 5_800_000,
      ext: "jpg",
      imageMeta: { width: 3840, height: 2160, colorSpace: "Rec.709" },
    },
  ],
};

export function getArchiveMembers(entry: FileEntry): ArchiveMemberEntry[] {
  const known = ARCHIVE_CATALOG[entry.name];
  if (known) return known;
  const stem = entry.name.replace(/\.(zip|tar\.gz|tgz|7z|rar)$/i, "");
  const total = Math.max(entry.size, 32_768);
  return [
    {
      path: `${stem}/manifest.json`,
      name: "manifest.json",
      kind: "file",
      size: 2_048,
      compressedSize: 780,
      ext: "json",
      previewText: `{\n  "archive": "${entry.name}",\n  "entries": 3,\n  "verified": true\n}`,
    },
    {
      path: `${stem}/notes.txt`,
      name: "notes.txt",
      kind: "file",
      size: 4_096,
      compressedSize: 1_520,
      ext: "txt",
      previewText: `压缩包 ${entry.name} 虚拟内容清单。\n支持应用内直接预览或提取到当前目录。`,
    },
    {
      path: `${stem}/preview.png`,
      name: "preview.png",
      kind: "file",
      size: Math.round(total * 0.9),
      compressedSize: Math.round(total * 0.72),
      ext: "png",
      imageMeta: { width: 1600, height: 1000, colorSpace: "sRGB" },
    },
  ];
}
