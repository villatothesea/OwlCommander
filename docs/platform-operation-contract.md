# 平台操作、删除与线程模型决策

本文件在任何文件写入、拖放或 TaskCenter 实现前生效。它解决三项必须先固定的决策：唯一操作执行权、非本地位置的删除语义，以及 Windows COM/OLE 的线程模型。

## 1. 唯一 `OperationDispatcher`

`yazi-gui-application` 将用户意图转换成不可变 `OperationPlan`，但不直接执行。`yazi-gui-bridge::OperationDispatcher` 是唯一能够启动写入任务的对象；一个 plan 只会绑定一个 executor，并只会产生一个 `TaskId`。

```text
UI intent
  → PlanBuilder（预检、capability、冲突、用户决议）
  → OperationDispatcher::dispatch(plan)
  → WindowsShellExecutor | YaziVfsExecutor | PluginExecutor
  → NormalizedTaskEvent stream
  → TaskCenter + watcher reconciliation
```

禁止以下行为：UI 直接调用 `IFileOperation`；Yazi actor 直接写文件后再请求 Shell；同一 copy/move/delete 同时投递 scheduler 和 COM。Yazi 的 operation/task 模型仍提供 plan、进度、取消、重试、错误和 watcher 协调的抽象；executor 仅由 location/provider 决定。

### 1.1 executor 路由

| `Location` / capability | executor | 理由 |
|---|---|---|
| 本地 NTFS/FAT/exFAT 路径，且 Windows Shell namespace 可解析 | `WindowsShellExecutor` | 使用 `IFileOperation` 获得回收站、系统冲突、ACL/Shell 行为和 Explorer 一致性。 |
| UNC、映射驱动器 | 先做 Shell capability probe；支持则 `WindowsShellExecutor`，否则 `YaziVfsExecutor` | 不能假定网络位置有回收站或 Shell 可用。 |
| `trash://` | `TrashExecutor` | restore、empty、永久清理仅使用 trash provider API。 |
| `remote://`、SFTP、其他 Yazi VFS | `YaziVfsExecutor` | provider 是文件系统权威；保留其 copy/upload/download/rename 语义。 |
| archive/disk image 或只读 VFS | 无写 executor | PlanBuilder 返回 `Unsupported`，UI 禁用动作并给出原因。 |
| 明确允许写入的 plugin provider | `PluginExecutor` | 只允许 provider 声明的 operation capability。 |

`NormalizedTaskEvent` 统一 `Queued/Running/Progress/WaitingForConflict/Cancelled/Succeeded/Failed`。COM progress、Yazi `Transmit`、plugin progress 都在 adapter 内映射；UI 永不依赖某个 executor 的原始事件。

### 1.2 操作计划

```rust
struct OperationPlan {
    id: PlanId,
    kind: OperationKind,
    sources: Vec<Location>,
    destination: Option<Location>,
    executor: ExecutorKind,
    capabilities: PlanCapabilities,
    conflict_policy: ConflictPolicy,
    deletion: Option<DeletionDisposition>,
    cancellation: CancellationPolicy,
    confirmation: ConfirmationRequirement,
    expected_effects: Vec<WatchExpectation>,
}
```

PlanBuilder 必须在提交前把 executor 和 `DeletionDisposition` 固定并显示给用户。冲突在执行前能判定时先决议；执行途中才发现的冲突转为 `WaitingForConflict`，由同一 TaskCenter 对话框恢复。取消语义由 executor 声明：立即可取消、在当前单文件完成后取消、不可安全取消；UI 不能假装立即停止。

## 2. 删除、回收站与不可恢复操作

“默认删除进入回收站”仅在计划的 `DeletionDisposition::Recycle` 被 capability probe 确认时成立。所有 provider 必须显式返回：

```rust
enum DeleteCapability {
    Recycle { restore: bool, empty: bool },
    Permanent { supported: bool },
    Unsupported { reason: SharedString },
}
```

