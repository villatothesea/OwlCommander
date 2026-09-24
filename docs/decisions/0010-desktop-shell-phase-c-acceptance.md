# 0010：桌面 Shell（阶段 C）接线与验收

日期：2026-09-18

## 决定

产品入口为 `yazi-gui-app`，而不是阶段 A 的 `yazi-gui-poc`。应用只将
GPUI 输入转换为 `yazi-gui-application::AppAction`；目录枚举和 watcher
仍由 `Bridge` / `WatchedFolderSession` 完成。窗口层不直接调用文件写入
API，现有 Shell executor 在本阶段仅提供本地 provider 能力事实。

每个 tab 具备独立 Location、后退/前进历史、筛选及 view-mode 状态。导航
会替换该 tab 的 watcher；所有已到达的 watcher 通知通过 bridge 的
reconciliation path 重新列举。布局开关（导航、预览、任务 Dock）在 reducer
中是窗口状态；跨重启持久化属于 storage crate 的后续工作，尚未声称完成。

## 已实现的桌面路径

* `cargo run --locked --offline -p yazi-gui-app` 启动产品 Shell。
* 地址输入接受绝对本地路径或完整 provider URI，Enter 后导航。
* 本地文件夹列表可进入目录；后退、前进、上级、刷新、新建/关闭/切换 tab
  均走 application reducer。
* 当前目录筛选、导航栏/预览栏/任务 Dock 显隐已连接到状态机，布局保存到
  `%APPDATA%\OwlCommander\`（可读旧版 `%APPDATA%\DuckCommander\`）下的布局与设置；损坏配置会安全回退默认值。
* Windows directory watcher 的变化经 bridge 触发当前 tab 重列举。
* `Ctrl+N` 新窗口，`Ctrl+T/W` tab，`Alt+←/→/↑` 导航，`F5` 刷新，`Ctrl+L`
  聚焦地址，`Ctrl+Shift+S/P` 与 `Ctrl+J` 控制区域，`Ctrl+1/2/3` 切换视图状态。
  `Ctrl+Shift+T` 或工具栏“主题”切换深浅主题。

## 自动证据

`cargo +1.98.0 test --locked --offline` 覆盖 tab 历史、URI 父级计算、命令
registry、bridge request/revision 和 watcher lifecycle；全 workspace Clippy
以 `-D warnings` 通过。

## 尚需在本机完成的手工门槛

下面项目不能从编译或单元测试推断，必须由实际操作者在目标显示器上确认：

1. 启动 `cargo run --locked --offline -p yazi-gui-app`，用鼠标进入目录、切换
   两个 tab、后退/前进并关闭一个 tab；确认另一个 tab 的历史不变。
2. 在地址栏用中文 IME 输入本地绝对路径，确认组合文本、候选窗和 Enter
   导航正常；再输入 Emoji 与完整 remote URI，确认无崩溃且错误可见。
3. 在 100% / 150% / 200% DPI 下确认工具栏、地址栏和滚动区域可点击且无裁切。
4. 在当前目录通过 Explorer 新建/重命名一个文件，返回应用确认列表自动刷新。

## 已取得的设备证据

2026-09-18，在 Windows Explorer 对当前目录执行新建、删除和重命名普通文本
文件后，应用列表均立即更新；本项通过。此前观察到的删除/重命名延迟已在
watcher 接线修复后消失。地址栏输入 `D:\\` 也已验证能导航到 `D:` 根目录。

2026-09-18，操作者已完成其余设备验收：两个 tab 的历史独立；中文 IME、
Emoji 与 remote URI 输入不会导致崩溃且错误可见；100% / 150% / 200% DPI 下
工具栏、地址栏和滚动区域均无裁切且可点击。阶段 C 的全部设备验收通过。

阶段 C 的代码交付已完成：多窗口、tab、sidebar、可编辑地址栏、布局持久化、
主题和命令 registry 均已接线。当前环境的原生窗口自动化未能枚举 GPUI 窗口，
所以以上四项设备验收仍须在目标机器实际执行后才能标记为“通过”。

阶段 D 才实现 FileViewport 的虚拟化、行/网格选择、框选、缩略图与拖放；阶段
E 才呈现写操作计划、冲突对话框和完整 TaskCenter。因此这些能力不在本记录中
宣称可用。
