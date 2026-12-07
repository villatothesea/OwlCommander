# 0081: OwlCommander Android Edition, External OTG Storage & Signaling-Only P2P Hole-Punch

## Status

Proposed / Accepted for standalone `app-android/` implementation and local interactive preview (`nsh 0.8.0`).
Existing desktop trees (`app-nsh/`, `app/crates/`, `vendor/`) remain untouched and isolated.
Version bump and store/APK release remain gated by explicit owner instruction.

---

## Context

`ADR 0063` and `ADR 0079` established OwlCommander's desktop remote providers and the `owlpeer://` direct + E2EE relay protocol, while explicitly deferring the Android client and desktop ↔ mobile file transfer.

On Windows (`app-nsh/`), OwlCommander is a keyboard-and-mouse dense workstation file manager backed by `owl-bridge` (NTFS `$MFT`/`USN` indexing, Windows Shell COM/OLE drag-and-drop, UAC elevation, Windows Recycle Bin, Process/Task Manager, and System32 CLI wrappers). Porting that desktop UI verbatim to Android would fail on both ergonomics and platform APIs.

Simultaneously, the field tests recorded in `ADR 0063` (DERP ~2.8–28 KB/s) and `ADR 0079 Addendum B` (Cloudflare Workers Free Plan limits, zero built-in relay, user-owned token-gated relays) proved an essential operational constraint for cross-device mobile transfer:

* Routing multi-GB mobile videos, RAW photos, or backups through a relay server causes severe throttling, battery drain, and operator bandwidth/cost explosion.
* Conversely, a lightweight signaling/coordination room exchanges only a few hundred bytes of JSON per session, enabling real UDP/QUIC (or TCP simultaneous-open) P2P hole-punching between Android and Windows/Android peers with **0 bytes of file payload touching the relay**.

---

## Decision

### 1. Directory Isolation & Architecture Boundary

* The Android mobile edition lives in a dedicated, standalone NSH workspace: **`app-android/`**.
* `app-nsh/`, `app/crates/`, `relay/`, and `vendor/` are **never modified** by Android UI scaffolding or preview iterations.
* Dependencies flow strictly downward inside `app-android/src/`:
  * `components/` (UI views) → `state.ts` (reactive mobile workspace state) → `dispatcher.ts` (`Intent → OperationPlan → OperationDispatcher → Executor`) → `p2pHolePunch.ts` & storage/volume adapters (`mockData.ts` / native Android bridge).
* **Write Discipline**: All file mutations (copy, move, rename, mkdir, compress, delete, cross-pane transfer, volume eject) go through `OperationDispatcher`. UI views never mutate storage state directly.
* **Location & Capability Preservation**: Every location carries an explicit `Location` scheme and `ProviderCapabilities` (`local://`, `usb://`, `ssd://`, `sd://`, `saf://`, `owlpeer://`, `category://`, `archive://`). Paths are never flattened into raw desktop `PathBuf` assumptions, and Android deletes are never misrepresented as Windows Recycle Bin recycling (always surfaced honestly as permanent deletion unless explicitly moving into an app-managed folder).
* **Multi-target Preview & Device Execution**: `app-android/` targets NSH `0.8.0` and runs across:
  * `--target android` / `nsh package --target android` (real Android phones & foldables),
  * `--target windows` (desktop native preview window via conditional `<Window>` host wrapper),
  * `--target web` (browser preview), and
  * `nsh test` (headless automated verification at both compact `390×844` and foldable `840×960` viewports).

---

### 2. Systematic Feature Evaluation Matrix (Cut / Adapt / Add)

