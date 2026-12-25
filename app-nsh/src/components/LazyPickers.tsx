import { LazyGate } from "../lazy";

type ColorPaletteProps = {
  compact?: boolean;
  testID?: string;
  value: () => string | undefined | null;
  onPick: (hex: string) => void;
  onReset?: () => void;
  resetLabel?: string;
  showRecents?: boolean;
  showCustomHex?: boolean;
};

export function LazyColorPalette(props: ColorPaletteProps) {
  return (
    <LazyGate
      when={() => true}
      load={() => import("./ColorPalette")}
      render={(m) => (
        <m.ColorPalette
          compact={props.compact}
          testID={props.testID}
          value={() => props.value() ?? null}
          onPick={props.onPick}
          onReset={props.onReset}
          resetLabel={props.resetLabel}
        />
      )}
    />
  );
}

export function LazyCornerRadiusStepper(props: { testID: string; compact?: boolean }) {
  return (
    <LazyGate
      when={() => true}
      load={() => import("./CornerRadiusStepper")}
      render={(m) => <m.CornerRadiusStepper testID={props.testID} compact={props.compact} />}
    />
  );
}
