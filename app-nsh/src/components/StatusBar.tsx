import { Text, View } from "nsh";
import type { ViewRef } from "nsh";
import { SvgIcon } from "../icons";
import { t, tf } from "../lang";
import { detectProvider } from "../mockFs";
import {
  activeMonoFont,
  activePaneState,
  activeSansFont,
  currentPath,
  ensureFolderSize,
  ensureSelectionSize,
  registerOwlPerch,
  roundedCorners,
  showBottomDock,
  showPreview,
  showSidebar,
  sortedEntries,
  statusMsg,
  tasks,
  tokens,
  uiRadius,
} from "../state";
import { formatBytes } from "../theme";
import { tip } from "./Tip";

function BarSep() {
  return (
    <View
      style={{
        width: 1,
        height: 13,
        backgroundColor: tokens().border,
        flexShrink: 0,
      }}
    />
  );
}

/**
 * Faithful to original OwlCommander StatusBar (`main.rs:31583-31862`):
 * - Left: Side dock toggle | `{n} items` | `Selected {n} · {bytes}` (files & folders) | `Folder {bytes | computing...}`
 * - Center: transient status message
 * - Right: non-local provider tag (when active) | Tasks activity pill | Bottom dock toggle | Preview dock toggle
 * Zero duplicated Theme/Keymap/Drive clutter.
 */
