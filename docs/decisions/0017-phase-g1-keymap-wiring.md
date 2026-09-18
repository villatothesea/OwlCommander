# 0017：阶段 G1 — 已接线单键 keymap 生效

日期：2026-09-18

## 状态

**G1 有条件通过（2026-09-18 Villa）**：单键接线可用；快捷键统一清单后置，不继续扩 keymap。续 [0018](0018-phase-g2-config-theme.md)。

历史：**G1 进行中**。G0 见 [0016](0016-phase-g-extensions-kickoff.md)。

## 本切片必须交付

1. 从嵌入的默认 `keymap-default.toml`（及可选用户 `%APPDATA%\yazi\config\keymap.toml`）构建**单键**绑定表；用户条目优先。
2. 仅在**桌面 shell 焦点**下生效（地址栏/筛选/搜索/重命名/命令面板输入聚焦时不抢键）。
3. 覆盖已实现的 run：`leave`/`enter`/`open`/`yank`/`yank --cut`/`paste`/`remove`/`remove --permanently`/`rename`/`refresh`/`escape`/`back`/`forward`/`arrow prev|next|top|bot`/`tab_create`/`tab_close`/`quit`/`close`。
4. keymap 浏览面板增加「重新加载」；状态栏提示当前生效单键数量。
5. 多键序列（如 `g g`）、插件 run、带 Ctrl/Alt 的 Yazi 和弦：**本切片不做**。

## 约束

* `--locked --offline`；不改 `vendor/`；不引入完整 `yazi-config`
* clippy `-D warnings`；启动给 Villa

## 手测

1. 点击文件列表获得焦点（不要停在输入框）
2. `j` / `k` 上下移动选中；`h` 上级；`l` 或 `Enter` 打开
3. `y` 复制、`x` 剪切、`p` 粘贴（有选中时）
4. 点到筛选框再按 `j`，应输入字母而非移动选中
5. `Ctrl+Shift+M` → 重新加载
