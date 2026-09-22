# 上游冻结与依赖策略

## 决策

本项目只在初始化时吸收上游，随后冻结源码、Cargo.lock、工具链和外部程序版本；后续不跟踪 `main`、不使用无提交号的 Git 依赖、也不接受不经评审的 `cargo update`。

冻结基线采集时间：2026-09-18（Asia/Shanghai）。

| 项目 | 用途 | 冻结标识 | 许可 | 使用方式 |
|---|---|---|---|---|
| Yazi | 文件管理引擎、VFS、任务、配置、Lua runtime、预览协议 | `a228e69df26b9b9a68de6805099c471af5a86719` | MIT | vendored fork |
| Zed / GPUI | GPUI API、Windows 平台实现、渲染行为的审计参考 | `68ec865bfd13752328b781c376429e6c4ef29fa5` | Apache-2.0 | 仅作为 API/实现审计源，不直接与组件库混用 |
| gpui-component | 组件、主题、虚拟列表、菜单、命令面板、Dock | `27ab8e76bba409d969accdb9dc1cf9875ccda81f` | Apache-2.0 | vendored fork |
| `gpui-pre` | gpui-component 0.6.1 实际 ABI 依赖 | crates.io `0.3.5`；checksum `2a9ca98fdcad06276de623c2f48ebd710f1e7724eebef2f2673c583e85dc8335` | Apache-2.0 | 由锁文件和 vendor 固定 |

## 不能混用的 GPUI 版本

Zed 当前源码中的 crate 为 `gpui 0.2.2`；gpui-component 当前源码的 workspace 则依赖 package `gpui-pre 0.3.5`。二者不是可假定 ABI/API 兼容的一组。

因此工程的真实 GUI 组合为：

应用依赖 published `gpui-kit = "=0.6.1"`，它是该组件库公开的单一入口，并锁定匹配的 `gpui-pre 0.3.5` 依赖图。不能把 `vendor/gpui-component/crates/kit` 直接作为嵌套 path dependency：Cargo 会让外层项目成为该 crate 的 workspace root，破坏它继承的 `workspace.dependencies`。本地源码快照仍保留用于审计、补丁对照和未来受控 fork；实际构建所用的已发布 crate 将在 bootstrap 后写进 `.cargo/vendor`。

不得同时引入 Zed HEAD 的 `crates/gpui`。Zed 源码只用于理解 GPUI 的窗口、拖放、渲染和性能模式；如需升级 GPUI，必须升级整个 gpui-component 依赖图并重新完成兼容验证。

## 初始仓库布局

```text
DuckCommander/
├─ app/                         # workspace members；根 Cargo.toml 是 workspace root
├─ vendor/
│  ├─ yazi/                     # 精确 checkout 到 a228e69…，允许本项目补丁
│  ├─ gpui-component/           # 精确 checkout 到 27ab8e…，仅必要本地补丁
│  └─ zed/                      # 仅审计用的稀疏 Zed 源码
├─ .cargo/
│  ├─ config.toml               # crates.io source replacement
│  └─ vendor/                   # cargo vendor 的第三方 crate 快照
├─ docs/
├─ Cargo.lock                   # 唯一可接受的依赖解析结果
├─ rust-toolchain.toml          # 固定 Rust 1.98.0（Yazi 基线的 MSRV）
└─ THIRD_PARTY_NOTICES.md
```

`vendor/yazi` 和 `vendor/gpui-component` 保留各自 `.git` 元数据或在 `UPSTREAM_LOCK.json` 中保存 `origin`、commit、许可证摘要和 SHA-256；两者不能以浮动 branch 作为依赖来源。执行首次解析后运行 `cargo vendor .cargo/vendor`，将 `.cargo/config.toml` 指向该目录。CI 使用 `cargo build --locked --offline`，由此保证未来网络和 registry 变化不会改变产物。

## 更新政策

默认不更新。若未来决定更新，必须是显式的“升级项目”，且需要：

1. 新建分支和新的 `UPSTREAM_LOCK.json`；绝不覆盖现有冻结基线。
2. 同时升级 GPUI 与 gpui-component 的兼容组合，而非单独替换其中一个。
3. 对 Yazi 的所有 public 命令、配置 schema、Lua API、VFS provider、官方插件运行回归矩阵。
4. 对 Windows 拖放、IME、回收站、路径、预览、十万项目录和 GPU 回归运行验收。
5. 审核所有新依赖许可证并更新 NOTICE。

## Yazi 源码使用策略

Yazi workspace 当前默认程序是 `yazi-fm`（TUI）和 `yazi-cli`。`yazi-core`、`yazi-actor`、`yazi-plugin`、`yazi-runner`、`yazi-vfs` 之间仍含有面向终端应用的耦合；不能把 `yazi-fm` 当作普通 library 直接嵌入 GPUI。

项目采用 **冻结 fork + 明确提取边界**，而非复制粘贴或调用外部 `yazi.exe`：

* 保留并复用：`yazi-fs`、`yazi-vfs`、`yazi-scheduler`、`yazi-watcher`、`yazi-config`、`yazi-plugin`、`yazi-runner`、`yazi-dds`、`yazi-shared` 中不依赖 terminal renderer 的逻辑。
* 从 `yazi-core` / `yazi-actor` 提取或镜像：Tab、History、Folder、Sort、Filter、Finder、Yanked、Visual、操作命令和任务状态机。
* 禁止链接：`yazi-tui`、`yazi-term`、`yazi-tty`、`yazi-emulator`、Ratatui renderer。它们属于原 TUI 程序，保留在 vendored Yazi 供对照与终端回退，不进入 GUI 的依赖图。
* 新增 `yazi-gui-bridge`：只向 GUI 暴露稳定、序列化的 DTO、命令和事件，不泄露 Yazi 内部全局状态、Ratatui `Buffer` 或 Lua userdata。

该边界使 GUI 可使用 Yazi 功能，同时使 GPUI 渲染、鼠标交互和 Windows 平台代码不污染上游引擎。