| Feature Area | Desktop (`app-nsh`) | Android (`app-android`) | Rationale |
| :--- | :--- | :--- | :--- |
| **NTFS `$MFT` / USN Instant Search** | Built-in | **Cut** | Android uses ext4/F2FS/exFAT/FUSE; no raw NTFS volume handle. Replaced by scoped directory + MediaStore/category filter. |
| **Windows Shell COM / OLE Drag-Drop / UAC** | Built-in | **Cut** | Win32-only. Replaced by touch multi-select, BottomSheet actions, and Android Storage/SAF grants. |
| **Windows Recycle Bin (`IFileOperation`)** | Built-in | **Cut** | No unified OS recycle bin across Android internal + OTG volumes. Deletes are honestly marked permanent with confirmation. |
| **Process / Task Manager & Hardware Telemetry** | Built-in | **Cut** | Android sandboxing blocks cross-app process enumeration and termination. |
| **External Subprocesses (`sftp.exe`, `curl.exe`, `tailcat.exe`)** | Built-in | **Cut** | Android SELinux (`W^X` / untrusted_app) forbids shipping and executing arbitrary CLI subprocesses from writable dirs. |
| **Hover Tooltips / Right-Click Context Menus / Dense Multi-Column Narrow Tables** | Built-in | **Cut** | Anti-pattern for touchscreens. Replaced by `>= 56pt` touch rows, trailing `⋮` + long-press BottomSheet, and clean 2-line hierarchy. |
| **Dual-Pane Browsing & `Location` VFS** | Multi-split panes | **Kept & Adapted** | Single pane on phones (with quick top pane-switch capsule); native left/right Dual-Pane on unfolded foldables/tablets. |
| **Archive Browsing & ZIP Packing** | Built-in | **Kept & Adapted** | Essential on mobile for downloaded archives and batch sharing. |
| **SHA-256 Checksum Verification** | Built-in | **Kept & Adapted** | Integrated directly into resumable cross-device transfers and file details sheet. |
| **OwlPeer E2EE (`Ed25519 + X25519 + ChaCha20-Poly1305`)** | Direct TCP + E2EE Relay | **Kept & Evolved** | Reuses `owl_<16ch>` identity & E2EE handshake; replaces data relay with signaling-only P2P hole-punching. |
| **External Removable Storage (USB OTG / SSD / SD / MTP / SAF)** | Basic removable block | **Added (Core Requirement)** | First-class OTG/SSD/SD cards, SAF document-tree grant flow, capacity bars, transfer-aware safe eject. |
| **Category Quick Access** | N/A | **Added** | One-tap entry for Photos, Videos, Audio, Documents, APKs, Downloads, Archives. |
| **QR Code Pairing (`owlpeer://offer?...`)** | Copy-paste offer | **Added** | Camera scan + on-screen QR matrix for instant Phone ↔ PC and Phone ↔ Phone pairing. |
| **Android System Share Receiver (`ACTION_SEND`)** | N/A | **Added** | Receive files from WeChat/Gallery/Browser directly into Local, External SSD, or Paired PC queue. |
| **Mobile Storage Space Analyzer** | MFT Disk Scanner | **Added** | Pure directory & category storage breakdown with visual bar and large-file cleanup navigation. |
| **Foreground Transfer Service & Resumable Queue** | Background bridge | **Added** | Android `FOREGROUND_SERVICE_DATA_SYNC` lifecycle indicator + byte-offset resumable transfers. |

---

### 3. External Removable Storage Architecture (USB OTG / SSD / SD / SAF)

Android's scoped storage model prevents naive filesystem access to plugged-in drives. OwlCommander Android supports removable storage through a layered native adapter contract:

1. **Hot-Plug Detection**:
   * `UsbManager` broadcasts (`ACTION_USB_DEVICE_ATTACHED`, `ACTION_USB_DEVICE_DETACHED`) detect USB Mass Storage (class `0x08`) and MTP devices immediately on plug-in.
   * `StorageManager.getStorageVolumes()` + `BroadcastReceiver` (`ACTION_MEDIA_MOUNTED`, `ACTION_MEDIA_UNMOUNTED`, `ACTION_MEDIA_BAD_REMOVAL`, `ACTION_MEDIA_EJECT`) track mounted volume UUIDs, filesystem labels, and total/available byte stats.
2. **Dual Access Strategy (SAF Primary + All-Files Fast Path)**:
   * **SAF Document Tree (Default, Play-compliant & always works)**: Prompts `Intent.ACTION_OPEN_DOCUMENT_TREE` seeded with `StorageVolume.createOpenDocumentTreeIntent()`, then calls `ContentResolver.takePersistableUriPermission(uri, FLAG_GRANT_READ_URI_PERMISSION | FLAG_GRANT_WRITE_URI_PERMISSION)` so the user grants once per drive UUID and never re-prompts across reconnects.
   * **`MANAGE_EXTERNAL_STORAGE` Fast Path (Android 11+ / API 30+ sideload/full-manager build)**: When granted, reads/writes mounted `/storage/<UUID>/` directly via POSIX syscalls for full-speed USB 3.2 NVMe SSD streaming, falling back cleanly to SAF `DocumentFile` when ungranted or on MTP-only devices.
