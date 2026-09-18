# 0021：Tabs / Panes 与 Yazi 底层适配

日期：2026-09-18

## 结论（先定方向）

1. **Tab = Yazi tab**：每个 tab 自有 cwd（Location）、history、view/filter、selection；GUI 已有 TabState + WindowSession，继续沿这条线增强（关闭确认、标签拖拽排序后置），不要另起一套「工作区」。
2. **Pane ≠ IDE 随意分屏**：优先对齐 Yazi mgr.ratio = [parent, current, preview] 三栏：
   - **parent**：父目录列表（当前目录在父列表中高亮）
   - **current**：主 FileViewport（已有）
   - **preview**：预览栏（已有）
3. **底层复用**：三栏都走同一套 Bridge / WatchedFolderSession / FolderSnapshot / SelectionModel；parent 只是「另一个 Location 的 session」，不是第二套 VFS。
4. **不优先做**：自由 tiling、一窗多 cwd 无关联分屏。若以后要双 cwd（类似 vim 双栏），应映射为 Yazi 的 tab 对 + 焦点 pane，而不是无关 split。

## 与现有代码的映射

| Yazi | GUI 现状 | 下一步 |
|---|---|---|
| tabs | WindowSession / TabState | 用 gpui-component TabBar 美化；保留现有 action |
| ratio parent | 无 | 增加 parent_pane_visible + parent session |
| ratio current | FileViewport | 保持 |
| ratio preview | preview pane | 保持；宽度进 LayoutStore |
| tab-scoped yank | 应用内 clipboard | 可保持全局 yank（Yazi 亦偏全局） |

## 实现顺序

1. parent pane 可开关（读 
atio 第一段 >0 则默认开）
2. LayoutStore 持久化 parent 宽/显隐
3. TabBar 组件化美化
4. （后）双 cwd 实验仅当 parent/current 模型不够用时再开决策

## 明确不做（本 epic 内）

* 把 GPUI 窗口拆成多进程对齐 Yazi DDS 多实例（DDS 另切片）
* 在未统一快捷键清单前改 tab 快捷键语义
