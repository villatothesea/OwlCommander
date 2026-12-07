import { Text, View } from "nsh";
import { SvgIcon } from "../icons";
import {
  activePaneSide,
  hingeDivisionWidth,
  isFoldableExpanded,
  leftPane,
  rightPane,
  swapDualPanes,
  tokens,
  transferSelectedAcrossPanes,
  uiR,
} from "../state";
import { FileBrowserPane } from "./FileBrowserPane";

export function DualPaneWorkspace() {
  const tk = tokens;
  const leftSelCount = () => leftPane().selectedUris.length;
  const rightSelCount = () => rightPane().selectedUris.length;

  return (
    <View testID="screen-browse" style={{ flex: 1, backgroundColor: tk().bg }}>
      {/* COMPACT PHONE: Single clean FileBrowserPane directly (NO duplicate A/B capsule row!) */}
      <If
        when={isFoldableExpanded()}
        else={
          <View testID="compact-workspace" style={{ flex: 1 }}>
            <If when={activePaneSide() === "left"} else={<FileBrowserPane side="right" />}>
              <FileBrowserPane side="left" />
            </If>
          </View>
        }
      >
        {/* FOLDABLE EXPANDED: Native Dual-Pane with independent Top Volume Tabs & restrained PC cross-pane bar */}
        <View testID="foldable-dual-pane" style={{ flex: 1, padding: 8, gap: 8, backgroundColor: tk().surface }}>
          <View
            testID="dual-pane-transfer-bar"
            style={{
              backgroundColor: tk().raised,
              borderRadius: uiR(5),
              borderWidth: 1,
              borderColor: tk().border,
              paddingHorizontal: 10,
              paddingVertical: 6,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <SvgIcon name="fold" size={14} color={tk().iconFg} />
              <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>双栏</Text>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View
                testID="dual-pane-send-right"
                onPress={() => transferSelectedAcrossPanes("left", "copy")}
                activeStyle={{ opacity: 0.85 }}
                style={{
                  minHeight: 30,
                  paddingHorizontal: 10,
                  borderRadius: uiR(5),
                  backgroundColor: leftSelCount() > 0 ? tk().primaryBtn : tk().surface,
                  borderWidth: 1,
                  borderColor: leftSelCount() > 0 ? tk().primaryBtn : tk().borderStrong,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: leftSelCount() > 0 ? tk().primaryBtnFg : tk().faint,
                  }}
                >
                  → 复制到右栏{leftSelCount() > 0 ? ` (${leftSelCount()})` : ""}
                </Text>
              </View>

              <If when={leftSelCount() > 0}>
                <View
                  testID="dual-pane-move-right"
                  onPress={() => transferSelectedAcrossPanes("left", "move")}
                  activeStyle={{ opacity: 0.85 }}
                  style={{
                    minHeight: 30,
                    paddingHorizontal: 10,
                    borderRadius: uiR(5),
                    backgroundColor: tk().warnSoft,
                    borderWidth: 1,
                    borderColor: tk().warnBorder,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: tk().warn }}>
                    → 移动到右栏
                  </Text>
                </View>
              </If>

              <View
                testID="dual-pane-pull-left"
                onPress={() => transferSelectedAcrossPanes("right", "copy")}
                activeStyle={{ opacity: 0.85 }}
                style={{
                  minHeight: 30,
                  paddingHorizontal: 10,
                  borderRadius: uiR(5),
                  backgroundColor: rightSelCount() > 0 ? tk().ok : tk().surface,
                  borderWidth: 1,
                  borderColor: rightSelCount() > 0 ? tk().ok : tk().borderStrong,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: rightSelCount() > 0 ? "#ffffff" : tk().faint,
                  }}
                >
                  ← 拉回左栏{rightSelCount() > 0 ? ` (${rightSelCount()})` : ""}
                </Text>
              </View>

              <View
                testID="dual-pane-swap"
                onPress={swapDualPanes}
                activeStyle={{ backgroundColor: tk().press }}
                style={{
                  minHeight: 30,
                  paddingHorizontal: 9,
                  borderRadius: uiR(5),
                  backgroundColor: tk().surface,
                  borderWidth: 1,
                  borderColor: tk().borderStrong,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <SvgIcon name="transfer" size={13} color={tk().iconFg} />
                <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().muted }}>互换</Text>
              </View>
            </View>
          </View>

          <View style={{ flex: 1, flexDirection: "row", gap: Math.max(8, hingeDivisionWidth()) }}>
            <FileBrowserPane side="left" />
            <FileBrowserPane side="right" />
          </View>
        </View>
      </If>
    </View>
  );
}
