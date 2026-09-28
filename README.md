# OwlCommander

GPUI 原生的 Windows 文件管理器（理念源自 yazi，但非 TUI 插件运行时移植）。

## 功能

- 双窗格本地文件浏览、复制/移动/删除（走回收站）、重命名、批量新建
- SFTP 远程窗格（列举/上传/下载/远程操作）
- ZIP 归档作为只读虚拟目录浏览，归档内文件经 `%TEMP%` 缓存预览
- 文件预览（文本/Markdown/图片/PDF 摘要）、文件夹大小统计、详情面板
- 回收站浏览/还原/清空、shell 右键菜单、拖拽收发
- 侧栏位置/应用分组（可染色）、标签页工作区

## 构建

需要 Rust 1.98.0（`rustup toolchain install 1.98.0`）与已拉取的 vendored 依赖：

```powershell
.\scripts\bootstrap.ps1 -VerifyOnly   # 校验 vendored 锁定 + 离线构建
cargo +1.98.0 build --locked --offline --manifest-path vendor\gpui-component\Cargo.toml -p example-dock
# 产物：vendor\gpui-component\target\debug\OwlCommander.exe
```

开发门禁：`cargo +1.98.0 test --locked --offline`、`clippy --locked --offline -- -D warnings`、`cargo +1.98.0 fmt`。

## 结构

- `vendor/gpui-component/examples/dock/` — 应用本体（二进制 `OwlCommander`）
- `vendor/{yazi,gpui-component,zed}` — 锁定上游源码（见 `UPSTREAM_LOCK.json`）
- `docs/` — 产品契约与决策记录（`docs/decisions/`）
- `app/` — 早期 GUI crate 骨架（yazi-gui-*）

## 许可

见 `THIRD_PARTY_NOTICES.md`。vendored 组件保留各自协议（yazi MIT、gpui-component Apache-2.0、Zed 仅审计）。
