# DuckCommander 设计文档

本目录定义 DuckCommander 的最终产品与实施契约：它是一个 Windows 优先、鼠标优先、以 GPUI 渲染的原生文件管理器；它保留 Yazi 的文件管理、异步任务、VFS、Lua 扩展、预览和配置能力，而不把终端 UI 嵌入窗口。

仓库基线和唯一 bootstrap 指令见仓库根的 `UPSTREAM_LOCK.json`、`rust-toolchain.toml`、`.cargo/config.toml` 与 `scripts/bootstrap.ps1`。在 `scripts/bootstrap.ps1 -VerifyOnly` 通过前，本设计不能进入阶段 B 或任何业务实现。

阅读顺序：

1. [最终架构与产品契约](architecture.md)
2. [交互与组件规格](ui-interaction-spec.md)
3. [Yazi 功能兼容矩阵](yazi-compatibility.md)
4. [上游冻结与依赖策略](upstream-lock.md)
5. [实施阶段、验收与风险](delivery-plan.md)
6. [平台操作、删除与线程模型决策](platform-operation-contract.md)

这五份文档共同构成后续实现的唯一设计基线。若实现与文档不一致，先更新设计决策记录，再写代码。
