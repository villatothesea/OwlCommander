# 交互与组件规格

## 1. 组件原则

`gpui-component` 负责通用、稳定的桌面组件；所有与文件语义、十万项性能、框选和操作反馈有关的部件由 `yazi-gui-viewport` / `yazi-gui-ui` 自定义。不能因为库中存在 `Table`、`Tree` 或 `List` 就把它们用于文件主视图：文件视图需要稳定 key、异步行更新、橡皮筋、多选、D&D、缩略图缓存和跨目录选择。

| 场景 | 组件 / 实现 | 说明 |
|---|---|---|
| 窗口根 | `Root`、`WindowExt`、`TitleBar`、`WindowBorder` | 初始化 `gpui_component::init` 后统一装配主题、根和无边框窗口行为。 |
| 应用菜单 | `AppMenuBar`；Windows 原生菜单 adapter | 鼠标菜单与快捷键共用 `AppAction`。 |
| 左侧导航 | `Sidebar`、`SidebarGroup`、`SidebarMenu` | Home、收藏、历史、设备、挂载、VFS provider。 |
| 路径栏 | `Breadcrumb` + `InputGroup` + `Input` + history/combobox | 非编辑时为可点击分段；点击地址区后切为 URI/path 编辑与补全。 |
| 标签 | `TabBar` / `Tab` | 中键关闭、拖动重排、右键 tab 菜单、关闭脏任务确认。 |
| 分栏 | `ResizablePanelGroup` + `ResizablePanel` | 左导航、主视图、预览；布局按窗口持久化。 |
| 主文件区 | 自定义 `FileViewport`，底层 `VirtualList` / `v_virtual_list` | 不能用 `DataTable` 替代。 |
| 目录树 | 自定义 lazy `LocationTree`，复用 `Tree` 的输入/主题模式 | 异步展开，需 VFS capability、加载和错误节点。 |
| 右键 | `ContextMenuExt` / `ContextMenu` | 内容根据 selection、MIME、capability、插件 action 实时生成。 |
| 工具下拉 | `DropdownMenu`、`Popover`、`Select`、`Combobox` | 排序、视图、过滤器、Open With。 |
| 搜索和命令 | `Command` / `CommandState` + `Input` | `Ctrl+P` 命令、`Ctrl+F` 当前目录查找、全局 search 三套范围。 |
| 对话框 | `Dialog`、`AlertDialog`、`Sheet` | 新建、重命名、冲突、删除、属性、权限与设置。 |
| 文本输入 | `Input` / `Editor` | 地址、重命名、批量创建、shell；IME 必须在 POC 测。 |
| 任务 | `Dock`（可停靠底部）+ `List` + `Progress` + `StatusBar` | 队列、详情、输出、取消、重试。 |
| 通知 | `Notification` | 非阻塞成功/失败/恢复提醒；危险动作不能仅靠 toast。 |
| 预览 | 自定义 `PreviewPane` + `Scroll` + `SyntaxHighlighter` | 媒体/归档/PDF 由 presenter 产生 GUI resource。 |
| 设置 | `Setting`、`Form`、`Switch`、`Select`、`Slider`、`Radio` | 映射 GUI 偏好及可导入的 Yazi 配置。 |
| 加载/空态 | `Skeleton`、`Spinner`、`Empty`、`Alert` | 不能以阻塞空白窗口代替渐进加载。 |

## 2. 主窗口布局

```text
┌ AppMenu / TitleBar ──────────────────────────────────────────────┐
├ [后退][前进][向上] [Breadcrumb / 地址输入] [搜索] [视图][排序] ────┤
│ Sidebar        │ TabBar                                            │
│ 收藏、历史、盘 │ ┌ FileViewport ─────────────────┐ ┌ PreviewPane ┐ │
│ 目录树、VFS   │ │ details / list / thumbnail grid │ │ 可停靠/关闭 │ │
│               │ │ 框选、D&D、hover、快捷键        │ │ hover/pin   │ │
│               │ └────────────────────────────────┘ └─────────────┘ │
├ StatusBar：位置、选择、容量、后台任务摘要 ─────────────────────────┤
└ Bottom Dock：TaskCenter / Search results / Log（按需展开） ────────┘
```

默认是三栏，但预览、导航、任务 Dock 均可关闭、拖拽调宽或复位。默认鼠标操作不依赖 Vim 键位；Yazi 键位是一套可启用的 `KeyboardProfile::Yazi`，和 Windows 标准快捷键并存。

## 3. FileViewport：最终行为

