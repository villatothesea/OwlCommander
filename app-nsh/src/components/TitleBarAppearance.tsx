import { signal, Text, View } from "nsh";
import { t, tf } from "../lang";
import {
  colorMode,
  followSystemColor,
  roundedCorners,
  schedulePersistSettings,
  setCustomAccent,
  setSurfaceTone,
  surfaceTone,
  themeFamilyId,
  tokens,
  uiRadius,
} from "../state";
import { FAMILIES, FONT_SANS, SURFACE_TONE_PRESETS } from "../theme";
import { LazyColorPalette, LazyCornerRadiusStepper } from "./LazyPickers";
import { tip } from "./Tip";

export function TitleBarAppearanceBody() {
  const themePopoverTab = signal<"base" | "accent">("base");
  return (
          <View style={{ gap: 0 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingLeft: 12,
                paddingRight: 10,
                paddingTop: 9,
                paddingBottom: 9,
                backgroundColor: tokens().chrome,
                borderBottomWidth: 1,
                borderColor: tokens().border,
              }}
            >
              <Text
                style={{
                  color: tokens().muted,
                  fontFamily: FONT_SANS,
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                {t("THEMES")}
              </Text>
              <View
                onPress={() => {
                  followSystemColor.set(false);
                  colorMode.update((m) => (m === "dark" ? "light" : "dark"));
                  schedulePersistSettings();
                }}
                role="button"
                tooltip={tip(t("Toggle Dark / Light Mode"))}
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={{
                  height: 22,
                  borderRadius: uiRadius(5),
                  paddingLeft: 9,
                  paddingRight: 9,
                  backgroundColor: tokens().accentSoft,
                  borderWidth: 1,
                  borderColor: tokens().accentBorder,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <Text
                  style={{
                    color: tokens().accent,
                    fontSize: 11,
                    fontWeight: 600,
                    textAlignVertical: "center",
                  }}
                >
                  {tokens().dark ? t("Dark") : t("Light")}
                </Text>
              </View>
            </View>

            {/* Corner Style Toggle (Square default | Rounded) */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingLeft: 12,
                paddingRight: 10,
                paddingTop: 7,
                paddingBottom: 7,
                gap: 8,
                borderBottomWidth: 1,
                borderColor: tokens().border,
                backgroundColor: tokens().surface,
              }}
            >
              <View
                testID="appearance-corner-style"
                accessibilityLabel={t("Corner style")}
                tooltip={tip(t("Corner style"))}
                style={{
                  width: 148,
                  height: 24,
                  borderRadius: uiRadius(5),
                  padding: 2,
                  backgroundColor: tokens().chrome,
                  borderWidth: 1,
                  borderColor: tokens().border,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 2,
                }}
              >
                {(
                  [
                    { rounded: false, label: "Square", tipText: "Square corners (0px)" },
                    { rounded: true, label: "Rounded", tipText: "Rounded corners" },
                  ] as const
                ).map((opt) => {
                  const active = () => roundedCorners() === opt.rounded;
                  return (
                    <View
                      testID={`appearance-corner-${opt.rounded ? "rounded" : "square"}`}
                      onPress={() => {
                        roundedCorners.set(opt.rounded);
                        schedulePersistSettings();
                      }}
                      role="button"
                      tooltip={tip(t(opt.tipText))}
                      hoverStyle={{
                        backgroundColor: active() ? tokens().raised : tokens().hover,
                      }}
                      style={{
                        flex: 1,
                        height: 18,
                        borderRadius: uiRadius(5),
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: active() ? tokens().raised : "transparent",
                        borderWidth: 0,
                        cursor: "pointer",
                      }}
                    >
                      <Text
                        style={{
                          color: active() ? tokens().text : tokens().muted,
                          fontFamily: FONT_SANS,
                          fontSize: 10,
                          fontWeight: active() ? 600 : 400,
                          textAlignVertical: "center",
                        }}
                      >
                        {t(opt.label)}
                      </Text>
                    </View>
                  );
                })}
              </View>
              <View style={{ flex: 1 }} />
              <LazyCornerRadiusStepper testID="appearance-corner-radius" compact />
            </View>

            {/* Popover Section Switcher: Base Surface | Accent Color */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 7,
                paddingBottom: 7,
                borderBottomWidth: 1,
                borderColor: tokens().border,
                backgroundColor: tokens().surface,
              }}
            >
              {(
                [
                  { id: "base", label: "Base Surface" },
                  { id: "accent", label: "Accent Color" },
                ] as const
              ).map((tabItem) => {
                const active = () => themePopoverTab() === tabItem.id;
                return (
                  <View
                    testID={`theme-popover-tab-${tabItem.id}`}
                    onPress={() => themePopoverTab.set(tabItem.id)}
                    role="button"
                    hoverStyle={{
                      backgroundColor: active() ? tokens().raised : tokens().hover,
                    }}
                    style={{
                      flex: 1,
                      height: 22,
                      borderRadius: uiRadius(5),
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: active() ? tokens().raised : "transparent",
                      borderWidth: 0,
                      cursor: "pointer",
                    }}
                  >
                    <Text
                      style={{
                        color: active() ? tokens().text : tokens().muted,
                        fontFamily: FONT_SANS,
                        fontSize: 11,
                        fontWeight: active() ? 600 : 400,
                        textAlignVertical: "center",
                      }}
                    >
                      {t(tabItem.label)}
                    </Text>
                  </View>
                );
              })}
            </View>

            <If
              when={themePopoverTab() === "base"}
              else={
                <View style={{ padding: 10 }}>
                  <LazyColorPalette
                    testID="titlebar-accent-palette"
                    value={() => tokens().accent}
                    onPick={(hex) => setCustomAccent(hex)}
                    onReset={() => setCustomAccent(null)}
                    resetLabel={t("Use Theme Accent")}
                  />
                </View>
              }
            >
              {/* Base Surface Tone 2x2 Grid */}
              <View
                testID="titlebar-surface-tone-grid"
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 8,
                  paddingBottom: 4,
                }}
              >
                {SURFACE_TONE_PRESETS.map((preset) => {
                  const active = () => surfaceTone() === preset.id;
                  const lbl = () =>
                    tokens().dark ? t(preset.darkLabel) : t(preset.lightLabel);
                  const sw = () =>
                    tokens().dark ? preset.darkSwatch : preset.lightSwatch;
                  return (
                    <View
                      testID={`titlebar-surface-tone-${preset.id}`}
                      onPress={() => setSurfaceTone(preset.id)}
                      role="button"
                      tooltip={tip(lbl())}
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={{
                        width: 158,
                        height: 26,
                        borderRadius: uiRadius(5),
                        paddingLeft: 8,
                        paddingRight: 8,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        overflow: "hidden",
                        backgroundColor: active() ? tokens().sel : tokens().surface,
                        borderWidth: 1,
                        borderColor: active() ? tokens().accent : tokens().border,
                        cursor: "pointer",
                      }}
                    >
                      <View
                        testID={`titlebar-surface-tone-swatch-${preset.id}`}
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: uiRadius(2),
                          backgroundColor: sw(),
                          borderWidth: 1,
                          borderColor: tokens().borderStrong,
                          flexShrink: 0,
                        }}
                      />
                      <Text
                        testID={`titlebar-surface-tone-text-${preset.id}`}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          numberOfLines: 1,
                          color: active() ? tokens().text : tokens().muted,
                          fontFamily: FONT_SANS,
                          fontSize: 11,
                          fontWeight: active() ? 600 : 400,
                          textAlignVertical: "center",
                        }}
                      >
                        {lbl()}
                      </Text>
                    </View>
                  );
                })}
              </View>

              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, padding: 10, paddingTop: 6 }}>
                <Each of={FAMILIES} key={(f) => f.id}>
                  {(fam) => {
                    const seed = () => (tokens().dark ? fam().dark : fam().light);
                    const selected = () => themeFamilyId() === fam().id;
                    return (
                      <View
                        onPress={() => {
                          themeFamilyId.set(fam().id);
                          schedulePersistSettings();
                        }}
                        role="button"
                        tooltip={tip(tf("{name} — {tag}", { name: t(fam().name), tag: t(fam().tag) }))}
                        hoverStyle={{ backgroundColor: tokens().hover }}
                        style={{
                          width: 158,
                          borderRadius: uiRadius(5),
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          paddingLeft: 7,
                          paddingRight: 7,
                          paddingTop: 5,
                          paddingBottom: 5,
                          backgroundColor: selected() ? tokens().sel : tokens().surface,
                          borderWidth: 1,
                          borderColor: selected() ? tokens().accent : tokens().border,
                          cursor: "pointer",
                        }}
                      >
                        <View
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: uiRadius(5),
                            backgroundColor: seed().bg,
                            borderWidth: 2,
                            borderColor: seed().chrome,
                            flexShrink: 0,
                          }}
                        />
                        <Text
                          style={{
                            numberOfLines: 1,
                            flex: 1,
                            color: tokens().text,
                            fontFamily: FONT_SANS,
                            fontSize: 11,
                            fontWeight: selected() ? 700 : 600,
                            textAlignVertical: "center",
                          }}
                        >
                          {t(fam().name)}
                        </Text>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>
  );
}
