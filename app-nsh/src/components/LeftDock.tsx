import { Scroll, Text, View } from "nsh";
import type { JSX, ViewRef } from "nsh";
import { ContextMenu, MenuItem, MenuSeparator } from "nsh/base";
import {
  EntryIcon,
  ShellIcon,
  SvgIcon,
  type IconName,
} from "../icons";
import { t, tf } from "../lang";
import {
  activeDialog,
  activePaneId,
  activePaneState,
  addWorkspaceTab,
  appGroups,
  copyTextToClipboard,
  currentPath,
  dirs,
  dockSectionColors,
  drives,
  ejectDriveByPath,
  launchAppShortcut,
  leftDockTab,
  navigatePane,
  openPathInOtherPane,
  pinnedFileGroups,
  pinnedPlaces,
  pinFolderToPlaces,
  quickLookOpen,
  registerOwlPerch,
  selectEntry,
  setDockGroupColor,
  systemPlaces,
  tokens,
  uiRadius,
  unpinPlace,
  vfsLocations,
  type LeftDockTab,
} from "../state";
import { FONT_MONO, FONT_SANS } from "../theme";
import { ColorPalette } from "./ColorPalette";
import { clearActiveTooltip, tip } from "./Tip";

function dockCtxPopupStyle() {
  return {
    width: 212,
    padding: 4,
    borderRadius: uiRadius(8),
    backgroundColor: tokens().raised,
    borderWidth: 1,
    borderColor: tokens().borderStrong,
    boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
    gap: 1,
  };
}

function dockCtxRowStyle() {
  return {
    height: 28,
    borderRadius: uiRadius(5),
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
    paddingLeft: 8,
    paddingRight: 8,
    cursor: "pointer" as const,
  };
}

function DockRow(props: {
  icon?: IconName;
  shellPath?: string;
  shellIsDir?: boolean;
  label: string;
  tooltip: string;
  targetPath?: string;
  active?: () => boolean;
  iconColor?: string;
  badge?: () => string | undefined;
  badgeTone?: () => { bg: string; border: string; fg: string } | undefined;
  onRemove?: () => void;
  onPress: () => void;
}) {
  const isActive = () => props.active?.() ?? false;
  const badgeText = () => props.badge?.();
  const tone = () => props.badgeTone?.();

  return (
    <ContextMenu
      popupStyle={dockCtxPopupStyle()}
      trigger={
        <View
          onPress={props.onPress}
          role="button"
          tooltip={tip(props.tooltip)}
          hoverStyle={{
            backgroundColor: isActive() ? tokens().sel : tokens().hover,
          }}
          activeStyle={{ backgroundColor: tokens().press }}
          style={{
            height: 28,
            borderRadius: uiRadius(6),
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: 6,
            paddingRight: 6,
            gap: 8,
            backgroundColor: isActive() ? tokens().sel : "transparent",
            cursor: "pointer",
          }}
        >
          <If
            when={Boolean(props.shellPath)}
            else={
              <SvgIcon
                name={props.icon ?? "folder"}
                size={15}
                color={
                  isActive()
                    ? tokens().text
                    : props.iconColor ?? tokens().muted
                }
              />
            }
          >
            <ShellIcon
              path={props.shellPath!}
              isDir={props.shellIsDir ?? true}
              size={15}
              fallbackIcon={props.icon ?? (props.shellIsDir === false ? "fileText" : "folder")}
              fallbackColor={
                isActive()
                  ? tokens().text
                  : props.iconColor ?? tokens().muted
              }
            />
          </If>
          <Text
            style={{
              numberOfLines: 1,
              flex: 1,
              color: isActive() ? tokens().text : tokens().muted,
              fontFamily: FONT_SANS,
              fontSize: 12,
              fontWeight: 400,
              textAlignVertical: "center",
            }}
          >
            {props.label}
          </Text>
          <If when={badgeText()}>
            <View
              style={{
                height: 18,
                borderRadius: uiRadius(5),
                paddingLeft: 5,
                paddingRight: 5,
                backgroundColor: tone()?.bg ?? tokens().neutralPillBg,
                borderWidth: 1,
                borderColor: tone()?.border ?? tokens().neutralPillBorder,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  color: tone()?.fg ?? tokens().faint,
                  fontFamily: FONT_MONO,
                  fontSize: 10,
                  fontWeight: 600,
                  textAlignVertical: "center",
                }}
              >
                {badgeText()}
              </Text>
            </View>
          </If>
        </View>
      }
    >
      <MenuItem
        onSelect={props.onPress}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={dockCtxRowStyle()}
      >
        <SvgIcon name="open" size={15} color={tokens().accent} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12, fontWeight: 600 }}>
          {t("Open in Active Pane")}
        </Text>
      </MenuItem>
      <If when={Boolean(props.targetPath)}>
        <MenuItem
          onSelect={() => {
            if (props.targetPath) openPathInOtherPane(props.targetPath);
          }}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="splitRight" size={15} color={tokens().iconFg} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {t("Open in Other Pane")}
          </Text>
        </MenuItem>
      </If>
      <If when={Boolean(props.targetPath)}>
        <MenuItem
          onSelect={() => {
            if (props.targetPath) addWorkspaceTab(props.targetPath);
          }}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="plus" size={15} color={tokens().blue} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {t("Open in New Tab")}
          </Text>
        </MenuItem>
      </If>
      <MenuSeparator
        style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
      />
      <MenuItem
        onSelect={() =>
          copyTextToClipboard(props.targetPath ?? props.label, "Copied path")
        }
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={dockCtxRowStyle()}
      >
        <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Copy Path")}</Text>
      </MenuItem>
      <If when={Boolean(props.onRemove)}>
        <MenuItem
          destructive
          onSelect={() => props.onRemove?.()}
          hoverStyle={{ backgroundColor: tokens().dangerSoft }}
          style={dockCtxRowStyle()}
        >
          <SvgIcon name="close" size={15} color={tokens().danger} />
          <Text style={{ flex: 1, color: tokens().danger, fontSize: 12 }}>
            {t("Unpin / Remove")}
          </Text>
        </MenuItem>
      </If>
    </ContextMenu>
  );
}

