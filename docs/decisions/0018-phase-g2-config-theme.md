# 0018：阶段 G2 — yazi.toml / theme 薄导入

日期：2026-09-18

## 状态

**G2 进行中**。G1 有条件通过（Villa）：单键接线可用；**快捷键统一清单后置**，本阶段不扩 keymap。

## 本切片必须交付

1. 嵌入默认 `yazi-default.toml`，叠加 `%APPDATA%\yazi\config\yazi.toml`（若存在）。
2. 读取并展示 `[mgr]` / `[preview]` 摘要；`theme.toml` 的 `[flavor]` dark/light 名称（完整 token→GPUI 后置）。
3. **应用** `show_hidden`：为 false 时列表隐藏以 `.` 开头的项（Windows 隐藏属性后置）。
4. 配置面板 `Ctrl+Shift+,`：查看摘要、切换 show_hidden、重新加载、切换深浅色（复用现有 Theme）。
5. 命令面板增加对应项。

## 明确不做

* 完整 `yazi-config` / 排序算法对齐 / opener 规则执行
* theme 语义色全量映射到 GPUI
* 快捷键表扩展（Villa：统一清单后再改）

## 手测

1. `Ctrl+Shift+,` 打开配置面板，能看到 show_hidden / sort 等
2. 切换「显示隐藏」后 `.` 开头项显隐变化（可在手测目录建 `.hidden-test`）
3. 「重新加载」在改用户 yazi.toml 后刷新摘要
4. 深浅色按钮仍可用
