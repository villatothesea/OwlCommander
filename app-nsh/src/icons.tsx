import { Image, View } from "nsh";
import type { ImageAsset, JSX, ViewStyle } from "nsh";
import {
  folderIconStyle,
  requestShellIcons,
  shellIconBucket,
  shellIconKey,
  resolveShellIconUri,
  shellIconsCache,
} from "./state";
import { mixHex, type OwlTokens } from "./theme";
import { isRemoteUrl } from "./mockFs";

import owlLogo from "../assets/icons/owl-logo.svg";
import owlBody from "../assets/icons/owl-body.svg";
import owlEyes from "../assets/icons/owl-eyes.svg";
import owlPupils from "../assets/icons/owl-pupils.svg";
import owlBeak from "../assets/icons/owl-beak.svg";
import owlWingL from "../assets/icons/owl-wing-l.svg";
import owlWingR from "../assets/icons/owl-wing-r.svg";
import owlLidL from "../assets/icons/owl-lid-l.svg";
import owlLidR from "../assets/icons/owl-lid-r.svg";
import owlBrowL from "../assets/icons/owl-brow-l.svg";
import owlBrowR from "../assets/icons/owl-brow-r.svg";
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
} from "./owlCompanion";

import back from "../assets/icons/tb-back.svg";
import forward from "../assets/icons/tb-forward.svg";
import up from "../assets/icons/tb-up.svg";
import refresh from "../assets/icons/tb-refresh.svg";
import search from "../assets/icons/tb-search.svg";
import filter from "../assets/icons/tb-filter.svg";
import sort from "../assets/icons/tb-sort.svg";
import grid from "../assets/icons/tb-grid.svg";
import list from "../assets/icons/list.svg";
import panelLeft from "../assets/icons/tb-panel-left.svg";
import panelRight from "../assets/icons/tb-panel-right.svg";
import panelBottom from "../assets/icons/tb-panel-bottom.svg";
import layoutEqualize from "../assets/icons/layout-equalize.svg";
import newFolder from "../assets/icons/tb-new-folder.svg";
import newFile from "../assets/icons/tb-new-file.svg";
import copy from "../assets/icons/tb-copy.svg";
import cut from "../assets/icons/tb-cut.svg";
import paste from "../assets/icons/tb-paste.svg";
import rename from "../assets/icons/tb-rename.svg";
import trash from "../assets/icons/tb-trash.svg";
import del from "../assets/icons/tb-delete.svg";
import recycleBin from "../assets/icons/tb-recycle-bin.svg";
import remote from "../assets/icons/tb-remote.svg";
import server from "../assets/icons/tb-server.svg";
import hdd from "../assets/icons/tb-hdd.svg";
import home from "../assets/icons/tb-home.svg";
import monitor from "../assets/icons/tb-monitor.svg";
import settings from "../assets/icons/tb-settings.svg";
import keymap from "../assets/icons/tb-keymap.svg";
import palette from "../assets/icons/tb-palette.svg";
import sun from "../assets/icons/tb-sun.svg";
import pin from "../assets/icons/tb-pin.svg";
import eye from "../assets/icons/tb-eye.svg";
import eyeOff from "../assets/icons/tb-eye-off.svg";
import quickLook from "../assets/icons/tb-quick-look.svg";
import folderFill from "../assets/icons/tb-folder-fill.svg";
import folder from "../assets/icons/tb-folder.svg";
import fileText from "../assets/icons/tb-file-text.svg";
import image from "../assets/icons/tb-image.svg";
import music from "../assets/icons/tb-music.svg";
import extract from "../assets/icons/tb-extract.svg";
import check from "../assets/icons/tb-check.svg";
import close from "../assets/icons/tb-close.svg";
import plus from "../assets/icons/tb-plus.svg";
import plusBare from "../assets/icons/tb-plus-bare.svg";
import chevronDown from "../assets/icons/tb-chevron-down.svg";
import chevronRight from "../assets/icons/tb-chevron-right.svg";
import chevronLeft from "../assets/icons/tb-chevron-left.svg";
import more from "../assets/icons/tb-more.svg";
import info from "../assets/icons/tb-info.svg";
import layout from "../assets/icons/tb-layout.svg";
import download from "../assets/icons/tb-download.svg";
import copyPath from "../assets/icons/tb-copy-path.svg";
import open from "../assets/icons/tb-open.svg";
import terminal from "../assets/icons/terminal.svg";
import folderTree from "../assets/icons/folder-tree.svg";
import help from "../assets/icons/circle-question-mark.svg";
import scan from "../assets/icons/tb-scan.svg";
import sliders from "../assets/icons/tb-sliders.svg";
import alert from "../assets/icons/tb-alert.svg";
import emptyRecycle from "../assets/icons/tb-empty-recycle.svg";
import undo from "../assets/icons/tb-undo.svg";
import redo from "../assets/icons/tb-redo.svg";
import symlink from "../assets/icons/tb-symlink.svg";
import checksum from "../assets/icons/tb-checksum.svg";
import compare from "../assets/icons/tb-compare.svg";
import sync from "../assets/icons/tb-sync.svg";
import splitFile from "../assets/icons/tb-split-file.svg";
import editFile from "../assets/icons/tb-edit-file.svg";
import bulk from "../assets/icons/tb-bulk.svg";
import zip from "../assets/icons/tb-zip.svg";
import splitLeft from "../assets/icons/tb-split-left.svg";
import splitRight from "../assets/icons/tb-split-right.svg";
import splitUp from "../assets/icons/tb-split-up.svg";
import splitDown from "../assets/icons/tb-split-down.svg";
import paneAdd from "../assets/icons/tb-pane-add.svg";
import paneClose from "../assets/icons/tb-pane-close.svg";
import winMinimize from "../assets/icons/tb-win-minimize.svg";
import winMaximize from "../assets/icons/tb-win-maximize.svg";
import winRestore from "../assets/icons/tb-win-restore.svg";
import winClose from "../assets/icons/tb-win-close.svg";

