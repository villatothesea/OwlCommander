import { OwlCompanion } from "./OwlCompanionSprite";
/**
 * Owl Companion 2.0 (ADR 0080): the owl's right-click menu, its floating
 * micro-FX layer and the Settings "Owl studio" card (live preview, feeling,
 * bond, plumage swatches). State lives in `state.ts`; geometry and pure
 * helpers in `owlCompanion.ts`.
 */
import {
  Text,
  View,
  signal } from "nsh";
import type { JSX } from "nsh";
import { MenuItem,
  MenuSeparator,
  Submenu } from "nsh/base";
import { SvgIcon } from "../icons";
import { t,
  tf } from "../lang";
import {
  defaultOwlPose,
  OWL_BOND_THRESHOLDS,
  OWL_BOND_TITLES,
  OWL_EMOTION_LABEL,
  OWL_H,
  OWL_PLUMAGES,
  OWL_TRICKS,
  OWL_W,
  owlBondLevel,
  owlBondProgress,
  owlParticleFrame,
  type OwlPalette,
  type OwlParticle,
  type OwlPlumageId,
  } from "../owlCompanion";
import {
  activeSansFont,
  owlBond,
  owlColorful,
  owlPlumage,
  schedulePersistSettings,
  settingsOpen,
  settingsPage,
  showOwlCompanion,
  tokens,
  uiFs,
  uiRadius,
} from "../state";
import {
  flyOwlToRandomPerch,
  owlActivePlumage,
  owlEmotion,
  owlFxClock,
  owlHeart,
  owlNapping,
  owlPaletteFor,
  owlParticles,
  owlPose,
  petOwl,
  playOwlTrick,
  setOwlCompanionEnabled,
  setOwlHovered,
  toggleOwlNap,
} from "../owlCompanionState";
import { tip } from "./Tip";

/** Colour of a floating mark: hearts are rose, alerts warn, z's muted, the rest glow. */
export function owlGlyphColor(glyph: string, pal: OwlPalette): string {
  const tk = tokens();
  switch (glyph) {
    case "♥":
      return "#ec5f8c";
    case "!":
      return tk.warn;
    case "z":
      return tk.muted;
    case "?":
      return tk.blue;
    default:
      return pal.glow;
  }
}

/**
 * Floating ♪ ✦ ♥ ? ! z marks above the owl's head. `headX`/`headY` are the
 * head-top centre in the parent's coordinates; `k` scales offsets and size.
 * While a speech bubble sits above the head (`beside`), marks drift out from
 * the owl's flanks instead, so they never hide behind or over the bubble.
 * Purely decorative: never takes the pointer.
 */
export function OwlParticleLayer(props: {
  headX: () => number;
  headY: () => number;
  palette: () => OwlPalette;
  k?: number;
  beside?: () => boolean;
}) {
  const k = props.k ?? 1;
  // Iterate the stable particle objects; each child reads the frame clock itself.
  return (
    <View
      testID="owl-fx-layer"
      style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }}
    >
    <Each of={owlParticles()} key={(p: OwlParticle) => `fx-${p.id}`}>
      {(p) => {
        const f = () => owlParticleFrame(p(), owlFxClock());
        const side = () => (p().id % 2 === 0 ? 1 : -1);
        const x = () =>
          props.beside?.()
            ? side() * (OWL_W / 2 + 5 + Math.abs(f().x) * 0.5)
            : f().x;
        const y = () => (props.beside?.() ? OWL_H * 0.55 + f().y * 0.5 : f().y);
        return (
          <Text
            testID={`owl-fx-${p().id}`}
            style={{
              position: "absolute",
              left: Math.round(props.headX() + x() * k - 6 * k),
              top: Math.round(props.headY() + y() * k - 14 * k),
              width: 12 * k,
              textAlign: "center",
              fontSize: Math.round((p().glyph === "z" ? 10 : 11) * k),
              fontWeight: 700,
              color: owlGlyphColor(p().glyph, props.palette()),
              opacity: f().opacity,
              transform: [{ scale: f().scale }],
              pointerEvents: "none",
            }}
          >
            {p().glyph}
          </Text>
        );
      }}
    </Each>
    </View>
  );
}