3. **Transfer-Aware Safe Eject & Unmount Guidance**:
   * Before ejecting a volume, `OperationDispatcher` checks `activeTransferCount` targeting or sourcing that volume.
   * If transfers are active, ejection is blocked with a clear warning offering **Pause Transfers & Prepare Eject** rather than risking exFAT corruption.
   * Once idle, OwlCommander flushes file descriptors, releases directory watchers, marks the volume `unmounting`, and on Android directs the user to Android's system storage unmount trigger (`Settings.ACTION_INTERNAL_STORAGE_SETTINGS` / notification eject action) where Android's `vold` performs the kernel unmount.
4. **UI Representation & Local Preview**:
   * Dedicated **External Devices (`外接移动设备`)** card strip on the Files home screen (auto-collapses/hides cleanly when empty, with an explicit attach indicator when devices appear).
   * Each card shows media badge (`USB` / `SSD` / `SD` / `MTP`), filesystem tag (`exFAT` / `FAT32`), capacity bar, authorization status (`需 SAF 授权` vs `已就绪`), one-tap open (opens directly in right pane on unfolded foldables or navigates on phones), and Safe Eject button.
   * Local preview toolbar includes hot-plug toggles to attach/detach mock USB Flash, NVMe SSD, and SD Card Reader live.

---

### 4. Cross-Device Transfer & Signaling-Only P2P Hole-Punch Architecture

Applies uniformly across **Android ↔ Windows Desktop ↔ Android**.

#### Core Invariant: Zero File Data Through Relay

> **The signaling/relay server NEVER forwards file payload bytes (`fileBytesViaRelay === 0`).**
> It serves strictly as a lightweight coordination environment carrying small JSON control envelopes (< 1 KB per message) to establish a direct peer-to-peer connection.

#### Evolution of `relay/owl-relay`

The existing token-gated `relay/owl-relay` Durable Object (`ADR 0079 Addendum B`) can serve a pure signaling route (`/signal?role=host|client&hostId=...`) with the same `RELAY_TOKEN` Bearer gate and Ed25519 host registration proof:

* Enforces a hard **4 KiB per-message cap** and **text/JSON-only** frame filter on `/signal` rooms (rejecting binary bulk frames with WebSocket close code `1009`).
* Relays only 5 control message types:
  1. `presence` — peer online status, device platform (`android` / `windows`), protocol version.
  2. `candidates` — gathered host LAN IPv4s, Tailscale `100.64.0.0/10` addresses, and STUN server-reflexive `ip:port` endpoints + detected NAT classification (`full_cone` | `restricted_cone` | `port_restricted` | `symmetric`).
  3. `punch_sync` — server-aligned punch start timestamp (`t_go = server_now + 350ms`) so both peers fire simultaneous UDP/QUIC (or TCP simultaneous-open) probe packets within the same NAT mapping window.
  4. `session_fp` — short SHA-256 fingerprint of the OwlPeer E2EE handshake transcript for optional visual/QR SAS verification.
  5. `punch_result` — confirmation of direct socket promotion or honest failure reason (`symmetric_nat_blocked`).
* **Token Discipline**: Consistent with `ADR 0079 Addendum B §6`, the signaling server bearer token stays strictly local on each device and is **never embedded in an `owlpeer://offer?...` QR code or invite URI**.

#### 3-Tier Transport Selection State Machine

```mermaid
flowchart TD
    Start["Connect to Paired Peer"] --> T1["Tier 1: LAN / Mesh Direct Probe"]
    T1 -->|"mDNS/NSD or LAN/Tailscale IP responds <= 1200ms"| LanOk["Connected: LAN Direct (E2EE)"]
    T1 -->|"All local candidates timeout/unreachable"| T2["Tier 2: Signaling Room + STUN Gather"]
    T2 --> NatCheck{"NAT Compatibility Matrix"}
    NatCheck -->|"Both Cone / One Symmetric + One Cone"| Punch["Synchronized UDP/QUIC Hole-Punch (t_go)"]
    Punch -->|"Direct packet ack + Ed25519/X25519 E2EE"| P2pOk["Connected: P2P Hole-Punch (0 B file data via relay)"]
    Punch -->|"Punch window exhausted"| Blocked["Tier 3: Symmetric NAT / Firewall Blocked"]
    NatCheck -->|"Symmetric <-> Symmetric"| Blocked
    Blocked --> Guide["Honest Diagnosis + Actionable Alternatives\n(Same Wi-Fi / Phone Hotspot / Tailscale / USB OTG)"]
```

