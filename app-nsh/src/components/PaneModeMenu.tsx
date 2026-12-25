import { Text, View } from "nsh";
import { Menu, MenuItem } from "nsh/base";
import { SvgIcon, type IconName } from "../icons";
import { t } from "../lang";
import {
  activeSansFont,
  setPaneViewMode,
  tokens,
  uiRadius,
  type PaneViewMode,
} from "../state";
import { tip } from "./Tip";

const MODE_META: Record<PaneViewMode, { label: string; icon: IconName }> = {
  files: { label: "Files", icon: "folder" },
  tasks: { label: "Task Manager", icon: "monitor" },
  diskscan: { label: "Disk Scanner", icon: "scan" },
};

export function PaneModeMenu(props: { paneId: () => string }) {
  return (
    <View style={{ height: 24, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <Menu
        placement="bottom"
        align="end"
        offset={4}
        popupStyle={{
          width: 196,
          padding: 4,
          gap: 2,
          borderRadius: uiRadius(5),
          backgroundColor: tokens().raised,
          borderWidth: 1,
          borderColor: tokens().borderStrong,
        }}
        trigger={
          <View
            testID={`pane-mode-${props.paneId()}`}
            role="button"
            accessibilityLabel={`Pane mode ${props.paneId()}`}
            tooltip={tip(t("Switch pane: Files, Task Manager, Disk Scanner"))}
            hoverStyle={{ backgroundColor: tokens().hoverStrong }}
            style={{
              width: 26,
              height: 24,
              borderRadius: uiRadius(5),
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <SvgIcon name="monitor" size={15} color={tokens().iconFg} />
          </View>
        }
      >
        {(["files", "tasks", "diskscan"] as const).map((mode) => (
          <MenuItem
            testID={`pane-mode-item-${mode}-${props.paneId()}`}
            onSelect={() => setPaneViewMode(props.paneId(), mode)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              height: 28,
              borderRadius: uiRadius(5),
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingLeft: 8,
              paddingRight: 8,
              cursor: "pointer",
            }}
          >
            <SvgIcon name={MODE_META[mode].icon} size={14} color={tokens().iconFg} />
            <Text style={{ color: tokens().text, fontFamily: activeSansFont(), fontSize: 12 }}>
              {t(MODE_META[mode].label)}
            </Text>
          </MenuItem>
        ))}
      </Menu>
    </View>
  );
}