| 位置 | 默认删除 | GUI | 永久删除 |
|---|---|---|---|
| 本地 Shell 文件系统 | Recycle | `AlertDialog` 说明会移入 Windows 回收站；支持打开/恢复/清空 | 仅 Shift+Delete 或菜单的危险 action；二次确认 |
| UNC / 网络 share | capability probe 通过则 recycle；否则不执行默认删除 | dialog 明确“此位置无回收站，将永久删除”；用户必须选择 `Delete permanently` | 仅明确确认后 |
| `trash://` | 不适用 | “Restore” 和 “Empty”; Empty 为危险 action | Empty 前确认 |
| remote VFS | provider 报 recycle 才可回收；否则显示 provider 永久删除语义 | 不把远程删除伪装成本机回收站 | provider supports + confirm |
| archive / readonly VFS | disabled | 菜单禁用并显示原因 | disabled |

`OperationPlan` 保存该 disposition、provider、可恢复性和确认文案。用户不能通过“默认 Delete”在不具备回收站的位置无意永久删除。

## 3. COM/OLE/GPUI 线程模型

### 3.1 线程角色

| 线程/运行时 | Apartment | 责任 | 禁止 |
|---|---|---|---|
| GPUI UI thread | STA，带 Windows message pump | 窗口、输入、GPUI render、`IDropTarget`、拖放视觉状态、dialog、将 platform request 发送给 broker | 阻塞文件 I/O、等待 COM operation、同步缩略图/PDF 解码 |
| `WindowsComBroker` dedicated thread | STA，初始化 `CoInitializeEx(COINIT_APARTMENTTHREADED)`，持续 message pump | `IFileOperation`、Shell item、Recycle Bin、OLE `IDataObject` 转换、Shell dialogs/property UI | 直接修改 GPUI entity 或在 Tokio worker 运行 |
| Tokio/Yazi scheduler | MTA/无 COM 假设 | VFS、扫描、MIME、预览解码、Yazi task、缓存、plugin worker | 调用 STA-bound Shell interface 或保存 UI/COM interface 指针 |

`WindowsComBroker` 通过 request channel 接收序列化 `PlatformRequest`，并通过 `NormalizedTaskEvent` / `PlatformEvent` 回传。COM interface、`IDataObject` 和 HWND 不能跨线程保存；只跨线程传路径、PIDL 的可序列化替代、drop descriptor、operation plan 与结果 DTO。

### 3.2 拖放

* 外部 Explorer → GPUI：UI-thread 的 `IDropTarget` 接收 OLE callback，抽取 `CF_HDROP`/Shell descriptor 后立即转换为 `ExternalDropPayload`；复杂 Shell data 的解析通过 broker，回到 UI 的仅是 DTO。
* GPUI → Explorer：从 `DragPayload::Entries` 构造短生命周期 `IDataObject`；生命周期由 UI-thread OLE drag loop 管理，operation 真正执行后仍经过 OperationDispatcher。
* GPUI 内部：使用 GPUI `on_drag` / `drag_over` / `on_drop` 表达视觉；drop 时仅提交 plan，不直接移动文件。

### 3.3 取消与回环

COM broker 收到取消时使用 executor 能提供的取消路径，并将实际状态映射回 task。每个 plan 写入 `expected_effects`（来源、目标、短期 revision/时间窗）；watcher 先尝试消费匹配事件，随后正常刷新 folder snapshot。未匹配或超窗事件都按外部变更处理。这样不会因为“忽略所有自己产生的 watcher 事件”而错过失败/部分完成，也不会重复应用 UI mutation。

## 4. POC 验收

阶段 A 必须完成以下最小实验，并将日志/结果写入 `docs/decisions/`：

1. GPUI UI thread + broker STA 启动、关闭、异常回收，不死锁。
2. `IFileOperation` local copy/move/rename/recycle 的 progress、冲突和取消映射。
3. Explorer ↔ GPUI 拖放，含 Ctrl/Shift/Alt 效果、UNC 目标和取消。
4. UNC、只读位置、`trash://`、mock remote/archive provider 的 `DeleteCapability` 与 dialog 文案。
5. watcher 回环：本应用 copy/move/delete 与外部 Explorer 同时修改，最终 snapshot 与磁盘一致且 selection 不误移。

这些 POC 通过前，阶段 B 不得以“已确定”假设 COM、回收站或操作 executor 的具体实现。