export function StatusBar() {
  let homePerchRef: ViewRef | null = null;
  const measureHomePerch = () => {
    homePerchRef
      ?.measure()
      .then((m) => {
        if (m) {
          registerOwlPerch("home", {
            x: m.pagePosition.x,
            y: m.pagePosition.y,
            w: m.bounds.size.width,
            h: m.bounds.size.height,
          });
        }
      })
      .catch(() => {});
  };
  const pane = () => activePaneState();
  const path = () => currentPath(pane());
  const provider = () => detectProvider(path());
  const entriesCount = () => sortedEntries(pane()).length;
  const selInfo = () => ensureSelectionSize(pane());
  const folderInfo = () => ensureFolderSize(path());
  const runningTasks = () =>
    tasks().filter((x) => x.status === "running").length;
  const isRounded = () => roundedCorners();

  const providerBadge = () => {
    const p = provider();
    if (p === "trash") {
      return { bg: tokens().roseSoft, bd: tokens().roseBorder, fg: tokens().rose };
    }
    if (p === "sftp") {
      return {
        bg: tokens().emeraldSoft,
        bd: tokens().emeraldBorder,
        fg: tokens().emerald,
      };
    }
    if (p === "archive") {
      return {
        bg: tokens().violetSoft,
        bd: tokens().violetBorder,
        fg: tokens().violet,
      };
    }
    return { bg: tokens().accentSoft, bd: tokens().accentBorder, fg: tokens().accent };
  };

  return (
    <View
      style={{
        height: 28,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 8,
        paddingRight: 8,
        gap: 8,
        backgroundColor: isRounded() ? tokens().surface : tokens().headerBg,
        borderTopWidth: isRounded() ? 0 : 1,
        borderColor: tokens().border,
      }}
    >
      {/* Left: Side dock toggle + Item / Selection / Folder sizes */}
      <View
        onPress={() => showSidebar.update((v) => !v)}
        role="button"
        accessibilityLabel={t("Toggle Side Dock")}
        tooltip={tip(`${t("Toggle side dock")} (Ctrl+B)`)}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          width: 22,
          height: 22,
          borderRadius: uiRadius(5),
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: showSidebar() ? tokens().accentSoft : "transparent",
          cursor: "pointer",
        }}
      >
        <SvgIcon
          name="panelLeft"
          size={14}
          color={showSidebar() ? tokens().accent : tokens().iconFg}
        />
      </View>

      <BarSep />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Text
          style={{
            color: tokens().text,
            fontFamily: activeMonoFont(),
            fontSize: 11,
            fontWeight: 600,
            textAlignVertical: "center",
          }}
        >
          {String(entriesCount())}
        </Text>
        <Text
          style={{
            color: tokens().muted,
            fontFamily: activeSansFont(),
            fontSize: 11,
            textAlignVertical: "center",
          }}
        >
          {t("items")}
        </Text>
      </View>

      <If when={selInfo().count > 0}>
        <BarSep />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text
            style={{
              color: tokens().muted,
              fontFamily: activeSansFont(),
              fontSize: 11,
              textAlignVertical: "center",
            }}
          >
            {t("Selected")}
          </Text>
          <Text
            style={{
              color: tokens().text,
              fontFamily: activeMonoFont(),
              fontSize: 11,
              fontWeight: 600,
              textAlignVertical: "center",
            }}
          >
            {String(selInfo().count)}
          </Text>
          <Text
            style={{
              color: tokens().muted,
              fontFamily: activeSansFont(),
              fontSize: 11,
              textAlignVertical: "center",
            }}
          >
            ·
          </Text>
          <Text
            style={{
              color: selInfo().computing ? tokens().muted : tokens().text,
              fontFamily: selInfo().computing ? activeSansFont() : activeMonoFont(),
              fontSize: 11,
              fontWeight: selInfo().computing ? 400 : 600,
              textAlignVertical: "center",
            }}
          >
            {selInfo().computing
              ? t("computing...")
              : formatBytes(selInfo().bytes)}
          </Text>
        </View>
      </If>

      <BarSep />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Text
          style={{
            color: tokens().muted,
            fontFamily: activeSansFont(),
            fontSize: 11,
            textAlignVertical: "center",
          }}
        >
          {t("Folder")}
        </Text>
        <Text
          style={{
            color: folderInfo().computing ? tokens().muted : tokens().text,
            fontFamily: folderInfo().computing ? activeSansFont() : activeMonoFont(),
            fontSize: 11,
            fontWeight: folderInfo().computing ? 400 : 600,
            textAlignVertical: "center",
          }}
        >
          {folderInfo().computing
            ? t("computing...")
            : formatBytes(folderInfo().bytes)}
        </Text>
      </View>

      {/* Center: transient status message */}
      <View
        style={{
          flex: 1,
          minWidth: 0,
          alignItems: "center",
          justifyContent: "center",
          paddingLeft: 12,
          paddingRight: 12,
        }}
      >
        <If when={Boolean(statusMsg())}>
          <Text
            style={{
              numberOfLines: 1,
              color: tokens().muted,
              fontFamily: activeSansFont(),
              fontSize: 11,
              textAlignVertical: "center",
            }}
          >
            {statusMsg()}
          </Text>
        </If>
      </View>

      {/* Right: Non-local provider badge + Tasks + Bottom/Preview dock toggles */}
      <If when={provider() !== "local"}>
        <View
          style={{
            height: 18,
            borderRadius: uiRadius(4),
            paddingLeft: 6,
            paddingRight: 6,
            backgroundColor: providerBadge().bg,
            borderWidth: 1,
            borderColor: providerBadge().bd,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
          }}
        >
          <View
            style={{
              width: 5,
              height: 5,
              borderRadius: uiRadius(3),
              backgroundColor: providerBadge().fg,
            }}
          />
          <Text
            style={{
              color: providerBadge().fg,
              fontFamily: activeMonoFont(),
              fontSize: 10,
              fontWeight: 700,
              textAlignVertical: "center",
            }}
          >
            {provider().toUpperCase()}
          </Text>
        </View>
      </If>

      <View
        onPress={() => showBottomDock.update((v) => !v)}
        role="button"
        tooltip={tip(t("background tasks"))}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          height: 20,
          borderRadius: uiRadius(5),
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingLeft: 8,
          paddingRight: 8,
          backgroundColor:
            runningTasks() > 0 ? tokens().accentSoft : "transparent",
          borderWidth: runningTasks() > 0 ? 1 : 0,
          borderColor:
            runningTasks() > 0 ? tokens().accentBorder : "transparent",
          cursor: "pointer",
        }}
      >
        <View
          style={{
            width: 5,
            height: 5,
            borderRadius: uiRadius(3),
            backgroundColor: runningTasks() > 0 ? tokens().accent : tokens().ok,
          }}
        />
        <Text
          style={{
            color: runningTasks() > 0 ? tokens().accent : tokens().muted,
            fontFamily: activeSansFont(),
            fontSize: 11,
            fontWeight: 600,
            textAlignVertical: "center",
          }}
        >
          {runningTasks() > 0 ? tf("{n} tasks", { n: runningTasks() }) : t("Tasks")}
        </Text>
      </View>

      <BarSep />

      {/* Owl Companion Home Perch Marker in StatusBar (rendered by OwlCompanionOverlay at exact 46x29) */}
      <View
        ref={(r) => {
          homePerchRef = r;
          measureHomePerch();
        }}
        onLayout={measureHomePerch}
        style={{
          width: 48,
          height: "100%",
          flexShrink: 0,
        }}
      />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        <View
          onPress={() => showBottomDock.update((v) => !v)}
          role="button"
          accessibilityLabel={t("Toggle Bottom Dock")}
          tooltip={tip(t("Bottom dock"))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={{
            width: 22,
            height: 22,
            borderRadius: uiRadius(5),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: showBottomDock() ? tokens().accentSoft : "transparent",
            cursor: "pointer",
          }}
        >
          <SvgIcon
            name="panelBottom"
            size={14}
            color={showBottomDock() ? tokens().accent : tokens().iconFg}
          />
        </View>

        <View
          onPress={() => showPreview.update((v) => !v)}
          role="button"
          accessibilityLabel={t("Toggle Preview Dock")}
          tooltip={tip(t("Preview dock"))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={{
            width: 22,
            height: 22,
            borderRadius: uiRadius(5),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: showPreview() ? tokens().accentSoft : "transparent",
            cursor: "pointer",
          }}
        >
          <SvgIcon
            name="panelRight"
            size={14}
            color={showPreview() ? tokens().accent : tokens().iconFg}
          />
        </View>
      </View>
    </View>
  );
}
