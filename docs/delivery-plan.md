# 实施阶段、验收与风险

## 1. 阶段原则

阶段只拆分交付顺序，不删减最终功能。每阶段合并前必须保持既有功能可运行，且不把“以后再做”的接口留成未经验证的占位符。

## 2. 阶段与里程碑

| 阶段 | 产出 | 退出标准 |
|---|---|---|
| A. 冻结与可编译基线 | 根 workspace、vendor、Cargo.lock、`.cargo/config.toml`、离线 build、Yazi actor/action 清单、许可 NOTICE、`UPSTREAM_LOCK.json` | Windows CI `--locked --offline`；`scripts/bootstrap.ps1 -VerifyOnly` 通过；能证明使用的 GPUI ABI 是 `gpui-pre 0.3.5`。 |
| B. 引擎边界 | `yazi-gui-engine`、bridge DTO、mock platform、Location/VFS、scheduler/task event bridge | 已完成：无 GPUI 依赖的 engine/bridge/platform/testkit 边界、本地/VFS 分批列举、可传播取消、folder session/snapshot 与 stable-key selection reducer、统一 task 状态机、显式 PlanId dispatcher、watcher reconciliation/平台 watcher DTO 和 Windows Shell STA executor 均有自动验证。冻结 Yazi runtime relay 与真实远端 provider 仍是后续独立集成/手工服务门槛，不能以 contract 代替。 |
| C. 桌面 shell | 多窗口、tab、sidebar、地址栏、布局持久化、主题、命令 registry | 已完成：独立 `yazi-gui-app` 已具备多窗口、tab、sidebar、地址输入、导航、watcher 刷新、布局跨重启保存、深浅主题和 Windows 快捷键；[0010](decisions/0010-desktop-shell-phase-c-acceptance.md) 已记录自动证据及 Windows 手工 IME/DPI/鼠标验收。 |
| D. FileViewport | details/list/grid、虚拟化、列、selection、框选、D&D、Windows external drop | 实现已完成：details/list/grid、稳定 selection、框选、可见行虚拟化、128 项有界异步缩略图缓存和 Explorer 双向传输均已接线；已完成设备退出（2026-09-18）：见 [0011](decisions/0011-file-viewport-phase-d-acceptance.md)。(decisions/0011-file-viewport-phase-d-acceptance.md) 的目标设备与数据规模验收。 |
| E. 全文件操作 | 操作计划、clipboard/yank、冲突、任务 Dock、回收站、link、rename/bulk、shell | **有条件退出（2026-09-18）**：见 [0013](decisions/0013-phase-e-operations-acceptance.md)。copy/cut/paste、回收站删除、永久删除二次确认、重命名、硬链、打开、Explorer 拖入、Task Dock 已手测通过；后补：系统剪贴板、批量重命名、执行中取消、应用内回收站恢复、冲突对话框。 |
| F. 预览与搜索 | Yazi preview adapter、image/PDF/video/archive/font/text presenters、search provider | **有条件退出（2026-09-18）**：文本/图片、递归搜索、PDF/媒体/归档元信息已验收；页面/视频光栅化与字体、Yazi preview adapter 后置。见 [0015](decisions/0015-phase-f-preview-acceptance.md)。 |
| G. Yazi 扩展完整性 | config/keymap/theme import、Lua host、GuiView IR、DDS/chooser、插件清单 | **G0 进行中**：命令面板 + keymap 只读浏览。见 [0016](decisions/0016-phase-g-extensions-kickoff.md)。整阶段退出仍要求 actor/action diff 与 plugin contract tests。 |
| H. 发布硬化 | settings、accessibility、Windows installer/signing、crash/log、migration、性能回归 | 全矩阵、offline release、升级/降级、长路径/UNC/权限/回收站手测通过。 |

## 3. 强制 POC（阶段 A 前完成）

1. `gpui-pre 0.3.5 + gpui-component 0.6.1` 在目标 Windows、显卡驱动和高 DPI 下启动。
2. OLE `IDataObject` 外部拖入与从 GPUI 视图拖到 Explorer；包括 Ctrl/Shift/Alt 效果。
3. Windows IME：地址栏、批量重命名 Editor、搜索、中文/Emoji/右到左文件名。
4. 10 万项目虚拟列表：滚动、Ctrl/Shift 多选、排序、watcher 修改、不漏选不误点。
5. 5000 图像网格：内存上限、缩略图取消、快速换目录、GPU texture 回收。
6. Yazi Lua plugin 的最小功能插件和 GuiView plugin：启动、事件、取消、错误、权限。