/** Bordered sidebar section card with equal 4px padding, untinted header, and colored leading icon. */
function RailSection(props: {
  label: string;
  icon: IconName;
  iconColor: () => string;
  count: () => number | string;
  sectionTestID?: string;
  headerTestID?: string;
  bodyTestID?: string;
  iconTestID?: string;
  customColor?: () => string | undefined;
  onColorChange?: (color?: string) => void;
  headerRight?: JSX.Element;
  children: JSX.Element | JSX.Element[];
}) {
  const isEmpty = () => Number(props.count()) === 0;

  const headerBar = (
    <View
      testID={props.headerTestID ?? `rail-header-${props.label}`}
      style={{
        height: 20,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingLeft: 4,
        paddingRight: 4,
        backgroundColor: "transparent",
      }}
    >
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <View
          testID={props.iconTestID ?? `rail-icon-${props.label}`}
          accessibilityValue={{ text: props.iconColor() }}
          style={{
            width: 14,
            height: 14,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <SvgIcon name={props.icon} size={13} color={props.iconColor()} />
        </View>
        <Text
          style={{
            numberOfLines: 1,
            color: tokens().text,
            fontFamily: FONT_SANS,
            fontSize: 11,
            fontWeight: 600,
            textAlignVertical: "center",
          }}
        >
          {props.label}
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {props.headerRight}
        <View
          style={{
            height: 17,
            borderRadius: uiRadius(4),
            paddingLeft: 5,
            paddingRight: 5,
            backgroundColor: tokens().neutralPillBg,
            borderWidth: 1,
            borderColor: tokens().neutralPillBorder,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              color: tokens().faint,
              fontFamily: FONT_MONO,
              fontSize: 10,
              fontWeight: 600,
              textAlignVertical: "center",
            }}
          >
            {String(props.count())}
          </Text>
        </View>
      </View>
    </View>
  );

  return (
    <View
      testID={props.sectionTestID ?? `rail-section-${props.label}`}
      accessibilityValue={{ text: String(uiRadius(8)) }}
      style={{
        width: "100%",
        flexDirection: "column",
        backgroundColor: tokens().bg,
        borderWidth: 1,
        borderColor: tokens().border,
        borderRadius: uiRadius(8),
        paddingTop: 4,
        paddingBottom: 4,
        paddingLeft: 4,
        paddingRight: 4,
        gap: isEmpty() ? 0 : 4,
      }}
    >
      {props.onColorChange ? (
        <ContextMenu popupStyle={dockCtxPopupStyle()} trigger={headerBar}>
          <View style={{ paddingLeft: 6, paddingRight: 6, paddingTop: 4, paddingBottom: 4, gap: 4 }}>
            <Text style={{ color: tokens().muted, fontFamily: FONT_SANS, fontSize: 10, fontWeight: 700 }}>
              {t("Group color")}
            </Text>
            <ColorPalette
              compact
              value={() => props.customColor?.()}
              onPick={(hex) => props.onColorChange?.(hex)}
              onReset={() => props.onColorChange?.(undefined)}
              resetLabel={t("Reset")}
            />
          </View>
        </ContextMenu>
      ) : (
        headerBar
      )}
      <If when={!isEmpty()}>
        <View
          testID={props.bodyTestID ?? `rail-body-${props.label}`}
          style={{ width: "100%", gap: 4 }}
        >
          {props.children}
        </View>
      </If>
    </View>
  );
}

export function LeftDock() {
  let drivesPerchRef: ViewRef | null = null;
  const measureDrivesPerch = () => {
    drivesPerchRef
      ?.measure()
      .then((m) => {
        if (m) {
          registerOwlPerch("drives", {
            x: m.pagePosition.x,
            y: m.pagePosition.y,
            w: m.bounds.size.width,
            h: m.bounds.size.height,
          });
        }
      })
      .catch(() => {});
  };
  const customSectionColor = (id: string) => dockSectionColors()[id];
  const activePath = () => currentPath(activePaneState());
  const trashCount = () => (dirs()["trash://"] ?? []).length;

  return (
    <View
      onMouseLeave={() => clearActiveTooltip()}
      style={{
        flex: 1,
        backgroundColor: tokens().surface,
        borderRadius: uiRadius(12),
        overflow: "hidden",
      }}
    >
      {/* LeftDock Tabs: Places | File | Apps — transparent track, active tab fill only */}
      <View
        testID="left-dock-header"
        style={{
          height: 36,
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 8,
          paddingRight: 8,
          borderBottomWidth: 1,
          borderColor: tokens().border,
          backgroundColor: tokens().surface,
        }}
      >
        <View
          testID="left-dock-tab-strip"
          style={{
            flex: 1,
            height: 26,
            borderRadius: uiRadius(8),
            backgroundColor: "transparent",
            flexDirection: "row",
            alignItems: "center",
            gap: 2,
          }}
        >
          {(
            [
              { id: "places", label: "Places", tip: "Pinned folders, locations, drives & remote" },
              { id: "file", label: "File", tip: "Pinned files & quick collections" },
              { id: "apps", label: "Apps", tip: "Program shortcuts & launch groups" },
            ] as { id: LeftDockTab; label: string; tip: string }[]
          ).map((tab) => {
            const active = () => leftDockTab() === tab.id;
            return (
              <View
                testID={`left-dock-tab-${tab.id}`}
                onPress={() => leftDockTab.set(tab.id)}
                role="button"
                tooltip={tip(t(tab.tip))}
                hoverStyle={{
                  backgroundColor: active() ? tokens().raised : tokens().hover,
                }}
                style={{
                  flex: 1,
                  height: 24,
                  borderRadius: uiRadius(6),
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: active() ? tokens().raised : "transparent",
                  borderWidth: active() ? 1 : 0,
                  borderColor: active() ? tokens().border : "transparent",
                  cursor: "pointer",
                }}
              >
                <Text
                  style={{
                    color: active() ? tokens().text : tokens().muted,
                    fontFamily: FONT_SANS,
                    fontSize: 12,
                    fontWeight: active() ? 600 : 400,
                    textAlignVertical: "center",
                  }}
                >
                  {t(tab.label)}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      {/* Scroll container with equal 4px outer padding & 4px card gap */}
      <Scroll
        testID="left-dock-scroll"
        onScroll={() => clearActiveTooltip(280)}
        onWheel={() => clearActiveTooltip(280)}
        style={{ flex: 1, backgroundColor: tokens().surface }}
        contentStyle={{
          paddingTop: 4,
          paddingBottom: 4,
          paddingLeft: 4,
          paddingRight: 4,
          gap: 4,
        }}
      >
        <If when={leftDockTab() === "places"}>
          <View style={{ width: "100%", gap: 4 }}>
            <RailSection
              label={t("PINNED")}
              icon="pin"
              iconColor={() => customSectionColor("pinned") ?? tokens().amber}
              count={() => pinnedPlaces().length}
              sectionTestID="leftdock-pinned-section"
              headerTestID="leftdock-pinned-header"
              bodyTestID="leftdock-pinned-body"
              iconTestID="leftdock-pinned-icon"
              customColor={() => customSectionColor("pinned")}
              onColorChange={(c) => setDockGroupColor("section", "pinned", c)}
              headerRight={
                <View
                  onPress={() => pinFolderToPlaces(activePath())}
                  role="button"
                  tooltip={tip(t("Pin current active folder"))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: uiRadius(4),
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon
                    name="plusBare"
                    size={12}
                    color={customSectionColor("pinned") ?? tokens().faint}
                  />
                </View>
              }
            >
              <Each of={pinnedPlaces()} key={(item) => item.id}>
                {(item) => (
                  <DockRow
                    shellPath={item().path}
                    shellIsDir={true}
                    icon="folder"
                    label={item().label}
                    tooltip={tf("Open pinned folder: {path}", { path: item().path })}
                    targetPath={item().path}
                    active={() => activePath() === item().path}
                    onRemove={() => unpinPlace(item().id)}
                    onPress={() => navigatePane(activePaneId(), item().path)}
                  />
                )}
              </Each>
            </RailSection>

            <RailSection
              label={t("LOCATIONS")}
              icon="folder"
              iconColor={() => customSectionColor("locations") ?? tokens().blue}
              count={() => systemPlaces().length}
              sectionTestID="leftdock-locations-section"
              headerTestID="leftdock-locations-header"
              iconTestID="leftdock-locations-icon"
              customColor={() => customSectionColor("locations")}
              onColorChange={(c) => setDockGroupColor("section", "locations", c)}
            >
              <Each of={systemPlaces()} key={(item) => item.id}>
                {(item) => (
                  <DockRow
                    shellPath={item().path}
                    shellIsDir={true}
                    icon={item().path === "trash://" ? "recycleBin" : item().icon}
                    label={item().label}
                    tooltip={tf("Open {label} ({path})", { label: item().label, path: item().path })}
                    targetPath={item().path}
                    active={() => activePath() === item().path}
                    badge={() =>
                      item().path === "trash://" ? String(trashCount()) : item().badge
                    }
                    onPress={() => navigatePane(activePaneId(), item().path)}
                  />
                )}
              </Each>
            </RailSection>

            <RailSection
              label={t("DRIVES")}
              icon="hdd"
              iconColor={() => customSectionColor("drives") ?? tokens().emerald}
              count={() => drives().length}
              sectionTestID="leftdock-drives-section"
              headerTestID="leftdock-drives-header"
              iconTestID="leftdock-drives-icon"
              customColor={() => customSectionColor("drives")}
              onColorChange={(c) => setDockGroupColor("section", "drives", c)}
              headerRight={
                <View
                  ref={(r) => {
                    drivesPerchRef = r;
                    measureDrivesPerch();
                  }}
                  onLayout={measureDrivesPerch}
                  style={{
                    width: 44,
                    height: 20,
                  }}
                />
              }
            >
              <View style={{ width: "100%", gap: 4 }}>
                <Each of={drives()} key={(drv) => drv.id}>
                  {(drv) => {
                    const freeGb = () => Math.max(0, drv().totalGb - drv().usedGb);
                    const pct = () =>
                      Math.round((drv().usedGb / Math.max(1, drv().totalGb)) * 100);
                    const hot = () => pct() >= 85;
                    const barColor = () =>
                      hot()
                        ? tokens().danger
                        : customSectionColor("drives") ?? tokens().faint;
                    const isActiveDrive = () => activePath() === drv().path;
                    return (
                      <ContextMenu
                        popupStyle={dockCtxPopupStyle()}
                        trigger={
                          <View
                            onPress={() => navigatePane(activePaneId(), drv().path)}
                            role="button"
                            tooltip={tip(
                              tf("Open {drive} · {free} GB free of {total} GB ({used} GB / {pct}% used)", { drive: drv().label, free: freeGb(), total: drv().totalGb, used: drv().usedGb, pct: pct() }),
                            )}
                            hoverStyle={{
                              backgroundColor: isActiveDrive()
                                ? tokens().sel
                                : tokens().hover,
                            }}
                            style={{
                              height: 42,
                              borderRadius: uiRadius(6),
                              paddingLeft: 6,
                              paddingRight: 6,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 8,
                              backgroundColor: isActiveDrive()
                                ? tokens().sel
                                : "transparent",
                              cursor: "pointer",
                            }}
                          >
                            <ShellIcon
                              path={drv().path}
                              isDir={true}
                              size={15}
                              fallbackIcon="hdd"
                              fallbackColor={
                                isActiveDrive() ? tokens().text : tokens().muted
                              }
                            />
                            <View
                              style={{
                                flex: 1,
                                minWidth: 0,
                                justifyContent: "center",
                              }}
                            >
                              <View
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: 6,
                                }}
                              >
                                <View
                                  style={{
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: 5,
                                    flex: 1,
                                    minWidth: 0,
                                  }}
                                >
                                  <Text
                                    style={{
                                      numberOfLines: 1,
                                      color: tokens().text,
                                      fontFamily: FONT_SANS,
                                      fontSize: 12,
                                      fontWeight: 400,
                                    }}
                                  >
                                    {drv().label}
                                  </Text>
                                  <If
                                    when={
                                      drv().driveType === "removable" ||
                                      drv().driveType === "cdrom" ||
                                      drv().driveType === "remote"
                                    }
                                  >
                                    <View
                                      style={{
                                        height: 15,
                                        borderRadius: uiRadius(4),
                                        paddingLeft: 4,
                                        paddingRight: 4,
                                        backgroundColor: tokens().neutralPillBg,
                                        borderWidth: 1,
                                        borderColor: tokens().neutralPillBorder,
                                        alignItems: "center",
                                        justifyContent: "center",
                                        flexShrink: 0,
                                      }}
                                    >
                                      <Text
                                        style={{
                                          color: tokens().muted,
                                          fontFamily: FONT_MONO,
                                          fontSize: 9,
                                          fontWeight: 700,
                                          textAlignVertical: "center",
                                        }}
                                      >
                                        {drv().driveType === "removable"
                                          ? "USB"
                                          : drv().driveType === "cdrom"
                                            ? "CD"
                                            : "NET"}
                                      </Text>
                                    </View>
                                  </If>
                                </View>
                                <Text
                                  style={{
                                    numberOfLines: 1,
                                    color: tokens().faint,
                                    fontFamily: FONT_MONO,
                                    fontSize: 11,
                                  }}
                                >
                                  {`${freeGb()}/${drv().totalGb} GB`}
                                </Text>
                              </View>

                              <View
                                style={{
                                  marginTop: 4,
                                  height: 3,
                                  borderRadius: uiRadius(2),
                                  width: "100%",
                                  backgroundColor: tokens().border,
                                  overflow: "hidden",
                                }}
                              >
                                <View
                                  style={{
                                    height: 3,
                                    borderRadius: uiRadius(2),
                                    width: `${pct()}%`,
                                    backgroundColor: barColor(),
                                  }}
                                />
                              </View>
                            </View>
                          </View>
                        }
                      >
                        <MenuItem
                          onSelect={() => navigatePane(activePaneId(), drv().path)}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="open" size={15} color={tokens().accent} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Open Drive in Active Pane")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => openPathInOtherPane(drv().path)}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="splitRight" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Open Drive in Other Pane")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => addWorkspaceTab(drv().path)}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="plus" size={15} color={tokens().blue} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Open in New Tab")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => copyTextToClipboard(drv().path, "Copied drive path")}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Copy Path")}
                          </Text>
                        </MenuItem>
                        <If
                          when={
                            drv().driveType === "removable" ||
                            drv().driveType === "cdrom"
                          }
                        >
                          <MenuSeparator
                            style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
                          />
                          <MenuItem
                            onSelect={() => ejectDriveByPath(drv().path, drv().label)}
                            hoverStyle={{ backgroundColor: tokens().hover }}
                            style={dockCtxRowStyle()}
                          >
                            <SvgIcon name="up" size={15} color={tokens().amber} />
                            <Text style={{ flex: 1, color: tokens().text, fontSize: 12, fontWeight: 600 }}>
                              {t("Eject")}
                            </Text>
                          </MenuItem>
                        </If>
                      </ContextMenu>
                    );
                  }}
                </Each>
              </View>
            </RailSection>

            <RailSection
              label={t("REMOTE")}
              icon="remote"
              iconColor={() => customSectionColor("remote") ?? tokens().violet}
              count={() => vfsLocations().length}
              sectionTestID="leftdock-remote-section"
              headerTestID="leftdock-remote-header"
              iconTestID="leftdock-remote-icon"
              customColor={() => customSectionColor("remote")}
              onColorChange={(c) => setDockGroupColor("section", "remote", c)}
              headerRight={
                <View
                  onPress={() => activeDialog.set({ kind: "remoteSftp" })}
                  role="button"
                  tooltip={tip(t("Connect or add SFTP remote"))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: uiRadius(4),
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon
                    name="plusBare"
                    size={12}
                    color={customSectionColor("remote") ?? tokens().faint}
                  />
                </View>
              }
            >
              <Each of={vfsLocations()} key={(item) => item.id}>
                {(item) => (
                  <DockRow
                    shellPath={item().path}
                    shellIsDir={true}
                    icon={item().badge === "SSH" ? "remote" : "zip"}
                    label={item().label}
                    tooltip={tf("Browse {label} ({path})", { label: item().label, path: item().path })}
                    targetPath={item().path}
                    active={() => activePath() === item().path}
                    badge={() => item().badge}
                    onPress={() => navigatePane(activePaneId(), item().path)}
                  />
                )}
              </Each>
            </RailSection>
          </View>
        </If>

        {/* Original OwlCommander "File" Tab */}
        <If when={leftDockTab() === "file"}>
          <View style={{ width: "100%", gap: 4 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                paddingLeft: 4,
                paddingRight: 4,
                paddingTop: 2,
                paddingBottom: 2,
                backgroundColor: "transparent",
              }}
            >
              <View
                onPress={() => activeDialog.set({ kind: "newDockGroup", tab: "file" })}
                role="button"
                tooltip={tip(t("Create new pinned file group"))}
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={{
                  paddingLeft: 8,
                  paddingRight: 8,
                  height: 22,
                  borderRadius: uiRadius(6),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  borderWidth: 1,
                  borderColor: tokens().borderStrong,
                  backgroundColor: tokens().raised,
                  cursor: "pointer",
                }}
              >
                <SvgIcon name="plus" size={11} color={tokens().iconFg} />
                <Text style={{ color: tokens().text, fontSize: 10, fontWeight: 600, textAlignVertical: "center" }}>
                  {t("New group")}
                </Text>
              </View>
            </View>
            <Each of={pinnedFileGroups()} key={(grp) => grp.id}>
              {(grp) => (
                <RailSection
                  label={grp().label.toUpperCase()}
                  icon="fileText"
                  iconColor={() => grp().color ?? tokens().accent}
                  count={() => grp().items.length}
                  customColor={() => grp().color}
                  onColorChange={(c) => setDockGroupColor("file", grp().id, c)}
                >
                  <Each of={grp().items} key={(item) => item.id}>
                    {(item) => (
                      <ContextMenu
                        popupStyle={dockCtxPopupStyle()}
                        trigger={
                          <View
                            onPress={() => {
                              navigatePane(activePaneId(), item().dirPath);
                              selectEntry(activePaneId(), item().label);
                            }}
                            role="button"
                            tooltip={tip(tf("Jump to {label} in {path}", { label: item().label, path: item().dirPath }))}
                            hoverStyle={{ backgroundColor: tokens().hover }}
                            style={{
                              height: 28,
                              borderRadius: uiRadius(6),
                              flexDirection: "row",
                              alignItems: "center",
                              paddingLeft: 6,
                              paddingRight: 6,
                              gap: 8,
                              cursor: "pointer",
                            }}
                          >
                            <EntryIcon
                              kind="file"
                              extCategory={item().extCategory}
                              tag={item().tag}
                              fullPath={`${item().dirPath}\\${item().label}`}
                              size={16}
                              tokens={tokens()}
                            />
                            <Text
                              style={{
                                numberOfLines: 1,
                                flex: 1,
                                color: tokens().text,
                                fontFamily: FONT_SANS,
                                fontSize: 12,
                                fontWeight: 400,
                              }}
                            >
                              {item().label}
                            </Text>
                            <Text
                              style={{
                                color: tokens().faint,
                                fontFamily: FONT_MONO,
                                fontSize: 11,
                              }}
                            >
                              {item().sizeLabel}
                            </Text>
                          </View>
                        }
                      >
                        <MenuItem
                          onSelect={() => {
                            navigatePane(activePaneId(), item().dirPath);
                            selectEntry(activePaneId(), item().label);
                          }}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="open" size={15} color={tokens().accent} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Reveal in Active Pane")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() => {
                            navigatePane(activePaneId(), item().dirPath);
                            selectEntry(activePaneId(), item().label);
                            quickLookOpen.set(true);
                          }}
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="quickLook" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Quick Look")}
                          </Text>
                        </MenuItem>
                        <MenuItem
                          onSelect={() =>
                            copyTextToClipboard(
                              `${item().dirPath}\\${item().label}`,
                              "Copied file path",
                            )
                          }
                          hoverStyle={{ backgroundColor: tokens().hover }}
                          style={dockCtxRowStyle()}
                        >
                          <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
                          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
                            {t("Copy Path")}
                          </Text>
                        </MenuItem>
                      </ContextMenu>
                    )}
                  </Each>
                </RailSection>
              )}
            </Each>
          </View>
        </If>

        {/* Original OwlCommander "Apps" Tab */}
        <If when={leftDockTab() === "apps"}>
          <View style={{ width: "100%", gap: 4 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                paddingLeft: 4,
                paddingRight: 4,
                paddingTop: 2,
                paddingBottom: 2,
                backgroundColor: "transparent",
              }}
            >
              <View
                onPress={() => activeDialog.set({ kind: "newDockGroup", tab: "apps" })}
                role="button"
                tooltip={tip(t("Create new app launch group"))}
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={{
                  paddingLeft: 8,
                  paddingRight: 8,
                  height: 22,
                  borderRadius: uiRadius(6),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  borderWidth: 1,
                  borderColor: tokens().borderStrong,
                  backgroundColor: tokens().raised,
                  cursor: "pointer",
                }}
              >
                <SvgIcon name="plus" size={11} color={tokens().iconFg} />
                <Text style={{ color: tokens().text, fontSize: 10, fontWeight: 600, textAlignVertical: "center" }}>
                  {t("New group")}
                </Text>
              </View>
            </View>
            <Each of={appGroups()} key={(grp) => grp.id}>
              {(grp) => (
                <RailSection
                  label={grp().label.toUpperCase()}
                  icon="terminal"
                  iconColor={() => grp().color ?? tokens().accent}
                  count={() => grp().items.length}
                  customColor={() => grp().color}
                  onColorChange={(c) => setDockGroupColor("apps", grp().id, c)}
                >
                  <Each of={grp().items} key={(app) => app.id}>
                    {(app) => (
                      <DockRow
                        shellPath={app().target}
                        shellIsDir={false}
                        icon={app().icon}
                        label={app().label}
                        tooltip={tf("Launch {label} ({path})", { label: app().label, path: app().target })}
                        targetPath={app().target}
                        onPress={() => launchAppShortcut(app().target, app().label)}
                      />
                    )}
                  </Each>
                </RailSection>
              )}
            </Each>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