export const ICONS = {
  owlLogo,
  back,
  forward,
  up,
  refresh,
  search,
  filter,
  sort,
  grid,
  list,
  panelLeft,
  panelRight,
  panelBottom,
  layoutEqualize,
  newFolder,
  newFile,
  copy,
  cut,
  paste,
  rename,
  trash,
  del,
  recycleBin,
  remote,
  server,
  hdd,
  home,
  monitor,
  settings,
  keymap,
  palette,
  sun,
  pin,
  eye,
  eyeOff,
  quickLook,
  folderFill,
  folder,
  fileText,
  image,
  music,
  extract,
  check,
  close,
  plus,
  plusBare,
  chevronDown,
  chevronRight,
  chevronLeft,
  more,
  info,
  layout,
  download,
  copyPath,
  open,
  terminal,
  folderTree,
  help,
  scan,
  sliders,
  alert,
  emptyRecycle,
  undo,
  redo,
  symlink,
  checksum,
  compare,
  sync,
  splitFile,
  editFile,
  bulk,
  zip,
  splitLeft,
  splitRight,
  splitUp,
  splitDown,
  paneAdd,
  paneClose,
  winMinimize,
  winMaximize,
  winRestore,
  winClose,
} satisfies Record<string, ImageAsset>;

export type IconName = keyof typeof ICONS;

export function SvgIcon(props: {
  name: IconName;
  size?: number;
  color: string;
  style?: ViewStyle;
  testID?: string;
}) {
  // NSH rasterizes vectors at a sqrt(2) bucket >= ceil(box * scale)
  // (... 11, 16, 23, 32 ...): 16 px is exact at 100 % / 200 %, while
  // 14-15 px render at 16 and get downscaled (blurry). See decision 0064 §5.
  const s = () => Math.round(props.size ?? 16);
  return (
    <Image
      testID={props.testID}
      src={ICONS[props.name]}
      style={[
        {
          width: s(),
          height: s(),
          tintColor: props.color,
          objectFit: "contain",
          flexShrink: 0,
        },
        props.style,
      ]}
    />
  );
}