1. **Tier 1 — `LAN Direct` (Highest Priority)**:
   * Same Wi-Fi/LAN discovery via Android `NsdManager` (`_owlpeer._udp` / `_owlpeer._tcp`) and Windows mDNS, plus remembered LAN IPv4 and Tailscale `100.x` addresses.
   * Concurrent dial with `1200 ms` budget; zero signaling server dependency.
2. **Tier 2 — `P2P Hole-Punch` (Cross-Internet Direct)**:
   * Both peers query STUN to learn their external mapped `ip:port` and classify NAT mapping/filtering behavior.
   * Peers exchange candidates over the signaling room (a few hundred bytes of JSON).
   * Signaling server broadcasts `punch_sync` (`t_go`); both peers send simultaneous UDP/QUIC keepalive/probe packets (with low-TTL initial probes where needed) to open pinhole mappings in both NATs.
   * Once packets cross directly, peers run the exact `ADR 0079` E2EE handshake (**Ed25519** static identity verification + **X25519** ephemeral ECDH + **HKDF-SHA256** directional keys + **ChaCha20-Poly1305** AEAD per-frame encryption) and close the signaling WebSocket immediately.
3. **Tier 3 — `Symmetric NAT Blocked` (Honest Degradation, No Silent Relay Tunneling)**:
   * When both sides sit behind strict Symmetric NAT / carrier-grade CGNAT with randomized port allocation, or corporate UDP-blocking firewalls, hole-punching fails deterministically.
   * OwlCommander **refuses to silently push file bytes through the signaling server**. Instead it displays the exact NAT diagnosis (local NAT type, peer NAT type, candidates attempted, `0 B` relayed) and surfaces 4 one-tap / guided fallbacks:
     1. **Switch to the same Wi-Fi network** (upgrades immediately to `LAN Direct`).
     2. **Enable Phone Hotspot** and connect the Windows PC to it (instant high-speed `LAN Direct` anywhere, zero internet needed).
     3. **Join Tailscale / ZeroTier mesh** (`100.x` virtual LAN direct path).
     4. **USB OTG / Portable SSD bridge** (copy to attached USB-C SSD on Android, plug into PC).

#### Resumable Transfer & Integrity Protocol

* Each queued file carries a deterministic `transfer_id = sha256(host_id || peer_id || relative_path || size || mtime)`.
* On pause, network switch (e.g. Wi-Fi roam), or app backgrounding:
  * Sender/receiver persist `offsetBytes` on chunk boundaries (`256 KiB` chunks).
  * On resume, client sends `resume_query { transfer_id }`; receiver replies `resume_ack { accepted_offset, partial_sha256 }`.
  * Transfer resumes from `accepted_offset` without re-sending verified chunks.
  * Completion verifies full-file **SHA-256** before atomic rename from `.owlpeer-part` to final filename.
* On Android, active transfers run inside a `FOREGROUND_SERVICE_DATA_SYNC` service with a persistent progress notification (`正在直连传输 · 48.2 MB/s · 可随时暂停`) so Doze mode does not kill sockets mid-transfer.

---

### 5. Mobile & Foldable Adaptive UI Specification

#### Aesthetic Continuity

* Retains OwlCommander's **Pure Original** restrained design language (crisp surface hierarchy, high-contrast neutral borders, blue primary accent `#2563EB` / `#60A5FA`, emerald Direct badge, blue P2P badge, amber/rose diagnostic pills, monospace sizes/hashes/IPs, Light & Dark schemes).
* Replaces desktop `5px` micro-controls with touch-calibrated geometry: `>= 44–48pt` tap targets, `>= 56pt` file rows, `12px` card radii, `8px` button radii, generous safe-area padding.

#### Compact Phone Form Factor (`width < 720pt`, e.g. `390×844`)

