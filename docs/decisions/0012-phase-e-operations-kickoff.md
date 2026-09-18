# 0012：阶段 E 全文件操作（整阶段范围）

日期：2026-09-18

## 状态

**已关闭。** 整阶段范围见下文；设备验收与后补项见 [0013](0013-phase-e-operations-acceptance.md)（2026-09-18 Villa 有条件通过）。

退出标准见 `docs/delivery-plan.md`。

## 必须交付

1. **OperationPlan 唯一写入路径**：所有 UI 意图经 `DispatchRouter`；禁止 UI 直接 `IFileOperation`。
2. **Rename**（单文件 + 合理的批量/连续重命名入口）。
3. **Copy / Move**：含同目录冲突策略（至少：取消 / 替换 / 保留两者之一的可测行为）；外部拖入在 E 可转为 Copy plan（不再仅提示）。
4. **Delete → 回收站**（默认）与 **永久删除**（二次确认）；**Restore** from recycle 若 Shell 能力允许。
5. **Hard link / symbolic link**（capability 不允许则禁用并说明原因）。
6. **Clipboard / Yank**：复制与剪切语义，粘贴到当前目录生成 plan。
7. **Task Dock**：Queued/Running/Progress/WaitingForConflict/Cancelled/Succeeded/Failed；支持取消与重试（按 executor 声明的取消语义）。
8. **Shell 打开**：用系统默认应用打开选中项（只读 shell execute，不经 OperationPlan 写入亦可，但须走 platform adapter）。

## 约束

* `--locked --offline`；不改 `vendor/`。
* 危险操作先形成可显示 plan；默认删除进回收站。
* 自动化测试覆盖 plan 路由与至少一组 temp-dir 上的 copy/rename/recycle 效果（可复用 WindowsShellExecutor 测试风格）。
* 每完成一个逻辑切片可提交；最终须 clippy `-D warnings`、相关 test、`git diff --check` 通过，并启动应用供 Villa 验收。

## 复用

* `yazi-gui-bridge`：`DispatchRouter`、`TaskCenter`、`NormalizedTaskEvent`
* `yazi-gui-platform-windows`：`WindowsShellExecutor`（copy/rename/recycle 已有）
* `docs/platform-operation-contract.md`
