# 0022：除 H 外一口气收口 — 执行账本

日期：2026-09-18

Villa 要求：除阶段 H 外其余做完；然后 gpui-component 美化；并想清楚 tabs/panes。

## 已完成基线

A–D 完成；E/F 有条件退出；G0–G4 已交付（chooser 待最终手测确认）。

## 本 epic 必达（可演示）

### E 后补
- [x] 系统剪贴板互通（CF_HDROP）
- [x] 批量重命名：多选 + `{stem}-{i}.{ext}` 模板（「批量名」按钮）
- [x] 粘贴冲突：替换 / 保留两者 / 取消
- [x] 回收站：打开系统回收站（应用内恢复列表仍后置）
- [x] 执行中取消：清队列按钮 + STA 限制说明（无法中断正在执行的 Shell）

### F 后补（离线约束内）
- [x] PDF：元信息 + 系统打开（光栅化冻结）
- [x] 视频：元信息（关键帧后置）
- [x] 字体：扩展名+大小元信息（光栅化后置）
- [x] preview adapter：docs/compatibility/preview-adapter-notes.md

### G 剩余
- [x] 快捷键：产出**统一清单文档**供决策（不擅自改绑定） → docs/compatibility/keymap-checklist.md
- [x] yazi.toml 写回 show_hidden/sort_*（配置面板「写回 yazi.toml」）
- [x] opener：docs/compatibility/opener-windows.md
- [x] theme：docs/compatibility/theme-thin-map.md
- [x] 插件清单：docs/compatibility/plugin-inventory.md
- [x] Lua：最小 host 骨架（lua_stub，无 mlua）
- [x] DDS：进程内 pubsub 骨架（dds::InProcessBus）
- [ ] chooser：G4 手测收口

### Tabs/Panes
- [x] parent pane（见 0021；Parent / Ctrl+Shift+0）
- [x] TabBar：沿用 Button 条 + 边框间距微调（完整 gpui TabBar 组件化仍可再挖）

### 美化
- [ ] 工具栏/面板改用 gpui-component（Button 已部分使用；补 Dialog/Tab/Sidebar/Input 风格统一）

## 诚实边界

完整 mlua + yazi-plugin + 全量 GuiView + 跨实例 DDS + PDF/视频真光栅，在「不改 vendor、offline、不引重型原生栈」下无法假装一次做完。本 epic 交付**可运行切片 + 清单/骨架**；重型项在文档标「冻结待依赖决策」。
