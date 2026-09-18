# 0015：阶段 F 预览与搜索 — 设备验收

日期：2026-09-18

## 状态

**阶段 F 有条件退出（2026-09-18 Villa）**：F0 文本/图片预览、F1 递归名称搜索、PDF/视频/归档元信息预览已手测通过；页面光栅化、视频解码预览、字体、Yazi preview adapter 后置，不阻塞阶段 G。

相关：开干范围见 [0014](0014-phase-f-preview-kickoff.md)。

## 已交付并验收

| 项 | 结果 | 说明 |
|---|---|---|
| 选中联动预览 | 通过 | 单选展示；空/多选提示 |
| 文本预览 | 通过 | 后台读，上限 64 KiB，generation 丢弃陈旧 |
| 图片预览 | 通过 | ThumbnailCache + `img`；不在 render 同步解码 |
| 递归名称搜索 | 通过 | 工具栏「搜索」≠「筛选」；有界深度/访问/结果 |
| PDF 元信息 | 通过 | 无光栅化；Enter 可走系统打开 |
| 视频/归档元信息 | 通过 | mp4 容器探测；zip 样例条目；不解码/不解压 |
| 预览面板滚动 | 通过 | |
| 列表在工具栏变高后可滚 | 通过 | flex + `min_h_0` 视口链 |

## 明确后补（不阻塞 G）

1. PDF 页面光栅化 / 多页 seek
2. 视频关键帧或解码预览
3. 字体 glyph 预览
4. 与上游对齐的 Yazi preview adapter / preload 协议
5. 独立预览缓存预算（与缩略图分账）
6. VFS / 全局搜索 provider

## 手测环境

* 构建：`cargo +1.98.0 build --locked --offline -p yazi-gui-app`
* 建议样例：`%TEMP%\yazigpui-phase-e`（含 sample.pdf / sample.mp4 / sample.zip）
* 约束：不改 `vendor/`；无新的重型原生 PDF/视频栈

## 下一步

阶段 G：config/keymap/theme import 与扩展面。见 [0016](0016-phase-g-extensions-kickoff.md)。
