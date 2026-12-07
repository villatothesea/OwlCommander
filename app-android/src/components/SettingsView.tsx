import { Scroll, Text, View, signal } from "nsh";
import { Input } from "nsh/base";
import { SvgIcon } from "../icons";
import { isAndroidNativeJniAvailable } from "../androidNativeBridge";
import {
  accentPresetId,
  activePaneSide,
  activeTab,
  applyDefaultSortToPanes,
  applySearchDefaultsToPanes,
  autoCheckOta,
  autoResumeTransfers,
  confirmDelete,
  conflictPolicy,
  cornerStyle,
  customUpdateMirror,
  darkMode,
  defaultChecksumAlgo,
  defaultSortAsc,
  defaultSortKey,
  deviceName,
  foldableDualPolicy,
  foldersFirst,
  incomingShareModal,
  incomingShares,
  inputTextColors,
  language,
  listDensity,
  manageAllFilesGranted,
  navigatePane,
  persistAppStateSoon,
  resetSettingsToDefaults,
  searchIncludeExternal,
  searchIncludeHidden,
  searchRegexDefault,
  searchSmartCase,
  shareInboxEnabled,
  showFileExtensions,
  showHiddenFiles,
  showToast,
  signalServerToken,
  signalServerUrl,
  storageAnalyzerOpen,
  storageBreakdown,
  t,
  tapOpenMode,
  toastOnDone,
  toggleTheme,
  tokens,
  triggerSimulatedSystemShare,
  uiR,
  wifiOnlyLargeTransfers,
} from "../state";
import { ACCENT_PRESETS, FONT_MONO, formatBytes, formatPercent } from "../theme";
import {
  activeUpdateMirror,
  availablePackage,
  availableShellUpdate,
  checkAllUpdates,
  downloadPendingPackage,
  downloadReceived,
  downloadTotal,
  getSafeRunningPackage,
  getSafeShellInfo,
  lastCheckedAt,
  openShellApkDownload,
  setCustomUpdateMirrorUrl,
  updaterMessage,
  updaterStatus,
} from "../updaterService";
import type {
  AppLanguage,
  ChecksumAlgo,
  ConflictPolicy,
  CornerStyle,
  FoldableDualPolicy,
  ListDensity,
  SortKey,
  TapOpenMode,
} from "../types";

