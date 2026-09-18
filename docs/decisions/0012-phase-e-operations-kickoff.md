# 0012：阶段 E 全文件操作启动

日期：2026-09-18

## 背景

阶段 D 的 FileViewport（虚拟化、选择、缩略图）已由 Villa 确认。Explorer 双向拖放手测仍是 D 的最后一道设备门；**真正的写入语义属于阶段 E**。

桥接层已具备：

* `DispatchRouter::plan` / `dispatch` / `execute_windows_plan`
* `WindowsShellExecutor`（`IFileOperation` copy / rename / recycle）
* `TaskCenter` 与 `NormalizedTaskEvent`

尚未接线：UI 意图、确认对话框、任务 Dock 展示、冲突策略、yank/clipboard、批量重命名、回收站恢复。

## 第一刀（本决策范围）

1. 单文件 **Rename**：选中一项 → 输入新名 → 生成 `OperationPlan { Rename }` → `execute_windows_plan` → 刷新当前目录 → 任务 Dock / 状态栏显示 Queued/Running/Succeeded|Failed。
2. 不在本刀实现：copy/move UI、永久删除、冲突对话框、批量 rename、clipboard。
3. 禁止 UI 直接调用 `IFileOperation`；必须经过 `DispatchRouter`。
4. 继续 `--locked --offline`；不改 `vendor/`。

## 成功标准

* 单元/集成测试覆盖 plan 路由与 rename 成功/失败事件序列（可用临时目录 fixture）。
* 手工：在临时目录重命名一个文件，列表刷新且任务区可见成功；失败路径有可读错误。
* `cargo +1.98.0 test/clippy --locked --offline` 与 `git diff --check` 通过。
