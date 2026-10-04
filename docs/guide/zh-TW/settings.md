# 設定

點工具列齒輪或命令面板（Ctrl+P →「Settings」）開啟**設定**視窗，
含行為、外觀、選單、關於四頁。

## 行為

- **語言** —— English / 简体中文 / 繁體中文，立即生效並保存。
- 隱藏檔案、資料夾優先、排序方式、opener 規則。
- 右鍵選單配置——使用系統選單或自訂配置。

## 外觀

- 明暗模式、UI 字級、CJK/西文/等寬字型、佈景顏色。
- 命名佈景（Kami、Default Dark/Light，可自行新增）。

## 選單

自訂右鍵選單項目的顯示、文字與順序——包括檔案、資料夾、空白處的
Windows 系統動詞。

## 進階（yazi.toml）

變更會直接寫入 `yazi.toml`：

- `sort_sensitive` —— 檔名排序區分大小寫
- `scrolloff` —— 捲動時上下保留 N 列邊距
- `mouse_events` —— 開關清單中的滑鼠點擊行為
- `mgr.ratio` —— 窗格分割比例，如 `1,4,3`（Apply 立即生效）
- `title_format` —— 視窗標題範本
- `theme flavor` —— 社群 yazi 佈景的明/暗 flavor 名稱
- `preview.*` —— 換行、tab 寬、影像尺寸上限（見
  [預覽](preview.md#預覽調校)）

## 關於

版本、內嵌開源元件授權清單、檢查更新，以及安裝目錄維護
（遷移 / 解除安裝）。
