/* =====================================================================
   OwlCommander app replica — shared between index.html and help.html.
   Page-provided globals used lazily at call time: owlSVG(), selectTheme(),
   applyLang(), DOWNLOAD, LANG, paintPage() (optional). APP_LANGS is the
   app's own language list (owl_lang.rs order).
   ===================================================================== */
"use strict";
const APP_LANGS=["en","zh-CN","zh-TW","de","fr","ja","ko"];
const DLVER=()=>(typeof DOWNLOAD!=="undefined"&&DOWNLOAD.version)||"0.1";

const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const REDUCED=matchMedia("(prefers-reduced-motion: reduce)").matches;

const LK={"zh-CN":0,"zh-TW":1,de:2,fr:3,ja:4,ko:5}; /* UIL10N column per lang */

const UIL10N_X={
 "Compares files by name and size. Nothing is opened.":{"zh-CN":"按名称和大小比较文件，不会打开文件。","zh-TW":"依名稱與大小比較檔案，不會開啟檔案。",de:"Vergleicht Dateien nach Name und Größe. Nichts wird geöffnet.",fr:"Compare les fichiers par nom et taille. Rien n'est ouvert.",ja:"名前とサイズでファイルを比較します。ファイルは開きません。",ko:"이름과 크기로 파일을 비교합니다. 파일을 열지 않습니다."},
 "Opens and reads the files: each result shows the matching line with the lines around it.":{"zh-CN":"会打开并读取文件：每条结果显示匹配的那一行及其前后几行。","zh-TW":"會開啟並讀取檔案：每筆結果顯示符合的那一行及其前後幾行。",de:"Öffnet und liest die Dateien: Jedes Ergebnis zeigt die passende Zeile mit den Zeilen davor und danach.",fr:"Ouvre et lit les fichiers : chaque résultat montre la ligne correspondante avec celles qui l'entourent.",ja:"ファイルを開いて読み取ります。各結果には一致した行とその前後の行が表示されます。",ko:"파일을 열어 읽습니다. 각 결과에 일치한 줄과 앞뒤 줄이 표시됩니다."},
 "Matches file and folder names only. Files are not opened.":{"zh-CN":"只匹配文件和文件夹的名称，不会打开文件。","zh-TW":"只比對檔案與資料夾的名稱，不會開啟檔案。",de:"Vergleicht nur Datei- und Ordnernamen. Dateien werden nicht geöffnet.",fr:"Ne compare que les noms de fichiers et de dossiers. Les fichiers ne sont pas ouverts.",ja:"ファイル名とフォルダー名だけを照合します。ファイルは開きません。",ko:"파일 및 폴더 이름만 비교합니다. 파일을 열지 않습니다."},
 /* status-bar messages */
 "Type to search":{"zh-CN":"输入以搜索","zh-TW":"輸入以搜尋",de:"Zum Suchen tippen",fr:"Tapez pour rechercher",ja:"入力して検索",ko:"입력하여 검색"},
 "Running":{"zh-CN":"运行中","zh-TW":"執行中",de:"Läuft",fr:"En cours",ja:"実行中",ko:"실행 중"},
 "History":{"zh-CN":"历史记录","zh-TW":"歷史記錄",de:"Verlauf",fr:"Historique",ja:"履歴",ko:"기록"},
 "No running tasks":{"zh-CN":"没有正在运行的任务","zh-TW":"沒有執行中的工作",de:"Keine laufenden Aufgaben",fr:"Aucune tâche en cours",ja:"実行中のタスクはありません",ko:"실행 중인 작업 없음"},
 "no previous location":{"zh-CN":"没有上一个位置","zh-TW":"沒有上一個位置",de:"kein vorheriger Ort",fr:"aucun emplacement précédent",ja:"前の場所はありません",ko:"이전 위치 없음"},
 "no next location":{"zh-CN":"没有下一个位置","zh-TW":"沒有下一個位置",de:"kein nächster Ort",fr:"aucun emplacement suivant",ja:"次の場所はありません",ko:"다음 위치 없음"},
 "already at the top folder":{"zh-CN":"已经在最顶层文件夹","zh-TW":"已經在最上層資料夾",de:"bereits im obersten Ordner",fr:"déjà dans le dossier racine",ja:"すでに最上位のフォルダーです",ko:"이미 최상위 폴더입니다"},
 "tab duplicated":{"zh-CN":"标签页已复制","zh-TW":"索引標籤已複製",de:"Tab dupliziert",fr:"Onglet dupliqué",ja:"タブを複製しました",ko:"탭이 복제됨"},
 "tab moved":{"zh-CN":"标签页已移动","zh-TW":"索引標籤已移動",de:"Tab verschoben",fr:"Onglet déplacé",ja:"タブを移動しました",ko:"탭이 이동됨"},
 "tab pinned — pinned tabs can't be closed":{"zh-CN":"标签页已固定——固定的标签页不能关闭","zh-TW":"索引標籤已釘選——釘選的標籤不能關閉",de:"Tab angeheftet — angeheftete Tabs können nicht geschlossen werden",fr:"Onglet épinglé — les onglets épinglés ne peuvent pas être fermés",ja:"タブをピン留めしました — ピン留めタブは閉じられません",ko:"탭이 고정됨 — 고정된 탭은 닫을 수 없습니다"},
 "System":{"zh-CN":"系统","zh-TW":"系統",de:"System",fr:"Système",ja:"システム",ko:"시스템"},
 "App soft-delete":{"zh-CN":"应用软删除","zh-TW":"應用程式軟刪除",de:"App-Soft-Deletes",fr:"Suppressions de l'app",ja:"アプリ内削除",ko:"앱 소프트 삭제"},
 "Original location":{"zh-CN":"原始位置","zh-TW":"原始位置",de:"Ursprünglicher Ort",fr:"Emplacement d'origine",ja:"元の場所",ko:"원래 위치"},
 "Deleted":{"zh-CN":"删除时间","zh-TW":"刪除時間",de:"Gelöscht",fr:"Supprimé",ja:"削除日時",ko:"삭제됨"},
 "Filter":{"zh-CN":"筛选","zh-TW":"篩選",de:"Filtern",fr:"Filtrer",ja:"フィルター",ko:"필터"},
 "Recycle Bin is empty":{"zh-CN":"回收站是空的","zh-TW":"資源回收筒是空的",de:"Der Papierkorb ist leer",fr:"La Corbeille est vide",ja:"ごみ箱は空です",ko:"휴지통이 비어 있습니다"},
 "Recycle Bin emptied":{"zh-CN":"回收站已清空","zh-TW":"資源回收筒已清空",de:"Papierkorb geleert",fr:"Corbeille vidée",ja:"ごみ箱を空にしました",ko:"휴지통을 비웠습니다"},
 "Same as CJK":{"zh-CN":"与 CJK 字体相同","zh-TW":"與 CJK 字體相同",de:"Wie CJK",fr:"Comme CJK",ja:"CJK と同じ",ko:"CJK와 동일"},
 "tab unpinned":{"zh-CN":"标签页已取消固定","zh-TW":"索引標籤已取消釘選",de:"Tab gelöst",fr:"Onglet désépinglé",ja:"タブのピン留めを解除しました",ko:"탭 고정 해제됨"},
 "preview pinned — it stays on this file while you move the selection":{"zh-CN":"预览已固定——移动选择时仍停留在此文件","zh-TW":"預覽已釘選——移動選取時仍停留在此檔案",de:"Vorschau angeheftet — sie bleibt bei dieser Datei, während du die Auswahl bewegst",fr:"Aperçu épinglé — il reste sur ce fichier pendant que vous déplacez la sélection",ja:"プレビューをピン留めしました — 選択を移動してもこのファイルに固定されます",ko:"미리보기 고정됨 — 선택을 이동해도 이 파일에 유지됩니다"},
 "preview unpinned":{"zh-CN":"预览已取消固定","zh-TW":"預覽已取消釘選",de:"Vorschau gelöst",fr:"Aperçu désépinglé",ja:"プレビューのピン留めを解除しました",ko:"미리보기 고정 해제됨"},
 "pane added to the left":{"zh-CN":"已在左侧添加窗格","zh-TW":"已在左側新增窗格",de:"Bereich links hinzugefügt",fr:"Panneau ajouté à gauche",ja:"左にペインを追加しました",ko:"왼쪽에 창 추가됨"},
 "pane added to the right":{"zh-CN":"已在右侧添加窗格","zh-TW":"已在右側新增窗格",de:"Bereich rechts hinzugefügt",fr:"Panneau ajouté à droite",ja:"右にペインを追加しました",ko:"오른쪽에 창 추가됨"},
 "pane added above":{"zh-CN":"已在上方添加窗格","zh-TW":"已在上方新增窗格",de:"Bereich oben hinzugefügt",fr:"Panneau ajouté au-dessus",ja:"上にペインを追加しました",ko:"위에 창 추가됨"},
 "pane added below":{"zh-CN":"已在下方添加窗格","zh-TW":"已在下方新增窗格",de:"Bereich unten hinzugefügt",fr:"Panneau ajouté en dessous",ja:"下にペインを追加しました",ko:"아래에 창 추가됨"},
 "pane closed":{"zh-CN":"窗格已关闭","zh-TW":"窗格已關閉",de:"Bereich geschlossen",fr:"Panneau fermé",ja:"ペインを閉じました",ko:"창이 닫힘"},
 "panes equalized":{"zh-CN":"窗格已等分","zh-TW":"窗格已等分",de:"Bereiche ausgeglichen",fr:"Panneaux égalisés",ja:"ペインを均等化しました",ko:"창 크기 균등화됨"},
 "connected to nas.local":{"zh-CN":"已连接到 nas.local","zh-TW":"已連線到 nas.local",de:"mit nas.local verbunden",fr:"connecté à nas.local",ja:"nas.local に接続しました",ko:"nas.local에 연결됨"},
 "Connected to nas.local":{"zh-CN":"已连接到 nas.local","zh-TW":"已連線到 nas.local",de:"Mit nas.local verbunden",fr:"Connecté à nas.local",ja:"nas.local に接続しました",ko:"nas.local에 연결됨"},
 "Recycle Bin is already empty":{"zh-CN":"回收站已经是空的","zh-TW":"資源回收筒已是空的",de:"Papierkorb ist bereits leer",fr:"La Corbeille est déjà vide",ja:"ごみ箱はすでに空です",ko:"휴지통이 이미 비어 있습니다"},
 "Settings":{"zh-CN":"设置","zh-TW":"設定",de:"Einstellungen",fr:"Paramètres",ja:"設定",ko:"설정"},
 /* palette / keymap table actions */
 "Command palette":{"zh-CN":"命令面板","zh-TW":"命令面板",de:"Befehlspalette",fr:"Palette de commandes",ja:"コマンドパレット",ko:"명령 팔레트"},
 "Keyboard help":{"zh-CN":"键盘帮助","zh-TW":"鍵盤說明",de:"Tastaturhilfe",fr:"Aide clavier",ja:"キーボードヘルプ",ko:"키보드 도움말"},
 "Find files":{"zh-CN":"查找文件","zh-TW":"尋找檔案",de:"Dateien suchen",fr:"Rechercher des fichiers",ja:"ファイルを検索",ko:"파일 찾기"},
 "Quick jump":{"zh-CN":"快速跳转","zh-TW":"快速跳轉",de:"Schnellsprung",fr:"Saut rapide",ja:"クイックジャンプ",ko:"빠른 이동"},
 "Go to path":{"zh-CN":"转到路径","zh-TW":"前往路徑",de:"Zu Pfad gehen",fr:"Aller au chemin",ja:"パスへ移動",ko:"경로로 이동"},
 "Go to Desktop":{"zh-CN":"转到桌面","zh-TW":"前往桌面",de:"Zum Desktop gehen",fr:"Aller au Bureau",ja:"デスクトップへ移動",ko:"바탕 화면으로 이동"},
 "Go to Downloads":{"zh-CN":"转到下载","zh-TW":"前往下載",de:"Zu Downloads gehen",fr:"Aller aux Téléchargements",ja:"ダウンロードへ移動",ko:"다운로드로 이동"},
 "Filter this folder":{"zh-CN":"筛选此文件夹","zh-TW":"篩選此資料夾",de:"Diesen Ordner filtern",fr:"Filtrer ce dossier",ja:"このフォルダーをフィルター",ko:"이 폴더 필터링"},
 "Toggle hidden files":{"zh-CN":"显示/隐藏隐藏文件","zh-TW":"切換隱藏檔案",de:"Versteckte Dateien umschalten",fr:"Afficher/masquer les fichiers cachés",ja:"隠しファイルの表示切替",ko:"숨김 파일 토글"},
 "Toggle hidden":{"zh-CN":"显示/隐藏隐藏项","zh-TW":"切換隱藏項目",de:"Verstecktes umschalten",fr:"Afficher/masquer les éléments cachés",ja:"隠し項目の表示切替",ko:"숨김 항목 토글"},
 "Toggle preview dock":{"zh-CN":"显示/隐藏预览停靠栏","zh-TW":"切換預覽停靠面板",de:"Vorschau-Dock umschalten",fr:"Afficher/masquer le panneau d'aperçu",ja:"プレビュードックの表示切替",ko:"미리보기 도크 토글"},
 "Toggle light / dark":{"zh-CN":"切换浅色/深色","zh-TW":"切換淺色/深色",de:"Hell/Dunkel umschalten",fr:"Basculer clair/sombre",ja:"ライト/ダーク切替",ko:"라이트/다크 토글"},
 "Clear selection":{"zh-CN":"清除选择","zh-TW":"清除選取",de:"Auswahl aufheben",fr:"Effacer la sélection",ja:"選択を解除",ko:"선택 해제"},
 "Parent directory":{"zh-CN":"上级目录","zh-TW":"上層目錄",de:"Übergeordneter Ordner",fr:"Dossier parent",ja:"親ディレクトリ",ko:"상위 디렉터리"},
 "Search in files":{"zh-CN":"在文件中搜索","zh-TW":"在檔案中搜尋",de:"In Dateien suchen",fr:"Rechercher dans les fichiers",ja:"ファイル内を検索",ko:"파일 내 검색"},
 "Delete (Recycle Bin)":{"zh-CN":"删除（回收站）","zh-TW":"刪除（資源回收筒）",de:"Löschen (Papierkorb)",fr:"Supprimer (Corbeille)",ja:"削除（ごみ箱）",ko:"삭제 (휴지통)"},
 "Move to Recycle Bin":{"zh-CN":"移到回收站","zh-TW":"移至資源回收筒",de:"In den Papierkorb verschieben",fr:"Mettre à la Corbeille",ja:"ごみ箱へ移動",ko:"휴지통으로 이동"},
 "Delete permanently":{"zh-CN":"永久删除","zh-TW":"永久刪除",de:"Endgültig löschen",fr:"Supprimer définitivement",ja:"完全に削除",ko:"영구 삭제"},
 "Down / up":{"zh-CN":"下移 / 上移","zh-TW":"下移 / 上移",de:"Ab / auf",fr:"Bas / haut",ja:"下 / 上",ko:"아래 / 위"},
 "Back / forward":{"zh-CN":"后退 / 前进","zh-TW":"後退 / 前進",de:"Zurück / vorwärts",fr:"Retour / avant",ja:"戻る / 進む",ko:"뒤로 / 앞으로"},
 "Open / enter":{"zh-CN":"打开 / 进入","zh-TW":"開啟 / 進入",de:"Öffnen / betreten",fr:"Ouvrir / entrer",ja:"開く / 入る",ko:"열기 / 들어가기"},
 "Copy / paste":{"zh-CN":"复制 / 粘贴","zh-TW":"複製 / 貼上",de:"Kopieren / einfügen",fr:"Copier / coller",ja:"コピー / 貼り付け",ko:"복사 / 붙여넣기"},
 "Next pane":{"zh-CN":"下一个窗格","zh-TW":"下一個窗格",de:"Nächster Bereich",fr:"Panneau suivant",ja:"次のペイン",ko:"다음 창"},
 "Split right":{"zh-CN":"向右拆分","zh-TW":"向右分割",de:"Rechts teilen",fr:"Fractionner à droite",ja:"右に分割",ko:"오른쪽 분할"},
 "Task panel":{"zh-CN":"任务面板","zh-TW":"工作面板",de:"Aufgabenbereich",fr:"Panneau des tâches",ja:"タスクパネル",ko:"작업 패널"},
 "Visual mode":{"zh-CN":"可视模式","zh-TW":"視覺模式",de:"Visueller Modus",fr:"Mode visuel",ja:"ビジュアルモード",ko:"비주얼 모드"},
 "Shell command":{"zh-CN":"Shell 命令","zh-TW":"Shell 命令",de:"Shell-Befehl",fr:"Commande shell",ja:"シェルコマンド",ko:"셸 명령"},
 "Sort":{"zh-CN":"排序","zh-TW":"排序",de:"Sortieren",fr:"Trier",ja:"並べ替え",ko:"정렬"},
 "Pin tab":{"zh-CN":"固定标签页","zh-TW":"釘選索引標籤",de:"Tab anheften",fr:"Épingler l'onglet",ja:"タブをピン留め",ko:"탭 고정"},
 "Unpin tab":{"zh-CN":"取消固定标签页","zh-TW":"取消釘選索引標籤",de:"Tab lösen",fr:"Désépingler l'onglet",ja:"タブのピン留めを解除",ko:"탭 고정 해제"},
 /* context-menu & misc replica labels */
 "Pin":{"zh-CN":"固定","zh-TW":"釘選",de:"Anheften",fr:"Épingler",ja:"ピン留め",ko:"고정"},
 "Unpin":{"zh-CN":"取消固定","zh-TW":"取消釘選",de:"Lösen",fr:"Désépingler",ja:"ピン留め解除",ko:"고정 해제"},
 "Delete key":{"zh-CN":"Delete 键","zh-TW":"Delete 鍵",de:"Entf-Taste",fr:"Touche Suppr",ja:"Delete キー",ko:"Delete 키"},
 "Single click on an item":{"zh-CN":"单击项目时","zh-TW":"按一下項目時",de:"Einfacher Klick auf ein Element",fr:"Simple clic sur un élément",ja:"項目をシングルクリック",ko:"항목을 한 번 클릭"},
 "Middle-click a folder":{"zh-CN":"中键点击文件夹时","zh-TW":"中鍵點擊資料夾時",de:"Mittelklick auf einen Ordner",fr:"Clic du milieu sur un dossier",ja:"フォルダーを中クリック",ko:"폴더를 가운데 클릭"},
 "Drag between panes":{"zh-CN":"在窗格间拖放时","zh-TW":"在窗格間拖曳時",de:"Ziehen zwischen Bereichen",fr:"Glisser entre les panneaux",ja:"ペイン間をドラッグ",ko:"창 간 끌어 놓기"},
 "Confirm before closing a tab with running tasks":{"zh-CN":"关闭有运行中任务的标签页前确认","zh-TW":"關閉有執行中工作的索引標籤前確認",de:"Vor dem Schließen eines Tabs mit laufenden Aufgaben fragen",fr:"Confirmer avant de fermer un onglet avec des tâches en cours",ja:"実行中のタスクがあるタブを閉じる前に確認",ko:"실행 중인 작업이 있는 탭을 닫기 전 확인"},
 "Confirm closing a tab with running tasks":{"zh-CN":"关闭有运行中任务的标签页前确认","zh-TW":"關閉有執行中工作的索引標籤前確認",de:"Vor dem Schließen eines Tabs mit laufenden Aufgaben fragen",fr:"Confirmer avant de fermer un onglet avec des tâches en cours",ja:"実行中のタスクがあるタブを閉じる前に確認",ko:"실행 중인 작업이 있는 탭을 닫기 전 확인"},
 "Show a toast when a background task finishes":{"zh-CN":"后台任务完成时显示提示","zh-TW":"背景工作完成時顯示提示",de:"Toast anzeigen, wenn eine Hintergrundaufgabe endet",fr:"Afficher une notification quand une tâche en arrière-plan se termine",ja:"バックグラウンドタスクの完了時にトーストを表示",ko:"백그라운드 작업 완료 시 알림 표시"},
 "Launch privileges":{"zh-CN":"启动权限","zh-TW":"啟動權限",de:"Startberechtigungen",fr:"Privilèges de lancement",ja:"起動権限",ko:"시작 권한"},
 "Restore last session":{"zh-CN":"恢复上次会话","zh-TW":"還原上次工作階段",de:"Letzte Sitzung wiederherstellen",fr:"Restaurer la dernière session",ja:"前回のセッションを復元",ko:"마지막 세션 복원"},
 "Tabs, panes, and dock sizes":{"zh-CN":"标签页、窗格和停靠栏大小","zh-TW":"索引標籤、窗格與停靠面板大小",de:"Tabs, Bereiche und Dock-Größen",fr:"Onglets, panneaux et tailles des panneaux",ja:"タブ、ペイン、ドックのサイズ",ko:"탭, 창 및 도크 크기"},
 "Admin can read protected folders; needs UAC":{"zh-CN":"管理员可读取受保护的文件夹；每次需要 UAC 确认","zh-TW":"系統管理員可讀取受保護的資料夾；每次需要 UAC 確認",de:"Administrator kann geschützte Ordner lesen; erfordert UAC",fr:"L'administrateur peut lire les dossiers protégés ; nécessite l'UAC",ja:"管理者は保護されたフォルダーを読み取れます。UAC が必要です",ko:"관리자는 보호된 폴더를 읽을 수 있습니다. UAC 필요"},
 "Shift+Delete always asks before a permanent delete":{"zh-CN":"Shift+Delete 永久删除前始终询问","zh-TW":"Shift+Delete 永久刪除前一律詢問",de:"Shift+Entf fragt vor dem endgültigen Löschen immer",fr:"Maj+Suppr demande toujours avant une suppression définitive",ja:"Shift+Delete は完全削除の前に必ず確認します",ko:"Shift+Delete는 영구 삭제 전 항상 확인"},
 "Shift+Delete always asks first":{"zh-CN":"Shift+Delete 始终先询问","zh-TW":"Shift+Delete 一律先詢問",de:"Shift+Entf fragt immer zuerst",fr:"Maj+Suppr demande toujours d'abord",ja:"Shift+Delete は必ず先に確認します",ko:"Shift+Delete는 항상 먼저 확인"},
 "Empty Recycle Bin asks to confirm first":{"zh-CN":"清空回收站前会先询问确认","zh-TW":"清空資源回收筒前會先詢問確認",de:"Papierkorb leeren fragt zuerst",fr:"Vider la Corbeille demande d'abord confirmation",ja:"ごみ箱を空にする前に確認します",ko:"휴지통 비우기 전 확인"},
 "Double-click always opens":{"zh-CN":"双击始终打开","zh-TW":"按兩下永遠開啟",de:"Doppelklick öffnet immer",fr:"Le double-clic ouvre toujours",ja:"ダブルクリックは常に開きます",ko:"두 번 클릭은 항상 열기"},
 "Shift moves, Ctrl copies":{"zh-CN":"Shift 移动，Ctrl 复制","zh-TW":"Shift 移動，Ctrl 複製",de:"Shift verschiebt, Strg kopiert",fr:"Maj déplace, Ctrl copie",ja:"Shift で移動、Ctrl でコピー",ko:"Shift 이동, Ctrl 복사"},
 "Use the Windows shell menu":{"zh-CN":"使用 Windows shell 菜单","zh-TW":"使用 Windows shell 功能表",de:"Windows-Shell-Menü verwenden",fr:"Utiliser le menu shell Windows",ja:"Windows シェルメニューを使う",ko:"Windows 셸 메뉴 사용"},
 "Show the full Explorer menu instead":{"zh-CN":"改为显示完整的资源管理器菜单","zh-TW":"改為顯示完整的檔案總管功能表",de:"Stattdessen das vollständige Explorer-Menü anzeigen",fr:"Afficher le menu Explorateur complet à la place",ja:"代わりに完全なエクスプローラーメニューを表示",ko:"대신 전체 탐색기 메뉴 표시"},
 "Show the full Explorer menu instead of the app menu":{"zh-CN":"改为显示完整的资源管理器菜单而不是应用菜单","zh-TW":"改為顯示完整的檔案總管功能表而非應用程式功能表",de:"Statt des App-Menüs das vollständige Explorer-Menü anzeigen",fr:"Afficher le menu Explorateur complet à la place du menu de l'application",ja:"アプリメニューの代わりに完全なエクスプローラーメニューを表示",ko:"앱 메뉴 대신 전체 탐색기 메뉴 표시"},
 "Choose and order context-menu items. Drag the grip to reorder.":{"zh-CN":"选择并排列右键菜单项。拖动手柄调整顺序。","zh-TW":"選擇並排列右鍵功能表項目。拖曳握把調整順序。",de:"Kontextmenü-Einträge auswählen und anordnen. Zum Umsortieren am Griff ziehen.",fr:"Choisissez et ordonnez les entrées du menu contextuel. Faites glisser la poignée pour réordonner.",ja:"コンテキストメニューの項目を選択して並べ替えます。グリップをドラッグして順序を変更します。",ko:"상황 메뉴 항목을 선택하고 정렬합니다. 손잡이를 끌어 순서를 변경하세요."},
 "Windows context menu":{"zh-CN":"Windows 右键菜单","zh-TW":"Windows 右鍵功能表",de:"Windows-Kontextmenü",fr:"Menu contextuel Windows",ja:"Windows コンテキストメニュー",ko:"Windows 상황 메뉴"},
 "Windows Properties dialog":{"zh-CN":"Windows 属性对话框","zh-TW":"Windows 內容對話框",de:"Windows-Eigenschaftendialog",fr:"Boîte de dialogue Propriétés de Windows",ja:"Windows プロパティダイアログ",ko:"Windows 속성 대화 상자"},
 "Item":{"zh-CN":"项目","zh-TW":"項目",de:"Eintrag",fr:"Élément",ja:"項目",ko:"항목"},
 "Category":{"zh-CN":"类别","zh-TW":"類別",de:"Kategorie",fr:"Catégorie",ja:"カテゴリー",ko:"범주"},
 "Shows for":{"zh-CN":"显示条件","zh-TW":"顯示對象",de:"Angezeigt für",fr:"Affiché pour",ja:"対象",ko:"표시 대상"},
 "On":{"zh-CN":"启用","zh-TW":"啟用",de:"An",fr:"Activé",ja:"オン",ko:"켜짐"},
 "All":{"zh-CN":"全部","zh-TW":"全部",de:"Alle",fr:"Tout",ja:"すべて",ko:"전체"},
 "Files & folders":{"zh-CN":"文件和文件夹","zh-TW":"檔案和資料夾",de:"Dateien und Ordner",fr:"Fichiers et dossiers",ja:"ファイルとフォルダー",ko:"파일 및 폴더"},
 "Folders & blank area":{"zh-CN":"文件夹和空白区域","zh-TW":"資料夾和空白區域",de:"Ordner und leerer Bereich",fr:"Dossiers et zone vide",ja:"フォルダーと空白領域",ko:"폴더 및 빈 영역"},
 "Blank area":{"zh-CN":"空白区域","zh-TW":"空白區域",de:"Leerer Bereich",fr:"Zone vide",ja:"空白領域",ko:"빈 영역"},
 "Folders":{"zh-CN":"文件夹","zh-TW":"資料夾",de:"Ordner",fr:"Dossiers",ja:"フォルダー",ko:"폴더"},
 "Archives":{"zh-CN":"压缩包","zh-TW":"壓縮檔",de:"Archive",fr:"Archives",ja:"アーカイブ",ko:"압축 파일"},
 "Programs":{"zh-CN":"程序","zh-TW":"程式",de:"Programme",fr:"Programmes",ja:"プログラム",ko:"프로그램"},
 "Open":{"zh-CN":"打开","zh-TW":"開啟",de:"Öffnen",fr:"Ouvrir",ja:"開く",ko:"열기"},
 "Modify":{"zh-CN":"修改","zh-TW":"修改",de:"Ändern",fr:"Modifier",ja:"変更",ko:"수정"},
 "New":{"zh-CN":"新建","zh-TW":"新增",de:"Neu",fr:"Nouveau",ja:"新規",ko:"새로 만들기"},
 "View":{"zh-CN":"视图","zh-TW":"檢視",de:"Ansicht",fr:"Affichage",ja:"表示",ko:"보기"},
 "Navigate":{"zh-CN":"导航","zh-TW":"瀏覽",de:"Navigation",fr:"Navigation",ja:"ナビゲーション",ko:"탐색"},
 "Quick":{"zh-CN":"快速","zh-TW":"快速",de:"Schnell",fr:"Rapide",ja:"クイック",ko:"빠른"},
 "Clipboard":{"zh-CN":"剪贴板","zh-TW":"剪貼簿",de:"Zwischenablage",fr:"Presse-papiers",ja:"クリップボード",ko:"클립보드"},
 "Escape hatch":{"zh-CN":"逃生通道","zh-TW":"逃生通道",de:"Notausgang",fr:"Issue de secours",ja:"逃げ口",ko:"비상구"},
 "Send to Quick Launch":{"zh-CN":"发送到快速启动","zh-TW":"傳送到快速啟動",de:"An Schnellstart senden",fr:"Envoyer vers le Lancement rapide",ja:"クイック起動へ送る",ko:"빠른 실행으로 보내기"},
 "Open in Terminal":{"zh-CN":"在终端中打开","zh-TW":"在終端機開啟",de:"Im Terminal öffnen",fr:"Ouvrir dans le terminal",ja:"ターミナルで開く",ko:"터미널에서 열기"},
 "Open in terminal":{"zh-CN":"在终端中打开","zh-TW":"在終端機開啟",de:"Im Terminal öffnen",fr:"Ouvrir dans le terminal",ja:"ターミナルで開く",ko:"터미널에서 열기"},
 "Run as administrator":{"zh-CN":"以管理员身份运行","zh-TW":"以系統管理員身分執行",de:"Als Administrator ausführen",fr:"Exécuter en tant qu'administrateur",ja:"管理者として実行",ko:"관리자로 실행"},
 "Open system menu":{"zh-CN":"打开系统菜单","zh-TW":"開啟系統功能表",de:"Systemmenü öffnen",fr:"Ouvrir le menu système",ja:"システムメニューを開く",ko:"시스템 메뉴 열기"},
 "Open system menu…":{"zh-CN":"打开系统菜单…","zh-TW":"開啟系統功能表…",de:"Systemmenü öffnen…",fr:"Ouvrir le menu système…",ja:"システムメニューを開く…",ko:"시스템 메뉴 열기…"},
 "Hard link":{"zh-CN":"硬链接","zh-TW":"硬連結",de:"Harter Link",fr:"Lien dur",ja:"ハードリンク",ko:"하드 링크"},
 "Relative symlink":{"zh-CN":"相对符号链接","zh-TW":"相對符號連結",de:"Relativer Symlink",fr:"Lien symbolique relatif",ja:"相対シンボリックリンク",ko:"상대 심볼릭 링크"},
 "Symlink":{"zh-CN":"符号链接","zh-TW":"符號連結",de:"Symlink",fr:"Lien symbolique",ja:"シンボリックリンク",ko:"심볼릭 링크"},
 "Side dock":{"zh-CN":"侧边停靠栏","zh-TW":"側邊停靠面板",de:"Seiten-Dock",fr:"Panneau latéral",ja:"サイドドック",ko:"사이드 도크"},
 "Hide side dock":{"zh-CN":"隐藏侧边停靠栏","zh-TW":"隱藏側邊停靠面板",de:"Seiten-Dock ausblenden",fr:"Masquer le panneau latéral",ja:"サイドドックを隠す",ko:"사이드 도크 숨기기"},
 /* settings rows/descriptions */
 "Theme, fonts and density. Changes apply immediately.":{"zh-CN":"主题、字体和密度。更改立即生效。","zh-TW":"主題、字體和密度。變更立即生效。",de:"Design, Schriftarten und Dichte. Änderungen gelten sofort.",fr:"Thème, polices et densité. Les changements s'appliquent immédiatement.",ja:"テーマ、フォント、密度。変更はすぐに適用されます。",ko:"테마, 글꼴 및 밀도. 변경 사항이 즉시 적용됩니다."},
 "How clicks, drags, deletes and startup behave.":{"zh-CN":"单击、拖放、删除和启动时的行为。","zh-TW":"按一下、拖曳、刪除和啟動時的行為。",de:"Wie sich Klicks, Ziehen, Löschen und der Start verhalten.",fr:"Comportement des clics, glisser-déposer, suppressions et du démarrage.",ja:"クリック、ドラッグ、削除、起動時の動作。",ko:"클릭, 끌기, 삭제 및 시작 시 동작."},
 "How clicks, drags and deletes behave.":{"zh-CN":"单击、拖放和删除时的行为。","zh-TW":"按一下、拖曳和刪除時的行為。",de:"Wie sich Klicks, Ziehen und Löschen verhalten.",fr:"Comportement des clics, glisser-déposer et suppressions.",ja:"クリック、ドラッグ、削除時の動作。",ko:"클릭, 끌기 및 삭제 시 동작."},
 "yazi.toml options and external tools.":{"zh-CN":"yazi.toml 选项和外部工具。","zh-TW":"yazi.toml 選項和外部工具。",de:"yazi.toml-Optionen und externe Werkzeuge.",fr:"Options de yazi.toml et outils externes.",ja:"yazi.toml のオプションと外部ツール。",ko:"yazi.toml 옵션 및 외부 도구."},
 "The product, its license and where the source lives":{"zh-CN":"产品、许可证和源码位置","zh-TW":"產品、授權條款與原始碼位置",de:"Das Produkt, seine Lizenz und wo der Quellcode liegt",fr:"Le produit, sa licence et l'emplacement des sources",ja:"製品、ライセンス、ソースの場所",ko:"제품, 라이선스 및 소스 위치"},
 "Each theme has a light and a dark variant":{"zh-CN":"每个主题都有浅色和深色变体","zh-TW":"每個主題都有淺色和深色變體",de:"Jedes Design hat eine helle und eine dunkle Variante",fr:"Chaque thème a une variante claire et une variante sombre",ja:"各テーマにライトとダークのバリエーションがあります",ko:"각 테마에는 라이트와 다크 변형이 있습니다"},
 "Seed color of the active variant":{"zh-CN":"当前变体的种子颜色","zh-TW":"目前變體的種子顏色",de:"Basisfarbe der aktiven Variante",fr:"Couleur de base de la variante active",ja:"アクティブなバリアントのシードカラー",ko:"활성 변형의 시드 색상"},
 "Interface size":{"zh-CN":"界面尺寸","zh-TW":"介面大小",de:"Oberflächengröße",fr:"Taille de l'interface",ja:"インターフェースのサイズ",ko:"인터페이스 크기"},
 "Minimum 12 px, maximum 22 px":{"zh-CN":"最小 12 px，最大 22 px","zh-TW":"最小 12 px，最大 22 px",de:"Mindestens 12 px, höchstens 22 px",fr:"12 px minimum, 22 px maximum",ja:"最小 12 px、最大 22 px",ko:"최소 12 px, 최대 22 px"},
 "Used for Chinese, Japanese and Korean glyphs":{"zh-CN":"用于中文、日文和韩文字符","zh-TW":"用於中文、日文和韓文字元",de:"Für chinesische, japanische und koreanische Zeichen",fr:"Utilisée pour les caractères chinois, japonais et coréens",ja:"中国語・日本語・韓国語の文字に使用",ko:"중국어, 일본어, 한국어 글리프에 사용"},
 "Chinese, Japanese and Korean glyphs":{"zh-CN":"中文、日文和韩文字符","zh-TW":"中文、日文和韓文字元",de:"Chinesische, japanische und koreanische Zeichen",fr:"Caractères chinois, japonais et coréens",ja:"中国語・日本語・韓国語の文字",ko:"중국어, 일본어, 한국어 글리프"},
 "Sizes, dates, paths and code previews":{"zh-CN":"大小、日期、路径和代码预览","zh-TW":"大小、日期、路徑和程式碼預覽",de:"Größen, Daten, Pfade und Codevorschauen",fr:"Tailles, dates, chemins et aperçus de code",ja:"サイズ、日付、パス、コードプレビュー",ko:"크기, 날짜, 경로 및 코드 미리보기"},
 "Sizes, dates and paths":{"zh-CN":"大小、日期和路径","zh-TW":"大小、日期和路徑",de:"Größen, Daten und Pfade",fr:"Tailles, dates et chemins",ja:"サイズ、日付、パス",ko:"크기, 날짜, 경로"},
 "Row height 22 / 26 / 32 px":{"zh-CN":"行高 22 / 26 / 32 px","zh-TW":"列高 22 / 26 / 32 px",de:"Zeilenhöhe 22 / 26 / 32 px",fr:"Hauteur de ligne 22 / 26 / 32 px",ja:"行の高さ 22 / 26 / 32 px",ko:"행 높이 22 / 26 / 32 px"},
 "Switches live, no restart":{"zh-CN":"立即切换，无需重启","zh-TW":"立即切換，不需重新啟動",de:"Wechselt sofort, kein Neustart",fr:"Bascule immédiatement, sans redémarrage",ja:"再起動なしですぐに切り替わります",ko:"재시작 없이 즉시 전환"},
 "Also available":{"zh-CN":"其他可用语言","zh-TW":"其他可用語言",de:"Auch verfügbar",fr:"Également disponible",ja:"利用可能な言語",ko:"사용 가능한 언어"},
 "Theme default":{"zh-CN":"主题默认","zh-TW":"主題預設",de:"Design-Standard",fr:"Défaut du thème",ja:"テーマのデフォルト",ko:"테마 기본값"},
 "Stroke weight":{"zh-CN":"描边粗细","zh-TW":"描邊粗細",de:"Strichstärke",fr:"Épaisseur du trait",ja:"線の太さ",ko:"선 두께"},
 "Applies to every glyph":{"zh-CN":"应用于每个图标","zh-TW":"套用於每個圖示",de:"Gilt für jedes Symbol",fr:"S'applique à chaque glyphe",ja:"すべてのグリフに適用",ko:"모든 글리프에 적용"},
 "Line ends":{"zh-CN":"线条端点","zh-TW":"線條端點",de:"Linienenden",fr:"Extrémités de ligne",ja:"線の端",ko:"선 끝"},
 "Folder icons":{"zh-CN":"文件夹图标","zh-TW":"資料夾圖示",de:"Ordnersymbole",fr:"Icônes de dossiers",ja:"フォルダーアイコン",ko:"폴더 아이콘"},
 "File-type badge":{"zh-CN":"文件类型标记","zh-TW":"檔案類型標記",de:"Dateityp-Badge",fr:"Badge du type de fichier",ja:"ファイルタイプバッジ",ko:"파일 형식 배지"},
 "Colors come from the File types tokens":{"zh-CN":"颜色来自「文件类型」令牌","zh-TW":"顏色來自「檔案類型」語彙",de:"Farben stammen aus den Dateityp-Tokens",fr:"Les couleurs proviennent des jetons Types de fichiers",ja:"色は「ファイルタイプ」トークンから取得",ko:"색상은 파일 형식 토큰에서 가져옴"},
 "Workspace tab style":{"zh-CN":"工作区标签页样式","zh-TW":"工作區索引標籤樣式",de:"Stil der Arbeitsbereich-Tabs",fr:"Style des onglets de l'espace de travail",ja:"ワークスペースタブのスタイル",ko:"작업 영역 탭 스타일"},
 "Directory separators":{"zh-CN":"目录分隔符","zh-TW":"目錄分隔符號",de:"Verzeichnistrennzeichen",fr:"Séparateurs de répertoires",ja:"ディレクトリ区切り",ko:"디렉터리 구분 기호"},
 "Show hidden (dot) files":{"zh-CN":"显示隐藏（点）文件","zh-TW":"顯示隱藏（點）檔案",de:"Versteckte (Punkt-)Dateien anzeigen",fr:"Afficher les fichiers cachés (point)",ja:"隠し（ドット）ファイルを表示",ko:"숨김(점) 파일 표시"},
 "Directories first":{"zh-CN":"目录在前","zh-TW":"目錄在前",de:"Verzeichnisse zuerst",fr:"Dossiers d'abord",ja:"ディレクトリを先に",ko:"디렉터리 우선"},
 "Sort by":{"zh-CN":"排序方式","zh-TW":"排序方式",de:"Sortieren nach",fr:"Trier par",ja:"並べ替え",ko:"정렬 기준"},
 "Reverse order":{"zh-CN":"反转顺序","zh-TW":"反轉順序",de:"Reihenfolge umkehren",fr:"Inverser l'ordre",ja:"逆順",ko:"순서 반전"},
 "Line mode":{"zh-CN":"行模式","zh-TW":"行模式",de:"Zeilenmodus",fr:"Mode ligne",ja:"ラインモード",ko:"라인 모드"},
 "Extra column next to the name":{"zh-CN":"名称旁的附加列","zh-TW":"名稱旁的額外欄",de:"Zusätzliche Spalte neben dem Namen",fr:"Colonne supplémentaire à côté du nom",ja:"名前の横の追加列",ko:"이름 옆 추가 열"},
 "Reload configuration":{"zh-CN":"重新加载配置","zh-TW":"重新載入設定",de:"Konfiguration neu laden",fr:"Recharger la configuration",ja:"設定を再読み込み",ko:"구성 다시 로드"},
 "Re-read yazi.toml, keymap.toml and theme.toml":{"zh-CN":"重新读取 yazi.toml、keymap.toml 和 theme.toml","zh-TW":"重新讀取 yazi.toml、keymap.toml 和 theme.toml",de:"yazi.toml, keymap.toml und theme.toml neu einlesen",fr:"Relire yazi.toml, keymap.toml et theme.toml",ja:"yazi.toml、keymap.toml、theme.toml を再読み込み",ko:"yazi.toml, keymap.toml, theme.toml 다시 읽기"},
 "Check in the background; the title-bar owl turns green when a new version is ready":{"zh-CN":"后台检查；有新版本时标题栏猫头鹰会变绿","zh-TW":"背景檢查；有新版本時標題列貓頭鷹會變綠",de:"Im Hintergrund prüfen; die Titelleisten-Eule wird grün, wenn eine neue Version bereitsteht",fr:"Vérifier en arrière-plan ; le hibou de la barre de titre devient vert quand une nouvelle version est prête",ja:"バックグラウンドで確認。新しいバージョンがあるとタイトルバーのフクロウが緑色になります",ko:"백그라운드에서 확인합니다. 새 버전이 있으면 제목 표시줄의 올빼미가 녹색으로 바뀝니다"},
 "The owl opens the homepage; it turns green when an update is ready":{"zh-CN":"猫头鹰按钮打开主页；有更新时会变绿","zh-TW":"貓頭鷹按鈕開啟首頁；有更新時會變綠",de:"Die Eule öffnet die Homepage; sie wird grün, wenn ein Update bereitsteht",fr:"Le hibou ouvre la page d'accueil ; il devient vert quand une mise à jour est prête",ja:"フクロウはホームページを開きます。更新があると緑色になります",ko:"올빼미는 홈페이지를 엽니다. 업데이트가 있으면 녹색으로 바뀝니다"},
 "Removes the app (and, if you choose, its settings)":{"zh-CN":"移除应用（可选择是否保留设置）","zh-TW":"移除應用程式（可選擇是否保留設定）",de:"Entfernt die App (und wahlweise ihre Einstellungen)",fr:"Supprime l'application (et, au choix, ses paramètres)",ja:"アプリを削除します（設定は残すことも可能）",ko:"앱을 제거합니다(선택에 따라 설정도 삭제)"},
 "Opens the user guide (that's this page)":{"zh-CN":"打开用户指南（就是本页）","zh-TW":"開啟使用者指南（就是本頁）",de:"Öffnet die Anleitung (diese Seite)",fr:"Ouvre le guide utilisateur (cette page)",ja:"ユーザーガイドを開きます（このページです）",ko:"사용자 안내서를 엽니다(바로 이 페이지)"},
 "Export: saves the theme as a .json file":{"zh-CN":"导出：将主题保存为 .json 文件","zh-TW":"匯出：將主題儲存為 .json 檔案",de:"Export: speichert das Design als .json-Datei",fr:"Export : enregistre le thème dans un fichier .json",ja:"エクスポート：テーマを .json ファイルとして保存",ko:"보내기: 테마를 .json 파일로 저장"},
 "Import: loads a theme .json file":{"zh-CN":"导入：加载主题 .json 文件","zh-TW":"匯入：載入主題 .json 檔案",de:"Import: lädt eine .json-Designdatei",fr:"Import : charge un fichier .json de thème",ja:"インポート：テーマの .json ファイルを読み込み",ko:"가져오기: 테마 .json 파일 로드"},
 "Disk usage opens in the preview dock (Disk tab)":{"zh-CN":"磁盘占用结果在预览停靠栏的「磁盘」标签页打开","zh-TW":"磁碟用量結果在預覽停靠面板的「磁碟」分頁開啟",de:"Datenträgerbelegung öffnet im Vorschau-Dock (Tab „Disk“)",fr:"L'utilisation du disque s'ouvre dans le panneau d'aperçu (onglet Disque)",ja:"ディスク使用量はプレビュードック（Disk タブ）で開きます",ko:"디스크 사용량은 미리보기 도크(Disk 탭)에서 열림"},
 "Windows shortcuts always work. Turn on the Yazi profile to add Vim-style bindings on top.":{"zh-CN":"Windows 快捷键始终可用。启用 Yazi 配置可叠加 Vim 风格按键。","zh-TW":"Windows 快速鍵永遠可用。啟用 Yazi 設定檔可疊加 Vim 風格按鍵。",de:"Windows-Kürzel funktionieren immer. Das Yazi-Profil legt Vim-artige Tasten darüber.",fr:"Les raccourcis Windows fonctionnent toujours. Le profil Yazi ajoute des raccourcis de style Vim par-dessus.",ja:"Windows のショートカットは常に有効です。Yazi プロファイルを有効にすると Vim 風のキーが追加されます。",ko:"Windows 단축키는 항상 작동합니다. Yazi 프로필을 켜면 Vim 스타일 키가 추가됩니다."},
 "Name search":{"zh-CN":"按名称搜索","zh-TW":"按名稱搜尋",de:"Namessuche",fr:"Recherche par nom",ja:"名前検索",ko:"이름 검색"},
 "Content search":{"zh-CN":"按内容搜索","zh-TW":"按內容搜尋",de:"Inhaltssuche",fr:"Recherche de contenu",ja:"内容検索",ko:"내용 검색"},
 "Search file names…":{"zh-CN":"搜索文件名…","zh-TW":"搜尋檔名…",de:"Dateinamen suchen…",fr:"Rechercher des noms de fichiers…",ja:"ファイル名を検索…",ko:"파일 이름 검색…"},
 "Search file contents…":{"zh-CN":"搜索文件内容…","zh-TW":"搜尋檔案內容…",de:"Dateiinhalte suchen…",fr:"Rechercher dans le contenu…",ja:"ファイル内容を検索…",ko:"파일 내용 검색…"},
 "No results":{"zh-CN":"没有结果","zh-TW":"沒有結果",de:"Keine Ergebnisse",fr:"Aucun résultat",ja:"結果なし",ko:"결과 없음"},
 "Searching…":{"zh-CN":"搜索中…","zh-TW":"搜尋中…",de:"Suche läuft…",fr:"Recherche…",ja:"検索中…",ko:"검색 중…"},
 "Choose search folder":{"zh-CN":"选择搜索文件夹","zh-TW":"選擇搜尋資料夾",de:"Suchordner wählen",fr:"Choisir le dossier de recherche",ja:"検索フォルダーを選択",ko:"검색 폴더 선택"},
 "Reveal":{"zh-CN":"定位到所在文件夹","zh-TW":"定位至所在資料夾",de:"Im Ordner anzeigen",fr:"Révéler dans le dossier",ja:"フォルダーに表示",ko:"폴더에서 표시"},
 "Open in pane":{"zh-CN":"在另一面板打开","zh-TW":"在另一窗格開啟",de:"Im anderen Bereich öffnen",fr:"Ouvrir dans l'autre panneau",ja:"もう片方のペインで開く",ko:"다른 창에서 열기"},
 "Copy match":{"zh-CN":"复制匹配行","zh-TW":"複製符合行",de:"Trefferzeile kopieren",fr:"Copier la ligne trouvée",ja:"一致した行をコピー",ko:"일치한 줄 복사"},
 "open as pane":{"zh-CN":"面板打开","zh-TW":"窗格開啟",de:"im Bereich öffnen",fr:"ouvrir dans le panneau",ja:"ペインで開く",ko:"창에서 열기"},
 "Files":{"zh-CN":"文件","zh-TW":"檔案",de:"Dateien",fr:"Fichiers",ja:"ファイル",ko:"파일"},
 "reveal":{"zh-CN":"定位","zh-TW":"定位",de:"anzeigen",fr:"révéler",ja:"表示",ko:"표시"},
 "open":{"zh-CN":"打开","zh-TW":"開啟",de:"öffnen",fr:"ouvrir",ja:"開く",ko:"열기"},
 "needs a second pane — split the window first":{"zh-CN":"需要第二个面板——先拆分窗口","zh-TW":"需要第二個窗格——請先分割視窗",de:"braucht einen zweiten Bereich — erst das Fenster teilen",fr:"il faut un second panneau — divisez d'abord la fenêtre",ja:"もう一つのペインが必要です — まずウィンドウを分割してください",ko:"두 번째 창이 필요합니다 — 먼저 창을 나누세요"},
 "PDF preview":{"zh-CN":"PDF 预览","zh-TW":"PDF 預覽",de:"PDF-Vorschau",fr:"Aperçu PDF",ja:"PDF プレビュー",ko:"PDF 미리보기"},
 "Video thumbnails":{"zh-CN":"视频缩略图","zh-TW":"影片縮圖",de:"Video-Miniaturen",fr:"Miniatures vidéo",ja:"動画サムネイル",ko:"동영상 미리보기"},
 "OpenSSH ssh / sftp":{"zh-CN":"OpenSSH ssh / sftp","zh-TW":"OpenSSH ssh / sftp",de:"OpenSSH ssh / sftp",fr:"OpenSSH ssh / sftp",ja:"OpenSSH ssh / sftp",ko:"OpenSSH ssh / sftp"},
 "this demo shows up to 4 panes (the app allows 6)":{"zh-CN":"本演示最多显示 4 个窗格（应用支持 6 个）","zh-TW":"本示範最多顯示 4 個窗格（應用程式支援 6 個）",de:"Diese Demo zeigt bis zu 4 Bereiche (die App erlaubt 6)",fr:"Cette démo affiche jusqu'à 4 panneaux (l'application en permet 6)",ja:"このデモでは最大 4 ペインです（アプリでは 6 まで可能）",ko:"이 데모는 최대 4개 창을 보여줍니다(앱은 6개까지 가능)"},
 "this demo stops at 4 panes (the app goes to 6)":{"zh-CN":"本演示最多 4 个窗格（应用支持 6 个）","zh-TW":"本示範最多 4 個窗格（應用程式支援 6 個）",de:"Diese Demo endet bei 4 Bereichen (die App schafft 6)",fr:"Cette démo s'arrête à 4 panneaux (l'application va jusqu'à 6)",ja:"このデモでは 4 ペインまでです（アプリでは 6 まで可能）",ko:"이 데모는 4개 창까지입니다(앱은 6개까지 가능)"},
 "top of list":{"zh-CN":"列表顶部","zh-TW":"清單頂部",de:"Listenanfang",fr:"Haut de liste",ja:"リストの先頭",ko:"목록 맨 위"},
 "Top of list":{"zh-CN":"列表顶部","zh-TW":"清單頂部",de:"Listenanfang",fr:"Haut de liste",ja:"リストの先頭",ko:"목록 맨 위"},
 "Bottom of list":{"zh-CN":"列表底部","zh-TW":"清單底部",de:"Listenende",fr:"Bas de liste",ja:"リストの末尾",ko:"목록 맨 아래"},
 "Hide hidden items":{"zh-CN":"隐藏隐藏项","zh-TW":"隱藏隱藏項目",de:"Versteckte Elemente ausblenden",fr:"Masquer les éléments cachés",ja:"隠し項目を隠す",ko:"숨김 항목 숨기기"},
 "hide . items and system-hidden files":{"zh-CN":"隐藏 . 开头项和系统隐藏文件","zh-TW":"隱藏 . 開頭項目和系統隱藏檔案",de:".-Einträge und systemversteckte Dateien ausblenden",fr:"masquer les éléments en . et les fichiers cachés système",ja:". で始まる項目とシステムの隠しファイルを隠す",ko:". 항목 및 시스템 숨김 파일 숨기기"},
 "show hidden items":{"zh-CN":"显示隐藏项","zh-TW":"顯示隱藏項目",de:"versteckte Elemente anzeigen",fr:"afficher les éléments cachés",ja:"隠し項目を表示",ko:"숨김 항목 표시"},
 "showing hidden items":{"zh-CN":"正在显示隐藏项","zh-TW":"正在顯示隱藏項目",de:"versteckte Elemente werden angezeigt",fr:"éléments cachés affichés",ja:"隠し項目を表示中",ko:"숨김 항목 표시 중"},
 "hiding hidden items":{"zh-CN":"正在隐藏隐藏项","zh-TW":"正在隱藏隱藏項目",de:"versteckte Elemente werden ausgeblendet",fr:"éléments cachés masqués",ja:"隠し項目を非表示中",ko:"숨김 항목 숨기는 중"},
 "New tab  Ctrl+T":{"zh-CN":"新建标签页  Ctrl+T","zh-TW":"新增索引標籤  Ctrl+T",de:"Neuer Tab  Ctrl+T",fr:"Nouvel onglet  Ctrl+T",ja:"新しいタブ  Ctrl+T",ko:"새 탭  Ctrl+T"},
 "More: new file, bulk create, links":{"zh-CN":"更多：新建文件、批量创建、链接","zh-TW":"更多：新增檔案、批次建立、連結",de:"Mehr: neue Datei, Stapelanlage, Links",fr:"Plus : nouveau fichier, création en masse, liens",ja:"その他：新規ファイル、一括作成、リンク",ko:"더 보기: 새 파일, 일괄 생성, 링크"},
 "zip archive":{"zh-CN":"zip 压缩包","zh-TW":"zip 壓縮檔",de:"Zip-Archiv",fr:"archive zip",ja:"zip アーカイブ",ko:"zip 압축 파일"},
 "Mode":{"zh-CN":"模式","zh-TW":"模式",de:"Modus",fr:"Mode",ja:"モード",ko:"모드"},
 "Follow Windows":{"zh-CN":"跟随 Windows","zh-TW":"跟隨 Windows",de:"Windows folgen",fr:"Suivre Windows",ja:"Windows に従う",ko:"Windows 따르기"},
 "Language":{"zh-CN":"语言","zh-TW":"語言",de:"Sprache",fr:"Langue",ja:"言語",ko:"언어"},
 "Interface language":{"zh-CN":"界面语言","zh-TW":"介面語言",de:"Oberflächensprache",fr:"Langue de l'interface",ja:"インターフェース言語",ko:"인터페이스 언어"},
 "Accent":{"zh-CN":"强调色","zh-TW":"強調色",de:"Akzentfarbe",fr:"Accentuation",ja:"アクセント",ko:"강조색"},
 "Fonts & size":{"zh-CN":"字体和大小","zh-TW":"字體和大小",de:"Schriften und Größe",fr:"Polices et taille",ja:"フォントとサイズ",ko:"글꼴 및 크기"},
 "CJK font":{"zh-CN":"中日韩字体","zh-TW":"中日韓字體",de:"CJK-Schriftart",fr:"Police CJK",ja:"CJK フォント",ko:"CJK 글꼴"},
 "Latin font":{"zh-CN":"拉丁字体","zh-TW":"拉丁字體",de:"Lateinische Schriftart",fr:"Police latine",ja:"欧文フォント",ko:"라틴 글꼴"},
 "Monospace font":{"zh-CN":"等宽字体","zh-TW":"等寬字體",de:"Monospace-Schriftart",fr:"Police monospace",ja:"等幅フォント",ko:"고정폭 글꼴"},
 "List density":{"zh-CN":"列表密度","zh-TW":"清單密度",de:"Listendichte",fr:"Densité de liste",ja:"リスト密度",ko:"목록 밀도"},
 "Compact":{"zh-CN":"紧凑","zh-TW":"精簡",de:"Kompakt",fr:"Compacte",ja:"コンパクト",ko:"압축"},
 "Default":{"zh-CN":"默认","zh-TW":"預設",de:"Standard",fr:"Par défaut",ja:"デフォルト",ko:"기본값"},
 "Comfortable":{"zh-CN":"宽松","zh-TW":"寬鬆",de:"Komfortabel",fr:"Confortable",ja:"ゆったり",ko:"여유"},
 "Icons":{"zh-CN":"图标","zh-TW":"圖示",de:"Symbole",fr:"Icônes",ja:"アイコン",ko:"아이콘"},
 "Keyboard":{"zh-CN":"键盘","zh-TW":"鍵盤",de:"Tastatur",fr:"Clavier",ja:"キーボード",ko:"키보드"},
 "Key profile":{"zh-CN":"按键方案","zh-TW":"按鍵設定檔",de:"Tastenprofil",fr:"Profil de touches",ja:"キープロファイル",ko:"키 프로필"},
 "Windows + Yazi":{"zh-CN":"Windows + Yazi","zh-TW":"Windows + Yazi",de:"Windows + Yazi",fr:"Windows + Yazi",ja:"Windows + Yazi",ko:"Windows + Yazi"},
 "Dependencies":{"zh-CN":"依赖项","zh-TW":"相依項目",de:"Abhängigkeiten",fr:"Dépendances",ja:"依存関係",ko:"종속성"},
 "Mouse":{"zh-CN":"鼠标","zh-TW":"滑鼠",de:"Maus",fr:"Souris",ja:"マウス",ko:"마우스"},
 "Safety":{"zh-CN":"安全","zh-TW":"安全",de:"Sicherheit",fr:"Sécurité",ja:"安全",ko:"안전"},
 "Startup":{"zh-CN":"启动","zh-TW":"啟動",de:"Start",fr:"Démarrage",ja:"スタートアップ",ko:"시작"},
 "Source":{"zh-CN":"来源","zh-TW":"來源",de:"Quelle",fr:"Source",ja:"ソース",ko:"원본"},
 "Done":{"zh-CN":"完成","zh-TW":"完成",de:"Fertig",fr:"Terminé",ja:"完了",ko:"완료"},
 "Reset this page":{"zh-CN":"重置本页","zh-TW":"重設本頁",de:"Diese Seite zurücksetzen",fr:"Réinitialiser cette page",ja:"このページをリセット",ko:"이 페이지 초기화"},
 "Edit":{"zh-CN":"编辑","zh-TW":"編輯",de:"Bearbeiten",fr:"Modifier",ja:"編集",ko:"편집"},
 "Export":{"zh-CN":"导出","zh-TW":"匯出",de:"Exportieren",fr:"Exporter",ja:"エクスポート",ko:"보내기"},
 "Import":{"zh-CN":"导入","zh-TW":"匯入",de:"Importieren",fr:"Importer",ja:"インポート",ko:"가져오기"},
 "New from current":{"zh-CN":"从当前新建","zh-TW":"從目前新增",de:"Neu aus aktuellem",fr:"Nouveau à partir de l'actuel",ja:"現在のものから新規作成",ko:"현재에서 새로 만들기"},
 "Theme":{"zh-CN":"主题","zh-TW":"主題",de:"Design",fr:"Thème",ja:"テーマ",ko:"테마"},
 "Search settings":{"zh-CN":"搜索设置","zh-TW":"搜尋設定",de:"Einstellungen suchen",fr:"Rechercher des paramètres",ja:"設定を検索",ko:"설정 검색"},
 "Filter settings":{"zh-CN":"筛选设置","zh-TW":"篩選設定",de:"Einstellungen filtern",fr:"Filtrer les paramètres",ja:"設定をフィルター",ko:"설정 필터"},
 "Appearance":{"zh-CN":"外观","zh-TW":"外觀",de:"Darstellung",fr:"Apparence",ja:"外観",ko:"모양"},
 "Behavior":{"zh-CN":"行为","zh-TW":"行為",de:"Verhalten",fr:"Comportement",ja:"動作",ko:"동작"},
 "Menus":{"zh-CN":"菜单","zh-TW":"功能表",de:"Menüs",fr:"Menus",ja:"メニュー",ko:"메뉴"},
 "Keys":{"zh-CN":"按键","zh-TW":"按鍵",de:"Tasten",fr:"Touches",ja:"キー",ko:"키"},
 "Advanced":{"zh-CN":"高级","zh-TW":"進階",de:"Erweitert",fr:"Avancé",ja:"詳細",ko:"고급"},
 "About":{"zh-CN":"关于","zh-TW":"關於",de:"Info",fr:"À propos",ja:"バージョン情報",ko:"정보"},
 "Action":{"zh-CN":"操作","zh-TW":"動作",de:"Aktion",fr:"Action",ja:"操作",ko:"동작"},
 "Windows":{"zh-CN":"Windows","zh-TW":"Windows",de:"Windows",fr:"Windows",ja:"Windows",ko:"Windows"},
 "Yazi":{"zh-CN":"Yazi","zh-TW":"Yazi",de:"Yazi",fr:"Yazi",ja:"Yazi",ko:"Yazi"},
 "Bindings":{"zh-CN":"按键绑定","zh-TW":"按鍵繫結",de:"Tastenbelegungen",fr:"Raccourcis",ja:"キーバインド",ko:"키 바인딩"},
 "Filter…":{"zh-CN":"筛选…","zh-TW":"篩選…",de:"Filtern…",fr:"Filtrer…",ja:"フィルター…",ko:"필터…"},
 "Filter":{"zh-CN":"筛选","zh-TW":"篩選",de:"Filtern",fr:"Filtrer",ja:"フィルター",ko:"필터"},
 "Smart case":{"zh-CN":"智能大小写","zh-TW":"智慧大小寫",de:"Intelligente Groß-/Kleinschreibung",fr:"Casse intelligente",ja:"スマートケース",ko:"스마트 대소문자"},
 "Regex":{"zh-CN":"正则表达式","zh-TW":"正規表達式",de:"Regex",fr:"Regex",ja:"正規表現",ko:"정규식"},
 "of":{"zh-CN":"/","zh-TW":"/",de:"von",fr:"sur",ja:"/",ko:"/"},
 "matches":{"zh-CN":"个匹配","zh-TW":"個符合",de:"Treffer",fr:"correspondances",ja:"件一致",ko:"개 일치"},
 /* settings — owl companion */
 "Owl companion":{"zh-CN":"猫头鹰伴侣","zh-TW":"貓頭鷹伴侶",de:"Eulen-Begleiter",fr:"Compagnon hibou",ja:"フクロウコンパニオン",ko:"올빼미 컴패니언"},
 "Show the owl":{"zh-CN":"显示猫头鹰","zh-TW":"顯示貓頭鷹",de:"Eule anzeigen",fr:"Afficher le hibou",ja:"フクロウを表示",ko:"올빼미 표시"},
 "Fly to where things happen":{"zh-CN":"飞到事情发生的地方","zh-TW":"飛到事情發生的地方",de:"Dorthin fliegen, wo etwas passiert",fr:"Voler là où les choses se passent",ja:"出来事が起きた場所へ飛ぶ",ko:"일이 일어나는 곳으로 날아가기"},
 "Speak notifications":{"zh-CN":"播报通知","zh-TW":"播報通知",de:"Benachrichtigungen ansagen",fr:"Annoncer les notifications",ja:"通知を話す",ko:"알림 말하기"},
 "Bubble countdown":{"zh-CN":"气泡倒计时","zh-TW":"氣泡倒數計時",de:"Blasen-Countdown",fr:"Compte à rebours de la bulle",ja:"バブルカウントダウン",ko:"말풍선 카운트다운"},
 "Operation results and updates appear in the owl's bubble":{"zh-CN":"操作结果和更新提示出现在猫头鹰的气泡里","zh-TW":"操作結果和更新提示出現在貓頭鷹的氣泡裡",de:"Ergebnisse und Update-Hinweise erscheinen in der Blase der Eule",fr:"Les résultats d'opérations et les mises à jour apparaissent dans la bulle du hibou",ja:"操作結果と更新通知がフクロウの吹き出しに表示されます",ko:"작업 결과와 업데이트 알림이 올빼미 말풍선에 표시됩니다"},
 "Operation results and updates appear in the owl":{"zh-CN":"操作结果和更新提示出现在猫头鹰的气泡里","zh-TW":"操作結果和更新提示出現在貓頭鷹的氣泡裡",de:"Ergebnisse und Updates erscheinen in der Eulen-Blase",fr:"Les résultats et les mises à jour apparaissent dans le hibou",ja:"操作結果と更新通知がフクロウに表示されます",ko:"작업 결과와 업데이트가 올빼미에 표시됩니다"},
 "Shows how long the bubble stays":{"zh-CN":"显示气泡停留时长","zh-TW":"顯示氣泡停留時間",de:"Zeigt, wie lange die Blase bleibt",fr:"Indique la durée d'affichage de la bulle",ja:"バブルの表示時間を示します",ko:"말풍선이 유지되는 시간 표시"},
 "A small owl lives in the status bar":{"zh-CN":"一只小猫头鹰住在状态栏里","zh-TW":"一隻小貓頭鷹住在狀態列裡",de:"Eine kleine Eule lebt in der Statusleiste",fr:"Un petit hibou vit dans la barre d'état",ja:"小さなフクロウがステータスバーに住んでいます",ko:"작은 올빼미가 상태 표시줄에 삽니다"},
 "Speaks operation results aloud":{"zh-CN":"播报操作结果","zh-TW":"播報操作結果",de:"Spricht Ergebnisse aus",fr:"Annonce les résultats des opérations",ja:"操作結果を話します",ko:"작업 결과를 알립니다"},
 /* settings — theme cards etc. */
 "Pure Original":{"zh-CN":"纯粹原色","zh-TW":"純粹原色",de:"Pure Original",fr:"Pure Original",ja:"Pure Original",ko:"Pure Original"},
 "Neutral greys with a cobalt accent. The current default.":{"zh-CN":"中性灰搭配钴蓝强调色。当前默认主题。","zh-TW":"中性灰搭配鈷藍強調色。目前預設主題。",de:"Neutrale Grautöne mit Kobalt-Akzent. Der aktuelle Standard.",fr:"Gris neutres avec accent cobalt. Le défaut actuel.",ja:"コバルトアクセントのニュートラルグレー。現在のデフォルト。",ko:"코발트 포인트의 중성 회색. 현재 기본값."},
 "Moss, pine and bark. Calm for long sessions.":{"zh-CN":"苔藓、松树与树皮。适合长时间使用。","zh-TW":"苔蘚、松樹與樹皮。適合長時間使用。",de:"Moos, Kiefer und Rinde. Ruhig für lange Sitzungen.",fr:"Mousse, pin et écorce. Calme pour les longues sessions.",ja:"苔と松と樹皮。長時間の作業に落ち着いた色合い。",ko:"이끼, 소나무, 나무껍질. 오랜 작업에 차분한 색감."},
 "Deep sea and open sky.":{"zh-CN":"深海与晴空。","zh-TW":"深海與晴空。",de:"Tiefsee und offener Himmel.",fr:"Mer profonde et ciel ouvert.",ja:"深海と広い空。",ko:"깊은 바다와 탁 트인 하늘."},
 "Rose, blush and berry.":{"zh-CN":"玫瑰、绯红与浆果。","zh-TW":"玫瑰、緋紅與漿果。",de:"Rose, Rouge und Beere.",fr:"Rose, blush et baie.",ja:"ローズとベリーの色合い。",ko:"로즈, 블러시, 베리."},
 "Citrus and sunshine. Energetic and warm.":{"zh-CN":"柑橘与阳光。明快温暖。","zh-TW":"柑橘與陽光。明快溫暖。",de:"Zitrus und Sonnenschein. Energiegeladen und warm.",fr:"Agrumes et soleil. Énergique et chaud.",ja:"柑橘と日差し。元気であたたかい。",ko:"시트러스와 햇살. 활기차고 따뜻함."},
 "A soft violet twilight.":{"zh-CN":"柔和的紫罗兰暮色。","zh-TW":"柔和的紫羅蘭暮色。",de:"Ein sanftes violettes Zwielicht.",fr:"Un doux crépuscule violet.",ja:"柔らかなバイオレットの黄昏。",ko:"부드러운 바이올렛 황혼."},
 "Fresh teal and seafoam.":{"zh-CN":"清新的青绿与海沫。","zh-TW":"清新的青綠與海沫。",de:"Frisches Türkis und Meerschaum.",fr:"Sarcelle fraîche et écume de mer.",ja:"爽やかなティールと海の泡。",ko:"신선한 청록색과 바다 거품."},
 "Arctic, calm and cool. Nord-inspired.":{"zh-CN":"极地般冷静。灵感来自 Nord。","zh-TW":"極地般冷靜。靈感來自 Nord。",de:"Arktisch, ruhig und kühl. Nord-inspiriert.",fr:"Arctique, calme et frais. Inspiré de Nord.",ja:"静かで涼しい北極風。Nord にインスパイア。",ko:"차분하고 시원한 북극풍. Nord에서 영감."},
 "Ink on paper. Carries on the Kami themes.":{"zh-CN":"纸上墨迹。延续 Kami 主题风格。","zh-TW":"紙上墨跡。延續 Kami 主題風格。",de:"Tusche auf Papier. Führt die Kami-Themes fort.",fr:"Encre sur papier. Dans la lignée des thèmes Kami.",ja:"紙にインク。Kami テーマを継承。",ko:"종이 위의 잉크. Kami 테마 계승."},
 "Monochrome with zero distraction.":{"zh-CN":"纯粹单色，零干扰。","zh-TW":"純粹單色，零干擾。",de:"Monochrom ohne Ablenkung.",fr:"Monochrome sans distraction.",ja:"集中できる単色テーマ。",ko:"방해 없는 단색조."},
 /* remaining misc */
 "Not simulated":{"zh-CN":"未模拟","zh-TW":"未模擬",de:"Nicht simuliert",fr:"Non simulé",ja:"シミュレーションなし",ko:"시뮬레이션 안 함"},
 "Compress: pick .zip, .7z or .tar from the submenu (not simulated)":{"zh-CN":"压缩：从子菜单选择 .zip、.7z 或 .tar（未模拟）","zh-TW":"壓縮：從子功能表選擇 .zip、.7z 或 .tar（未模擬）",de:"Komprimieren: .zip, .7z oder .tar aus dem Untermenü wählen (nicht simuliert)",fr:"Compresser : choisissez .zip, .7z ou .tar dans le sous-menu (non simulé)",ja:"圧縮：サブメニューから .zip、.7z、.tar を選択（シミュレーションなし）",ko:"압축: 하위 메뉴에서 .zip, .7z 또는 .tar 선택(시뮬레이션 안 함)"},
 "Bulk create":{"zh-CN":"批量创建","zh-TW":"批次建立",de:"Stapelanlage",fr:"Création en masse",ja:"一括作成",ko:"일괄 생성"},
 "Bulk rename":{"zh-CN":"批量重命名","zh-TW":"批次重新命名",de:"Stapelumbenennung",fr:"Renommer en masse",ja:"一括名前変更",ko:"일괄 이름 바꾸기"},
 "Keymap":{"zh-CN":"按键映射","zh-TW":"按鍵對應",de:"Tastenbelegung",fr:"Keymap",ja:"キーマップ",ko:"키맵"},
 "Edit bindings in keymap.toml":{"zh-CN":"在 keymap.toml 中编辑绑定","zh-TW":"在 keymap.toml 中編輯繫結",de:"Belegungen in keymap.toml bearbeiten",fr:"Modifier les raccourcis dans keymap.toml",ja:"keymap.toml でキーバインドを編集",ko:"keymap.toml에서 바인딩 편집"},
 "Key profile applies after restart":{"zh-CN":"按键方案在重启后生效","zh-TW":"按鍵設定檔在重新啟動後生效",de:"Tastenprofil gilt nach Neustart",fr:"Le profil de touches s'applique après redémarrage",ja:"キープロファイルは再起動後に適用されます",ko:"키 프로필은 재시작 후 적용됩니다"},
 "Elevated":{"zh-CN":"已提权","zh-TW":"已提高權限",de:"Erhöht",fr:"Élevé",ja:"管理者権限",ko:"관리자 권한"},
 "tasks":{"zh-CN":"任务","zh-TW":"工作",de:"Aufgaben",fr:"tâches",ja:"タスク",ko:"작업"},
 "Tasks":{"zh-CN":"任务","zh-TW":"工作",de:"Aufgaben",fr:"Tâches",ja:"タスク",ko:"작업"},
 "Cancel":{"zh-CN":"取消","zh-TW":"取消",de:"Abbrechen",fr:"Annuler",ja:"キャンセル",ko:"취소"},
 "Cancel all":{"zh-CN":"全部取消","zh-TW":"全部取消",de:"Alle abbrechen",fr:"Tout annuler",ja:"すべてキャンセル",ko:"모두 취소"},
 "Undo":{"zh-CN":"撤销","zh-TW":"復原",de:"Rückgängig",fr:"Annuler",ja:"元に戻す",ko:"실행 취소"},
 "Redo":{"zh-CN":"重做","zh-TW":"重做",de:"Wiederholen",fr:"Rétablir",ja:"やり直し",ko:"다시 실행"},
 "In this demo, links are only illustrated.":{"zh-CN":"本演示中链接仅作展示。","zh-TW":"本示範中連結僅作展示。",de:"In dieser Demo sind Links nur angedeutet.",fr:"Dans cette démo, les liens sont uniquement illustrés.",ja:"このデモではリンクは説明のみです。",ko:"이 데모에서는 링크가 설명만 됩니다."},
 "Select all":{"zh-CN":"全选","zh-TW":"全選",de:"Alles auswählen",fr:"Tout sélectionner",ja:"すべて選択",ko:"모두 선택"},
 "Copy full path":{"zh-CN":"复制完整路径","zh-TW":"複製完整路徑",de:"Vollständigen Pfad kopieren",fr:"Copier le chemin complet",ja:"フルパスをコピー",ko:"전체 경로 복사"},
 "Rename":{"zh-CN":"重命名","zh-TW":"重新命名",de:"Umbenennen",fr:"Renommer",ja:"名前を変更",ko:"이름 바꾸기"},
 "New folder":{"zh-CN":"新建文件夹","zh-TW":"新增資料夾",de:"Neuer Ordner",fr:"Nouveau dossier",ja:"新しいフォルダー",ko:"새 폴더"},
 "New file":{"zh-CN":"新建文件","zh-TW":"新增檔案",de:"Neue Datei",fr:"Nouveau fichier",ja:"新しいファイル",ko:"새 파일"},
 "Properties":{"zh-CN":"属性","zh-TW":"內容",de:"Eigenschaften",fr:"Propriétés",ja:"プロパティ",ko:"속성"},
 "Compress":{"zh-CN":"压缩","zh-TW":"壓縮",de:"Komprimieren",fr:"Compresser",ja:"圧縮",ko:"압축"},
 "Extract":{"zh-CN":"解压","zh-TW":"解壓縮",de:"Entpacken",fr:"Extraire",ja:"展開",ko:"압축 풀기"},
 "Extract zip":{"zh-CN":"解压 zip","zh-TW":"解壓縮 zip",de:"Zip entpacken",fr:"Extraire le zip",ja:"zip を展開",ko:"zip 압축 풀기"},
 "Empty Recycle Bin":{"zh-CN":"清空回收站","zh-TW":"清空資源回收筒",de:"Papierkorb leeren",fr:"Vider la Corbeille",ja:"ごみ箱を空にする",ko:"휴지통 비우기"},
 "Recycle Bin":{"zh-CN":"回收站","zh-TW":"資源回收筒",de:"Papierkorb",fr:"Corbeille",ja:"ごみ箱",ko:"휴지통"},
 "Recycle":{"zh-CN":"回收","zh-TW":"回收",de:"In den Papierkorb",fr:"Mettre à la Corbeille",ja:"ごみ箱へ",ko:"휴지통으로"},
 "Open with":{"zh-CN":"打开方式","zh-TW":"開啟方式",de:"Öffnen mit",fr:"Ouvrir avec",ja:"プログラムから開く",ko:"연결 프로그램"},
 "Send to Places":{"zh-CN":"发送到收藏夹","zh-TW":"傳送到收藏夾",de:"An Orte senden",fr:"Envoyer vers Emplacements",ja:"場所へ送る",ko:"위치로 보내기"},
 "Send to Apps":{"zh-CN":"发送到应用","zh-TW":"傳送到應用程式",de:"An Apps senden",fr:"Envoyer vers Applications",ja:"アプリへ送る",ko:"앱으로 보내기"},
 "Add pane to the left":{"zh-CN":"在左侧添加窗格","zh-TW":"在左側新增窗格",de:"Bereich links hinzufügen",fr:"Ajouter un panneau à gauche",ja:"左にペインを追加",ko:"왼쪽에 창 추가"},
 "Add pane to the right":{"zh-CN":"在右侧添加窗格","zh-TW":"在右側新增窗格",de:"Bereich rechts hinzufügen",fr:"Ajouter un panneau à droite",ja:"右にペインを追加",ko:"오른쪽에 창 추가"},
 "Add pane above":{"zh-CN":"在上方添加窗格","zh-TW":"在上方新增窗格",de:"Bereich oben hinzufügen",fr:"Ajouter un panneau au-dessus",ja:"上にペインを追加",ko:"위에 창 추가"},
 "Add pane below":{"zh-CN":"在下方添加窗格","zh-TW":"在下方新增窗格",de:"Bereich unten hinzufügen",fr:"Ajouter un panneau en dessous",ja:"下にペインを追加",ko:"아래에 창 추가"},
 "Close pane":{"zh-CN":"关闭窗格","zh-TW":"關閉窗格",de:"Bereich schließen",fr:"Fermer le panneau",ja:"ペインを閉じる",ko:"창 닫기"},
 "Equalize panes":{"zh-CN":"等分窗格","zh-TW":"等分窗格",de:"Bereiche ausgleichen",fr:"Égaliser les panneaux",ja:"ペインを均等化",ko:"창 크기 균등하게"},
 "Open in new tab":{"zh-CN":"在新标签页打开","zh-TW":"在新索引標籤開啟",de:"In neuem Tab öffnen",fr:"Ouvrir dans un nouvel onglet",ja:"新しいタブで開く",ko:"새 탭에서 열기"},
 "User guide":{"zh-CN":"用户指南","zh-TW":"使用者指南",de:"Anleitung",fr:"Guide utilisateur",ja:"ユーザーガイド",ko:"사용자 안내서"},
 "Light":{"zh-CN":"浅色","zh-TW":"淺色",de:"Hell",fr:"Clair",ja:"ライト",ko:"라이트"},
 "Dark":{"zh-CN":"深色","zh-TW":"深色",de:"Dunkel",fr:"Sombre",ja:"ダーク",ko:"다크"},
 "Standard user":{"zh-CN":"标准用户","zh-TW":"標準使用者",de:"Standardbenutzer",fr:"Utilisateur standard",ja:"標準ユーザー",ko:"표준 사용자"},
 "Administrator":{"zh-CN":"管理员","zh-TW":"系統管理員",de:"Administrator",fr:"Administrateur",ja:"管理者",ko:"관리자"},
 "Recycle Bin → do not ask":{"zh-CN":"回收站 → 不再询问","zh-TW":"資源回收筒 → 不再詢問",de:"Papierkorb → nicht fragen",fr:"Corbeille → ne pas demander",ja:"ごみ箱 → 確認しない",ko:"휴지통 → 묻지 않기"},
 "Ask first":{"zh-CN":"先询问","zh-TW":"先詢問",de:"Zuerst fragen",fr:"Demander d'abord",ja:"最初に確認",ko:"먼저 확인"},
 "Move":{"zh-CN":"移动","zh-TW":"移動",de:"Verschieben",fr:"Déplacer",ja:"移動",ko:"이동"},
 "Copy":{"zh-CN":"复制","zh-TW":"複製",de:"Kopieren",fr:"Copier",ja:"コピー",ko:"복사"},
 "Open":{"zh-CN":"打开","zh-TW":"開啟",de:"Öffnen",fr:"Ouvrir",ja:"開く",ko:"열기"},
 "New tab":{"zh-CN":"新建标签页","zh-TW":"新增索引標籤",de:"Neuer Tab",fr:"Nouvel onglet",ja:"新しいタブ",ko:"새 탭"},
 "Other pane":{"zh-CN":"另一个窗格","zh-TW":"另一個窗格",de:"Anderer Bereich",fr:"Autre panneau",ja:"もう一方のペイン",ko:"다른 창"},
 "none":{"zh-CN":"无","zh-TW":"無",de:"keine",fr:"aucune",ja:"なし",ko:"없음"},
 "size":{"zh-CN":"大小","zh-TW":"大小",de:"Größe",fr:"taille",ja:"サイズ",ko:"크기"},
 "permissions":{"zh-CN":"权限","zh-TW":"權限",de:"Berechtigungen",fr:"autorisations",ja:"権限",ko:"권한"},
 "owner":{"zh-CN":"所有者","zh-TW":"擁有者",de:"Besitzer",fr:"propriétaire",ja:"所有者",ko:"소유자"},
 "alphabetical":{"zh-CN":"按字母","zh-TW":"按字母",de:"alphabetisch",fr:"alphabétique",ja:"アルファベット順",ko:"알파벳순"},
 "natural":{"zh-CN":"自然排序","zh-TW":"自然排序",de:"natürlich",fr:"naturel",ja:"自然順",ko:"자연 정렬"},
 "extension":{"zh-CN":"扩展名","zh-TW":"副檔名",de:"Erweiterung",fr:"extension",ja:"拡張子",ko:"확장자"},
 "Enabled":{"zh-CN":"已启用","zh-TW":"已啟用",de:"Aktiviert",fr:"Activé",ja:"有効",ko:"사용"},
 "Disabled":{"zh-CN":"已禁用","zh-TW":"已停用",de:"Deaktiviert",fr:"Désactivé",ja:"無効",ko:"사용 안 함"},
};
// @@UIL10N@@
const UIL10N={"Places":["位置","位置","Orte","Emplacements","場所","위치"],"Apps":["应用","應用程式","Apps","Applications","アプリ","앱"],"Quick Launch":["快速启动","快速啟動","Schnellstart","Lancement rapide","クイック起動","빠른 실행"],"Tree":["树","樹","Baum","Arborescence","ツリー","트리"],"Pinned":["固定","已釘選","Angeheftet","Épinglé","ピン留め","고정됨"],"Locations":["位置","位置","Standorte","Dossiers","ロケーション","폴더"],"Drives":["驱动器","磁碟機","Laufwerke","Lecteurs","ドライブ","드라이브"],"Saved searches":["已保存的搜索","已儲存的搜尋","Gespeicherte Suchen","Recherches enregistrées","保存した検索","저장된 검색"],"Organize":["整理","整理","Organisieren","Organiser","整理","정리"],"Search or run a command":["搜索或运行命令","搜尋或執行命令","Suchen oder Befehl ausführen","Rechercher ou exécuter une commande","検索またはコマンドを実行","검색 또는 명령 실행"],"items":["个项目","個項目","Elemente","éléments","個の項目","개 항목"],"Selected":["已选","已選","Ausgewählt","Sélection","選択中","선택됨"],"Home":["主目录","主目錄","Benutzerordner","Dossier personnel","ホーム","홈"],"Pictures":["图片","圖片","Bilder","Images","ピクチャ","그림"],"Music":["音乐","音樂","Musik","Musique","ミュージック","음악"],"Collapse side dock":["收起侧栏","收起側欄","Seitenleiste einklappen","Réduire le panneau latéral","サイドドックを折りたたむ","사이드 도크 접기"],"No pinned folders yet.":["还没有固定的文件夹。","尚未釘選資料夾。","Noch keine angehefteten Ordner.","Aucun dossier épinglé.","ピン留めされたフォルダーはまだありません。","고정된 폴더가 없습니다."],"Tab":["标签页","索引標籤","Tab","Onglet","タブ","탭"],"Back":["后退","後退","Zurück","Retour","戻る","뒤로"],"Forward":["前进","前進","Vorwärts","Suivant","進む","앞으로"],"Details view":["详情视图","詳細檢視","Detailansicht","Vue détaillée","詳細ビュー","자세히 보기"],"Grid view":["网格视图","格線檢視","Rasteransicht","Vue grille","グリッドビュー","그리드 보기"],"File tree view":["文件树视图","檔案樹檢視","Dateibaumansicht","Vue arborescence","ファイルツリービュー","파일 트리 보기"],"Recycle Bin":["回收站","資源回收筒","Papierkorb","Corbeille","ごみ箱","휴지통"],"Search":["搜索","搜尋","Suchen","Rechercher","検索","검색"],"Settings":["设置","設定","Einstellungen","Paramètres","設定","설정"],"Quick look":["快速查看","快速檢視","Schnellansicht","Aperçu rapide","クイックルック","빠른 보기"],"Type a command or search...":["输入命令或搜索...","輸入命令或搜尋...","Befehl eingeben oder suchen...","Saisissez une commande ou recherchez...","コマンドまたは検索を入力...","명령을 입력하거나 검색..."],"Keymap":["键位映射","按鍵對應","Tastenbelegung","Raccourcis clavier","キーマップ","키맵"],"Action":["操作","操作","Aktion","Action","アクション","동작"],"Command":["命令","命令","Befehl","Commande","コマンド","명령"],"Name":["名称","名稱","Name","Nom","名前","이름"],"Size":["大小","大小","Größe","Taille","サイズ","크기"],"Modified":["修改时间","修改時間","Geändert","Modifié","更新日時","수정됨"],"Type":["类型","類型","Typ","Type","種類","유형"],"Open":["打开","開啟","Öffnen","Ouvrir","開く","열기"],"Open with":["打开方式","開啟檔案","Öffnen mit","Ouvrir avec","プログラムから開く","연결 프로그램"],"Open in pane":["在窗格中打开","在窗格中開啟","Im Bereich öffnen","Ouvrir dans le panneau","ペインで開く","창에서 열기"],"Open in new tab":["在新标签页中打开","在新索引標籤中開啟","In neuem Tab öffnen","Ouvrir dans un nouvel onglet","新しいタブで開く","새 탭에서 열기"],"Open in Terminal":["在终端中打开","在終端機中開啟","Im Terminal öffnen","Ouvrir dans le terminal","ターミナルで開く","터미널에서 열기"],"Cut":["剪切","剪下","Ausschneiden","Couper","切り取り","잘라내기"],"Copy":["复制","複製","Kopieren","Copier","コピー","복사"],"Copy match":["复制命中行","複製命中行","Treffer kopieren","Copier la correspondance","一致行をコピー","일치 행 복사"],"Paste":["粘贴","貼上","Einfügen","Coller","貼り付け","붙여넣기"],"Delete":["删除","刪除","Löschen","Supprimer","削除","삭제"],"Delete permanently":["永久删除","永久刪除","Endgültig löschen","Supprimer définitivement","完全に削除","영구 삭제"],"Rename":["重命名","重新命名","Umbenennen","Renommer","名前を変更","이름 바꾸기"],"Refresh":["刷新","重新整理","Aktualisieren","Actualiser","更新","새로 고침"],"Properties":["属性","內容","Eigenschaften","Propriétés","プロパティ","속성"],"Undo":["撤销","復原","Rückgängig","Annuler","元に戻す","실행 취소"],"Redo":["重做","重做","Wiederholen","Rétablir","やり直す","다시 실행"],"Preview":["预览","預覽","Vorschau","Aperçu","プレビュー","미리 보기"],"Edit":["编辑","編輯","Bearbeiten","Modifier","編集","편집"],"New folder":["新建文件夹","新增資料夾","Neuer Ordner","Nouveau dossier","新しいフォルダー","새 폴더"],"Compress":["压缩","壓縮","Komprimieren","Compresser","圧縮","압축"],"Extract":["解压","解壓縮","Entpacken","Extraire","展開","압축 풀기"],"Run as administrator":["以管理员身份运行","以系統管理員身分執行","Als Administrator ausführen","Exécuter en tant qu'administrateur","管理者として実行","관리자 권한으로 실행"],"Send to Places":["添加到位置","加入位置","Zu Orten hinzufügen","Ajouter aux emplacements","場所に追加","위치에 추가"],"Send to Apps":["添加到应用","加入應用程式","Zu Apps hinzufügen","Ajouter aux applications","アプリに追加","앱에 추가"],"Send to Quick Launch":["发送到快速启动","傳送到快速啟動","An Schnellstart senden","Envoyer vers Lancement rapide","クイック起動に送る","빠른 실행으로 보내기"],"Added to Quick Launch":["已添加到快速启动","已加入快速啟動","Zu Schnellstart hinzugefügt","Ajouté à Lancement rapide","クイック起動に追加しました","빠른 실행에 추가됨"],"Send to File":["添加到文件","加入檔案","An Dateien senden","Envoyer vers Fichiers","ファイルに送る","파일로 보내기"],"Add pane above":["在上方添加窗格","在上方新增窗格","Bereich oben hinzufügen","Ajouter un panneau au-dessus","上にペインを追加","위에 창 추가"],"Add pane below":["在下方添加窗格","在下方新增窗格","Bereich unten hinzufügen","Ajouter un panneau en dessous","下にペインを追加","아래에 창 추가"],"Add pane to the left":["在左侧添加窗格","在左側新增窗格","Bereich links hinzufügen","Ajouter un panneau à gauche","左にペインを追加","왼쪽에 창 추가"],"Add pane to the right":["在右侧添加窗格","在右側新增窗格","Bereich rechts hinzufügen","Ajouter un panneau à droite","右にペインを追加","오른쪽에 창 추가"],"Close pane":["关闭窗格","關閉窗格","Bereich schließen","Fermer le panneau","ペインを閉じる","창 닫기"],"Equalize panes":["均分窗格","均分窗格","Bereiche ausgleichen","Égaliser les panneaux","ペインを均等化","창 크기 균등화"],"New group":["新建分组","新增群組","Neue Gruppe","Nouveau groupe","新しいグループ","새 그룹"],"Ungroup":["取消分组","解散群組","Gruppierung aufheben","Dissocier le groupe","グループ解除","그룹 해제"],"Top level":["顶层","頂層","Oberste Ebene","Niveau supérieur","最上位","최상위"],"OK":["确定","確定","OK","OK","OK","확인"],"Cancel":["取消","取消","Abbrechen","Annuler","キャンセル","취소"],"Cancel all":["全部取消","全部取消","Alle abbrechen","Tout annuler","すべてキャンセル","모두 취소"],"Close":["关闭","關閉","Schließen","Fermer","閉じる","닫기"],"Create":["创建","建立","Erstellen","Créer","作成","만들기"],"Move":["移动","移動","Verschieben","Déplacer","移動","이동"],"Select":["选择","選擇","Auswählen","Sélectionner","選択","선택"],"Empty":["清空","清空","Leeren","Vider","空にする","비우기"],"Restore":["还原","還原","Wiederherstellen","Restaurer","復元","복원"],"Clear":["清除","清除","Löschen","Effacer","クリア","지우기"],"Enter":["进入","進入","Öffnen","Entrer","開く","들어가기"],"Run":["运行","執行","Ausführen","Exécuter","実行","실행"],"Up":["上一级","上一層","Nach oben","Remonter","上へ","위로"],"Jump":["跳转","跳轉","Springen","Aller à","ジャンプ","이동"],"Reset to default":["重置为默认","重設為預設","Auf Standard zurücksetzen","Rétablir les valeurs par défaut","既定に戻す","기본값으로 재설정"],"Run as admin":["以管理员运行","以系統管理員執行","Als Administrator ausführen","Exécuter en tant qu'administrateur","管理者として実行","관리자로 실행"],"Reload config":["重载配置","重新載入設定","Konfiguration neu laden","Recharger la configuration","設定を再読み込み","구성 다시 로드"],"Check for updates":["检查更新","檢查更新","Nach Updates suchen","Rechercher des mises à jour","更新を確認","업데이트 확인"],"Move install directory":["移动安装目录","移動安裝目錄","Installationsverzeichnis verschieben","Déplacer le dossier d'installation","インストール先を移動","설치 디렉터리 이동"],"Bulk rename":["批量重命名","批次重新命名","Stapelumbenennung","Renommage en masse","一括名前変更","일괄 이름 바꾸기"],"Synchronize directories":["同步文件夹","同步資料夾","Verzeichnisse abgleichen","Synchroniser les dossiers","フォルダを同期","폴더 동기화"],"Compare content":["比对内容","比對內容","Inhalt vergleichen","Comparer le contenu","内容を比較","내용 비교"],"Compare":["比较","比較","Vergleichen","Comparer","比較","비교"],"Synchronize":["同步","同步","Abgleichen","Synchroniser","同期","동기화"],"Compare contents":["比较内容","比較內容","Inhalte vergleichen","Comparer les contenus","内容を比較","내용 비교"],"binary":["二进制","二進位","Binär","Binaire","バイナリ","바이너리"],"Create checksums":["创建校验和","建立校驗碼","Prüfsummen erstellen","Créer des sommes de contrôle","チェックサムを作成","체크섬 만들기"],"Verify checksums":["校验文件","驗證校驗碼","Prüfsummen prüfen","Vérifier les sommes","チェックサムを検証","체크섬 검증"],"Split file":["分割文件","分割檔案","Datei teilen","Découper le fichier","ファイルを分割","파일 분할"],"Combine files":["合并文件","合併檔案","Dateien zusammenfügen","Assembler les fichiers","ファイルを結合","파일 병합"],"Split":["分割","分割","Teilen","Découper","分割","분할"],"Combine":["合并","合併","Zusammenfügen","Assembler","結合","병합"],"Pack":["打包","打包","Packen","Compresser","圧縮","압축"],"Fast":["快速","快速","Schnell","Rapide","高速","빠름"],"Normal":["标准","標準","Normal","Normal","標準","표준"],"Text":["文本","文字","Text","Texte","テキスト","텍스트"],"lines":["行","行","Zeilen","lignes","行","줄"],"modified":["已修改","已修改","geändert","modifié","変更済み","수정됨"],"saved":["已保存","已儲存","gespeichert","enregistré","保存済み","저장됨"],"Save":["保存","儲存","Speichern","Enregistrer","保存","저장"],"Download":["下载","下載","Herunterladen","Télécharger","ダウンロード","다운로드"],"Remote / SFTP":["远程 / SFTP","遠端 / SFTP","Remote / SFTP","Distant / SFTP","リモート / SFTP","원격 / SFTP"],"User":["用户名","使用者","Benutzer","Utilisateur","ユーザー","사용자"],"Pass":["密码","密碼","Passwort","Mot de passe","パスワード","암호"],"Remote":["远程","遠端","Remote","Distant","リモート","원격"],"Key":["按键","按鍵","Taste","Touche","キー","키"],"Connected":["已连接","已連線","Verbunden","Connecté","接続中","연결됨"],"No results":["无结果","無結果","Keine Ergebnisse","Aucun résultat","結果なし","결과 없음"],"This folder is empty":["此文件夹为空","此資料夾是空的","Dieser Ordner ist leer","Ce dossier est vide","このフォルダーは空です","이 폴더가 비어 있습니다"],"Grid":["网格","格線","Raster","Grille","グリッド","그리드"],"File tree":["文件树","檔案樹","Dateibaum","Arborescence","ファイルツリー","파일 트리"],"Choose":["选择","選擇","Wählen","Choisir","選択","선택"],"Activity":["活动","活動","Aktivität","Activité","アクティビティ","활동"],"Running":["进行中","進行中","Laufend","En cours","実行中","실행 중"],"History":["历史","歷史","Verlauf","Historique","履歴","기록"],"Today":["今天","今天","Heute","Aujourd'hui","今日","오늘"],"No running tasks":["没有进行中的任务","沒有進行中的工作","Keine laufenden Aufgaben","Aucune tâche en cours","実行中のタスクなし","실행 중인 작업 없음"],"No history yet":["暂无历史记录","尚無歷史記錄","Noch kein Verlauf","Pas encore d'historique","履歴はまだありません","기록 없음"],"Open in bottom dock":["在底部坞中打开","在底部停駐區開啟","Im unteren Dock öffnen","Ouvrir dans le dock inférieur","下部ドックで開く","하단 도크에서 열기"],"Speak notifications":["播报通知","播報通知","Benachrichtigungen ansagen","Annoncer les notifications","通知を読み上げる","알림 말하기"],"Operation results and updates appear in the owl's bubble instead of notification cards.":["操作结果和更新显示在猫头鹰的气泡中，而不是通知卡片里。","操作結果與更新顯示在貓頭鷹的對話泡中，而非通知卡片裡。","Ergebnisse und Updates erscheinen in der Sprechblase der Eule statt als Karten.","Les résultats et mises à jour s'affichent dans la bulle du hibou plutôt qu'en cartes.","操作結果や更新は通知カードではなくフクロウの吹き出しに表示されます。","작업 결과와 업데이트가 알림 카드 대신 올빼미 말풍선에 표시됩니다."],"Bubble countdown":["气泡倒计时","氣泡倒計時","Countdown-Balken","Compte à rebours de la bulle","バブルのカウントダウン","버블 카운트다운"],"Show the thin draining bar under the owl's bubble.":["在猫头鹰气泡下方显示细细的倒计时条。","在貓頭鷹對話泡下方顯示細倒計時條。","Den dünnen Countdown-Balken unter der Sprechblase anzeigen.","Afficher la fine barre de compte à rebours sous la bulle du hibou.","フクロウの吹き出しの下に細いカウントダウンバーを表示します。","올빼미 말풍선 아래에 얇은 카운트다운 바를 표시합니다."],"Automatic updates":["自动更新","自動更新","Automatische Updates","Mises à jour automatiques","自動アップデート","자동 업데이트"],"Tasks":["任务","工作","Aufgaben","Tâches","タスク","작업"],"Search results":["搜索结果","搜尋結果","Suchergebnisse","Résultats de recherche","検索結果","검색 결과"],"Log":["日志","記錄","Protokoll","Journal","ログ","로그"],"Bottom dock":["底部坞","底部停駐區","Unteres Dock","Dock inférieur","下部ドック","하단 도크"],"Search settings":["搜索设置","搜尋設定","Einstellungen suchen","Rechercher dans les paramètres","設定を検索","설정 검색"],"Reset this page":["重置本页","重設此頁","Diese Seite zurücksetzen","Réinitialiser cette page","このページをリセット","이 페이지 초기화"],"Done":["完成","完成","Fertig","Terminé","完了","완료"],"Saved to":["已保存到","已儲存至","Gespeichert in","Enregistré dans","保存先","저장 위치"],"theme imported":["主题已导入","主題已匯入","Design importiert","thème importé","テーマをインポートしました","테마 가져옴"],"invalid theme file":["无效的主题文件","無效的主題檔案","Ungültige Designdatei","fichier de thème invalide","無効なテーマファイル","잘못된 테마 파일"],"Surfaces":["表面","表面","Oberflächen","Surfaces","サーフェス","표면"],"Status":["状态","狀態","Status","État","ステータス","상태"],"Files":["文件","檔案","Dateien","Fichiers","ファイル","파일"],"Filter":["过滤","篩選","Filter","Filtre","フィルター","필터"],"Smart case":["智能大小写","智慧大小寫","Groß-/Kleinschreibung intelligent","Casse intelligente","スマートケース","스마트 대소문자"],"Regex":["正则","正則","Regex","Regex","正規表現","정규식"],"List density":["列表密度","清單密度","Listendichte","Densité de liste","リスト密度","목록 밀도"],"Sort":["排序","排序","Sortieren","Trier","並べ替え","정렬"],"More":["更多","更多","Mehr","Plus","その他","더 보기"],"Select all":["全选","全選","Alle auswählen","Tout sélectionner","すべて選択","모두 선택"],"Invert selection":["反选","反向選取","Auswahl umkehren","Inverser la sélection","選択を反転","선택 반전"],"Find":["查找","尋找","Suchen","Rechercher","検索","찾기"],"Folder":["文件夹","資料夾","Ordner","Dossier","フォルダー","폴더"],"Language":["语言","語言","Sprache","Langue","言語","언어"],"Appearance":["外观","外觀","Darstellung","Apparence","外観","모양"],"Menus":["菜单","選單","Menüs","Menus","メニュー","메뉴"],"About":["关于","關於","Info","À propos","バージョン情報","정보"],"Tint":["着色","著色","Einfärben","Teinte","色付け","색상 지정"],"Pin":["固定","釘選","Anheften","Épingler","ピン留め","고정"],"Unpin":["取消固定","取消釘選","Lösen","Désépingler","ピン留め解除","고정 해제"],"Help":["帮助","說明","Hilfe","Aide","ヘルプ","도움말"],"New file":["新建文件","新增檔案","Neue Datei","Nouveau fichier","新しいファイル","새 파일"],"folder size":["文件夹大小","資料夾大小","Ordnergröße","taille du dossier","フォルダーサイズ","폴더 크기"],"separator":["分隔线","分隔線","Trennlinie","séparateur","区切り線","구분선"],"Other":["其他","其他","Sonstiges","Autre","その他","기타"],"File":["文件","檔案","Datei","Fichier","ファイル","파일"],"Blank":["空白区域","空白區域","Leerbereich","Zone vide","空白エリア","빈 영역"],"All":["全部","全部","Alle","Tous","すべて","전체"],"Choose search folder":["选择搜索文件夹","選擇搜尋資料夾","Suchordner wählen","Choisir le dossier de recherche","検索フォルダーを選択","검색 폴더 선택"],"All drives":["所有磁盘","所有磁碟","Alle Laufwerke","Tous les disques","すべてのドライブ","모든 드라이브"],"Outline":["描边","描邊","Umriss","Contour","アウトライン","외곽선"],"Segmented":["分段","分段","Segmentiert","Segmenté","セグメント","분할형"],"Underline":["下划线","底線","Unterstrichen","Souligné","下線","밑줄"],"Navigation":["导航","瀏覽","Navigation","Navigation","ナビゲーション","탐색"],"Clipboard":["剪贴板","剪貼簿","Zwischenablage","Presse-papiers","クリップボード","클립보드"],"Modify":["修改","修改","Ändern","Modifier","変更","수정"],"New":["新建","新增","Neu","Nouveau","新規","새로 만들기"],"View":["查看","檢視","Ansicht","Affichage","表示","보기"],"Disk":["磁盘","磁碟","Laufwerk","Disque","ディスク","디스크"],"Escape":["退出","結束","Beenden","Quitter","終了","종료"],"Quick":["快捷","快速","Schnell","Rapide","クイック","빠른"],"Layout":["布局","版面配置","Layout","Disposition","レイアウト","레이아웃"],"Launch":["启动","啟動","Start","Lancement","起動","실행"],"Remove from":["移出","移出","Entfernen aus","Retirer de","から削除","에서 제거"],"hide . items":["隐藏 . 项","隱藏 . 項目","Punkt-Elemente ausblenden","masquer les éléments .",". 項目を隠す",". 항목 숨기기"],"asc":["升序","升序","aufsteigend","croissant","昇順","오름차순"],"desc":["降序","降序","absteigend","décroissant","降順","내림차순"],"Connect":["连接","連線","Verbinden","Connecter","接続","연결"],"Location":["位置","位置","Ort","Emplacement","場所","위치"],"Attributes":["属性","屬性","Attribute","Attributs","属性","속성"],"Columns":["列","欄","Spalten","Colonnes","列","열"],"Ext":["扩展","副檔","Erw.","Ext.","拡張","확장"],"Attr":["属性","屬性","Attr","Attr","属性","속성"],"Sibling folders":["同级文件夹","同層資料夾","Geschwisterordner","Dossiers frères","同階層フォルダー","형제 폴더"],"background tasks":["后台任务","背景工作","Hintergrundaufgaben","tâches en arrière-plan","バックグラウンドタスク","백그라운드 작업"],"Parent":["父目录","上層目錄","Übergeordnet","Parent","親","상위"],"tasks":["任务","工作","Aufgaben","tâches","タスク","작업"],"theme":["主题","佈景主題","Design","thème","テーマ","테마"],"current":["当前","目前","aktuell","actuel","現在","현재"],"Theme":["主题","佈景主題","Design","Thème","テーマ","테마"],"Latin font":["拉丁字体","拉丁字型","Lateinische Schrift","Police latine","欧文フォント","라틴 글꼴"],"CJK font":["CJK 字体","CJK 字型","CJK-Schrift","Police CJK","CJK フォント","CJK 글꼴"],"Behavior":["行为","行為","Verhalten","Comportement","動作","동작"],"Keys":["快捷键","快速鍵","Tasten","Touches","キー","키"],"Details":["详情","詳細資料","Details","Détails","詳細","세부 정보"],"Notes":["备注","備註","Notizen","Remarques","備考","메모"],"Category":["分类","類別","Kategorie","Catégorie","カテゴリ","범주"],"Repository":["仓库","儲存庫","Repository","Dépôt","リポジトリ","리포지토리"],"License":["许可证","授權","Lizenz","Licence","ライセンス","라이선스"],"Path":["路径","路徑","Pfad","Chemin","パス","경로"],"Applies":["作用对象","適用對象","Gilt für","S'applique à","適用対象","적용 대상"],"New name":["新名称","新名稱","Neuer Name","Nouveau nom","新しい名前","새 이름"],"No file selected":["未选择文件","未選擇檔案","Keine Datei ausgewählt","Aucun fichier sélectionné","ファイルが選択されていません","선택된 파일 없음"],"User guide":["用户指南","使用者指南","Benutzerhandbuch","Guide utilisateur","ユーザーガイド","사용자 가이드"],"nothing to redo":["没有可重做的操作","沒有可重做的操作","Nichts zum Wiederholen","Rien à rétablir","やり直す操作がありません","다시 실행할 작업 없음"],"nothing to undo":["没有可撤销的操作","沒有可復原的操作","Nichts rückgängig zu machen","Rien à annuler","元に戻す操作がありません","실행 취소할 작업 없음"],"pane closed":["窗格已关闭","窗格已關閉","Bereich geschlossen","Panneau fermé","ペインを閉じました","창이 닫혔습니다"],"panes equalized":["窗格已均分","窗格已均分","Bereiche ausgeglichen","Panneaux égalisés","ペインを均等化しました","창 크기가 균등화되었습니다"],"refreshed":["已刷新","已重新整理","Aktualisiert","Actualisé","更新しました","새로 고쳤습니다"],"no previous location":["没有更早的位置","沒有更早的位置","Kein vorheriger Ort","Aucun emplacement précédent","前の場所がありません","이전 위치가 없습니다"],"no next location":["没有更晚的位置","沒有更晚的位置","Kein nächster Ort","Aucun emplacement suivant","次の場所がありません","다음 위치가 없습니다"],"already at the top folder":["已在顶层文件夹","已在頂層資料夾","Bereits im obersten Ordner","Déjà dans le dossier racine","すでに最上位フォルダーです","이미 최상위 폴더입니다"],"selected the whole list":["已选中整个列表","已選取整個清單","Gesamte Liste ausgewählt","Liste entière sélectionnée","リスト全体を選択しました","전체 목록을 선택했습니다"],"selection inverted":["已反选","已反向選取","Auswahl umgekehrt","Sélection inversée","選択を反転しました","선택이 반전되었습니다"],"Move down":["下移","下移","Nach unten verschieben","Déplacer vers le bas","下へ移動","아래로 이동"],"Toolbar":["工具栏","工具列","Symbolleiste","Barre d'outils","ツールバー","도구 모음"],"Background":["背景","背景","Hintergrund","Arrière-plan","背景","배경"],"Accent":["强调色","強調色","Akzent","Accent","アクセント","강조색"],"Selection":["选中项","選取範圍","Auswahl","Sélection","選択","선택"],"available":["可用","可用","verfügbar","disponible","利用可能","사용 가능"],"(default)":["（默认）","（預設）","(Standard)","(par défaut)","（既定）","(기본값)"],"on":["开","開","ein","activé","オン","켜짐"],"off":["关","關","aus","désactivé","オフ","꺼짐"],"bundled rg; needed for content search":["已内置 rg；内容搜索所需","已內建 rg；內容搜尋所需","gebündeltes rg; für die Inhaltssuche nötig","rg intégré ; requis pour la recherche de contenu","rg 同梱。内容検索に必要","내장 rg; 내용 검색에 필요"],"install poppler-utils or mupdf-tools to render PDFs":["安装 poppler-utils 或 mupdf-tools 以渲染 PDF","安裝 poppler-utils 或 mupdf-tools 以渲染 PDF","poppler-utils oder mupdf-tools zum Rendern von PDFs installieren","installez poppler-utils ou mupdf-tools pour rendre les PDF","PDF をレンダリングするには poppler-utils または mupdf-tools をインストール","PDF 렌더링을 위해 poppler-utils 또는 mupdf-tools 설치"]," · ":[" · "," · "," · "," · "," · "," · "],"Interface language":["界面语言","介面語言","Oberflächensprache","Langue de l'interface","表示言語","인터페이스 언어"],"Desktop":["桌面","桌面","Desktop","Bureau","デスクトップ","바탕 화면"],"Documents":["文档","文件","Dokumente","Documents","ドキュメント","문서"],"Downloads":["下载","下載","Downloads","Téléchargements","ダウンロード","다운로드"],"Empty Recycle Bin":["清空回收站","清空資源回收筒","Papierkorb leeren","Vider la corbeille","ごみ箱を空にする","휴지통 비우기"],"cancelled":["已取消","已取消","Abgebrochen","Annulé","キャンセル","취소됨"],"computing":["计算中","計算中","Berechne","Calcul en cours","計算中","계산 중"],"dark":["深色","深色","dunkel","sombre","ダーク","어두움"],"done":["完成","完成","Fertig","Terminé","完了","완료"],"failed":["失败","失敗","Fehlgeschlagen","Échec","失敗","실패"],"light":["浅色","淺色","hell","clair","ライト","밝음"],"max":["最大","最大","max","max","最大","최대"],"min":["最小","最小","min","min","最小","최소"],"search":["搜索","搜尋","Suche","Recherche","検索","검색"],"sftp":["远程","遠端","SFTP","SFTP","リモート","원격"],"zip":["压缩包","壓縮檔","ZIP","ZIP","アーカイブ","압축"],"Add":["添加","新增","Hinzufügen","Ajouter","追加","추가"],"Add pane":["添加窗格","新增窗格","Bereich hinzufügen","Ajouter un panneau","ペインを追加","패널 추가"],"Administrator":["管理员","系統管理員","Administrator","Administrateur","管理者","관리자"],"Ask first":["每次都询问","每次詢問","Zuerst fragen","Demander d'abord","毎回確認","먼저 묻기"],"Band":["带状","帶狀","Band","Bande","バンド","밴드"],"Bindings":["按键绑定","按鍵繫結","Tastenzuordnungen","Raccourcis","キーバインド","키 바인딩"],"Bold":["粗体","粗體","Fett","Gras","太字","굵게"],"Both":["两者","兩者","Beide","Les deux","両方","둘 다"],"Browser":["浏览器式","瀏覽器式","Browser","Navigateur","ブラウザー","브라우저"],"Replace with":["替换为","取代為","Ersetzen durch","Remplacer par","置換後","바꿀 내용"],"Clear tint":["清除色调","清除色調","Einfärbung entfernen","Effacer la teinte","色調をクリア","색조 지우기"],"Close other tabs":["关闭其他标签页","關閉其他分頁","Andere Tabs schließen","Fermer les autres onglets","他のタブを閉じる","다른 탭 닫기"],"Close tab":["关闭标签页","關閉分頁","Tab schließen","Fermer l'onglet","タブを閉じる","탭 닫기"],"Colors":["颜色","顏色","Farben","Couleurs","色","색상"],"Comfortable":["舒适","舒適","Komfortabel","Confortable","ゆったり","편안함"],"Compact":["紧凑","緊湊","Kompakt","Compact","コンパクト","콤팩트"],"Copy full path":["复制完整路径","複製完整路徑","Vollständigen Pfad kopieren","Copier le chemin complet","フルパスをコピー","전체 경로 복사"],"Dark":["深色","深色","Dunkel","Sombre","ダーク","어두움"],"Default":["默认","預設","Standard","Par défaut","デフォルト","기본값"],"Dependencies":["依赖","相依性","Abhängigkeiten","Dépendances","依存関係","종속성"],"Disk usage":["磁盘占用","磁碟使用量","Festplattenbelegung","Utilisation du disque","ディスク使用量","디스크 사용량"],"Dot":["点状","點狀","Punkt","Point","ドット","점"],"Duotone":["双色调","雙色調","Duoton","Bicolore","デュオトーン","듀오톤"],"Duplicate tab":["复制标签页","複製分頁","Tab duplizieren","Dupliquer l'onglet","タブを複製","탭 복제"],"Edit bindings in keymap.toml":["在 keymap.toml 中编辑按键绑定","在 keymap.toml 中編輯按鍵繫結","Zuordnungen in keymap.toml bearbeiten","Modifier les raccourcis dans keymap.toml","keymap.toml でキーバインドを編集","keymap.toml에서 키 바인딩 편집"],"Elevated":["已提权","已提升權限","Erhöht","Élevé","管理者権限","관리자 권한"],"Export":["导出","匯出","Exportieren","Exporter","エクスポート","보내기"],"Extract zip":["解压 zip","解壓縮 zip","Zip entpacken","Extraire le zip","zip を展開","zip 압축 해제"],"Filled":["填充","填滿","Gefüllt","Plein","塗りつぶし","채움"],"Folders":["文件夹","資料夾","Ordner","Dossiers","フォルダー","폴더"],"Follow Windows":["跟随 Windows","跟隨 Windows","Windows folgen","Suivre Windows","Windows に従う","Windows 따르기"],"Fonts & size":["字体与字号","字體與大小","Schriftarten & Größe","Polices et taille","フォントとサイズ","글꼴 및 크기"],"Icons":["图标","圖示","Symbole","Icônes","アイコン","아이콘"],"Import":["导入","匯入","Importieren","Importer","インポート","가져오기"],"Item":["项目","項目","Element","Élément","項目","항목"],"Key profile applies after restart":["按键配置在重启后生效","按鍵設定檔在重新啟動後生效","Tastenprofil gilt nach Neustart","Le profil clavier s'applique après redémarrage","キープロファイルは再起動後に適用","키 프로필은 재시작 후 적용"],"Keyboard shortcuts":["键盘快捷键","鍵盤快速鍵","Tastenkürzel","Raccourcis clavier","キーボード ショートカット","키보드 단축키"],"Light":["浅色","淺色","Hell","Clair","ライト","밝음"],"Mode":["模式","模式","Modus","Mode","モード","모드"],"Mouse":["鼠标","滑鼠","Maus","Souris","マウス","마우스"],"Move to Recycle Bin":["移到回收站","移到資源回收筒","In Papierkorb verschieben","Mettre à la corbeille","ごみ箱に移動","휴지통으로 이동"],"New folder  Ctrl+Shift+N":["新建文件夹  Ctrl+Shift+N","新增資料夾  Ctrl+Shift+N","Neuer Ordner  Ctrl+Shift+N","Nouveau dossier  Ctrl+Shift+N","新しいフォルダー  Ctrl+Shift+N","새 폴더  Ctrl+Shift+N"],"New from current":["从当前新建","從目前新增","Neu aus aktuellem","Nouveau à partir de l'actuel","現在のものから新規","현재 항목으로 새로 만들기"],"New tab":["新建标签页","新增分頁","Neuer Tab","Nouvel onglet","新しいタブ","새 탭"],"On":["开","開","Ein","Activé","オン","켜짐"],"Other pane":["另一窗格","另一窗格","Anderer Bereich","Autre panneau","他のペイン","다른 패널"],"Parent folder":["上级文件夹","上層資料夾","Übergeordneter Ordner","Dossier parent","親フォルダー","상위 폴더"],"Pin preview":["固定预览","釘選預覽","Vorschau anheften","Épingler l'aperçu","プレビューを固定","미리 보기 고정"],"Preview dock":["预览停靠栏","預覽停駐列","Vorschau-Dock","Dock d'aperçu","プレビュー ドック","미리 보기 도크"],"Recycle":["回收","回收","Recyceln","Recycler","ごみ箱へ","휴지통"],"Recycle Bin is empty":["回收站为空","資源回收筒是空的","Papierkorb ist leer","La corbeille est vide","ごみ箱は空です","휴지통이 비어 있습니다"],"Regular":["常规","常規","Normal","Normal","標準","보통"],"Reload":["重新加载","重新載入","Neu laden","Recharger","再読み込み","다시 로드"],"Rename tab":["重命名标签页","重新命名分頁","Tab umbenennen","Renommer l'onglet","タブ名を変更","탭 이름 바꾸기"],"Rounded":["圆角","圓角","Abgerundet","Arrondi","角丸","둥근 모서리"],"Safety":["安全","安全","Sicherheit","Sécurité","安全","안전"],"Same as CJK":["与中文相同","與中日韓相同","Wie CJK","Identique au CJK","CJK と同じ","CJK와 동일"],"Sharp":["直角","銳角","Scharf","Vif","シャープ","날카로운"],"Shell command":["Shell 命令","Shell 命令","Shell-Befehl","Commande shell","シェル コマンド","셸 명령"],"Shows for":["显示于","顯示於","Anzeigen für","Afficher pour","表示対象","표시 대상"],"Source":["来源","來源","Quelle","Source","ソース","원본"],"Standard user":["标准用户","標準使用者","Standardbenutzer","Utilisateur standard","標準ユーザー","표준 사용자"],"Startup":["启动","啟動","Start","Démarrage","起動","시작"],"Themes":["主题","主題","Designs","Thèmes","テーマ","테마"],"Thin":["细","細","Dünn","Fin","細","얇음"],"Toggle side dock":["切换侧边栏","切換側邊欄","Seiten-Dock umschalten","Basculer le dock latéral","サイドドックの切り替え","사이드 도크 전환"],"Token editor":["令牌编辑器","權杖編輯器","Token-Editor","Éditeur de jetons","トークン エディター","토큰 편집기"],"Unpin preview":["取消固定预览","取消釘選預覽","Vorschau lösen","Détacher l'aperçu","プレビューの固定を解除","미리 보기 고정 해제"],"Windows":["Windows","Windows","Windows","Windows","Windows","Windows"],"Windows + Yazi":["Windows + Yazi","Windows + Yazi","Windows + Yazi","Windows + Yazi","Windows + Yazi","Windows + Yazi"],"Yazi":["Yazi","Yazi","Yazi","Yazi","Yazi","Yazi"],"cancel":["取消","取消","abbrechen","annuler","キャンセル","취소"],"close":["关闭","關閉","schließen","fermer","閉じる","닫기"],"folder":["文件夹","資料夾","Ordner","dossier","フォルダー","폴더"],"index":["索引","索引","Index","index","インデックス","인덱스"],"navigate":["导航","導覽","navigieren","naviguer","ナビゲーション","탐색"],"new":["新建","新增","neu","nouveau","新規","새로 만들기"],"new tab":["新建标签页","新增分頁","neuer Tab","nouvel onglet","新しいタブ","새 탭"],"newer":["较新","較新","neuer","plus récent","新しい","더 최신"],"older":["较旧","較舊","älter","plus ancien","古い","더 오래됨"],"open":["打开","開啟","öffnen","ouvrir","開く","열기"],"open as pane":["以窗格打开","以窗格開啟","als Bereich öffnen","ouvrir comme panneau","ペインとして開く","패널로 열기"],"other pane":["另一窗格","另一窗格","anderer Bereich","autre panneau","他のペイン","다른 패널"],"ranked by frecency":["按访问频度排序","按造訪頻率排序","nach Frequenz sortiert","classé par fréquence","使用頻度順","빈도순 정렬"],"reset":["重置","重設","zurücksetzen","réinitialiser","リセット","재설정"],"reveal":["显示位置","顯示位置","anzeigen","révéler","表示","표시"],"run":["运行","執行","ausführen","exécuter","実行","실행"],"same":["相同","相同","gleich","identique","同じ","동일"],"yazi.toml · [mgr]":["yazi.toml · [mgr]","yazi.toml · [mgr]","yazi.toml · [mgr]","yazi.toml · [mgr]","yazi.toml · [mgr]","yazi.toml · [mgr]"],"invalid":["无效","無效","ungültig","invalide","無効","무효"],"Duplicates":["重复文件","重複檔案","Duplikate","Doublons","重複ファイル","중복 파일"],"same name":["同名","同名","gleicher Name","même nom","同名","같은 이름"],"same size":["同大小","同大小","gleiche Größe","même taille","同サイズ","같은 크기"],"Owl companion":["猫头鹰助手","貓頭鷹助手","Eulen-Begleiter","Compagnon hibou","フクロウの相棒","부엉이 도우미"],"Show the owl":["显示猫头鹰","顯示貓頭鷹","Eule anzeigen","Afficher le hibou","フクロウを表示","부엉이 표시"],"The owl announces finished tasks, errors and updates in a speech bubble instead of notification cards.":["猫头鹰会用对话气泡通知已完成的任务、错误和更新，代替通知卡片。","貓頭鷹會用對話氣泡通知已完成的任務、錯誤和更新，取代通知卡片。","Die Eule meldet abgeschlossene Aufgaben, Fehler und Updates in einer Sprechblase statt in Karten.","Le hibou annonce les tâches terminées, erreurs et mises à jour dans une bulle au lieu des cartes.","フクロウがタスク完了・エラー・更新を通知カードの代わりに吹き出しで知らせます。","부엉이가 완료된 작업, 오류, 업데이트를 알림 카드 대신 말풍선으로 알려줍니다."],"Fly to where things happen":["飞到事发位置","飛到事發位置","Zum Geschehen fliegen","Voler là où ça se passe","起きた場所へ飛ぶ","일어난 곳으로 날아가기"],"Lands next to the folder, drive or button the message is about.":["落在消息相关的文件夹、驱动器或按钮旁边。","落在訊息相關的資料夾、磁碟機或按鈕旁邊。","Landet neben Ordner, Laufwerk oder Schaltfläche der Meldung.","Se pose près du dossier, du lecteur ou du bouton concerné.","メッセージに関係するフォルダー・ドライブ・ボタンのそばに止まります。","메시지와 관련된 폴더, 드라이브 또는 버튼 옆에 내려앉습니다."],"OwlCommander — open homepage":["OwlCommander — 打开主页","OwlCommander — 打開主頁","OwlCommander — Homepage öffnen","OwlCommander — ouvrir la page d’accueil","OwlCommander — ホームページを開く","OwlCommander — 홈페이지 열기"],"Open Settings":["打开设置","開啟設定","Einstellungen öffnen","Ouvrir les réglages","設定を開く","설정 열기"],"Advanced":["高级","進階","Erweitert","Avancé","詳細設定","고급"],"yazi.toml options and external tools.":["yazi.toml 选项与外部工具。","yazi.toml 選項與外部工具。","yazi.toml-Optionen und externe Werkzeuge.","Options yazi.toml et outils externes.","yazi.toml のオプションと外部ツール。","yazi.toml 옵션과 외부 도구."],"Show hidden (dot) files":["显示隐藏（点）文件","顯示隱藏（點）檔案","Versteckte (Punkt-)Dateien anzeigen","Afficher les fichiers cachés (point)","隠し（ドット）ファイルを表示","숨김(점) 파일 표시"],"Directories first":["目录优先","資料夾優先","Ordner zuerst","Dossiers d'abord","フォルダーを先に","폴더 우선"],"Sort by":["排序方式","排序方式","Sortieren nach","Trier par","並び替え","정렬 기준"],"Reverse order":["倒序","反向排序","Umgekehrte Reihenfolge","Ordre inversé","逆順","역순"],"Line mode":["行模式","行模式","Zeilenmodus","Mode ligne","ラインモード","라인 모드"],"Extra column next to the name":["名称旁的附加列","名稱旁的額外欄","Zusatzspalte neben dem Namen","Colonne supplémentaire à côté du nom","名前の横の追加列","이름 옆 추가 열"],"Reload configuration":["重新加载配置","重新載入設定","Konfiguration neu laden","Recharger la configuration","設定を再読み込み","설정 다시 불러오기"],"Re-read yazi.toml, keymap.toml and theme.toml":["重新读取 yazi.toml、keymap.toml 和 theme.toml","重新讀取 yazi.toml、keymap.toml 與 theme.toml","yazi.toml, keymap.toml und theme.toml neu einlesen","Relire yazi.toml, keymap.toml et theme.toml","yazi.toml・keymap.toml・theme.toml を再読み込み","yazi.toml, keymap.toml, theme.toml 다시 읽기"],"Name search":["文件名搜索","檔名搜尋","Namenssuche","Recherche par nom","名前検索","이름 검색"],"Content search":["内容搜索","內容搜尋","Inhaltssuche","Recherche de contenu","内容検索","내용 검색"],"Advanced search":["高级搜索","進階搜尋","Erweiterte Suche","Recherche avancée","詳細検索","고급 검색"],"Search in":["搜索范围","搜尋範圍","Suchen in","Rechercher dans","検索場所","검색 위치"],"fill what you know — the query builds itself":["填你会的——查询语法自动组合","填你會的——查詢語法自動組合","fülle aus, was du weißt — die Abfrage baut sich selbst","remplissez ce que vous savez — la requête se compose seule","分かるものを入れるだけ——クエリは自動で組み立てられます","아는 것만 입력하면 쿼리가 자동으로 만들어집니다"],"Types":["类型","類型","Typen","Types","種類","유형"],"PDF preview":["PDF 预览","PDF 預覽","PDF-Vorschau","Aperçu PDF","PDF プレビュー","PDF 미리 보기"],"Video thumbnails":["视频缩略图","影片縮圖","Video-Miniaturen","Miniatures vidéo","動画サムネイル","동영상 미리 보기"],"Missing — falls back to system thumbnails":["缺失——退回系统缩略图","缺少——退回系統縮圖","Fehlt — Rückfall auf System-Miniaturen","Manquant — repli sur les miniatures système","未検出——システムのサムネイルにフォールバック","없음 — 시스템 미리 보기로 대체"],"alphabetical":["字母序","字母順序","Alphabetisch","Alphabétique","アルファベット順","알파벳순"],"natural":["自然序","自然排序","Natürlich","Naturel","自然順","자연 정렬"],"mtime":["修改时间","修改時間","Änderungszeit","Modification","更新日時","수정 시간"],"btime":["创建时间","建立時間","Erstellzeit","Création","作成日時","생성 시간"],"size":["大小","大小","Größe","Taille","サイズ","크기"],"extension":["扩展名","副檔名","Erweiterung","Extension","拡張子","확장자"],"none":["无","無","Keine","Aucun","なし","없음"],"permissions":["权限","權限","Berechtigungen","Permissions","権限","권한"],"owner":["所有者","擁有者","Besitzer","Propriétaire","所有者","소유자"],"Patterns":["常见写法","常見寫法","Muster","Motifs","パターン","패턴"],"contains":["包含","包含","enthält","contient","含む","포함"],"date":["日期","日期","Datum","date","日付","날짜"],"time":["时间","時間","Uhrzeit","heure","時刻","시간"],"web link":["网址","網址","Webadresse","lien web","URL","웹 링크"],"email":["邮箱","郵箱","E-Mail","e-mail","メール","이메일"],"Conditions":["条件","條件","Bedingungen","Conditions","条件","조건"],"all":["且","且","alle","toutes","すべて","모두"],"any":["或","或","eine","au moins une","いずれか","하나라도"],"every condition must match":["所有条件都满足才算命中（且）","所有條件都滿足才算命中（且）","alle Bedingungen müssen zutreffen","toutes les conditions doivent correspondre","すべての条件に一致する必要あり","모든 조건이 일치해야 함"],"any condition matches":["任一条件满足就算命中（或）","任一條件滿足就算命中（或）","eine Bedingung reicht","une seule condition suffit","いずれかの条件に一致すればよい","하나만 일치해도 됨"]};
// @@/UIL10N@@

/* translate the replica's visible labels through the app's own dictionary */
function tUI(s){const r=UIL10N[s];if(r)return r[LK[LANG]];const x=UIL10N_X[s];return x?x[LANG]:null;}
function localizeDom(root){
  if(!root||LANG==="en")return;
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;
  while(n=w.nextNode()){
    const raw=n.nodeValue,k=raw.trim();if(!k)continue;
    const p=n.parentElement;
    if(p&&p.dataset.en===undefined)p.dataset.en=k;
    const hit=tUI(k);
    if(hit)n.nodeValue=raw.replace(k,hit);
  }
  root.querySelectorAll("[title],[placeholder],[aria-label]").forEach(el=>{
    for(const a of["title","placeholder","aria-label"]){
      const v=el.getAttribute(a);if(!v)continue;
      const id="en"+a;if(el.dataset[id]===undefined)el.dataset[id]=v;
      let hit=tUI(v);
      if(hit==null){const i=v.search(/\s{2,}/);if(i>0){const h=tUI(v.slice(0,i));if(h!=null)hit=h+v.slice(i);}}
      if(hit!=null&&hit!==v)el.setAttribute(a,hit);
    }
  });
}


const P={
 left:"M19 12H5M12 19l-7-7 7-7",right:"M5 12h14M12 5l7 7-7 7",up:"M12 19V5M5 12l7-7 7 7",
 rotate:"M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5",
 eye:"M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
 eyeoff:"M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20",
 undo:"M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",redo:"M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
 copy:"M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2",
 replace:"M14 4a2 2 0 0 1 2-2M16 10a2 2 0 0 1-2-2M20 2a2 2 0 0 1 2 2M22 8a2 2 0 0 1-2 2M3 7l3 3 3-3M6 10V5a3 3 0 0 1 3-3h1M4 14h6v6H4z",
 inbox:"M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
 del:"M10 5a2 2 0 0 0-1.34.52l-6.33 5.74a1 1 0 0 0 0 1.48l6.33 5.74A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zM12 9l6 6M18 9l-6 6",
 filetext:"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8",
 ext:"M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",check:"M20 6 9 17l-5-5",
 folder:"M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z",
 network:"M16 16h6v6h-6zM2 16h6v6H2zM9 2h6v6H9zM5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3M12 12V8",
 help:"M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01",
 layout:"M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z",
 globe:"M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
 pie:"M21.21 15.89A10 10 0 1 1 8 2.83M22 12A10 10 0 0 0 12 2v10z",
 term:"M7 11l2-2-2-2M11 13h4M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
 book:"M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z",
 splitR:"M3 3h18v18H3zM12 3v18",splitD:"M3 3h18v18H3zM3 12h18",plus:"M12 5v14M5 12h14",x:"M18 6 6 18M6 6l12 12",minus:"M5 12h14",square:"M6 6h12v12H6z",
 sun:"M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41",
 sliders:"M20 7h-9M14 17H5M17 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM7 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
 panelL:"M3 3h18v18H3zM9 3v18",panelR:"M3 3h18v18H3zM15 3v18",
 watch:"M10 2h4M12 14l3-3M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z",
 pin:"M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
 chr:"M9 18l6-6-6-6",chd:"M6 9l6 6 6-6",chu:"M18 15l-6-6-6 6",
 search:"M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
 hdd:"M22 12H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11zM6 16h.01M10 16h.01",
 server:"M2 2h20v8H2zM2 14h20v8H2zM6 6h.01M6 18h.01",
 trash:"M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6",
 pencil:"M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z",
 cut:"M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12",
 clip:"M9 2h6v4H9zM9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3",
 info:"M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",more:"M5 12h.01M12 12h.01M19 12h.01",
 kbd:"M2 6h20v12H2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10",
 zap:"M13 2 3 14h9l-1 8 10-12h-9l1-8z",shield:"M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
 archive:"M3 3h18v5H3zM5 8v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4",
 lang:"M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6",
 link:"M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
 recycle:"M7 19H4.8a1.8 1.8 0 0 1-1.6-2.7L7 9.5M11 19h8.2a1.8 1.8 0 0 0 1.6-2.7l-1.2-2.1M14 16l-3 3 3 3M8.3 13.6 7 9.5l-4.2 1M9.3 5.6l1.2-2.1a1.8 1.8 0 0 1 3.1 0l4 6.6M17 6l1.6 3.7-4.3 1",
 move:"M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20",
 menu:"M3 6h18M3 12h18M3 18h18",layers:"M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
 refresh:"M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5",
 target:"M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
 palette:"M12 22a10 10 0 1 1 10-10c0 2.5-2 3-3.5 3H16a2 2 0 0 0-1.5 3.3A2 2 0 0 1 12 22zM7.5 10.5h.01M10.5 7h.01M15 7.5h.01",
 down:"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
 monitor:"M2 4h20v13H2zM8 21h8M12 17v4",home:"M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
 image:"M3 3h18v18H3zM9 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2M21 15l-5-5L5 21",music:"M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0M21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
};
Object.assign(P,{
 moon:"M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z",grid:"M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",list:"M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
 tree:"M3 3h6v6H3zM15 15h6v6h-6zM6 9v6a2 2 0 0 0 2 2h7",folderplus:"M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2ZM12 10v6M9 13h6",
 sortl:"M3 6h18M6 12h12M10 18h4",filter:"M22 3H2l8 9.46V19l4 2v-8.54z",scaneye:"M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12s2-4 5-4 5 4 5 4-2 4-5 4-5-4-5-4zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2",
 desk:"M2 4h20v13H2zM8 21h8M12 17v4",doc:"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8",
 paneL:"M3 3h18v18H3zM9 3v18M5 12h2",paneR:"M3 3h18v18H3zM15 3v18M17 12h2",paneU:"M3 3h18v18H3zM3 9h18M12 5v2",paneD:"M3 3h18v18H3zM3 15h18M12 17v2",
 eq:"M5 9h14M5 15h14",send:"M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z",panelB:"M3 3h18v18H3zM3 15h18",cols:"M3 3h18v18H3zM9 3v18M15 3v18",
 okc:"M22 11.08V12a10 10 0 1 1-5.93-9.14M22 4 12 14.01l-3-3",errc:"M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM15 9l-6 6M9 9l6 6",
 alert:"M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01",
});
const ic=(n,c="")=>`<svg class="i ${c}" viewBox="0 0 24 24"><path d="${P[n]}"/></svg>`;
const icp=n=>`<svg viewBox="0 0 24 24"><path d="${P[n]}"/></svg>`;

const KB=1024,MB=KB*1024,GB=MB*1024;
let _d=0; const dt=(base)=>{const d=new Date(Date.UTC(2026,8,base[0],base[1],base[2]));return d.toISOString().slice(0,16).replace("T"," ");};
const F=(n,s,d,x={})=>({n,s,m:d||"2026-09-18 17:39",...x});
const D=(n,kids=[],d,x={})=>({n,dir:true,kids,m:d||"2026-09-18 17:39",...x});
const MD_CHANGELOG=["# Changelog","","## 2.3.0 — 2026-09-26","- Dark mode for the canvas","- Faster PNG export","- New keyboard shortcuts","","## 2.2.1","- Fix crash on empty projects","- Smaller bundle size","","## 2.2.0","- Plugin API (beta)"];
const ART={aurora:"linear-gradient(170deg,#0b1d3a 0%,#1c4e6b 35%,#4fd1a5 60%,#0b1d3a 100%)",forest:"linear-gradient(180deg,#0b132b,#1c2541 50%,#3a506b 80%,#5bc0be)",sketch:"radial-gradient(circle at 50% 40%,#fff8e7,#e9dcc0 60%,#c9b48f)",meadow:"linear-gradient(140deg,#a8e6cf,#3d8b6e 60%,#1e3d2f)",shot:"linear-gradient(160deg,#ffcf8a,#ff8d6b 38%,#6c5ce7 72%,#2d3436)"};
const FS0=()=>({
 drives:{
  "C:":{n:"C:",dir:true,label:"System",used:212.4,total:476.9,kids:[
    D("Program Files",[D("OwlCommander",[F("OwlCommander.exe",21.8*MB,"2026-09-26 21:27"),D("Data",[F("app-settings.json",23*KB),F("session.json",474)])]),D("Mozilla Firefox",[],null,{s:240*MB}),D("Windows Terminal",[],null,{s:52*MB})]),
    D("Users",[D("alex",[
      D("Desktop",[F("todo.md",2*KB,"2026-10-06 09:12",{md:["# Today","","- [x] Water the plants","- [ ] Send the invoice","- [ ] Try the OwlCommander themes"]}),F("screenshot-2026-10-05.png",612*KB,"2026-10-05 22:01",{art:ART.shot})]),
      D("Documents",[F("Getting Started.pdf",38*KB,"2026-09-26 10:00",{pdf:2}),D("Recipes",[F("midnight-ramen.md",3*KB,null,{md:["# Midnight ramen","","1. Boil water","2. Add noodles","3. Stay up late"]})]),F("lease-agreement.pdf",188*KB,"2026-08-14 10:20",{pdf:6,ct:["Residential Lease Agreement","Article 1 — Premises: the apartment at 42 Cedar Street","Article 4 — Rent: monthly rent due on the first day","Article 9 — One parking space is included","Signed by both parties in August"]}),F("meeting-notes.docx",56*KB,"2026-10-01 15:40",{ct:["Weekly sync notes","Action item: book the venue for the launch event","Budget review moved to Friday","Office rent invoice approved"]}),F("notes.txt",4*KB,null,{md:["Call the dentist on Friday.","Book train tickets."]})]),
      D("Downloads",[F("aurora-lake.jpg",3.4*MB,"2026-09-29 09:15",{art:ART.aurora}),F("OwlCommander-0.1.0-windows-x64-portable.zip",8.7*MB,"2026-10-08 13:44",{zip:true,kids:[F("OwlCommander.exe",22.0*MB),F("portable.flag",0),F("README.txt",9*KB,null,{md:["OwlCommander","","Unzip anywhere and run OwlCommander.exe."]})]}),F("font-pack.zip",34*MB,"2026-09-12 18:02",{zip:true,kids:[F("Inter.ttf",800*KB),F("JetBrainsMono.ttf",270*KB)]}),F("travel-itinerary.pdf",420*KB,"2026-09-30 08:12",{pdf:4,ct:["Travel itinerary — Kyoto","Day 1: arrival, hotel check-in","Day 2: Fushimi Inari shrine","Day 3: day trip to Nara"]})]),
      D("Pictures",[F("IMG_4021.jpg",2.8*MB,"2026-10-02 14:03",{art:ART.forest}),F("IMG_4022.jpg",3.0*MB,"2026-10-02 14:05",{art:ART.aurora}),F("IMG_4023.jpg",2.6*MB,"2026-10-02 14:09",{art:ART.forest}),F("aurora-lake.jpg",3.4*MB,"2026-09-28 17:36",{art:ART.aurora}),F("night-forest.jpg",3.1*MB,"2026-09-21 23:10",{art:ART.forest}),F("owl-sketch.png",880*KB,"2026-09-12 10:02",{art:ART.sketch}),F("IMG_2041.JPG",4.2*MB,"2026-08-30 14:20",{art:ART.meadow})]),
      D("Music",[F("lofi-owl.mp3",6.2*MB,"2026-09-02 01:12",{wave:1})])])]),
    D("Windows",[D("System32",[],null,{s:6.2*GB}),D("Fonts",[],null,{s:740*MB})])]},
  "D:":{n:"D:",dir:true,label:"Work",used:318.0,total:931.5,kids:[
    D("Projects",[
      D("moonlight-app",[D(".git",[],"2026-09-20 21:40",{s:24.6*MB}),D(".github",[],null,{s:12*KB}),D("assets",[F("logo.svg",4*KB),F("splash.png",220*KB,null,{art:ART.aurora})],"2026-09-06 20:09",{s:3.2*MB}),D("dist",[],"2026-09-19 13:32",{s:8.4*MB}),D("docs",[F("guide.md",12*KB,null,{md:["# Guide","","Draw with the mouse,","export with Ctrl+E."]})],"2026-09-19 00:10"),D("node_modules",[D("react",[],null,{s:4.1*MB}),D("vite",[],null,{s:61*MB}),D("vitest",[],null,{s:38*MB})],"2026-09-18 18:45",{s:79*MB}),D("public",[],null,{s:1.1*MB}),D("src",[F("main.ts",4*KB),F("canvas.ts",11*KB),F("theme.ts",2*KB)],"2026-09-30 17:14"),
        F(".gitignore",554),F(".prettierrc",120,"2026-09-04 15:32"),F("build.log",145,"2026-09-13 17:14"),F("CHANGELOG.md",76*KB,null,{md:MD_CHANGELOG}),F("CONTRIBUTING.md",4*KB),F("eslint.config.js",1*KB,"2026-09-20 21:46"),F("index.html",3*KB,"2026-09-18 19:16"),F("LICENSE",1*KB),F("package-lock.json",239*KB,"2026-09-18 18:37"),F("package.json",2*KB,"2026-09-18 18:34"),F("README.md",4*KB,null,{md:["# moonlight-app","","A tiny drawing app for night owls.","","## Run","  npm install","  npm run dev"]}),F("tsconfig.json",640),F("vite.config.ts",1*KB,"2026-09-19 00:00")],"2026-09-18 17:39"),
      D("owl-notes",[D("journal",[F("2026-10-01.md",2*KB),F("2026-10-02.md",3*KB)]),F("ideas.md",3*KB,null,{md:["# Ideas","","- A plant that waters itself","- Night-sky wallpaper generator"]}),F("inbox.md",1*KB),F("reading-list.md",1*KB)]),
      D("pixel-garden",[D("src",[F("main.rs",9*KB)]),F("Cargo.toml",1.4*KB),F("README.md",2.1*KB)])]),
    D("Notes",[F("meeting-2026-10-02.md",3*KB),F("roadmap.md",5*KB)]),
    D("Tools",[D("tailcat",[],null,{s:18*MB})])]},
  "E:":{n:"E:",dir:true,label:"Media",used:640.2,total:1863.0,kids:[
    D("Music",[D("Albums",[],"2026-09-29 11:32",{s:42*GB}),
      D("Sample Packs",[D("Analog Dreams",[],"2026-09-25 18:47",{s:1.2*GB}),D("Lo-Fi Drums",[],"2026-09-25 18:47",{s:640*MB}),D("Night Owl Synths",[],"2026-09-25 18:47",{s:2.4*GB}),D("Tape Echoes",[],"2026-09-30 17:38",{s:880*MB}),D("Vocal Chops",[],"2026-09-28 17:36",{s:210*MB}),D("Whispering Pads",[],"2026-09-28 20:10",{s:1.6*GB}),
        F("Getting Started.pdf",38*KB,"2026-09-25 18:47",{pdf:2}),F("Night Owl Synths - Manual.pdf",1.6*MB,"2026-09-25 18:47",{pdf:12}),
        F("Night Owl Synths.zip",412*MB,"2026-09-25 18:44",{zip:true,kids:[D("Bass",[F("Sub Growl.preset",14*KB),F("Rubber Pluck.preset",12*KB)]),D("Keys",[F("Glass Rhodes.preset",16*KB)]),D("Pads",[F("Night Flight.preset",18*KB),F("Moon Choir.preset",21*KB)]),F("readme.txt",3*KB,null,{md:["Night Owl Synths","","Copy the .preset files into","your synth's presets folder."]})]})],"2026-09-30 17:30"),
      D("Projects",[],"2026-09-03 19:36",{s:18*GB}),D("Stems",[],"2026-09-25 14:50",{s:9.6*GB})],"2026-09-25 18:47"),
    D("Photos",[D("2025",[],null,{s:61*GB}),D("2026",[],null,{s:38*GB})])]}},
 remote:{"nas.local":D("nas.local",[D("volume1",[D("music",[D("Albums",[],"2026-09-20 08:00",{s:38.2*GB}),D("Stems",[],"2026-09-18 22:10",{s:9.6*GB}),F("mixdown-v3.wav",412*MB,"2026-09-30 23:58",{wave:1}),F("mixdown-v2.wav",409*MB,"2026-09-28 01:12",{wave:1}),F("notes.txt",2*KB,"2026-09-28 01:20",{md:["mix notes","","- more air on the pad","- sidechain the bass"]})]),D("photos"),D("backup")])])},
 recycle:[F("holiday-2024.zip",89*MB,"2026-10-03 15:22",{from:"C:\\Users\\alex\\Downloads"}),F("old-resume.docx",46*KB,"2026-10-06 10:11",{from:"C:\\Users\\alex\\Documents"})],
});
const FONTS={cjk:["Microsoft YaHei UI","Yu Gothic UI","Malgun Gothic"],latin:["Segoe UI Variable","Segoe UI","Inter"],mono:["Cascadia Mono","Consolas","JetBrains Mono"]};
const extOf=n=>{const i=n.lastIndexOf(".");return i>0?n.slice(i+1).toLowerCase():"";};
function fmtSize(b){
  if(b<KB) return `${b} B`; if(b<MB) return `${Math.round(b/KB)} KB`;
  if(b<GB) return `${(b/MB).toFixed(1).replace(/\.0$/,"")} MB`;
  return `${(b/GB).toFixed(1)} GB`;
}
function treeSize(n){return n.zip?n.s:n.dir?(n.kids||[]).reduce((a,k)=>a+treeSize(k),n.s||0):n.s||0;}

/* file icons per spec: folder filled with a --folder-dk seam; files = --file-bg page + --ext-* band */
const EXT_CAT={md:"doc",txt:"doc",log:"doc",json:"data",toml:"data",lock:"data",prettierrc:"data",gitignore:"data",html:"code",ts:"code",js:"code",rs:"code",exe:"code",pdf:"pdf",png:"image",jpg:"image",jpeg:"image",svg:"image",zip:"archive",mp3:"audio",wav:"audio",flac:"audio",preset:"audio"};
const FOLDER_PATH="M1.5 4a1 1 0 0 1 1-1h3.4l1.5 1.5h6.1a1 1 0 0 1 1 1V12.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z";
function fileIcon(n){
  if(!n) return "";
  if(n.dir) return `<svg class="fic" viewBox="0 0 16 16"><path d="${FOLDER_PATH}" fill="var(--o-folder)"/><path d="M1.5 6.2h13" stroke="var(--o-folder-dk)" stroke-width="1"/></svg>`;
  const cat=n.zip?"archive":(EXT_CAT[extOf(n.n)||n.n.replace(/^\./,"")]||"other");
  return `<svg class="fic" viewBox="0 0 16 16"><path d="M3.5 1.5h6l3 3v10h-9z" fill="var(--o-file-bg)" stroke="var(--o-file-bd)"/><path d="M9.5 1.5v3h3" fill="none" stroke="var(--o-file-bd)"/><rect x="2" y="9.5" width="8" height="4" rx="1" fill="var(--o-ext-${cat})"/>${n.zip?'<path d="M6 2v1.4M6 4.4v1.4M6 6.8v1.4" stroke="var(--o-file-bd)" stroke-width="1"/>':""}</svg>`;
}



/* ---- themes: same families + derivation rules as docs/mocks/owlcommander-redesign.html ---- */
const hex2rgb=h=>{h=h.replace("#","");if(h.length===3)h=[...h].map(c=>c+c).join("");return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16));};
const rgb2hex=(r,g,b)=>"#"+[r,g,b].map(v=>Math.round(Math.max(0,Math.min(255,v))).toString(16).padStart(2,"0")).join("");
const mix=(a,b,t)=>{const A=hex2rgb(a.slice(0,7)),B=hex2rgb(b.slice(0,7));return rgb2hex(...A.map((v,i)=>v+(B[i]-v)*t));};
const alpha=(h,a)=>h.slice(0,7)+Math.round(a*255).toString(16).padStart(2,"0");
const lum=h=>{const c=hex2rgb(h.slice(0,7)).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*c[0]+.7152*c[1]+.0722*c[2];};
const contrast=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
const SEEDS=["bg","surface","chrome","text","accent","folder"];
const MODE_DEF={
 light:{danger:"#d63a3a",ok:"#1f9d55",warn:"#c98a04","ext-doc":"#4b7bec","ext-data":"#d99a00","ext-code":"#3178c6","ext-pdf":"#d93025","ext-image":"#16a085","ext-archive":"#8e6e53","ext-audio":"#8e44ad","ext-other":"#a0a0a8","close-hover":"#c42b1c",m:"#e8590c",
  "shadow-1":"0 1px 2px rgba(0,0,0,.06),0 2px 6px rgba(0,0,0,.06)","shadow-2":"0 4px 12px rgba(0,0,0,.10),0 1px 3px rgba(0,0,0,.08)","shadow-3":"0 16px 48px rgba(0,0,0,.18),0 4px 12px rgba(0,0,0,.10)"},
 dark:{danger:"#ff6b6b",ok:"#4fd18b",warn:"#f0b43c","ext-doc":"#7aa2ff","ext-data":"#f5c242","ext-code":"#5a9cf0","ext-pdf":"#ff6b5e","ext-image":"#3fd0a8","ext-archive":"#c49a77","ext-audio":"#b57be0","ext-other":"#8a8a96","close-hover":"#c42b1c",m:"#ff8a3d",
  "shadow-1":"0 1px 2px rgba(0,0,0,.4)","shadow-2":"0 6px 16px rgba(0,0,0,.45)","shadow-3":"0 20px 56px rgba(0,0,0,.6)"},
};
function derive(s,mode){
  const L=mode==="light",d=MODE_DEF[mode],t={...d};
  for(const k of ["danger","ok","warn"]) if(s[k]) t[k]=s[k];
  Object.assign(t,{bg:s.bg,surface:s.surface,chrome:s.chrome,text:s.text,accent:s.accent,folder:s.folder});
  t.toolbar=s.surface;
  t.raised=L?s.bg:mix(s.surface,s.text,.04);
  t.border=mix(s.surface,s.text,L?.10:.12);
  t["border-strong"]=mix(s.surface,s.text,L?.18:.20);
  t.muted=mix(s.bg,s.text,L?.62:.64);
  t.faint=mix(s.bg,s.text,L?.42:.40);
  const darkFg=mix(s.accent,"#000000",.82);
  t["accent-fg"]=contrast(darkFg,s.accent)>contrast("#ffffff",s.accent)?darkFg:"#ffffff";
  t["accent-soft"]=alpha(s.accent,L?.12:.16);
  t.sel=L?mix(s.bg,s.accent,.16):alpha(s.accent,.26);
  t["sel-inactive"]=L?mix(s.bg,s.text,.07):alpha(s.text,.08);
  t.hover=alpha(s.text,L?.055:.06);
  t.press=alpha(s.text,L?.10:.11);
  t.scrim=L?alpha(mix(s.text,"#000000",.3),.28):alpha("#000000",.45);
  t["danger-soft"]=alpha(t.danger,.11); t["ok-soft"]=alpha(t.ok,.12); t["warn-soft"]=alpha(t.warn,.12);
  t["folder-dk"]=mix(s.folder,"#000000",.14);
  t["file-bg"]=L?s.bg:mix(s.bg,s.text,.07);
  t["file-bd"]=mix(s.bg,s.text,L?.38:.42);
  t["tooltip-bg"]=L?mix(s.text,"#000000",.1):mix(s.text,s.bg,.04);
  t["tooltip-fg"]=L?mix(s.bg,"#ffffff",.5):s.bg;
  t.page=L?mix(s.chrome,s.bg,.45):mix(s.bg,"#000000",.4);
  t["page-card"]=L?mix(s.bg,"#ffffff",.6):mix(s.bg,s.surface,.5);
  return t;
}

/* --- families: light + dark for each --- */
const FAMILIES=[
 {id:"pure",name:"Pure Original",tag:"Neutral greys with a cobalt accent. The current default.",
  light:{bg:"#ffffff",surface:"#f7f7f9",chrome:"#ececf0",text:"#1c1c22",accent:"#2f6bff",folder:"#f2b84b",
   over:{border:"#e2e2e8","border-strong":"#cfcfd8",muted:"#6a6a77",faint:"#9a9aa6",hover:"#1414280e",press:"#1414281a","accent-fg":"#ffffff","accent-soft":"#2f6bff1f",sel:"#dce7ff","sel-inactive":"#ebebf0","danger-soft":"#d63a3a1a","ok-soft":"#1f9d551f","warn-soft":"#c98a041f","folder-dk":"#d99a24","file-bg":"#ffffff","file-bd":"#a9a9b4",scrim:"#12121a47",page:"#f2f2f5","page-card":"#ffffff",raised:"#ffffff","tooltip-bg":"#1f1f25","tooltip-fg":"#f2f2f6"}},
  dark:{bg:"#1b1b20",surface:"#202026",chrome:"#141418",text:"#e8e8ee",accent:"#7896ff",folder:"#d9a441",
   over:{raised:"#26262d",hover:"#ffffff0f",press:"#ffffff1c",border:"#2f2f37","border-strong":"#3d3d47",muted:"#9b9ba8",faint:"#6d6d79","accent-fg":"#0e1330","accent-soft":"#7896ff29",sel:"#7896ff42","sel-inactive":"#ffffff14","danger-soft":"#ff6b6b21","ok-soft":"#4fd18b21","warn-soft":"#f0b43c24","folder-dk":"#b5832a","file-bg":"#2a2a31","file-bd":"#6d6d79",scrim:"#00000073",page:"#0f0f12","page-card":"#17171b","tooltip-bg":"#f2f2f6","tooltip-fg":"#1c1c22"}}},
 {id:"forest",name:"Forest Green",tag:"Moss, pine and bark. Calm for long sessions.",
  light:{bg:"#fbfdfa",surface:"#f1f6ef",chrome:"#e2ebdf",text:"#18261c",accent:"#2e8b57",folder:"#d9a648"},
  dark:{bg:"#121a15",surface:"#17221b",chrome:"#0d130f",text:"#dde9e0",accent:"#5fcf8f",folder:"#c99f4f"}},
 {id:"ocean",name:"Ocean Blue",tag:"Deep sea and open sky.",
  light:{bg:"#fafcff",surface:"#eef5fc",chrome:"#dce8f5",text:"#0f2238",accent:"#0b78d0",folder:"#f0b44c"},
  dark:{bg:"#0c1622",surface:"#111e2d",chrome:"#08101a",text:"#d8e6f4",accent:"#4db2ff",folder:"#d6a64a"}},
 {id:"pink",name:"Lovely Pink",tag:"Rose, blush and berry.",
  light:{bg:"#fffafc",surface:"#fdf1f6",chrome:"#f7e0ea",text:"#3b1a2b",accent:"#e04680",folder:"#f4b562",danger:"#c8322f"},
  dark:{bg:"#1e1319",surface:"#26171f",chrome:"#160d12",text:"#f6e3ec",accent:"#ff7eab",folder:"#e2a65c",danger:"#ff6a5c"}},
 {id:"orange",name:"Fresh Orange",tag:"Citrus and sunshine. Energetic and warm.",
  light:{bg:"#fffcf8",surface:"#fff4e9",chrome:"#fde5cf",text:"#2f1d0e",accent:"#f26b0f",folder:"#f6b23e",warn:"#a86d00"},
  dark:{bg:"#1c150f",surface:"#241b13",chrome:"#140f0a",text:"#f7e8d9",accent:"#ff9545",folder:"#e3a148",warn:"#ffd166"}},
 {id:"lavender",name:"Lavender Dream",tag:"A soft violet twilight.",
  light:{bg:"#fcfbff",surface:"#f4f1fd",chrome:"#e6e1f8",text:"#241c3d",accent:"#7b5cf0",folder:"#f0b65a"},
  dark:{bg:"#16131f",surface:"#1c1828",chrome:"#100e17",text:"#e9e4f8",accent:"#a995ff",folder:"#d4a85a"}},
 {id:"mint",name:"Mint Breeze",tag:"Fresh teal and seafoam.",
  light:{bg:"#f9fefd",surface:"#eef9f6",chrome:"#dcf1ec",text:"#10302a",accent:"#0e9f8c",folder:"#f2b54e"},
  dark:{bg:"#0e1a18",surface:"#12221f",chrome:"#0a1312",text:"#d9f0eb",accent:"#3fdcc4",folder:"#d7a64e"}},
 {id:"nord",name:"Nordic Frost",tag:"Arctic, calm and cool. Nord-inspired.",
  light:{bg:"#f8fafc",surface:"#eef2f6",chrome:"#e0e6ee",text:"#2e3440",accent:"#5e81ac",folder:"#e5c07b"},
  dark:{bg:"#2e3440",surface:"#343b48",chrome:"#262b35",text:"#eceff4",accent:"#88c0d0",folder:"#ebcb8b"}},
 {id:"paper",name:"Warm Paper",tag:"Ink on paper. Carries on the Kami themes.",
  light:{bg:"#fffdf8",surface:"#faf6ee",chrome:"#f0ebe0",text:"#2b2620",accent:"#b5562b",folder:"#d9a441"},
  dark:{bg:"#1d1a16",surface:"#24201b",chrome:"#16130f",text:"#ece3d4",accent:"#e38b5b",folder:"#c9974a"}},
 {id:"graphite",name:"Midnight Graphite",tag:"Monochrome with zero distraction.",
  light:{bg:"#ffffff",surface:"#f5f5f5",chrome:"#e9e9e9",text:"#111111",accent:"#1f1f1f",folder:"#9a9a9a"},
  dark:{bg:"#111111",surface:"#171717",chrome:"#0a0a0a",text:"#ededed",accent:"#f0f0f0",folder:"#6f6f6f"}},
];
const famById=id=>FAMILIES.find(f=>f.id===id)||FAMILIES[0];
function resolveTheme(id){const [f,m]=id.split(":"),s=famById(f)[m];return {...derive(s,m),...(s.over||{})};}
const themeName=id=>{const [f,m]=id.split(":");return famById(f).name+(m==="dark"?" · Dark":" · Light");};
/* redesign tokens → the replica's real chrome variables */
function appVars(v,mode){const L=mode==="light";return {
 "--tb":v.chrome,"--track":mix(v.chrome,v.text,L?.04:.07),"--tab-on":v.bg,"--tab-idle":v.muted,"--tbb":v.border,
 "--toolbar":v.surface,"--ibh":v.press,"--st":v.chrome,"--st-on":v.bg,"--st-ul":v.accent,
 "--crumb":v.bg,"--crh":v.hover,"--hd":v.surface,"--hdf":v.muted,"--bg":v.bg,"--zebra":mix(v.bg,v.surface,.55),
 "--hover":v.hover,"--sel":v.sel,"--selb":v.accent,"--seli":v["sel-inactive"],"--split":v.border,"--fg":v.text,"--muted":v.muted,"--faint":v.faint,"--border":v.border,
 "--status":v.chrome,"--menu":v.raised,"--menuh":v.hover,"--pv":v.surface,"--pri":v.accent,"--prif":v["accent-fg"],
 "--danger":v.danger,"--ok":v.ok,"--warn":v.warn,"--mb":v.accent,"--gb":v.danger,"--scrim":v.scrim,
 "--shadow":v["shadow-3"]+",0 0 0 1px "+v.border,"--folder":v.folder,"--folder-dk":v["folder-dk"]};}
/* the owl wears the theme: accent plumage; white eyes by day, glowing eyes by night */
function owlColors(v,mode){
  if(mode==="light") return {body:v.accent,wing:mix(v.accent,"#000000",.14),eye:"#ffffff",pupil:v.text,beak:mix(v.folder,"#ff9f3d",.5)};
  return {body:mix(v.accent,v.text,.12),wing:mix(v.accent,"#000000",.18),eye:mix(v.accent,"#fffbe8",.8),pupil:v.bg,beak:mix(v.folder,"#ff9f3d",.5)};
}


const DEFAULT_TABS=()=>[
  {title:"Home",pin:true,tint:null,panes:[pane("C:\\Users\\alex")],ap:0},
  {title:"Projects",tint:"#e5484d",panes:[pane("D:\\Projects\\moonlight-app","CHANGELOG.md"),pane("D:\\Projects\\owl-notes")],ap:0},
  {title:"Music",tint:"#12a594",panes:[pane("D:\\Projects\\moonlight-app","CHANGELOG.md"),pane("E:\\Music\\Sample Packs","Night Owl Synths - Manual.pdf")],ap:0},
];
function pane(path,sel){return {path,hist:[path],hi:0,sel:new Set(sel?[sel]:[]),cur:sel||null,anchor:sel||null,sort:"name",asc:true,scroll:0};}

const ZOOM_OK=typeof CSS!=="undefined"&&CSS.supports&&CSS.supports("zoom","0.5");
/* =====================================================================
   MENUS — labels and order taken from the current app source
   (main.rs: tb-create-more, tb_organize_menu, sort-menu, layout, pane More;
   app_settings.rs: default context-menu scheme).
   ===================================================================== */
/* Context menu on a file/folder (the app's default scheme; Settings › Menus edits it). */
const CTX_ITEMS=n=>[
  ["ext","Open","Enter","open",0,1],["term","Open with","","openwith"],null,
  ["cut","Cut","Ctrl+X","cut"],["copy","Copy","Ctrl+C","copy"],["clip","Paste","Ctrl+V","paste","noclip"],null,
  ["trash","Delete","Del","delete"],["pencil","Rename","F2","rename"],["archive","Compress","","compress"],["archive","Extract","","extract"],null,
  ["folderplus","New folder","","newdir"],["rotate","Refresh","","refresh"],["info","Properties","","props"],["more","Open system menu…","","winmenu"],null,
  ["send","Send to Places","","sendplaces"],["send","Send to Apps","","sendapps"],null,
  ["paneL","Add pane to the left","","addl",n>=6],["paneR","Add pane to the right","","addr",n>=6],["paneU","Add pane above","","addu",n>=6],["paneD","Add pane below","","addb",n>=6],["x","Close pane","","closep",n<2],["eq","Equalize panes","","eq"]];
const MENUS={};   /* built live in HelpApp.menuItems() so checkmarks and disabled states are current */
const PAL=[["New tab","tabnew","Ctrl+T"],["Close tab","tabclose","Ctrl+W"],["Parent directory","up","Backspace"],["Refresh","refresh",""],["Select all","selall","Ctrl+A"],["Clear selection","clearsel","Esc"],["Copy","copy","Ctrl+C"],["Cut","cut","Ctrl+X"],["Paste","paste","Ctrl+V"],["Delete (Recycle Bin)","delete","Delete"],["Rename","rename","F2"],["Bulk rename","bulkr",""],["New folder","newdir",""],["New file","newfile",""],["Toggle hidden files","hidden",""],["Filter this folder","filter","Ctrl+Shift+F"],["Add pane to the right","addr",""],["Add pane below","addb",""],["Toggle preview dock","preview",""],["Find files","search","Ctrl+F"],["Quick jump","spotter","Ctrl+Shift+O"],["Go to Downloads","gdl","g d"],["Go to Desktop","gdesk","g D"],["Remote / SFTP","remote",""],["Disk usage","scan",""],["Quick look","ql","Ctrl+Shift+P"],["Keymap","keymap",""],["Toggle light / dark","theme",""],["Create checksums","chk",""],["Verify checksums","chkv",""],["Split file","split",""],["Combine files","combine",""],["Compare contents","cmp",""],["Synchronize directories","sync",""]];

class OwlApp{
  /* Lays out at real pixel size; shrinks via CSS zoom (crisp text) only when the column is narrower than minW. */
  constructor(host,{minW=1180,ratio=.56,maxH=null,theme="pure:light"}={}){
    this.minW=minW;this.ratio=ratio;this.maxH=maxH;this.W=minW;this.H=Math.round(minW*ratio);this.host=host;this.timers=[];this.ready=false;
    host.innerHTML=`<div class="mock-scale"><div class="ow" tabindex="0" data-theme="light"></div><div class="mcur"><svg viewBox="0 0 24 24"><path d="M4 2.5 19 10l-6.6 1.9L9.3 18.6z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg></div></div>`;
    this.scaleEl=host.firstChild;this.root=this.scaleEl.firstChild;this.curEl=this.scaleEl.lastChild;
    this.theme=theme; this.paintTheme(); this.reset(true);
    let rq=0; const refit=()=>{if(!rq)rq=requestAnimationFrame(()=>{rq=0;this.fit();});};
    new ResizeObserver(refit).observe(host); addEventListener("resize",refit); this.fit();
    this.bind(); this.ready=true; this.render();
  }
  fit(){
    const hw=this.host.clientWidth||this.minW, z=Math.min(1,hw/this.minW);
    const W=Math.round(hw/z); let H=Math.round(W*this.ratio);
    if(this.maxH) H=Math.max(460,Math.min(H,Math.round(this.maxH()/z)));
    this.s=z;
    if(ZOOM_OK) this.scaleEl.style.zoom=z; else this.scaleEl.style.transform=`scale(${z})`;
    const fz=this.fz||1;
    Object.assign(this.root.style,{width:Math.round(W/fz)+"px",height:Math.round(H/fz)+"px",zoom:fz!==1?String(fz):""});
    const hh=Math.round(H*z)+"px"; if(this.host.style.height!==hh) this.host.style.height=hh;
    if(W!==this._W0||H!==this._H0||fz!==this._fz0){this._W0=W;this._H0=H;this._fz0=fz;this.W=Math.round(W/fz);this.H=Math.round(H/fz);if(this.ready)this.render();}
  }
  reset(noRender){
    this.clear(); if(this.curEl) this.curEl.style.opacity=0;
    this.fs=FS0(); this.tabs=DEFAULT_TABS(); this.tab=2; this.leftOpen=true; this.side="places"; this.preview=false; this.bottom=false;
    this.showHidden=true; this.ovl=null; this.clip=null; this.tasks=[]; this.events=[]; this.msg=""; this.undo=[]; this.redo=[];
    this.sysTrash=[F("setup-old.exe",42*MB,"2026-09-30 12:40",{from:"C:\\Users\\alex\\Downloads"}),F("thumb-cache.db",1.2*MB,"2026-09-29 08:05",{from:"C:\\Users\\alex\\AppData\\Local\\Cache"})];
    this.ren=null; this.renTab=null; this.toast=null; this.setTab=0; this.acTab=0; this.fz=1;
    this.lastSearch=null; this._ss=null;
    /* sidebar: pinned folders live in colour groups (tint = group colour; the
       file list marks folders that are pinned); Quick Launch is the Apps tab */
    this.groups=[
      {id:"g1",name:"Work",color:"#2f80ed",open:true,items:[["Projects","D:\\Projects"],["owl-notes","D:\\Projects\\owl-notes"]]},
      {id:"g2",name:"Music",color:"#12a594",open:true,items:[["Sample Packs","E:\\Music\\Sample Packs"]]},
      {id:"g3",name:"Photos",color:"#e5484d",open:true,items:[["Pictures","C:\\Users\\alex\\Pictures"]]}];
    this.fgroups=[
      {id:"f1",name:"Docs",color:"#8e4ec6",open:true,items:[["CHANGELOG.md","D:\\Projects\\moonlight-app\\CHANGELOG.md"],["roadmap.md","D:\\Notes\\roadmap.md"]]},
      {id:"f2",name:"Paperwork",color:"#f76b15",open:true,items:[["lease-agreement.pdf","C:\\Users\\alex\\Documents\\lease-agreement.pdf"]]}];
    this.apps=[["VS Code","#2f80ed"],["Terminal","#1f1f1f"],["Notepad","#0ea5e9"],["Paint","#f59e0b"],["Figma","#a259ff"],["Audacity","#2a6df4"]];
    /* seeded so the sidebar shows the feature before the visitor searches;
       entries are query+mode+scope only — never result snapshots */
    this.savedSearches=[
      {q:"rent ext:pdf",mode:1,scope:{k:"all"}},
      {q:"ideas",mode:0,scope:{k:"folder",v:"D:\\Projects\\owl-notes"}},
    ];
    if(!noRender) this.render();
  }
  clear(){this.timers.forEach(clearTimeout);this.timers=[];}
  later(ms,fn){this.timers.push(setTimeout(fn,ms));}
  paintTheme(){const [,m]=this.theme.split(":"),v=resolveTheme(this.theme),st=this.root.style;this.root.dataset.theme=m;for(const k in v)st.setProperty("--o-"+k,v[k]);if(typeof paintPage==="function")paintPage(v,m);}
  setTheme(t){this.theme=t;this.paintTheme();try{localStorage.setItem("owlcommander.home.theme",t);}catch(_){}if(this.ready)this.render();}
  get T(){return this.tabs[this.tab];}
  get A(){return this.T.panes[this.T.ap];}
  log(text,icon="okc"){this.events.unshift({text,icon,time:new Date().toTimeString().slice(0,5)});this.events.length=Math.min(this.events.length,12);}
  /* ---- fs ---- */
  segs(path){return path.startsWith("sftp://")?path.slice(7).split("/").filter(Boolean):path.split("\\").filter(Boolean);}
  get(path){
    const sg=this.segs(path); let n=path.startsWith("sftp://")?this.fs.remote[sg[0]]:this.fs.drives[sg[0]];
    for(const s of sg.slice(1)){ if(!n) return null; n=(n.kids||[]).find(k=>k.n===s); }
    return n;
  }
  join(path,name){return path.startsWith("sftp://")?path.replace(/\/$/,"")+"/"+name:path+"\\"+name;}
  parentOf(path){const sg=this.segs(path);if(sg.length<=1)return null;return path.startsWith("sftp://")?"sftp://"+sg.slice(0,-1).join("/"):sg.slice(0,-1).join("\\");}
  items(p){
    const n=this.get(p.path); if(!n) return [];
    const f=(p.filter||"").toLowerCase();
    let k=(n.kids||[]).filter(x=>(this.showHidden||!x.n.startsWith("."))&&(!f||x.n.toLowerCase().includes(f)));
    const dir=x=>x.dir?0:1, cmp={name:(a,b)=>a.n.localeCompare(b.n,undefined,{numeric:true,sensitivity:"base"}),size:(a,b)=>(treeSize(a)-treeSize(b)),modified:(a,b)=>a.m.localeCompare(b.m)}[p.sort];
    return [...k].sort((a,b)=>dir(a)-dir(b)||cmp(a,b)*(p.asc?1:-1));
  }
  nav(p,path,{hist=true,sel=null}={}){
    if(!this.get(path)) return;
    if(hist&&path!==p.path){p.hist=p.hist.slice(0,p.hi+1);p.hist.push(path);p.hi=p.hist.length-1;}
    const prev=p.path; p.path=path; p.sel=new Set(); p.cur=null; p.scroll=0; p.filter=""; p.filterOn=false;
    const parentName=this.segs(prev).slice(-1)[0];
    if(sel){p.sel.add(sel);p.cur=sel;}
    else if(this.parentOf(prev)===path){p.sel.add(parentName);p.cur=parentName;}
    else {const f=this.items(p)[0]; if(f){p.cur=f.n;p.sel.add(f.n);}}
    p.anchor=p.cur;
    const T=this.tabs.find(t=>t.panes.includes(p)); if(T&&!T.pin&&!T.named&&T.panes[T.ap]===p) T.title=this.segs(path).slice(-1)[0]||path;
  }
  open(p,name){
    const n=this.get(this.join(p.path,name)); if(!n) return;
    if(n.dir||n.zip){this.nav(p,this.join(p.path,name)); this.msg=n.zip?`opened archive ${name} (read-only)`:"";}
    else this.ovl={k:"ql",path:this.join(p.path,name)};
    this.render();
  }
  say(m){this.msg=m;this.render();}

  /* =================== render =================== */
  saveSearch(o){
    const e={q:o.q.trim(),mode:o.mode||0,scope:{...(o.scope||{k:"all"})}};
    const key=s=>`${s.q}|${s.mode}|${s.scope.k}:${s.scope.v||""}`;
    this.savedSearches=this.savedSearches.filter(s=>key(s)!==key(e));
    this.savedSearches.unshift(e); if(this.savedSearches.length>8) this.savedSearches.length=8;
  }
  /* a closed/replaced search popup keeps its session (lastSearch) and files
     a lightweight history entry — query + mode + scope, no result snapshot */
  recordSearch(){
    const was=this._ss; this._ss=(this.ovl&&this.ovl.k==="search")?this.ovl:null;
    if(was&&was!==this._ss){
      this.lastSearch={q:was.q||"",mode:was.mode||0,scope:was.scope||{k:"all"},kind:was.kind||0,sort:was.sort||0};
      if((was.q||"").trim()) this.saveSearch(was);
    }
  }
  render(){
    this.recordSearch();
    const r=this.root, keepIn=r.querySelector(".sp-in input"), q=keepIn?keepIn.value:null;
    const keepF=r.querySelector("input[data-in=filter]"), fFocus=keepF&&document.activeElement===keepF;
    r.innerHTML=this.titlebar()+this.toolbar()+
      `<div class="wbody">${this.leftOpen?this.sidedock()+'<div class="vsplit"></div>':""}<div class="center">${this.panes()}${this.bottom?'<div class="hsplit"></div>'+this.bottomdock():""}</div>${this.preview?'<div class="vsplit"></div>'+this.previewDock():""}</div>`+
      this.status()+`<div class="layer">${this.overlay()}${this.toastHTML()}</div>`;
    const inp=r.querySelector(".sp-in input"); if(inp&&this.ovl){ if(q!==null) inp.value=q; inp.focus({preventScroll:true}); }
    const fi=r.querySelector("input[data-in=filter]"); if(fi&&(fFocus||this.A.filterFocus)){fi.focus({preventScroll:true});fi.setSelectionRange(fi.value.length,fi.value.length);this.A.filterFocus=false;}
    const ri=r.querySelector(".row input"); if(ri){ri.focus({preventScroll:true});const dot=ri.value.lastIndexOf(".");ri.setSelectionRange(0,dot>0?dot:ri.value.length);}
    const ti=r.querySelector(".tabin"); if(ti){ti.focus({preventScroll:true});ti.select();}
    r.querySelectorAll(".rows").forEach(el=>{const p=this.T.panes[+el.dataset.p];if(!p)return;const c=el.querySelector(".row.focus");
      if(c){const top=c.offsetTop,ch=c.offsetHeight,h=el.clientHeight;if(top<p.scroll)p.scroll=top;else if(top+ch>p.scroll+h)p.scroll=top+ch-h;}el.scrollTop=p.scroll;});
  }
  titlebar(){
    const tabs=this.tabs.map((t,i)=>{const on=i===this.tab;
      const nb=`<span class="nb" style="background:${t.tint||"var(--o-accent)"};color:${t.tint?"#fff":"var(--o-accent-fg)"}">${i<9?i+1:""}</span>`;
      if(t.pin) return `<div class="wtab pinned ${on?"active":""}" data-a="tab" data-i="${i}" title="${esc(t.title)}  Alt+${i+1}">${nb}${ic("pin","s14")}<span class="lbl">${esc(t.title)}</span></div>`;
      const label=this.renTab===i?`<input class="tabin" data-tabren="${i}" value="${esc(t.title)}"/>`:`<span class="lbl">${esc(t.title)}</span>`;
      return `<div class="wtab ${on?"active":""}" data-a="tab" data-i="${i}" title="Alt+${i+1}">${nb}${label}<span class="x" data-a="tabx" data-i="${i}">${ic("x","s12")}</span></div>`;}).join("");
    return `<div class="titlebar"><div class="wtabs">${tabs}</div><div class="tab-add" data-a="tabadd" title="New tab  Ctrl+T">${ic("plus","s14")}</div><div class="tb-drag"></div>
      <div class="tb-act"><div class="ib owlb" title="OwlCommander">${owlSVG()}</div><div class="ib" data-a="theme" title="Theme">${ic(this.theme.endsWith("dark")?"moon":"sun")}</div><div class="ib" data-a="settings" title="Settings">${ic("sliders")}</div></div>
      <div class="caps"><div>${ic("minus","s14")}</div><div>${ic("square","s12")}</div><div class="close">${ic("x","s14")}</div></div></div>`;
  }
  toolbar(){
    const p=this.A, B=(k,n,t,cls="")=>`<div class="tbtn ${cls}" data-a="tb" data-k="${k}" title="${t}">${ic(n)}</div>`, S='<div class="tdiv"></div>';
    return `<div class="toolbar">
      <div class="tgroup">${B("back","left","Back  Alt+←",p.hi===0?"dis":"")}${B("fwd","right","Forward  Alt+→",p.hi>=p.hist.length-1?"dis":"")}${B("up","up","Up  Alt+↑",this.parentOf(p.path)?"":"dis")}${B("refresh","rotate","Refresh  F5")}</div>${S}
      <div class="tgroup">${B("cut","cut","Cut  Ctrl+X")}${B("copy","copy","Copy  Ctrl+C")}${B("paste","clip","Paste  Ctrl+V",this.clip?"":"dis")}${B("rename","pencil","Rename  F2")}${B("delete","trash","Recycle  Del")}</div>${S}
      <div class="tgroup">${B("undo","undo","Undo  Ctrl+Z",this.undo.length?"":"dis")}${B("redo","redo","Redo  Ctrl+Y",this.redo.length?"":"dis")}
        <div class="tsplit" title="New folder  Ctrl+Shift+N"><div class="m" data-a="tb" data-k="newdir">${ic("folderplus")}</div><div class="c" data-a="tb" data-k="m:create">${ic("chd","s12")}</div></div>
        <div class="tlabel" data-a="tb" data-k="m:organize">${ic("link","s14")}Organize${ic("chd","s12")}</div></div>${S}
      <div class="tgroup">${B("hidden",this.showHidden?"eye":"eyeoff",this.showHidden?"Hide hidden items  Ctrl+H":"Show hidden items  Ctrl+H")}${B("vlist","list","Details view",p.view!=="grid"?"on":"")}${B("vgrid","grid","Grid view",p.view==="grid"?"on":"")}${B("vtree","tree","Tree",this.side==="tree"&&this.leftOpen?"on":"")}${B("m:sort","sortl","Sort")}${B("m:layout","layout","Layout")}</div>${this.W<1120?"":S+`
      <div class="tgroup">${B("remote","globe","Remote / SFTP")}${B("scan","pie","Disk usage")}${B("ql","scaneye","Quick look  Ctrl+Shift+P")}${B("shell","term","Shell command  :")}</div>`}
      <div style="flex:1"></div>
      <div class="tsearch" data-a="tb" data-k="palette">${ic("search","s14")}<span class="tx">Search or run a command</span><span class="k"><span class="kbd">Ctrl P</span></span></div></div>`;
  }
  sidedock(){
    const cur=this.A.path, NI=(icon,label,path,extra="")=>`<div class="nav-item ${cur===path?"on":""}" data-a="place" data-path="${esc(path)}">${icon}${label}${extra}</div>`;
    const H=(t,add)=>`<div class="sec-h">${t}<span class="sp"></span>${add?`<span class="ibs" title="Add">${ic("plus","s12")}</span>`:""}</div>`;
    let body="";
    if(this.side==="places"){
      const grp=g=>{const open=g.open!==false;
        return `<div class="grp" style="--gc:${g.color}"><div class="grp-h" data-a="gtoggle" data-g="${g.id}"><i class="gbar"></i>${ic(open?"chd":"chr","s12")}<span class="gn">${esc(g.name)}</span><span class="cnt">${g.items.length}</span><span class="gdot" data-a="gtint" data-g="${g.id}" title="Tint"></span></div>`
          +(open?g.items.map(([l,pth])=>`<div class="nav-item gi ${cur===pth?"on":""}" data-a="place" data-path="${esc(pth)}"><i class="gchip"></i>${fileIcon({dir:1})}${esc(l)}</div>`).join(""):"")+`</div>`;};
      body=H("Pinned",1)+this.groups.map(grp).join("")+`<div class="nav-item add" data-a="gnew">${ic("plus","s14")}New group</div>`
        +H("Locations")+[["desk","Desktop","C:\\Users\\alex\\Desktop"],["home","Home","C:\\Users\\alex"],["down","Downloads","C:\\Users\\alex\\Downloads"],["doc","Documents","C:\\Users\\alex\\Documents"],["image","Pictures","C:\\Users\\alex\\Pictures"],["music","Music","C:\\Users\\alex\\Music"]].map(([i,l,p])=>NI(ic(i,"s14"),l,p)).join("")
        +H("Drives")+Object.values(this.fs.drives).map(d=>{const u=d.used/d.total;return `<div class="drive" data-a="place" data-path="${d.n}">${ic("hdd","s14")}<div class="t"><div class="n">${d.n} ${d.label} <small>${d.used.toFixed(1)}/${d.total.toFixed(1)} GB</small></div><div class="meter ${u>.85?"hot":""}"><i style="width:${(u*100).toFixed(1)}%"></i></div></div></div>`;}).join("")
        +H("Remote",1)+NI(ic("server","s14"),"nas.local","sftp://nas.local/volume1/music",'<span class="cnt">sftp</span>')
        +H("Other")+`<div class="nav-item" data-a="tb" data-k="recycle">${ic("trash","s14")}Recycle Bin<span class="cnt">${this.fs.recycle.length||""}</span></div><div class="nav-item" data-a="tb" data-k="search">${ic("search","s14")}Saved searches</div>`+this.savedList();
    } else if(this.side==="files"){
      const grp=g=>{const open=g.open!==false;
        return `<div class="grp" style="--gc:${g.color}"><div class="grp-h" data-a="gtoggle" data-g="${g.id}"><i class="gbar"></i>${ic(open?"chd":"chr","s12")}<span class="gn">${esc(g.name)}</span><span class="cnt">${g.items.length}</span><span class="gdot" data-a="gtint" data-g="${g.id}" title="Tint"></span></div>`
          +(open?g.items.map(([l,pth])=>{const n=this.get(pth)||{n:l};return `<div class="nav-item gi" data-a="fopen" data-path="${esc(pth)}" title="${esc(pth)}"><i class="gchip"></i>${fileIcon(n)}${esc(l)}</div>`;}).join(""):"")+`</div>`;};
      body=H("File",1)+this.fgroups.map(grp).join("")+`<div class="apps-hint">Shortcuts to files you reopen often. Choose “Send to File” in a file's right-click menu to add one.</div>`;
    } else {
      body=H("Quick Launch",1)+this.apps.map(([n,c],i)=>`<div class="nav-item app" data-a="app" data-i="${i}"><svg class="fic" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill="${c}"/></svg>${n}<span class="cnt">${i<9?"Alt+"+(i+1):""}</span></div>`).join("")
        +`<div class="apps-hint">Select a file, then click an app to open it with that app.</div>`;
    }
    return `<div class="sidedock"><div class="dock-tabs">${[["places","Places"],["files","File"],["apps","Apps"]].map(([k,l])=>`<span class="dtab ${this.side===k?"on":""}" data-a="side" data-k="${k}">${l}</span>`).join("")}<span class="sp"></span><span class="ibs" data-a="left" title="Hide side dock">${ic("panelL","s14")}</span></div><div class="dock-scroll">${body}</div></div>`;
  }
  anyGroup(id){return this.groups.find(x=>x.id===id)||(this.fgroups||[]).find(x=>x.id===id);}
  pinMark(dir,n){
    if(!n.dir||!this.groups) return "";
    const full=this.join(dir,n.n);
    for(const g of this.groups) if(g.items.some(i=>i[1]===full)) return `<i class="gmark" style="background:${g.color}" title="${esc(g.name)}"></i>`;
    return "";
  }
  savedList(){
    return (this.savedSearches||[]).slice(0,8).map((s,i)=>{
      const tag=s.scope.k==="all"?"all":s.scope.k==="drive"?s.scope.v:this.segs(s.scope.v).pop();
      return `<div class="ss-item" data-a="ssrun" data-i="${i}" title="${esc(s.q)} · ${esc(tag)}">${ic(s.mode?"doc":"search","s14")}<span class="ss-q">${esc(s.q)}</span><span class="ss-tag">${esc(tag)}</span><span class="ss-x" data-a="ssdel" data-i="${i}">${ic("x","s12")}</span></div>`;
    }).join("");
  }
  panes(){
    const T=this.T, n=T.panes.length, L=T.layout||"row", A="abcd";
    /* CSS single-quoted area strings: they sit inside a double-quoted style attribute */
    let cols="1fr",rows="1fr",areas="'a'";
    if(n===2){ if(L==="col"){rows="1fr 1fr";areas="'a' 'b'";} else {cols="1fr 1fr";areas="'a b'";} }
    else if(n===3){ if(L==="tee"){cols="1fr 1fr";rows="1fr 1fr";areas="'a b' 'a c'";} else if(L==="stack"){rows="1fr 1fr 1fr";areas="'a' 'b' 'c'";} else {cols="1fr 1fr 1fr";areas="'a b c'";} }
    else if(n>=4){cols="1fr 1fr";rows="1fr 1fr";areas="'a b' 'c d'";}
    return `<div class="panes" style="flex:1;min-height:0;grid-template-columns:${cols};grid-template-rows:${rows};grid-template-areas:${areas}">${T.panes.map((p,i)=>this.paneHTML(p,i,A[i])).join("")}</div>`;
  }
  crumbs(p,pi){
    const remote=p.path.startsWith("sftp://"), sg=this.segs(p.path), C=(path,label,cls="")=>`<div class="crumb ${cls}" data-a="crumb" data-p="${pi}" data-path="${esc(path)}">${label}</div>`;
    const pth=i=>remote?"sftp://"+sg.slice(0,i+1).join("/"):sg.slice(0,i+1).join("\\"), sep=`<div class="csep">${ic("chr","s12")}</div>`;
    let idx=sg.map((_,i)=>i).slice(1); if(idx.length>4) idx=[-1,...idx.slice(-3)];
    let out=C(pth(0),(remote?ic("server","s14"):ic("hdd","s14"))+esc(sg[0]));
    for(const i of idx){ out+=sep; if(i<0){out+=`<div class="crumb">…</div>`;continue;} const node=this.get(pth(i));
      out+=C(pth(i),esc(sg[i])+(node&&node.zip?'<span class="ztag">zip</span>':""),i===sg.length-1?"last":""); }
    return out+sep;
  }
  paneHTML(p,pi,area){
    const T=this.T, act=pi===T.ap, items=this.items(p), par=this.parentOf(p.path), cut=this.clip&&this.clip.kind==="cut"?this.clip:null;
    const ar=k=>p.sort===k?ic(p.asc?"chu":"chd","s12"):"", f=(p.filter||"").toLowerCase();
    const nameHTML=n=>{const s=esc(n.n);if(!f)return s;const i=n.n.toLowerCase().indexOf(f);return i<0?s:esc(n.n.slice(0,i))+"<em>"+esc(n.n.slice(i,i+f.length))+"</em>"+esc(n.n.slice(i+f.length));};
    let body;
    if(p.view==="grid"){
      body=`<div class="list rows gridview" data-p="${pi}">${items.map(n=>`<div class="tile ${p.sel.has(n.n)?"sel":""} ${p.cur===n.n?"focus":""}" data-a="row" data-p="${pi}" data-n="${esc(n.n)}"><div class="th">${n.art?`<div class="art" style="background:${n.art}"></div>`:fileIcon(n)}</div><div class="tn">${nameHTML(n)}</div></div>`).join("")}</div>`;
    } else {
      let rows=par?`<div class="row up ${p.cur===".."?"focus":""} ${p.sel.has("..")?"sel":""}" data-a="row" data-p="${pi}" data-n=".."><span class="c-name">${ic("up","s14")}<span class="nm">..</span></span><span class="c-size"></span><span class="c-date"></span><span class="c-type"></span></div>`:"";
      rows+=items.map(n=>{
        const sel=p.sel.has(n.n), cur=p.cur===n.n, hid=n.n.startsWith("."), isCut=cut&&cut.from===p.path&&cut.names.includes(n.n), ren=this.ren&&this.ren.p===pi&&this.ren.n===n.n;
        return `<div class="row ${sel?"sel":""} ${cur&&act?"focus":""} ${hid?"hid":""} ${isCut?"cut":""}" data-a="row" data-p="${pi}" data-n="${esc(n.n)}">${sel?'<i class="mark"></i>':""}<span class="c-name">${this.pinMark(p.path,n)}${fileIcon(n)}${ren?`<input value="${esc(n.n)}" data-ren="1"/>`:`<span class="nm">${nameHTML(n)}</span>`}</span><span class="c-size">${n.dir?"":fmtSize(n.s||0)}</span><span class="c-date">${n.m}</span><span class="c-type">${n.dir?"Folder":n.zip?"zip":(extOf(n.n)||"File")}</span></div>`;}).join("");
      body=items.length||par?`<div class="list rows" data-p="${pi}">${rows}${items.length?"":`<div class="pane-empty" style="height:160px"><div class="ico">${ic(f?"search":"folder","s20")}</div>${f?`No matches for “${esc(p.filter)}”`:"This folder is empty"}</div>`}</div>`
        :`<div class="pane-empty rows" data-p="${pi}"><div class="ico">${ic("folder","s20")}</div>This folder is empty</div>`;
    }
    const filter=p.filterOn?`<div class="filterbar">${ic("filter","s14")}<div class="fin"><input data-in="filter" data-p="${pi}" value="${esc(p.filter||"")}" placeholder="Filter this folder" spellcheck="false"/></div><span class="chip on">Smart case</span><span class="chip">Regex</span><span class="muted">${items.length} of ${(this.get(p.path).kids||[]).length}</span><span class="ibs" data-a="filterx" data-p="${pi}">${ic("x","s12")}</span></div>`:"";
    return `<div class="pane ${act?"active":""}" data-a="pane" data-p="${pi}" style="grid-area:${area}">
      <div class="pathbar">${this.crumbs(p,pi)}<div class="sp"></div><div class="pacts"><div class="ibs" data-a="filter" data-p="${pi}" title="Filter  Ctrl+Shift+F">${ic("filter","s14")}</div><div class="ibs" data-a="tb" data-k="m:sort" title="Sort">${ic("sortl","s14")}</div><div class="ibs" data-a="tb" data-k="m:pmore" title="More">${ic("more","s14")}</div></div></div>
      ${filter}${p.view==="grid"?"":`<div class="colhead"><div data-a="sort" data-p="${pi}" data-k="name">Name ${ar("name")}</div><div class="r" data-a="sort" data-p="${pi}" data-k="size">Size ${ar("size")}</div><div class="r" data-a="sort" data-p="${pi}" data-k="modified">Modified ${ar("modified")}</div><div class="r">Type<span class="cc" title="Columns">${ic("cols","s12")}</span></div></div>`}
      ${body}</div>`;
  }
  previewBody(path){
    const n=this.get(path); if(!n) return `<div class="pane-empty">No file selected</div>`;
    const name=path.split(/[\\/]/).pop(); let frame;
    if(n.dir||n.zip){const k=n.kids||[];frame=`<div class="flist">${k.slice(0,10).map(x=>`<div>${fileIcon(x)}${esc(x.n)}</div>`).join("")||'<div class="muted">Empty folder</div>'}${k.length>10?`<div class="muted">+${k.length-10} more</div>`:""}</div>`;}
    else if(n.art) frame=`<div class="art" style="background:${n.art}"></div>`;
    else if(n.md) frame=`<div class="pv-code">${n.md.map((l,i)=>`<span class="ln">${i+1}</span>${l.startsWith("#")?`<span class="h">${esc(l)}</span>`:esc(l)}`).join("\n")}</div>`;
    else if(n.pdf) frame=`<div style="padding:10px 10px 0;font-weight:600;font-size:12.5px">${esc(name.replace(/\.pdf$/i,""))}</div><div class="muted" style="padding:2px 10px 0;font-size:11.5px">PDF · ${n.pdf} pages</div><div class="pdfp">${[1,2,3].map(()=>`<div>${[80,60,92,70,48,66].map(w=>`<i style="width:${w}%"></i>`).join("")}</div>`).join("")}</div>`;
    else if(n.wave) frame=`<div class="wave">${Array.from({length:52},(_,i)=>`<i style="height:${(16+Math.abs(Math.sin(i*1.7)*52+Math.sin(i*.4)*20))|0}%"></i>`).join("")}</div>`;
    else frame=`<div class="pv-code"><span class="ln">1</span><span class="muted">binary file · ${fmtSize(n.s||0)}</span></div>`;
    const typ=n.dir?"Folder":n.zip?"zip archive":(extOf(name)||"File");
    return `<div class="pv-frame">${frame}</div><div class="pv-meta"><div class="k">Size</div><div class="v">${fmtSize(n.dir?treeSize(n):(n.s||0))}</div><div class="k">Modified</div><div class="v">${n.m}</div><div class="k">Type</div><div class="v">${typ}</div><div class="k">Location</div><div class="v">${esc(this.parentOf(path)||path)}</div></div>
      <div class="pv-actions"><span class="btn sm" data-a="tb" data-k="open">${ic("ext","s14")}Open</span><span class="btn sm" data-a="tb" data-k="ql">${ic("scaneye","s14")}Quick look</span></div>`;
  }
  previewDock(){
    const p=this.A, path=p.cur&&p.cur!==".."?this.join(p.path,p.cur):p.path, n=this.get(path);
    return `<div class="preview"><div class="pv-h">${fileIcon(n)}<span class="t">${esc(path.split(/[\\/]/).pop())}</span><span class="ibs" title="Pin">${ic("pin","s14")}</span><span class="ibs" data-a="preview" title="Close">${ic("x","s14")}</span></div><div class="pv-body">${this.previewBody(path)}</div></div>`;
  }
  bottomdock(){
    return `<div class="bottomdock"><div class="bd-tabs"><span class="bd-tab on">${ic("watch","s14")}Tasks${this.tasks.length?` <span class="b">${this.tasks.length}</span>`:""}</span><span class="bd-tab">${ic("search","s14")}Search results</span><span class="bd-tab">${ic("term","s14")}Log</span><span class="sp"></span><span class="ibs" data-a="bottom">${ic("x","s14")}</span></div>
      <div class="bd-body">${this.tasks.length?this.tasks.map(t=>`<div class="taskrow"><span class="muted">${ic(t.icon||"copy")}</span><div style="min-width:0"><div class="ttl">${esc(t.label)}</div><div class="sub">${esc(t.detail)}</div></div><div><div class="p"><i style="width:${t.pct}%"></i></div><div class="sub" style="margin-top:4px">${t.pct|0}%</div></div><div class="sub">${t.pct<100?Math.max(1,((100-t.pct)/40)|0)+" s":"done"}</div><div></div></div>`).join(""):`<div class="empty">No tasks. Copies and moves show progress here.</div>`}</div></div>`;
  }
  status(){
    const p=this.A, node=this.get(p.path)||{}, selN=[...p.sel].filter(n=>n!==".."), selSize=selN.reduce((a,n)=>{const x=(node.kids||[]).find(k=>k.n===n);return a+(x?treeSize(x):0);},0);
    const running=this.tasks.filter(t=>t.pct<100), cnt=(node.kids||[]).filter(x=>this.showHidden||!x.n.startsWith(".")).length;
    return `<div class="statusbar"><span class="sb-btn" data-a="left" title="Side dock">${ic("panelL","s14")}</span><span class="sb-sep"></span>
      <span><span class="sb-num">${cnt}</span> items</span>${selN.length?`<span class="sb-sep"></span><span>Selected <span class="sb-num">${selN.length}</span> · <span class="sb-num">${fmtSize(selSize)}</span></span>`:""}<span class="sb-sep"></span><span>Folder <span class="sb-num">${fmtSize(treeSize(node))}</span></span>
      <span class="sb-sp"></span><span class="sb-msg">${esc(this.msg||"")}</span><span class="sb-sp"></span>
      <span class="sb-btn ${running.length?"on":""}" data-a="tasks" title="Activity">${running.length?`<span class="spin"></span><span>${esc(running[0].label)} ${running[0].pct|0}%</span><span class="badge">${running.length}</span>`:ic("watch","s14")}</span>
      <span class="sb-btn ${this.bottom?"on":""}" data-a="bottom" title="Bottom dock">${ic("panelB","s14")}</span><span class="sb-btn ${this.preview?"on":""}" data-a="preview" title="Preview dock">${ic("panelR","s14")}</span></div>`;
  }
  menuHTML(items,x,y,keyAttr="ctxdo"){
    const mh=items.reduce((a,it)=>a+(it?28:9),8), W=this.W,H=this.H;
    const left=Math.max(4,Math.min(x,W-260)), top=Math.max(4,Math.min(y,H-mh-8));
    return `<div class="ovl" data-a="close"></div><div class="menu surface" style="left:${left}px;top:${top}px">${items.map(it=>{if(!it)return '<div class="msep"></div>';
      const dis=it[4]==="noclip"?!this.clip:!!it[4];
      return `<div class="mi ${dis?"dis":""} ${it[5]?"def":""}" data-a="${keyAttr}" data-k="${it[3]}">${ic(it[0],"s14")}<span class="l">${it[1]}</span><span class="sc">${it[2]}</span></div>`;}).join("")}</div>`;
  }
  overlay(){
    const o=this.ovl; if(!o) return "";
    const W=this.W,H=this.H;
    if(o.k==="ctx") return this.menuHTML(CTX_ITEMS(this.T.panes.length),o.x,o.y);
    if(o.k==="menu") return this.menuHTML(MENUS[o.m],o.x,o.y);
    if(o.k==="search"){
      const sc=o.scope||{k:"all"}, folder=this.A.path;
      const chip=(k,v,label,on,cls="",tip="")=>`<span class="ss-chip ${on?"on":""} ${cls}" data-a="ssscope" data-k="${k}"${v!=null?` data-v="${esc(v)}"`:""}${tip?` title="${esc(tip)}"`:""}>${label}</span>`;
      const scopeRow=`<div class="ss-row">${chip("all",null,tUI("All")||"All",sc.k==="all")}${Object.keys(this.fs.drives).map(d=>chip("drive",d,ic("hdd","s12")+d,sc.k==="drive"&&sc.v===d)).join("")}${chip("folder",sc.k==="folder"?sc.v:folder,ic("folder","s12")+`<span class="ss-p">${esc(sc.k==="folder"?sc.v:folder)}</span>`,sc.k==="folder","ss-path",sc.k==="folder"?sc.v:folder)}<span class="ss-chip ss-pick" data-a="sspick" title="${esc(tUI("Choose search folder")||"Choose search folder")}">…</span></div>`;
      const mc=(v,l)=>`<span class="ss-chip ${o.mode===v?"on":""}" data-a="ssmode" data-v="${v}">${tUI(l)||l}</span>`;
      const modeRow=`<div class="ss-row" style="padding-top:0">${mc(0,"Name search")}${mc(1,"Content search")}${mc(2,"Duplicates")}${o.mode===0?
        `<span class="ss-gap"></span>${[["All",0],["Folders",1],["Files",2]].map(([l,v])=>`<span class="ss-chip ${o.kind===v?"on":""}" data-a="sskind" data-v="${v}">${tUI(l)||l}</span>`).join("")}<span style="flex:1"></span>${[["Modified",1],["Size",2]].map(([l,v])=>`<span class="ss-chip ${o.sort===v?"on":""}" data-a="sssort" data-v="${v}">${tUI(l)||l}</span>`).join("")}`:
        o.mode===2?`<span class="ss-hint">same name + same size</span>`:`<span class="ss-hint">a b = AND · a | b = OR · not:x · ext:pdf · rx:pattern</span>`}<span style="flex:1"></span><span class="ss-chip ${o.adv?"on":""}" data-a="ssadv">${ic("filter","s12")}${tUI("Advanced search")||"Advanced search"}</span></div>`;
      const note=`<div class="ss-note">${ic("info","s12")}<span>${
        o.mode===2?(tUI("Compares files by name and size. Nothing is opened.")||"Compares files by name and size. Nothing is opened.")
        :o.mode===1?(tUI("Opens and reads the files: each result shows the matching line with the lines around it.")||"Opens and reads the files: each result shows the matching line with the lines around it.")
        :(tUI("Matches file and folder names only. Files are not opened.")||"Matches file and folder names only. Files are not opened.")}</span></div>`;
      const PATS=[["date","\\d{4}-\\d{2}-\\d{2}"],["web link","https?://\\S+"],["email","[\\w.]+@[\\w.]+"],["number","\\d+"]];
      const adv=o.adv&&o.mode!==2?`<div class="ss-adv"><div class="ss-advh"><span>${tUI("Conditions")||"Conditions"}</span><span class="seg"><span class="${o.op?"":"on"}" data-a="ssop" data-v="0" title="every condition must match">${tUI("all")||"all"}</span><span class="${o.op?"on":""}" data-a="ssop" data-v="1" title="any condition matches">${tUI("any")||"any"}</span></span><span class="ss-hint">${tUI("fill what you know — the query builds itself")||"fill what you know — the query builds itself"}</span></div>
        <div class="ss-conds">${(o.conds||[]).map((c,i)=>`<span class="ss-cond">${esc(c.label)}<i data-a="sscx" data-i="${i}">${ic("x","s12")}</i></span>`).join("")}${(o.conds||[]).length?"":`<span class="ss-hint">${tUI("none yet — type a word and press Enter, or pick a pattern")||"none yet — type a word and press Enter, or pick a pattern"}</span>`}</div>
        <div class="ss-conds"><span class="ss-lab">${tUI("Patterns")||"Patterns"}</span>${PATS.map(([l,pt])=>`<span class="ss-chip ${(o.conds||[]).some(c=>c.key==="p:"+l)?"on":""}" data-a="sspat" data-l="${l}" data-p="${esc(pt)}">${tUI(l)||l}</span>`).join("")}</div></div>`:"";
      const pick=o.pick?`<div class="menu surface sspickm">${[folder,"C:\\Users\\alex","C:\\Users\\alex\\Documents","C:\\Users\\alex\\Downloads","D:\\Projects","D:\\Notes","E:\\Music"].filter((v,i,a)=>a.indexOf(v)===i).map(d=>`<div class="mi" data-a="ssdir" data-v="${esc(d)}">${ic("folder","s14")}<span class="l">${esc(d)}</span></div>`).join("")}</div>`:"";
      const ctxM=o.ctx?`<div class="menu surface ssctxm" style="left:${o.ctx.x}px;top:${o.ctx.y}px">${[["ext","Open","shopen"],["chr","Reveal","shrev"],["paneR","Open in pane","shpane"],["copy","Copy full path","shpath"],["doc","Copy match","shmatch",o.mode!==1]].map(([icn,l,k,dis])=>`<div class="mi ${dis?"dis":""}" data-a="ssctx" data-k="${k}">${ic(icn,"s14")}<span class="l">${tUI(l)||l}</span></div>`).join("")}</div>`:"";
      const ph=(o.adv&&o.mode!==2)?(tUI("Type a word and press Enter to add a condition")||"Type a word and press Enter to add a condition"):o.mode?tUI("Search file contents…")||"Search file contents…":tUI("Search file names…")||"Search file names…";
      return `<div class="ovl" data-a="close"></div><div class="cmd wide surface">${scopeRow}<div class="cmd-in sp-in">${ic("search")}<input placeholder="${esc(ph)}" data-in="search" spellcheck="false"/><span class="kbd">Esc</span></div>${modeRow}${note}${adv}<div class="cmd-list" id="spl">${this.searchHits(o.q||"")}</div><div class="cmd-foot"><span class="sfoot">${this.searchFoot()}</span><span class="sp"></span><span><span class="kbd">Enter</span> ${tUI("reveal")||"reveal"}</span><span><span class="kbd">Ctrl Enter</span> ${tUI("open as pane")||"open as pane"}</span><span><span class="kbd">Alt Enter</span> ${tUI("open")||"open"}</span></div>${pick}${ctxM}</div>`;
    }
    if(o.k==="gtint"){
      const COL=["#e5484d","#f76b15","#f5c542","#30a46c","#12a594","#0091ff","#2f80ed","#8e4ec6","#e93d82","#ab6e5a","#6b7280","#1f1f1f"], g=this.anyGroup(o.g);
      return `<div class="ovl" data-a="close"></div><div class="menu surface gtintm" style="left:${o.x}px;top:${o.y}px"><div class="mlab">Tint “${esc(g?g.name:"")}”</div><div class="swgrid">${COL.map(c=>`<span class="sw ${g&&g.color===c?"on":""}" style="background:${c}" data-a="gset" data-g="${o.g}" data-c="${c}"></span>`).join("")}</div><div class="mi" data-a="gdel" data-g="${o.g}">${ic("x","s14")}<span class="l">Ungroup</span></div></div>`;
    }
    if(o.k==="bulkr"){
      const p=this.A, rows=o.names.map((n,i)=>[n,this.bulkName(n,o,i)]), w=Math.min(600,W-40);
      return `<div class="scrim" data-a="close"></div><div class="dialog surface" style="width:${w}px"><div class="dlg-h">${ic("pencil","s14")}Bulk rename<span class="sub">${esc(p.path)}</span><span class="sp"></span><span class="xbtn" data-a="close">${ic("x","s14")}</span></div>
        <div class="dlg-b" style="display:flex;flex-direction:column;gap:10px"><div class="bk-f"><span class="ss-lab">Find</span><span class="input"><input data-in="bkfind" value="${esc(o.find)}" spellcheck="false"/></span><span class="ss-lab">Replace with</span><span class="input"><input data-in="bkrep" value="${esc(o.rep)}" spellcheck="false"/></span></div>
        <div class="muted" style="font-size:11.5px"># = counter (01, 02…) · preview updates as you type</div>
        <table class="tbl bk"><tr><th>Current name</th><th></th><th>New name</th></tr><tbody id="bkrows">${this.bulkRows(rows)}</tbody></table></div>
        <div class="dlg-f"><span class="sp"></span><span class="btn sm" data-a="close">Cancel</span><span class="btn sm primary" data-a="bkapply">Rename ${rows.length} items</span></div></div>`;
    }
    if(o.k==="palette") return `<div class="ovl" data-a="close"></div><div class="cmd surface"><div class="cmd-in sp-in">${ic("search")}<input placeholder="Type a command or search..." data-in="palette" spellcheck="false"/><span class="kbd">Esc</span></div><div class="cmd-list" id="spl">${this.palHits(o.q||"")}</div><div class="cmd-foot"><span><span class="kbd">↑↓</span> navigate</span><span><span class="kbd">Enter</span> run</span><span class="sp"></span><span>&gt; commands</span></div></div>`;
    if(o.k==="ql"){const n=this.get(o.path),name=o.path.split(/[\\/]/).pop(),w=Math.min(760,W-40),h=Math.min(540,H-40);
      return `<div class="scrim" data-a="close"></div><div class="dialog surface" style="width:${w}px;height:${h}px"><div class="dlg-h" style="height:44px;flex-basis:44px;font-size:13px">${fileIcon(n)}${esc(name)}<span class="sub">quick look</span><span class="sp"></span><span class="xbtn" data-a="close">${ic("x","s14")}</span></div><div class="ql-img">${n&&n.art?`<div style="width:${Math.min(520,w-120)}px;height:${Math.min(340,h-150)}px;border-radius:6px;background:${n.art};box-shadow:var(--o-shadow-2)"></div>`:`<div style="width:${Math.min(560,w-80)}px;align-self:center">${this.previewBody(o.path)}</div>`}</div><div class="cmd-foot"><span>${n?(n.dir?"Folder":fmtSize(n.s||0)):""} · ${n?n.m:""}</span><span class="sp"></span><span><span class="kbd">Space</span> close</span></div></div>`;}
    if(o.k==="tasks"){const run=this.tasks.filter(t=>t.pct<100);
      return `<div class="ovl" data-a="close"></div><div class="activity surface"><div class="ac-h"><span class="t">Activity</span><span class="sp"></span><span class="btn sm ghost">Cancel all</span><span class="xbtn" data-a="bottom" title="Open in bottom dock">${ic("panelB","s14")}</span><span class="xbtn" data-a="close">${ic("x","s14")}</span></div>
        <div class="ac-tabs"><span class="seg"><span class="${this.acTab===0?"on":""}" data-a="actab" data-i="0">Running · ${run.length}</span><span class="${this.acTab===1?"on":""}" data-a="actab" data-i="1">History</span></span></div>
        <div class="ac-body">${this.acTab===0?(this.tasks.length?this.tasks.map(t=>`<div class="tcard"><div class="r1">${ic(t.icon||"copy","s14")}<span class="t">${esc(t.label)}</span><span class="mono muted">${t.pct|0}%</span></div><div class="p"><i style="width:${t.pct}%"></i></div><div class="r3"><span>${esc(t.detail)}</span><span class="mono">${t.pct<100?Math.max(1,((100-t.pct)/40)|0)+" s":"done"}</span></div></div>`).join(""):`<div class="evt-day">Nothing running</div><div class="muted" style="padding:0 6px 8px;font-size:12px">Copies and moves show progress here.</div>`)
          :(this.events.length?`<div class="evt-day">Today</div>`+this.events.map(e=>`<div class="evt"><span style="color:var(--o-${e.icon==="okc"?"ok":"accent"})">${ic(e.icon)}</span><span class="tx"><b>${esc(e.text)}</b></span><span class="tm">${e.time}</span></div>`).join(""):`<div class="evt-day">No history yet</div>`)}</div></div>`;}
    if(o.k==="wk") return `<div class="ovl" data-a="close"></div><div class="wk surface" style="width:${Math.min(720,W-40)}px"><div class="wk-h"><span class="kbd" style="color:var(--o-accent);font-weight:700">g</span><b>Go to…</b><span class="sp"></span><span class="muted"><span class="kbd">Esc</span> cancel</span></div><div class="wk-grid">${[["h","Home"],["c","Config"],["d","Downloads"],["D","Desktop"],["t","Temp"],["r","Recycle Bin"],["Space","Path…"],["g","Top of list"],["e","Bottom of list"]].map(([k,l])=>`<div><span class="kbd">${k}</span>${l}</div>`).join("")}</div></div>`;
    if(o.k==="help") return `<div class="scrim" data-a="close"></div><div class="dialog surface" style="width:${Math.min(800,W-40)}px;height:${Math.min(520,H-40)}px"><div class="dlg-h">${ic("kbd")}Keyboard shortcuts<span class="sp"></span><span class="xbtn" data-a="close">${ic("x","s14")}</span></div><div class="dlg-b"><table class="tbl"><tr><th>Action</th><th>Windows</th><th>Yazi</th></tr>${[["Open","Enter","l"],["Parent folder","Backspace","h"],["Down / up","↓ ↑","j k"],["Back / forward","Alt ← →","H L"],["Find files","Ctrl F","/"],["Command palette","Ctrl P",":"],["Quick look","Space","Space"],["Rename","F2","r"],["Move to Recycle Bin","Delete","d"],["Copy / paste","Ctrl C / V","y / p"],["Undo","Ctrl Z","u"],["Select all","Ctrl A","Ctrl a"],["Next pane","Tab","Tab"],["New tab","Ctrl T","t"],["Toggle hidden","Ctrl H","."],["Go to…","—","g"]].map(([a,w,y])=>`<tr><td>${a}</td><td><span class="kbd">${w}</span></td><td><span class="kbd">${y}</span></td></tr>`).join("")}</table></div></div>`;
    if(o.k==="trash"){const w=Math.min(680,W-40),h=Math.min(440,H-40),sys=this.sysTrash||[],app=this.fs.recycle,list=o.tab?app:sys;
      return `<div class="scrim" data-a="close"></div><div class="dialog surface" style="width:${w}px;height:${h}px"><div class="dlg-h">${ic("trash","s14")}Recycle Bin<span class="sp"></span><span class="xbtn" data-a="close">${ic("x","s14")}</span></div>
      <div class="dlg-b" style="display:flex;flex-direction:column;gap:10px;padding-top:14px"><div style="display:flex;align-items:center;gap:10px"><span class="seg"><span class="${o.tab?"":"on"}" data-a="trtab" data-i="0">${tUI("System")||"System"} (${sys.length})</span><span class="${o.tab?"on":""}" data-a="trtab" data-i="1">${tUI("App soft-delete")||"App soft-delete"} (${app.length})</span></span><span style="flex:1"></span><input class="input sm" style="width:180px;height:28px" data-in="trash" placeholder="${esc(tUI("Filter")||"Filter")}" spellcheck="false" value="${esc(o.q||"")}"/></div>
      <div style="flex:1;min-height:0;overflow:auto;border:1px solid var(--o-border);border-radius:6px"><table class="tbl"><tr><th style="width:26px"></th><th>Name</th><th>${tUI("Original location")||"Original location"}</th><th>${tUI("Deleted")||"Deleted"}</th><th style="text-align:right">Size</th></tr><tbody id="trb">${this.trashRows()}</tbody></table></div></div>
      <div class="dlg-f"><span class="btn sm ghost" data-a="tre" style="color:var(--o-danger)">${tUI("Empty Recycle Bin")||"Empty Recycle Bin"}…</span><span class="sp"></span>${o.sel.size?`<span class="btn sm danger" data-a="trp">${tUI("Delete permanently")||"Delete permanently"}</span><span class="btn sm primary" data-a="trr">${tUI("Restore")||"Restore"}</span>`:`<span class="btn sm" style="opacity:.5">${tUI("Delete permanently")||"Delete permanently"}</span><span class="btn sm primary" style="opacity:.5">${tUI("Restore")||"Restore"}</span>`}</div></div>`;}
    if(o.k==="settings"){const w=Math.min(880,W-40),h=Math.min(600,H-24);
      return `<div class="scrim" data-a="close"></div><div class="fwin surface" style="width:${w}px;height:${h}px"><div class="fw-title">${ic("sliders")}Settings<span class="sp"></span><div class="input sm" style="width:220px;font-weight:400">${ic("search","s14")}<span class="ph">Search settings</span></div><span class="xbtn" data-a="close">${ic("x","s14")}</span></div>
        <div class="fw-body"><div class="set-nav">${[["Appearance","palette"],["Behavior","sliders"],["Menus","menu"],["Keys","kbd"],["Advanced","term"],["About","info"]].map(([l,i],ix)=>`<div class="ni ${this.setTab===ix?"on":""}" data-a="settab" data-i="${ix}">${ic(i)}${l}</div>`).join("")}</div><div class="set-content">${this.settingsPage()}</div></div>
        <div class="fw-foot"><span class="muted" style="font-size:12px">${ic("check","s12")} Saved to <span class="mono">Data\\app-settings.json</span></span><span class="sp"></span><span class="btn sm">Reset this page</span><span class="btn sm primary" data-a="close">Done</span></div></div>`;}
    return "";
  }
  toastHTML(){
    if(!this.toast||(this.ovl&&this.ovl.k==="tasks")) return "";
    return `<div class="toasts" style="width:${Math.min(360,this.W-32)}px"><div class="toast surface ok">${ic("okc","s20")}<div class="tx"><b>${esc(this.toast.t)}</b>${this.toast.sub?`<span>${esc(this.toast.sub)}</span>`:""}${this.toast.undo?`<div class="acts"><span class="btn sm" data-a="undo">Undo</span></div>`:""}</div><span class="xbtn" data-a="toastx">${ic("x","s14")}</span><span class="life"></span></div></div>`;
  }
  settingsPage(){
    const t=this.setTab, [fam,mode]=this.theme.split(":");
    const row=(b,s,ctl)=>`<div class="set-row"><div class="lab"><b>${b}</b>${s?`<span>${s}</span>`:""}</div>${ctl}</div>`, grp=(hd,inner)=>`<div class="set-group"><div class="gh">${hd}</div>${inner}</div>`;
    const seg=(opts,on)=>`<span class="seg">${opts.map((o,i)=>`<span class="${i===on?"on":""}">${o}</span>`).join("")}</span>`;
    if(t===0){
      const card=f=>{const v=resolveTheme(f.id+":"+mode);return `<div class="theme-card ${f.id===fam?"on":""}" data-a="settheme" data-k="${f.id}:${mode}"><div class="tpv" style="background:${v.bg}"><div class="a" style="background:${v.chrome}"></div><div class="b"><div class="s" style="background:${v.surface}"></div><div class="m">${[70,50,85,40].map((w,i)=>`<i style="width:${w}%;background:${i===1?v.accent:v["border-strong"]}"></i>`).join("")}</div></div></div><div class="tn"><span>${f.name}</span><span class="dots">${["light","dark"].map(m=>{const x=resolveTheme(f.id+":"+m);return `<i class="${f.id===fam&&m===mode?"on":""}" data-a="settheme" data-k="${f.id}:${m}" title="${m}" style="background:${m==="light"?x.bg:x.accent}"></i>`;}).join("")}<a>Edit</a></span></div></div>`;};
      return `<h2 class="set-page-h">Appearance</h2><p class="set-page-d">Theme, fonts and density. Changes apply immediately.</p>
        ${grp(`Theme<span style="flex:1"></span><span class="btn sm ghost">Import</span><span class="btn sm ghost">New from current</span>`,`<div class="thgrid">${FAMILIES.map(card).join("")}</div>`)}
        ${grp("Mode",row("Color mode","Each theme has a light and a dark variant",`<span class="seg">${["light","dark"].map(m=>`<span class="${m===mode?"on":""}" data-a="settheme" data-k="${fam}:${m}">${m==="light"?"Light":"Dark"}</span>`).join("")}<span>Follow Windows</span></span>`))}
        ${grp("Fonts & size",row("Interface size","Minimum 12 px, maximum 22 px",`<span class="stepper"><span>${ic("minus","s12")}</span><b>13 px</b><span>${ic("plus","s12")}</span></span>`)+row("CJK font","Chinese, Japanese and Korean glyphs",`<span class="select">Microsoft YaHei UI<span class="sp"></span>${ic("chd","s12")}</span>`)+row("Latin font","",`<span class="select">Segoe UI Variable<span class="sp"></span>${ic("chd","s12")}</span>`)+row("Monospace font","Sizes, dates and paths",`<span class="select">Cascadia Mono<span class="sp"></span>${ic("chd","s12")}</span>`)+row("List density","Row height 22 / 26 / 32 px",seg(["Compact","Default","Comfortable"],1)))}`;
    }
    if(t===1) return `<h2 class="set-page-h">Behavior</h2><p class="set-page-d">How clicks, drags and deletes behave.</p>
      ${grp("Mouse",row("Single click on an item","Double-click always opens",seg(["Select","Open"],0))+row("Drag between panes","Shift moves, Ctrl copies",seg(["Copy","Move"],0)))}
      ${grp("Safety",row("Delete key","Shift+Delete always asks first",seg(["Recycle","Ask first"],0))+row("Confirm closing a tab with running tasks","",'<span class="switch on"></span>'))}
      ${grp("Language",row("Interface language","Switches live, no restart",`<span class="select">English<span class="sp"></span>${ic("chd","s12")}</span>`)+row("Also available","",`<span class="muted" style="font-size:12px">简体中文 · 繁體中文 · 日本語 · 한국어 · Español · Deutsch · Français</span>`))}`;
    if(t===2) return `<h2 class="set-page-h">Menus</h2><p class="set-page-d">Choose and order the right-click menu. Drag ⋮⋮ to reorder.</p>
      ${grp("Source",row("Use the Windows shell menu","Show the full Explorer menu instead",'<span class="switch"></span>'))}
      <div class="set-group"><table class="tbl"><tr><th>Item</th><th>Category</th><th>Shows for</th><th style="text-align:right">On</th></tr>${[["Open","Open","Files & folders",1],["Cut","Clipboard","Files & folders",1],["Copy","Clipboard","Files & folders",1],["Paste","Clipboard","Blank area",1],["Delete","Modify","Files & folders",1],["Rename","Modify","Files & folders",1],["New folder","New","Blank area",1],["Properties","Properties","All",1],["Send to Quick Launch","Quick","Files & folders",1],["Add pane to the right","Layout","All",1],["Run as administrator","Open","Programs",0],["Open in Terminal","Open","Folders",0]].map(([a,b,c,on])=>`<tr><td>${a}</td><td class="muted">${b}</td><td class="muted">${c}</td><td style="text-align:right"><span class="switch ${on?"on":""}"></span></td></tr>`).join("")}</table></div>`;
    if(t===3) return `<h2 class="set-page-h">Keys</h2><p class="set-page-d">Windows shortcuts always work. The Yazi profile adds Vim-style keys on top.</p>
      <div class="set-group"><table class="tbl"><tr><th>Action</th><th>Windows</th><th>Yazi</th></tr>${[["Command palette","Ctrl P",":"],["Find files","Ctrl F","/"],["Rename","F2","r"],["Move to Recycle Bin","Delete","d"],["Delete permanently","Shift Delete","D"],["Copy","Ctrl C","y"],["Paste","Ctrl V","p"],["Toggle hidden","Ctrl H","."],["New tab","Ctrl T","t"],["Split right","Ctrl \\","w l"]].map(([a,w,y])=>`<tr><td>${a}</td><td><span class="kbd">${w}</span></td><td><span class="kbd">${y}</span></td></tr>`).join("")}</table></div>`;
    if(t===4) return `<h2 class="set-page-h">Advanced</h2><p class="set-page-d">yazi.toml options and external tools.</p>
      ${grp("yazi.toml · [mgr]",row("Show hidden (dot) files","",`<span class="switch ${this.showHidden?"on":""}"></span>`)+row("Directories first","",'<span class="switch on"></span>')+row("Sort by","",`<span class="select" style="width:160px">alphabetical<span class="sp"></span>${ic("chd","s12")}</span>`))}
      ${grp("Dependencies",[["OpenSSH","SFTP remote","available",1],["curl.exe","FTP / WebDAV / SMB","available",1],["tailcat","Peer transfer","bundled in zip; bare exe downloads once",1],["pdftoppm / mutool","PDF preview","optional — install poppler or mupdf",0]].map(([a,b,c,ok])=>row(`<span style="display:flex;gap:8px;align-items:center"><span class="dot ${ok?"ok":"warn"}"></span>${a}</span>`,b,`<span class="muted" style="font-size:12px">${c}</span>`)).join(""))}`;
    return `<div style="display:flex;flex-direction:column;align-items:center;text-align:center;padding:36px 0 10px"><div style="width:64px;height:64px;border-radius:16px;background:var(--o-surface);display:grid;place-items:center;border:1px solid var(--o-border);color:var(--o-text)"><div style="width:42px">${owlSVG()}</div></div><h2 style="margin:12px 0 2px;font-size:18px">OwlCommander</h2><div class="muted mono" style="font-size:12px">${DLVER()} · x64 · portable</div><div style="display:flex;gap:8px;margin-top:16px"><span class="btn sm primary">Check for updates</span><span class="btn sm">Third-party notices</span></div></div>`;
  }
  allFiles(){const out=[];const walk=(n,path)=>{for(const k of n.kids||[]){const p=path+"\\"+k.n;out.push({n:k,path,full:p});if(k.dir)walk(k,p);}};for(const d of Object.values(this.fs.drives))walk(d,d.n);return out;}
  trashRows(){
    const o=this.ovl; if(!o||o.k!=="trash") return "";
    const list=o.tab?this.fs.recycle:(this.sysTrash||[]), q=(o.q||"").toLowerCase();
    const rows=list.map((n,i)=>({n,i})).filter(({n})=>!q||n.n.toLowerCase().includes(q)||(n.from||"").toLowerCase().includes(q));
    if(!rows.length) return `<tr><td colspan="5" class="muted" style="text-align:center;padding:18px">${tUI("Recycle Bin is empty")||"Recycle Bin is empty"}</td></tr>`;
    return rows.map(({n,i})=>`<tr><td data-a="trrow" data-i="${i}" style="text-align:center"><span class="check ${o.sel.has(n)?"on":""}">${o.sel.has(n)?ic("check","s12"):""}</span></td><td data-a="trrow" data-i="${i}"><span style="display:inline-flex;align-items:center;gap:8px">${fileIcon(n)}${esc(n.n)}</span></td><td class="muted" data-a="trrow" data-i="${i}">${esc(n.from||"")}</td><td class="muted" data-a="trrow" data-i="${i}">${esc(n.when||n.m||"")}</td><td class="mono" style="text-align:right" data-a="trrow" data-i="${i}">${n.dir?"":fmtSize(treeSize(n))}</td></tr>`).join("");
  }
  /* query syntax (same as the app): a b = AND · not:x · ext:pdf · name:x · rx:pattern ·
     re:pattern (rest of the line) · a | b = OR groups */
  parseGroup(q){
    const p={terms:[],exts:[],names:[],not:[],rx:null};
    let rest=q.trim();
    const m=rest.match(/(?:^|\s)re:(.+)$/i);
    if(m){rest=rest.slice(0,m.index);try{p.rx=new RegExp(m[1],"i");}catch(e){p.rx=null;}}
    for(const tk of rest.split(/\s+/).filter(Boolean)){
      if(/^ext:/i.test(tk)) p.exts.push(tk.slice(4).toLowerCase().replace(/^\./,""));
      else if(/^name:/i.test(tk)) p.names.push(tk.slice(5).toLowerCase());
      else if(/^not:/i.test(tk)) p.not.push(tk.slice(4).toLowerCase());
      else if(/^rx:/i.test(tk)){try{p.rx=new RegExp(tk.slice(3).replace(/\\x20/g," "),"i");}catch(e){}}
      else p.terms.push(tk.toLowerCase());
    }
    return p;
  }
  parseSq(q){
    const gs=String(q||"").split(/\s+\|\s+/).map(g=>this.parseGroup(g));
    const p=gs[0]; p.or=gs.slice(1); return p;
  }
  matchFile(f,pq,o){
    const nl=f.n.n.toLowerCase();
    if(pq.exts.length&&!pq.exts.includes(extOf(f.n.n))) return null;
    if(pq.names.length&&!pq.names.every(x=>nl.includes(x))) return null;
    if(o.mode===0){
      if(o.kind===1&&!f.n.dir&&!f.n.zip) return null;
      if(o.kind===2&&(f.n.dir||f.n.zip)) return null;
      if(!pq.terms.length&&!pq.names.length&&!pq.exts.length&&!pq.rx) return null;
      if(pq.terms.length&&!pq.terms.every(t=>nl.includes(t))) return null;
      if(pq.not.length&&pq.not.some(t=>nl.includes(t))) return null;
      if(pq.rx&&!pq.rx.test(f.n.n)) return null;
      return {n:f.n,path:f.path};
    }
    if(f.n.dir||f.n.zip) return null;
    const lines=f.n.ct||f.n.md; if(!lines) return null;
    if(!pq.terms.length&&!pq.rx&&!pq.not.length) return {n:f.n,path:f.path};
    const text=lines.join("\n").toLowerCase();
    if(pq.terms.length&&!pq.terms.every(t=>text.includes(t))) return null;
    if(pq.not.length&&pq.not.some(t=>text.includes(t))) return null;
    let li=0,ctx="";
    lines.forEach((l,i)=>{if(li)return;const hit=pq.rx?pq.rx.test(l):pq.terms.some(t=>l.toLowerCase().includes(t));if(hit){li=i+1;ctx=l.trim();}});
    if(pq.rx&&!li) return null;
    if(!li){li=Math.max(1,lines.findIndex(l=>l.trim())+1);ctx=(lines[li-1]||"").trim();}
    return {n:f.n,path:f.path,line:li,ctx};
  }
  searchCompute(){
    const o=this.ovl, pq=o.pq=this.parseSq(o.q), sc=o.scope||{k:"all"};
    let files=this.allFiles();
    if(sc.k==="drive") files=files.filter(f=>f.full===sc.v||f.full.startsWith(sc.v+"\\"));
    else if(sc.k==="folder") files=files.filter(f=>f.path===sc.v||f.path.startsWith(sc.v+"\\"));
    if(o.mode===2){ /* duplicates: same name + same size, grouped */
      const m=new Map();
      for(const f of files){ if(f.n.dir||f.n.zip) continue; const k=f.n.n+"|"+(f.n.s||0); if(!m.has(k)) m.set(k,[]); m.get(k).push(f); }
      const out=[]; let g=0;
      for(const arr of m.values()){ if(arr.length<2) continue; g++; arr.forEach(f=>out.push({n:f.n,path:f.path,dupe:g})); }
      return out.slice(0,50);
    }
    const gs=[pq,...(pq.or||[])], out=[];
    for(const f of files){ for(const g of gs){ const h=this.matchFile(f,g,o); if(h){out.push(h);break;} } }
    if(o.mode===0&&o.sort===1) out.sort((a,b)=>b.n.m.localeCompare(a.n.m));
    if(o.mode===0&&o.sort===2) out.sort((a,b)=>(b.n.s||0)-(a.n.s||0));
    return out.slice(0,50);
  }
  /* advanced builder: the typed word becomes a condition chip */
  advAdd(w){
    const o=this.ovl; if(!o||o.k!=="search") return;
    o.conds=o.conds||[];
    const lab=/^not:/i.test(w)?"not "+w.slice(4):/^ext:/i.test(w)?"type "+w.slice(4):"contains "+w;
    if(!o.conds.some(c=>c.key==="w:"+w)) o.conds.push({key:"w:"+w,label:lab,frag:w});
    const i=this.root.querySelector(".sp-in input"); if(i) i.value="";
    if(o.mode===0) o.mode=1;
    this.composeConds(o); this.render();
  }
  /* advanced builder → query text: AND joins with spaces, OR with " | " */
  composeConds(o){
    const parts=(o.conds||[]).map(c=>c.frag);
    o.q=o.op===1?parts.join(" | "):parts.join(" ");
    o.needScan=true; o.pq=null; o.ix=0; o.gen=(o.gen||0)+1;
  }
  searchHits(q){
    const o=this.ovl;
    if((!q||!q.trim())&&o.mode!==2){o.hits=null;o.scanning=false;return `<div class="cmd-g">${tUI("Type to search")||"Type to search"} · name: · ext: · not: · rx:</div>`;}
    if(o.needScan){
      o.needScan=false;
      if(o.mode===1){ /* a content scan takes a beat — the spinner + deferred fill demo streaming */
        o.scanning=true;o.hits=null;const g=o.gen=(o.gen||0)+1;
        this.later(300,()=>{if(this.ovl===o&&o.gen===g){o.scanning=false;o.hits=this.searchCompute();this.searchRefresh();}});
      } else {o.scanning=false;o.hits=this.searchCompute();}
    }
    if(o.hits) o.ix=Math.min(o.ix||0,Math.max(0,o.hits.length-1));
    return this.searchRows();
  }
  searchRows(){
    const o=this.ovl, hits=o.hits||[];
    let h=o.scanning?`<div class="cmd-g"><span class="spin"></span> ${tUI("Searching…")||"Searching…"}</div>`:"";
    if(!hits.length) return h+(o.scanning?"":`<div class="cmd-g">${tUI("No results")||"No results"}</div>`);
    const pq=o.pq||this.parseSq(o.q||""), term=pq.terms[0]||pq.names[0];
    const hl=n=>{if(!term)return esc(n);const i=n.toLowerCase().indexOf(term);return i<0?esc(n):esc(n.slice(0,i))+"<em>"+esc(n.slice(i,i+term.length))+"</em>"+esc(n.slice(i+term.length));};
    if(o.mode===1){
      const terms=[...(pq.terms||[]),...((pq.or||[]).flatMap(g=>g.terms||[]))].filter(Boolean);
      const re=terms.length?new RegExp("("+terms.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("|")+")","ig"):null;
      const mark=t=>re?esc(t).replace(re,m=>"<em>"+m+"</em>"):esc(t);
      return h+hits.map((f,i)=>{
        const lines=f.n.ct||f.n.md||[], li=Math.max(0,(f.line||1)-1), a=Math.max(0,li-1), b=Math.min(lines.length,li+2);
        const ex=lines.slice(a,b).map((l,k)=>{const n=a+k,m=n===li;return `<div class="xl ${m?"m":""}"><i>${n+1}</i><span>${m?mark(l):esc(l)||"&nbsp;"}</span></div>`;}).join("");
        return `<div class="ci ctx hit ${i===o.ix?"hl":""}" data-a="hit" data-i="${i}" title="${esc(f.path)}\\${esc(f.n.n)}"><span class="ss-num">${i+1}</span><span class="ico">${fileIcon(f.n)}</span><span class="tx"><b>${esc(f.n.n)}</b><small>${esc(f.path)}</small><div class="xc">${ex}</div></span><span class="sz">${fmtSize(f.n.s||0)}</span></div>`;}).join("");
    }
    return h+hits.map((f,i)=>`<div class="ci two hit ${i===o.ix?"hl":""}" data-a="hit" data-i="${i}" title="${esc(f.path)}\\${esc(f.n.n)}"><span class="ss-num">${i+1}</span><span class="ico">${fileIcon(f.n)}</span><span class="tx"><b>${hl(f.n.n)}</b><span>${o.mode===2&&f.dupe?`#${f.dupe} · ${esc(f.path)}`:o.mode===1&&f.line?`L${f.line} · ${esc(f.ctx)}`:esc(f.path)}</span></span><span class="sz">${f.n.dir?"":fmtSize(f.n.s||0)}</span></div>`).join("");
  }
  bulkName(n,o,i){
    const rep=(o.rep||"").replace(/#+/g,m=>String(i+1).padStart(Math.max(2,m.length),"0"));
    if(!o.find) return n;
    const k=n.toLowerCase().indexOf(o.find.toLowerCase());
    return k<0?n:n.slice(0,k)+rep+n.slice(k+o.find.length);
  }
  bulkRows(rows){
    return rows.map(([a,b])=>`<tr><td class="mono">${esc(a)}</td><td class="muted">→</td><td class="mono ${a===b?"muted":""}" style="${a===b?"":"color:var(--o-accent);font-weight:600"}">${esc(b)}</td></tr>`).join("");
  }
  searchRefresh(){
    if(!this.ovl||this.ovl.k!=="search") return;
    const l=this.root.querySelector("#spl"); if(l) l.innerHTML=this.searchRows();
    const f=this.root.querySelector(".sfoot"); if(f) f.innerHTML=this.searchFoot();
  }
  searchFoot(){
    const o=this.ovl; if(!o||((!o.q||!o.q.trim())&&o.mode!==2)) return tUI("Type to search")||"Type to search";
    const n=o.hits?o.hits.length:0;
    return `${n} of ${n}${o.scanning?"…":""} · ${o.mode===1?"content":o.mode===2?"duplicates":"index"}`;
  }
  palCmds(){return [...PAL,...FAMILIES.map(f=>["Theme: "+f.name,"th:"+f.id,""]),["Settings","settings","Ctrl+,"],["Keyboard help","help","F1"]];}
  palHits(q){
    const ql=q.toLowerCase(), cmds=this.palCmds().filter(c=>!ql||c[0].toLowerCase().includes(ql)).slice(0,10);
    this.ovl.hits=cmds; this.ovl.ix=Math.min(this.ovl.ix||0,Math.max(0,cmds.length-1));
    const re=q?new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),"ig"):null;
    return cmds.map((c,i)=>`<div class="ci hit ${i===this.ovl.ix?"hl":""}" data-a="hit" data-i="${i}"><span class="tx"><b>${re?esc(c[0]).replace(re,m=>`<em>${m}</em>`):esc(c[0])}</b></span>${c[2]?`<span class="kbd">${c[2]}</span>`:""}</div>`).join("")||`<div class="cmd-g">No command</div>`;
  }

  /* =================== actions =================== */
  selNames(p=this.A){return [...p.sel].filter(n=>n!=="..");}
  addPane(where){
    const T=this.T,p=this.A; if(T.panes.length>=4){this.msg="this demo stops at 4 panes (the app goes to 6)";return;}
    const np=pane(p.path,p.cur&&p.cur!==".."?p.cur:null), before=where==="l"||where==="u", at=before?T.ap:T.ap+1;
    T.panes.splice(at,0,np); T.ap=at; const n=T.panes.length, vert=where==="u"||where==="b";
    T.layout=n===2?(vert?"col":"row"):n===3?(vert?"tee":(T.layout==="col"?"tee":"row")):"grid";
    this.msg=`pane added ${{l:"to the left",r:"to the right",u:"above",b:"below"}[where]}`;
  }
  act(k,extra={}){
    const p=this.A, T=this.T;
    if(k.startsWith("m:")){this.ovl={k:"menu",m:k.slice(2),x:extra.x??400,y:extra.y??80};return this.render();}
    if(k.startsWith("s:")){const s=k.slice(2); if(s==="rev") p.asc=!p.asc; else {p.asc=p.sort===s?!p.asc:true;p.sort=s;} return this.render();}
    const TOOLMSG={chk:"Create checksums",chkv:"Verify checksums",split:"Split file",combine:"Combine files",cmp:"Compare contents",sync:"Synchronize directories"};
    if(TOOLMSG[k]){this.ovl=null;this.msg=TOOLMSG[k]+" — runs as a background task";return this.render();}
    switch(k){
      case "back": if(p.hi>0){p.hi--;this.nav(p,p.hist[p.hi],{hist:false});} break;
      case "fwd": if(p.hi<p.hist.length-1){p.hi++;this.nav(p,p.hist[p.hi],{hist:false});} break;
      case "up": {const par=this.parentOf(p.path); if(par) this.nav(p,par);} break;
      case "refresh": this.msg="refreshed"; break;
      case "hidden": this.showHidden=!this.showHidden; this.msg=this.showHidden?"showing hidden items":"hiding hidden items"; break;
      case "selall": this.items(p).forEach(n=>p.sel.add(n.n)); this.msg="selected the whole list"; break;
      case "clearsel": p.sel=new Set(); break;
      case "copy": case "cut": {const names=this.selNames(); if(!names.length) break; this.clip={kind:k,from:p.path,names}; this.msg=`${k==="copy"?"copied":"cut"} ${names.length} item${names.length>1?"s":""}`;} break;
      case "paste": this.paste(); return;
      case "delete": this.del(); return;
      case "undo": this.doUndo(); return;
      case "redo": this.msg="nothing to redo"; break;
      case "rename": {const n=this.selNames()[0]; if(n&&p.view!=="grid") this.ren={p:T.ap,n};} break;
      case "bulkr": {const names=this.selNames(); if(names.length<2){this.msg="select two or more items to rename in bulk";break;}
        this.ovl={k:"bulkr",names,find:"",rep:""}; return this.render();}
      case "open": if(p.cur) return this.open(p,p.cur); break;
      case "openwith": this.msg="open with: Edit · VS Code · Notepad"; break;
      case "newdir": case "newfile": {const node=this.get(p.path); if(!node||p.path.startsWith("sftp://")&&false) break; let base=k==="newdir"?"New folder":"New file.txt",nm=base,i=2; while((node.kids||[]).some(x=>x.n===nm)) nm=k==="newdir"?`${base} (${i++})`:`New file (${i++}).txt`; (node.kids=node.kids||[]).push(k==="newdir"?D(nm,[],"2026-10-08 10:00"):F(nm,0,"2026-10-08 10:00")); p.sel=new Set([nm]); p.cur=nm; p.view="list"; this.ren={p:T.ap,n:nm};} break;
      case "ql": {const n=p.cur&&p.cur!==".."?p.cur:null; if(n) this.ovl={k:"ql",path:this.join(p.path,n)};} break;
      case "help": this.ovl={k:"help"}; break;
      case "remote": this.nav(p,"sftp://nas.local/volume1/music"); this.msg="connected · alex@nas.local:22"; this.log("Connected to nas.local","info"); break;
      case "scan": {const s=fmtSize(treeSize(this.get(p.path)));this.msg=`disk usage · ${this.segs(p.path).pop()} · ${s}`;} break;
      case "shell": this.msg="shell: type a command, $@ = selection"; break;
      case "palette": this.ovl={k:"palette",q:"",ix:0}; break;
      case "search": {if(this.ovl&&this.ovl.k==="search") break; this.recordSearch(); const L=this.lastSearch||{};
        this.ovl={k:"search",q:L.q||"",mode:L.mode||0,scope:L.scope?{...L.scope}:{k:"all"},kind:L.kind||0,sort:L.sort||0,ix:0,hits:null,needScan:true,gen:0};} break;
      case "keymap": case "wk": this.ovl={k:"wk"}; break;
      case "copypath": this.msg="copied path: "+(p.cur&&p.cur!==".."?this.join(p.path,p.cur):p.path); break;
      case "recycle": this.ovl={k:"trash",tab:this.fs.recycle.length?1:0,sel:new Set(),q:""}; break;
      case "empty": this.msg=this.fs.recycle.length?"Empty Recycle Bin asks to confirm first":"Recycle Bin is already empty"; break;
      case "symlink": case "hardlink": case "relsym": this.msg=`${k==="hardlink"?"hard link":k==="relsym"?"relative symlink":"symlink"} created`; break;
      case "bulkc": case "bulkr": case "extract": this.msg={bulkc:"bulk create…",bulkr:"bulk rename…",extract:"extracting…"}[k]; break;
      case "winmenu": this.msg="Windows context menu"; break;
      case "props": this.msg="Windows Properties dialog"; break;
      case "qlaunch": this.msg="Added to Quick Launch"; this.log("Added to Quick Launch","info"); break;
      case "addl": this.addPane("l"); break; case "addr": this.addPane("r"); break; case "addu": this.addPane("u"); break; case "addb": this.addPane("b"); break;
      case "closep": if(T.panes.length>1){T.panes.splice(T.ap,1);T.ap=Math.min(T.ap,T.panes.length-1);const n=T.panes.length;T.layout=n===3?"tee":n===2?(T.layout==="col"?"col":"row"):"row";this.msg="pane closed";} break;
      case "eq": this.msg="panes equalized"; break;
      case "filter": p.filterOn=true; p.filterFocus=true; break;
      case "vlist": p.view="list"; break;
      case "vgrid": p.view="grid"; this.ren=null; break;
      case "vtree": this.leftOpen=true; this.side=this.side==="tree"?"places":"tree"; break;
      case "left": this.leftOpen=!this.leftOpen; break;
      case "preview": this.preview=!this.preview; break;
      case "bottom": this.bottom=!this.bottom; this.ovl=null; break;
      case "settings": this.ovl={k:"settings"}; break;
      case "tabnew": this.tabs.push({title:"alex",tint:null,panes:[pane("C:\\Users\\alex")],ap:0}); this.tab=this.tabs.length-1; break;
      case "tabclose": if(this.tabs.length>1&&!T.pin){this.tabs.splice(this.tab,1);this.tab=Math.max(0,this.tab-1);} break;
      case "theme": {const [f,m]=this.theme.split(":");selectTheme(f+":"+(m==="light"?"dark":"light"));} return;
      case "gdl": this.nav(p,"C:\\Users\\alex\\Downloads"); break;
      case "gdesk": this.nav(p,"C:\\Users\\alex\\Desktop"); break;
      case "ghome": this.nav(p,"C:\\Users\\alex"); break;
      default: if(k.startsWith("th:")) return selectTheme(k.slice(3)+":"+this.theme.split(":")[1]);
    }
    this.render();
  }
  paste(){
    const c=this.clip,p=this.A; if(!c) return;
    const dst=this.get(p.path), src=this.get(c.from); if(!dst||!src) return;
    const nodes=c.names.map(n=>(src.kids||[]).find(k=>k.n===n)).filter(Boolean); if(!nodes.length) return;
    const total=nodes.reduce((a,n)=>a+treeSize(n),0);
    const task={label:`${c.kind==="cut"?"Move":"Copy"} ${nodes.length} item${nodes.length>1?"s":""}`,detail:`${this.segs(c.from).pop()} → ${this.segs(p.path).pop()} · ${fmtSize(total)}`,pct:0,icon:c.kind==="cut"?"cut":"copy"};
    this.tasks.unshift(task); this.msg=task.label+" started";
    const step=()=>{task.pct=Math.min(100,task.pct+7+Math.random()*9);
      if(task.pct>=100){
        for(const n of nodes){let nm=n.n,i=2;while((dst.kids||[]).some(x=>x.n===nm)) nm=n.n.replace(/(\.[^.]+)?$/,m=>` (${i++})${m||""}`);(dst.kids=dst.kids||[]).push({...JSON.parse(JSON.stringify(n)),n:nm});}
        if(c.kind==="cut"){src.kids=src.kids.filter(k=>!c.names.includes(k.n));this.clip=null;}
        this.msg=`${task.label} done`; this.log(`${task.label} → ${this.segs(p.path).pop()}`); this.showToast(`${task.label} done`,task.detail);
      } else this.later(120,step);
      this.render();};
    this.later(150,step); this.render();
  }
  showToast(t,sub,undo=false){this.toast={t,sub,undo};clearTimeout(this._tt);this._tt=setTimeout(()=>{this.toast=null;this.render();},3600);}
  del(){
    const p=this.A,node=this.get(p.path),names=this.selNames(); if(!names.length||!node) return;
    const removed=node.kids.filter(k=>names.includes(k.n)); node.kids=node.kids.filter(k=>!names.includes(k.n));
    removed.forEach(x=>{x.from=p.path;x.when=new Date().toISOString().slice(0,16).replace("T"," ");});
    this.fs.recycle.push(...removed); this.undo.push({k:"del",path:p.path,nodes:removed});
    const nxt=this.items(p)[0]; p.sel=new Set(nxt?[nxt.n]:[]); p.cur=nxt?nxt.n:null;
    const label=`Moved ${removed.length} item${removed.length>1?"s":""} to Recycle Bin`;
    this.msg=label; this.log(label); this.showToast(label,removed.map(x=>x.n).join(", "),true);
    this.render();
  }
  doUndo(){
    const u=this.undo.pop(); if(!u){this.msg="nothing to undo";return this.render();}
    if(u.k==="del"){const n=this.get(u.path); n.kids.push(...u.nodes); this.fs.recycle=this.fs.recycle.filter(x=>!u.nodes.includes(x)); const p=this.A; if(p.path===u.path){p.sel=new Set(u.nodes.map(x=>x.n));p.cur=u.nodes[0].n;} this.msg=`restored ${u.nodes.length} item${u.nodes.length>1?"s":""}`; this.log(this.msg,"rotate");}
    this.toast=null; this.render();
  }
  commitRename(v){
    const r=this.ren; if(!r) return; this.ren=null; const p=this.T.panes[r.p]; if(!p) return this.render(); const node=this.get(p.path), it=(node.kids||[]).find(k=>k.n===r.n);
    v=(v||"").trim(); if(it&&v&&v!==r.n&&!node.kids.some(k=>k.n===v)){it.n=v;p.sel=new Set([v]);p.cur=v;this.msg=`renamed to ${v}`;this.log(`Renamed to ${v}`,"pencil");}
    this.render();
  }
  commitTabRename(v){const i=this.renTab;this.renTab=null;const T=this.tabs[i],t=(v||"").trim();if(T&&t&&t!==T.title){T.title=t;T.named=true;}this.render();}
  clickRow(pi,name,e){
    const T=this.T; T.ap=pi; const p=T.panes[pi];
    if(name===".."){p.sel=new Set([".."]);p.cur="..";return this.render();}
    if(e.shiftKey&&p.anchor){const names=this.items(p).map(n=>n.n),a=names.indexOf(p.anchor),b=names.indexOf(name);if(a>=0&&b>=0){p.sel=new Set(names.slice(Math.min(a,b),Math.max(a,b)+1));}}
    else if(e.ctrlKey||e.metaKey){p.sel.has(name)?p.sel.delete(name):p.sel.add(name);p.anchor=name;}
    else {p.sel=new Set([name]);p.anchor=name;}
    p.cur=name; this.render();
  }
  move(d){
    const p=this.A,names=(this.parentOf(p.path)&&p.view!=="grid"?[".."]:[]).concat(this.items(p).map(n=>n.n)); if(!names.length) return;
    let i=names.indexOf(p.cur); i=clamp(i<0?0:i+d,0,names.length-1); p.cur=names[i]; p.sel=new Set([p.cur]); p.anchor=p.cur; this.render();
  }
  enter(){const p=this.A; if(!p.cur) return; if(p.cur==="..") return this.act("up"); this.open(p,p.cur);}
  runHit(i){
    const o=this.ovl; if(!o||!o.hits||!o.hits[i]) return;
    if(o.k==="search") this.searchAct("shrev",i);
    else {const c=o.hits[i];this.ovl=null;this.act(c[1]);}
  }
  searchAct(what,i){
    const o=this.ovl; if(!o||o.k!=="search") return;
    const h=(o.hits||[])[i!=null?i:(o.ix||0)]; if(!h){this.render();return;}
    if(what==="shopen"){
      this.ovl=null;
      if(h.n.dir||h.n.zip){this.nav(this.A,this.join(h.path,h.n.n));this.msg="";}
      else this.ovl={k:"ql",path:this.join(h.path,h.n.n)};
      return this.render();
    }
    if(what==="shpane"){
      const other=this.T.panes.find(x=>x!==this.A);
      if(!other){this.msg=tUI("needs a second pane — split the window first")||"needs a second pane — split the window first";return this.render();}
      this.ovl=null; this.nav(other,h.path,{sel:h.n.n}); this.msg="opened in the other pane"; return this.render();
    }
    if(what==="shpath"){o.ctx=null;this.msg="copied: "+this.join(h.path,h.n.n);return this.render();}
    if(what==="shmatch"){o.ctx=null;this.msg="copied: "+(h.ctx||h.n.n);return this.render();}
    this.ovl=null; this.nav(this.A,h.path,{sel:h.n.n}); this.msg=`revealed ${h.n.n}`; this.render();
  }
  /* =================== events =================== */
  bind(){
    const r=this.root, pos=e=>{const b=r.getBoundingClientRect(),k=this.W/(b.width||this.W);return {x:(e.clientX-b.left)*k,y:(e.clientY-b.top)*k};};
    const below=el=>{const q=this.at(el,0,1);return {x:q.x,y:q.y+4};};
    r.addEventListener("mousedown",e=>{ if(!e.target.closest("input")) r.focus({preventScroll:true}); });
    r.addEventListener("click",e=>{
      const t=e.target.closest("[data-a]");
      /* a search popup's pick/context mini-menu dismisses on any other click */
      if(this.ovl&&this.ovl.k==="search"&&(this.ovl.pick||this.ovl.ctx)&&(!t||!["sspick","ssdir","ssctx"].includes(t.dataset.a))){
        this.ovl.pick=false;this.ovl.ctx=null;
        if(!t){this.render();return;}
      }
      if(!t) return; const a=t.dataset.a, ds=t.dataset;
      if(this.ren&&!e.target.closest(".row input")) return this.commitRename(r.querySelector(".row input")?.value);
      if(this.renTab!=null&&!e.target.closest(".tabin")) return this.commitTabRename(r.querySelector(".tabin")?.value);
      /* clicks inside a live rename input must not fall through to the
         row/tab actions — those re-render and would reset the caret */
      if(a==="tab"&&this.renTab===+ds.i) return;
      if(a==="row"&&this.ren&&this.ren.p===+ds.p&&this.ren.n===ds.n) return;
      switch(a){
        case "ssrun": {const s=this.savedSearches[+ds.i]; if(s){this.ovl={k:"search",q:s.q,mode:s.mode,scope:{...s.scope},kind:0,sort:0,ix:0,hits:null,needScan:true,gen:0};this.render();}} break;
        case "ssdel": e.stopPropagation(); this.savedSearches.splice(+ds.i,1); this.render(); break;
        case "ssscope": {const o=this.ovl; if(!o) break; const k=ds.k;
          o.scope=k==="drive"?{k:"drive",v:ds.v}:k==="folder"?{k:"folder",v:ds.v||this.A.path}:{k:"all"};
          o.ix=0;o.needScan=true;o.pq=null;o.pick=false;o.ctx=null; this.render();} break;
        case "sspick": {const o=this.ovl; if(o){o.pick=!o.pick;o.ctx=null;this.render();}} break;
        case "ssdir": {const o=this.ovl; if(o){o.scope={k:"folder",v:ds.v};o.pick=false;o.ix=0;o.needScan=true;o.pq=null;this.render();}} break;
        case "ssmode": {const o=this.ovl; if(o){o.mode=+ds.v;o.ix=0;o.hits=null;o.needScan=true;o.pq=null;o.scanning=false;o.gen=(o.gen||0)+1;this.render();}} break;
        case "sskind": {const o=this.ovl; if(o){o.kind=+ds.v;o.ix=0;o.needScan=true;this.render();}} break;
        case "sssort": {const o=this.ovl; if(o){const v=+ds.v;o.sort=o.sort===v?0:v;o.needScan=true;this.render();}} break;
        case "ssctx": {const o=this.ovl; if(!o||t.classList.contains("dis")) break; const i=o.ctx?o.ctx.i:(o.ix||0); this.searchAct(ds.k,i);} break;
        case "tab": this.tab=+ds.i; this.ovl=null; this.render(); break;
        case "tabx": e.stopPropagation(); if(this.tabs.length>1&&!this.tabs[+ds.i].pin){this.tabs.splice(+ds.i,1);if(this.tab>=+ds.i)this.tab=Math.max(0,this.tab-1);this.render();} break;
        case "tabadd": this.act("tabnew"); break;
        case "tb": {const k=ds.k; if(k.startsWith("m:")) this.act(k,below(t)); else {this.ovl=null; this.act(k);} } break;
        case "theme": case "settings": case "left": case "preview": case "bottom": if(a!=="bottom") this.ovl=null; this.act(a); break;
        case "tasks": this.ovl=this.ovl&&this.ovl.k==="tasks"?null:{k:"tasks"}; this.render(); break;
        case "actab": this.acTab=+ds.i; this.render(); break;
        case "side": this.side=ds.k; this.render(); break;
        case "fopen": {this.ovl={k:"ql",path:ds.path};this.render();} break;
        case "gtoggle": {const g=this.anyGroup(ds.g); if(g){g.open=g.open===false;this.render();}} break;
        case "gtint": {e.stopPropagation(); const q=pos(e); this.ovl={k:"gtint",g:ds.g,x:Math.min(q.x,this.W-210),y:q.y+8}; this.render();} break;
        case "gset": {const g=this.anyGroup(ds.g); if(g) g.color=ds.c; this.ovl=null; this.msg="group tinted — its folders carry the colour in the file list"; this.render();} break;
        case "gdel": {const i=this.groups.findIndex(x=>x.id===ds.g); if(i>=0) this.groups.splice(i,1); this.ovl=null; this.render();} break;
        case "gnew": {const COL=["#8e4ec6","#f76b15","#30a46c","#e93d82"]; const n=this.groups.length+1; this.groups.push({id:"g"+Date.now(),name:"Group "+n,color:COL[n%COL.length],open:true,items:[]}); this.render();} break;
        case "app": {const [n]=this.apps[+ds.i]||[]; const names=this.selNames(); this.msg=names.length?`opened ${names[0]}${names.length>1?` +${names.length-1}`:""} with ${n}`:`launched ${n}`; this.render();} break;
        case "ssadv": {const o=this.ovl; if(o){o.adv=!o.adv; if(o.adv&&!o.conds){o.conds=[];o.op=0;} this.render();}} break;
        case "ssop": {const o=this.ovl; if(o){o.op=+ds.v; this.composeConds(o); this.render();}} break;
        case "sscx": {const o=this.ovl; if(o&&o.conds){o.conds.splice(+ds.i,1); this.composeConds(o); this.render();}} break;
        case "sspat": {const o=this.ovl; if(!o) break; o.conds=o.conds||[]; const key="p:"+ds.l, i=o.conds.findIndex(c=>c.key===key);
          if(i>=0) o.conds.splice(i,1); else o.conds.push({key,label:ds.l,frag:"rx:"+ds.p.replace(/ /g,"\\x20")});
          if(o.mode===0) o.mode=1; this.composeConds(o); this.render();} break;
        case "bkapply": {const o=this.ovl; if(!o||o.k!=="bulkr") break; const p=this.A, node=this.get(p.path); let n=0;
          o.names.forEach((nm,i)=>{const to=this.bulkName(nm,o,i); const kid=(node.kids||[]).find(k=>k.n===nm); if(kid&&to!==nm&&!(node.kids||[]).some(k=>k.n===to)){kid.n=to;n++;}});
          p.sel=new Set(o.names.map((nm,i)=>this.bulkName(nm,o,i))); this.ovl=null; this.msg=`renamed ${n} item${n===1?"":"s"}`; this.log(this.msg,"pencil"); this.render();} break;
        case "place": this.nav(this.A,ds.path); this.render(); break;
        case "crumb": this.T.ap=+ds.p; this.nav(this.T.panes[+ds.p],ds.path); this.render(); break;
        case "sort": {const p=this.T.panes[+ds.p];if(p.sort===ds.k)p.asc=!p.asc;else{p.sort=ds.k;p.asc=true;}this.render();} break;
        case "filter": this.T.ap=+ds.p; this.act("filter"); break;
        case "filterx": {const p=this.T.panes[+ds.p];p.filter="";p.filterOn=false;this.render();} break;
        case "row": this.clickRow(+ds.p,ds.n,e); break;
        case "pane": if(this.T.ap!==+ds.p){this.T.ap=+ds.p;this.render();} break;
        case "close": this.ovl=null; this.render(); break;
        case "ctxdo": if(t.classList.contains("dis")) break; this.ovl=null; this.act(ds.k); break;
        case "hit": this.runHit(+ds.i); break;
        case "settab": this.setTab=+ds.i; this.render(); break;
        case "settheme": e.stopPropagation(); selectTheme(ds.k); break;
        case "undo": this.doUndo(); break;
        case "trtab": {const o=this.ovl; if(o&&o.k==="trash"){o.tab=+ds.i;o.sel=new Set();} this.render();} break;
        case "trrow": {const o=this.ovl; if(!o||o.k!=="trash") break; const list=o.tab?this.fs.recycle:this.sysTrash, n=list[+ds.i]; if(n){o.sel.has(n)?o.sel.delete(n):o.sel.add(n);} this.render();} break;
        case "trr": {const o=this.ovl; if(!o||o.k!=="trash"||!o.sel.size) break; const n0=o.sel.size;
          if(o.tab){ for(const n of o.sel){const dst=this.get(n.from)||this.get("C:\\Users\\alex"); if(dst){(dst.kids=dst.kids||[]).push(n);}} this.fs.recycle=this.fs.recycle.filter(x=>!o.sel.has(x)); }
          else this.sysTrash=this.sysTrash.filter(x=>!o.sel.has(x));
          o.sel=new Set(); this.msg=`restored ${n0} item${n0>1?"s":""}`; this.log(this.msg,"rotate"); this.render();} break;
        case "trp": {const o=this.ovl; if(!o||o.k!=="trash"||!o.sel.size) break; const n0=o.sel.size;
          if(o.tab) this.fs.recycle=this.fs.recycle.filter(x=>!o.sel.has(x)); else this.sysTrash=this.sysTrash.filter(x=>!o.sel.has(x));
          o.sel=new Set(); this.msg=`deleted ${n0} item${n0>1?"s":""} permanently`; this.render();} break;
        case "tre": {const o=this.ovl; if(!o||o.k!=="trash") break;
          if(o.tab) this.fs.recycle=[]; else this.sysTrash=[];
          o.sel=new Set(); this.msg="Recycle Bin emptied"; this.log(this.msg,"trash"); this.render();} break;
        case "toastx": this.toast=null; this.render(); break;
        case "say": this.msg=ds.m; this.render(); break;
      }
    });
    r.addEventListener("dblclick",e=>{
      const tb=e.target.closest("[data-a=tab]"); if(tb){const i=+tb.dataset.i; if(!this.tabs[i].pin){this.renTab=i;this.render();} return;}
      const t=e.target.closest("[data-a=row]"); if(!t) return; const p=this.T.panes[+t.dataset.p]; if(t.dataset.n==="..") this.act("up"); else this.open(p,t.dataset.n);
    });
    r.addEventListener("contextmenu",e=>{e.preventDefault();
      if(e.target.closest(".layer")){
        /* right-click a search result → its own action menu, search stays open */
        const hit=e.target.closest(".hit"), o=this.ovl;
        if(hit&&o&&o.k==="search"&&o.hits){
          const cmd=r.querySelector(".cmd"); if(!cmd) return;
          const cb=cmd.getBoundingClientRect(), rb=r.getBoundingClientRect(), k=this.W/(rb.width||this.W);
          o.ctx={i:+hit.dataset.i,x:(e.clientX-cb.left)*k,y:(e.clientY-cb.top)*k}; o.pick=false; o.ix=+hit.dataset.i; this.render();
        }
        return;
      }
      const gh=e.target.closest(".grp-h"); if(gh){const q=pos(e); this.ovl={k:"gtint",g:gh.dataset.g,x:Math.min(q.x,this.W-210),y:q.y}; this.render(); return;}
      const pn=e.target.closest("[data-a=pane]"); if(!pn) return; this.T.ap=+pn.dataset.p;
      const t=e.target.closest("[data-a=row]"); if(t&&t.dataset.n!==".."){const p=this.T.panes[+t.dataset.p];if(!p.sel.has(t.dataset.n)){p.sel=new Set([t.dataset.n]);p.cur=t.dataset.n;}}
      const q=pos(e); this.ovl={k:"ctx",x:q.x,y:q.y}; this.render();});
    r.addEventListener("input",e=>{const k=e.target.dataset.in;
      if(k==="filter"){const p=this.T.panes[+e.target.dataset.p];p.filter=e.target.value;this.render();return;}
      if(k==="trash"){if(this.ovl)this.ovl.q=e.target.value;const l=r.querySelector("#trb");if(l)l.innerHTML=this.trashRows();return;}
      if(k==="bkfind"||k==="bkrep"){const o=this.ovl; if(o&&o.k==="bulkr"){o[k==="bkfind"?"find":"rep"]=e.target.value;const l=r.querySelector("#bkrows");if(l)l.innerHTML=this.bulkRows(o.names.map((n,i)=>[n,this.bulkName(n,o,i)]));}return;}
      if(!k||!this.ovl) return; if(k==="search"&&this.ovl.adv&&this.ovl.mode!==2) return; this.ovl.q=e.target.value; this.ovl.ix=0;
      if(k==="search"){this.ovl.needScan=true;this.ovl.pq=null;}
      const l=r.querySelector("#spl"); if(l) l.innerHTML=k==="search"?this.searchHits(this.ovl.q):this.palHits(this.ovl.q);
      const ft=r.querySelector(".sfoot"); if(ft&&k==="search") ft.innerHTML=this.searchFoot();});
    r.addEventListener("focusout",e=>{ if(e.target.classList&&e.target.classList.contains("tabin")&&this.renTab!=null) setTimeout(()=>{if(this.renTab!=null)this.commitTabRename(e.target.value);},0); });
    r.addEventListener("keydown",e=>{
      const key=e.key, ctrl=e.ctrlKey||e.metaKey;
      if(e.target.dataset&&e.target.dataset.ren){ if(key==="Enter"){this.commitRename(e.target.value);e.preventDefault();} else if(key==="Escape"){this.ren=null;this.render();} e.stopPropagation(); return; }
      if(e.target.classList&&e.target.classList.contains("tabin")){ if(key==="Enter"){this.commitTabRename(e.target.value);e.preventDefault();} else if(key==="Escape"){this.renTab=null;this.render();} e.stopPropagation(); return; }
      if(e.target.dataset&&e.target.dataset.in==="filter"){ if(key==="Escape"){const p=this.A;p.filter="";p.filterOn=false;this.render();e.preventDefault();} else if(key==="Enter"||key==="ArrowDown"){r.focus();this.move(0);e.preventDefault();} e.stopPropagation(); return; }
      const o=this.ovl;
      if(o&&(o.k==="search"||o.k==="palette")){
        if(key==="Escape"){this.ovl=null;this.render();}
        else if(key==="ArrowDown"||key==="ArrowUp"){o.ix=clamp((o.ix||0)+(key==="ArrowDown"?1:-1),0,Math.max(0,(o.hits||[]).length-1)); r.querySelectorAll("#spl .hit").forEach((x,i)=>x.classList.toggle("hl",i===o.ix));}
        else if(key==="Enter"&&o.k==="search"&&o.adv&&o.mode!==2&&(e.target.value||"").trim()){
          this.advAdd(e.target.value.trim()); e.preventDefault();
        }
        else if(key==="Enter"){
          if(o.k==="search"&&ctrl) this.searchAct("shpane",o.ix||0);
          else if(o.k==="search"&&e.altKey) this.searchAct("shopen",o.ix||0);
          else this.runHit(o.ix||0);
        }
        else return;
        e.preventDefault(); return;
      }
      if(o){ if(key==="Escape"||(o.k==="ql"&&key===" ")){this.ovl=null;this.render();e.preventDefault();} else if(o.k==="wk"){const m={h:"ghome",d:"gdl",D:"gdesk"}[key]; this.ovl=null; if(m) this.act(m); else this.render(); e.preventDefault();} return; }
      let handled=true; const kl=key.toLowerCase();
      if(ctrl&&e.shiftKey&&kl==="f") this.act("filter");
      else if(ctrl&&kl==="f") this.act("search");
      else if(ctrl&&kl==="p") this.act("palette");
      else if(ctrl&&kl==="c") this.act("copy");
      else if(ctrl&&kl==="x") this.act("cut");
      else if(ctrl&&kl==="v") this.act("paste");
      else if(ctrl&&kl==="z") this.act("undo");
      else if(ctrl&&kl==="a") this.act("selall");
      else if(ctrl&&kl==="h") this.act("hidden");
      else if(ctrl&&kl==="t") this.act("tabnew");
      else if(ctrl&&kl==="w") this.act("tabclose");
      else if(e.altKey&&key==="ArrowLeft") this.act("back");
      else if(e.altKey&&key==="ArrowRight") this.act("fwd");
      else if(e.altKey&&key==="ArrowUp") this.act("up");
      else if(e.altKey&&/^[1-9]$/.test(key)){const i=+key-1;if(this.tabs[i]){this.tab=i;this.render();}}
      else if(key==="ArrowDown"||key==="j") this.move(1);
      else if(key==="ArrowUp"||key==="k") this.move(-1);
      else if(key==="Enter"||key==="l") this.enter();
      else if(key==="Backspace"||key==="h") this.act("up");
      else if(key===" ") this.act("ql");
      else if(key==="Delete") this.act("delete");
      else if(key==="F2") this.act("rename");
      else if(key==="F1") this.act("help");
      else if(key==="F5") this.act("refresh");
      else if(key==="g") this.act("wk");
      else if(key==="/") this.act("filter");
      else if(key==="Tab"){this.T.ap=(this.T.ap+1)%this.T.panes.length;this.render();}
      else if(key==="Escape"){this.ovl=null;this.act("clearsel");}
      else handled=false;
      if(handled){e.preventDefault();e.stopPropagation();}
    });
  }
  /* =================== scripted helpers (tour) =================== */
  at(sel,fx=.5,fy=.5){const el=typeof sel==="string"?this.root.querySelector(sel):sel;if(!el)return {x:this.W/2,y:this.H/2};const r=el.getBoundingClientRect(),R=this.root.getBoundingClientRect(),k=this.W/(R.width||this.W);return {x:(r.left-R.left+r.width*fx)*k,y:(r.top-R.top+r.height*fy)*k};}
  cursor(p,ms=650){const c=this.curEl,fz=this.fz||1;c.style.transition=`left ${ms}ms cubic-bezier(.3,.7,.3,1),top ${ms}ms cubic-bezier(.3,.7,.3,1),opacity .25s`;c.style.left=p.x*fz+"px";c.style.top=p.y*fz+"px";c.style.opacity=1;}
  click(right){const c=this.curEl;c.classList.remove("clk","rclk");void c.offsetWidth;c.classList.add(right?"rclk":"clk");}
  hideCursor(){this.curEl.style.opacity=0;}
  typeInto(text,ms=130,done){let i=0;const inp=()=>this.root.querySelector(".sp-in input");const step=()=>{const el=inp();if(!el||!this.ovl)return;this.ovl.q=text.slice(0,++i);el.value=this.ovl.q;el.dispatchEvent(new Event("input",{bubbles:true}));if(i<text.length)this.later(ms,step);else if(done)this.later(500,done);};this.later(ms,step);}
}


/* =====================================================================
   HelpApp — the replica, brought in line with the current app source.
   Everything the guide points at is rendered here with the same labels
   the real window uses.
   ===================================================================== */
class HelpApp extends OwlApp{
  static cfg0(){return {
    lang:0,mode:0,accent:0,tabStyle:0,fontSize:13,cjk:0,latin:0,latinCjk:0,mono:0,density:1,
    stroke:1,caps:0,folderIcons:0,badge:0,
    owl:0,owlFly:1,owlSpeak:1,owlBar:1,
    click:0,drag:0,mid:0,del:0,confirmClose:1,toast:1,priv:0,restore:1,
    shellMenu:0,keysProfile:1,
    hidden:1,dirsFirst:1,sortBy:0,rev:0,line:0,autoUpd:1};}
  reset(noRender){
    super.reset(true);
    this.pvTab=0; this.pvPin=null; this.cfg=HelpApp.cfg0(); this.pet=false; this.dragTab=null;
    this.theme="pure:light"; this.paintTheme();
    this.setEdit=false; this.sib=null; this.selMenu=null; this.fz=1;
    const st=this.root.style; st.zoom=""; st.removeProperty("--o-font"); st.removeProperty("--o-mono");
    this.root.dataset.tabs="0"; this.root.dataset.dens="1"; this.root.dataset.stroke="1"; this.fit();
    if(!noRender) this.render();
  }
  render(){
    if(!(this.ovl&&this.ovl.k==="settings")) this.selMenu=null;
    /* keep scroll positions of the settings page and the left panel across re-renders */
    const keep=[".set-content",".sidedock .dock-scroll"].map(q=>{const e=this.root.querySelector(q);return e?[q,e.scrollTop,this.setTab,!!this.setEdit,this.side]:null;}).filter(Boolean);
    super.render();
    for(const [q,top,tab,ed,side] of keep){ const e=this.root.querySelector(q); if(e&&tab===this.setTab&&ed===!!this.setEdit&&side===this.side) e.scrollTop=top; }
    localizeDom(this.root);
    if(this.onRender) this.onRender();
  }

  /* ---------------- titlebar: tabs, owl button, theme, settings ---------------- */
  titlebar(){
    const tabs=this.tabs.map((t,i)=>{const on=i===this.tab;
      const nb=`<span class="nb" style="background:${t.tint||"var(--o-accent)"};color:${t.tint?"#fff":"var(--o-accent-fg)"}">${i<9?i+1:""}</span>`;
      if(t.pin) return `<div class="wtab pinned ${on?"active":""}" draggable="true" data-a="tab" data-i="${i}" title="${esc(t.title)}  Alt+${i+1}">${nb}${ic("pin","s14")}<span class="lbl">${esc(t.title)}</span></div>`;
      const label=this.renTab===i?`<input class="tabin" data-tabren="${i}" value="${esc(t.title)}"/>`:`<span class="lbl">${esc(t.title)}</span>`;
      return `<div class="wtab ${on?"active":""}" draggable="true" data-a="tab" data-i="${i}" title="Alt+${i+1}">${nb}${label}<span class="x" data-a="tabx" data-i="${i}">${ic("x","s12")}</span></div>`;}).join("");
    return `<div class="titlebar"><div class="wtabs">${tabs}</div><div class="tab-add" data-a="tabadd" title="New tab  Ctrl+T">${ic("plus","s14")}</div><div class="tb-drag"></div>
      <div class="tb-act"><div class="ib owlb" data-a="owlbtn" title="OwlCommander — open homepage">${owlSVG()}</div><div class="ib" data-a="theme" title="Theme">${ic(this.theme.endsWith("dark")?"moon":"sun")}</div><div class="ib" data-a="settings" title="Settings">${ic("sliders")}</div></div>
      <div class="caps"><div>${ic("minus","s14")}</div><div>${ic("square","s12")}</div><div class="close">${ic("x","s14")}</div></div></div>`;
  }

  /* ---------------- toolbar: same groups, order and tooltips as the app ---------------- */
  toolbar(){
    const p=this.A, B=(k,n,t,cls="")=>`<div class="tbtn ${cls}" data-a="tb" data-k="${k}" title="${t}">${ic(n)}</div>`, S='<div class="tdiv"></div>';
    return `<div class="toolbar">
      <div class="tgroup">${B("back","left","Back",p.hi===0?"dis":"")}${B("fwd","right","Forward",p.hi>=p.hist.length-1?"dis":"")}${B("up","up","Up",this.parentOf(p.path)?"":"dis")}${B("refresh","rotate","Refresh")}</div>${S}
      <div class="tgroup">${B("cut","cut","Cut")}${B("copy","copy","Copy")}${B("paste","clip","Paste",this.clip?"":"dis")}${B("rename","pencil","Rename")}${B("delete","trash","Recycle")}</div>${S}
      <div class="tgroup">${B("undo","undo","Undo Ctrl+Z",this.undo.length?"":"dis")}${B("redo","redo","Redo Ctrl+Y",this.redo.length?"":"dis")}
        <div class="tsplit" title="New folder  Ctrl+Shift+N"><div class="m" data-a="tb" data-k="newdir">${ic("folderplus")}</div><div class="c" data-a="tb" data-k="m:create" title="More: new file, bulk create, links">${ic("chd","s12")}</div></div>
        <div class="tlabel" data-a="tb" data-k="m:organize">${ic("link","s14")}Organize${ic("chd","s12")}</div></div>${S}
      <div class="tgroup">${B("hidden",this.showHidden?"eye":"eyeoff",this.showHidden?"hide . items and system-hidden files":"show hidden items")}${B("vlist","list","Details view",p.view==="list"||!p.view?"on":"")}${B("vgrid","grid","Grid view",p.view==="grid"?"on":"")}${B("vtree","tree","File tree view",p.view==="tree"?"on":"")}${B("m:sort","sortl","Sort")}${B("m:layout","layout","Layout")}</div>${this.W<1120?"":S+`
      <div class="tgroup">${B("remote","globe","Remote / SFTP")}${B("scan","pie","Disk usage")}${B("ql","scaneye","Quick look Ctrl+Shift+P")}${B("shell","term","Shell command  :")}</div>`}
      <div style="flex:1"></div>
      <div class="tsearch" data-a="tb" data-k="palette">${ic("search","s14")}<span class="tx">Search or run a command</span><span class="k"><span class="kbd">Ctrl P</span></span></div></div>`;
  }

  /* ---------------- menus ---------------- */
  menuItems(m){
    const p=this.A, T=this.T, n=T.panes.length, I=(i,l,k,o={})=>({i,l,k,...o});
    switch(m){
      case "create": return [I("doc","New file","newfile"),I("list","Bulk create…","bulkc"),null,I("link","Symlink","symlink"),I("link","Hard link","hardlink"),I("link","Relative symlink","relsym")];
      case "organize": return [I("ext","Open","open"),I("check","Select all","selall"),I("doc","Copy full path","copypath"),null,I("archive","Extract zip","extract"),I("pencil","Bulk rename","bulkr"),null,I("trash","Recycle Bin","recycle"),I("x","Empty Recycle Bin","empty"),null,I("kbd","Keymap","keymap"),I("info","User guide","guide")];
      case "sort": return [["Name","name"],["Size","size"],["Modified","modified"],["Type","type"]].map(([l,k])=>I("sortl",l,"s:"+k,{chk:p.sort===k}));
      case "layout": return [{lab:"Add pane"},I("paneL","Left","addl",{dis:n>=6}),I("paneR","Right","addr",{dis:n>=6}),I("paneU","Above","addu",{dis:n>=6}),I("paneD","Below","addb",{dis:n>=6}),null,I("x","Close pane","closep"),I("eq","Equalize panes","eq"),null,I("panelL","Side dock","left",{chk:this.leftOpen}),I("panelR","Preview dock","preview",{chk:this.preview}),I("panelB","Bottom dock","bottom",{chk:this.bottom})];
      case "pmore": return [{lab:"View"},I("list","Details","vlist",{chk:p.view!=="grid"&&p.view!=="tree"}),I("grid","Grid","vgrid",{chk:p.view==="grid"}),I("tree","File tree","vtree",{chk:p.view==="tree"}),null,I("rotate","Refresh","refresh"),I("check","Select all","selall"),I("check","Invert selection","invert")];
    }
    return [];
  }
  menuHTML2(items,x,y,key){
    const mh=items.reduce((a,it)=>a+(!it?9:it.lab?26:28),8), W=this.W,H=this.H;
    const left=Math.max(4,Math.min(x,W-250)), top=Math.max(4,Math.min(y,H-mh-8));
    return `<div class="ovl" data-a="close"></div><div class="menu surface" style="left:${left}px;top:${top}px">${items.map(it=>{
      if(!it) return '<div class="msep"></div>';
      if(it.lab) return `<div class="mlab">${esc(it.lab)}</div>`;
      return `<div class="mi ${it.dis?"dis":""} ${it.def?"def":""}" data-a="${key}" data-k="${it.k}">${it.i?ic(it.i,"s14"):'<span style="width:14px"></span>'}<span class="l">${it.l}</span><span class="sc">${it.chk?ic("check","s12"):(it.sc||"")}</span></div>`;}).join("")}</div>`;
  }
  tabMenuItems(i){
    const t=this.tabs[i]||{}, I=(ic_,l,k,o={})=>({i:ic_,l,k,...o});
    const tints=["#e5484d","#f76b15","#f5c542","#12a594","#2f80ed","#8e4ec6"];
    return [I("pencil","Rename tab","rename",{dis:!!t.pin}),I("pin",t.pin?"Unpin tab":"Pin tab","pin"),I("copy","Duplicate tab","dup"),{lab:"Tint"},{tints:true},I("x","Clear tint","untint",{dis:!t.tint}),null,I("x","Close tab","close",{dis:!!t.pin||this.tabs.length<2}),I("x","Close other tabs","closeothers",{dis:this.tabs.length<2})];
  }
  tabMenuHTML(o){
    const items=this.tabMenuItems(o.i), tints=["#e5484d","#f76b15","#f5c542","#12a594","#2f80ed","#8e4ec6"];
    const mh=items.length*28+8, left=Math.max(4,Math.min(o.x,this.W-250)), top=Math.max(4,Math.min(o.y,this.H-mh-8));
    return `<div class="ovl" data-a="close"></div><div class="menu surface" style="left:${left}px;top:${top}px">${items.map(it=>{
      if(!it) return '<div class="msep"></div>';
      if(it.lab) return `<div class="mlab">${it.lab}</div>`;
      if(it.tints) return `<div class="mi" style="gap:7px;cursor:default;height:30px;padding:0 12px 0 40px">${tints.map(c=>`<span class="swatch" data-a="tabdo" data-k="tint:${c}" style="background:${c};cursor:default"></span>`).join("")}</div>`;
      return `<div class="mi ${it.dis?"dis":""}" data-a="tabdo" data-k="${it.k}">${ic(it.i,"s14")}<span class="l">${it.l}</span></div>`;}).join("")}</div>`;
  }
  tabDo(k){
    const o=this.ovl; if(!o||o.k!=="tabmenu") return; const i=o.i, t=this.tabs[i]; this.ovl=null; if(!t) return this.render();
    if(k==="rename"&&!t.pin) this.renTab=i;
    else if(k==="pin"){ t.pin=!t.pin; this.msg=t.pin?"tab pinned — pinned tabs can't be closed":"tab unpinned"; }
    else if(k==="dup"){ const c=JSON.parse(JSON.stringify({title:t.title,tint:t.tint||null})); c.panes=t.panes.map(p=>pane(p.path,p.cur)); c.ap=t.ap; c.layout=t.layout; this.tabs.splice(i+1,0,c); this.tab=i+1; this.msg="tab duplicated"; }
    else if(k.startsWith("tint:")){ t.tint=k.slice(5); this.msg="tab tinted — tinted tabs show their number"; }
    else if(k==="untint") t.tint=null;
    else if(k==="close"&&!t.pin&&this.tabs.length>1){ this.tabs.splice(i,1); this.tab=clamp(this.tab>i?this.tab-1:this.tab,0,this.tabs.length-1); }
    else if(k==="closeothers"){ const keep=this.tabs.filter((x,ix)=>ix===i||x.pin); this.tab=keep.indexOf(t); this.tabs=keep; }
    this.render();
  }

  /* ---------------- status bar ---------------- */
  status(){
    let h=super.status();
    h=h.replace('title="Side dock"','title="Toggle side dock"').replace('title="Activity"','title="background tasks"');
    if(this.pet) h=h.replace('<div class="statusbar">','<div class="statusbar"><span class="pet">'+owlSVG()+'</span><div class="petb surface">Hoo! I\'ll keep you posted.</div>');
    return h;
  }
  sidedock(){ return super.sidedock().replace('title="Hide side dock"','title="Collapse side dock"'); }

  /* ---------------- right and bottom docks ---------------- */
  previewDock(){
    const p=this.A, path=p.cur&&p.cur!==".."?this.join(p.path,p.cur):p.path, shown=this.pvPin||path, n=this.get(shown)||this.get(p.path);
    const tabs=["Preview","Parent","Disk","Details"].map((l,i)=>`<span class="pvt ${this.pvTab===i?"on":""}" data-a="pvtab" data-i="${i}">${l}</span>`).join("");
    return `<div class="preview"><div class="pv-h">${fileIcon(n)}<span class="t">${esc(shown.split(/[\\/]/).pop()||shown)}</span><span class="ibs ${this.pvPin?"on":""}" data-a="pvpin" title="${this.pvPin?"Unpin preview":"Pin preview"}">${ic("pin","s14")}</span><span class="ibs" data-a="preview" title="Preview dock">${ic("x","s14")}</span></div><div class="pv-tabs">${tabs}</div><div class="pv-body">${this.pvBody(shown)}</div></div>`;
  }
  pvBody(path){
    const p=this.A;
    if(this.pvTab===1){ const par=this.parentOf(p.path)||p.path, node=this.get(par), kids=(node&&node.kids||[]).filter(x=>x.dir||x.zip);
      return `<div class="pvlist">${kids.map(k=>`<div class="it ${k.n===this.segs(p.path).pop()?"cur":""}">${fileIcon(k)}${esc(k.n)}</div>`).join("")||'<div class="muted" style="padding:10px">No parent folder</div>'}</div>`; }
    if(this.pvTab===2){ const node=this.get(p.path)||{kids:[]}, kids=[...(node.kids||[])].sort((a,b)=>treeSize(b)-treeSize(a)).slice(0,9), mx=Math.max(1,...kids.map(treeSize));
      return `<div style="padding:8px 12px 2px;font-size:11.5px;color:var(--o-muted)">${esc(p.path)} · ${fmtSize(treeSize(node))}</div>`+(kids.map(k=>`<div class="dk-row"><span>${fileIcon(k)} ${esc(k.n)}</span><span class="v">${fmtSize(treeSize(k))}</span><span class="bar"><i style="width:${(treeSize(k)/mx*100).toFixed(1)}%"></i></span></div>`).join("")||'<div class="muted" style="padding:10px 12px">Empty folder</div>'); }
    if(this.pvTab===3){ const n=this.get(path)||{}, name=path.split(/[\\/]/).pop()||path;
      const rows=[["Name",name],["Location",this.parentOf(path)||path],["Type",n.dir?"Folder":n.zip?"zip archive":(extOf(name)||"File")],["Size",fmtSize(n.dir?treeSize(n):(n.s||0))],["Modified",n.m||"—"],["Attributes",name.startsWith(".")?"Hidden":"—"]];
      return `<div class="pv-meta" style="padding:12px 14px">${rows.map(([k,v])=>`<div class="k">${k}</div><div class="v">${esc(v)}</div>`).join("")}</div>`; }
    return this.previewBody(path);
  }
  bottomdock(){
    return `<div class="bottomdock"><div class="bd-tabs"><span class="bd-tab on">${ic("watch","s14")}Tasks${this.tasks.length?` <span class="b">${this.tasks.length}</span>`:""}</span><span class="sp"></span><span class="ibs" data-a="bottom" title="Bottom dock">${ic("x","s14")}</span></div>
      <div class="bd-body">${this.tasks.length?this.tasks.map(t=>`<div class="taskrow"><span class="muted">${ic(t.icon||"copy")}</span><div style="min-width:0"><div class="ttl">${esc(t.label)}</div><div class="sub">${esc(t.detail)}</div></div><div><div class="p"><i style="width:${t.pct}%"></i></div><div class="sub" style="margin-top:4px">${t.pct|0}%</div></div><div class="sub">${t.pct<100?Math.max(1,((100-t.pct)/40)|0)+" s":"done"}</div><div></div></div>`).join(""):`<div class="empty">No running tasks</div>`}</div></div>`;
  }

  /* ---------------- panes: path bar with sibling menus and path editing, tree view ---------------- */
  items(p){
    const n=this.get(p.path); if(!n) return [];
    return this.kidsOf(n,p);
  }
  kidsOf(n,p){
    const f=(p.filter||"").toLowerCase(), dir=x=>x.dir?0:1;
    const cmp={name:(a,b)=>a.n.localeCompare(b.n,undefined,{numeric:true,sensitivity:"base"}),size:(a,b)=>treeSize(a)-treeSize(b),modified:(a,b)=>a.m.localeCompare(b.m),type:(a,b)=>(a.dir?"":extOf(a.n)).localeCompare(b.dir?"":extOf(b.n))}[p.sort]||((a,b)=>0);
    return [...(n.kids||[]).filter(x=>(this.showHidden||!x.n.startsWith("."))&&(!f||x.n.toLowerCase().includes(f)))].sort((a,b)=>dir(a)-dir(b)||cmp(a,b)*(p.asc?1:-1));
  }
  crumbs(p,pi){
    if(p.pathEdit) return `<input class="pathin" data-pin="${pi}" value="${esc(p.path)}" spellcheck="false"/>`;
    const remote=p.path.startsWith("sftp://"), sg=this.segs(p.path), C=(path,label,cls="")=>`<div class="crumb ${cls}" data-a="crumb" data-p="${pi}" data-path="${esc(path)}">${label}</div>`;
    const pth=i=>remote?"sftp://"+sg.slice(0,i+1).join("/"):sg.slice(0,i+1).join("\\");
    const sep=i=>`<div class="csep" data-a="sib" data-p="${pi}" data-path="${esc(pth(i))}" title="Sibling folders">${ic("chr","s12")}</div>`;
    let idx=sg.map((_,i)=>i).slice(1); if(idx.length>4) idx=[-1,...idx.slice(-3)];
    const lastI=sg.length-1, last=idx.length?idx[idx.length-1]:-9;
    let out=C(pth(0),(remote?ic("server","s14"):ic("hdd","s14"))+esc(sg[0]),"first"), prev=0;
    /* a narrow pane folds every middle crumb into one “…” (container query in the css) */
    if(idx.length>1) out+=`<div class="csep ell">${ic("chr","s12")}</div><div class="crumb ell">…</div>`;
    for(const i of idx){ const mid=i!==last; out+=sep(prev).replace('class="csep"',`class="csep${mid?" mid":""}"`); if(i<0){out+=`<div class="crumb mid">…</div>`;prev=sg.length-4;continue;} const node=this.get(pth(i));
      out+=C(pth(i),esc(sg[i])+(node&&node.zip?'<span class="ztag">zip</span>':""),(i===lastI?"last":"")+(mid?" mid":"")); prev=i; }
    return out+sep(lastI);
  }
  treeRows(p,pi){
    const rows=[], walk=(node,path,d)=>{ for(const k of this.kidsOf(node,p)){ const rel=path?path+"\\"+k.n:k.n, full=this.join(p.path,rel), open=p.exp&&p.exp.has(rel), has=(k.dir||k.zip)&&(k.kids||[]).length>0; rows.push({k,rel,d,open,has}); if(open&&has) walk(k,rel,d+1); } };
    walk(this.get(p.path),"",0);
    return rows.map(r=>{const sel=p.sel.has(r.rel),cur=p.cur===r.rel,k=r.k;
      return `<div class="row ${sel?"sel":""} ${cur?"focus":""}" data-a="row" data-p="${pi}" data-n="${esc(r.rel)}">${sel?'<i class="mark"></i>':""}<span class="c-name" style="padding-left:${r.d*16}px"><span class="twist" data-a="texp" data-p="${pi}" data-n="${esc(r.rel)}" style="width:16px;display:inline-grid;place-items:center;color:var(--o-faint)">${r.has?ic(r.open?"chd":"chr","s12"):""}</span>${fileIcon(k)}<span class="nm">${esc(k.n)}</span></span><span class="c-size">${k.dir?"":fmtSize(k.s||0)}</span><span class="c-date">${k.m}</span><span class="c-type">${k.dir?"Folder":k.zip?"zip":(extOf(k.n)||"File")}</span></div>`;}).join("");
  }
  paneHTML(p,pi,area){
    let h=super.paneHTML(p,pi,area);
    h=h.replace('<div class="sp"></div><div class="pacts">',`<div class="sp" data-a="pathedit" data-p="${pi}"></div><div class="pacts">`);
    h=h.replace(`<div class="r">Type<span class="cc"`,`<div class="r" data-a="sort" data-p="${pi}" data-k="type">Type ${p.sort==="type"?ic(p.asc?"chu":"chd","s12"):""}<span class="cc"`);
    if(p.view==="tree"){
      const body=`<div class="list rows" data-p="${pi}">${this.treeRows(p,pi)}</div>`;
      h=h.replace(/<div class="list rows[^"]*" data-p="\d+">[\s\S]*<\/div>\s*<\/div>\s*$/,m=>body+"</div>");
    }
    return h;
  }

  /* ---------------- overlays ---------------- */
  overlay(){
    const o=this.ovl;
    if(o){
      if(o.k==="menu") return this.menuHTML2(this.menuItems(o.m),o.x,o.y,"ctxdo");
      if(o.k==="tabmenu") return this.tabMenuHTML(o);
      if(o.k==="sib"){ const node=this.get(o.path), kids=((node&&node.kids)||[]).filter(x=>x.dir||x.zip).slice(0,12), cur=o.cur;
        return this.menuHTML2(kids.length?kids.map(k=>({i:"folder",l:esc(k.n),k:this.join(o.path,k.n),chk:k.n===cur})):[{l:"No subfolders",k:"",dis:true}],o.x,o.y,"sibgo"); }
      if(o.k==="shell") return `<div class="shellbar surface" data-keep="1"><b>:</b><input class="pathin" style="margin:0;border-color:var(--o-border-strong);box-shadow:none" data-sh="1" placeholder="type a shell command — $@ is the selected files" spellcheck="false"/><span class="kbd">Esc</span><span class="xbtn" data-a="close" title="Close">${ic("x","s14")}</span></div>`;
      if(o.k==="ctx") return this.menuHTML(CTX_ITEMS(this.T.panes.length),o.x,o.y);
    }
    let h=super.overlay();
    if(o&&o.k==="palette"&&o.mode==="spot") h=h.replace('placeholder="Type a command or search..."','placeholder="Jump to…"').replace("&gt; commands","ranked by frecency").replace(">run<",">jump<");
    if(o&&o.k==="settings"&&this.selMenu) h+=this.selMenuHTML();
    return h;
  }
  selMenuHTML(){
    const o=this.selMenu, list=(this._sl||{})[o.k]||[], c=this.cfg;
    const mh=list.length*28+8, left=Math.max(4,Math.min(o.x,this.W-250)), top=Math.max(4,Math.min(o.y,this.H-mh-8));
    return `<div class="menu surface seldrop" style="left:${left}px;top:${top}px">${list.map((l,i)=>`<div class="mi" data-a="seldo" data-v="${i}"><span style="width:14px">${i===c[o.k]?ic("check","s12"):""}</span><span class="l">${esc(l)}</span></div>`).join("")}</div>`;
  }
  menuHTML(items,x,y,keyAttr="ctxdo"){
    return this.menuHTML2(items.map(it=>it?{i:it[0],l:it[1],sc:it[2],k:it[3],dis:it[4]==="noclip"?!this.clip:!!it[4],def:!!it[5]}:null),x,y,keyAttr);
  }
  palHits(q){
    if(!(this.ovl&&this.ovl.mode==="spot")) return super.palHits(q);
    const ql=q.toLowerCase(), all=["D:\\Projects\\moonlight-app","E:\\Music\\Sample Packs","C:\\Users\\alex\\Downloads","D:\\Projects\\owl-notes","C:\\Users\\alex\\Documents","C:\\Users\\alex\\Pictures","D:\\Projects\\pixel-garden"];
    const cmds=all.filter(x=>!ql||x.toLowerCase().includes(ql)).slice(0,8).map(x=>[x,"go:"+x,""]);
    this.ovl.hits=cmds; this.ovl.ix=Math.min(this.ovl.ix||0,Math.max(0,cmds.length-1));
    return cmds.map((c,i)=>`<div class="ci hit ${i===this.ovl.ix?"hl":""}" data-a="hit" data-i="${i}"><span class="ico">${ic("folder","s14")}</span><span class="tx"><b>${esc(c[0])}</b></span></div>`).join("")||`<div class="cmd-g">No match</div>`;
  }

  /* ---------------- actions the base replica lacks ---------------- */
  act(k,extra={}){
    const p=this.A, T=this.T;
    if(k.startsWith("go:")){ this.ovl=null; this.nav(p,k.slice(3)); this.msg="jumped to "+k.slice(3); return this.render(); }
    switch(k){
      case "scan": this.preview=true; this.pvTab=2; this.ovl=null; this.msg="Disk usage opens in the preview dock (Disk tab)"; return this.render();
      case "vtree": p.view=p.view==="tree"?"list":"tree"; p.exp=p.exp||new Set(); this.ovl=null; return this.render();
      case "invert": {const names=this.items(p).map(n=>n.n); p.sel=new Set(names.filter(n=>!p.sel.has(n))); this.msg="selection inverted"; return this.render();}
      case "compress": this.msg="Compress: pick .zip, .7z or .tar from the submenu (not simulated)"; return this.render();
      case "sendplaces": this.msg="Sent to Places — it now appears under Pinned"; return this.render();
      case "sendapps": this.msg="Sent to Apps — it now appears in Quick Launch"; return this.render();
      case "guide": this.msg="Opens the user guide (that's this page)"; return this.render();
      case "owlbtn": this.msg="The owl opens the homepage; it turns green when an update is ready"; return this.render();
      case "spotter": this.ovl={k:"palette",mode:"spot",q:"",ix:0}; return this.render();
      case "shell": this.ovl={k:"shell"}; return this.render();
      case "wk": this.ovl={k:"wk"}; return this.render();
    }
    return super.act(k,extra);
  }
  addPane(where){
    const T=this.T,p=this.A; if(T.panes.length>=4){this.msg="this demo shows up to 4 panes (the app allows 6)";return;}
    super.addPane(where);
  }

  /* ---------------- settings pages: the six pages of the real Settings window ---------------- */
  applyCfg(k){
    const c=this.cfg, [f]=this.theme.split(":");
    if(k==="mode") this.setTheme(f+":"+(c.mode===2?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):(c.mode===1?"dark":"light")));
    if(k==="tabStyle") this.root.dataset.tabs=String(c.tabStyle);
    if(k==="density") this.root.dataset.dens=String(c.density);
    if(k==="stroke") this.root.dataset.stroke=String(c.stroke);
    if(k==="hidden") this.showHidden=!!c.hidden;
    if(k==="owl") this.pet=!!c.owl;
    if(k==="fontSize"){this.fz=c.fontSize/13;this.fit();}
    if(k==="cjk"||k==="latin"||k==="mono"||k==="latinCjk"){
      const cjk=FONTS.cjk[c.cjk],lat=c.latinCjk?cjk:FONTS.latin[c.latin];
      this.root.style.setProperty("--o-font",`"${lat}","Segoe UI","${cjk}",system-ui,sans-serif`);
      this.root.style.setProperty("--o-mono",`"${FONTS.mono[c.mono]}","${cjk}",monospace`);
    }
  }
  settingsPage(){
    const t=this.setTab, c=this.cfg, [fam,mode]=this.theme.split(":");
    const row=(id,b,s,ctl)=>`<div class="set-row" data-row="${id}"><div class="lab"><b>${b}</b>${s?`<span>${s}</span>`:""}</div>${ctl}</div>`;
    const grp=(id,hd,inner)=>`<div class="set-group" data-grp="${id}"><div class="gh">${hd}</div>${inner}</div>`;
    const seg=(key,opts)=>`<span class="seg">${opts.map((o,i)=>`<span class="${c[key]===i?"on":""}" data-a="cfg" data-k="${key}" data-v="${i}">${o}</span>`).join("")}</span>`;
    const sw=key=>`<span class="switch ${c[key]?"on":""}" data-a="cfg" data-k="${key}"></span>`;
    const sel=(key,list,w,dis)=>{(this._sl=this._sl||{})[key]=list;return `<span class="select${dis?" dis":""}" ${w?`style="width:${w}px"`:""} data-a="cfgsel" data-k="${key}" data-n="${list.length}">${esc(list[c[key]])}<span class="sp"></span>${ic("chd","s12")}</span>`;};
    const head=(h,d)=>`<h2 class="set-page-h">${h}</h2><p class="set-page-d">${d}</p>`;
    const ghost=(l,id)=>`<span class="btn sm ghost" data-a="say" data-m="${l}: not simulated here" ${id?`data-id="${id}"`:""}>${l}</span>`;
    if(t===0){
      if(this.setEdit) return this.themeEditor();
      const card=f=>{const v=resolveTheme(f.id+":"+mode);return `<div class="theme-card ${f.id===fam?"on":""}" data-a="settheme" data-k="${f.id}:${mode}"><div class="tpv" style="background:${v.bg}"><div class="a" style="background:${v.chrome}"></div><div class="b"><div class="s" style="background:${v.surface}"></div><div class="m">${[70,50,85,40].map((w,i)=>`<i style="width:${w}%;background:${i===1?v.accent:v["border-strong"]}"></i>`).join("")}</div></div></div><div class="tn"><span>${f.name}</span><span class="dots">${["light","dark"].map(m=>{const x=resolveTheme(f.id+":"+m);return `<i class="${f.id===fam&&m===mode?"on":""}" data-a="settheme" data-k="${f.id}:${m}" title="${m}" style="background:${m==="light"?x.bg:x.accent}"></i>`;}).join("")}<a data-a="setedit" data-k="${f.id}:${mode}">Edit</a></span></div></div>`;};
      const langs=["English","简体中文","繁體中文","Deutsch","Français","日本語","한국어"], accents=["Theme default","#2f6bff","#e04680","#0e9f8c","#f26b0f"];
      c.lang=Math.max(0,APP_LANGS.indexOf(LANG));
      return head("Appearance","Theme, fonts and density. Changes apply immediately.")+
        grp("theme",`Theme<span style="flex:1"></span>${ghost("Import","import")}${ghost("New from current","newcur")}`,`<div class="thgrid" data-row="themes">${FAMILIES.map(card).join("")}</div>`)+
        grp("mode","Mode",row("language","Language","Interface language",sel("lang",langs,150))+
          row("colormode","Color mode","Each theme has a light and a dark variant",seg("mode",["Light","Dark","Follow Windows"]))+
          row("accent","Accent","Seed color of the active variant",`<span style="display:flex;gap:8px;align-items:center">${["#2f6bff","#e04680","#0e9f8c","#f26b0f"].map((x,i)=>`<span class="swatch" data-a="cfg" data-k="accent" data-v="${i+1}" style="background:${x};${c.accent===i+1?"outline:2px solid var(--o-accent);outline-offset:2px":""}"></span>`).join("")}</span>`)+
          row("tabstyle","Workspace tab style","",seg("tabStyle",["Tab","Segmented","Underline"])))+
        grp("owl","Owl companion",row("owl-show","Show the owl","The owl announces finished tasks, errors and updates in a speech bubble instead of notification cards.",sw("owl"))+
          row("owl-fly","Fly to where things happen","Lands next to the folder, drive or button the message is about.",sw("owlFly"))+
          row("owl-speak","Speak notifications","Operation results and updates appear in the owl's bubble instead of notification cards.",sw("owlSpeak"))+
          row("owl-bar","Bubble countdown","Show the thin draining bar under the owl's bubble.",sw("owlBar")))+
        grp("fonts","Fonts & size",row("fontsize","Interface size","Minimum 12 px, maximum 22 px",`<span class="stepper"><span data-a="step" data-d="-1">${ic("minus","s12")}</span><b>${c.fontSize} px</b><span data-a="step" data-d="1">${ic("plus","s12")}</span></span>`)+
          row("cjk","CJK font","Used for Chinese, Japanese and Korean glyphs",sel("cjk",FONTS.cjk,190))+
          row("latin","Latin font","",`<span style="display:flex;gap:8px;align-items:center"><span class="check ${c.latinCjk?"on":""}" data-a="cfg" data-k="latinCjk">${c.latinCjk?ic("check","s12"):""}</span><span class="muted" style="font-size:11.5px">Same as CJK</span>${sel("latin",FONTS.latin,190,c.latinCjk)}</span>`)+
          row("mono","Monospace font","Sizes, dates, paths and code previews",sel("mono",FONTS.mono,190))+
          row("density","List density","Row height 22 / 26 / 32 px",seg("density",["Compact","Default","Comfortable"])));
    }
    if(t===1) return head("Behavior","How clicks, drags, deletes and startup behave.")+
      grp("mouse","Mouse",row("click","Single click on an item","Double-click always opens",seg("click",["Select","Open"]))+
        row("drag","Drag between panes","Drag onto a folder still follows Windows defaults (Shift = move, Ctrl = copy)",seg("drag",["Copy","Move"]))+
        row("mid","Middle-click a folder","",seg("mid",["New tab","Other pane"])))+
      grp("safety","Safety",row("delete","Delete key","Shift+Delete always asks before a permanent delete",seg("del",["Recycle","Ask first"]))+
        row("confirmclose","Confirm before closing a tab with running tasks","",sw("confirmClose"))+
        row("toast","Show a toast when a background task finishes","",sw("toast")))+
      grp("startup","Startup",row("priv","Launch privileges","Admin can read protected folders; needs UAC",seg("priv",["Standard user","Administrator"]))+
        row("restore","Restore last session","Tabs, panes, and dock sizes",sw("restore")));
    if(t===2){
      const items=[["Open","Open","Files & folders",1],["Open with","Open","Files & folders",1],["Cut","Clipboard","Files & folders",1],["Copy","Clipboard","Files & folders",1],["Paste","Clipboard","Folders & blank area",1],["Delete","Modify","Files & folders",1],["Rename","Modify","Files & folders",1],["Compress","Modify","Files & folders",1],["Extract","Modify","Archives",1],["New folder","New","Blank area",1],["Refresh","View","Blank area",1],["Properties","Properties","Files & folders",1],["Open system menu","Escape hatch","All",1],["Open in new tab","Navigate","Folders",0],["Open in terminal","Navigate","Folders",0],["Run as administrator","Open","Programs",0]];
      const on=this.menuOn||(this.menuOn=items.map(x=>x[3]));
      return head("Menus","Choose and order context-menu items. Drag the grip to reorder.")+
        grp("source","Source",row("menu-source","Use the Windows shell menu","Show the full Explorer menu instead of the app menu",sw("shellMenu")))+
        `<div class="set-group" data-grp="menutable"><table class="tbl" data-row="menu-table"><tr><th></th><th>Item</th><th>Category</th><th>Shows for</th><th style="text-align:right">On</th></tr>${items.map(([a,b,cc],i)=>`<tr><td style="width:22px;color:var(--o-faint)">⋮⋮</td><td>${a}</td><td class="muted">${b}</td><td class="muted">${cc}</td><td style="text-align:right"><span class="switch ${on[i]?"on":""}" data-a="menuon" data-i="${i}"></span></td></tr>`).join("")}</table></div>`;
    }
    if(t===3){
      const rows=[["Command palette","Ctrl P","—"],["Quick jump","Ctrl Shift O","—"],["Find files","Ctrl F","/"],["Rename","F2","r"],["Move to Recycle Bin","Delete","d"],["Delete permanently","Shift Delete","—"],["Copy","Ctrl C","y"],["Cut","Ctrl X","x"],["Paste","Ctrl V","p"],["Toggle hidden","—","."],["New tab","Ctrl T","t"],["Close tab","Ctrl W","q"],["Parent folder","Backspace","h"],["Open / enter","Enter","l"],["Undo","Ctrl Z","—"],["Redo","Ctrl Y","—"],["Search in files","—","f"],["Go to path","—","g"],["Sort","—","s"],["Visual mode","—","v"],["Task panel","Ctrl Shift T","—"],["Shell command","—",";"]];
      return head("Keys","Windows shortcuts always work. Turn on the Yazi profile to add Vim-style bindings on top.")+
        `<div class="set-row" data-row="keys-profile" style="border:0;padding:0 0 12px;gap:8px"><span class="input sm" style="flex:1;font-weight:400">${ic("search","s14")}<span class="ph">Search bindings</span></span>${seg("keysProfile",["Windows","Windows + Yazi"])}</div>`+
        grp("bindings","Bindings",`<table class="tbl" data-row="bindings"><tr><th>Action</th><th>Windows</th><th>Yazi</th><th></th></tr>${rows.map(([a,w,y])=>`<tr><td>${a}</td><td>${w==="—"?'<span class="kbd">—</span>':`<span class="kbd">${w}</span>`}</td><td>${y==="—"?'<span class="kbd">—</span>':`<span class="kbd">${y}</span>`}</td><td style="text-align:right;color:var(--o-faint)" data-a="say" data-m="Edit bindings in keymap.toml">${ic("pencil","s12")}</td></tr>`).join("")}</table>`);
    }
    if(t===4) return head("Advanced","yazi.toml options and external tools.")+
      grp("mgr","yazi.toml · [mgr]",row("hidden","Show hidden (dot) files","",sw("hidden"))+row("dirsfirst","Directories first","",sw("dirsFirst"))+
        row("sortby","Sort by","",sel("sortBy",["alphabetical","natural","mtime","btime","size","extension"],170))+
        row("reverse","Reverse order","",sw("rev"))+
        row("linemode","Line mode","Extra column next to the name",sel("line",["none","size","mtime","btime","permissions","owner"],170))+
        row("reload","Reload configuration","Re-read yazi.toml, keymap.toml and theme.toml",ghost("Reload","reload")))+
      grp("deps","Dependencies",[["OpenSSH ssh / sftp","SFTP remote","ships with Windows",1],["curl.exe","FTP / WebDAV / SMB","ships with Windows (System32)",1],["tailcat","Peer transfer","bundled in zip; bare exe downloads once",1],["pdftoppm / mutool","PDF preview","install poppler-utils or mupdf-tools to render PDFs",0],["ffmpeg","Video thumbnails","Missing — falls back to system thumbnails",0]].map(([a,b,cc,ok],i)=>row("dep-"+i,`<span style="display:flex;gap:8px;align-items:center"><span class="dot ${ok?"ok":"warn"}"></span>${a}</span>`,b,`<span style="font-size:11.5px;max-width:260px;text-align:right;color:var(${ok?"--o-muted":"--o-warn"})">${ok?"available":cc}</span>`)).join(""));
    return `<div style="display:flex;flex-direction:column;align-items:center;text-align:center;padding:26px 0 8px" data-row="about-head"><div style="width:64px;height:64px;border-radius:16px;background:var(--o-surface);display:grid;place-items:center;border:1px solid var(--o-border);color:var(--o-text)"><div style="width:42px">${owlSVG()}</div></div><h2 style="margin:12px 0 2px;font-size:18px">OwlCommander</h2><div class="muted mono" style="font-size:12px">Version ${DLVER()}</div></div>`+
      grp("about","About",row("about-info","Name · License · Repository","The product, its license and where the source lives",`<span class="muted" style="font-size:12px">OwlCommander · MIT / Apache-2.0</span>`)+
        row("about-update","Automatic updates","Check in the background; the title-bar owl turns green when a new version is ready",sw("autoUpd"))+
        row("about-check","Check for updates","",ghost("Check for updates","check"))+
        row("about-move","Move install directory","",ghost("Move install directory","move"))+
        row("about-uninstall","Uninstall…","Removes the app (and, if you choose, its settings)",ghost("Uninstall…","uninstall")));
  }
  themeEditor(){
    const [fam,mode]=this.theme.split(":"), v=resolveTheme(this.theme), name=famById(fam).name;
    const groups=[["Surfaces",["bg","surface","chrome","raised"]],["Text",["text","muted","faint"]],["Accent",["accent","accent-soft","sel"]],["Status",["danger","ok","warn"]],["Files",["folder","file-bg","file-bd"]]];
    const c=this.cfg, seg=(key,opts)=>`<span class="seg">${opts.map((o,i)=>`<span class="${c[key]===i?"on":""}" data-a="cfg" data-k="${key}" data-v="${i}">${o}</span>`).join("")}</span>`;
    const row=(id,b,s,ctl)=>`<div class="set-row" data-row="${id}"><div class="lab"><b>${b}</b>${s?`<span>${s}</span>`:""}</div>${ctl}</div>`;
    return `<h2 class="set-page-h"><a data-a="setback" style="cursor:default">‹ Appearance</a> · ${esc(name)} (${mode})</h2><p class="set-page-d">Every color and icon setting of this theme variant. Edits apply immediately.</p>
      <div class="set-group" data-grp="tokens"><div class="gh">Token editor<span style="flex:1"></span><span class="btn sm ghost" data-a="say" data-m="Export: saves the theme as a .json file">Export</span><span class="btn sm ghost" data-a="say" data-m="Import: loads a theme .json file">Import</span></div>
      ${groups.map(([g,ks])=>`<div class="set-row" data-row="tok-${g}" style="flex-wrap:wrap"><div class="lab"><b>${g}</b></div><span style="display:flex;gap:14px;flex-wrap:wrap">${ks.map(k=>`<span style="display:inline-flex;align-items:center;gap:6px;font-size:12px"><span class="swatch" style="background:${v[k]}"></span>${k}</span>`).join("")}</span></div>`).join("")}</div>
      <div class="set-group" data-grp="icons"><div class="gh">Icons</div>${row("stroke","Stroke weight","Applies to every glyph",seg("stroke",["Thin","Regular","Bold"]))+row("caps","Line ends","",seg("caps",["Rounded","Sharp"]))+row("folderic","Folder icons","",seg("folderIcons",["Filled","Duotone","Outline"]))+row("badge","File-type badge","Colors come from the File types tokens",seg("badge",["Band","Dot"]))}</div>`;
  }

  /* ---------------- events the base replica doesn't know ---------------- */
  bind(){
    super.bind();
    const r=this.root, pos=e=>{const b=r.getBoundingClientRect(),k=this.W/(b.width||this.W);return {x:(e.clientX-b.left)*k,y:(e.clientY-b.top)*k};};
    r.addEventListener("click",e=>{
      const t=e.target.closest("[data-a]");
      if(this.selMenu&&this.ovl&&this.ovl.k==="settings"&&(!t||t.dataset.a!=="seldo"&&t.dataset.a!=="cfgsel")){this.selMenu=null;this.render();return;}
      if(!t) return; const a=t.dataset.a, ds=t.dataset;
      switch(a){
        case "pvtab": this.pvTab=+ds.i; this.render(); break;
        case "pvpin": {const p=this.A,path=p.cur&&p.cur!==".."?this.join(p.path,p.cur):p.path; this.pvPin=this.pvPin?null:path; this.msg=this.pvPin?"preview pinned — it stays on this file while you move the selection":"preview unpinned"; this.render();} break;
        case "tabdo": this.tabDo(ds.k); break;
        case "sib": {e.stopPropagation(); const p=this.T.panes[+ds.p]; this.T.ap=+ds.p; const sg=this.segs(ds.path), q=this.at(t,0,1); this.ovl={k:"sib",path:ds.path,cur:null,x:q.x-8,y:q.y+4,p:+ds.p}; this.render();} break;
        case "sibgo": {const o=this.ovl; this.ovl=null; if(ds.k) this.nav(this.T.panes[o.p],ds.k); this.render();} break;
        case "pathedit": {const p=this.T.panes[+ds.p]; this.T.ap=+ds.p; p.pathEdit=true; this.render(); const i=r.querySelector(".pathin"); if(i){i.focus();i.select();}} break;
        case "texp": {e.stopPropagation(); const p=this.T.panes[+ds.p]; p.exp=p.exp||new Set(); p.exp.has(ds.n)?p.exp.delete(ds.n):p.exp.add(ds.n); this.render();} break;
        case "cfg": {const k=ds.k; this.cfg[k]=ds.v!==undefined?+ds.v:(this.cfg[k]?0:1); this.applyCfg(k); if(k==="keysProfile") this.msg="Key profile applies after restart"; this.render();} break;
        case "cfgsel": {if(t.classList.contains("dis")) break; const k=ds.k, l=(this._sl||{})[k]; if(!l) break;
          if(this.selMenu&&this.selMenu.k===k){this.selMenu=null;this.render();break;}
          const q=this.at(t,0,1); this.selMenu={k,x:q.x,y:q.y+4}; this.render();} break;
        case "seldo": {const o=this.selMenu; this.selMenu=null; if(!o) break; const v=+ds.v; this.cfg[o.k]=v;
          if(o.k==="lang") applyLang(APP_LANGS[v]); else {this.applyCfg(o.k); this.render();}} break;
        case "step": this.cfg.fontSize=clamp(this.cfg.fontSize+(+ds.d),12,22); this.applyCfg("fontSize"); this.render(); break;
        case "menuon": {const i=+ds.i; this.menuOn[i]=this.menuOn[i]?0:1; this.render();} break;
        case "setedit": e.stopPropagation(); selectTheme(ds.k); this.setEdit=true; this.render(); break;
        case "setback": this.setEdit=false; this.render(); break;
        case "settab": this.setEdit=false; break;
      }
    });
    /* a double-click is recognised from the click count, because a re-render between the two clicks can swallow the browser's own dblclick */
    r.addEventListener("click",e=>{
      if(e.detail!==2) return;
      const tb=e.target.closest("[data-a=tab]"), row=e.target.closest("[data-a=row]"); if(!tb&&!row) return;
      /* swallow this stale click: it belongs to the pre-render DOM, and the
         bubble-phase click handler would otherwise treat it as a fresh
         click — instantly committing a tab rename it just opened */
      e.stopPropagation();
      this._dblAt=performance.now();
      if(tb){ const i=+tb.dataset.i; if(this.tabs[i]&&!this.tabs[i].pin){ this.renTab=i; this.render(); const inp=r.querySelector(".tabin"); if(inp){inp.focus();inp.select();} } return; }
      const p=this.T.panes[+row.dataset.p]; if(!p) return; if(row.dataset.n==="..") this.act("up"); else this.open(p,row.dataset.n);
    },true);
    r.addEventListener("dblclick",e=>{ if(performance.now()-(this._dblAt||-1e9)<400){ e.stopImmediatePropagation(); } },true);
    r.addEventListener("contextmenu",e=>{
      const tb=e.target.closest(".wtab"); if(!tb) return; e.preventDefault(); e.stopPropagation();
      const q=pos(e); this.ovl={k:"tabmenu",i:+tb.dataset.i,x:q.x,y:q.y}; this.render();
    },true);
    /* tab drag to reorder */
    r.addEventListener("dragstart",e=>{const tb=e.target.closest&&e.target.closest(".wtab"); if(!tb) return; this.dragTab=+tb.dataset.i; try{e.dataTransfer.setData("text/plain","tab");e.dataTransfer.effectAllowed="move";}catch(_){} });
    r.addEventListener("dragover",e=>{const tb=e.target.closest&&e.target.closest(".wtab"); if(this.dragTab==null||!tb) return; e.preventDefault(); r.querySelectorAll(".wtab.dropb").forEach(x=>x.classList.remove("dropb")); tb.classList.add("dropb"); });
    r.addEventListener("drop",e=>{const tb=e.target.closest&&e.target.closest(".wtab"); if(this.dragTab==null||!tb) return; e.preventDefault(); const from=this.dragTab,to=+tb.dataset.i; this.dragTab=null; if(from===to) return this.render(); const [m]=this.tabs.splice(from,1); const cur=this.tabs[this.tab]; this.tabs.splice(to,0,m); this.tab=this.tabs.indexOf(this.tabs.find(x=>x===m)); this.msg="tab moved"; this.render(); });
    r.addEventListener("dragend",()=>{this.dragTab=null;r.querySelectorAll(".wtab.dropb").forEach(x=>x.classList.remove("dropb"));});
    /* text fields of our own: keep their keys away from the file-list shortcuts */
    r.addEventListener("keydown",e=>{
      const el=e.target; if(!el.dataset) return;
      if(e.key==="Escape"&&this.selMenu){this.selMenu=null;this.render();e.preventDefault();e.stopPropagation();return;}
      if(el.tagName!=="INPUT"&&!this.ovl){
        const kl=e.key.toLowerCase(), ctrl=e.ctrlKey||e.metaKey;
        if(ctrl&&e.shiftKey&&kl==="o"){ e.preventDefault(); e.stopPropagation(); return this.act("spotter"); }
        if(ctrl&&e.shiftKey&&kl==="p"){ e.preventDefault(); e.stopPropagation(); return this.act("ql"); }
        if(!ctrl&&!e.altKey&&e.key===":"){ e.preventDefault(); e.stopPropagation(); return this.act("shell"); }
      }
      if(el.dataset.pin!==undefined){ const p=this.T.panes[+el.dataset.pin]; e.stopPropagation();
        if(e.key==="Enter"){ const v=el.value.trim(); p.pathEdit=false; if(this.get(v)) this.nav(p,v); else this.msg="no such folder in this demo: "+v; this.render(); }
        else if(e.key==="Escape"){ p.pathEdit=false; this.render(); } }
      else if(el.dataset.sh!==undefined){ e.stopPropagation();
        if(e.key==="Enter"){ this.msg="ran: "+el.value; this.ovl=null; this.render(); } else if(e.key==="Escape"){ this.ovl=null; this.render(); } }
    },true);
    r.addEventListener("focusout",e=>{ if(e.target.dataset&&e.target.dataset.pin!==undefined){ const p=this.T.panes[+e.target.dataset.pin]; if(p&&p.pathEdit){ setTimeout(()=>{ if(p.pathEdit){p.pathEdit=false;this.render();} },120); } } });
  }
}


