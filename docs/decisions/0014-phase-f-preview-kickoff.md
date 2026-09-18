# 0014：阶段 F 预览与搜索 — 开干范围

日期：2026-09-18

## 状态

阶段 E 已有条件退出（[0013](0013-phase-e-operations-acceptance.md)）。本决策覆盖**阶段 F 首版**：侧栏真实预览先落地；全文/全局搜索可后置切片。

退出标准见 `docs/delivery-plan.md`：

> 预览取消无陈旧结果；缓存预算生效；current/global/VFS search 语义明确。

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
