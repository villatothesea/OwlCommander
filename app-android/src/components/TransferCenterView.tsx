import { Clipboard, Scroll, Text, View, effect } from "nsh";
import { SpinningIcon, SvgIcon } from "../icons";
import { LOCAL_HOST_ID } from "../mockData";
import { isRealAndroidRuntime } from "../nativeBackend";
import { natTypeLabel, transportBadgeText } from "../p2pHolePunch";
import {
  activePeerId,
  activeQueueTransfers,
  activeTab,
  applyNetworkScenario,
  cancelTransfer,
  clearCompletedHistory,
  defaultChecksumAlgo,
  deviceName,
  discoveredLanPeers,
  finishTransferNow,
  fsStore,
  historyTransfers,
  lanScanning,
  lastDiagnostic,
  locateDirInBrowse,
  myPairingOfferUri,
  nativeIdentity,
  openLanPairModal,
  openPeerInWorkspace,
  openQrScanner,
  peers,
  previewEntry,
  runPeerDiagnostic,
  scanLanPeersNow,
  showToast,
  togglePauseResumeTransfer,
  tokens,
  transferSubTab,
  uiR,
} from "../state";
import { FONT_MONO, formatBytes, formatPercent, formatSpeed } from "../theme";
import type { TransferSubTab, TransferTask, TransportKind } from "../types";

function transportColors(transport: TransportKind, tk: ReturnType<typeof tokens>) {
  switch (transport) {
    case "lan_direct":
      return { fg: tk.ok, bg: tk.okSoft, bd: tk.okBorder };
    case "p2p_holepunch":
      return { fg: tk.accent, bg: tk.accentSoft, bd: tk.accentBorder };
    case "symmetric_nat_blocked":
      return { fg: tk.warn, bg: tk.warnSoft, bd: tk.warnBorder };
    case "offline":
      return { fg: tk.faint, bg: tk.surface, bd: tk.border };
  }
}

function taskTransportLabel(t: TransferTask["transport"]): string {
  switch (t) {
    case "lan_direct":
      return "LAN 直连";
    case "p2p_holepunch":
      return "P2P 直连";
    case "usb_otg":
      return "USB";
    case "symmetric_nat_blocked":
      return "不可直连";
    case "offline":
      return "离线";
  }
}

