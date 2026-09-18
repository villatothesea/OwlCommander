# 0022：除 H 外一口气收口 — 执行账本

日期：2026-09-18

Villa 要求：除阶段 H 外其余做完；然后 gpui-component 美化；并想清楚 tabs/panes。

## 已完成基线

A–D 完成；E/F 有条件退出；G0–G4 已交付（chooser 待最终手测确认）。

## 本 epic 必达（可演示）

### E 后补
- [ ] 系统剪贴板互通（CF_HDROP）
- [ ] 批量重命名简易对话框
- [x] 粘贴冲突：替换 / 保留两者 / 取消
- [ ] 应用内回收站恢复列表（尽力；否则保留打开系统回收站 + 说明）
- [ ] 执行中取消（若 STA 同步限制无法真取消，提供「不再排队」+ 文档说明）

### F 后补（离线约束内）
- [ ] PDF：保持元信息；光栅化若无安全依赖则文档冻结并给系统打开入口（已有）
- [ ] 视频：保持元信息；关键帧后置说明
- [ ] 字体：基本元信息或明确 unsupported
- [ ] preview adapter：接口草图 + 现有 presenter 挂接说明

### G 剩余
- [x] 快捷键：产出**统一清单文档**供决策（不擅自改绑定） → docs/compatibility/keymap-checklist.md
- [x] yazi.toml 写回 show_hidden/sort_*（配置面板「写回 yazi.toml」）
- [ ] opener：Windows open/edit 规则摘要 + 用选中项试跑
- [ ] theme：把若干 mgr 色 token 映到状态/边框（薄映射）
- [x] 插件清单：docs/compatibility/plugin-inventory.md
- [x] Lua：最小 host 骨架（lua_stub，无 mlua）
- [x] DDS：进程内 pubsub 骨架（dds::InProcessBus）
- [ ] chooser：G4 手测收口

### Tabs/Panes
- [x] parent pane（见 0021；Parent / Ctrl+Shift+0）
- [ ] TabBar 组件化

### 美化
- [ ] 工具栏/面板改用 gpui-component（Button 已部分使用；补 Dialog/Tab/Sidebar/Input 风格统一）

## 诚实边界

完整 mlua + yazi-plugin + 全量 GuiView + 跨实例 DDS + PDF/视频真光栅，在「不改 vendor、offline、不引重型原生栈」下无法假装一次做完。本 epic 交付**可运行切片 + 清单/骨架**；重型项在文档标「冻结待依赖决策」。
