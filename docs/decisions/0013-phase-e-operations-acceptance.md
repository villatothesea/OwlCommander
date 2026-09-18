# 0013：阶段 E 全文件操作 — 设备验收

日期：2026-09-18

## 状态

**阶段 E 设备退出（有条件通过）。** Villa 于 2026-09-18 完成本机手测；下列「已交付」项通过，「明确后补」不阻塞阶段 F。

入口提交：`d50ce6c`（接线）及后续修复 `b73af36` / `57bd87d` / `f11c469`。

## 已交付并验收

| 项 | 结果 | 说明 |
|---|---|---|
| OperationPlan 唯一写入 | 通过 | UI → DispatchRouter → WindowsShellExecutor；无 UI 直连 IFileOperation |
| Copy / Cut / Paste | 通过 | 应用内 yank；同目录粘贴依赖 `FOF_RENAMEONCOLLISION` |
| Delete → 回收站 | 通过 | Delete 键 / 删除按钮 |
| 永久删除二次确认 | 通过 | 需点两次「永久删除」 |
| Rename | 通过 | 输入框 + 按钮 / F2 |
| Hard link | 通过 | 同卷文件硬链接 |
| Symbolic link | 有条件 | 无开发者权限时 WinError 1314；状态栏提示开启开发人员模式 |
| Shell 打开 | 通过 | 打开 / Enter |
| Explorer 拖入 → Copy plan | 通过 | |
| Task Dock | 通过 | 底部面板开关；操作后自动显示；根布局已改为纵向 flex |
| 重试失败 | 接线 | 保留 last_failed_plan |

## 明确后补（不阻塞 F）

1. 系统级剪贴板（与 Explorer 互通）
2. 批量重命名对话框
3. 执行中取消（当前 STA 执行为同步完成）
4. 应用内回收站恢复列表（当前打开系统回收站）
5. 冲突时「替换 / 保留两者 / 取消」对话框（当前冲突自动重命名）

## 手测环境

* 目录：`%TEMP%\yazigpui-phase-e`
* 构建：`cargo +1.98.0 build --locked --offline -p yazi-gui-app`
* 约束：不改 `vendor/`；危险操作走 OperationPlan

## 下一步

阶段 F：预览与搜索。见 [0014](0014-phase-f-preview-kickoff.md)。