export function TransferCenterView() {
  const tk = tokens;
  const subTabs: { id: TransferSubTab; label: string; count: () => number }[] = [
    { id: "devices", label: "设备", count: () => peers().length },
    { id: "queue", label: "队列", count: () => activeQueueTransfers().length },
    { id: "history", label: "历史", count: () => historyTransfers().length },
  ];

  let autoLanScannedOnce = false;
  effect(() => {
    if (
      activeTab() === "transfer" &&
      transferSubTab() === "devices" &&
      isRealAndroidRuntime() &&
      !autoLanScannedOnce
    ) {
      autoLanScannedOnce = true;
      scanLanPeersNow(false).catch(() => {});
    }
  });

  const copyMyOffer = async () => {
    try {
      await Clipboard.writeText(myPairingOfferUri());
      showToast("已复制配对链接", "ok");
    } catch {
      showToast("已生成配对链接", "info");
    }
  };

  const openHistoryFile = (task: TransferTask) => {
    const dirItems = fsStore()[task.targetDirUri] ?? [];
    const found = dirItems.find((e) => e.name === task.fileName);
    if (found) {
      previewEntry.set(found);
    } else {
      locateDirInBrowse(task.targetDirUri);
    }
  };

  return (
    <View testID="screen-transfer" style={{ flex: 1, backgroundColor: tk().bg }}>
      {/* Compact PC-style Segmented Bar */}
      <View
        style={{
          backgroundColor: tk().toolbar,
          borderBottomWidth: 1,
          borderBottomColor: tk().border,
          paddingHorizontal: 12,
          paddingVertical: 7,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <Each of={subTabs} key={(s) => s.id}>
          {(tab) => {
            const active = () => transferSubTab() === tab().id;
            return (
              <View
                testID={`transfer-subtab-${tab().id}`}
                onPress={() => transferSubTab.set(tab().id)}
                style={{
                  flex: 1,
                  minHeight: 34,
                  borderRadius: uiR(5),
                  backgroundColor: active() ? tk().raised : "transparent",
                  borderWidth: 1,
                  borderColor: active() ? tk().borderStrong : "transparent",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 5,
                }}
              >
                <Text
                  style={{
                    fontSize: 12.5,
                    fontWeight: active() ? "700" : "500",
                    color: active() ? tk().text : tk().faint,
                  }}
                >
                  {tab().label}
                </Text>
                <Text
                  style={{
                    fontSize: 11,
                    fontFamily: FONT_MONO,
                    color: active() ? tk().accent : tk().faint,
                  }}
                >
                  {tab().count()}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>

      <Scroll testID="transfer-scroll" style={{ flex: 1 }}>
        <View style={{ padding: 12, gap: 10, paddingBottom: 28 }}>
          {/* SUB-TAB 1: PAIRED DEVICES */}
          <If when={transferSubTab() === "devices"}>
            <View testID="transfer-devices-section" style={{ gap: 10 }}>
              {/* Minimal Device Identity Strip (NO verbose policy banner!) */}
              <View
                style={{
                  backgroundColor: tk().surface,
                  borderRadius: uiR(5),
                  borderWidth: 1,
                  borderColor: tk().border,
                  padding: 11,
                  gap: 9,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ fontSize: 13.5, fontWeight: "700", color: tk().text }}>
                      {deviceName()}
                    </Text>
                    <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                      {nativeIdentity()?.hostId ?? LOCAL_HOST_ID}
                    </Text>
                  </View>
                  <View
                    testID="peers-open-qr"
                    onPress={() => openQrScanner("scan")}
                    activeStyle={{ opacity: 0.85 }}
                    style={{
                      minHeight: 34,
                      paddingHorizontal: 11,
                      borderRadius: uiR(5),
                      backgroundColor: tk().primaryBtn,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                    }}
                  >
                    <SvgIcon name="qr" size={14} color={tk().primaryBtnFg} />
                    <Text style={{ fontSize: 12, fontWeight: "600", color: tk().primaryBtnFg }}>
                      扫一扫配对
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: "row", gap: 6 }}>
                  <View
                    testID="peers-copy-offer"
                    onPress={copyMyOffer}
                    style={{
                      flex: 1,
                      minHeight: 32,
                      borderRadius: uiR(5),
                      borderWidth: 1,
                      borderColor: tk().borderStrong,
                      backgroundColor: tk().raised,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 5,
                    }}
                  >
                    <SvgIcon name="copy" size={13} color={tk().iconFg} />
                    <Text style={{ fontSize: 12, fontWeight: "600", color: tk().muted }}>复制配对链接</Text>
                  </View>
                  <View
                    testID="peers-run-diag-primary"
                    onPress={() => runPeerDiagnostic(activePeerId())}
                    style={{
                      flex: 1,
                      minHeight: 32,
                      borderRadius: uiR(5),
                      borderWidth: 1,
                      borderColor: tk().borderStrong,
                      backgroundColor: tk().raised,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 5,
                    }}
                  >
                    <SvgIcon name="sync" size={13} color={tk().accent} />
                    <Text style={{ fontSize: 12, fontWeight: "600", color: tk().accent }}>连接测试</Text>
                  </View>
                </View>
              </View>

              {/* Nearby LAN Devices (UDP Port 19428 Auto-Discovery + 6-Digit Short Code Pairing) */}
              <View
                testID="lan-nearby-section"
                style={{
                  backgroundColor: tk().surface,
                  borderRadius: uiR(5),
                  borderWidth: 1,
                  borderColor: tk().border,
                  padding: 11,
                  gap: 8,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                    <SvgIcon name="monitor" size={15} color={tk().accent} />
                    <Text style={{ fontSize: 13, fontWeight: "700", color: tk().text }}>
                      附近局域网设备
                    </Text>
                    <If when={discoveredLanPeers().length > 0}>
                      <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().accent }}>
                        ({discoveredLanPeers().length})
                      </Text>
                    </If>
                  </View>
                  <View
                    testID="lan-rescan-btn"
                    onPress={() => {
                      if (!lanScanning()) void scanLanPeersNow(true);
                    }}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      minHeight: 28,
                      paddingHorizontal: 9,
                      borderRadius: uiR(5),
                      backgroundColor: tk().raised,
                      borderWidth: 1,
                      borderColor: tk().borderStrong,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                    }}
                  >
                    <SpinningIcon name="refresh" size={12} color={tk().accent} spinning={lanScanning} />
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().accent }}>
                      {lanScanning() ? "扫描中…" : "扫描局域网"}
                    </Text>
                  </View>
                </View>

                <If
                  when={discoveredLanPeers().length > 0}
                  else={
                    <Text style={{ fontSize: 11.5, color: tk().faint, lineHeight: 17 }}>
                      {lanScanning()
                        ? "正在通过 UDP 19428 广播发现同一 Wi-Fi 下开启了 OwlPeer 主机的电脑…"
                        : "同一 Wi-Fi 下电脑开启 OwlPeer 主机后会自动出现在此处，点击即可输入 6 位数字码直连配对。"}
                    </Text>
                  }
                >
                  <View style={{ gap: 6 }}>
                    <Each of={discoveredLanPeers()} key={(p) => p.hostId}>
                      {(lanPeer) => (
                        <View
                          testID={`lan-peer-card-${lanPeer().hostId}`}
                          onPress={() => openLanPairModal(lanPeer())}
                          activeStyle={{ backgroundColor: tk().press }}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            padding: 9,
                            borderRadius: uiR(5),
                            backgroundColor: tk().raised,
                            borderWidth: 1,
                            borderColor: tk().accentBorder,
                          }}
                        >
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text style={{ fontSize: 13, fontWeight: "700", color: tk().text, numberOfLines: 1 }}>
                              {lanPeer().name}
                            </Text>
                            <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().muted, numberOfLines: 1 }}>
                              {lanPeer().direct[0] ?? `${lanPeer().ip}:${lanPeer().port}`}
                            </Text>
                          </View>
                          <View
                            testID={`lan-peer-pair-btn-${lanPeer().hostId}`}
                            style={{
                              minHeight: 30,
                              paddingHorizontal: 10,
                              borderRadius: uiR(5),
                              backgroundColor: tk().primaryBtn,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ fontSize: 11.5, fontWeight: "700", color: tk().primaryBtnFg }}>
                              6位码配对
                            </Text>
                          </View>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>
              </View>

              {/* Paired Devices List */}
              <If
                when={peers().length > 0}
                else={
                  <View
                    testID="transfer-devices-empty"
                    style={{
                      padding: 24,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <SvgIcon name="remote" size={24} color={tk().faint} />
                    <Text style={{ fontSize: 13, fontWeight: "600", color: tk().muted }}>
                      暂无已配对设备
                    </Text>
                    <Text style={{ fontSize: 11.5, color: tk().faint, textAlign: "center" }}>
                      点击「扫一扫配对」或复制电脑端配对链接一键导入
                    </Text>
                  </View>
                }
              >
                <View
                  style={{
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: tk().border,
                    backgroundColor: tk().raised,
                    overflow: "hidden",
                  }}
                >
                  <Each of={peers()} key={(p) => p.hostId}>
                  {(peer, idx) => {
                    const colors = () => transportColors(peer().transport, tk());
                    const blocked = () =>
                      peer().transport === "symmetric_nat_blocked" || peer().transport === "offline";
                    return (
                      <View
                        testID={`peer-card-${peer().hostId}`}
                        style={{
                          padding: 11,
                          borderTopWidth: idx() === 0 ? 0 : 1,
                          borderTopColor: tk().gridLine,
                          gap: 9,
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                          <View
                            style={{
                              width: 36,
                              height: 36,
                              borderRadius: uiR(5),
                              backgroundColor: tk().surface,
                              borderWidth: 1,
                              borderColor: tk().border,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <SvgIcon
                              name={peer().platform === "windows" ? "monitor" : "phone"}
                              size={17}
                              color={tk().iconFg}
                            />
                          </View>
                          <View style={{ flex: 1, gap: 2 }}>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <Text style={{ fontSize: 13.5, fontWeight: "600", color: tk().text }}>
                                {peer().name}
                              </Text>
                              <View
                                testID={`peer-badge-${peer().hostId}`}
                                style={{
                                  paddingHorizontal: 6,
                                  paddingVertical: 1,
                                  borderRadius: uiR(4),
                                  backgroundColor: colors().bg,
                                  borderWidth: 1,
                                  borderColor: colors().bd,
                                }}
                              >
                                <Text style={{ fontSize: 10.5, fontWeight: "600", color: colors().fg }}>
                                  {transportBadgeText(peer().transport)}
                                  {peer().rttMs !== null ? ` · ${peer().rttMs}ms` : ""}
                                </Text>
                              </View>
                            </View>
                            <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                              {peer().lanEndpoints[0] ?? peer().stunEndpoint}
                            </Text>
                          </View>
                        </View>

                        <View style={{ flexDirection: "row", gap: 6 }}>
                          <View
                            testID={`peer-browse-${peer().hostId}`}
                            onPress={() => openPeerInWorkspace(peer())}
                            style={{
                              flex: 1,
                              minHeight: 33,
                              borderRadius: uiR(5),
                              backgroundColor: blocked() ? tk().surface : tk().accentSoft,
                              borderWidth: 1,
                              borderColor: blocked() ? tk().border : tk().accentBorder,
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 5,
                            }}
                          >
                            <SvgIcon
                              name="folder"
                              size={13}
                              color={blocked() ? tk().faint : tk().accent}
                            />
                            <Text
                              style={{
                                fontSize: 12,
                                fontWeight: "600",
                                color: blocked() ? tk().faint : tk().accent,
                              }}
                            >
                              浏览文件
                            </Text>
                          </View>
                          <View
                            testID={`peer-punch-${peer().hostId}`}
                            onPress={() => runPeerDiagnostic(peer().hostId)}
                            style={{
                              minHeight: 33,
                              paddingHorizontal: 11,
                              borderRadius: uiR(5),
                              borderWidth: 1,
                              borderColor: tk().borderStrong,
                              backgroundColor: tk().raised,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 4,
                            }}
                          >
                            <SvgIcon name="sync" size={12} color={tk().iconFg} />
                            <Text style={{ fontSize: 12, fontWeight: "600", color: tk().muted }}>诊断</Text>
                          </View>
                        </View>
                      </View>
                    );
                  }}
                </Each>
                </View>
              </If>

              {/* Concise Connection Diagnostic Card (only shown when triggered) */}
              <If when={lastDiagnostic() !== null}>
                {() => {
                  const d = () => lastDiagnostic()!;
                  const isBlocked = () => d().transport === "symmetric_nat_blocked";
                  return (
                    <View
                      testID="holepunch-diagnostic-card"
                      style={{
                        backgroundColor: tk().surface,
                        borderRadius: uiR(5),
                        borderWidth: 1,
                        borderColor: isBlocked() ? tk().warnBorder : tk().border,
                        padding: 11,
                        gap: 8,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                        <Text style={{ fontSize: 12.5, fontWeight: "700", color: tk().text }}>
                          连接诊断 · {transportBadgeText(d().transport)}
                        </Text>
                        <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                          {natTypeLabel(d().localNat)}
                        </Text>
                      </View>

                      <View style={{ backgroundColor: tk().raised, borderRadius: uiR(5), borderWidth: 1, borderColor: tk().border, padding: 8, gap: 4 }}>
                        <Each of={d().logs} key={(l) => `${l.ts}-${l.stage}`}>
                          {(log) => (
                            <View style={{ flexDirection: "row", gap: 6 }}>
                              <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tk().faint }}>{log().ts}</Text>
                              <Text style={{ flex: 1, fontSize: 11.5, color: tk().muted }}>{log().detail}</Text>
                            </View>
                          )}
                        </Each>
                      </View>

                      <If when={d().advice.length > 0}>
                        <View
                          testID="symmetric-nat-advice"
                          style={{
                            backgroundColor: tk().warnSoft,
                            borderRadius: uiR(5),
                            borderWidth: 1,
                            borderColor: tk().warnBorder,
                            padding: 10,
                            gap: 5,
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "700", color: tk().warn }}>
                            当前网络无法直连，建议：
                          </Text>
                          <Each of={d().advice} key={(a) => a}>
                            {(tip, idx) => (
                              <Text style={{ fontSize: 11.5, color: tk().text }}>
                                {idx() + 1}. {tip()}
                              </Text>
                            )}
                          </Each>
                          <View
                            testID="nat-switch-hotspot"
                            onPress={() => {
                              applyNetworkScenario("lan_direct");
                              showToast("已切换至局域网直连", "ok");
                            }}
                            style={{
                              minHeight: 33,
                              marginTop: 4,
                              borderRadius: uiR(5),
                              backgroundColor: tk().primaryBtn,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ fontSize: 12, fontWeight: "600", color: tk().primaryBtnFg }}>
                              切换局域网 / 热点重试
                            </Text>
                          </View>
                        </View>
                      </If>
                    </View>
                  );
                }}
              </If>
            </View>
          </If>

          {/* SUB-TAB 2: ACTIVE QUEUE */}
          <If when={transferSubTab() === "queue"}>
            <View testID="transfer-queue-section" style={{ gap: 8 }}>
              <If
                when={activeQueueTransfers().length > 0}
                else={
                  <View
                    style={{
                      padding: 24,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      gap: 5,
                    }}
                  >
                    <SvgIcon name="check" size={20} color={tk().ok} />
                    <Text style={{ fontSize: 13, fontWeight: "600", color: tk().muted }}>
                      暂无进行中的传输
                    </Text>
                  </View>
                }
              >
                <Each of={activeQueueTransfers()} key={(t) => t.id}>
                  {(task) => {
                    const pct = () => formatPercent(task().transferredBytes, task().totalBytes);
                    const isPaused = () => task().status === "paused";
                    return (
                      <View
                        testID={`transfer-card-${task().id}`}
                        style={{
                          backgroundColor: tk().raised,
                          borderRadius: uiR(5),
                          borderWidth: 1,
                          borderColor: tk().border,
                          padding: 11,
                          gap: 8,
                        }}
                      >
                        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text style={{ fontSize: 13.5, fontWeight: "600", color: tk().text, numberOfLines: 1 }}>
                              {task().fileName}
                            </Text>
                            <Text style={{ fontSize: 11, color: tk().faint, numberOfLines: 1 }}>
                              {task().sourceLabel} → {task().targetLabel}
                            </Text>
                          </View>
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: uiR(4),
                              backgroundColor: tk().accentSoft,
                              borderWidth: 1,
                              borderColor: tk().accentBorder,
                              alignSelf: "flex-start",
                            }}
                          >
                            <Text style={{ fontSize: 10.5, fontWeight: "600", color: tk().accent }}>
                              {taskTransportLabel(task().transport)}
                            </Text>
                          </View>
                        </View>

                        <View style={{ gap: 4 }}>
                          <View style={{ height: 5, borderRadius: uiR(4), backgroundColor: tk().surfaceAlt, overflow: "hidden" }}>
                            <View
                              style={{
                                height: 5,
                                width: `${pct()}%`,
                                backgroundColor: isPaused() ? tk().warn : tk().accent,
                              }}
                            />
                          </View>
                          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                            <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().muted }}>
                              {formatBytes(task().transferredBytes)} / {formatBytes(task().totalBytes)} ({pct()}%)
                            </Text>
                            <Text style={{ fontSize: 11, fontWeight: "600", color: isPaused() ? tk().warn : tk().accent }}>
                              {isPaused() ? "已暂停" : formatSpeed(task().speedBps)}
                            </Text>
                          </View>
                        </View>

                        <View style={{ flexDirection: "row", gap: 6 }}>
                          <View
                            testID={`transfer-toggle-${task().id}`}
                            onPress={() => togglePauseResumeTransfer(task().id)}
                            style={{
                              flex: 1,
                              minHeight: 33,
                              borderRadius: uiR(5),
                              backgroundColor: isPaused() ? tk().primaryBtn : tk().surface,
                              borderWidth: 1,
                              borderColor: isPaused() ? tk().primaryBtn : tk().borderStrong,
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 4,
                            }}
                          >
                            <SvgIcon
                              name={isPaused() ? "play" : "pause"}
                              size={12}
                              color={isPaused() ? tk().primaryBtnFg : tk().iconFg}
                            />
                            <Text style={{ fontSize: 12, fontWeight: "600", color: isPaused() ? tk().primaryBtnFg : tk().text }}>
                              {isPaused() ? "继续" : "暂停"}
                            </Text>
                          </View>
                          <View
                            testID={`transfer-finish-${task().id}`}
                            onPress={() => finishTransferNow(task().id)}
                            style={{
                              minHeight: 33,
                              paddingHorizontal: 10,
                              borderRadius: uiR(5),
                              backgroundColor: tk().okSoft,
                              borderWidth: 1,
                              borderColor: tk().okBorder,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().ok }}>完成校验</Text>
                          </View>
                          <View
                            testID={`transfer-cancel-${task().id}`}
                            onPress={() => cancelTransfer(task().id)}
                            style={{
                              minHeight: 33,
                              paddingHorizontal: 10,
                              borderRadius: uiR(5),
                              borderWidth: 1,
                              borderColor: tk().borderStrong,
                              backgroundColor: tk().raised,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().danger }}>取消</Text>
                          </View>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </If>
            </View>
          </If>

          {/* SUB-TAB 3: HISTORY */}
          <If when={transferSubTab() === "history"}>
            <View testID="transfer-history-section" style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={{ fontSize: 12.5, fontWeight: "700", color: tk().text }}>
                  历史记录 ({historyTransfers().length})
                </Text>
                <If when={historyTransfers().some((t) => t.status === "completed")}>
                  <View
                    testID="history-clear-completed"
                    onPress={clearCompletedHistory}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "600", color: tk().muted }}>清空已完成</Text>
                  </View>
                </If>
              </View>

              <If
                when={historyTransfers().length > 0}
                else={
                  <View
                    style={{
                      padding: 24,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                    }}
                  >
                    <Text style={{ fontSize: 13, color: tk().faint }}>暂无记录</Text>
                  </View>
                }
              >
                <Each of={historyTransfers()} key={(t) => t.id}>
                  {(task) => {
                    const isFailed = () => task().status === "failed";
                    return (
                      <View
                        testID={`history-card-${task().id}`}
                        style={{
                          backgroundColor: tk().raised,
                          borderRadius: uiR(5),
                          borderWidth: 1,
                          borderColor: isFailed() ? tk().dangerBorder : tk().border,
                          padding: 11,
                          gap: 7,
                        }}
                      >
                        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text style={{ fontSize: 13.5, fontWeight: "600", color: tk().text, numberOfLines: 1 }}>
                              {task().fileName}
                            </Text>
                            <Text style={{ fontSize: 11, color: tk().faint, numberOfLines: 1 }}>
                              {task().sourceLabel} → {task().targetLabel}
                            </Text>
                          </View>
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: uiR(4),
                              backgroundColor: isFailed() ? tk().dangerSoft : tk().okSoft,
                              borderWidth: 1,
                              borderColor: isFailed() ? tk().dangerBorder : tk().okBorder,
                              alignSelf: "flex-start",
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 10.5,
                                fontWeight: "600",
                                color: isFailed() ? tk().danger : tk().ok,
                              }}
                            >
                              {isFailed() ? "失败" : `已校验 ${defaultChecksumAlgo()}`}
                            </Text>
                          </View>
                        </View>

                        <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                          {formatBytes(task().totalBytes)} · {taskTransportLabel(task().transport)} · {task().completedAt ?? task().startedAt}
                        </Text>

                        <View style={{ flexDirection: "row", gap: 6 }}>
                          <If
                            when={isFailed()}
                            else={
                              <View
                                testID={`history-open-${task().id}`}
                                onPress={() => openHistoryFile(task())}
                                style={{
                                  flex: 1,
                                  minHeight: 32,
                                  borderRadius: uiR(5),
                                  backgroundColor: tk().surface,
                                  borderWidth: 1,
                                  borderColor: tk().borderStrong,
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>打开</Text>
                              </View>
                            }
                          >
                            <View
                              testID={`history-retry-${task().id}`}
                              onPress={() => {
                                togglePauseResumeTransfer(task().id);
                                transferSubTab.set("queue");
                              }}
                              style={{
                                flex: 1,
                                minHeight: 32,
                                borderRadius: uiR(5),
                                backgroundColor: tk().primaryBtn,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Text style={{ fontSize: 12, fontWeight: "600", color: tk().primaryBtnFg }}>
                                断点重试
                              </Text>
                            </View>
                          </If>

                          <View
                            testID={`history-locate-${task().id}`}
                            onPress={() => locateDirInBrowse(task().targetDirUri)}
                            style={{
                              minHeight: 32,
                              paddingHorizontal: 11,
                              borderRadius: uiR(5),
                              backgroundColor: tk().surface,
                              borderWidth: 1,
                              borderColor: tk().borderStrong,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ fontSize: 12, fontWeight: "600", color: tk().muted }}>定位</Text>
                          </View>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </If>
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
