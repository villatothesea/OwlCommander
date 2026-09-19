# 0021：Tabs / Panes 与 Yazi 底层适配

日期：2026-09-18  
**状态：已被 [0023](0023-tab-pane-grid.md) 修订（2026-09-19）**

## 原结论（有疏漏，勿再当唯一真相）

1. Tab = Yazi tab  
2. Pane ≠ IDE 分屏；仅 `mgr.ratio` = parent / current / preview  
3. 多目录靠切 Tab + yank/paste  

## 疏漏说明（Villa 反馈）

GUI 文件管理器若不能在同一页签下并排多个可浏览目录（多 cwd），跨文件夹复制/对比会很难用。  
把「Pane」等同于 Yazi 的 ratio 三列，低估了产品对 **多 pane 布局** 的需求。

## 迁移

- 布局与 Tab/Pane 所有权 → 以 **0023** 为准。  
- Yazi 对齐保留在「操作语义」层，不再要求窗口布局与终端一一对应。  
- Parent / Preview 仍保留为 **可选列或侧栏模式**，不再是唯一布局。