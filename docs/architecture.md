# 最终架构与产品契约

## 1. 最终产品

DuckCommander 是完整的图形化文件管理器，而不是 TUI 套壳。默认体验面向鼠标、触控板和 Windows 用户；Yazi 的键盘命令、Lua 自动化、异步任务、插件机制、虚拟文件系统、预览管线和配置语义均作为一等能力保留。

最终版本支持：本地磁盘、UNC 路径、Yazi VFS/远程位置、回收站、多个窗口和标签页、列表/详细信息/缩略图网格、原生拖放、完整文件操作、筛选/查找/全局或 provider 搜索、所有内建预览种类、任务管理、外部 opener、Yazi 配置导入、Yazi Lua 扩展宿主和终端版回退。

### 非目标

* 不尝试把 Ratatui 像素缓冲翻译为 GPUI 控件。
* 不以 Explorer 作为功能上限；Yazi 的 VFS、Lua、批量动作、任务调度和插件能力必须保留。
* 不承诺未经改造的第三方 **终端 UI** 插件在原位绘制；见 `yazi-compatibility.md` 的插件兼容契约。这是 GUI 重写不可规避的边界，而不是一个可通过包装解决的问题。

## 2. 分层

```text
┌───────────────────────────────────────────────────────────────────────┐
│ gpui-shell                                                            │
│ Window、TitleBar、Menu、Tabs、Sidebar、Dock、Dialog、Notification       │
├───────────────────────────────────────────────────────────────────────┤
│ yazi-gui-ui                                                           │
│ FileViewport、PreviewPane、Operation UI、Search、Settings、PluginHost │
├───────────────────────────────────────────────────────────────────────┤
│ yazi-gui-application                                                  │
│ Reducer、Action dispatcher、Window session、Command registry、DTO     │
├───────────────────────────────────────────────────────────────────────┤
│ yazi-gui-bridge                                                       │
│ 稳定 Engine API、事件流、请求取消、GUI Plugin UI IR、权限边界          │
├───────────────────────────────────────────────────────────────────────┤
│ yazi-engine（冻结 Yazi fork 的无界面核心）                            │
│ Core/VFS/FS/Scheduler/Watcher/Plugin/Runner/Config/DDS                │
├───────────────────────────────────────────────────────────────────────┤
│ platform-windows                                                      │
│ COM Shell、IFileOperation、Recycle Bin、D&D、缩略图、关联程序、IME     │
└───────────────────────────────────────────────────────────────────────┘
```

依赖只能由上至下。GUI 绝不可直接访问 `std::fs` 或 Windows Shell；引擎绝不可引用 GPUI 类型。插件与 GUI 间只传递 `GuiEvent`、`GuiCommand`、`GuiView`（受限的序列化 UI 描述）和文件 DTO。

## 3. Cargo workspace

```text
app/crates/
├─ yazi-gui-app/                # main、初始化、窗口生命周期、DI
├─ yazi-gui-ui/                 # GPUI Entity、views、主题与组件装配
├─ yazi-gui-viewport/           # 高性能 FileViewport：列表、网格、框选、D&D
├─ yazi-gui-preview/            # PreviewController、文本/图像/媒体/归档 presenter
├─ yazi-gui-application/        # commands、reducers、window/tab session
├─ yazi-gui-bridge/             # engine facade、DTO、event protocol、cancellation
├─ yazi-gui-engine/             # 从 vendor/yazi 提取/封装的无 UI 引擎
├─ yazi-gui-plugin-host/        # Lua runtime、Yazi plugin adapter、GuiView IR
├─ yazi-gui-storage/            # SQLite：工作区、历史、收藏、布局、缓存索引
├─ yazi-gui-platform/           # 平台 trait，纯接口和测试 fake
├─ yazi-gui-platform-windows/   # Windows 实现
└─ yazi-gui-testkit/            # 虚拟文件系统、时间、Shell、拖放和截图 test doubles
```

## 4. 引擎 API

