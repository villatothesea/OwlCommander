// Rounded-mode corner radius stepper (ADR 0070). Sits to the right of the
// Square / Rounded toggle; the default radius is the minimum, and it is
// disabled (showing 0 px) while Square is selected.
import { Text, View } from "nsh";
import { t } from "../lang";
import {
  activeMonoFont,
  CORNER_RADIUS_MAX,
  CORNER_RADIUS_MIN,
  cornerRadius,
  roundedCorners,
  setCornerRadius,
  tokens,
  uiRadius,
} from "../state";
import { tip } from "./Tip";

export function CornerRadiusStepper(props: { testID: string; compact?: boolean }) {
  const enabled = () => roundedCorners();
  const h = props.compact ? 20 : 26;
  const btn = (kind: "dec" | "inc") => {
    const can = () =>
      enabled() && (kind === "dec" ? cornerRadius() > CORNER_RADIUS_MIN : cornerRadius() < CORNER_RADIUS_MAX);
    return (
      <View
        testID={`${props.testID}-${kind}`}
        role="button"
        accessibilityLabel={kind === "dec" ? t("Smaller corner radius") : t("Larger corner radius")}
        accessibilityState={{ disabled: !can() }}
        tooltip={tip(kind === "dec" ? t("Smaller corner radius") : t("Larger corner radius"))}
        onPress={() => {
          if (can()) setCornerRadius(cornerRadius() + (kind === "dec" ? -1 : 1));
        }}
        hoverStyle={{ backgroundColor: can() ? tokens().hover : "transparent" }}
        style={{
          width: h,
          height: h - 4,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: uiRadius(3),
          cursor: can() ? "pointer" : "default",
          opacity: can() ? 1 : 0.4,
        }}
      >
        <Text style={{ color: tokens().text, fontSize: props.compact ? 12 : 14, fontWeight: 600 }}>
          {kind === "dec" ? "−" : "+"}
        </Text>
      </View>
    );
  };
  return (
    <View
      testID={props.testID}
      accessibilityLabel={t("Corner radius")}
      accessibilityValue={{ text: enabled() ? String(cornerRadius()) : "0" }}
      accessibilityState={{ disabled: !enabled() }}
      tooltip={tip(enabled() ? t("Corner radius (Rounded)") : t("Choose Rounded to adjust the radius"))}
      style={{
        height: h,
        flexDirection: "row",
        alignItems: "center",
        gap: 1,
        padding: 1,
        borderRadius: uiRadius(5),
        borderWidth: 1,
        borderColor: tokens().border,
        backgroundColor: tokens().surface,
        opacity: enabled() ? 1 : 0.55,
        flexShrink: 0,
      }}
    >
      {btn("dec")}
      <Text
        testID={`${props.testID}-value`}
        style={{
          minWidth: props.compact ? 30 : 36,
          textAlign: "center",
          color: enabled() ? tokens().text : tokens().muted,
          fontFamily: activeMonoFont(),
          fontSize: props.compact ? 10 : 11,
          fontWeight: 600,
        }}
      >
        {`${enabled() ? cornerRadius() : 0} px`}
      </Text>
      {btn("inc")}
    </View>
  );
}
