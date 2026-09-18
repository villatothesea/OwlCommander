# 0014：阶段 F 预览与搜索 — 开干范围

日期：2026-09-18

## 状态

**已收口到 [0015](0015-phase-f-preview-acceptance.md)。历史：F0 已通过（2026-09-18 Villa）。** 文本/图片侧栏预览与地址栏 Enter 分流已手测。

阶段 E 见 [0013](0013-phase-e-operations-acceptance.md)。本文件继续跟踪 F1+。


## 首版必须交付（F0）

1. **选中联动**：预览面板打开且恰好选中 1 个本地文件时展示预览；0/多选显示提示。
2. **文本预览**：常见文本后缀后台读取，上限 64 KiB，截断有说明；切换选中时丢弃陈旧结果（generation）。
3. **图片预览**：复用现有 GPUI `img` + `ThumbnailCache` 异步加载；禁止在 render 里同步解码。
4. **其它类型**：显示名称/路径/「暂不支持该类型预览」，不崩溃。
5. **无 UI 线程阻塞文件 I/O**：文本走 background；图片走 asset/cache。

## 后续切片（F1+，本提交可不做）

* PDF / 视频 / 归档 / 字体 presenter
* Yazi preview adapter 对齐
* 当前目录 / 全局 / VFS 搜索 provider
* 独立预览缓存预算（与缩略图分账）

## 约束

* `--locked --offline`；不改 `vendor/`
* 预览失败要可见（状态或面板文案），不能静默空白
* 每完成可运行切片可提交；最终 clippy `-D warnings`、相关 test、启动给 Villa 看

## 复用

* Grid 缩略图：`ThumbnailCache` + `img(...).image_cache`
* 布局：`preview_visible` / `preview_width`（阶段 C）

## F1 当前切片（进行中）

当前目录**名称筛选**（工具栏「筛选」）已存在，只过滤已列举条目。

F1 新增：

1. **子目录递归搜索**：输入关键字，后台遍历当前文件夹树（有界深度/条数），结果可点选跳转；切换关键字或目录时 generation 丢弃陈旧结果。
2. **PDF 预览（进行中）**：无新依赖的元信息摘要（版本/大小/页数估算/Title/Author）；Enter 打开系统阅读器；页面光栅化后置。


## F1b 媒体/归档摘要（2026-09-18）

已交付：视频/音频与 zip 族归档的**元信息预览**（容器探测、大小、zip 样例条目）；不解码画面、不解压。样例：sample.mp4 / sample.zip。