* **Bottom Navigation Bar** (4 tabs, single-hand thumb reach): `本机` (Files), `设备与互传` (Peers), `传输队列` (Transfers with live badge), `更多` (More/Tools).
* **Top Bar**: Horizontally scrollable breadcrumb strip + quick pane switcher capsule (when a secondary pane like an external SSD or Remote PC is open, tapping swaps instantly without losing state) + search/sort actions.
* **List Interactions**:
  * Tap folder → enter; tap file → Quick Preview sheet.
  * Trailing `⋮` icon or **long-press** → modal **BottomSheet** with touch-sized action rows (Send to Device, Copy, Move, Rename, Compress ZIP, Details/SHA-256, Permanent Delete).
  * Multi-select mode (via long-press select or checkbox toggle) reveals a **Floating Bottom Action Bar** (一键发送到设备 / 复制 / 移动 / 压缩 / 删除).
  * Active clipboard reveals a **Floating Paste Bar** (`已复制 N 项 · 粘贴到当前目录` + 清除).

#### Expanded Foldable Form Factor (`width >= 720pt`, e.g. `840×960` unfolded)

* **Left Narrow `NavigationRail`** (`76pt` wide) replacing the bottom tab bar so vertical screen height stays dedicated to file lists.
* **Native Left/Right Dual-Pane Workspace**:
  * Respects NSH `reservedRegions()` hinge division bounds when the device reports a physical fold crease.
  * Each pane independently chooses its source: **本机存储** / **外接设备 (USB/SSD/SD)** / **远程设备 (OwlPeer PC/Android)**.
  * Default showcase pairing: Left pane = Local Android storage (`/storage/emulated/0/DCIM/Camera`), Right pane = Paired Windows PC (`owlpeer://owl_StudioPC.../D:/Transfers`) or attached USB-C SSD.
* **Touch-Friendly Cross-Pane Transfer Bar**:
  * Selecting items in Left pane lights up **`→ 传到右栏 (N)`**; selecting in Right pane lights up **`← 拉回左栏 (N)`**, plus **`⇄ 互换左右栏`**.
  * Cross-pane local ↔ external SSD executes via local/SAF executor; local ↔ OwlPeer executes via P2P transfer queue with live progress.
* **Seamless Fold / Unfold Continuity**:
  * Folding from `840×960` back to `390×844` keeps both `leftPane` and `rightPane` state objects untouched in memory; the compact header renders a 2-segment capsule (`左栏: 本机` / `右栏: Studio PC`) so the user flips between them with one thumb tap and loses zero navigation history or selection state.

#### Local Preview Controls (Dev/Desktop/Web Only)

* A compact top **Preview Control Bar** (shown when running on Windows/Web/dev preview; hidden in real Android release builds) provides instant 1-tap switches for stakeholder acceptance testing:
  * **Form Factor**: `直板 390×844` | `折叠屏 840×960` | `跟随窗口`
  * **External Media Hot-Plug**: Toggle `SSD` / `U盘` / `SD卡` attach & detach live
  * **Network / Hole-Punch Profile**: `同局域网直连` | `公网 P2P 打洞` | `对称 NAT 受阻`
  * **Trigger Inbound System Share** + **Light / Dark Theme** toggle

---

## Consequences

* `app-android/` can be iterated, tested headlessly (`nsh test`), type-checked (`nsh check`), and visually inspected on Windows (`nsh run --target windows`) or Web (`nsh run --target web`) without requiring an attached Android handset during UI sign-off.
* When moving from preview to real hardware testing (`nsh component add android` + `nsh run --target android`), the TypeScript state machine, `OperationDispatcher`, UI layout, and P2P signaling protocol remain unchanged; only the native Android host modules (`UsbStorageBridge`, `SafBridge`, `NsdDiscovery`, `UdpHolePunchSocket`, `ForegroundTransferService`) plug into the adapter interfaces defined in `app-android/src/types.ts`.
* Because the relay carries zero file bytes, self-hosted Cloudflare Workers/Pages signaling rooms stay comfortably within free-tier quotas even when users transfer tens of gigabytes between phones, SSDs, and PCs.

---

## Verification & Evidence

Recorded on 2026-12-06 (Windows 11, `nsh 0.8.0 (9a8afff)`):