任一失败时先修 bridge/platform/component adapter；不得先实现大量页面再回头赌底层行为。

## 4. 测试矩阵

| 层 | 自动测试 | 手工/设备测试 |
|---|---|---|
| 引擎 | 临时目录、fake VFS、排序/filter、操作计划、race/cancel、Yazi config/Lua contract | remote/VFS 真实服务和断网恢复 |
| UI reducer | action → state snapshot、actor coverage diff、selection invariants、过期事件丢弃 | 鼠标、触控板、键盘、触摸（如支持） |
| Viewport | 计算/命中/框选/拖放 unit test，截图 golden | 高 DPI、缩放、极大目录、GPU 压力 |
| Windows | mock COM 后的 operation contract、path/ACL mapping | Explorer D&D、Recycle Bin、UNC、长路径、UAC、shell menu、默认应用 |
| Preview | decoder/cache quota、MIME fallback、generation cancellation | 图片/视频/PDF/Archive/Font 多格式和损坏文件 |
| Plugin/VFS | Lua fixture、permission、GuiView schema、provider conformance | 官方/常用插件和真实远程端 |
| 发布 | `--locked --offline`、SBOM/license、installer smoke | 干净 Windows VM 安装、升级、卸载、文件关联（若启用） |

## 5. 性能预算

预算不是优化建议，而是发布门槛；基准机器记录在 `benchmarks/README.md`。

基准机、Windows build、GPU 驱动、分辨率/DPI、后台服务、测试数据清单、预热规则、采样次数与 P95 算法固定写在 `benchmarks/README.md`；该文件和可生成的数据集/runner 属于阶段 A 的产物。没有该基准契约就不能宣称性能达标。

* 启动到可交互 shell：P95 < 1.5 s（不等待目录缩略图）。
* 已缓存普通目录切换：P95 < 100 ms；首批可见条目 < 200 ms。
* 100,000 条 details list：滚动过程中 UI 帧不因枚举/MIME/缩略图阻塞；仅渲染可见 buffer。
* 5,000 图片 grid：内存和 GPU texture 受 `image_alloc` 映射预算约束；离开目录后取消非可见工作。
* 文件操作进度：250 ms 内出现任务；取消请求 < 250 ms 被任务接受（底层不可中断 syscall 例外需说明）。
* 不允许在 GPUI render/update 回调执行同步文件 IO、图像解码、PDF/video raster、SQLite 全表扫描或 shell process wait。

## 6. 主要风险和预案

| 风险 | 影响 | 控制 |
|---|---|---|
| GPUI/component ABI 快速演进 | 无法重现构建或升级成本大 | 版本/lock/vendor 三重冻结；不跟 upstream；POC 先行。 |
| Yazi 内核与 TUI actor 耦合 | 直接复用失败或 GUI 污染 | fork 中提取 engine facade；保持 actor coverage 自动比对。 |
| 终端 UI 插件 | 不能在原位渲染 | GuiView IR + manifest + 显式 TUI fallback，绝不虚假兼容。 |
| Windows Shell/拖放/回收站差异 | 大众用户最易遇到数据风险 | platform adapter 集中封装，真实 Explorer matrix、provider capability 和唯一 OperationDispatcher。 |
| 缩略图/媒体依赖或安全 | 内存、崩溃、恶意文件风险 | 进程隔离/可取消 worker、大小/时间预算、内容类型 fallback、缓存配额。 |
| VFS 与本地路径混用 | remote/archive 功能退化 | API 以 `Location` 为核心；禁止 UI 直接 `PathBuf` 假设。 |

## 7. Definition of Done

最终完成必须同时满足：

1. 冻结 Yazi 基线的内建 action 与配置字段都有实现条目、测试和 GUI 或明确的可达回退。
2. 文件浏览、预览、操作、VFS、任务、Lua、DDS、chooser、package/theme/keymap import 全部在一个安装包可用。
3. 所有 destructive action 都先形成可显示的 `OperationPlan`，默认删除进入回收站，永久删除有明确确认。
4. 组件边界保持：引擎零 GPUI、GUI 零直接文件写、平台 API 不泄露、插件无任意 GUI 内存访问。
5. Windows 人工矩阵、性能预算、无障碍/IME、离线锁定构建和许可证审计全部通过。