function menuItemStyle() {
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

export function owlMenuPopupStyle(width = 210) {
  return {
    width,
    padding: 4,
    borderRadius: uiRadius(5),
    backgroundColor: tokens().raised,
    borderWidth: 1,
    borderColor: tokens().borderStrong,
    boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
    gap: 1,
  };
}

function Glyph(props: { ch: string; color: string }) {
  return (
    <Text style={{ width: 15, textAlign: "center", fontSize: 12, fontWeight: 700, color: props.color }}>
      {props.ch}
    </Text>
  );
}

function ItemLabel(props: { text: string; muted?: boolean; strong?: boolean }) {
  return (
    <Text
      style={{
        flex: 1,
        numberOfLines: 1,
        color: props.muted ? tokens().muted : tokens().text,
        fontFamily: activeSansFont(),
        fontSize: 12,
        fontWeight: props.strong ? 600 : 400,
      }}
    >
      {props.text}
    </Text>
  );
}

/** Small round swatch of a plumage (body · wing · eye). */
function PlumageDot(props: { id: OwlPlumageId; size?: number }) {
  const s = props.size ?? 12;
  const pal = () => owlPaletteFor(tokens(), props.id);
  return (
    <View
      style={{
        width: s,
        height: s,
        borderRadius: s / 2,
        overflow: "hidden",
        flexDirection: "row",
        borderWidth: 1,
        borderColor: tokens().borderStrong,
        flexShrink: 0,
      }}
    >
      <View style={{ flex: 2, backgroundColor: pal().body }} />
      <View style={{ flex: 1, backgroundColor: pal().wing }} />
      <View style={{ flex: 1, backgroundColor: pal().eye }} />
    </View>
  );
}

export function selectOwlPlumage(id: OwlPlumageId) {
  owlPlumage.set(id);
  // Picking a colourway is a clear intent: turn colourful plumage on.
  if (id !== "theme" && !owlColorful()) owlColorful.set(true);
  schedulePersistSettings();
  // The owl shakes out its new feathers.
  playOwlTrick("ruffle");
}

/** Items of the owl's right-click menu. */
export function OwlMenuItems() {
  const hover = () => ({ backgroundColor: tokens().hover });
  return (
    <>
      <MenuItem onSelect={() => petOwl("menu")} hoverStyle={hover()} style={menuItemStyle()}>
        <Glyph ch="♥" color="#ec5f8c" />
        <ItemLabel text={t("Pet the owl")} strong />
      </MenuItem>
      <Submenu
        offset={4}
        trigger={
          <View hoverStyle={hover()} style={menuItemStyle()}>
            <Glyph ch="♪" color={tokens().accent} />
            <ItemLabel text={t("Play a trick")} />
            <SvgIcon name="chevronRight" size={12} color={tokens().muted} />
          </View>
        }
      >
        {OWL_TRICKS.map((tr) => (
          <MenuItem onSelect={() => playOwlTrick(tr.id)} hoverStyle={hover()} style={menuItemStyle()}>
            <Glyph ch={tr.glyph} color={tokens().muted} />
            <ItemLabel text={t(tr.label)} />
          </MenuItem>
        ))}
      </Submenu>
      <Submenu
        offset={4}
        trigger={
          <View hoverStyle={hover()} style={menuItemStyle()}>
            <View style={{ width: 15, alignItems: "center" }}>
              <PlumageDot id={owlActivePlumage()} />
            </View>
            <ItemLabel text={t("Change plumage")} />
            <SvgIcon name="chevronRight" size={12} color={tokens().muted} />
          </View>
        }
      >
        {OWL_PLUMAGES.map((pl) => (
          <MenuItem onSelect={() => selectOwlPlumage(pl.id)} hoverStyle={hover()} style={menuItemStyle()}>
            <View style={{ width: 15, alignItems: "center" }}>
              <PlumageDot id={pl.id} />
            </View>
            <ItemLabel text={t(pl.name)} strong={owlActivePlumage() === pl.id} />
            <If when={owlActivePlumage() === pl.id}>
              <SvgIcon name="check" size={12} color={tokens().accent} />
            </If>
          </MenuItem>
        ))}
      </Submenu>
      <MenuItem onSelect={() => flyOwlToRandomPerch()} hoverStyle={hover()} style={menuItemStyle()}>
        <Glyph ch="↗" color={tokens().muted} />
        <ItemLabel text={t("Fly to a random perch")} />
      </MenuItem>
      <MenuItem onSelect={() => toggleOwlNap()} hoverStyle={hover()} style={menuItemStyle()}>
        <Glyph ch={owlNapping() ? "☀" : "☾"} color={tokens().muted} />
        <ItemLabel text={owlNapping() ? t("Wake up") : t("Take a nap")} />
      </MenuItem>
      <MenuSeparator style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }} />
      <MenuItem
        onSelect={() => {
          settingsPage.set("appearance");
          settingsOpen.set(true);
        }}
        hoverStyle={hover()}
        style={menuItemStyle()}
      >
        <SvgIcon name="settings" size={14} color={tokens().muted} />
        <ItemLabel text={t("Owl settings…")} />
      </MenuItem>
      <MenuItem onSelect={() => setOwlCompanionEnabled(false)} hoverStyle={hover()} style={menuItemStyle()}>
        <SvgIcon name="eyeOff" size={14} color={tokens().muted} />
        <ItemLabel text={t("Hide the owl")} muted />
      </MenuItem>
    </>
  );
}