1. **Static Type Check (`cd app-android && nsh check`)**:
   * Passed (`exit 0`, zero TypeScript errors across `App.tsx`, `src/`, and `App.test.tsx`).
2. **Automated Test Suite (`cd app-android && nsh test`)**:
   * `7 tests: 7 passed, 0 failed (5.6s)`:
     * `P2P Hole-Punch protocol: offer parsing, NAT matrix, and strict zero-file-bytes-via-relay invariant`
     * `OperationDispatcher: permanent delete honesty, symmetric NAT transfer refusal, and busy-volume eject guard`
     * `Compact Phone UI (390x844): bottom nav, categories, BottomSheet action menu, clipboard paste, and multi-select`
     * `Foldable Expanded UI (840x960): NavigationRail, Dual-Pane cross-transfer, and seamless fold continuity` (exercising real `reservedRegions` hinge + `setViewport(390, 844)` hardware fold)
     * `External Storage OTG/SSD/SD: hot-plug attach, SAF grant flow, browse, and safe eject`
     * `Peers P2P Hole-Punch, QR Pairing, Resumable Transfer Queue, Storage Analyzer & System Share`
     * `Windows desktop preview host: Window wrapper renders PreviewToolbar and switches Phone <-> Foldable`
3. **Production Bytecode Bundle (`cd app-android && nsh build`)**:
   * Passed (`exit 0`: `251.8 KB js, 1.1 MB bytecode, 55 assets`).
4. **Local Preview Smoke Tests**:
   * `nsh run app-android --target windows --background`: built in 64 ms, Windows native host connected (`build 1`), stayed alive cleanly with zero errors.
   * `nsh run app-android --target web`: built in 71 ms, served HTTP `200 OK` on `http://127.0.0.1:8796/`.
5. **Not Yet Validated (Physical Hardware — Next Step)**:
   * Real Android handset & foldable device installation (`nsh component add android` + `nsh run app-android --target android` / `nsh package app-android --target android --format apk`), physical USB-C OTG SSD/U-disk SAF authorization on Android 13–15, and live cross-NAT UDP/QUIC hole-punching against a deployed signaling-only `relay/owl-relay` room.

---

## Addendum A (2026-12-06): 4-Screen Mobile UX, Top Volume Tabs, PC Search & Settings Parity

Following owner UI review, `app-android/` was refined (frontend UI & interaction only; no Rust/native backend wiring yet):

1. **4-Screen Primary Structure with Swipe + Nav Switching**:
   * **Screen 0 — Home (`首页`)**: Global search bar (across local & external drives), File Category Quick Grid (`相册`/`视频`/`音频`/`文档`/`压缩包`/`安装包`/`下载`), attached external drives shortcut strip, and Recent Files list sorted by modification timestamp with BottomSheet actions and 1-tap locate.
   * **Screen 1 — Browse (`浏览`)**: Full folder browser (single pane on phones; native left/right dual-pane on unfolded foldables) with **Top Volume Tabs** (`[本机存储] [Samsung T7 · SSD] [SanDisk · USB] [SD 卡]`) per pane, including media badges, capacity/SAF indicators, safe eject strip, and independent left/right drive selection for Local ↔ External SSD side-by-side transfer.
   * **Screen 2 — Transfer (`传输`)**: Unified transfer center combining **Paired Devices & P2P Hole-Punch** (`0 B` file bytes via relay + QR pairing), **Active Queue** (resumable 256 KiB offset + SHA-256), and **Transfer History** (completed/failed records with Open/Locate/Retry).
   * **Screen 3 — Settings (`设置`)**: Ported all Android-applicable desktop `app-nsh` settings (Appearance: dark mode, accent presets, rounded/square corners, comfortable/compact density, extensions, hidden files; Browsing & Behavior: default sort/direction, folders-first, single/double-tap open, foldable dual-pane policy, delete confirmation, toasts; Search: Smart Case, default regex, include hidden/external; Transfer & P2P: device name, signaling URL/local-only token, conflict policy rename/replace/skip, auto-resume, Wi-Fi guard, checksum algorithm; External Storage & SAF / Share Inbox / Storage Analyzer; Language zh-CN/en & About).
   * **Gesture Isolation**: Outer 4-screen `PanResponder` horizontal swipe isolates itself from inner horizontal scrollers (Top Volume Tabs, Breadcrumbs, PreviewToolbar) and vertical scrolls.