### 3.1 视图模式

| 模式 | 呈现 | 交互 |
|---|---|---|
| Details | 自定义表头 + 虚拟化等高 `FileRow`；名称、日期、类型、大小、权限、owner、Git/status 列 | 点击表头排序；拖动列宽；列菜单选择可见列；双击打开。 |
| List | 单列/紧凑多列文件名、图标、次级元数据 | 适合高密度浏览；支持 type-ahead 和范围选择。 |
| Grid | 自定义二维 virtual grid；每格为缩略图、名称、状态标记 | 调整格尺寸；只为视口+预取范围请求缩略图；拖动时显示堆叠预览。 |

`VirtualList` 仅做视口裁剪和滚动锚点；`FileViewport` 自己持有 row/grid geometry、稳定 entry key、命中测试、selection、drag session 和 thumbnail lease。细节视图支持固定表头；网格支持 resize 后重算列数而不重新扫描目录。

### 3.2 鼠标与触控板

| 输入 | 行为 |
|---|---|
| 单击空白 | 清除本目录选择；保持跨目录 yank clipboard。 |
| 单击项目 | 选中该项并设 hover/focus；异步请求预览。 |
| Ctrl + 单击 | 切换项目选择；不改变其他项。 |
| Shift + 单击 | 从 selection anchor 到该项的连续范围选择；排序/过滤后用 stable key 重建范围。 |
| 双击文件 | 按 Yazi `open.rules` 解析 opener；文件夹进入位置；VFS 按 provider capability 路由。 |
| 右击 | 若目标未选中先单选它，再打开语境菜单；空白区显示目录菜单。 |
| 空白区按下后拖动 | 橡皮筋框选；details/list 用行矩形，grid 用格相交；Ctrl 表示与原选择合并。 |
| 已选项目拖动 | 触发 `DragPayload::Entries`；显示数量/主要图标的浮层；可 drop 到文件夹、breadcrumb、侧栏、tab、外部 Explorer。 |
| 外部文件拖入 | `IDataObject` 转为 operation plan；可 drop 到主区、文件夹行、导航位置、tab。 |
| 滚轮/触控板 | 平滑滚动；hover 预览节流；不抢夺地址输入或对话框的滚动。 |
| 侧键 | 后退/前进；遵守浏览历史。 |

拖放效果的 modifier 映射：无修饰为同卷 move / 跨卷 copy 的平台默认；Ctrl 强制 copy；Shift 强制 move；Alt 强制创建 link。目标不接受操作时显示拒绝样式，绝不在 drop 后猜测。

### 3.3 键盘兼容

Windows 常规快捷键永远可用：`Ctrl+C/X/V/A`、`F2`、`Delete`、`Shift+Delete`、`Alt+Enter`、`Ctrl+L`、`Alt+Left/Right/Up`、`F5`、`Esc`、`Enter`、方向键与 type-ahead。Yazi profile 额外映射 `h/j/k/l`、`g` 前缀、`y/x/p`、visual、find、filter、sort、tab、task、help 和 shell 命令到同一 `AppAction`；不存在“只有键盘才可达”的功能。

## 4. 菜单与命令

### 4.1 文件项目右键菜单

`ContextMenu` 由 `ContextMenuBuilder` 从 `SelectionContext` 创建，顺序如下：

1. `Open`（默认加粗）、`Open with…`（`Combobox` + 历史 opener）、`Preview`（pin/close）。
2. `Cut`、`Copy`、`Paste into…`、`Copy path`、`Copy URL`、`Copy filename`。
3. `Rename`、`Bulk rename…`、`Create link…`（absolute / relative / hardlink）。
4. `Add to favorites`、`Share / Send to`（仅 provider/Windows Shell 实现后显示）。
5. `Archive`、`Extract here…`、`Mount / Unmount`、`Download`，由 MIME 与 VFS/plugin capability 决定。
6. `Move to Recycle Bin`、`Delete permanently…`。
7. `Properties`、`Reveal in Explorer`、插件注入 actions。

每项均显示快捷键、禁用原因或可用性。多选时 “Open” 依据 Yazi opener 规则批量执行，危险 actions 先显示操作计划摘要。

### 4.2 地址、搜索和命令

