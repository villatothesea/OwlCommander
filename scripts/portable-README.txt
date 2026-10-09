======================================================================
English
======================================================================
OwlCommander @VERSION@ - Windows x64 portable

Contents
  OwlCommander.exe   main program (Geist Mono embedded)
  user guide         https://owlcommander.pages.dev/help
  portable.flag      empty marker file; keeps settings inside this folder

Search
  fd / rg are embedded in the exe; on first search they extract to
  %APPDATA%\OwlCommander\runtime\search-tools\ (no manual tools\ needed).

Config (portable.flag included, data stays inside the install folder)
  Data\app-settings.json, Data\session.json etc.
  Delete the whole folder to wipe config; do not delete only the exe.

Running an exe without portable.flag still uses
  %APPDATA%\OwlCommander\ (deleting only the exe leaves that folder behind).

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
  使用指南             https://owlcommander.pages.dev/help
  portable.flag      空标记文件：让设置保存在本文件夹内

搜索
  fd / rg 已内嵌在 exe 中；首次搜索时会解压到
  %APPDATA%\OwlCommander\runtime\search-tools\（无需手动准备 tools\）。

配置（附带 portable.flag，数据保存在安装文件夹内）
  Data\app-settings.json、Data\session.json 等。
  删除整个文件夹即可清除配置；不要只删除 exe。

不带 portable.flag 运行的 exe 仍会使用
  %APPDATA%\OwlCommander\（只删除 exe 会留下该文件夹）。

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
  使用指南             https://owlcommander.pages.dev/help
  portable.flag      空標記檔案：讓設定儲存在本資料夾內

搜尋
  fd / rg 已內嵌在 exe 中；首次搜尋時會解壓縮到
  %APPDATA%\OwlCommander\runtime\search-tools\（不需手動準備 tools\）。

設定（附帶 portable.flag，資料儲存在安裝資料夾內）
  Data\app-settings.json、Data\session.json 等。
  刪除整個資料夾即可清除設定；請勿只刪除 exe。

不帶 portable.flag 執行的 exe 仍會使用
  %APPDATA%\OwlCommander\（只刪除 exe 會留下該資料夾）。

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
  portable.flag      leere Markierungsdatei: Einstellungen bleiben in diesem Ordner

Suche
  fd / rg sind in der exe eingebettet; bei der ersten Suche werden sie nach
  %APPDATA%\OwlCommander\runtime\search-tools\ entpackt (kein manuelles
  tools\ nötig).

Konfiguration (portable.flag enthalten, Daten bleiben im Installationsordner)
  Data\app-settings.json, Data\session.json usw.
  Zum Entfernen der Konfiguration den gesamten Ordner löschen - nicht nur die exe.

Ohne portable.flag nutzt die exe weiterhin
  %APPDATA%\OwlCommander\ (nur die exe zu löschen lässt diesen Ordner zurück).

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
  portable.flag      fichier marqueur vide : les réglages restent dans ce dossier

Recherche
  fd / rg sont intégrés à l'exe ; à la première recherche ils s'extraient dans
  %APPDATA%\OwlCommander\runtime\search-tools\ (pas besoin de tools\ manuel).

Configuration (portable.flag inclus, les données restent dans le dossier
  d'installation)
  Data\app-settings.json, Data\session.json, etc.
  Supprimez tout le dossier pour effacer la configuration ; ne supprimez pas
  seulement l'exe.

Sans portable.flag, l'exe utilise toujours
  %APPDATA%\OwlCommander\ (supprimer seulement l'exe laisse ce dossier derrière).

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
  ユーザーガイド         https://owlcommander.pages.dev/help
  portable.flag      空のマーカーファイル：設定をこのフォルダー内に保持します

検索
  fd / rg は exe に内蔵されており、初回の検索時に
  %APPDATA%\OwlCommander\runtime\search-tools\ へ展開されます
  （tools\ を手動で用意する必要はありません）。

設定（portable.flag 同梱。データはインストールフォルダー内に保持）
  Data\app-settings.json、Data\session.json など。
  設定を消すにはフォルダーごと削除してください。exe だけを削除しないこと。

portable.flag が無い状態で exe を実行すると
  %APPDATA%\OwlCommander\ を使い続けます
  （exe だけを削除するとそのフォルダーが残ります）。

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
  사용 설명서          https://owlcommander.pages.dev/help
  portable.flag      빈 표시 파일: 설정을 이 폴더 안에 보관합니다

검색
  fd / rg가 exe에 내장되어 있으며, 첫 검색 시
  %APPDATA%\OwlCommander\runtime\search-tools\에 자동으로 풀립니다
  (tools\를 수동으로 준비할 필요가 없습니다).

설정(portable.flag 포함 - 데이터는 설치 폴더 안에 유지됨)
  Data\app-settings.json, Data\session.json 등.
  설정을 지우려면 폴더 전체를 삭제하세요. exe만 삭제하지 마세요.

portable.flag 없이 exe를 실행하면 계속
  %APPDATA%\OwlCommander\를 사용합니다
  (exe만 삭제하면 해당 폴더가 남습니다).

업데이트 확인
  설정 -> 정보 -> 업데이트 확인
  로컬 모의 테스트: 먼저 scripts\serve-update-mock.ps1을 실행한 다음 환경 변수
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest를 설정하세요
