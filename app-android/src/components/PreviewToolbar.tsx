import { Scroll, Text, View } from "nsh";
import { SvgIcon } from "../icons";
import {
  applyNetworkScenario,
  darkMode,
  effectiveViewport,
  markInnerHorizontalTouch,
  networkScenario,
  previewFormFactor,
  previewToolbarExpanded,
  toggleExternalVolumeAttach,
  toggleTheme,
  tokens,
  triggerSimulatedSystemShare,
  uiR,
  volumes,
} from "../state";
import type { NetworkScenario, PreviewFormFactor } from "../types";

export function PreviewToolbar() {
  const tk = tokens;

  const chipStyle = (active: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: uiR(5),
    borderWidth: 1,
    borderColor: active ? tk().accent : tk().borderStrong,
    backgroundColor: active ? tk().accentSoft : tk().raised,
  });

  const formFactors: { id: PreviewFormFactor; label: string }[] = [
    { id: "phone", label: "直板 390×844" },
    { id: "foldable", label: "折叠屏 840×960" },
    { id: "auto", label: "自适应" },
  ];

  const scenarios: { id: NetworkScenario; label: string }[] = [
    { id: "lan_direct", label: "LAN 直连" },
    { id: "p2p_holepunch", label: "P2P 直连" },
    { id: "symmetric_nat_blocked", label: "对称 NAT" },
    { id: "offline", label: "离线" },
  ];

  return (
    <View
      testID="preview-toolbar"
      style={{
        backgroundColor: tk().chrome,
        borderBottomWidth: 1,
        borderBottomColor: tk().border,
        paddingHorizontal: 10,
        paddingVertical: 5,
        gap: 5,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View
            style={{
              paddingHorizontal: 6,
              paddingVertical: 1,
              borderRadius: uiR(4),
              backgroundColor: tk().primaryBtn,
            }}
          >
            <Text style={{ fontSize: 10, fontWeight: "700", color: tk().primaryBtnFg }}>PREVIEW</Text>
          </View>
          <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().muted }}>
            {Math.round(effectiveViewport().width)}×{Math.round(effectiveViewport().height)}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View testID="preview-toggle-theme" onPress={toggleTheme} style={chipStyle(darkMode())}>
            <SvgIcon name={darkMode() ? "sun" : "moon"} size={12} color={darkMode() ? tk().accent : tk().iconFg} />
            <Text style={{ fontSize: 11, fontWeight: "600", color: darkMode() ? tk().accent : tk().muted }}>
              {darkMode() ? "深色" : "浅色"}
            </Text>
          </View>
          <View
            testID="preview-toggle-collapse"
            onPress={() => previewToolbarExpanded.set(!previewToolbarExpanded())}
            style={chipStyle(false)}
          >
            <Text style={{ fontSize: 11, color: tk().muted }}>
              {previewToolbarExpanded() ? "收起" : "展开"}
            </Text>
          </View>
        </View>
      </View>

      <If when={previewToolbarExpanded()}>
        <Scroll horizontal scrollbar={false} onPressDown={markInnerHorizontalTouch}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 1 }}>
            <Each of={formFactors} key={(f) => f.id}>
              {(f) => (
                <View
                  testID={`preview-form-${f().id}`}
                  onPress={() => previewFormFactor.set(f().id)}
                  style={chipStyle(previewFormFactor() === f().id)}
                >
                  <SvgIcon
                    name={f().id === "foldable" ? "fold" : f().id === "phone" ? "phone" : "layout"}
                    size={12}
                    color={previewFormFactor() === f().id ? tk().accent : tk().faint}
                  />
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: previewFormFactor() === f().id ? tk().accent : tk().muted,
                    }}
                  >
                    {f().label}
                  </Text>
                </View>
              )}
            </Each>

            <View style={{ width: 1, height: 14, backgroundColor: tk().borderStrong, marginHorizontal: 2 }} />

            <Each of={volumes()} key={(v) => v.id}>
              {(v) => (
                <View
                  testID={`preview-otg-${v().id}`}
                  onPress={() => toggleExternalVolumeAttach(v().id)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: uiR(5),
                    borderWidth: 1,
                    borderColor: v().attached ? tk().okBorder : tk().borderStrong,
                    backgroundColor: v().attached ? tk().okSoft : tk().raised,
                  }}
                >
                  <SvgIcon
                    name={v().mediaKind === "SSD" ? "hdd" : v().mediaKind === "SD" ? "sd" : "usb"}
                    size={12}
                    color={v().attached ? tk().ok : tk().faint}
                  />
                  <Text style={{ fontSize: 11, fontWeight: "600", color: v().attached ? tk().ok : tk().muted }}>
                    {v().mediaKind} {v().attached ? "已插" : "拔出"}
                  </Text>
                </View>
              )}
            </Each>

            <View style={{ width: 1, height: 14, backgroundColor: tk().borderStrong, marginHorizontal: 2 }} />

            <Each of={scenarios} key={(s) => s.id}>
              {(s) => (
                <View
                  testID={`preview-net-${s().id}`}
                  onPress={() => applyNetworkScenario(s().id)}
                  style={chipStyle(networkScenario() === s().id)}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: networkScenario() === s().id ? tk().accent : tk().muted,
                    }}
                  >
                    {s().label}
                  </Text>
                </View>
              )}
            </Each>

            <View style={{ width: 1, height: 14, backgroundColor: tk().borderStrong, marginHorizontal: 2 }} />

            <View
              testID="preview-trigger-share"
              onPress={triggerSimulatedSystemShare}
              style={chipStyle(false)}
            >
              <SvgIcon name="share" size={12} color={tk().violet} />
              <Text style={{ fontSize: 11, fontWeight: "600", color: tk().violet }}>
                模拟分享
              </Text>
            </View>
          </View>
        </Scroll>
      </If>
    </View>
  );
}
