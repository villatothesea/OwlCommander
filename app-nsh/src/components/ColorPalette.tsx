import { effect, Image, PanResponder, signal, Text, View } from "nsh";
import type { ViewRef } from "nsh";
import { Input } from "nsh/base";
import { SvgIcon } from "../icons";
import { t } from "../lang";
import {
  activeMonoFont,
  activePaletteId,
  activeSansFont,
  recentPaletteColors,
  recordRecentPaletteColor,
  setActivePaletteId,
  tokens,
  uiRadius,
} from "../state";
import {
  COLOR_PALETTES,
  hexOf,
  hexToHsv,
  hsvToHex,
  paletteMatrix,
  parseColour,
  rgbOf,
  wantsDarkText,
  type PaletteId,
} from "../theme";
import { clearActiveTooltip, tip } from "./Tip";

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function svPlaneSvg(h: number): string {
  const pure = hsvToHex(h, 1, 1);
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 112" preserveAspectRatio="none">',
    "<defs>",
    `<linearGradient id="s" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="${pure}"/></linearGradient>`,
    '<linearGradient id="v" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#000000" stop-opacity="0"/><stop offset="100%" stop-color="#000000" stop-opacity="1"/></linearGradient>',
    "</defs>",
    '<rect x="0" y="0" width="200" height="112" fill="url(#s)"/>',
    '<rect x="0" y="0" width="200" height="112" fill="url(#v)"/>',
    "</svg>",
  ].join("");
}

function hueBarSvg(): string {
  const stops = [
    [0, 0],
    [16.67, 60],
    [33.33, 120],
    [50, 180],
    [66.67, 240],
    [83.33, 300],
    [100, 360],
  ]
    .map(
      ([pct, deg]) =>
        `<stop offset="${pct}%" stop-color="${hsvToHex(deg, 1, 1)}"/>`,
    )
    .join("");
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 12" preserveAspectRatio="none">',
    `<defs><linearGradient id="h" x1="0%" y1="0%" x2="100%" y2="0%">${stops}</linearGradient></defs>`,
    '<rect x="0" y="0" width="200" height="12" fill="url(#h)"/>',
    "</svg>",
  ].join("");
}

const HUE_BAR_URI = svgDataUri(hueBarSvg());

