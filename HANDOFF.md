# OwlCommander 交接文档

最后更新：侧栏分组/列表虚拟化/版本 0.1.0 提交后（submodule `e5a9dc55`）

## 现状

- **工作区路径**：`D:\MyWords\VibeCoding\DuckCommander`（junction `OwlCommander` → `DuckCommander`，物理改名未做，见下文）
- **应用本体**：`vendor/gpui-component/examples/dock/`（二进制名 `OwlCommander`），GPUI 原生 GUI
- **双仓库结构**：外层仓库 + `vendor/gpui-component` submodule，每次 submodule 提交后外层要同步 gitlink、`UPSTREAM_LOCK.json`、`scripts/bootstrap.ps1` 里的期望 sha
- 全部验证门禁绿：`bootstrap.ps1 -VerifyOnly`、`cargo +1.98.0 test/clippy/fmt --locked --offline`、`git diff --check`；**37/37 测试**

## 已落地（按提交）

| 功能 | 提交 | 决策记录 |
|---|---|---|
| 操作调度器（批量删除/还原/改名走队列） | `32989a1` | 0027 |
| 系统回收站浏览/还原/彻底删除（PS COM 桥） | `32989a1` | — |
| opener 多规则 + `O` 打开方式浮层 | `32989a1` | — |
| DDS `yank`/`trash`/`quit` + `trash:`/`sftp://` 地址栏路由 | `32989a1` | — |
| SFTP 主窗格（异步列举/面包屑/上下传/远程 ops） | `75b237a4` | 0028 |
| 工具栏入口、搜索模式芯片、远程工具、依赖检测卡 | `bf2a492a` | — |
| argv/shell 抽取到 `yazi_cli.rs` + 10 新测试 | `41bdba1d` | — |
| 应用回收站浮层、路径补全、opener 规则编辑器 | `b8d5008`+`10805c2` | — |
| `title_format` 消费 | `b8d5008` | — |
| **ZIP 归档浏览（PaneProvider 枚举）** | `4bbf346c` | **0029** |
| **归档内文件预览（%TEMP% 解压缓存 + zip-slip 守卫）** | `0b3f5176` | **0030** |
| SelKey 类型化选择键（同名文件/目录不再共选）、选中行对比色 | `48b96bd7` | — |
| 详情并入预览底部 + 64–560px 可拖分隔条（详情 tab 已删） | `48b96bd7` | — |
| 图标管线改内存 BMP（去 PNG/磁盘往返）+ 后台 worker + 批量重绘 | `48b96bd7` | — |
| 后台 spawn 统一 `CREATE_NO_WINDOW`（win_spawn.rs） | `48b96bd7` | — |
| `archive://` 面包屑带 zip 本地路径前缀，可点跳回上级 | `48b96bd7` | — |
| 侧栏分组：无箭头对齐、半图标缩进、78 色二级色板持久化、单拖拽 ghost | `50cc75a6` | — |
| 文件列表 `uniform_list` 虚拟化（滚动/悬停不再全量构建行） | `50cc75a6` | — |
| 滚动条仅按位置重置（dir-watch refresh 不再把滚动拉回顶部） | `50cc75a6` | — |
| 工具栏删「设置」按钮；「快捷键帮助」改用问号图标 | `50cc75a6` | — |
| 版本 0.1.0（example-dock 包版本 + PRODUCT_VERSION） | `570131a7` | — |
| GitHub Releases 自更新（猫头鹰绿标+进度条、.old.exe 替换重启、session 恢复） | `be5e45b7` | — |
| 行右键不再叠空白菜单（blank_ctx_press 门控）；shell 菜单延迟 90ms 待 GPUI 菜单消失 | `cee952dd` | — |
| 远程文件预览（scp 下载到 %TEMP%/owl-remote-preview 缓存，按 target+path+size+mtime 哈希） | `e5a9dc55` | — |
| GitHub 三仓就位：源码 private `villatothesea/OwlCommander`、fork `gpui-component@owl-app`（.gitmodules 已指 fork）、发布仓 `OwlCommander-releases` 已发 v0.1.0（exe+sha256，更新器端到端可用） | `edbe11f` | — |

## 明确不做（不要再提）

- Lua/mlua 插件运行时、`ya pkg`/`pub`/`sub`/`cache`、外部插件接入（0026）
- 完整 `ya` CLI 套件、TUI-only 概念（suspend/passthrough/终端图形协议）
- `theme.toml` flavor 体系（走 GUI 主题引擎）
- `scrolloff`：GPUI 托管滚动容器无行级视口控制，已记录为不适用
- `open --interactive` 的 pick 浮层由系统「打开方式」承担

## 待办（建议顺序）

1. ~~归档内文件预览~~ 已落地（0030）：`PreviewTarget` 分发，归档条目异步解压到 `%TEMP%/owl-archive-preview/`（zip 路径+len+mtime 哈希槽位，256MB 上限）；详情 footer/spot 详情页走 provider 元数据；`inner_path_safe` 同时守住粘贴解压
2. **`yazi_vfs.rs` trait 化**：现在 `PaneProvider` 是枚举分发，trait 化可把 Local/Remote/Archive/trash: 真正统一；`trash:` 也可借机进主窗格
3. **远程预览**（拉取缓存，可复用 0030 的 `PreviewTarget` 分发点）、远程→远程传输、远程拖拽、侧栏位置树钉远程书签
4. **手动 Windows 验证**：编译过 ≠ 点过。需人工过一遍：回收站浮层还原/清空、路径补全下拉、opener 编辑器、`;`/`:` 命令条、zip 双击进入+粘贴解压+**归档内条目预览**、sftp 地址栏进入
5. **物理目录改名**：关 Devin 后执行：
   ```powershell
   cd D:\MyWords\VibeCoding
   rmdir OwlCommander          # 删 junction
   ren DuckCommander OwlCommander
   ```
   然后在 `OwlCommander` 路径重开工作区。

## 提交纪律（AGENTS.md 摘要）

- 改架构边界前先写 `docs/decisions/NNNN-*.md`
- `cargo +1.98.0`，全程 `--locked --offline`，不跑 `cargo update`
- submodule 提交用 `git -c user.name=… -c user.email=…`（submodule 未配身份）
- 提交前：`VerifyOnly` + test + `clippy -D warnings` + `git diff --check`
- `tools/_*.py` 是临时改码脚本，用完即删，不入库

## 环境坑（踩过的）

- **Bash heredoc/`python -c` 会吃掉一层 `\` 和 `` ` ``**：写 Rust `'\\'`、`\0`、含反引号的中文文档时用 `write` 工具写 `.py` 脚本文件再执行，或直接 `chr(92)`/`chr(39)` 拼接
- `gen` 是 Rust 保留字，别用作变量名
- `main.rs` 内 `#[test]` 曾触递归上限：新测试优先放进 `yazi_*.rs` 子模块
- `.cargo/vendor` 是 `bootstrap.ps1` 双工作区 `--sync` 生成的，不入 git；registry 缓存复制包时须按 lockfile sha256 校验
- 无主 commit 身份：submodule 用 `-c user.name` 单次指定
