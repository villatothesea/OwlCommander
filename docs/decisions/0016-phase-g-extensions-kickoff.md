# 0016：阶段 G Yazi 扩展完整性 — 开干范围

日期：2026-09-18

## 状态

**G0 进行中**。阶段 F 见 [0015](0015-phase-f-preview-acceptance.md)。

## 目标（整阶段）

按 `delivery-plan` / `yazi-compatibility.md`：config/keymap/theme import、Lua host、GuiView IR、DDS/chooser、插件清单与 contract tests。

## G0 必须交付（本切片）

不做完整 `yazi-config` / mlua 接入。本切片只交付：

1. **命令面板**：`Ctrl+Shift+K` 打开；按标签过滤；Enter 执行已接线的 shell 命令（含现有 Command registry 与常用文件操作）。
2. **keymap 只读浏览**：`Ctrl+Shift+M` 打开；嵌入上游默认 `keymap-default.toml` 的 `[mgr]` 条目；若存在用户 `%APPDATA%\yazi\config\keymap.toml` 则叠加显示来源；标注「已接线 / 未接线」。
3. **文档**：本文件 + F 退出 [0015]；`delivery-plan` F/G 行更新。

## 后续切片（G1+，本提交可不做）

* 完整 `KeyboardProfile::Yazi` → GPUI Action 注册与用户 overlay 热加载
* `yazi.toml` / theme import 与 settings UI
* Lua host（mlua）+ 最小功能插件
* GuiView IR、DDS、chooser、插件清单与 contract tests

## 约束

* `--locked --offline`；不改 `vendor/`
* 不引入完整 `yazi-config` / `yazi-plugin` workspace 成员（除非另开决策）
* 未接线的 Yazi `run` 只展示，不假装已执行
* clippy `-D warnings`；改完启动给 Villa 看

## 验收手测

1. `Ctrl+Shift+K` → 输入 `preview` → Enter 切换预览面板
2. `Ctrl+Shift+K` → `copy` / 复制 → 对选中项 yank
3. Esc 关闭面板
4. `Ctrl+Shift+M` → 能看到默认 keymap 列表与接线标记；有用户文件时标明 `user`

## G0 手测

Villa 确认（2026-09-18）：命令面板与 keymap 浏览均可打开。用途说明后议；续 [0017](0017-phase-g1-keymap-wiring.md)。
