# Yazi 功能兼容矩阵

## 1. 兼容承诺的精确定义

目标是冻结基线 Yazi `a228e69…` 的**全部内建用户可达能力**在 GUI 中可用，并且 Yazi 配置、Lua 功能插件、VFS 与任务协议有受控的 GUI 适配。不是声称任何第三方插件的终端绘制代码可不改地显示在 GPUI 内。

每个新增或迁移功能都必须在此矩阵登记实现、自动测试和人工 Windows 验收；没有对应条目即不算“兼容”。

状态定义：`复用` = 直接调用冻结 Yazi 逻辑；`提取` = 从 Yazi fork 移出终端耦合后调用；`适配` = 保留协议但用 GUI presenter；`新实现` = GUI/Windows 必须的新层；`回退` = 明确交给原 Yazi TUI/外部程序，且 GUI 中可达。

## 2. 核心浏览与选择

| Yazi 能力 | GUI 行为 | 引擎路径 | 状态 |
|---|---|---|---|
| Folder、分页、异步加载、watch | 流式 FileViewport，加载/错误节点、目录自动刷新 | `yazi-fs`、`yazi-vfs`、watcher、scheduler | 复用 + 适配 |
| URL、local/trash/remote/VFS location | 地址栏、breadcrumb、侧栏 provider、tab history | `Url`/`UrlBuf`、VFS engine | 复用 + 适配 |
| back / forward / leave / enter / cd / follow | 工具栏、鼠标双击、breadcrumb、快捷键 | `Tab`、`Backstack`、`History`、`follow` | 提取 |
| 多 tab、重命名、排序、交换、关闭 | GPUI TabBar，独立 session 与持久化 | `Tabs`、`Tab` | 提取 |
| hover、cursor、visual mode、跨目录选择 | 鼠标 hover、单选/范围/框选、Yanked clipboard | `Selected`、`Visual`、`Yanked` | 提取 + 新实现 |
| hidden、symlink、linemode、sort | 工具栏 view popover、列/metadata 设置 | `FilesSorter`、`Filter`、sort preferences | 复用 + 适配 |
| filter、find、find next/previous | filter input、find bar 和高亮 | `Filter`、`Finder` | 提取 + 适配 |
| `copy path/url/name` | 右键和 command palette | Yazi copy actors、platform clipboard | 提取 + 新实现 |

## 3. 文件操作与任务

| Yazi 能力 | GUI 行为 | 引擎路径 | 状态 |
|---|---|---|---|
| yank / unyank / paste / force paste | Windows 剪贴板 + GUI yank 状态、冲突对话框（跳过/覆盖/重命名）；`unyank`/`paste --force`/反选/清除选择已接线 | `Yanked`、VFS copy/rename | 提取 + 适配 |
| copy / move / progress / cancel / retry | TaskCenter Dock、可取消任务、错误恢复 | scheduler、`Transmit`、task actors | 复用 + 适配 |
| create / bulk create | Dialog / Sheet | create actor、VFS create | 提取 + 适配 |
| rename / bulk rename | inline input / rename sheet preview | rename、bulk_rename actors | 提取 + 适配 |
| symlink / relative symlink / hardlink | link dialog，管理员/权限说明 | VFS symlink/hard_link | 复用 + 适配 |
| trash / restore / empty / permanent remove | Recycle Bin / trash location / dangerous confirm | Yazi trash protocol + Windows Shell adapter | 适配 + 新实现 |
| open / interactive open / opener rules | double click、Open With popover | `[open]`、`[opener]`、runner | 复用 + 适配 |
| reveal / external shell / shell block | `--reveal` argv/DDS 定位、`;`/`:` 命令条（`$0..$9`/`$@` 占位符，阻塞模式输出入任务面板）、Explorer reveal | runner / Windows Shell | 复用 + 适配 |
| archive extract、download / upload | context menu + task plan，provider capability 驱动 | runner、VFS/provider、plugin action | 适配 |
| task inspect / output / cancel | 任务面板行内输出尾部展示 + 每任务取消（`w`） | scheduler / task actors | 提取 + 适配 |

## 4. 预览与媒体

| Yazi 能力 | GUI 对应 | 实现 |
|---|---|---|
| preload / peek / seek / spot | hover 延迟预取、PreviewPane、pin 的 Spot sheet、媒体/PDF/文本滚动 | 保留 preload/preview plugin job 协议；用 GUI presenter 输出资源 |
| image decode、cache、bound、allocation | GPU texture cache + disk thumbnail cache，遵守 `tasks.image_alloc`/`image_bound` | 复用 Yazi 图片解码策略或同版本 decoder；GUI 管 texture lifetime |
| text/code/json preview | syntax highlighter、巨型文件分段、find | Yazi preview rules + gpui-component highlighter |
| video / PDF / font / archive preview | key frame/PDF raster/glyph/archive virtual folder | Yazi plugin/preloader 协议 + Windows/GUI presenter |
| terminal graphics protocols | 无直接 UI；原 TUI 回退可使用原协议 | GUI 直接 GPU 纹理，功能替代而非协议复刻 |

## 5. 配置、主题、输入与交互层