2. **Direct Reuse of PC Pure-TS Search Core**:
   * `app-android/src/searchEngine.ts` mirrors `app-nsh/src/state.ts::sortEntriesForPane` and `app-nsh/src/components/Overlays.tsx::MultiSearchOverlay` (`Smart Case`, `RegExp`, guided tokens `ext:` / `size>` / `size<` / `contains:` / `modified:`, multi-word AND matching, and match highlight spans).
3. **Complete Local ↔ External Drive File Operations**:
   * Full Copy, Cut, Paste (with distinct Copy/Cut floating paste bar and configurable `rename` / `replace` / `skip` conflict policy enforced in `OperationDispatcher`), Rename, Permanent Delete, New Folder, Compress ZIP, Multi-Select, and 1-tap Send to External Drive / Paired PC.
4. **Verification (2026-12-06)**:
   * `cd app-android && nsh check` → `exit 0`.
   * `cd app-android && nsh test` → `6 tests: 6 passed, 0 failed` (including real touch swipe `Home → Browse → Transfer → Settings → Transfer`, Top Volume Tabs, Local ↔ SSD Cut/Paste & conflict policies, PC Smart Case & Regex search, and PC-ported settings live UI effects).
   * `cd app-android && nsh build` → `exit 0`.

---

## Addendum B (2026-12-06): Standard ISO/IEC 18004 QR Pairing, LAN UDP Discovery (19428) & 6-Digit Short Pairing Code

To make PC ↔ Android pairing effortless on the same Wi-Fi without copying 240-character invite URIs by hand while preserving full OwlPeer v1 Ed25519 + X25519 + ChaCha20-Poly1305 E2EE security:

1. **ISO/IEC 18004 Standard QR Code (Shared Pure-TS Encoder + Android `rqrr` Decoder)**:
   * Both desktop (`app-nsh/src/qrEncoder.ts`) and mobile (`app-android/src/qrEncoder.ts`) encode `owlpeer://offer?v=1&...` into standards-compliant ISO/IEC 18004 Byte Mode QR matrices (Versions 1–20, EC Level M with auto fallback to L, Reed-Solomon GF(256), 8-mask penalty evaluation, BCH format/version bits, and `>= 4`-module quiet zone).
   * Android `owl-android-native` decodes real QR images via `rqrr` + minimal `image` (`jpeg`/`png`), supporting both system camera capture (`MediaStore.ACTION_IMAGE_CAPTURE` via NSH's `FilesProvider`) and picking an image from Gallery.
2. **LAN UDP Auto-Discovery Protocol (Port `19428`)**:
   * **Probe** (`Client → 255.255.255.255:19428`): `{"t":"owlpeer_discover_v1","nonce":"<str>"}`.
   * **Reply** (`Host → Client source addr`): `{"t":"owlpeer_here_v1","nonce":"<str>","hostId":"owl_...","name":"...","pub":"<ed25519_b64url>","port":<tcp_port>,"direct":["192.168.x.y:19427"]}`.
   * **Secret Hygiene**: Discovery broadcasts and replies NEVER contain `pair_token`, `pairCode`, or relay bearer tokens.
   * **Non-blocking Lifecycle**: `OwlHost` binds UDP `19428` alongside its non-loopback TCP listener; UDP bind failure only logs a warning and never blocks TCP hosting. Windows Firewall UAC `allow_script` adds inbound allow rules for both TCP `<port>` and UDP `19428`.
3. **6-Digit Short Pairing Code (`pairCode`) with Anti-Brute-Force Protection**:
   * `HostShared::issue_token_pair` generates both the full 18-byte `pair_token` and a cryptographically uniform 6-digit numeric `pairCode` (`000000`–`999999`, single-use, 10-minute TTL).
   * `ClientHello.tok` accepts either the full `pair_token` or the 6-digit `pairCode` (whitespace stripped), hashing the exact client-submitted value into the Ed25519-signed transcript hash `th` so E2EE channel strength is unchanged.
   * **5-Strike Anti-Brute-Force Guard**: Submitting an invalid 6-digit short code increments the failure counter on active offers; upon reaching **5 failed attempts**, the offer is immediately invalidated and must be re-issued on the host.
   * Consuming an offer via either full token or 6-digit code atomically invalidates both forms.
