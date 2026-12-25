import { Overlay, Text, View } from "nsh";
import { dropRefusal } from "../fileDrag";
import { joinPath, leafName } from "../fsTypes";
import { EntryIcon } from "../icons";
import { tf } from "../lang";
import {
  activeSansFont,
  dirs,
  dropDestination,
  entryFullPath,
  fileDrag,
  tokens,
  uiFs,
  uiRadius,
  windowViewport,
} from "../state";

export function ToastLayer() {
  return null;
}

export function FileDragGhostOverlay() {
  const activeDragState = () => {
    const d = fileDrag();
    if (!d || d.outbound || d.names.length === 0) return null;
    return d;
  };
  const ghostPos = () => {
    const d = activeDragState();
    if (!d) return { left: 0, top: 0 };
    const vp = windowViewport();
    const maxW = Math.max(220, (vp?.width || 1280) - 240);
    const maxH = Math.max(80, (vp?.height || 720) - 44);
    return {
      left: Math.max(8, Math.min(maxW, Math.round(d.x + 16))),
      top: Math.max(8, Math.min(maxH, Math.round(d.y + 16))),
    };
  };
  const targetHint = () => {
    const d = activeDragState();
    if (!d || !d.target) return null;
    const destDir = dropDestination(d.target.paneId, d.target.folderName);
    const entries = dirs()[d.sourceDir] ?? [];
    const sources = d.names.map((n) => {
      const found = entries.find((e) => e.name === n);
      return found ? entryFullPath(d.sourceDir, found) : joinPath(d.sourceDir, n);
    });
    if (dropRefusal(sources, destDir, d.effect === "move")) return null;
    const dest = leafName(destDir) || destDir;
    return tf(
      d.effect === "move" ? "Move {n} item(s) to {dest}" : "Copy {n} item(s) to {dest}",
      { n: d.names.length, dest },
    );
  };
  const previewItems = () => {
    const d = activeDragState();
    if (!d) return [];
    const list = dirs()[d.sourceDir] ?? [];
    return d.names.slice(0, 3).map((name) => {
      const entry = list.find((e) => e.name === name);
      return {
        name,
        kind: (entry?.kind ?? "file") as "folder" | "file",
        extCategory: entry?.extCategory ?? "doc",
        tag: entry?.tag ?? (name.split(".").pop() ?? "FILE").toUpperCase().slice(0, 4),
        fullPath: entry ? entryFullPath(d.sourceDir, entry) : joinPath(d.sourceDir, name),
      };
    });
  };
  const extraCount = () => {
    const d = activeDragState();
    return d && d.names.length > 3 ? d.names.length - 3 : 0;
  };
  const isCopy = () => activeDragState()?.effect === "copy";

  return (
    <If when={activeDragState() !== null}>
      <Overlay
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          pointerEvents: "none",
        }}
      >
        <View
          testID="file-drag-ghost"
          style={{
            position: "absolute",
            left: ghostPos().left,
            top: ghostPos().top,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingLeft: 6,
            paddingRight: 8,
            paddingTop: 4,
            paddingBottom: 4,
            borderRadius: uiRadius(7),
            borderWidth: 1,
            borderColor: tokens().borderStrong,
            backgroundColor: tokens().raised,
            boxShadow: "0 8px 20px rgba(0,0,0,0.28)",
            pointerEvents: "none",
          }}
        >
          <View
            testID="file-drag-ghost-effect"
            accessibilityValue={{ text: isCopy() ? "copy" : "move" }}
            style={{
              height: 20,
              minWidth: 20,
              paddingLeft: 5,
              paddingRight: 5,
              borderRadius: uiRadius(5),
              backgroundColor: isCopy() ? tokens().accent : tokens().bg,
              borderWidth: 1,
              borderColor: isCopy() ? tokens().accent : tokens().border,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                color: isCopy() ? tokens().accentFg : tokens().text,
                fontFamily: activeSansFont(),
                fontSize: uiFs(11),
                fontWeight: 700,
              }}
            >
              {isCopy() ? "+" : "→"}
            </Text>
          </View>

          <Each of={previewItems()} key={(item) => item.name}>
            {(item) => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  height: 22,
                  maxWidth: 160,
                  paddingLeft: 5,
                  paddingRight: 6,
                  borderRadius: uiRadius(4),
                  borderWidth: 1,
                  borderColor: tokens().border,
                  backgroundColor: tokens().bg,
                }}
              >
                <EntryIcon
                  kind={item().kind}
                  extCategory={item().extCategory}
                  tag={item().tag}
                  fullPath={item().fullPath}
                  size={13}
                  tokens={tokens()}
                />
                <Text
                  style={{
                    numberOfLines: 1,
                    maxWidth: 130,
                    color: tokens().text,
                    fontFamily: activeSansFont(),
                    fontSize: uiFs(11.5),
                    fontWeight: 500,
                  }}
                >
                  {item().name}
                </Text>
              </View>
            )}
          </Each>

          <If when={extraCount() > 0}>
            <View
              style={{
                height: 20,
                paddingLeft: 6,
                paddingRight: 6,
                borderRadius: uiRadius(5),
                backgroundColor: tokens().bg,
                borderWidth: 1,
                borderColor: tokens().border,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  color: tokens().muted,
                  fontFamily: activeSansFont(),
                  fontSize: uiFs(11),
                  fontWeight: 600,
                }}
              >
                {`+${extraCount()}`}
              </Text>
            </View>
          </If>

          <If when={targetHint() !== null}>
            <View
              style={{
                height: 20,
                paddingLeft: 7,
                paddingRight: 7,
                borderRadius: uiRadius(5),
                backgroundColor: isCopy() ? tokens().accent : tokens().sel,
                borderWidth: 1,
                borderColor: tokens().accent,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  numberOfLines: 1,
                  maxWidth: 220,
                  color: isCopy() ? tokens().accentFg : tokens().text,
                  fontFamily: activeSansFont(),
                  fontSize: uiFs(11),
                  fontWeight: 600,
                }}
              >
                {targetHint() ?? ""}
              </Text>
            </View>
          </If>
        </View>
      </Overlay>
    </If>
  );
}