| Yazi 能力 | GUI 对应 | 状态 |
|---|---|---|
| `yazi.toml` manager/preview/tasks/open/opener/plugin | Importer 显示字段级 diff；引擎读取原语义，GUI settings 存独立覆盖 | 复用 + 适配 |
| `keymap.toml` | `KeyboardProfile::Yazi` parser，注册到 GPUI Action；Windows profile 独立 | 提取 + 新实现 |
| `theme.toml` | 将语义 token 映射至 GPUI Theme，不映射 terminal color escape | 适配 |
| input / confirm / pick / which / notify / help / cmp | `Input`/`Dialog`/`Combobox`/`Command`/`Notification`/help view | 新实现，保留 action 与配置语义 |
| mouse / DnD | GPUI pointer event + Windows OLE drop；完整 source/target semantics | 新实现 + 平台适配 |
| DDS / pubsub / IPC | UDP `{kind,path}` 事件总线 + `--emit`/单实例 argv 转发 + `reveal`/`cd` 事件；不做 `ya` CLI 套件（0026） | 复用 + 适配 |
| file chooser mode / cwd-file | `yazi-gui --chooser-*`，调用方可拿到选择结果；CLI/TUI 兼容入口保留 | 提取 + 新实现 |

## 6. Lua、插件、package manager 与 VFS

> **状态更新（见 `docs/decisions/0026`）**：嵌入 Lua 插件运行时本轮**缓议/暂不接入**。上游插件价值中用户可感的部分（fd/rg/fzf/zoxide 搜索、预览、跳转）已由 GUI 原生 Rust 实现；下方 6.1/6.3 保留为"若要接插件"的设计路径，当前不作为兼容承诺。内部保留 provider seam（搜索源/预览器/Spotter 源/VFS 域），后续如要扩展性优先外部进程插件模型（manifest + JSON stdio），而非嵌入 mlua。

### 6.1 插件层级（缓议，见 0026）

1. **功能插件**：fetcher、preloader、previewer、spotter、entry、后台任务、pubsub、文件操作、VFS provider。保留现有 `mlua`、`yazi-plugin`、`yazi-runner` protocol；兼容承诺仅适用于通过 capability 检测、未调用 TUI-only API 的插件。冻结时生成插件清单并逐项记录通过、需 GUI entry、TUI 回退或不支持的状态。
2. **UI 请求插件**：不再拿 Ratatui buffer。提供 `GuiView` IR：列表、表单、文本、图像、进度、按钮、菜单、dialog、sheet、notification、WebView（隔离且显式许可）。Lua 返回 UI tree 和 action id，Rust 映射到 GPUI 组件并将 event 回调 Lua。
3. **终端 UI 插件**：直接依赖 `ya.render`、TUI cell/position 或 ANSI terminal 行为的插件，不能自动变成 native GUI。Adapter 在安装/加载时检测 capability，提供三种结果：兼容 IR、插件作者提供 `gui` entry，或“在原 Yazi TUI 中打开此位置”的显式回退。不得静默失败或声称已兼容。

GUI 版的插件 manifest 增加：

```toml
[gui]
api = 1
entry = "main"
surfaces = ["context_menu", "preview", "sheet"]
permissions = ["filesystem.read", "filesystem.write", "process.spawn"]
```

这使“Yazi 所有功能”可在一个明确、可演进的 runtime contract 上实现，而不是把 TUI renderer 伪装成 GUI API。

### 6.2 VFS

任何 Yazi VFS provider 都以 `Location`、capabilities、async `read_dir`、metadata、copy/create/remove/rename、download/upload、stamp 和 error 进入 GUI。主视图、预览、操作计划和搜索不得假定本地 `Path`。网络断开、认证过期、文件 stale/absent 在 FileViewport 显示可操作错误节点；下载/upload 进入同一 TaskCenter。

**实现状态（0028）**：`sftp://` 已是窗格级 provider——`MidColumnPanel.remote` 持有 `RemoteSession`，地址栏/面包屑/历史/CD/上级统一走 `navigate_to` 的 scheme 分支；列举异步回填不阻塞渲染；mkdir/rename/删除/上传/下载经远程执行器（独立线程，非本地 `FileOp` 队列）；远程删除为永久删除且不提供撤销。未实现：远程预览拉取缓存、远程→远程传输、远程拖拽投放、`yazi_vfs.rs` 统一 trait 抽象（窗格直持 session）。

### 6.3 官方/常用扩展验收

冻结时收集 Yazi 官方 package manager 可安装的 plugin/theme 清单，写入 `docs/compatibility/plugin-inventory.md`，按上述三类记录。Git integration、mount manager、search engines、trash、archive、previewer 等功能插件必须有 GUI 验收；所有纯功能插件无 GUI 改动时应通过 Lua contract test。主题转换和 Yazi keymap import 应提供截图/动作 golden tests。

## 7. 不允许遗漏的 Yazi 指令面

每一个 `yazi-actor/src/mgr` 的公开操作都要映射到 `AppAction`，包括：arrow、back、bulk create/rename、cd、close、copy、create、displace、download、enter、escape、filter、find、follow、forward、hardlink、hidden、hover、leave、linemode、link、open、paste、peek、refresh、remove、rename、reveal、seek、shell、sort、spot、stash、tab create/close/rename/swap/switch、toggle/toggle_all、unyank、upload、visual mode/arrow、watch、yank，以及 update 类事件。输入、confirm、pick、spot、tasks、help、which、notify、cmp 的 actor 亦须以 GUI surface 或 action 映射实现。

实现时由脚本从冻结源码枚举 actor 名称并与 `AppAction` registry 对比；差集使 CI 失败。这样可避免随着实现推进静默遗漏冷门功能。
