import { Image, View } from "nsh";
import type { JSX } from "nsh";
import type { OwlTokens } from "../theme";
import owlBody from "../../assets/icons/owl-body.svg";
import owlEyes from "../../assets/icons/owl-eyes.svg";
import owlPupils from "../../assets/icons/owl-pupils.svg";
import owlBeak from "../../assets/icons/owl-beak.svg";
import owlWingL from "../../assets/icons/owl-wing-l.svg";
import owlWingR from "../../assets/icons/owl-wing-r.svg";
import owlLidL from "../../assets/icons/owl-lid-l.svg";
import owlLidR from "../../assets/icons/owl-lid-r.svg";
import owlBrowL from "../../assets/icons/owl-brow-l.svg";
import owlBrowR from "../../assets/icons/owl-brow-r.svg";
import {
  computeLayerXf,
  defaultOwlPose,
  OWL_H,
  OWL_W,
  owlPalette,
  xfToParts,
  type OwlPalette,
  type OwlPose,
  type Xf,
} from "../owlCompanion";

function xfToNshTransform(x: Xf, k = 1) {
  const parts = xfToParts(x, [OWL_W / 2, OWL_H / 2]);
  return [
    { translateX: parts.tx * k },
    { translateY: parts.ty * k },
    { rotate: `${parts.rotDeg}deg` },
    { scaleX: parts.sx },
    { scaleY: parts.sy },
  ];
}

/**
 * Original OwlCommander 10-layer Owl Companion (`main.rs:18745-18842`).
 * Always rendered at exact `OWL_W = 46` x `OWL_H = 29` with per-layer affine
 * transforms (`computeLayerXf`), feet anchored at `OWL_FOOT = 0.977`.
 * Owl Companion 2.0 (ADR 0080): `palette` tints the layers with a plumage
 * colourway (default Theme Ink) and `scale` draws the same rig larger and
 * crisp (each layer is laid out at the scaled size, not bitmap-scaled).
 */
export function OwlCompanion(props: {
  tokens: () => OwlTokens;
  pose?: () => OwlPose;
  bank?: () => number;
  palette?: () => OwlPalette;
  scale?: number;
  tooltip?: JSX.Element;
  accessibilityLabel?: string;
  /** Spoken state (e.g. the current feeling); also observable by tests. */
  accessibilityValue?: () => string;
  testID?: string;
  onPress?: () => void;
  onHoverChange?: (hovered: boolean) => void;
}) {
  const k = props.scale ?? 1;
  const W = OWL_W * k;
  const H = OWL_H * k;
  const p = () => props.pose?.() ?? defaultOwlPose();
  const xf = () => computeLayerXf(p(), props.bank?.() ?? 0);
  const pal = () => props.palette?.() ?? owlPalette("theme", props.tokens());

  return (
    <View
      style={{
        width: W,
        height: H,
        position: "relative",
        opacity: p().opacity,
        flexShrink: 0,
      }}
    >
      {/* Wings sit behind body and only render while open */}
      <If when={p().wingOpacity > 0.02}>
        <Image
          src={owlWingL}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: W,
            height: H,
            tintColor: pal().wing,
            opacity: p().wingOpacity,
            transform: xfToNshTransform(xf().wingL, k),
          }}
        />
        <Image
          src={owlWingR}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: W,
            height: H,
            tintColor: pal().wing,
            opacity: p().wingOpacity,
            transform: xfToNshTransform(xf().wingR, k),
          }}
        />
      </If>

      {/* Head stack: eyes, beak, pupils, body, lids, brows */}
      <Image
        src={owlEyes}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: W,
          height: H,
          tintColor: p().eyeAngry ? pal().eyeAngry : pal().eye,
          transform: xfToNshTransform(xf().head, k),
        }}
      />
      <Image
        src={owlBeak}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: W,
          height: H,
          tintColor: pal().beak,
          transform: xfToNshTransform(xf().head, k),
        }}
      />
      <Image
        src={owlPupils}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: W,
          height: H,
          tintColor: pal().pupil,
          transform: xfToNshTransform(xf().pupils, k),
        }}
      />
      <Image
        src={owlBody}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: W,
          height: H,
          tintColor: pal().body,
          transform: xfToNshTransform(xf().head, k),
        }}
      />

      <If when={p().lidL > 0.01}>
        <Image
          src={owlLidL}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: W,
            height: H,
            tintColor: pal().body,
            transform: xfToNshTransform(xf().lidL, k),
          }}
        />
      </If>
      <If when={p().lidR > 0.01}>
        <Image
          src={owlLidR}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: W,
            height: H,
            tintColor: pal().body,
            transform: xfToNshTransform(xf().lidR, k),
          }}
        />
      </If>

      <If when={p().brow > 0.01}>
        <Image
          src={owlBrowL}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: W,
            height: H,
            tintColor: pal().body,
            transform: xfToNshTransform(xf().brow, k),
          }}
        />
        <Image
          src={owlBrowR}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: W,
            height: H,
            tintColor: pal().body,
            transform: xfToNshTransform(xf().brow, k),
          }}
        />
      </If>

      {/* `.hit` interactive click target (36x33 inset 5px, +4 above, +2 below) */}
      <If when={Boolean(props.onPress)}>
        <View
          onPress={props.onPress}
          onMouseEnter={() => props.onHoverChange?.(true)}
          onMouseLeave={() => props.onHoverChange?.(false)}
          role="button"
          testID={props.testID}
          accessibilityLabel={props.accessibilityLabel ?? "Owl Companion"}
          accessibilityValue={props.accessibilityValue ? { text: props.accessibilityValue() } : undefined}
          tooltip={props.tooltip}
          style={{
            position: "absolute",
            left: 5 * k,
            right: 5 * k,
            top: -4 * k,
            bottom: -2 * k,
            cursor: "default",
          }}
        />
      </If>
    </View>
  );
}
