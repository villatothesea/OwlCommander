# 设置

点工具栏齿轮或命令面板（Ctrl+P → "Settings"）打开**设置**窗口，
含行为、外观、菜单、关于四页。

## 行为

- **语言** —— English / 简体中文 / 繁體中文，立即生效并持久保存。
- 隐藏文件、目录优先、排序方式、opener 规则。
- 右键菜单方案——用系统菜单或自定义方案。

## 外观

- 明暗模式、UI 字号、CJK/西文/等宽字体、主题颜色。
- 命名主题（Kami、Default Dark/Light，可自行添加）。

## 菜单

自定义右键菜单项的显示、文案和顺序——包括文件、文件夹、空白处的
Windows 系统动词。

## 高级（yazi.toml）

改动会直接写入 `yazi.toml`：

- `sort_sensitive` —— 文件名排序区分大小写
- `scrolloff` —— 滚动时上下保留 N 行边距
- `mouse_events` —— 开关列表中的鼠标点击行为
- `mgr.ratio` —— 窗格分栏比例，如 `1,4,3`（Apply 立即生效）
- `title_format` —— 窗口标题模板
- `theme flavor` —— 社区 yazi 主题的明/暗 flavor 名
- `preview.*` —— 折行、tab 宽、图片尺寸上限（见
  [预览](preview.md#预览调优)）

## 关于

版本、内嵌开源组件许可清单、检查更新，以及安装目录维护
（迁移 / 卸载）。
