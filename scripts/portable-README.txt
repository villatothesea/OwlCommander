======================================================================
English
======================================================================
OwlCommander @VERSION@ - Windows x64 portable

Contents
  OwlCommander.exe   main program (Geist Mono embedded)
  user guide         https://owlcommander.pages.dev/help

Single file, always portable
  The exe is fully self-contained: on first run it creates a Data\ folder
  beside itself and keeps every setting, session and cache there.
  Nothing is written to %APPDATA% or the registry — delete the folder
  and nothing is left behind. A config folder from an older
  %APPDATA% install is moved into Data\ automatically on first run.

Search
  fd / rg are embedded in the exe; on first search they extract to
  Data\runtime\search-tools\ (no manual tools\ needed).

Update check
  Settings -> About -> Check for updates
  Local mock test: run scripts\serve-update-mock.ps1 first, then set env var
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest

======================================================================
简体中文
======================================================================
OwlCommander @VERSION@ - Windows x64 便携版

内容
  OwlCommander.exe   主程序（内嵌 Geist Mono 字体）
  使用指南           https://owlcommander.pages.dev/help

单文件，始终便携
  exe 完全自包含：首次运行会在自身旁边创建 Data\ 文件夹，
  所有设置、会话和缓存都保存在其中。
  不会向 %APPDATA% 或注册表写入任何内容——
  删除该文件夹即彻底卸载。旧版保存在 %APPDATA% 的配置
  会在首次运行时自动迁移到 Data\。

搜索
  fd / rg 已内嵌在 exe 中；首次搜索时会解压到
  Data\runtime\search-tools\（无需手动准备 tools\）。

检查更新
  设置 -> 关于 -> 检查更新
  本地模拟测试：先运行 scripts\serve-update-mock.ps1，然后设置环境变量
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest

======================================================================
繁體中文
======================================================================
OwlCommander @VERSION@ - Windows x64 免安裝版

內容
  OwlCommander.exe   主程式（內建 Geist Mono 字型）
  使用指南           https://owlcommander.pages.dev/help

單一檔案，永遠免安裝
  exe 完全自給自足：首次執行時會在自身旁邊建立 Data\ 資料夾，
  所有設定、工作階段與快取都保存在其中。
  不會寫入 %APPDATA% 或登錄檔——
  刪除該資料夾即完全移除。舊版放在 %APPDATA% 的設定
  會在首次執行時自動搬移到 Data\。

搜尋
  fd / rg 已內嵌在 exe 中；首次搜尋時會解壓縮到
  Data\runtime\search-tools\（不需手動準備 tools\）。

檢查更新
  設定 -> 關於 -> 檢查更新
  本機模擬測試：先執行 scripts\serve-update-mock.ps1，然後設定環境變數
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest

======================================================================
Deutsch
======================================================================
OwlCommander @VERSION@ - Windows x64 portabel

Inhalt
  OwlCommander.exe   Hauptprogramm (Geist Mono eingebettet)
  Benutzerhandbuch   https://owlcommander.pages.dev/help

Eine Datei, immer portabel
  Die exe ist vollständig eigenständig: beim ersten Start legt sie einen
  Data\-Ordner neben sich an und hält alle Einstellungen, Sitzungen und
  Caches dort. Nichts wird nach %APPDATA% oder in die Registry
  geschrieben — den Ordner zu löschen entfernt alles. Eine ältere
  Konfiguration aus %APPDATA% wird beim ersten Start automatisch
  nach Data\ verschoben.

Suche
  fd / rg sind in der exe eingebettet; bei der ersten Suche werden sie nach
  Data\runtime\search-tools\ entpackt (kein manuelles tools\ nötig).

Update-Suche
  Einstellungen -> Info -> Nach Updates suchen
  Lokaler Test: zuerst scripts\serve-update-mock.ps1 ausführen, dann die
  Umgebungsvariable
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest
  setzen

======================================================================
Français
======================================================================
OwlCommander @VERSION@ - Windows x64 portable

Contenu
  OwlCommander.exe   programme principal (Geist Mono intégré)
  guide utilisateur  https://owlcommander.pages.dev/help

Un seul fichier, toujours portable
  L'exe est entièrement autonome : au premier lancement il crée un dossier
  Data\ à côté de lui et y conserve tous les réglages, sessions et caches.
  Rien n'est écrit dans %APPDATA% ni dans le registre — supprimez le
  dossier et il ne reste rien. Une configuration héritée de %APPDATA%
  est automatiquement déplacée dans Data\ au premier lancement.

Recherche
  fd / rg sont intégrés à l'exe ; à la première recherche ils s'extraient dans
  Data\runtime\search-tools\ (pas besoin de tools\ manuel).

Recherche de mises à jour
  Paramètres -> À propos -> Rechercher des mises à jour
  Test local : exécutez d'abord scripts\serve-update-mock.ps1, puis définissez
  la variable d'environnement
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest

======================================================================
日本語
======================================================================
OwlCommander @VERSION@ - Windows x64 ポータブル

内容
  OwlCommander.exe   メインプログラム（Geist Mono 内蔵）
  ユーザーガイド     https://owlcommander.pages.dev/help

単一ファイル、常にポータブル
  exe は完全に自己完結しています：初回起動時に自分の隣に Data\
  フォルダーを作り、設定・セッション・キャッシュをすべてそこに
  保存します。%APPDATA% やレジストリには何も書き込みません——
  フォルダーを消せば何も残りません。以前 %APPDATA% にあった
  設定は初回起動時に自動で Data\ へ移動されます。

検索
  fd / rg は exe に内蔵されており、初回の検索時に
  Data\runtime\search-tools\ へ展開されます
  （tools\ を手動で用意する必要はありません）。

更新の確認
  設定 -> バージョン情報 -> 更新を確認
  ローカルのモックテスト：先に scripts\serve-update-mock.ps1 を実行し、
  環境変数
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest
  を設定してください

======================================================================
한국어
======================================================================
OwlCommander @VERSION@ - Windows x64 포터블

구성
  OwlCommander.exe   메인 프로그램(Geist Mono 내장)
  사용 설명서        https://owlcommander.pages.dev/help

단일 파일, 항상 포터블
  exe는 완전히 자립형입니다: 첫 실행 시 자신 옆에 Data\ 폴더를 만들고
  모든 설정, 세션, 캐시를 그곳에 보관합니다.
  %APPDATA%나 레지스트리에는 아무것도 쓰지 않습니다——
  폴더를 삭제하면 아무것도 남지 않습니다. 이전에 %APPDATA%에 있던
  설정은 첫 실행 시 자동으로 Data\로 옮겨집니다.

검색
  fd / rg가 exe에 내장되어 있으며, 첫 검색 시
  Data\runtime\search-tools\에 자동으로 풀립니다
  (tools\를 수동으로 준비할 필요가 없습니다).

업데이트 확인
  설정 -> 정보 -> 업데이트 확인
  로컬 모의 테스트: 먼저 scripts\serve-update-mock.ps1을 실행한 다음 환경 변수
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest를 설정하세요