function StudioButton(props: { label: string; glyph: string; testID: string; onPress: () => void }) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: tokens().hover }}
      style={{
        height: 26,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingLeft: 9,
        paddingRight: 10,
        borderRadius: uiRadius(5),
        borderWidth: 1,
        borderColor: tokens().borderStrong,
        backgroundColor: tokens().raised,
        cursor: "pointer",
      }}
    >
      <Text style={{ fontSize: 11, fontWeight: 700, color: props.glyph === "♥" ? "#ec5f8c" : tokens().accent }}>
        {props.glyph}
      </Text>
      <Text style={{ color: tokens().text, fontFamily: activeSansFont(), fontSize: uiFs(12), fontWeight: 600 }}>
        {props.label}
      </Text>
    </View>
  );
}

function Meter(props: { value: () => number; color: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      accessibilityValue={{ text: String(Math.round(props.value() * 100)) }}
      style={{ height: 4, flex: 1, borderRadius: 2, backgroundColor: tokens().gridLine, overflow: "hidden" }}
    >
      <View
        style={{
          height: 4,
          width: `${Math.round(Math.max(0, Math.min(1, props.value())) * 100)}%`,
          backgroundColor: props.color,
        }}
      />
    </View>
  );
}

const PREVIEW_K = 2.4;
let trickCursor = 0;

/**
 * Settings → Appearance → Owl studio: a live, interactive preview of the real
 * companion (same pose, same plumage), its feeling and bond, quick actions and
 * the plumage swatches.
 */
export function OwlStudioCard(): JSX.Element {
  const stageHovered = signal(false);
  const pal = () => owlPaletteFor(tokens());
  const previewPose = () => ({ ...owlPose(), opacity: 1 });
  const bondLevel = () => owlBondLevel(owlBond());
  const nextAt = () => OWL_BOND_THRESHOLDS[Math.min(OWL_BOND_THRESHOLDS.length - 1, bondLevel() + 1)];
  const STAGE_W = 168;
  const STAGE_H = 118;
  const owlLeft = (STAGE_W - 46 * PREVIEW_K) / 2;
  const owlTop = STAGE_H - 10 - OWL_H * PREVIEW_K;

  return (
    <View
      testID="owl-studio"
      style={{
        flexDirection: "row",
        gap: 18,
        paddingLeft: 20,
        paddingRight: 20,
        paddingTop: 14,
        paddingBottom: 14,
        borderBottomWidth: 1,
        borderColor: tokens().border,
        backgroundColor: tokens().bg,
      }}
    >
      {/* Stage: the live owl, drawn crisp at 2.4x on its own little perch */}
      <View
        testID="owl-studio-preview"
        onMouseEnter={() => {
          stageHovered.set(true);
          setOwlHovered(true);
        }}
        onMouseLeave={() => {
          stageHovered.set(false);
          setOwlHovered(false);
        }}
        style={{
          width: STAGE_W,
          height: STAGE_H,
          borderRadius: uiRadius(8),
          borderWidth: 1,
          borderColor: stageHovered() ? tokens().accentBorder : tokens().border,
          backgroundColor: tokens().chrome,
          position: "relative",
          overflow: "hidden",
          flexShrink: 0,
        }}
      >
        <View
          style={{
            position: "absolute",
            left: 34,
            right: 34,
            bottom: 9,
            height: 2,
            borderRadius: 1,
            backgroundColor: tokens().borderStrong,
          }}
        />
        <View style={{ position: "absolute", left: owlLeft, top: owlTop }}>
          <OwlCompanion
            tokens={() => tokens()}
            pose={previewPose}
            bank={() => 0}
            palette={pal}
            scale={PREVIEW_K}
            testID="owl-studio-owl"
            accessibilityLabel={t("Pet the owl")}
            tooltip={tip(t("Click to pet · rest the pointer to stroke"))}
            onPress={() => {
              if (!petOwl("settings")) playOwlTrick("cozy_purr");
            }}
          />
        </View>
        <OwlParticleLayer
          headX={() => STAGE_W / 2}
          headY={() => owlTop + 10}
          palette={pal}
          k={1.3}
        />
        <Text
          style={{
            position: "absolute",
            left: 8,
            top: 6,
            color: tokens().faint,
            fontFamily: activeSansFont(),
            fontSize: 10,
            fontWeight: 700,
          }}
        >
          {showOwlCompanion() ? t("LIVE") : t("PREVIEW")}
        </Text>
      </View>

      {/* Feeling, bond, actions */}
      <View style={{ flex: 1, minWidth: 0, gap: 8, justifyContent: "center" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            testID="owl-feeling-label"
            style={{ color: tokens().text, fontFamily: activeSansFont(), fontSize: uiFs(13), fontWeight: 700 }}
          >
            {tf("Feeling {mood}", { mood: t(OWL_EMOTION_LABEL[owlEmotion()]) })}
          </Text>
          <Text style={{ color: tokens().faint, fontSize: 11 }}>·</Text>
          <Text
            testID="owl-bond-label"
            style={{ color: tokens().muted, fontFamily: activeSansFont(), fontSize: uiFs(12), fontWeight: 600 }}
          >
            {tf("Bond: {level}", { level: t(OWL_BOND_TITLES[bondLevel()]) })}
          </Text>
          <Text style={{ color: "#ec5f8c", fontSize: 11, letterSpacing: 1 }}>
            {"♥".repeat(bondLevel()) + "♡".repeat(OWL_BOND_TITLES.length - 1 - bondLevel())}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ width: 52, color: tokens().muted, fontSize: uiFs(11) }}>{t("Warmth")}</Text>
          <Meter value={() => owlHeart().warmth} color="#ec5f8c" testID="owl-warmth-meter" />
          <Text style={{ width: 52, color: tokens().muted, fontSize: uiFs(11) }}>{t("Bond")}</Text>
          <Meter value={() => owlBondProgress(owlBond())} color={tokens().accent} testID="owl-bond-meter" />
        </View>
        <Text style={{ color: tokens().faint, fontSize: uiFs(11) }}>
          {bondLevel() >= OWL_BOND_TITLES.length - 1
            ? tf("Moments together: {n}", { n: owlBond() })
            : tf("Moments together: {n} · next bond at {next}", { n: owlBond(), next: nextAt() })}
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <StudioButton
            testID="owl-pet-button"
            glyph="♥"
            label={t("Pet the owl")}
            onPress={() => {
              if (!petOwl("settings")) playOwlTrick("cozy_purr");
            }}
          />
          <StudioButton
            testID="owl-trick-button"
            glyph="♪"
            label={t("Preview a trick")}
            onPress={() => {
              const tr = OWL_TRICKS[trickCursor++ % OWL_TRICKS.length];
              playOwlTrick(tr.id);
            }}
          />
          <StudioButton
            testID="owl-nap-button"
            glyph={owlNapping() ? "☀" : "☾"}
            label={owlNapping() ? t("Wake up") : t("Take a nap")}
            onPress={() => toggleOwlNap()}
          />
        </View>
      </View>
    </View>
  );
}

