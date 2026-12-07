import { Animated, Easing, Image, View, createAnimatedValue, effect } from "nsh";
import type { ImageAsset, ViewStyle } from "nsh";

// Authentic OwlCommander Solar SVG icon assets copied verbatim from `app-nsh/assets/icons/`
import owlLogo from "../assets/icons/owl-logo.svg";
import back from "../assets/icons/tb-back.svg";
import forward from "../assets/icons/tb-forward.svg";
import up from "../assets/icons/tb-up.svg";
import refresh from "../assets/icons/tb-refresh.svg";
import search from "../assets/icons/tb-search.svg";
import filter from "../assets/icons/tb-filter.svg";
import sort from "../assets/icons/tb-sort.svg";
import newFolder from "../assets/icons/tb-new-folder.svg";
import copy from "../assets/icons/tb-copy.svg";
import cut from "../assets/icons/tb-cut.svg";
import paste from "../assets/icons/tb-paste.svg";
import rename from "../assets/icons/tb-rename.svg";
import trash from "../assets/icons/tb-trash.svg";
import del from "../assets/icons/tb-delete.svg";
import remote from "../assets/icons/tb-remote.svg";
import server from "../assets/icons/tb-server.svg";
import hdd from "../assets/icons/tb-hdd.svg";
import home from "../assets/icons/tb-home.svg";
import monitor from "../assets/icons/tb-monitor.svg";
import settings from "../assets/icons/tb-settings.svg";
import sun from "../assets/icons/tb-sun.svg";
import palette from "../assets/icons/tb-palette.svg";
import folderFill from "../assets/icons/tb-folder-fill.svg";
import folder from "../assets/icons/tb-folder.svg";
import fileText from "../assets/icons/tb-file-text.svg";
import image from "../assets/icons/tb-image.svg";
import music from "../assets/icons/tb-music.svg";
import check from "../assets/icons/tb-check.svg";
import close from "../assets/icons/tb-close.svg";
import plus from "../assets/icons/tb-plus.svg";
import chevronRight from "../assets/icons/tb-chevron-right.svg";
import chevronLeft from "../assets/icons/tb-chevron-left.svg";
import chevronDown from "../assets/icons/tb-chevron-down.svg";
import more from "../assets/icons/tb-more.svg";
import info from "../assets/icons/tb-info.svg";
import download from "../assets/icons/tb-download.svg";
import scan from "../assets/icons/tb-scan.svg";
import alert from "../assets/icons/tb-alert.svg";
import checksum from "../assets/icons/tb-checksum.svg";
import sync from "../assets/icons/tb-sync.svg";
import zip from "../assets/icons/tb-zip.svg";
import extract from "../assets/icons/tb-extract.svg";
import open from "../assets/icons/tb-open.svg";
import bulk from "../assets/icons/tb-bulk.svg";
import layout from "../assets/icons/tb-layout.svg";
import grid from "../assets/icons/tb-grid.svg";
import list from "../assets/icons/list.svg";
import splitRight from "../assets/icons/tb-split-right.svg";
import splitFile from "../assets/icons/tb-split-file.svg";
import sliders from "../assets/icons/tb-sliders.svg";
import eye from "../assets/icons/tb-eye.svg";
import eyeOff from "../assets/icons/tb-eye-off.svg";
import quickLook from "../assets/icons/tb-quick-look.svg";
import mediaPlay from "../assets/icons/media-play.svg";
import mediaPause from "../assets/icons/media-pause.svg";
import mediaPrev from "../assets/icons/media-prev.svg";
import mediaNext from "../assets/icons/media-next.svg";
import mediaRewind from "../assets/icons/media-rewind.svg";
import mediaForward from "../assets/icons/media-forward.svg";
import mediaVolume from "../assets/icons/media-volume.svg";
import mediaMute from "../assets/icons/media-mute.svg";
import mediaFullscreen from "../assets/icons/media-fullscreen.svg";
import mediaExitFullscreen from "../assets/icons/media-exit-fullscreen.svg";
import mediaPlaylist from "../assets/icons/media-playlist.svg";
import mediaRepeat from "../assets/icons/media-repeat.svg";
import mediaRepeatOne from "../assets/icons/media-repeat-one.svg";
import mediaShuffle from "../assets/icons/media-shuffle.svg";

/**
 * Every icon maps directly to an official OwlCommander SVG asset in `assets/icons/`
 * (copied verbatim from `app-nsh/assets/icons/` — zero hand-drawn custom SVGs).
 */
export const ICONS = {
  owlLogo,
  back,
  forward,
  up,
  refresh,
  search,
  filter,
  sort,
  newFolder,
  copy,
  cut,
  paste,
  rename,
  trash,
  del,
  remote,
  server,
  hdd,
  home,
  monitor,
  settings,
  sun,
  palette,
  folderFill,
  folder,
  fileText,
  image,
  music,
  check,
  close,
  plus,
  chevronRight,
  chevronLeft,
  chevronDown,
  more,
  info,
  download,
  scan,
  alert,
  checksum,
  sync,
  zip,
  extract,
  open,
  bulk,
  layout,
  grid,
  list,
  splitRight,
  splitFile,
  sliders,
  eye,
  eyeOff,
  quickLook,
  mediaPlay,
  mediaPause,
  mediaPrev,
  mediaNext,
  mediaRewind,
  mediaForward,
  mediaVolume,
  mediaMute,
  mediaFullscreen,
  mediaExitFullscreen,
  mediaPlaylist,
  mediaRepeat,
  mediaRepeatOne,
  mediaShuffle,
  // Semantic mobile aliases backed strictly by official OwlCommander SVG assets
  usb: hdd,
  sd: server,
  qr: scan,
  share: open,
  eject: extract,
  video: quickLook,
  apk: bulk,
  phone: home,
  fold: splitRight,
  transfer: sync,
  pause: mediaPause,
  play: mediaPlay,
  moon: sun,
  flash: sun,
} satisfies Record<string, ImageAsset>;

export type IconName = keyof typeof ICONS;

export function SvgIcon(props: {
  name: IconName;
  size?: number;
  color: string;
  style?: ViewStyle;
  testID?: string;
}) {
  // Match desktop `app-nsh/src/icons.tsx` rasterization discipline (clean integer px sizing).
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
 * Smooth continuous 360° native Animated rotation wrapper for refresh / update icons.
 * Resets cleanly to 0° when `spinning()` becomes false.
 */
export function SpinningIcon(props: {
  name: IconName;
  spinning: () => boolean;
  size?: number;
  color: string;
  testID?: string;
}) {
  const rot = createAnimatedValue(0);

  effect(() => {
    if (!props.spinning()) {
      rot.stop().catch(() => {});
      rot.set(0);
      return;
    }
    rot.set(0);
    const loop = Animated.loop(
      Animated.timing(rot, {
        toValue: 360,
        duration: 850,
        easing: Easing.linear,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      rot.set(0);
    };
  });

  const s = () => Math.round(props.size ?? 16);
  return (
    <View
      testID={props.testID}
      style={{
        width: s(),
        height: s(),
        alignItems: "center",
        justifyContent: "center",
        transform: [{ rotate: rot }],
      }}
    >
      <SvgIcon name={props.name} size={s()} color={props.color} />
    </View>
  );
}
