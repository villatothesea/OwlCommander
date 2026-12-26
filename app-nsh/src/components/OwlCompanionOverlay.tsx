import { signal, Text, View } from "nsh";
import { ContextMenu } from "nsh/base";
import { t } from "../lang";
import {
  computeOwlBubbleLayout,
  OWL_EMOTION_LABEL,
  OWL_FOOT,
  OWL_H,
  OWL_W,
} from "../owlCompanion";
import {
  clickOwl,
  dismissOwlBubble,
  owlBubble,
  owlBubbleLife,
  owlEmotion,
  owlPaletteFor,
  owlPos,
  owlPose,
  setOwlBubbleHovered,
  setOwlHovered,
} from "../owlCompanionState";
import {
  activeMonoFont,
  activeSansFont,
  owlBank,
  owlBubbleCountdown,
  owlMode,
  showOwlCompanion,
  tokens,
  uiRadius,
  windowViewport,
} from "../state";
import { OwlCompanion } from "./OwlCompanionSprite";
import {
  OwlMenuItems,
  owlMenuPopupStyle,
  OwlParticleLayer,
} from "./OwlCompanionUI";

export function OwlCompanionOverlay() {
  const pos = () => owlPos();
  const visible = () =>
    (showOwlCompanion() || owlMode() === "leaving") &&
    pos() !== null &&
    owlPose().opacity > 0.01;
  const bubble = () => owlBubble();
  const menuOpen = signal(false);
  const palette = () => owlPaletteFor(tokens());

  const bubbleLayout = () => {
    const p = pos();
    const b = bubble();
    const vp = windowViewport();
    if (!p || !b) return null;
    return computeOwlBubbleLayout(
      p.x,
      p.y,
      vp.width,
      vp.height,
      b.say,
      Boolean(b.detail),
    );
  };

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        pointerEvents: "box-none",
      }}
    >
      {/* Interactive Owl Companion anchored at exact (fx - 46/2, fy - 29 * 0.977) */}
      <If when={visible()}>
        <View
          style={{
            position: "absolute",
            left: Math.round(pos()!.x - OWL_W / 2),
            top: Math.round(pos()!.y - OWL_H * OWL_FOOT),
            width: OWL_W,
            height: OWL_H,
          }}
        >
          {/* Right-click: pet, tricks, plumage, perch, nap, settings, hide */}
          <ContextMenu
            popupStyle={owlMenuPopupStyle()}
            onOpenChange={(ev) => {
              menuOpen.set(ev.open);
              if (ev.open) setOwlHovered(false);
            }}
            trigger={
              <OwlCompanion
                tokens={() => tokens()}
                pose={() => owlPose()}
                bank={() => owlBank()}
                palette={palette}
                testID="owl-companion"
                accessibilityLabel={t("Owl Companion")}
                accessibilityValue={() => t(OWL_EMOTION_LABEL[owlEmotion()])}
                onPress={() => clickOwl()}
                onHoverChange={(h) => setOwlHovered(h)}
              />
            }
          >
            <If when={menuOpen()}>
              <OwlMenuItems />
            </If>
          </ContextMenu>
        </View>
      </If>

      {/* Following Speech Bubble (`render_owl_bubble` parity, hover pauses TTL) */}
      <If when={visible() && Boolean(bubble()) && Boolean(bubbleLayout())}>
        <View
          onMouseEnter={() => setOwlBubbleHovered(true)}
          onMouseLeave={() => setOwlBubbleHovered(false)}
          onPress={dismissOwlBubble}
          role="button"
          style={{
            // A quip never blocks a click on what lies beneath it.
            pointerEvents: bubble()!.passive ? "none" : "auto",
            position: "absolute",
            left: bubbleLayout()!.left,
            right: bubbleLayout()!.right,
            top: bubbleLayout()!.top,
            bottom: bubbleLayout()!.bottom,
            minWidth: bubble()!.say ? 0 : 180,
            maxWidth: 300,
            borderRadius: uiRadius(5),
            backgroundColor: tokens().raised,
            borderWidth: 1,
            borderColor: tokens().border,
            boxShadow: "0 10px 28px rgba(0,0,0,0.28)",
            cursor: "pointer",
          }}
        >
          {/* Tail diamond pointing directly at the Owl */}
          <View
            style={{
              position: "absolute",
              left: bubbleLayout()!.rightMode ? undefined : bubbleLayout()!.tailOffset,
              right: bubbleLayout()!.rightMode ? bubbleLayout()!.tailOffset : undefined,
              top: bubbleLayout()!.below ? -5 : undefined,
              bottom: bubbleLayout()!.below ? undefined : -5,
              width: 10,
              height: 10,
              borderRadius: uiRadius(1),
              backgroundColor: tokens().raised,
              borderRightWidth: bubbleLayout()!.below ? 0 : 1,
              borderBottomWidth: bubbleLayout()!.below ? 0 : 1,
              borderLeftWidth: bubbleLayout()!.below ? 1 : 0,
              borderTopWidth: bubbleLayout()!.below ? 1 : 0,
              borderColor: tokens().border,
              transform: [{ rotate: "45deg" }],
              pointerEvents: "none",
            }}
          />
          <View
            style={{
              paddingLeft: bubble()!.say ? 11 : 12,
              paddingRight: bubble()!.say ? 11 : 10,
              paddingTop: bubble()!.say ? 7 : 10,
              paddingBottom: bubble()!.say ? 7 : 10,
              gap: 2,
            }}
          >
            <Text
              style={{
                color: tokens().text,
                fontFamily: activeSansFont(),
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              {bubble()!.title}
            </Text>
            <If when={!bubble()!.say && Boolean(bubble()!.detail)}>
              <Text
                style={{
                  numberOfLines: 2,
                  color: tokens().muted,
                  fontFamily: activeMonoFont(),
                  fontSize: 12,
                }}
              >
                {bubble()!.detail}
              </Text>
            </If>
          </View>
          <If
            when={
              !bubble()!.say &&
              owlBubbleCountdown() &&
              Number.isFinite(bubble()!.leftMs)
            }
          >
            <View
              style={{
                height: 2,
                width: "100%",
                backgroundColor: tokens().gridLine,
              }}
            >
              <View
                style={{
                  height: 2,
                  width: `${Math.max(0, Math.min(100, Math.round(owlBubbleLife() * 100)))}%`,
                  backgroundColor:
                    bubble()!.tone === "danger"
                      ? tokens().danger
                      : bubble()!.tone === "warn"
                        ? tokens().warn
                        : tokens().accent,
                }}
              />
            </View>
          </If>
        </View>
      </If>

      {/* Floating ♪ ✦ ♥ ? ! z marks (drawn last; never take the pointer) */}
      <If when={visible()}>
        <OwlParticleLayer
          headX={() => pos()?.x ?? 0}
          headY={() => (pos()?.y ?? 0) - OWL_H * OWL_FOOT}
          palette={palette}
          beside={() => Boolean(bubble())}
        />
      </If>
    </View>
  );
}
