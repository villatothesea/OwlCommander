# FileViewport 回归交接单（2026-09-18）

## 当前状态

用户最后截图显示应用位于 `file://d:/`，文件区**完全为空**。此前同一问题先表现为每个目录只显示排序后的前一或两项。不要宣称阶段 D 已完成，也不要要求用户继续做 D 阶段验收。

用户明确要求当前 agent 停止开发；后续由另一位 agent 接手。

## 已确认事实

2026-09-18 的只读 PowerShell 检查：

| 路径 | 真实项目数 |
|---|---:|
| `D:\MyWords\VibeCoding` | 33 |
| `D:\` | 11 |
| `E:\` | 4 |

`app/crates/yazi-gui-engine/src/lib.rs` 的本地引擎使用 `fs::read_dir`，且 `LOCAL_LIST_BATCH_SIZE = 128`；上述目录均应通过单个 `ListEvent::Entries` 批次送达。

`app/crates/yazi-gui-bridge/src/lib.rs` 的 `FolderSnapshot` 使用 `BTreeMap<stable_key, Entry>` 合并 entries。提交 `32b97a8` 新增 `entry_count()` 与一个 384 项、三页 entries 的回归测试，已通过。这仅证明单元测试中的 engine → bridge 路径不会只保留前两项；**不证明真实 app 渲染路径正确**。

## 历史定位

用户反馈：在 `Ctrl+A`、`Ctrl` 多选、`Esc` 清除选择已验收时，目录列表完整。

随后两个提交将完整 `.children(entries)` 渲染替换为 `v_virtual_list`：

    83ce908 feat(viewport): virtualize details and list rows
    2c99ab1 feat(viewport): virtualize grid rows

用户随后开始报告所有视图只显示前一或两项。这是当前最强的回归关联，但尚没有同一 UI 路径的可执行测试证据。

当前 HEAD 还包含：

    32b97a8 test(viewport): expose folder snapshot count
    6206851 fix(viewport): restore complete directory rendering

`6206851` 移除了虚拟列表和框选依赖，净删约 200 行，但用户最后截图显示空文件区，因此它也不是可接受修复。

三次错误的 UI 补丁及其 revert 也在历史中：

    fe03578 / 744c25a / ae30433
    06df460 / 2584aa3 / 69819c4

不要再在这些提交上猜测性增加 wrapper、`flex_1`、滚动容器或普通目录分支。

## 接手步骤（按证据推进）

1. 先执行 `git status --short` 与 `git log --oneline -20`；不要重写历史或使用 `git reset --hard`。
2. 建立固定 4 项 fixture 的最小 UI 复现，必须覆盖 `DesktopShell::render` 的同一渲染路径，断言最终视图树或截图含 4 个条目；不能只测 `FolderSnapshot`。
3. 临时诊断时只显示 `FolderSnapshot::entry_count()` 与 `filtered_entries().len()`，确认真实窗口对 `D:\` 的值是 11；完成定位后不要把调试文案留作产品功能。
4. 用 `git worktree` 或可逆 checkout 比较 `0815bf8`（选择验收点）和 `83ce908` / `2c99ab1`，每次只验证一个二进制；不要污染主工作树。
5. 如虚拟列表为根因，先恢复已验证的完整 `.children(rows)`；只有在 GPUI 布局测试与 100k 实测后才重引入虚拟化。
6. 每个修复一个 commit。提交前依次执行 `scripts/bootstrap.ps1 -VerifyOnly`、`cargo +1.98.0 test --locked --offline`、`cargo +1.98.0 clippy --locked --offline -- -D warnings`、`git diff --check`。
7. 修复后先只验证：`D:\` 显示 11 项，`E:\` 显示 4 项，`D:\MyWords\VibeCoding` 显示 33 项；通过后再恢复选择验收。

## 禁止事项

- 禁止修改 `vendor/`，普通构建必须 `--locked --offline`。
- D 阶段不得直接写文件；Explorer 拖入提示不是文件操作完成。
- 不要声称缩略图、虚拟化、拖放或 D 阶段已全部完成。
- 目录缺项或为空时，不要要求用户验收任何后续功能。

## 相关文件

- `app/crates/yazi-gui-app/src/main.rs`：渲染、选择、地址栏、缩略图。
- `app/crates/yazi-gui-bridge/src/lib.rs`：`FolderSnapshot`、`FolderSession`、watcher session。
- `app/crates/yazi-gui-engine/src/lib.rs`：本地 `read_dir` 与分页。
- `docs/delivery-plan.md` 及 `docs/decisions/0011-file-viewport-phase-d-acceptance.md`：此前对 D 的完成表述已被该回归否定；真正修复并验收后应更正。
