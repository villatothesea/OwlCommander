import { getArchiveMembers, resolveLocation } from "./mockData";
import { inferCategoryForEntry } from "./searchEngine";
import type {
  ConflictPolicy,
  ExternalVolume,
  FileEntry,
  OperationIntent,
  OperationPlan,
  OperationResult,
  PeerDevice,
  TransferTask,
} from "./types";

export interface DispatcherContext {
  fs: Record<string, FileEntry[]>;
  volumes: ExternalVolume[];
  peers: PeerDevice[];
  transfers: TransferTask[];
  defaultConflictPolicy?: ConflictPolicy;
  setFs: (next: Record<string, FileEntry[]>) => void;
  setVolumes: (next: ExternalVolume[]) => void;
  setTransfers: (next: TransferTask[]) => void;
}

let planSeq = 1;

function nextId(prefix: string): string {
  planSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${planSeq}`;
}

function nowTimeLabel(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `今天 ${hh}:${mm}`;
}

function fakeSha256(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i++) {
    h1 = Math.imul(h1 ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (seed.charCodeAt(i) + i * 7), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`.repeat(4);
}

function deduplicateName(name: string, existingNames: Set<string>, isDir: boolean): string {
  if (!existingNames.has(name.toLowerCase())) return name;
  const dot = !isDir ? name.lastIndexOf(".") : -1;
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 1; i < 999; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!existingNames.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem}_${Date.now()}${ext}`;
}

/**
 * Step 1 of the OwlCommander write pipeline:
 * Intent -> OperationPlan (validates Location capabilities, safety rules, and busy volume guards).
 */
export function planOperation(
  intent: OperationIntent,
  ctx: Pick<DispatcherContext, "volumes" | "peers" | "transfers">,
): OperationPlan {
  const id = nextId("plan");

  switch (intent.kind) {
    case "mkdir": {
      const loc = resolveLocation(intent.parentUri, ctx.volumes, ctx.peers);
      const executor =
        loc.scheme === "owlpeer"
          ? "owlpeer_p2p"
          : loc.scheme === "local"
            ? "local_fs"
            : "saf_volume";
      const cleanName = intent.name.trim();
      let blockedReason: string | undefined;
      if (!cleanName || /[\\/:*?"<>|]/.test(cleanName)) {
        blockedReason = "文件夹名称包含非法字符或为空";
      } else if (!loc.capabilities.canWrite) {
        blockedReason = loc.capabilities.requiresSafGrant
          ? "需先完成 Android SAF 目录树授权才可写入该外接设备"
          : "当前目录不支持写入操作";
      }
      return {
        id,
        intent,
        executor,
        reversible: false,
        blockedReason,
        summary: `在 ${loc.displayName} 新建文件夹「${cleanName || "未命名"}」`,
      };
    }

    case "rename": {
      const parentUri = intent.entryUri.slice(0, intent.entryUri.lastIndexOf("/"));
      const loc = resolveLocation(parentUri, ctx.volumes, ctx.peers);
      const executor =
        loc.scheme === "owlpeer"
          ? "owlpeer_p2p"
          : loc.scheme === "local"
            ? "local_fs"
            : "saf_volume";
      const cleanName = intent.newName.trim();
      let blockedReason: string | undefined;
      if (!cleanName || /[\\/:*?"<>|]/.test(cleanName)) {
        blockedReason = "新名称包含非法字符或为空";
      } else if (!loc.capabilities.canRename) {
        blockedReason = "当前位置不支持重命名";
      }
      return {
        id,
        intent,
        executor,
        reversible: false,
        blockedReason,
        summary: `重命名为「${cleanName}」`,
      };
    }

    case "delete_permanent": {
      const first = intent.entries[0];
      const loc = first
        ? resolveLocation(first.parentUri, ctx.volumes, ctx.peers)
        : resolveLocation("local:///storage/emulated/0", ctx.volumes, ctx.peers);
      const executor =
        loc.scheme === "owlpeer"
          ? "owlpeer_p2p"
          : loc.scheme === "local"
            ? "local_fs"
            : "saf_volume";
      return {
        id,
        intent,
        executor,
        reversible: false,
        warning: "Android 端无系统回收站，删除操作将永久移除文件且不可撤销。",
        blockedReason: intent.entries.length === 0 ? "未选择任何文件" : undefined,
        summary: `永久删除 ${intent.entries.length} 项（不可恢复）`,
      };
    }

    case "compress_zip": {
      const loc = resolveLocation(intent.parentUri, ctx.volumes, ctx.peers);
      const executor =
        loc.scheme === "local" ? "local_fs" : loc.scheme === "owlpeer" ? "owlpeer_p2p" : "saf_volume";
      return {
        id,
        intent,
        executor,
        reversible: false,
        blockedReason: !loc.capabilities.canWrite
          ? "当前位置不可写，无法创建压缩包"
          : intent.entries.length === 0
            ? "未选择要压缩的项目"
            : undefined,
        summary: `压缩 ${intent.entries.length} 项为 ${intent.archiveName}`,
      };
    }

    case "extract_archive": {
      const targetLoc = resolveLocation(intent.targetDirUri, ctx.volumes, ctx.peers);
      const executor =
        targetLoc.scheme === "local"
          ? "local_fs"
          : targetLoc.scheme === "owlpeer"
            ? "owlpeer_p2p"
            : "saf_volume";
      let blockedReason: string | undefined;
      if (targetLoc.scheme === "category") {
        blockedReason = "分类视图为虚拟聚合目录，请先切换到具体文件夹再解压";
      } else if (!targetLoc.capabilities.canWrite) {
        blockedReason = targetLoc.capabilities.requiresSafGrant
          ? "需先授予目标外接设备 SAF 写入权限才可解压"
          : "当前目录不支持写入，无法解压";
      } else if (Array.isArray(intent.memberPaths) && intent.memberPaths.length === 0) {
        blockedReason = "未勾选任何压缩包内项目";
      }
      const countLabel =
        intent.memberPaths === "all" ? "全部内容" : `${intent.memberPaths.length} 项`;
      return {
        id,
        intent,
        executor,
        reversible: false,
        blockedReason,
        summary: `解压 ${intent.archiveEntry.name}（${countLabel}）→ ${intent.targetLabel}`,
      };
    }

    case "copy_or_move": {
      const targetLoc = resolveLocation(intent.targetDirUri, ctx.volumes, ctx.peers);
      const isPeerTarget = targetLoc.scheme === "owlpeer";
      const isPeerSource = intent.entries.some((e) => e.uri.startsWith("owlpeer://"));
      const isExternal =
        targetLoc.scheme === "external_ssd" ||
        targetLoc.scheme === "external_usb" ||
        targetLoc.scheme === "external_sd" ||
        intent.entries.some(
          (e) =>
            e.uri.startsWith("ssd://") ||
            e.uri.startsWith("usb://") ||
            e.uri.startsWith("sd://"),
        );
      const executor =
        isPeerTarget || isPeerSource ? "owlpeer_p2p" : isExternal ? "saf_volume" : "local_fs";
      let blockedReason: string | undefined;
      if (intent.entries.length === 0) {
        blockedReason = "未选择任何项目";
      } else if (targetLoc.scheme === "category") {
        blockedReason = "分类视图为虚拟聚合目录，请选择具体文件夹作为目标位置";
      } else if (!targetLoc.capabilities.canWrite) {
        if (targetLoc.scheme === "owlpeer") {
          blockedReason = "目标设备当前处于对称 NAT 受阻或离线状态，拒绝经中继转发文件流量";
        } else {
          blockedReason = targetLoc.capabilities.requiresSafGrant
            ? "目标外接设备尚未授予 SAF 写入权限"
            : "目标位置不可写";
        }
      }
      return {
        id,
        intent,
        executor,
        reversible: false,
        blockedReason,
        summary: `${intent.mode === "move" ? "剪切/移动" : "复制"} ${intent.entries.length} 项 → ${intent.targetLabel}`,
      };
    }

    case "send_to_peer": {
      let blockedReason: string | undefined;
      if (intent.entries.length === 0) {
        blockedReason = "未选择要发送的文件";
      } else if (intent.peer.transport === "symmetric_nat_blocked") {
        blockedReason =
          "双方处于对称 NAT 无法打洞；依据零中继文件流量原则已中止传输，请切换同 Wi-Fi / 手机热点或 Tailscale";
      } else if (intent.peer.transport === "offline") {
        blockedReason = `${intent.peer.name} 当前离线`;
      }
      return {
        id,
        intent,
        executor: "owlpeer_p2p",
        reversible: false,
        blockedReason,
        summary: `直连发送 ${intent.entries.length} 项 → ${intent.peer.name}（中继文件流量 0 B）`,
      };
    }

    case "eject_volume": {
      const vol = ctx.volumes.find((v) => v.id === intent.volumeId);
      if (!vol || !vol.attached) {
        return {
          id,
          intent,
          executor: "volume_manager",
          reversible: false,
          blockedReason: "该外接设备未连接或已弹出",
          summary: "安全弹出外接设备",
        };
      }
      const activeTransfers = ctx.transfers.filter(
        (t) =>
          (t.volumeId === vol.id ||
            t.sourceUri.startsWith(vol.rootUri) ||
            t.targetUri.startsWith(vol.rootUri)) &&
          (t.status === "transferring" || t.status === "negotiating" || t.status === "verifying"),
      );
      if (activeTransfers.length > 0 && !intent.forcePauseTransfers) {
        return {
          id,
          intent,
          executor: "volume_manager",
          reversible: false,
          warning: `检测到 ${activeTransfers.length} 个正在读写该卷的传输任务，直接拔出可能导致 exFAT 数据损坏`,
          blockedReason: `外接卷「${vol.label}」正在传输中，请先暂停传输再安全弹出`,
          summary: `安全弹出 ${vol.label}`,
        };
      }
      return {
        id,
        intent,
        executor: "volume_manager",
        reversible: false,
        summary: `刷新缓冲区并安全弹出 ${vol.label}`,
      };
    }
  }
}

/**
 * Step 2 of the OwlCommander write pipeline:
 * OperationDispatcher -> Executor (single authoritative mutation path).
 */
export function dispatchOperation(intent: OperationIntent, ctx: DispatcherContext): OperationResult {
  const plan = planOperation(intent, ctx);
  if (plan.blockedReason) {
    return { ok: false, plan, message: plan.blockedReason };
  }

  switch (intent.kind) {
    case "mkdir": {
      const name = intent.name.trim();
      const list = ctx.fs[intent.parentUri] ?? [];
      if (list.some((e) => e.name.toLowerCase() === name.toLowerCase())) {
        return { ok: false, plan, message: `已存在同名项目「${name}」` };
      }
      const newUri = `${intent.parentUri}/${name}`;
      const created: FileEntry = {
        id: newUri,
        name,
        uri: newUri,
        parentUri: intent.parentUri,
        kind: "dir",
        size: 0,
        modifiedAt: nowTimeLabel(),
        modifiedEpoch: Date.now(),
        ext: "",
        itemCount: 0,
      };
      ctx.setFs({
        ...ctx.fs,
        [intent.parentUri]: [created, ...list],
        [newUri]: [],
      });
      return { ok: true, plan, message: `已创建文件夹「${name}」` };
    }

    case "rename": {
      const parentUri = intent.entryUri.slice(0, intent.entryUri.lastIndexOf("/"));
      const list = ctx.fs[parentUri] ?? [];
      const target = list.find((e) => e.uri === intent.entryUri);
      if (!target) return { ok: false, plan, message: "未找到要重命名的项目" };
      const newName = intent.newName.trim();
      if (list.some((e) => e.uri !== target.uri && e.name.toLowerCase() === newName.toLowerCase())) {
        return { ok: false, plan, message: `目标名称「${newName}」已存在` };
      }
      const newUri = `${parentUri}/${newName}`;
      const dot = target.kind === "file" ? newName.lastIndexOf(".") : -1;
      const updatedEntry: FileEntry = {
        ...target,
        id: newUri,
        uri: newUri,
        name: newName,
        ext: dot > 0 ? newName.slice(dot + 1).toLowerCase() : target.ext,
        modifiedAt: nowTimeLabel(),
        modifiedEpoch: Date.now(),
      };
      const nextFs: Record<string, FileEntry[]> = {
        ...ctx.fs,
        [parentUri]: list.map((e) => (e.uri === target.uri ? updatedEntry : e)),
      };
      if (target.kind === "dir" && nextFs[target.uri]) {
        nextFs[newUri] = nextFs[target.uri].map((child) => ({
          ...child,
          parentUri: newUri,
          uri: `${newUri}/${child.name}`,
          id: `${newUri}/${child.name}`,
        }));
        delete nextFs[target.uri];
      }
      ctx.setFs(nextFs);
      return { ok: true, plan, message: `已重命名为「${newName}」` };
    }

    case "delete_permanent": {
      const removeSet = new Set(intent.entries.map((e) => e.uri));
      const nextFs: Record<string, FileEntry[]> = {};
      for (const [dirUri, items] of Object.entries(ctx.fs)) {
        if (removeSet.has(dirUri)) continue;
        nextFs[dirUri] = items.filter((e) => !removeSet.has(e.uri));
      }
      ctx.setFs(nextFs);
      return {
        ok: true,
        plan,
        message: `已永久删除 ${intent.entries.length} 项（Android 无系统回收站）`,
      };
    }

    case "compress_zip": {
      const list = ctx.fs[intent.parentUri] ?? [];
      const totalSize = intent.entries.reduce((acc, e) => acc + Math.max(e.size, 4096), 0);
      const zipName = intent.archiveName.endsWith(".zip")
        ? intent.archiveName
        : `${intent.archiveName}.zip`;
      const zipUri = `${intent.parentUri}/${zipName}`;
      const created: FileEntry = {
        id: zipUri,
        name: zipName,
        uri: zipUri,
        parentUri: intent.parentUri,
        kind: "file",
        size: Math.round(totalSize * 0.72),
        modifiedAt: nowTimeLabel(),
        modifiedEpoch: Date.now(),
        ext: "zip",
        category: "archives",
        sha256: fakeSha256(zipUri),
      };
      ctx.setFs({
        ...ctx.fs,
        [intent.parentUri]: [created, ...list.filter((e) => e.uri !== zipUri)],
      });
      return { ok: true, plan, message: `已打包生成 ${zipName}` };
    }

    case "extract_archive": {
      const policy: ConflictPolicy = intent.conflictPolicy ?? ctx.defaultConflictPolicy ?? "rename";
      const allMembers = getArchiveMembers(intent.archiveEntry);
      const selectedMembers =
        intent.memberPaths === "all"
          ? allMembers
          : allMembers.filter((m) => intent.memberPaths.includes(m.path));
      if (selectedMembers.length === 0) {
        return { ok: false, plan, message: "压缩包内未找到可提取的项目" };
      }

      const nextFs: Record<string, FileEntry[]> = { ...ctx.fs };
      const targetList = [...(nextFs[intent.targetDirUri] ?? [])];
      const existingLower = new Set(targetList.map((x) => x.name.toLowerCase()));
      const nowLabel = nowTimeLabel();
      let extractedCount = 0;

      for (const member of selectedMembers) {
        let finalName = member.name;
        if (existingLower.has(finalName.toLowerCase())) {
          if (policy === "skip") continue;
          if (policy === "rename") {
            finalName = deduplicateName(finalName, existingLower, member.kind === "dir");
          }
        }
        const destUri = `${intent.targetDirUri}/${finalName}`;
        const createdBase: FileEntry = {
          id: destUri,
          name: finalName,
          uri: destUri,
          parentUri: intent.targetDirUri,
          kind: member.kind,
          size: member.size,
          modifiedAt: nowLabel,
          modifiedEpoch: Date.now(),
          ext: member.ext,
          previewText: member.previewText,
          imageMeta: member.imageMeta,
          sha256: fakeSha256(destUri),
        };
        const created: FileEntry = {
          ...createdBase,
          category: inferCategoryForEntry(createdBase),
        };
        const replaceIdx = targetList.findIndex((x) => x.name.toLowerCase() === finalName.toLowerCase());
        if (replaceIdx >= 0) {
          targetList[replaceIdx] = created;
        } else {
          targetList.unshift(created);
          existingLower.add(finalName.toLowerCase());
        }
        extractedCount += 1;
      }

      nextFs[intent.targetDirUri] = targetList;
      ctx.setFs(nextFs);
      return {
        ok: true,
        plan,
        message: `已解压 ${extractedCount} 项到 ${intent.targetLabel}`,
      };
    }

    case "copy_or_move": {
      const policy: ConflictPolicy = intent.conflictPolicy ?? ctx.defaultConflictPolicy ?? "rename";
      const nextFs: Record<string, FileEntry[]> = { ...ctx.fs };
      const targetList = [...(nextFs[intent.targetDirUri] ?? [])];
      const existingLower = new Set(targetList.map((x) => x.name.toLowerCase()));
      const createdTransfers: TransferTask[] = [];
      const targetLoc = resolveLocation(intent.targetDirUri, ctx.volumes, ctx.peers);
      let writtenCount = 0;
      let skippedCount = 0;

      for (const entry of intent.entries) {
        const sameDir = entry.parentUri === intent.targetDirUri;
        if (sameDir && intent.mode === "move") {
          skippedCount += 1;
          continue;
        }
        const hasConflict = existingLower.has(entry.name.toLowerCase());
        let finalName = entry.name;

        if (hasConflict) {
          if (policy === "skip") {
            skippedCount += 1;
            continue;
          }
          if (policy === "rename" || sameDir) {
            finalName = deduplicateName(entry.name, existingLower, entry.kind === "dir");
          }
        }

        const destUri = `${intent.targetDirUri}/${finalName}`;
        const nowLabel = nowTimeLabel();
        const copied: FileEntry = {
          ...entry,
          id: destUri,
          name: finalName,
          uri: destUri,
          parentUri: intent.targetDirUri,
          modifiedAt: nowLabel,
          modifiedEpoch: Date.now(),
        };

        const replaceIdx = targetList.findIndex((x) => x.name.toLowerCase() === finalName.toLowerCase());
        if (replaceIdx >= 0) {
          targetList[replaceIdx] = copied;
        } else {
          targetList.unshift(copied);
          existingLower.add(finalName.toLowerCase());
        }

        // Preserve nested directory children if copying/moving a folder
        if (entry.kind === "dir" && nextFs[entry.uri]) {
          nextFs[destUri] = nextFs[entry.uri].map((child) => ({
            ...child,
            parentUri: destUri,
            uri: `${destUri}/${child.name}`,
            id: `${destUri}/${child.name}`,
          }));
        }

        // For Cut/Move: delete source ONLY after target write succeeded
        if (intent.mode === "move" && !sameDir) {
          nextFs[entry.parentUri] = (nextFs[entry.parentUri] ?? []).filter((x) => x.uri !== entry.uri);
          if (entry.kind === "dir") delete nextFs[entry.uri];
        }
        writtenCount += 1;

        if (plan.executor === "owlpeer_p2p" || plan.executor === "saf_volume") {
          const sourceLoc = resolveLocation(entry.parentUri, ctx.volumes, ctx.peers);
          const peer =
            ctx.peers.find((p) => p.hostId === targetLoc.peerId) ??
            ctx.peers.find((p) => p.hostId === sourceLoc.peerId);
          const txId = nextId("tx");
          const size = Math.max(entry.size, 1_048_576);
          const isExternal = plan.executor === "saf_volume";
          createdTransfers.push({
            id: txId,
            fileName: finalName,
            sourceUri: entry.uri,
            targetUri: destUri,
            targetDirUri: intent.targetDirUri,
            sourceLabel: sourceLoc.displayName,
            targetLabel: targetLoc.displayName,
            direction: isExternal
              ? "external_copy"
              : targetLoc.scheme === "owlpeer"
                ? "upload"
                : "download",
            totalBytes: size,
            transferredBytes: size,
            offsetBytes: size,
            chunkSizeBytes: 262_144,
            speedBps: isExternal
              ? 315_000_000
              : peer?.transport === "lan_direct"
                ? 72_000_000
                : 18_400_000,
            sha256Expected: entry.sha256 ?? fakeSha256(destUri),
            sha256Verified: true,
            transport: isExternal ? "usb_otg" : (peer?.transport ?? "lan_direct"),
            fileBytesViaRelay: 0,
            status: "completed",
            volumeId: targetLoc.volumeId ?? sourceLoc.volumeId,
            peerId: peer?.hostId,
            startedAt: nowLabel,
            completedAt: nowLabel,
          });
        }
      }

      nextFs[intent.targetDirUri] = targetList;
      ctx.setFs(nextFs);
      if (createdTransfers.length > 0) {
        ctx.setTransfers([...createdTransfers, ...ctx.transfers]);
      }

      const verb = intent.mode === "move" ? "移动" : "复制";
      const skipNote = skippedCount > 0 ? `（跳过 ${skippedCount} 项同名冲突）` : "";
      return {
        ok: true,
        plan,
        message:
          plan.executor === "owlpeer_p2p"
            ? `已直连${verb} ${writtenCount} 项 → ${intent.targetLabel}（中继流量 0 B）${skipNote}`
            : `已${verb} ${writtenCount} 项 → ${intent.targetLabel}${skipNote}`,
        createdTransferIds: createdTransfers.map((t) => t.id),
      };
    }

    case "send_to_peer": {
      const targetDir = intent.targetDirUri || intent.peer.rootUri;
      const nextFs: Record<string, FileEntry[]> = { ...ctx.fs };
      const targetList = [...(nextFs[targetDir] ?? [])];
      const createdTransfers: TransferTask[] = [];
      const nowLabel = nowTimeLabel();

      for (const entry of intent.entries) {
        const destUri = `${targetDir}/${entry.name}`;
        const copied: FileEntry = {
          ...entry,
          id: destUri,
          uri: destUri,
          parentUri: targetDir,
          modifiedAt: nowLabel,
          modifiedEpoch: Date.now(),
        };
        if (!targetList.some((x) => x.name === entry.name)) {
          targetList.unshift(copied);
        }
        const size = Math.max(entry.size, 2_097_152);
        const isLarge = size > 100_000_000;
        const partial = isLarge ? Math.floor(size * 0.35) : size;
        createdTransfers.push({
          id: nextId("tx"),
          fileName: entry.name,
          sourceUri: entry.uri,
          targetUri: destUri,
          targetDirUri: targetDir,
          sourceLabel: "本机存储",
          targetLabel: intent.peer.name,
          direction: "upload",
          totalBytes: size,
          transferredBytes: partial,
          offsetBytes: partial,
          chunkSizeBytes: 262_144,
          speedBps: intent.peer.transport === "lan_direct" ? 68_500_000 : 21_200_000,
          sha256Expected: entry.sha256 ?? fakeSha256(destUri),
          sha256Verified: !isLarge,
          transport: intent.peer.transport,
          fileBytesViaRelay: 0,
          status: isLarge ? "transferring" : "completed",
          peerId: intent.peer.hostId,
          startedAt: nowLabel,
          completedAt: isLarge ? undefined : nowLabel,
        });
      }

      nextFs[targetDir] = targetList;
      ctx.setFs(nextFs);
      ctx.setTransfers([...createdTransfers, ...ctx.transfers]);
      return {
        ok: true,
        plan,
        message: `已加入直连传输队列：${intent.entries.length} 项 → ${intent.peer.name}（中继文件流量 0 B）`,
        createdTransferIds: createdTransfers.map((t) => t.id),
      };
    }

    case "eject_volume": {
      const vol = ctx.volumes.find((v) => v.id === intent.volumeId)!;
      if (intent.forcePauseTransfers) {
        ctx.setTransfers(
          ctx.transfers.map((t) =>
            (t.volumeId === vol.id ||
              t.sourceUri.startsWith(vol.rootUri) ||
              t.targetUri.startsWith(vol.rootUri)) &&
            t.status === "transferring"
              ? { ...t, status: "paused", speedBps: 0 }
              : t,
          ),
        );
      }
      ctx.setVolumes(
        ctx.volumes.map((v) =>
          v.id === vol.id ? { ...v, attached: false, ejectState: "ejected" } : v,
        ),
      );
      return {
        ok: true,
        plan,
        message: `已安全卸载「${vol.label}」，现在可以放心拔出设备`,
      };
    }
  }
}