export function SettingsView() {
  const tk = tokens;
  const filterText = signal("");
  const accentDropdownOpen = signal(false);

  const currentAccentPreset = () =>
    ACCENT_PRESETS.find((p) => p.id === accentPresetId()) ?? ACCENT_PRESETS[0];

  const matchesSection = (keywords: string) => {
    const q = filterText().trim().toLowerCase();
    if (!q) return true;
    return keywords.toLowerCase().includes(q);
  };

  const totalAnalyzed = () =>
    Math.max(
      1,
      storageBreakdown().reduce((acc, i) => acc + i.bytes, 0),
    );

  const chipStyle = (active: boolean) => ({
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: uiR(5),
    backgroundColor: active ? tk().sel : tk().surface,
    borderWidth: 1,
    borderColor: active ? tk().accent : tk().borderStrong,
  });

  const chipTextStyle = (active: boolean) => ({
    fontSize: 12,
    fontWeight: (active ? "600" : "500") as "600" | "500",
    color: active ? tk().accent : tk().muted,
  });

  const sectionCardStyle = () => ({
    backgroundColor: tk().raised,
    borderRadius: uiR(5),
    borderWidth: 1,
    borderColor: tk().border,
    padding: 12,
    gap: 11,
  });

  const ToggleRow = (props: {
    testID: string;
    title: string;
    subtitle?: string;
    checked: () => boolean;
    onToggle: (next: boolean) => void;
  }) => (
    <View
      testID={props.testID}
      role="switch"
      accessibilityState={{ checked: props.checked() }}
      onPress={() => props.onToggle(!props.checked())}
      activeStyle={{ opacity: 0.8 }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        minHeight: 40,
        gap: 10,
      }}
    >
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: "600", color: tk().text }}>{props.title}</Text>
        <If when={Boolean(props.subtitle)}>
          <Text style={{ fontSize: 11, color: tk().faint }}>{props.subtitle}</Text>
        </If>
      </View>
      <View
        style={{
          width: 40,
          height: 22,
          borderRadius: uiR(5),
          padding: 2,
          backgroundColor: props.checked() ? tk().accent : tk().borderStrong,
          justifyContent: "center",
          alignItems: props.checked() ? "flex-end" : "flex-start",
        }}
      >
        <View
          style={{
            width: 18,
            height: 18,
            borderRadius: uiR(4),
            backgroundColor: "#ffffff",
          }}
        />
      </View>
    </View>
  );

  return (
    <View testID="screen-settings" style={{ flex: 1, backgroundColor: tk().bg }}>
      {/* Compact Settings Filter Bar */}
      <View
        style={{
          backgroundColor: tk().toolbar,
          borderBottomWidth: 1,
          borderBottomColor: tk().border,
          paddingHorizontal: 12,
          paddingVertical: 8,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 7,
            backgroundColor: tk().raised,
            borderRadius: uiR(5),
            borderWidth: 1,
            borderColor: tk().borderStrong,
            paddingHorizontal: 9,
            minHeight: 36,
          }}
        >
          <SvgIcon name="search" size={14} color={tk().faint} />
          <Input
            testID="settings-search-input"
            value={filterText()}
            onChange={(e) => filterText.set(e.value)}
            placeholder="筛选设置项…"
            style={{
              flex: 1,
              fontSize: 12.5,
              ...inputTextColors(),
              backgroundColor: "transparent",
              borderWidth: 0,
              paddingVertical: 5,
            }}
          />
          <If when={filterText().length > 0}>
            <View onPress={() => filterText.set("")} style={{ padding: 3 }}>
              <SvgIcon name="close" size={13} color={tk().faint} />
            </View>
          </If>
        </View>
      </View>

      <Scroll testID="settings-scroll" style={{ flex: 1 }}>
        <View style={{ padding: 12, gap: 12, paddingBottom: 32 }}>
          {/* 1. APPEARANCE */}
          <If when={matchesSection("外观 appearance 主题 浅色 深色 强调色 圆角 直角 密度 扩展名 隐藏文件")}>
            <View testID="settings-section-appearance" style={sectionCardStyle()}>
              <Text style={{ fontSize: 13.5, fontWeight: "700", color: tk().text }}>{t("外观")}</Text>

              <ToggleRow
                testID="setting-dark-mode"
                title="深色模式"
                checked={() => darkMode()}
                onToggle={() => toggleTheme()}
              />

              {/* Accent Color Compact Dropdown (Single-Row Select) */}
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: "600", color: tk().text }}>主题强调色</Text>
                  <View
                    testID="setting-accent-dropdown"
                    onPress={() => accentDropdownOpen.set(!accentDropdownOpen())}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      minHeight: 32,
                      minWidth: 136,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: accentDropdownOpen() ? tk().accent : tk().borderStrong,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <View
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 999,
                          backgroundColor: darkMode()
                            ? currentAccentPreset().dark.accent
                            : currentAccentPreset().light.accent,
                        }}
                      />
                      <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>
                        {currentAccentPreset().label}
                      </Text>
                    </View>
                    <SvgIcon name="chevronDown" size={13} color={tk().faint} />
                  </View>
                </View>

                <If when={accentDropdownOpen()}>
                  <Scroll
                    testID="setting-accent-menu"
                    style={{
                      maxHeight: 280,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().borderStrong,
                      overflow: "hidden",
                    }}
                  >
                    <View>
                      <Each of={ACCENT_PRESETS} key={(p) => p.id}>
                        {(preset, idx) => {
                          const active = () => accentPresetId() === preset().id;
                          const dotColor = () => (darkMode() ? preset().dark.accent : preset().light.accent);
                          return (
                            <View
                              testID={`setting-accent-${preset().id}`}
                              onPress={() => {
                                accentPresetId.set(preset().id);
                                accentDropdownOpen.set(false);
                              }}
                              activeStyle={{ backgroundColor: tk().press }}
                              style={{
                                minHeight: 36,
                                paddingHorizontal: 11,
                                borderTopWidth: idx() === 0 ? 0 : 1,
                                borderTopColor: tk().gridLine,
                                backgroundColor: active() ? tk().sel : tk().raised,
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 8,
                              }}
                            >
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                                <View
                                  style={{
                                    width: 10,
                                    height: 10,
                                    borderRadius: 999,
                                    backgroundColor: dotColor(),
                                  }}
                                />
                                <Text
                                  style={{
                                    fontSize: 12.5,
                                    fontWeight: active() ? "600" : "500",
                                    color: active() ? tk().accent : tk().text,
                                  }}
                                >
                                  {preset().label}
                                </Text>
                              </View>
                              <If when={active()}>
                                <SvgIcon name="check" size={14} color={tk().accent} />
                              </If>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </Scroll>
                </If>
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: tk().text }}>圆角风格</Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(
                    [
                      { id: "rounded" as CornerStyle, label: "圆角 (5px)" },
                      { id: "square" as CornerStyle, label: "直角" },
                    ] as const
                  ).map((opt) => (
                    <View
                      testID={`setting-corner-${opt.id}`}
                      onPress={() => cornerStyle.set(opt.id)}
                      style={chipStyle(cornerStyle() === opt.id)}
                    >
                      <Text style={chipTextStyle(cornerStyle() === opt.id)}>{opt.label}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: tk().text }}>列表密度</Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(
                    [
                      { id: "comfortable" as ListDensity, label: "舒适" },
                      { id: "compact" as ListDensity, label: "紧凑" },
                    ] as const
                  ).map((opt) => (
                    <View
                      testID={`setting-density-${opt.id}`}
                      onPress={() => listDensity.set(opt.id)}
                      style={chipStyle(listDensity() === opt.id)}
                    >
                      <Text style={chipTextStyle(listDensity() === opt.id)}>{opt.label}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <ToggleRow
                testID="setting-show-ext"
                title="显示文件扩展名"
                checked={() => showFileExtensions()}
                onToggle={(v) => showFileExtensions.set(v)}
              />

              <ToggleRow
                testID="setting-show-hidden"
                title="显示隐藏文件 (.dot)"
                checked={() => showHiddenFiles()}
                onToggle={(v) => showHiddenFiles.set(v)}
              />
            </View>
          </If>

          {/* 2. BROWSING & BEHAVIOR */}
          <If when={matchesSection("浏览 行为 behavior 排序 目录优先 单击 双击 折叠屏 双栏 删除确认 提示")}>
            <View testID="settings-section-behavior" style={sectionCardStyle()}>
              <Text style={{ fontSize: 13.5, fontWeight: "700", color: tk().text }}>{t("浏览与行为")}</Text>

              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().text }}>默认排序</Text>
                  <View
                    testID="setting-sort-dir"
                    onPress={() => applyDefaultSortToPanes(defaultSortKey(), !defaultSortAsc())}
                    style={chipStyle(true)}
                  >
                    <Text style={chipTextStyle(true)}>{defaultSortAsc() ? "升序 ↑" : "降序 ↓"}</Text>
                  </View>
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {(
                    [
                      { id: "name" as SortKey, label: "名称" },
                      { id: "size" as SortKey, label: "大小" },
                      { id: "date" as SortKey, label: "修改时间" },
                      { id: "ext" as SortKey, label: "扩展名" },
                    ] as const
                  ).map((opt) => (
                    <View
                      testID={`setting-sort-${opt.id}`}
                      onPress={() => applyDefaultSortToPanes(opt.id, defaultSortAsc())}
                      style={chipStyle(defaultSortKey() === opt.id)}
                    >
                      <Text style={chipTextStyle(defaultSortKey() === opt.id)}>{opt.label}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <ToggleRow
                testID="setting-folders-first"
                title="文件夹置顶"
                checked={() => foldersFirst()}
                onToggle={(v) => foldersFirst.set(v)}
              />

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: tk().text }}>打开方式</Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(
                    [
                      { id: "single" as TapOpenMode, label: "单击打开" },
                      { id: "double" as TapOpenMode, label: "双击打开" },
                    ] as const
                  ).map((opt) => (
                    <View
                      testID={`setting-tap-${opt.id}`}
                      onPress={() => tapOpenMode.set(opt.id)}
                      style={chipStyle(tapOpenMode() === opt.id)}
                    >
                      <Text style={chipTextStyle(tapOpenMode() === opt.id)}>{opt.label}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().text }}>折叠屏双栏默认视图</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {(
                    [
                      { id: "external_or_peer" as FoldableDualPolicy, label: "本机 / 外接盘" },
                      { id: "local_dual" as FoldableDualPolicy, label: "双本机目录" },
                      { id: "last_used" as FoldableDualPolicy, label: "记住上次" },
                    ] as const
                  ).map((opt) => (
                    <View
                      testID={`setting-fold-policy-${opt.id}`}
                      onPress={() => foldableDualPolicy.set(opt.id)}
                      style={chipStyle(foldableDualPolicy() === opt.id)}
                    >
                      <Text style={chipTextStyle(foldableDualPolicy() === opt.id)}>{opt.label}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <ToggleRow
                testID="setting-confirm-delete"
                title="删除前二次确认"
                checked={() => confirmDelete()}
                onToggle={(v) => confirmDelete.set(v)}
              />

              <ToggleRow
                testID="setting-toast-done"
                title="操作完成提示"
                checked={() => toastOnDone()}
                onToggle={(v) => toastOnDone.set(v)}
              />
            </View>
          </If>

          {/* 3. SEARCH */}
          <If when={matchesSection("搜索 search smart case 智能大小写 正则 regex 隐藏 外接驱动器")}>
            <View testID="settings-section-search" style={sectionCardStyle()}>
              <Text style={{ fontSize: 13.5, fontWeight: "700", color: tk().text }}>{t("搜索设置")}</Text>

              <ToggleRow
                testID="setting-smart-case"
                title="智能大小写 (Smart Case)"
                subtitle="含大写字母时自动区分大小写"
                checked={() => searchSmartCase()}
                onToggle={(v) => applySearchDefaultsToPanes(v, searchRegexDefault())}
              />

              <ToggleRow
                testID="setting-regex-default"
                title="默认使用正则表达式 (.*)"
                checked={() => searchRegexDefault()}
                onToggle={(v) => applySearchDefaultsToPanes(searchSmartCase(), v)}
              />

              <ToggleRow
                testID="setting-search-hidden"
                title="搜索隐藏文件"
                checked={() => searchIncludeHidden()}
                onToggle={(v) => searchIncludeHidden.set(v)}
              />

              <ToggleRow
                testID="setting-search-external"
                title="搜索包含外接驱动器"
                checked={() => searchIncludeExternal()}
                onToggle={(v) => searchIncludeExternal.set(v)}
              />
            </View>
          </If>

          {/* 4. TRANSFER & CONNECTION */}
          <If when={matchesSection("跨端 传输 p2p 打洞 设备名 信令 中继 token 断点续传 冲突 重命名 替换 跳过 wifi 校验 sha256")}>
            <View testID="settings-section-transfer" style={sectionCardStyle()}>
              <Text style={{ fontSize: 13.5, fontWeight: "700", color: tk().text }}>传输与连接</Text>

              <View style={{ gap: 4 }}>
                <Text style={{ fontSize: 12, fontWeight: "600", color: tk().muted }}>设备名称</Text>
                <Input
                  testID="setting-device-name"
                  value={deviceName()}
                  onChange={(e) => deviceName.set(e.value)}
                  style={{
                    backgroundColor: tk().surface,
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                    paddingHorizontal: 9,
                    paddingVertical: 7,
                    fontSize: 12.5,
                    ...inputTextColors(),
                  }}
                />
              </View>

              <View style={{ gap: 4 }}>
                <Text style={{ fontSize: 12, fontWeight: "600", color: tk().muted }}>信令服务器地址</Text>
                <Input
                  testID="setting-signal-url"
                  value={signalServerUrl()}
                  onChange={(e) => signalServerUrl.set(e.value)}
                  placeholder="wss://your-signal.example/signal"
                  style={{
                    backgroundColor: tk().surface,
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                    paddingHorizontal: 9,
                    paddingVertical: 7,
                    fontSize: 12,
                    fontFamily: FONT_MONO,
                    ...inputTextColors(),
                  }}
                />
              </View>

              <View style={{ gap: 4 }}>
                <Text style={{ fontSize: 12, fontWeight: "600", color: tk().muted }}>访问令牌 (仅存本机)</Text>
                <Input
                  testID="setting-signal-token"
                  value={signalServerToken()}
                  onChange={(e) => signalServerToken.set(e.value)}
                  masked
                  placeholder="Bearer Token"
                  style={{
                    backgroundColor: tk().surface,
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                    paddingHorizontal: 9,
                    paddingVertical: 7,
                    fontSize: 12,
                    fontFamily: FONT_MONO,
                    ...inputTextColors(),
                  }}
                />
              </View>

              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().text }}>同名文件冲突策略</Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(
                    [
                      { id: "rename" as ConflictPolicy, label: "重命名" },
                      { id: "replace" as ConflictPolicy, label: "替换" },
                      { id: "skip" as ConflictPolicy, label: "跳过" },
                    ] as const
                  ).map((opt) => (
                    <View
                      testID={`setting-conflict-${opt.id}`}
                      onPress={() => conflictPolicy.set(opt.id)}
                      style={chipStyle(conflictPolicy() === opt.id)}
                    >
                      <Text style={chipTextStyle(conflictPolicy() === opt.id)}>{opt.label}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().text }}>校验算法</Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(["SHA-256", "BLAKE3", "MD5"] as ChecksumAlgo[]).map((algo) => (
                    <View
                      testID={`setting-algo-${algo}`}
                      onPress={() => defaultChecksumAlgo.set(algo)}
                      style={chipStyle(defaultChecksumAlgo() === algo)}
                    >
                      <Text style={chipTextStyle(defaultChecksumAlgo() === algo)}>{algo}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <ToggleRow
                testID="setting-auto-resume"
                title="自动断点续传"
                checked={() => autoResumeTransfers()}
                onToggle={(v) => autoResumeTransfers.set(v)}
              />

              <ToggleRow
                testID="setting-wifi-only"
                title="仅 Wi-Fi 传输大文件"
                checked={() => wifiOnlyLargeTransfers()}
                onToggle={(v) => wifiOnlyLargeTransfers.set(v)}
              />
            </View>
          </If>

          {/* 5. EXTERNAL STORAGE & PERMISSIONS */}
          <If when={matchesSection("外接存储 权限 saf manage_external_storage 分享 收件箱 存储空间分析 ssd usb sd")}>
            <View testID="settings-section-storage" style={sectionCardStyle()}>
              <Text style={{ fontSize: 13.5, fontWeight: "700", color: tk().text }}>{t("外接存储与权限")}</Text>

              <ToggleRow
                testID="setting-manage-all-files"
                title="所有文件访问权限"
                subtitle="用于高速读写内部存储与外接盘"
                checked={() => manageAllFilesGranted()}
                onToggle={(v) => manageAllFilesGranted.set(v)}
              />

              <ToggleRow
                testID="setting-share-inbox"
                title="接收系统分享"
                subtitle={`待处理 ${incomingShares().length} 项`}
                checked={() => shareInboxEnabled()}
                onToggle={(v) => shareInboxEnabled.set(v)}
              />

              <View style={{ flexDirection: "row", gap: 6 }}>
                <View
                  testID="settings-open-analyzer"
                  onPress={() => storageAnalyzerOpen.set(!storageAnalyzerOpen())}
                  style={{
                    flex: 1,
                    minHeight: 34,
                    borderRadius: uiR(5),
                    backgroundColor: tk().surface,
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>
                    {storageAnalyzerOpen() ? "收起空间分析" : "存储空间分析"}
                  </Text>
                </View>
                <View
                  testID="settings-test-share"
                  onPress={() =>
                    incomingShares().length > 0
                      ? incomingShareModal.set(incomingShares()[0])
                      : triggerSimulatedSystemShare()
                  }
                  style={{
                    flex: 1,
                    minHeight: 34,
                    borderRadius: uiR(5),
                    backgroundColor: tk().surface,
                    borderWidth: 1,
                    borderColor: tk().borderStrong,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>分享收件箱</Text>
                </View>
              </View>

              <If when={storageAnalyzerOpen()}>
                <View
                  testID="storage-analyzer-card"
                  style={{
                    padding: 10,
                    borderRadius: uiR(5),
                    backgroundColor: tk().surface,
                    borderWidth: 1,
                    borderColor: tk().border,
                    gap: 7,
                  }}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: tk().text }}>空间占比</Text>
                    <Text style={{ fontSize: 12, fontFamily: FONT_MONO, color: tk().accent, fontWeight: "600" }}>
                      {formatBytes(totalAnalyzed())}
                    </Text>
                  </View>
                  <View style={{ height: 8, borderRadius: uiR(4), backgroundColor: tk().border, flexDirection: "row", overflow: "hidden" }}>
                    <Each of={storageBreakdown()} key={(i) => i.id}>
                      {(item) => (
                        <View
                          style={{
                            flex: Math.max(0.03, item().bytes / totalAnalyzed()),
                            backgroundColor: tk()[item().colorKey],
                          }}
                        />
                      )}
                    </Each>
                  </View>
                  <Each of={storageBreakdown()} key={(i) => i.id}>
                    {(item) => (
                      <View
                        onPress={() => {
                          activeTab.set("browse");
                          navigatePane(activePaneSide(), item().targetUri);
                        }}
                        style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 3 }}
                      >
                        <Text style={{ fontSize: 12, color: tk().text }}>
                          {item().label} ({item().fileCount})
                        </Text>
                        <Text style={{ fontSize: 12, fontFamily: FONT_MONO, color: tk().faint }}>
                          {formatBytes(item().bytes)}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </If>

          {/* 6. LANGUAGE, UPDATES & ABOUT */}
          <If when={matchesSection("语言 language 中文 english 关于 about 更新 update ota 热更新 apk 版本 重置 恢复默认")}>
            <View testID="settings-section-about" style={sectionCardStyle()}>
              <Text style={{ fontSize: 13.5, fontWeight: "700", color: tk().text }}>语言与更新</Text>

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: tk().text }}>语言</Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(
                    [
                      { id: "zh-CN" as AppLanguage, label: "简体中文" },
                      { id: "en" as AppLanguage, label: "English" },
                    ] as const
                  ).map((opt) => (
                    <View
                      testID={`setting-lang-${opt.id}`}
                      onPress={() => {
                        language.set(opt.id);
                        persistAppStateSoon();
                      }}
                      style={chipStyle(language() === opt.id)}
                    >
                      <Text style={chipTextStyle(language() === opt.id)}>{opt.label}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <ToggleRow
                testID="setting-auto-ota"
                title="自动检查并下载热更新"
                subtitle="发现新版代码包时静默下载，下次重启生效"
                checked={() => autoCheckOta()}
                onToggle={(v) => {
                  autoCheckOta.set(v);
                  persistAppStateSoon();
                }}
              />

              {/* Version Info & OTA / APK Updater Card */}
              {() => {
                const shell = () => getSafeShellInfo();
                const pkg = () => getSafeRunningPackage();
                const pct = () =>
                  downloadTotal() && downloadTotal()! > 0
                    ? formatPercent(downloadReceived(), downloadTotal()!)
                    : 0;
                return (
                  <View
                    testID="settings-updater-card"
                    style={{
                      padding: 10,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      gap: 8,
                    }}
                  >
                    <View style={{ gap: 2 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: "700", color: tk().text }}>
                        OwlCommander Android · v{shell().version ?? "0.2.1"}
                      </Text>
                      <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                        底座 Build {shell().build ?? 1} · NSH {shell().nshVersion}
                      </Text>
                      <Text testID="settings-running-pkg" style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().muted }}>
                        {pkg()
                          ? `当前代码包：v${pkg()!.version} (Build ${pkg()!.build})`
                          : "当前代码包：底座内置版本"}
                      </Text>
                      <Text
                        testID="settings-native-bridge-status"
                        style={{
                          fontSize: 11,
                          fontFamily: FONT_MONO,
                          color: isAndroidNativeJniAvailable() ? tk().ok : tk().faint,
                        }}
                      >
                        原生桥接：{isAndroidNativeJniAvailable() ? "已就绪 (JNI)" : "未加载"}
                      </Text>
                      <If when={Boolean(activeUpdateMirror())}>
                        <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().accent }}>
                          当前镜像：{activeUpdateMirror()}
                        </Text>
                      </If>
                    </View>

                    {/* Optional Custom Mirror Base URL (Highest Priority) */}
                    <View style={{ gap: 4 }}>
                      <Text style={{ fontSize: 11, fontWeight: "600", color: tk().muted }}>
                        自定义更新镜像（可选，最高优先级）
                      </Text>
                      <Input
                        testID="setting-custom-mirror-input"
                        value={customUpdateMirror()}
                        onChange={(e) => {
                          customUpdateMirror.set(e.value);
                          setCustomUpdateMirrorUrl(e.value);
                        }}
                        placeholder="https://mirror.example.com/android（留空使用内置 4 源自动切换）"
                        style={{
                          backgroundColor: tk().raised,
                          borderRadius: uiR(5),
                          borderWidth: 1,
                          borderColor: tk().borderStrong,
                          paddingHorizontal: 8,
                          paddingVertical: 6,
                          fontSize: 11.5,
                          fontFamily: FONT_MONO,
                          ...inputTextColors(),
                        }}
                      />
                    </View>

                    <If when={updaterMessage().length > 0}>
                      <View
                        testID="settings-updater-status"
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 6,
                          borderRadius: uiR(5),
                          backgroundColor:
                            updaterStatus() === "ready_restart"
                              ? tk().okSoft
                              : updaterStatus() === "error"
                                ? tk().dangerSoft
                                : tk().raised,
                          borderWidth: 1,
                          borderColor:
                            updaterStatus() === "ready_restart"
                              ? tk().okBorder
                              : updaterStatus() === "error"
                                ? tk().dangerBorder
                                : tk().border,
                          gap: 5,
                        }}
                      >
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <Text
                            style={{
                              fontSize: 11.5,
                              fontWeight: "600",
                              color:
                                updaterStatus() === "ready_restart"
                                  ? tk().ok
                                  : updaterStatus() === "error"
                                    ? tk().danger
                                    : tk().text,
                              flex: 1,
                            }}
                          >
                            {updaterMessage()}
                          </Text>
                          <If when={Boolean(lastCheckedAt())}>
                            <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tk().faint }}>
                              {lastCheckedAt()}
                            </Text>
                          </If>
                        </View>

                        <If when={updaterStatus() === "downloading"}>
                          <View style={{ gap: 4 }}>
                            <View
                              style={{
                                height: 6,
                                borderRadius: uiR(4),
                                backgroundColor: tk().borderStrong,
                                overflow: "hidden",
                              }}
                            >
                              <View style={{ height: 6, width: `${pct()}%`, backgroundColor: tk().accent }} />
                            </View>
                            <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tk().faint }}>
                              {downloadTotal()
                                ? `${formatBytes(downloadReceived())} / ${formatBytes(downloadTotal()!)} (${pct()}%)`
                                : formatBytes(downloadReceived())}
                            </Text>
                          </View>
                        </If>
                      </View>
                    </If>

                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      <View
                        testID="setting-check-update"
                        onPress={() => {
                          checkAllUpdates({
                            silent: false,
                            autoDownload: autoCheckOta(),
                            locale: language(),
                            onToast: showToast,
                          }).catch(() => {});
                        }}
                        activeStyle={{ opacity: 0.85 }}
                        style={{
                          flex: 1,
                          minWidth: 110,
                          minHeight: 34,
                          paddingHorizontal: 10,
                          borderRadius: uiR(5),
                          backgroundColor: tk().primaryBtn,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "600", color: tk().primaryBtnFg }}>
                          {updaterStatus() === "checking" ? "正在检查…" : "检查更新"}
                        </Text>
                      </View>

                      <If when={availablePackage() !== null && updaterStatus() === "available"}>
                        <View
                          testID="setting-download-ota"
                          onPress={() => {
                            downloadPendingPackage({ silent: false, onToast: showToast }).catch(() => {});
                          }}
                          style={{
                            flex: 1,
                            minWidth: 110,
                            minHeight: 34,
                            paddingHorizontal: 10,
                            borderRadius: uiR(5),
                            backgroundColor: tk().okSoft,
                            borderWidth: 1,
                            borderColor: tk().okBorder,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "600", color: tk().ok }}>
                            下载热更新
                          </Text>
                        </View>
                      </If>

                      <If when={availableShellUpdate() !== null}>
                        <View
                          testID="setting-download-apk"
                          onPress={() => {
                            if (updaterStatus() !== "downloading") {
                              openShellApkDownload(showToast).catch(() => {});
                            }
                          }}
                          style={{
                            flex: 1,
                            minWidth: 120,
                            minHeight: 34,
                            paddingHorizontal: 10,
                            borderRadius: uiR(5),
                            backgroundColor: tk().raised,
                            borderWidth: 1,
                            borderColor: tk().accentBorder,
                            alignItems: "center",
                            justifyContent: "center",
                            opacity: updaterStatus() === "downloading" ? 0.65 : 1,
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "600", color: tk().accent }}>
                            {updaterStatus() === "downloading" ? "正在下载 APK…" : "应用内下载并安装"}
                          </Text>
                        </View>
                      </If>
                    </View>
                  </View>
                );
              }}

              <View
                testID="setting-reset-defaults"
                onPress={resetSettingsToDefaults}
                activeStyle={{ backgroundColor: tk().dangerSoft }}
                style={{
                  minHeight: 35,
                  borderRadius: uiR(5),
                  borderWidth: 1,
                  borderColor: tk().dangerBorder,
                  backgroundColor: tk().raised,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: tk().danger }}>
                  {t("恢复默认设置")}
                </Text>
              </View>
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