`yazi-gui-bridge` 是唯一跨层入口；每次请求附带 `RequestId`、`LocationRevision` 和 `CancellationToken`。用户离开目录、切换 tab、关闭预览时取消低优先级工作；迟到的结果按 revision 丢弃。文件写入还必须经过唯一的 `OperationDispatcher`，其 provider/capability、COM 线程与删除降级规则见 [平台操作、删除与线程模型决策](platform-operation-contract.md)。

```rust
pub trait FileEngine {
    async fn list(&self, request: ListRequest) -> Result<FolderSnapshot>;
    async fn inspect(&self, location: Location) -> Result<EntryMetadata>;
    async fn execute(&self, plan: OperationPlan) -> Result<TaskId>;
    async fn preview(&self, request: PreviewRequest) -> Result<PreviewHandle>;
    async fn search(&self, request: SearchRequest) -> Result<SearchHandle>;
    async fn open(&self, request: OpenRequest) -> Result<OpenDisposition>;
    fn subscribe(&self) -> EventStream<EngineEvent>;
}
```

`Location` 保留 Yazi 的 `Url` 语义，不退化为 `PathBuf`：`file://`、`trash://`、`remote://`、搜索 provider、归档/VFS 的 URI 都必须可表达。`Entry` 必须包含稳定 key、URL、显示名、原始名、文件类型、MIME、属性、symlink/VFS capability、Git/插件 decoration 和 revision。

## 5. 状态模型

每个窗口有 `WindowSession`；每个 tab 有独立的 `TabSession`：

```text
TabSession
├─ Location + BackStack + ForwardStack
├─ FolderSnapshot + sort/filter/find state
├─ SelectionModel（单选、范围、多选、跨目录 yanked 集）
├─ ViewMode（details/list/grid）+ viewport scroll anchor
├─ PreviewState（pinned/hovered、seek、generation、error）
├─ OpenWith / dialog / context-menu transient state
└─ Request generations + cancellation handles
```

全局共享：剪贴板/yank、任务中心、插件 runtime、配置、挂载与 watcher、DDS、缩略图内存 LRU。SQLite 持久化窗口布局、每个 tab 最近位置、收藏、历史、视图设置、列宽、搜索历史、预览缓存索引和任务记录；不持久化未完成的危险文件操作。

## 6. 异步、任务与文件一致性

* GPUI 线程只处理输入、reducer 和绘制；目录枚举、MIME、VFS、缩略图、PDF/视频帧、hash、ripgrep、复制/移动均在 Tokio / Yazi scheduler。
* 使用 Yazi 已有的 worker 类别和优先级语义：可见项的 fetch/preview 高于预取，操作任务高于缓存清理，插件 worker 有独立上限。
* 列表先流式显示基础条目，再并发填充 MIME、大小、Git、缩略图；排序按当前定义在 metadata 完整后稳定更新，不可导致鼠标下的行“跳点误操作”。
* watcher 事件合并去抖、按目录 revision 应用；本应用发起的操作产生标记事件，避免重复刷新和选择丢失。
* 每个 `OperationPlan` 在开始前进行 capability、同路径冲突、源/目标相同、权限、磁盘空间与覆盖预检；`OperationDispatcher` 是唯一有写权限的模块。不能让 Yazi scheduler 和 `IFileOperation` 对同一请求各执行一次。

## 7. Windows 平台契约

`yazi-gui-platform-windows` 提供：

* `IFileOperation` / Shell API：只为 `WindowsShellLocal` provider 执行 copy、move、rename、delete、进度、系统冲突体验和回收站；其他 provider 永远由其 Yazi VFS executor 执行。
* `IDataObject`、`IDropTarget`、`CF_HDROP`：Explorer ↔ 应用和应用内拖放；按 Ctrl/Shift/Alt 显示 copy/move/link 效果。
* Shell item 图标、文件类型、关联应用、Open With、Properties、Reveal in Explorer。
* Windows 长路径、盘符、UNC、reparse point、ACL、只读/隐藏/系统属性、UAC/权限失败映射。
* Windows 搜索、回收站或 Shell namespace provider 通过 adapter 映射到 `Location`，不把 COM 细节泄露到引擎。

所有系统文件对话框、属性页和“打开方式”都通过 Windows Shell，不自行伪造其权限语义。