export function ColorPalette(props: {
  value: () => string | null | undefined;
  onPick: (hex: string) => void;
  onReset?: () => void;
  resetLabel?: string;
  compact?: boolean;
  testID?: string;
}) {
  const pickerOpen = signal(false);
  const moreOpen = signal(false);

  const normalizedCurrent = () => {
    const v = props.value();
    return v ? parseColour(v) : null;
  };

  const initHex = normalizedCurrent() ?? "#4A90E2";
  const initHsv = hexToHsv(initHex) ?? [212, 0.67, 0.89];
  const hue = signal(initHsv[0]);
  const sat = signal(initHsv[1]);
  const val = signal(initHsv[2]);
  const draftText = signal(initHex);
  const svBox = signal({ x: 0, y: 0, w: props.compact ? 176 : 230, h: props.compact ? 88 : 108 });
  const hueBox = signal({ x: 0, y: 0, w: props.compact ? 176 : 230, h: 12 });
  let svRef: ViewRef | null = null;
  let hueRef: ViewRef | null = null;
  let lastSyncedHex = initHex;

  effect(() => {
    const cur = normalizedCurrent();
    if (cur && cur !== lastSyncedHex) {
      lastSyncedHex = cur;
      draftText.set(cur);
      const hsv = hexToHsv(cur);
      if (hsv) {
        hue.set(hsv[0]);
        sat.set(hsv[1]);
        val.set(hsv[2]);
      }
    }
  });

  const syncFromHsv = (h: number, s: number, v: number) => {
    const ch = Math.max(0, Math.min(360, h));
    const cs = Math.max(0, Math.min(1, s));
    const cv = Math.max(0, Math.min(1, v));
    hue.set(ch);
    sat.set(cs);
    val.set(cv);
    const hex = hsvToHex(ch, cs, cv);
    lastSyncedHex = hex;
    draftText.set(hex);
  };

  const measureBox = async (
    ref: ViewRef | null,
    setter: (b: { x: number; y: number; w: number; h: number }) => void,
  ) => {
    if (!ref) return;
    try {
      const m = await ref.measure();
      if (m && m.bounds.size.width > 0 && m.bounds.size.height > 0) {
        setter({
          x: m.pagePosition.x,
          y: m.pagePosition.y,
          w: m.bounds.size.width,
          h: m.bounds.size.height,
        });
      }
    } catch {}
  };

  const pickSvAt = (pageX: number, pageY: number) => {
    const b = svBox();
    if (b.w <= 0 || b.h <= 0) return;
    const s = Math.max(0, Math.min(1, (pageX - b.x) / b.w));
    const v = Math.max(0, Math.min(1, 1 - (pageY - b.y) / b.h));
    syncFromHsv(hue(), s, v);
  };

  const pickHueAt = (pageX: number) => {
    const b = hueBox();
    if (b.w <= 0) return;
    const h = Math.max(0, Math.min(359.5, ((pageX - b.x) / b.w) * 360));
    syncFromHsv(h, sat(), val());
  };

  const svPan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (_e: unknown, g: { x0: number; y0: number }) => {
      pickSvAt(g.x0, g.y0);
      void measureBox(svRef, (b) => {
        svBox.set(b);
        pickSvAt(g.x0, g.y0);
      });
    },
    onPanResponderMove: (_e: unknown, g: { moveX: number; moveY: number }) => {
      pickSvAt(g.moveX, g.moveY);
    },
  }).panHandlers;

  const huePan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (_e: unknown, g: { x0: number }) => {
      pickHueAt(g.x0);
      void measureBox(hueRef, (b) => {
        hueBox.set(b);
        pickHueAt(g.x0);
      });
    },
    onPanResponderMove: (_e: unknown, g: { moveX: number }) => {
      pickHueAt(g.moveX);
    },
  }).panHandlers;

  const draftHex = () => parseColour(draftText()) ?? hsvToHex(hue(), sat(), val());
  const draftChannels = () =>
    rgbOf(draftHex()) ?? ([74, 144, 226] as [number, number, number]);

  const setChannel = (idx: 0 | 1 | 2, raw: string) => {
    const n = Number.parseInt(raw.replace(/[^0-9]/g, ""), 10);
    if (!Number.isFinite(n)) return;
    const clamped = Math.max(0, Math.min(255, n));
    const next: [number, number, number] = [...draftChannels()] as [
      number,
      number,
      number,
    ];
    next[idx] = clamped;
    const hex = hexOf(next[0], next[1], next[2]);
    lastSyncedHex = hex;
    draftText.set(hex);
    const hsv = hexToHsv(hex);
    if (hsv) {
      hue.set(hsv[0]);
      sat.set(hsv[1]);
      val.set(hsv[2]);
    }
  };

  const applyColor = (rawHex: string, recordRecent = false) => {
    const parsed = parseColour(rawHex);
    if (!parsed) return;
    clearActiveTooltip();
    lastSyncedHex = parsed;
    draftText.set(parsed);
    const hsv = hexToHsv(parsed);
    if (hsv) {
      hue.set(hsv[0]);
      sat.set(hsv[1]);
      val.set(hsv[2]);
    }
    if (recordRecent) {
      recordRecentPaletteColor(parsed);
    }
    props.onPick(parsed);
  };

  const activePal = () =>
    COLOR_PALETTES.find((p) => p.id === activePaletteId()) ?? COLOR_PALETTES[0];
  const rows = () => paletteMatrix(activePaletteId());
  const swSize = props.compact ? 15 : 20;
  const swGap = props.compact ? 2 : 3;
  const svFieldH = props.compact ? 84 : 104;
  const tid = props.testID ?? "color-palette";

  return (
    <View testID={tid} style={{ gap: props.compact ? 5 : 7 }}>
      {/* Palette Selector Header + Optional Reset */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <View
          testID={`${tid}-switcher`}
          onPress={() => {
            clearActiveTooltip();
            pickerOpen.update((v) => !v);
          }}
          role="button"
          tooltip={tip(t("Switch color palette"))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={{
            flex: 1,
            minWidth: 0,
            height: props.compact ? 22 : 26,
            borderRadius: uiRadius(5),
            paddingLeft: 6,
            paddingRight: 6,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            backgroundColor: tokens().surface,
            borderWidth: 1,
            borderColor: pickerOpen() ? tokens().accent : tokens().border,
            cursor: "pointer",
          }}
        >
          <Text
            style={{
              numberOfLines: 1,
              flex: 1,
              color: tokens().text,
              fontFamily: activeSansFont(),
              fontSize: props.compact ? 10 : 11,
              fontWeight: 600,
              textAlignVertical: "center",
            }}
          >
            {t(activePal().name)}
          </Text>
          <SvgIcon
            name={pickerOpen() ? "chevronDown" : "chevronRight"}
            size={11}
            color={tokens().muted}
          />
        </View>

        <If when={Boolean(props.onReset)}>
          <View
            testID={`${tid}-reset`}
            onPress={() => {
              clearActiveTooltip();
              props.onReset?.();
            }}
            role="button"
            tooltip={tip(props.resetLabel ?? t("Reset"))}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              height: props.compact ? 22 : 26,
              borderRadius: uiRadius(5),
              paddingLeft: 7,
              paddingRight: 7,
              backgroundColor: tokens().surface,
              borderWidth: 1,
              borderColor: tokens().border,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <Text
              style={{
                color: tokens().muted,
                fontFamily: activeSansFont(),
                fontSize: props.compact ? 10 : 11,
                fontWeight: 600,
                textAlignVertical: "center",
              }}
            >
              {props.resetLabel ?? t("Reset")}
            </Text>
          </View>
        </If>
      </View>

      {/* Expandable 7-Palette Chooser */}
      <If when={pickerOpen()}>
        <View
          testID={`${tid}-palette-list`}
          style={{
            padding: 4,
            gap: 2,
            borderRadius: uiRadius(6),
            backgroundColor: tokens().surface,
            borderWidth: 1,
            borderColor: tokens().borderStrong,
          }}
        >
          {COLOR_PALETTES.map((pal) => {
            const selected = () => activePaletteId() === pal.id;
            return (
              <View
                testID={`${tid}-pal-${pal.id}`}
                onPress={() => {
                  clearActiveTooltip();
                  setActivePaletteId(pal.id as PaletteId);
                  pickerOpen.set(false);
                }}
                role="button"
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={{
                  borderRadius: uiRadius(4),
                  paddingLeft: 6,
                  paddingRight: 6,
                  paddingTop: 4,
                  paddingBottom: 4,
                  gap: 3,
                  backgroundColor: selected() ? tokens().sel : "transparent",
                  cursor: "pointer",
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text
                    style={{
                      color: tokens().text,
                      fontFamily: activeSansFont(),
                      fontSize: 10,
                      fontWeight: selected() ? 700 : 400,
                    }}
                  >
                    {t(pal.name)}
                  </Text>
                  <If when={selected()}>
                    <SvgIcon name="check" size={11} color={tokens().accent} />
                  </If>
                </View>
                <View style={{ flexDirection: "row", gap: 2 }}>
                  {pal.base.map((chipHex) => (
                    <View
                      style={{
                        flex: 1,
                        height: 6,
                        borderRadius: uiRadius(1),
                        backgroundColor: chipHex,
                        borderWidth: 1,
                        borderColor: tokens().border,
                      }}
                    />
                  ))}
                </View>
              </View>
            );
          })}
        </View>
      </If>

      {/* 10 x 6 Swatch Matrix (Row 0 base colors + Rows 1..5 tints & shades) */}
      <View testID={`${tid}-matrix`} style={{ gap: swGap }}>
        <Each of={rows()} key={(_, rIdx) => `${activePaletteId()}-r${rIdx}`}>
          {(row, rIdx) => (
            <View
              style={{
                flexDirection: "row",
                gap: swGap,
                marginBottom: rIdx() === 0 ? 3 : 0,
              }}
            >
              <Each of={row()} key={(hex, cIdx) => `${rIdx()}-${cIdx}-${hex}`}>
                {(hex, cIdx) => {
                  const isSelected = () => normalizedCurrent() === hex();
                  const ringColor = () =>
                    wantsDarkText(hex()) ? "#0d1117" : "#ffffff";
                  return (
                    <View
                      testID={`${tid}-swatch-${rIdx()}-${cIdx()}`}
                      onPress={() => applyColor(hex(), false)}
                      role="button"
                      accessibilityLabel={hex()}
                      tooltip={tip(hex())}
                      hoverStyle={{ borderColor: tokens().text }}
                      style={{
                        width: swSize,
                        height: swSize,
                        borderRadius: uiRadius(2),
                        backgroundColor: hex(),
                        borderWidth: isSelected() ? 2 : 1,
                        borderColor: isSelected() ? ringColor() : tokens().border,
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    />
                  );
                }}
              </Each>
            </View>
          )}
        </Each>
      </View>

      {/* Recent Custom Colors Row */}
      <If when={recentPaletteColors().length > 0}>
        <View style={{ gap: 3 }}>
          <Text
            style={{
              color: tokens().faint,
              fontFamily: activeSansFont(),
              fontSize: 10,
              fontWeight: 600,
            }}
          >
            {t("Recent Colors")}
          </Text>
          <View style={{ flexDirection: "row", gap: swGap, flexWrap: "wrap" }}>
            <Each of={recentPaletteColors()} key={(c) => c}>
              {(hex) => {
                const isSelected = () => normalizedCurrent() === hex();
                const ringColor = () =>
                  wantsDarkText(hex()) ? "#0d1117" : "#ffffff";
                return (
                  <View
                    onPress={() => applyColor(hex(), false)}
                    role="button"
                    accessibilityLabel={hex()}
                    tooltip={tip(hex())}
                    hoverStyle={{ borderColor: tokens().text }}
                    style={{
                      width: swSize,
                      height: swSize,
                      borderRadius: uiRadius(2),
                      backgroundColor: hex(),
                      borderWidth: isSelected() ? 2 : 1,
                      borderColor: isSelected() ? ringColor() : tokens().border,
                      cursor: "pointer",
                    }}
                  />
                );
              }}
            </Each>
          </View>
        </View>
      </If>

      {/* Expandable "More colors..." HSV Plane + Hue Bar + RGB / Hex Input */}
      <View
        testID={`${tid}-more-toggle`}
        onPress={() => {
          clearActiveTooltip();
          moreOpen.update((v) => !v);
        }}
        role="button"
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          height: props.compact ? 22 : 24,
          borderRadius: uiRadius(5),
          paddingLeft: 6,
          paddingRight: 6,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          backgroundColor: moreOpen() ? tokens().sel : "transparent",
          borderWidth: 1,
          borderColor: moreOpen() ? tokens().accent : tokens().border,
          cursor: "pointer",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <SvgIcon name="palette" size={12} color={tokens().accent} />
          <Text
            style={{
              color: tokens().text,
              fontFamily: activeSansFont(),
              fontSize: props.compact ? 10 : 11,
              fontWeight: 600,
              textAlignVertical: "center",
            }}
          >
            {t("More colors...")}
          </Text>
        </View>
        <SvgIcon
          name={moreOpen() ? "chevronDown" : "chevronRight"}
          size={11}
          color={tokens().muted}
        />
      </View>

      <If when={moreOpen()}>
        <View
          testID={`${tid}-more-panel`}
          style={{
            padding: 6,
            gap: 6,
            borderRadius: uiRadius(6),
            backgroundColor: tokens().surface,
            borderWidth: 1,
            borderColor: tokens().borderStrong,
          }}
        >
          {/* 2D Saturation / Value Plane */}
          <View
            testID={`${tid}-sv-field`}
            ref={(r: ViewRef) => {
              svRef = r;
            }}
            onLayout={(e) => {
              const { width, height } = e.bounds.size;
              if (width > 0 && height > 0) {
                svBox.update((prev) => ({ ...prev, w: width, h: height }));
                void measureBox(svRef, (b) => svBox.set(b));
              }
            }}
            onPress={() => syncFromHsv(hue(), 0.78, 0.78)}
            style={{
              position: "relative",
              width: "100%",
              height: svFieldH,
              borderRadius: uiRadius(4),
              overflow: "hidden",
              borderWidth: 1,
              borderColor: tokens().borderStrong,
              cursor: "crosshair",
            }}
            {...svPan}
          >
            <Image
              src={svgDataUri(svPlaneSvg(hue()))}
              style={{
                width: "100%",
                height: "100%",
                pointerEvents: "none",
              }}
            />
            <View
              style={{
                position: "absolute",
                left: Math.max(
                  0,
                  Math.min(svBox().w - 10, Math.round(sat() * svBox().w - 5)),
                ),
                top: Math.max(
                  0,
                  Math.min(
                    svFieldH - 10,
                    Math.round((1 - val()) * svFieldH - 5),
                  ),
                ),
                width: 10,
                height: 10,
                borderRadius: uiRadius(5),
                backgroundColor: draftHex(),
                borderWidth: 2,
                borderColor: "#ffffff",
                pointerEvents: "none",
              }}
            />
          </View>

          {/* Continuous Rainbow Hue Bar */}
          <View
            testID={`${tid}-hue-slider`}
            ref={(r: ViewRef) => {
              hueRef = r;
            }}
            onLayout={(e) => {
              const { width, height } = e.bounds.size;
              if (width > 0 && height > 0) {
                hueBox.update((prev) => ({ ...prev, w: width, h: height }));
                void measureBox(hueRef, (b) => hueBox.set(b));
              }
            }}
            onPress={() => syncFromHsv(150, Math.max(sat(), 0.65), Math.max(val(), 0.65))}
            style={{
              position: "relative",
              width: "100%",
              height: 12,
              borderRadius: uiRadius(3),
              overflow: "hidden",
              borderWidth: 1,
              borderColor: tokens().borderStrong,
              cursor: "ew-resize",
            }}
            {...huePan}
          >
            <Image
              src={HUE_BAR_URI}
              style={{ width: "100%", height: "100%", pointerEvents: "none" }}
            />
            <View
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: Math.max(
                  0,
                  Math.min(
                    hueBox().w - 4,
                    Math.round((hue() / 360) * hueBox().w - 2),
                  ),
                ),
                width: 4,
                backgroundColor: "#ffffff",
                borderWidth: 1,
                borderColor: "#0d1117",
                pointerEvents: "none",
              }}
            />
          </View>

          {/* Before / After Swatch + R / G / B Inputs */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <View
              style={{
                flexDirection: "row",
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                borderRadius: uiRadius(3),
                overflow: "hidden",
                flexShrink: 0,
              }}
            >
              <View
                style={{
                  width: 16,
                  height: 20,
                  backgroundColor: normalizedCurrent() ?? tokens().accent,
                }}
              />
              <View
                style={{
                  width: 16,
                  height: 20,
                  backgroundColor: draftHex(),
                }}
              />
            </View>
            {(
              [
                [0, "R"],
                [1, "G"],
                [2, "B"],
              ] as const
            ).map(([idx, lbl]) => (
              <View
                style={{
                  flex: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 2,
                  minWidth: 0,
                }}
              >
                <Text
                  style={{
                    color: tokens().faint,
                    fontFamily: activeMonoFont(),
                    fontSize: 10,
                    fontWeight: 600,
                  }}
                >
                  {lbl}
                </Text>
                <Input
                  value={String(draftChannels()[idx])}
                  onChange={(e) => setChannel(idx, e.value)}
                  onSubmit={() => applyColor(draftHex(), true)}
                  style={{
                    flex: 1,
                    minWidth: 26,
                    height: 20,
                    paddingLeft: 3,
                    paddingRight: 3,
                    paddingTop: 0,
                    paddingBottom: 0,
                    borderRadius: uiRadius(3),
                    backgroundColor: tokens().bg,
                    borderWidth: 1,
                    borderColor: tokens().borderStrong,
                    color: tokens().text,
                    fontFamily: activeMonoFont(),
                    fontSize: 10,
                  }}
                />
              </View>
            ))}
          </View>

          {/* Hex / RGB / HSL Input + Apply */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Input
              testID={`${tid}-hex-input`}
              value={draftText()}
              placeholder="#4A90E2 / rgb(...) / hsl(...)"
              onChange={(e) => {
                draftText.set(e.value);
                const parsed = parseColour(e.value);
                if (parsed) {
                  lastSyncedHex = parsed;
                  const hsv = hexToHsv(parsed);
                  if (hsv) {
                    hue.set(hsv[0]);
                    sat.set(hsv[1]);
                    val.set(hsv[2]);
                  }
                }
              }}
              onSubmit={(e) => {
                const parsed = parseColour(e.text) ?? draftHex();
                applyColor(parsed, true);
              }}
              style={{
                flex: 1,
                minWidth: 72,
                height: 24,
                paddingLeft: 6,
                paddingRight: 6,
                paddingTop: 0,
                paddingBottom: 0,
                borderRadius: uiRadius(4),
                backgroundColor: tokens().bg,
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                color: tokens().text,
                fontFamily: activeMonoFont(),
                fontSize: 11,
              }}
            />
            <View
              testID={`${tid}-apply`}
              onPress={() => applyColor(parseColour(draftText()) ?? draftHex(), true)}
              role="button"
              hoverStyle={{ opacity: 0.9 }}
              style={{
                height: 24,
                paddingLeft: 9,
                paddingRight: 9,
                borderRadius: uiRadius(4),
                backgroundColor: tokens().accent,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                cursor: "pointer",
              }}
            >
              <Text
                style={{
                  color: tokens().accentFg,
                  fontFamily: activeSansFont(),
                  fontSize: 11,
                  fontWeight: 600,
                  textAlignVertical: "center",
                }}
              >
                {t("Apply")}
              </Text>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
