# 0011：FileViewport（阶段 D）交付与集中验收

日期：2026-09-18

## 已交付的实现边界

`yazi-gui-app` 的 FileViewport 已提供 Details、List、Grid 三种视图，三种视图均由虚拟列表只物化当前可见行。selection 使用 entry 的 stable key，因此 watcher 刷新、重排及筛选变化不会使仍存在的选择错位。支持单击、`Ctrl` 多选、`Shift` 范围选择、`Ctrl+A` 全选、`Esc` 清除与空白区域框选（`Ctrl` 框选为追加）。

Grid 中的图片文件现在使用 GPUI asset loader 异步解码；渲染回调不会执行同步文件 I/O 或解码。每个窗口的缩略图缓存严格限制为 128 个条目，LRU 淘汰时释放完成的 GPU 图片，未完成的加载在条目丢弃时取消；切换目录时整个缓存被清空。因此切换到 5000 图目录不会将全部图片常驻在内存/GPU。

Explorer 拖入只显示接收条目数，绝不在 D 阶段写文件；实际 copy/move/link 会在阶段 E 经 `Intent -> OperationPlan -> Dispatcher` 实现。选中本地项后点击“拖到 Explorer”会开始原生 OLE 拖出会话，操作系统根据落点与修饰键决定 copy/move/link。

## 自动证据

提交 `4c648c2` 前已执行且通过：

```powershell
.\scripts\bootstrap.ps1 -VerifyOnly
cargo +1.98.0 test --locked --offline
cargo +1.98.0 clippy --locked --offline -- -D warnings
git diff --check
```

其中 bridge 的 selection 不变量、Windows watcher、OLE 路径前置校验、已有的 5000 项缓存策略测试和全 workspace 单元测试均通过。

## 一次性设备验收清单

请使用新的测试目录，不要用重要文件：

1. 打开一个包含普通文件、文件夹及至少三张 `jpg/png/webp` 图片的目录；依次点击 **Details / List / Grid**。Grid 中图片应先出现“加载…”再显示真实图片内容，文件夹与非图片文件继续显示普通图标。
2. 在任一视图：单击一个条目；按住 `Ctrl` 再单击两个非连续条目；按住 `Shift` 单击另一项；确认选择数与高亮正确。按 `Esc` 或点“清除选择”应清空；点“全选”应选中当前筛选结果。
3. 在列表或网格的空白处按住左键拖出矩形：命中项目被替换选中；按住 `Ctrl` 再框选，原有选择应保留并追加。先滚动再框选一次，确认命中位置没有偏移。
4. 进入一个含大量项目的目录（能提供多少测多少；目标为 100,000 项）：快速滚动、`Ctrl`/`Shift` 选择与切换三种视图时界面应保持可操作、没有整页卡死或错误选中。
5. 准备约 5000 张图片（或尽可能多的图片）目录：在 Grid 与 Details 之间连续切换，再迅速进入另一个目录；应用不应卡死、崩溃或持续暴涨内存。离开该目录后回到 Grid，旧目录缩略图不应继续覆盖新目录内容。
6. 双向 Explorer 拖放：在应用选中一个**临时文件**，点“拖到 Explorer”，把鼠标放到 Explorer 中的临时目标目录后松开；分别用无修饰键、`Ctrl`、`Shift`、`Alt` 和 `Esc` 取消各试一次。记录 Explorer 显示的 copy/move/link 效果。然后从 Explorer 拖一个临时文件到应用窗口；应用只能显示“已接收…；阶段 E 才会创建操作计划”，不得实际复制或移动文件。

这六项都通过后，阶段 D 的设备退出条件即可标记为通过；第 6 项中的实际文件写入行为刻意不属于 D，留待阶段 E。