/**
 * Native HiDPI Windows Explorer shell icon extracted via `IShellItemImageFactory`
 * (`64x64` / `128x128`) and `SHGetImageList(SHIL_JUMBO | SHIL_EXTRALARGE)` in
 * `owl-bridge`. Falls back cleanly to a monochrome Solar vector icon in headless
 * mock mode or while the first batch resolves.
 */
export function ShellIcon(props: {
  path: string;
  isDir: boolean;
  size?: number;
  fallbackIcon?: IconName;
  fallbackColor: string;
  /** Test id of the native image; the fallback glyph gets `<id>-fallback`. */
  testID?: string;
}) {
  const s = () => Math.round(props.size ?? 16);
  const bucket = () => shellIconBucket(s());
  const uri = () => {
    const key = shellIconKey(props.path, props.isDir, bucket());
    if (!shellIconsCache()[key] && props.path) {
      requestShellIcons([{ path: props.path, isDir: props.isDir, size: s() }]);
    }
    return resolveShellIconUri(props.path, props.isDir, bucket());
  };
  return (
    <If
      when={Boolean(uri())}
      else={
        <SvgIcon
          testID={props.testID ? `${props.testID}-fallback` : undefined}
          name={props.fallbackIcon ?? (props.isDir ? "folderFill" : "fileText")}
          size={s()}
          color={props.fallbackColor}
        />
      }
    >
      <Image
        testID={props.testID}
        src={uri()!}
        style={{
          width: s(),
          height: s(),
          objectFit: "contain",
          flexShrink: 0,
        }}
      />
    </If>
  );
}

export function entryAccentColor(
  extCategory: string,
  tokens: OwlTokens,
): string {
  switch (extCategory) {
    case "code":
    case "app":
    case "sys":
    case "link":
      return tokens.extCode;
    case "doc":
      return tokens.extDoc;
    case "sheet":
    case "script":
    case "image":
    case "disc":
      return tokens.extImage;
    case "slide":
    case "data":
      return tokens.extData;
    case "pdf":
    case "video":
      return tokens.extPdf;
    case "archive":
      return tokens.extArchive;
    case "audio":
    case "design":
    case "font":
      return tokens.extAudio;
    default:
      return tokens.extOther;
  }
}

function fallbackSolarIconForEntry(
  kind: "folder" | "file",
  extCategory: string,
  targetPath?: string,
): IconName {
  if (targetPath?.startsWith("trash://")) return "recycleBin";
  if (kind === "folder") {
    if (targetPath && isRemoteUrl(targetPath)) return "remote";
    if (targetPath?.startsWith("archive://")) return "zip";
    return folderIconStyle() === "outline" ? "folder" : "folderFill";
  }
  switch (extCategory) {
    case "image":
      return "image";
    case "audio":
      return "music";
    case "archive":
      return "zip";
    default:
      return "fileText";
  }
}

/** Native Windows Explorer shell icon for files & folders (with monochrome Solar fallback in mock mode). */
export function EntryIcon(props: {
  kind: "folder" | "file";
  extCategory: string;
  tag: string;
  targetPath?: string;
  fullPath?: string;
  size?: number;
  tokens: OwlTokens;
}) {
  const s = () => Math.round(props.size ?? 18);
  const queryPath = () =>
    props.fullPath ||
    props.targetPath ||
    (props.kind === "folder"
      ? "C:\\Windows"
      : `file.${(props.tag || "bin").toLowerCase()}`);
  const fallbackColor = () =>
    props.kind === "folder"
      ? props.tokens.folder
      : entryAccentColor(props.extCategory, props.tokens);
  const fallbackIcon = () =>
    fallbackSolarIconForEntry(props.kind, props.extCategory, props.targetPath);

  return (
    <View
      style={{
        width: s(),
        height: s(),
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <ShellIcon
        path={queryPath()}
        isDir={props.kind === "folder"}
        size={s()}
        fallbackIcon={fallbackIcon()}
        fallbackColor={fallbackColor()}
      />
    </View>
  );
}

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
