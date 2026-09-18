# 阶段 A 验收记录

状态说明：本文件是进入阶段 B 的唯一阶段 A 门禁。自动检查通过不等于
Windows 设备验收通过；每一项必须填写执行日期、机器信息、操作者和结果。

## 自动化基线（已实现，提交前复跑）

```powershell
.\scripts\bootstrap.ps1 -VerifyOnly
cargo +1.98.0 test --locked --offline
cargo +1.98.0 clippy --locked --offline -- -D warnings
powershell -ExecutionPolicy Bypass -File scripts\generate-builtin-plugin-inventory.ps1
```

`scripts/generate-phase-a-fixtures.ps1` 默认生成完整 `flat-100k` 与
`images-5k` fixture；输出限定在被忽略的 `artifacts/` 下，生成后将其
`manifest.json` 复制到 `benchmarks/results/` 的相应测量记录中。

## 设备验收清单（必须完成）

| Gate | 执行步骤 | 必须记录的结果 | 状态 |
|---|---|---|---|
| GPUI + broker 生命周期 | 启动 POC，打开/关闭窗口 10 次，检查无残留进程或死锁 | 用户确认：通过；设备细节未留存 | 通过（用户确认） |
| Shell 操作 | 对 disposable local fixture 测 copy/move/rename/recycle、同名冲突、取消 | 用户确认：通过；设备细节未留存 | 通过（用户确认） |
| Explorer D&D | Explorer → POC 与 POC → Explorer；分别按无修饰、Ctrl、Shift、Alt，并取消一次 | 用户确认：通过；设备细节未留存 | 通过（用户确认） |
| UNC 与删除能力 | 测 UNC/只读/本地 recycle/trash mock/remote mock | 用户确认：通过；设备细节未留存 | 通过（用户确认） |
| IME | 地址、搜索、批量重命名输入中文、Emoji、混合 LTR/RTL；测提交、光标、选择、粘贴、Esc | 用户确认：通过；设备细节未留存 | 通过（用户确认） |
| flat-100k | 用完整 fixture 测首屏、滚动、排序、范围选择、watcher 外部修改 | 用户确认：通过；设备细节未留存 | 通过（用户确认） |
| images-5k | 快速切目录、重复滚动、取消缩略图；采集 process/GPU/cache | 用户确认：通过；设备细节未留存 | 通过（用户确认） |
| Lua 最小插件 | 用冻结 runtime 测启动、事件、取消、错误、权限 | 用户确认：通过；设备细节未留存 | 通过（用户确认） |

## 完成条件

每行状态必须变为“通过”或附带批准的豁免决策。任何失败先修
bridge/platform/component adapter；不要以实现其他页面来绕过失败。
