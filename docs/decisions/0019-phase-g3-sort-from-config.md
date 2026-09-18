# 0019：阶段 G3 — 按 yazi.toml 排序应用到列表

日期：2026-09-18

## 状态

**G3 有条件通过（2026-09-18 Villa）**。续 [0020](0020-phase-g4-chooser.md)。

历史：**G3 进行中**。G2 见 [0018](0018-phase-g2-config-theme.md)。快捷键统一清单仍后置。

## 本切片必须交付

1. 列表展示顺序尊重已加载配置的 sort_dir_first、sort_reverse（以及 sort_by = alphabetical；其它 sort_by 值本切片仍按名称排并在状态栏注明）。
2. 配置面板切换「逆序」本会话生效（与 show_hidden 一样，写回 toml 后置）。
3. 缺用户配置文件时状态栏干净，只显示 show_hidden/sort 摘要。

## 不做

* mtime/size 等其它 sort_by 实现
* 引擎层永久改排序契约（本切片在 GUI viewport 重排）
* keymap / Lua

## 手测

1. 启动后状态栏无「无法读取 … 找不到路径」
2. 默认目录在前；配置面板点「逆序」后名称倒序
3. 再点「目录优先」开关（若提供）可关掉目录置顶