/** Plumage swatches: each tile is the bird itself, drawn in that colourway. */
export function OwlPlumagePicker(): JSX.Element {
  const restPose = defaultOwlPose();
  return (
    <View
      testID="owl-plumage-picker"
      accessibilityValue={{ text: owlActivePlumage() }}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 8,
        paddingLeft: 20,
        paddingRight: 20,
        paddingTop: 10,
        paddingBottom: 12,
        borderBottomWidth: 1,
        borderColor: tokens().border,
        backgroundColor: tokens().bg,
      }}
    >
      {OWL_PLUMAGES.map((pl) => {
        const active = () => owlActivePlumage() === pl.id;
        return (
          <View
            testID={`owl-plumage-${pl.id}`}
            role="button"
            accessibilityLabel={tf("Plumage: {name}", { name: t(pl.name) })}
            accessibilityValue={{ text: active() ? "selected" : "" }}
            tooltip={tip(tf("Plumage: {name}", { name: t(pl.name) }))}
            onPress={() => selectOwlPlumage(pl.id)}
            hoverStyle={{ backgroundColor: tokens().hover }}
            style={{
              width: 92,
              alignItems: "center",
              gap: 4,
              paddingTop: 8,
              paddingBottom: 6,
              borderRadius: uiRadius(6),
              borderWidth: active() ? 2 : 1,
              borderColor: active() ? tokens().accent : tokens().border,
              backgroundColor: active() ? tokens().accentSoft : tokens().surface,
              cursor: "pointer",
            }}
          >
            <OwlCompanion
              tokens={() => tokens()}
              pose={() => restPose}
              palette={() => owlPaletteFor(tokens(), pl.id)}
            />
            <Text
              style={{
                numberOfLines: 1,
                color: active() ? tokens().text : tokens().muted,
                fontFamily: activeSansFont(),
                fontSize: uiFs(11),
                fontWeight: active() ? 700 : 500,
              }}
            >
              {t(pl.name)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