* 地址栏：`Breadcrumb` 的每段点击进入；双击或 `Ctrl+L` 切换为 `InputGroup`；粘贴路径/URI、`~` 展开、历史与 `cd` 补全来自引擎。
* 当前目录 filter：工具栏漏斗按钮 + `Input`，实时调用 Yazi Filter 语义（smart/case/regex）并在行名上高亮；关闭即恢复原快照。
* find：`Ctrl+F` 为当前文件夹可重复 find，高亮命中并 `n/N` 导航；不替换 filter。
* search：独立 `Dock` 结果页，provider 使用 `fd`、`rg`、Yazi custom search engine 或 VFS search capability；scope 明确显示。
* command palette：`Command`，统一搜索所有 `AppAction`、插件命令、最近位置和 opener；参数化命令打开 `Sheet` 或 `Dialog`。

## 5. 文件操作 UI

所有写操作遵循 `Intent → OperationPlan → ConflictResolution → Task`。UI 不直接写文件。

| 操作 | 组件与流程 |
|---|---|
| 新建 | 工具栏 `Button` / 空白右键；`Dialog` 中 `Input` + file/folder radio；名字尾 `/` 保留 Yazi 语义。 |
| 批量创建 | `Sheet` + 多行 `Editor`；即时显示规范化后的目标与冲突数。 |
| 重命名 | 单项在行内 `Input`；多项用 `Sheet`，提供 pattern/preview `DataTable`，应用前确认。 |
| Copy/Cut/Paste | `ClipboardState` 同时维持 Windows clipboard 和 Yazi `Yanked`；粘贴先计划、后任务。 |
| 移动/复制冲突 | `Dialog`：源/目标、同名项目、替换/跳过/保留两者/重命名/应用于全部；不可用策略说明原因。 |
| 删除 | 默认 `AlertDialog` → Recycle Bin；永久删除必须二次危险确认，显示数量、总大小、不可恢复提示。 |
| Link | `Dialog` 选择 absolute/relative/symbolic/hard，明确 Windows reparse/权限结果。 |
| Shell | `Sheet` 中 `Editor` + cwd/selection token 提示；非阻塞 command 进入 TaskCenter；block command 占用 task 而非冻结窗口。 |
| 任务 | `Dock` 内 `List`；每行 `Progress`、速度、剩余、源/目标；展开显示 output/error；`Button` 取消/重试/跳过。 |

## 6. PreviewPane

预览只有在鼠标 hover 稳定 150ms、选择改变或用户 pin 后请求；过期 preview 的 `generation` 结果丢弃。类型到 presenter 的映射由 Yazi previewer/preloader 规则和 GUI capability 共同决定。

| 类型 | GUI presenter | 组件 |
|---|---|---|
| 文件夹 | 文件统计、树、最近项、权限/容量 | `Scroll` + 自定义 metadata grid + `Progress`（递归统计） |
| 文本/代码/JSON | 截断、换行、搜索、高亮、滚动 | `Scroll` + `SyntaxHighlighter`；超大文本流式读取 |
| 图像/SVG | 原图或预解码缩略图、缩放、像素/EXIF | 自定义 GPU image canvas + `Scroll` + metadata popover |
| 视频/音频 | 关键帧、时长、封面、波形/metadata；可调用系统播放 | 自定义 media presenter；`Button` 用默认 opener 播放 |
| PDF | 首屏和分页、缩放、页码 | PDF raster presenter + `Scroll`；后台预取邻页 |
| archive/disk image | 只读目录表、大小、提取 action | 自定义 virtual `FileViewport`；Yazi archive provider |
| font | glyph specimen、metadata | 自定义 font specimen presenter |
| symlink/VFS/trash/error | 目标、状态、操作按钮或诊断 | `Alert` / `DescriptionList` / `Button` |

Yazi 的 terminal image protocols（Kitty/Sixel/iTerm/Chafa/Überzug）不迁移，因为 GPUI 直接上传纹理；用户看到的是同等或更好的预览结果，不是终端协议模拟。

## 7. 设置、帮助与可访问性

设置窗口用 `Sidebar` 分类：Appearance、Navigation & Views、Preview & Cache、File Operations、Search、Extensions、Keybindings、Yazi Import、Advanced。`Form` / `Setting` 每项显示即时影响、默认值和恢复按钮。Yazi `yazi.toml`、`keymap.toml`、`theme.toml` 以“导入并预览差异”的 `Dialog` 方式处理，不能静默改写原配置。

帮助页使用 `Command` 可搜索的 action registry 和 `DataTable`；它同时显示 Windows 和 Yazi profile 的按键。每个可点击控件须有 AccessKit 名称/状态；键盘焦点、屏幕阅读、缩放、深浅主题、高对比度、中文 IME 是发布门槛。
