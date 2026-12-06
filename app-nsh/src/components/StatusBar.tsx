import { Text, View } from "nsh";
import { measureView } from "../measureView";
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
  formatGb,
  formatRate,
  owlPerch,
  peerShare,
  registerOwlPerch,
  stopPeerShare,
  roundedCorners,
  showBottomDock,
  showOwlCompanion,
  showPreview,
  showSidebar,
  sortedEntries,
  statusMsg,
  sysTelemetry,
  tasks,
  tokens,
  uiRadius,
} from "../state";
import { formatBytes } from "../theme";
import { tip } from "./Tip";

function telemetryStyle() {
  return {
    color: tokens().muted,
    fontFamily: activeMonoFont(),
    fontSize: 10,
    textAlignVertical: "center" as const,
  };
}

/** Owl Companion footprint (46×29) reserved next to the dock toggles. */
export const HOME_PERCH_W = 46;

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
    measureView(homePerchRef)
      .then((m) => {
        if (m) {
          // Right-anchored: the slot only takes width while the owl lives here,
          // so report where the full 46px perch sits even when it is collapsed.
          registerOwlPerch("home", {
            x: m.pagePosition.x + m.bounds.size.width - HOME_PERCH_W,
            y: m.pagePosition.y,
            w: HOME_PERCH_W,
            h: m.bounds.size.height,
          });
        }
      })
      .catch(() => {});
  };
  /** Reserve the owl's perch only while it is enabled and perched (or heading) home. */
  const perchReserved = () => showOwlCompanion() && owlPerch() === "home";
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
        paddingRight: 4,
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
            testID="statusbar-selected-count"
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

      {/* Hardware telemetry (decision 0062): unobtrusive, mono, no fractional px */}
      <View
        testID="statusbar-telemetry"
        tooltip={tip(t("CPU, memory, disk and network activity"))}
        style={{ height: 20, flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 0 }}
      >
        <Text testID="statusbar-cpu" style={telemetryStyle()}>
          {`CPU ${sysTelemetry().cpuPercent.toFixed(1)}%`}
        </Text>
        <Text testID="statusbar-ram" style={telemetryStyle()}>
          {`RAM ${formatGb(sysTelemetry().memUsedBytes)}/${formatGb(sysTelemetry().memTotalBytes)} GB`}
        </Text>
        <Text testID="statusbar-disk" style={telemetryStyle()}>
          {`Disk ↓${formatRate(sysTelemetry().diskReadBps)} ↑${formatRate(sysTelemetry().diskWriteBps)}`}
        </Text>
        <Text testID="statusbar-net" style={telemetryStyle()}>
          {`Net ↓${formatRate(sysTelemetry().netRxBps)} ↑${formatRate(sysTelemetry().netTxBps)}`}
        </Text>
      </View>
      <BarSep />

      {/* tailcat share (ADR 0063 addendum): visible while it runs, one-click Stop. */}
      <If when={Boolean(peerShare())}>
        <View
          testID="statusbar-tailcat-share"
          tooltip={tip(
            tf("tailcat is sharing {dir} ({mode}, relay region {region}) until you stop it or close OwlCommander", {
              dir: peerShare()?.dir ?? "",
              mode: peerShare()?.readWrite ? t("read-write") : t("read-only"),
              region: peerShare()?.region?.name ?? t("unknown"),
            }),
          )}
          style={{
            height: 20,
            maxWidth: 260,
            borderRadius: uiRadius(5),
            paddingLeft: 6,
            paddingRight: 2,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            flexShrink: 1,
            backgroundColor: tokens().emeraldSoft,
            borderWidth: 1,
            borderColor: tokens().emeraldBorder,
          }}
        >
          <View
            style={{
              width: 5,
              height: 5,
              borderRadius: uiRadius(3),
              backgroundColor: tokens().emerald,
            }}
          />
          <Text
            testID="statusbar-tailcat-share-label"
            style={{
              flexShrink: 1,
              numberOfLines: 1,
              color: tokens().emerald,
              fontFamily: activeSansFont(),
              fontSize: 11,
              fontWeight: 600,
              textAlignVertical: "center",
            }}
          >
            {tf("Sharing {dir} · {mode}", {
              dir: peerShare()?.dir ?? "",
              mode: peerShare()?.readWrite ? "RW" : "RO",
            }) + (peerShare()?.region ? ` · ${peerShare()?.region?.code.toUpperCase()}` : "")}
          </Text>
          <View
            testID="statusbar-tailcat-share-stop"
            onPress={() => {
              stopPeerShare();
            }}
            role="button"
            tooltip={tip(t("Stop sharing now"))}
            hoverStyle={{ backgroundColor: tokens().dangerSoft }}
            style={{
              height: 16,
              paddingLeft: 5,
              paddingRight: 5,
              borderRadius: uiRadius(4),
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <Text
              style={{
                color: tokens().danger,
                fontFamily: activeSansFont(),
                fontSize: 11,
                fontWeight: 700,
                textAlignVertical: "center",
              }}
            >
              {t("Stop")}
            </Text>
          </View>
        </View>
      </If>

      {/* Right: Non-local provider badge + Tasks + Bottom/Preview dock toggles */}
      <If when={provider() !== "local"}>
        <View
          style={{
            height: 18,
            borderRadius: uiRadius(5),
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
        testID="statusbar-tasks"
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
          paddingLeft: 6,
          paddingRight: 6,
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

      {/* Owl Companion Home Perch Marker (rendered by OwlCompanionOverlay at exact 46x29).
          Collapses while the owl is off or perched elsewhere, so the right edge stays tight. */}
      <View
        testID="statusbar-owl-perch"
        ref={(r) => {
          homePerchRef = r;
          measureHomePerch();
        }}
        onLayout={measureHomePerch}
        style={{
          width: perchReserved() ? HOME_PERCH_W : 0,
          marginLeft: perchReserved() ? 0 : -8,
          height: "100%",
          flexShrink: 0,
        }}
      />

      <View testID="statusbar-dock-toggles" style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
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
