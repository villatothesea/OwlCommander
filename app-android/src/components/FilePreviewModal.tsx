import {
  AudioPlayer,
  Clipboard,
  Easing,
  Image,
  PanResponder,
  Scroll,
  Text,
  Video,
  View,
  createAnimatedValue,
  effect,
  safeArea,
  signal,
  type VideoRef,
} from "nsh";
import { TextView } from "nsh/base";
import { SvgIcon, type IconName } from "../icons";
import { renderPdfPageNative } from "../androidNativeBridge";
import { getArchiveMembers, resolveLocation } from "../mockData";
import { AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, VIDEO_EXTENSIONS } from "../searchEngine";
import {
  WAVEFORM_BAR_COUNT,
  computeFallbackWaveform,
  extractAudioWaveformEnvelope,
  isRealAndroidRuntime,
  readNativeTextPreview,
  readNativeZipMembers,
  uriToNativePath,
} from "../nativeBackend";
import {
  activePaneSide,
  addToMediaPlaylist,
  clearMediaPlaylist,
  conflictPolicy,
  cyclePlaylistRepeatMode,
  effectiveViewport,
  enterVideoFullscreen,
  exitVideoFullscreen,
  fsStore,
  getAllScannedMediaEntries,
  getMediaFoldersSummary,
  installApkEntry,
  invertMediaPlaylistSelection,
  isApkFileEntry,
  isMediaFileEntry,
  markInnerHorizontalTouch,
  mediaPlaylist,
  nativePrimaryRoot,
  openEntryWithSystemApp,
  peers,
  persistSettingsNow,
  playFromPlaylist,
  playNextInPlaylist,
  playPrevInPlaylist,
  playlistDrawerOpen,
  playlistPickerOpen,
  playlistRepeatMode,
  previewEntry,
  removeFromMediaPlaylist,
  removeManyFromMediaPlaylist,
  requestApkIcon,
  runOperation,
  sendToPeerModal,
  showToast,
  tokens,
  toggleVideoFullscreenOrientation,
  uiR,
  videoFullscreen,
  videoFullscreenOrientation,
  videoLongPressRate,
  volumes,
} from "../state";
import { FONT_MONO, formatBytes } from "../theme";
import type { ArchiveMemberEntry, FileEntry } from "../types";

type PreviewKind = "image" | "video" | "audio" | "pdf" | "text" | "archive" | "generic";

const IMAGE_EXTS = IMAGE_EXTENSIONS;
const VIDEO_EXTS = VIDEO_EXTENSIONS;
const AUDIO_EXTS = AUDIO_EXTENSIONS;
const ARCHIVE_EXTS = new Set(["zip", "7z", "tar", "gz", "tgz", "rar"]);
const TEXT_EXTS = new Set([
  "md",
  "txt",
  "json",
  "toml",
  "yaml",
  "yml",
  "xml",
  "csv",
  "log",
  "ts",
  "tsx",
  "js",
  "rs",
  "py",
  "sh",
  "cube",
  "ini",
]);

function detectPreviewKind(entry: FileEntry): PreviewKind {
  const ext = entry.ext.toLowerCase();
  if (entry.name.toLowerCase().endsWith(".tar.gz") || ARCHIVE_EXTS.has(ext)) return "archive";
  if (ext === "pdf") return "pdf";
  if (IMAGE_EXTS.has(ext) || entry.category === "photos") return "image";
  if (VIDEO_EXTS.has(ext) || entry.category === "videos") return "video";
  if (AUDIO_EXTS.has(ext) || entry.category === "audio") return "audio";
  if (TEXT_EXTS.has(ext) || Boolean(entry.previewText)) return "text";
  return "generic";
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function findSiblingsByKind(entry: FileEntry, targetKind: PreviewKind): FileEntry[] {
  const dirList = fsStore()[entry.parentUri] ?? [];
  const matches = dirList.filter((e) => e.kind === "file" && detectPreviewKind(e) === targetKind);
  if (matches.length === 0) return [entry];
  return matches.some((m) => m.uri === entry.uri) ? matches : [entry, ...matches];
}

function ImagePreviewStage(props: { entry: () => FileEntry; onNavigate: (next: FileEntry) => void }) {
  const zoomMode = signal<"fit" | "1x" | "2x">("fit");
  const stageWidth = signal<number>(340);
  const imageOffsetX = createAnimatedValue(0);
  const siblings = () => findSiblingsByKind(props.entry(), "image");
  const currentIdx = () => Math.max(0, siblings().findIndex((e) => e.uri === props.entry().uri));

  const glideFrom = (startX: number) => {
    imageOffsetX.stop().catch(() => {});
    imageOffsetX.set(startX);
    requestAnimationFrame(() => {
      void imageOffsetX.timing(0, { duration: 195, easing: Easing.out(Easing.cubic) });
    });
  };

  const goPrev = (animated = false) => {
    const list = siblings();
    if (list.length <= 1) return;
    const nextIdx = (currentIdx() - 1 + list.length) % list.length;
    zoomMode.set("fit");
    props.onNavigate(list[nextIdx]);
    if (animated) {
      glideFrom(-Math.min(130, Math.round(stageWidth() * 0.36)));
    }
  };

  const goNext = (animated = false) => {
    const list = siblings();
    if (list.length <= 1) return;
    const nextIdx = (currentIdx() + 1) % list.length;
    zoomMode.set("fit");
    props.onNavigate(list[nextIdx]);
    if (animated) {
      glideFrom(Math.min(130, Math.round(stageWidth() * 0.36)));
    }
  };

  const imageSwipeResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_evt, gs) => {
      const absX = Math.abs(gs.dx);
      const absY = Math.abs(gs.dy);
      return absX > 10 && absX > absY * 1.15;
    },
    onPanResponderGrant: () => {
      markInnerHorizontalTouch();
      imageOffsetX.stop().catch(() => {});
    },
    onPanResponderMove: (_evt, gs) => {
      markInnerHorizontalTouch();
      const factor = siblings().length > 1 ? 1 : 0.28;
      imageOffsetX.set(gs.dx * factor);
    },
    onPanResponderRelease: (_evt, gs) => {
      markInnerHorizontalTouch();
      const list = siblings();
      const w = Math.max(200, stageWidth());
      const threshold = Math.min(60, Math.max(40, w * 0.16));
      if (list.length > 1 && (gs.dx < -threshold || gs.vx < -0.35)) {
        goNext(true);
      } else if (list.length > 1 && (gs.dx > threshold || gs.vx > 0.35)) {
        goPrev(true);
      } else {
        void imageOffsetX.timing(0, { duration: 170, easing: Easing.out(Easing.cubic) });
      }
    },
    onPanResponderTerminate: () => {
      void imageOffsetX.timing(0, { duration: 170, easing: Easing.out(Easing.cubic) });
    },
  });

  const stageScale = () => (zoomMode() === "2x" ? 1.38 : zoomMode() === "1x" ? 1.12 : 1);

  return (
    <View testID="preview-image-viewer" style={{ gap: 10 }}>
      {/* Dark Immersive Image Stage with Horizontal Swipe Prev/Next */}
      <View
        testID="preview-image-stage"
        onLayout={(e) => {
          const w = Math.round(e.bounds.size.width);
          if (w > 80 && w !== stageWidth()) stageWidth.set(w);
        }}
        {...imageSwipeResponder.panHandlers}
        style={{
          height: 248,
          borderRadius: uiR(5),
          backgroundColor: "#0b0d12",
          borderWidth: 1,
          borderColor: "#252936",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          position: "relative",
        }}
      >
        <View
          style={{
            width: "100%",
            height: "100%",
            alignItems: "center",
            justifyContent: "center",
            transform: [{ translateX: imageOffsetX }],
          }}
        >
          <If
            when={Boolean(props.entry().mediaSrc)}
            else={
              <View
                style={{
                  width: Math.round(210 * stageScale()),
                  height: Math.round(146 * stageScale()),
                  borderRadius: uiR(5),
                  backgroundColor: "#161b26",
                  borderWidth: 1,
                  borderColor: "#2f384c",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  padding: 12,
                }}
              >
                <SvgIcon name="image" size={34} color="#60a5fa" />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: "#e2e8f0",
                    textAlign: "center",
                    numberOfLines: 1,
                  }}
                >
                  {props.entry().name}
                </Text>
                <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: "#94a3b8" }}>
                  {props.entry().imageMeta
                    ? `${props.entry().imageMeta!.width} × ${props.entry().imageMeta!.height}`
                    : props.entry().ext.toUpperCase()}
                </Text>
              </View>
            }
          >
            <Image
              src={props.entry().mediaSrc!}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                transform: [{ scale: zoomMode() === "2x" ? 2 : zoomMode() === "1x" ? 1.25 : 1 }],
              }}
            />
          </If>
        </View>

        {/* Zoom Badge Overlay */}
        <View
          style={{
            position: "absolute",
            top: 8,
            right: 8,
            paddingHorizontal: 7,
            paddingVertical: 3,
            borderRadius: uiR(4),
            backgroundColor: "#00000088",
          }}
        >
          <Text testID="preview-image-zoom-label" style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: "#e2e8f0" }}>
            {zoomMode() === "fit" ? "适应" : zoomMode()}
          </Text>
        </View>

        {/* Index Indicator */}
        <View
          style={{
            position: "absolute",
            top: 8,
            left: 8,
            paddingHorizontal: 7,
            paddingVertical: 3,
            borderRadius: uiR(4),
            backgroundColor: "#00000088",
          }}
        >
          <Text testID="preview-image-index" style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: "#cbd5e1" }}>
            {currentIdx() + 1} / {siblings().length}
          </Text>
        </View>
      </View>

      {/* Zoom & Prev/Next Controls */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flexDirection: "row", gap: 5 }}>
          {(
            [
              { id: "fit" as const, label: "适应" },
              { id: "1x" as const, label: "1x" },
              { id: "2x" as const, label: "2x" },
            ] as const
          ).map((z) => (
            <View
              testID={`preview-image-zoom-${z.id}`}
              onPress={() => zoomMode.set(z.id)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: uiR(5),
                backgroundColor: zoomMode() === z.id ? tokens().sel : tokens().surface,
                borderWidth: 1,
                borderColor: zoomMode() === z.id ? tokens().accent : tokens().border,
              }}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontFamily: z.id === "fit" ? undefined : FONT_MONO,
                  fontWeight: zoomMode() === z.id ? "600" : "500",
                  color: zoomMode() === z.id ? tokens().accent : tokens().muted,
                }}
              >
                {z.label}
              </Text>
            </View>
          ))}
        </View>

        <View style={{ flexDirection: "row", gap: 6 }}>
          <View
            testID="preview-image-prev"
            onPress={() => goPrev(true)}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: uiR(5),
              backgroundColor: tokens().surface,
              borderWidth: 1,
              borderColor: tokens().borderStrong,
              opacity: siblings().length > 1 ? 1 : 0.45,
            }}
          >
            <Text style={{ fontSize: 11.5, fontWeight: "600", color: tokens().text }}>上一张</Text>
          </View>
          <View
            testID="preview-image-next"
            onPress={() => goNext(true)}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: uiR(5),
              backgroundColor: tokens().surface,
              borderWidth: 1,
              borderColor: tokens().borderStrong,
              opacity: siblings().length > 1 ? 1 : 0.45,
            }}
          >
            <Text style={{ fontSize: 11.5, fontWeight: "600", color: tokens().text }}>下一张</Text>
          </View>
        </View>
      </View>

      {/* EXIF / Resolution Info */}
      <View
        style={{
          padding: 9,
          borderRadius: uiR(5),
          backgroundColor: tokens().surface,
          borderWidth: 1,
          borderColor: tokens().border,
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tokens().muted }}>
          {formatBytes(props.entry().size)}
        </Text>
        <If when={Boolean(props.entry().imageMeta)}>
          <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tokens().muted }}>
            {props.entry().imageMeta!.width}×{props.entry().imageMeta!.height}
          </Text>
        </If>
        <If when={Boolean(props.entry().imageMeta?.colorSpace)}>
          <Text style={{ fontSize: 11, color: tokens().faint }}>
            {props.entry().imageMeta!.colorSpace}
          </Text>
        </If>
        <If when={Boolean(props.entry().imageMeta?.camera)}>
          <Text style={{ fontSize: 11, color: tokens().faint }}>
            {props.entry().imageMeta!.camera}
          </Text>
        </If>
      </View>
    </View>
  );
}

function repeatIconForMode(mode: "list" | "one" | "shuffle"): IconName {
  if (mode === "one") return "mediaRepeatOne";
  if (mode === "shuffle") return "mediaShuffle";
  return "mediaRepeat";
}

function repeatLabelForMode(mode: "list" | "one" | "shuffle"): string {
  if (mode === "one") return "单曲循环";
  if (mode === "shuffle") return "随机播放";
  return "列表循环";
}

/**
 * Smooth follow-finger interactive scrub bar shared by Video (normal + fullscreen) and Audio players.
 * Supports tap-to-seek and press-drag with live thumb enlargement and jitter-free scrubbing.
 */
function MediaSeekBar(props: {
  testID: string;
  currentSec: () => number;
  durationSec: () => number;
  fillColor: () => string;
  trackColor: () => string;
  thumbColor: () => string;
  onScrubStart?: () => void;
  onScrubChange?: (sec: number) => void;
  onSeek: (sec: number) => void;
}) {
  const trackWidth = signal(240);
  const scrubbing = signal(false);
  const scrubSec = signal(0);
  let startX = 0;

  const secFromX = (x: number): number => {
    const w = Math.max(40, trackWidth());
    const dur = Math.max(1, props.durationSec());
    const ratio = Math.min(1, Math.max(0, x / w));
    return Math.round(ratio * dur);
  };

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (evt) => {
      markInnerHorizontalTouch();
      const w = Math.max(40, trackWidth());
      const dur = Math.max(1, props.durationSec());
      const fallbackX = (props.currentSec() / dur) * w;
      const locX = (evt as any)?.locationX;
      startX = typeof locX === "number" && Number.isFinite(locX) && locX >= 0 && locX <= w ? locX : fallbackX;
      const target = secFromX(startX);
      scrubbing.set(true);
      scrubSec.set(target);
      props.onScrubStart?.();
      props.onScrubChange?.(target);
    },
    onPanResponderMove: (_evt, gs) => {
      markInnerHorizontalTouch();
      const target = secFromX(startX + gs.dx);
      scrubSec.set(target);
      props.onScrubChange?.(target);
    },
    onPanResponderRelease: (_evt, gs) => {
      markInnerHorizontalTouch();
      const target = secFromX(startX + gs.dx);
      scrubbing.set(false);
      props.onSeek(target);
    },
    onPanResponderTerminate: () => {
      scrubbing.set(false);
    },
  });

  const activeSec = () => (scrubbing() ? scrubSec() : props.currentSec());
  const ratio = () => Math.min(1, Math.max(0, activeSec() / Math.max(1, props.durationSec())));
  const thumbSize = () => (scrubbing() ? 16 : 12);
  const thumbLeft = () => {
    const w = Math.max(40, trackWidth());
    const sz = thumbSize();
    return Math.max(0, Math.min(w - sz, Math.round(ratio() * w - sz / 2)));
  };

  return (
    <View
      testID={props.testID}
      onLayout={(e) => {
        const w = Math.round(e.bounds.size.width);
        if (w > 40 && w !== trackWidth()) trackWidth.set(w);
      }}
      {...responder.panHandlers}
      style={{
        flex: 1,
        height: 30,
        justifyContent: "center",
        position: "relative",
      }}
    >
      <View
        style={{
          height: scrubbing() ? 6 : 4,
          borderRadius: 3,
          backgroundColor: props.trackColor(),
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <View
          style={{
            height: "100%",
            width: `${Math.round(ratio() * 1000) / 10}%`,
            backgroundColor: props.fillColor(),
          }}
        />
      </View>
      <View
        testID={`${props.testID}-thumb`}
        style={{
          position: "absolute",
          left: thumbLeft(),
          top: Math.round((30 - thumbSize()) / 2),
          width: thumbSize(),
          height: thumbSize(),
          borderRadius: Math.round(thumbSize() / 2),
          backgroundColor: props.thumbColor(),
          borderWidth: 2,
          borderColor: "#ffffff",
          pointerEvents: "none",
        }}
      />
    </View>
  );
}

function MediaIconBtn(props: {
  testID: string;
  icon: IconName;
  accessibilityLabel: string;
  onPress: () => void;
  color: string;
  bg?: string;
  border?: string;
  size?: number;
  primary?: boolean;
  badgeCount?: number;
  disabled?: boolean;
}) {
  const iconSize = props.size ?? (props.primary ? 20 : 18);
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.disabled ? undefined : props.onPress}
      activeStyle={{ opacity: 0.72 }}
      style={{
        width: props.primary ? 50 : 40,
        height: props.primary ? 44 : 40,
        borderRadius: props.primary ? uiR(6) : uiR(5),
        backgroundColor: props.bg ?? "transparent",
        borderWidth: props.border ? 1 : 0,
        borderColor: props.border ?? "transparent",
        alignItems: "center",
        justifyContent: "center",
        opacity: props.disabled ? 0.42 : 1,
        position: "relative",
      }}
    >
      <SvgIcon name={props.icon} size={iconSize} color={props.color} />
      <If when={(props.badgeCount ?? 0) > 0}>
        <View
          style={{
            position: "absolute",
            top: 3,
            right: 3,
            minWidth: 14,
            height: 14,
            borderRadius: 7,
            backgroundColor: tokens().accent,
            paddingHorizontal: 3,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 9, fontFamily: FONT_MONO, fontWeight: "700", color: tokens().accentFg }}>
            {props.badgeCount}
          </Text>
        </View>
      </If>
    </View>
  );
}

function MediaPlaylistDrawer(props: { currentEntry: () => FileEntry }) {
  const tk = tokens;
  const pickerMode = signal<"files" | "folders">("files");
  const scannedMedia = () => getAllScannedMediaEntries();
  const mediaFolders = () => getMediaFoldersSummary();
  const inPlaylistSet = () => new Set(mediaPlaylist().map((it) => it.uri));
  const drawerMaxH = () => Math.max(540, Math.round(effectiveViewport().height * 0.78));
  const scrollMaxH = () => Math.max(380, drawerMaxH() - (playlistPickerOpen() ? 156 : 112));

  return (
    <If when={playlistDrawerOpen()}>
      <View
        testID="media-playlist-drawer"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "#00000099",
          justifyContent: "flex-end",
          zIndex: 320,
        }}
      >
        <View
          style={{ flex: 1 }}
          onPress={() => {
            playlistPickerOpen.set(false);
            playlistDrawerOpen.set(false);
          }}
        />
        <View
          style={{
            backgroundColor: tk().raised,
            borderTopLeftRadius: uiR(6),
            borderTopRightRadius: uiR(6),
            borderTopWidth: 1,
            borderColor: tk().borderStrong,
            padding: 14,
            gap: 10,
            maxHeight: drawerMaxH(),
          }}
        >
          {/* Drawer Header */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
              <SvgIcon name="mediaPlaylist" size={16} color={tk().accent} />
              <Text style={{ fontSize: 14, fontWeight: "700", color: tk().text }}>
                {playlistPickerOpen() ? `添加媒体 (${mediaPlaylist().length})` : `播放列表 (${mediaPlaylist().length})`}
              </Text>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <If when={!playlistPickerOpen()}>
                <View
                  testID="playlist-drawer-repeat"
                  role="button"
                  accessibilityLabel={repeatLabelForMode(playlistRepeatMode())}
                  onPress={() => cyclePlaylistRepeatMode()}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: uiR(5),
                    backgroundColor: tk().surface,
                    borderWidth: 1,
                    borderColor: tk().border,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <SvgIcon name={repeatIconForMode(playlistRepeatMode())} size={15} color={tk().accent} />
                </View>
                <View
                  testID="playlist-add-media-btn"
                  onPress={() => playlistPickerOpen.set(true)}
                  activeStyle={{ backgroundColor: tk().press }}
                  style={{
                    minHeight: 32,
                    paddingHorizontal: 9,
                    borderRadius: uiR(5),
                    backgroundColor: tk().accentSoft,
                    borderWidth: 1,
                    borderColor: tk().accentBorder,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().accent }}>+ 添加媒体</Text>
                </View>
                <If when={mediaPlaylist().length > 0}>
                  <View
                    testID="playlist-clear-btn"
                    onPress={() => clearMediaPlaylist()}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      minHeight: 32,
                      paddingHorizontal: 9,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().muted }}>清空</Text>
                  </View>
                </If>
              </If>
              <If when={playlistPickerOpen()}>
                <View
                  testID="playlist-picker-done"
                  onPress={() => playlistPickerOpen.set(false)}
                  style={{
                    minHeight: 32,
                    paddingHorizontal: 10,
                    borderRadius: uiR(5),
                    backgroundColor: tk().primaryBtn,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().primaryBtnFg }}>完成</Text>
                </View>
              </If>
              <View
                testID="playlist-drawer-close"
                role="button"
                accessibilityLabel="关闭播放列表"
                onPress={() => {
                  playlistPickerOpen.set(false);
                  playlistDrawerOpen.set(false);
                }}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: uiR(5),
                  backgroundColor: tk().surface,
                  borderWidth: 1,
                  borderColor: tk().border,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <SvgIcon name="close" size={14} color={tk().faint} />
              </View>
            </View>
          </View>

          {/* Picker View: Tall dual-mode (By File / By Folder) + Select All / Invert */}
          <If
            when={playlistPickerOpen()}
            else={
              <If
                when={mediaPlaylist().length > 0}
                else={
                  <View
                    testID="playlist-empty-state"
                    style={{
                      padding: 18,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().border,
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <Text style={{ fontSize: 12.5, color: tk().muted }}>播放列表为空</Text>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <If when={isMediaFileEntry(props.currentEntry()) !== null}>
                        <View
                          testID="playlist-add-current"
                          onPress={() => addToMediaPlaylist([props.currentEntry()], true)}
                          style={{
                            paddingHorizontal: 12,
                            paddingVertical: 7,
                            borderRadius: uiR(5),
                            backgroundColor: tk().primaryBtn,
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "600", color: tk().primaryBtnFg }}>
                            加入当前文件
                          </Text>
                        </View>
                      </If>
                      <View
                        onPress={() => playlistPickerOpen.set(true)}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 7,
                          borderRadius: uiR(5),
                          backgroundColor: tk().raised,
                          borderWidth: 1,
                          borderColor: tk().borderStrong,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>从本机添加</Text>
                      </View>
                    </View>
                  </View>
                }
              >
                <Scroll style={{ maxHeight: scrollMaxH() }}>
                  <View
                    style={{
                      borderRadius: uiR(5),
                      borderWidth: 1,
                      borderColor: tk().border,
                      backgroundColor: tk().surface,
                      overflow: "hidden",
                    }}
                  >
                    <Each of={mediaPlaylist()} key={(it) => it.uri}>
                      {(item, idx) => {
                        const isPlaying = () => item().uri === props.currentEntry().uri;
                        return (
                          <View
                            testID={`playlist-item-${item().name}`}
                            style={{
                              minHeight: 48,
                              paddingLeft: 10,
                              paddingRight: 6,
                              paddingVertical: 6,
                              borderTopWidth: idx() === 0 ? 0 : 1,
                              borderTopColor: tk().gridLine,
                              backgroundColor: isPlaying() ? tk().sel : "transparent",
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 8,
                            }}
                          >
                            <View
                              testID={`playlist-play-${item().name}`}
                              onPress={() => playFromPlaylist(item().uri)}
                              style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 9 }}
                            >
                              <SvgIcon
                                name={isPlaying() ? "mediaPlay" : item().mediaKind === "video" ? "video" : "music"}
                                size={16}
                                color={isPlaying() ? tk().accent : item().mediaKind === "video" ? tk().rose : tk().violet}
                              />
                              <View style={{ flex: 1, gap: 1 }}>
                                <Text
                                  style={{
                                    fontSize: 12.5,
                                    fontWeight: isPlaying() ? "700" : "500",
                                    color: isPlaying() ? tk().accent : tk().text,
                                    numberOfLines: 1,
                                  }}
                                >
                                  {item().name}
                                </Text>
                                <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tk().faint }}>
                                  {item().ext.toUpperCase()} · {formatBytes(item().size)}
                                </Text>
                              </View>
                            </View>
                            <View
                              testID={`playlist-remove-${item().name}`}
                              role="button"
                              accessibilityLabel={`从播放列表移除 ${item().name}`}
                              onPress={() => removeFromMediaPlaylist(item().uri)}
                              activeStyle={{ backgroundColor: tk().press }}
                              style={{
                                width: 36,
                                height: 36,
                                borderRadius: uiR(5),
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <SvgIcon name="close" size={14} color={tk().faint} />
                            </View>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </Scroll>
              </If>
            }
          >
            <View style={{ gap: 8 }}>
              {/* Picker Toolbar: By File / By Folder + Select All / Invert */}
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <View
                    testID="playlist-picker-mode-files"
                    onPress={() => pickerMode.set("files")}
                    activeStyle={{ opacity: 0.78 }}
                    style={{
                      minHeight: 30,
                      paddingHorizontal: 10,
                      borderRadius: uiR(5),
                      backgroundColor: pickerMode() === "files" ? tk().accentSoft : tk().surface,
                      borderWidth: 1,
                      borderColor: pickerMode() === "files" ? tk().accentBorder : tk().border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: pickerMode() === "files" ? "700" : "500",
                        color: pickerMode() === "files" ? tk().accent : tk().muted,
                      }}
                    >
                      按文件 ({scannedMedia().length})
                    </Text>
                  </View>
                  <View
                    testID="playlist-picker-mode-folders"
                    onPress={() => pickerMode.set("folders")}
                    activeStyle={{ opacity: 0.78 }}
                    style={{
                      minHeight: 30,
                      paddingHorizontal: 10,
                      borderRadius: uiR(5),
                      backgroundColor: pickerMode() === "folders" ? tk().accentSoft : tk().surface,
                      borderWidth: 1,
                      borderColor: pickerMode() === "folders" ? tk().accentBorder : tk().border,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: pickerMode() === "folders" ? "700" : "500",
                        color: pickerMode() === "folders" ? tk().accent : tk().muted,
                      }}
                    >
                      按目录 ({mediaFolders().length})
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <View
                    testID="playlist-picker-select-all"
                    onPress={() => addToMediaPlaylist(scannedMedia(), false)}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      minHeight: 30,
                      paddingHorizontal: 9,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().borderStrong,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().text }}>全选</Text>
                  </View>
                  <View
                    testID="playlist-picker-invert"
                    onPress={() => invertMediaPlaylistSelection(scannedMedia())}
                    activeStyle={{ backgroundColor: tk().press }}
                    style={{
                      minHeight: 30,
                      paddingHorizontal: 9,
                      borderRadius: uiR(5),
                      backgroundColor: tk().surface,
                      borderWidth: 1,
                      borderColor: tk().borderStrong,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: tk().text }}>反选</Text>
                  </View>
                </View>
              </View>

              <Scroll style={{ maxHeight: scrollMaxH() }}>
                <If
                  when={pickerMode() === "folders"}
                  else={
                    <View
                      testID="playlist-picker-list"
                      style={{
                        borderRadius: uiR(5),
                        borderWidth: 1,
                        borderColor: tk().border,
                        backgroundColor: tk().surface,
                        overflow: "hidden",
                      }}
                    >
                      <Each of={scannedMedia()} key={(e) => e.uri}>
                        {(media, idx) => {
                          const added = () => inPlaylistSet().has(media().uri);
                          const isVid = () => isMediaFileEntry(media()) === "video";
                          return (
                            <View
                              testID={`playlist-pick-${media().name}`}
                              onPress={() =>
                                added()
                                  ? removeFromMediaPlaylist(media().uri)
                                  : addToMediaPlaylist([media()], false)
                              }
                              activeStyle={{ backgroundColor: tk().press }}
                              style={{
                                minHeight: 46,
                                paddingHorizontal: 10,
                                paddingVertical: 6,
                                borderTopWidth: idx() === 0 ? 0 : 1,
                                borderTopColor: tk().gridLine,
                                backgroundColor: added() ? tk().sel : "transparent",
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 9,
                              }}
                            >
                              <View
                                style={{
                                  width: 22,
                                  height: 22,
                                  borderRadius: 11,
                                  backgroundColor: added() ? tk().accent : tk().raised,
                                  borderWidth: 1,
                                  borderColor: added() ? tk().accent : tk().borderStrong,
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <If when={added()}>
                                  <SvgIcon name="check" size={12} color={tk().accentFg} />
                                </If>
                              </View>
                              <SvgIcon
                                name={isVid() ? "video" : "music"}
                                size={15}
                                color={isVid() ? tk().rose : tk().violet}
                              />
                              <View style={{ flex: 1, gap: 1 }}>
                                <Text style={{ fontSize: 12.5, fontWeight: "500", color: tk().text, numberOfLines: 1 }}>
                                  {media().name}
                                </Text>
                                <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tk().faint }}>
                                  {media().ext.toUpperCase()} · {formatBytes(media().size)}
                                </Text>
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  }
                >
                  <View
                    testID="playlist-picker-folder-list"
                    style={{
                      borderRadius: uiR(5),
                      borderWidth: 1,
                      borderColor: tk().border,
                      backgroundColor: tk().surface,
                      overflow: "hidden",
                    }}
                  >
                    <Each of={mediaFolders()} key={(f) => f.dirUri}>
                      {(folder, idx) => {
                        const selectedCount = () =>
                          folder().items.filter((it) => inPlaylistSet().has(it.uri)).length;
                        const allAdded = () =>
                          folder().items.length > 0 && selectedCount() === folder().items.length;
                        const partialAdded = () =>
                          selectedCount() > 0 && selectedCount() < folder().items.length;
                        const summaryLabel = () => {
                          const parts: string[] = [];
                          if (folder().audioCount > 0) parts.push(`${folder().audioCount} 音频`);
                          if (folder().videoCount > 0) parts.push(`${folder().videoCount} 视频`);
                          return parts.join(" · ");
                        };
                        return (
                          <View
                            testID={`playlist-pick-folder-${folder().dirName}`}
                            onPress={() => {
                              if (allAdded()) {
                                removeManyFromMediaPlaylist(folder().items.map((it) => it.uri));
                              } else {
                                addToMediaPlaylist(folder().items, false);
                              }
                            }}
                            activeStyle={{ backgroundColor: tk().press }}
                            style={{
                              minHeight: 54,
                              paddingHorizontal: 10,
                              paddingVertical: 8,
                              borderTopWidth: idx() === 0 ? 0 : 1,
                              borderTopColor: tk().gridLine,
                              backgroundColor: allAdded() ? tk().sel : "transparent",
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 9,
                            }}
                          >
                            <View
                              style={{
                                width: 22,
                                height: 22,
                                borderRadius: 11,
                                backgroundColor: allAdded()
                                  ? tk().accent
                                  : partialAdded()
                                    ? tk().accentSoft
                                    : tk().raised,
                                borderWidth: 1,
                                borderColor: allAdded() || partialAdded() ? tk().accent : tk().borderStrong,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <If when={allAdded()}>
                                <SvgIcon name="check" size={12} color={tk().accentFg} />
                              </If>
                              <If when={partialAdded()}>
                                <View style={{ width: 8, height: 2, borderRadius: 1, backgroundColor: tk().accent }} />
                              </If>
                            </View>
                            <SvgIcon name="folderFill" size={18} color={tk().folder} />
                            <View style={{ flex: 1, gap: 2 }}>
                              <Text style={{ fontSize: 13, fontWeight: "600", color: tk().text, numberOfLines: 1 }}>
                                {folder().dirName}
                              </Text>
                              <Text style={{ fontSize: 10.5, color: tk().faint, numberOfLines: 1 }}>
                                {folder().parentPath}
                              </Text>
                            </View>
                            <View
                              style={{
                                paddingHorizontal: 7,
                                paddingVertical: 3,
                                borderRadius: uiR(4),
                                backgroundColor: allAdded() ? tk().accentSoft : tk().raised,
                                borderWidth: 1,
                                borderColor: allAdded() ? tk().accentBorder : tk().border,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 10.5,
                                  fontFamily: FONT_MONO,
                                  fontWeight: "600",
                                  color: allAdded() ? tk().accent : tk().muted,
                                }}
                              >
                                {summaryLabel()}
                              </Text>
                            </View>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </If>
              </Scroll>
            </View>
          </If>
        </View>
      </View>
    </If>
  );
}

function VideoPreviewStage(props: { entry: () => FileEntry }) {
  const insets = safeArea;
  const playing = signal(false);
  const currentSec = signal(0);
  const loadedDuration = signal<number | null>(null);
  const rate = signal<1 | 1.5 | 2>(1);
  const muted = signal(false);
  const controlsVisible = signal(true);
  const boostActive = signal(false);
  const gestureSeeking = signal(false);
  const gestureDeltaSec = signal(0);
  const gestureTargetSec = signal(0);
  const barScrubbing = signal(false);
  const barScrubSec = signal(0);
  const canvasWidth = signal(340);
  let videoRef: VideoRef | null = null;
  let seekStartSec = 0;
  let didDragSeek = false;
  let lastTapAt = 0;
  let singleTapTimer: ReturnType<typeof setTimeout> | null = null;
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let wasPausedBeforeBoost = false;
  let boostTriggeredInGesture = false;

  const duration = () => loadedDuration() ?? props.entry().durationSec ?? 180;
  const effectiveRate = () => (boostActive() ? videoLongPressRate() : rate());
  const displaySec = () =>
    barScrubbing() ? barScrubSec() : gestureSeeking() ? gestureTargetSec() : currentSec();

  const cancelLongPressTimer = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  };

  const endLongPressBoost = () => {
    cancelLongPressTimer();
    if (boostActive()) {
      boostActive.set(false);
    }
    if (wasPausedBeforeBoost) {
      wasPausedBeforeBoost = false;
      playing.set(false);
    }
    boostTriggeredInGesture = false;
  };

  effect(() => {
    // Reset position ONLY when switching file (never reads videoFullscreen so fullscreen toggle is zero-interruption)
    props.entry().uri;
    cancelLongPressTimer();
    boostActive.set(false);
    wasPausedBeforeBoost = false;
    boostTriggeredInGesture = false;
    currentSec.set(0);
    loadedDuration.set(null);
    playing.set(false);
    gestureSeeking.set(false);
    barScrubbing.set(false);
    controlsVisible.set(true);
    return () => {
      cancelLongPressTimer();
      boostActive.set(false);
      wasPausedBeforeBoost = false;
      boostTriggeredInGesture = false;
      if (singleTapTimer) {
        clearTimeout(singleTapTimer);
        singleTapTimer = null;
      }
    };
  });

  const handleTrackEnd = () => {
    endLongPressBoost();
    const next = playNextInPlaylist(true);
    if (next && next.uri === props.entry().uri) {
      seekTo(0);
      playing.set(true);
    } else if (!next) {
      playing.set(false);
    }
  };

  effect(() => {
    if (!playing() || props.entry().mediaSrc) return;
    const handle = setInterval(() => {
      if (barScrubbing() || gestureSeeking()) return;
      const next = currentSec() + effectiveRate();
      if (next >= duration()) {
        currentSec.set(duration());
        handleTrackEnd();
      } else {
        currentSec.set(next);
      }
    }, 1000);
    return () => clearInterval(handle);
  });

  const seekTo = (nextSec: number) => {
    const clamped = Math.min(duration(), Math.max(0, Math.round(nextSec)));
    currentSec.set(clamped);
    try {
      videoRef?.seek(clamped);
    } catch {}
  };

  const seekBy = (delta: number) => {
    seekTo(currentSec() + delta);
  };

  const cycleRate = () => {
    const r = rate();
    rate.set(r === 1 ? 1.5 : r === 1.5 ? 2 : 1);
  };

  // Restore default orientation whenever VideoPreviewStage unmounts while fullscreen
  effect(() => {
    return () => {
      exitVideoFullscreen();
    };
  });

  const toggleFullscreen = () => {
    if (videoFullscreen()) {
      exitVideoFullscreen();
    } else {
      enterVideoFullscreen("landscape");
    }
    controlsVisible.set(true);
  };

  const computeSwipeSeek = (dx: number) => {
    const dur = Math.max(1, duration());
    const w = Math.max(220, canvasWidth());
    const seekSpan = Math.min(Math.max(dur * 0.45, 60), 180);
    const rawDelta = Math.round((dx / w) * seekSpan);
    const target = Math.min(dur, Math.max(0, seekStartSec + rawDelta));
    return { target, delta: target - seekStartSec };
  };

  const videoGestureResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_evt, gs) => {
      const absX = Math.abs(gs.dx);
      const absY = Math.abs(gs.dy);
      return absX > 8 && absX > absY * 1.1;
    },
    onPanResponderGrant: () => {
      markInnerHorizontalTouch();
      seekStartSec = currentSec();
      didDragSeek = false;
      boostTriggeredInGesture = false;
      cancelLongPressTimer();
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        if (didDragSeek || gestureSeeking()) return;
        boostTriggeredInGesture = true;
        if (singleTapTimer) {
          clearTimeout(singleTapTimer);
          singleTapTimer = null;
        }
        wasPausedBeforeBoost = !playing();
        boostActive.set(true);
        if (!playing()) {
          playing.set(true);
        }
      }, 320);
    },
    onPanResponderMove: (_evt, gs) => {
      markInnerHorizontalTouch();
      const absX = Math.abs(gs.dx);
      const absY = Math.abs(gs.dy);
      if (absX > 10 || absY > 10) {
        cancelLongPressTimer();
      }
      if (boostActive() || boostTriggeredInGesture) {
        return;
      }
      if (absX > 12 && absX > absY * 1.1) {
        didDragSeek = true;
        if (singleTapTimer) {
          clearTimeout(singleTapTimer);
          singleTapTimer = null;
        }
        const { target, delta } = computeSwipeSeek(gs.dx);
        gestureSeeking.set(true);
        gestureDeltaSec.set(delta);
        gestureTargetSec.set(target);
      }
    },
    onPanResponderRelease: (_evt, gs) => {
      markInnerHorizontalTouch();
      cancelLongPressTimer();
      if (boostActive() || boostTriggeredInGesture) {
        endLongPressBoost();
        return;
      }
      if (didDragSeek || gestureSeeking()) {
        const target = gestureTargetSec();
        gestureSeeking.set(false);
        didDragSeek = false;
        seekTo(target);
        return;
      }
      if (Math.abs(gs.dx) > 12 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.1) {
        const { target } = computeSwipeSeek(gs.dx);
        seekTo(target);
        return;
      }
      if (Math.abs(gs.dx) < 12 && Math.abs(gs.dy) < 12) {
        const now = Date.now();
        if (now - lastTapAt < 280) {
          if (singleTapTimer) {
            clearTimeout(singleTapTimer);
            singleTapTimer = null;
          }
          lastTapAt = 0;
          playing.set(!playing());
        } else {
          lastTapAt = now;
          singleTapTimer = setTimeout(() => {
            singleTapTimer = null;
            if (videoFullscreen()) {
              controlsVisible.set(!controlsVisible());
            } else {
              playing.set(!playing());
            }
          }, 220);
        }
      }
    },
    onPanResponderTerminate: () => {
      endLongPressBoost();
      gestureSeeking.set(false);
      didDragSeek = false;
    },
  });

  const isFull = () => videoFullscreen();

  const renderPlaybackControls = (overlay: boolean) => {
    const btnBg = overlay ? "#ffffff1a" : tokens().surface;
    const btnBorder = overlay ? "#ffffff2e" : tokens().border;
    const iconFg = overlay ? "#ffffff" : tokens().text;
    const mutedFg = overlay ? "#cbd5e1" : tokens().muted;
    return (
      <View style={{ gap: overlay ? 8 : 6 }}>
        {/* Follow-Finger MediaSeekBar */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            testID="preview-video-time"
            style={{ fontSize: 11, fontFamily: FONT_MONO, color: overlay ? "#e2e8f0" : tokens().muted }}
          >
            {formatDuration(displaySec())}
          </Text>
          <MediaSeekBar
            testID="preview-video-scrubber"
            currentSec={currentSec}
            durationSec={duration}
            fillColor={() => tokens().accent}
            trackColor={() => (overlay ? "#ffffff38" : tokens().borderStrong)}
            thumbColor={() => tokens().accent}
            onScrubStart={() => barScrubbing.set(true)}
            onScrubChange={(s) => barScrubSec.set(s)}
            onSeek={(s) => {
              barScrubbing.set(false);
              seekTo(s);
            }}
          />
          <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: overlay ? "#cbd5e1" : tokens().faint }}>
            {formatDuration(duration())}
          </Text>
        </View>

        {/* Primary Symmetrical Media Transport Row (Pure Icons) */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
          <MediaIconBtn
            testID="preview-video-prev"
            icon="mediaPrev"
            accessibilityLabel="上一个"
            onPress={() => playPrevInPlaylist()}
            color={iconFg}
            bg={btnBg}
            border={btnBorder}
          />
          <MediaIconBtn
            testID="preview-video-back10"
            icon="mediaRewind"
            accessibilityLabel="快退 10 秒"
            onPress={() => seekBy(-10)}
            color={iconFg}
            bg={btnBg}
            border={btnBorder}
          />
          <MediaIconBtn
            testID="preview-video-playpause"
            icon={playing() ? "mediaPause" : "mediaPlay"}
            accessibilityLabel={playing() ? "暂停" : "播放"}
            onPress={() => playing.set(!playing())}
            color={tokens().primaryBtnFg}
            bg={tokens().primaryBtn}
            primary
          />
          <MediaIconBtn
            testID="preview-video-fwd10"
            icon="mediaForward"
            accessibilityLabel="快进 10 秒"
            onPress={() => seekBy(10)}
            color={iconFg}
            bg={btnBg}
            border={btnBorder}
          />
          <MediaIconBtn
            testID="preview-video-next"
            icon="mediaNext"
            accessibilityLabel="下一个"
            onPress={() => playNextInPlaylist(false)}
            color={iconFg}
            bg={btnBg}
            border={btnBorder}
          />
        </View>

        {/* Secondary Utility Row (Repeat, Mute, Rate Digits, Playlist, Fullscreen) */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <MediaIconBtn
              testID="preview-video-repeat"
              icon={repeatIconForMode(playlistRepeatMode())}
              accessibilityLabel={repeatLabelForMode(playlistRepeatMode())}
              onPress={() => cyclePlaylistRepeatMode()}
              color={playlistRepeatMode() !== "list" ? tokens().accent : mutedFg}
              bg={playlistRepeatMode() !== "list" ? tokens().sel : btnBg}
              border={playlistRepeatMode() !== "list" ? tokens().accent : btnBorder}
              size={16}
            />
            <MediaIconBtn
              testID="preview-video-mute"
              icon={muted() ? "mediaMute" : "mediaVolume"}
              accessibilityLabel={muted() ? "取消静音" : "静音"}
              onPress={() => muted.set(!muted())}
              color={muted() ? tokens().danger : mutedFg}
              bg={muted() ? tokens().dangerSoft : btnBg}
              border={muted() ? tokens().dangerBorder : btnBorder}
              size={17}
            />
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
              testID="preview-video-rate"
              role="button"
              accessibilityLabel="切换倍速"
              onPress={cycleRate}
              activeStyle={{ opacity: 0.78 }}
              style={{
                minWidth: 44,
                height: 40,
                paddingHorizontal: 9,
                borderRadius: uiR(5),
                backgroundColor: rate() !== 1 ? tokens().sel : btnBg,
                borderWidth: 1,
                borderColor: rate() !== 1 ? tokens().accent : btnBorder,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontFamily: FONT_MONO,
                  fontWeight: "700",
                  color: rate() !== 1 ? tokens().accent : iconFg,
                }}
              >
                {rate().toFixed(1)}x
              </Text>
            </View>
            <MediaIconBtn
              testID="preview-video-playlist"
              icon="mediaPlaylist"
              accessibilityLabel="播放列表"
              onPress={() => {
                playlistPickerOpen.set(false);
                playlistDrawerOpen.set(true);
              }}
              color={mediaPlaylist().length > 0 ? tokens().accent : mutedFg}
              bg={btnBg}
              border={btnBorder}
              size={17}
              badgeCount={mediaPlaylist().length}
            />
            <MediaIconBtn
              testID="preview-video-fullscreen"
              icon={isFull() ? "mediaExitFullscreen" : "mediaFullscreen"}
              accessibilityLabel={isFull() ? "退出全屏" : "全屏"}
              onPress={toggleFullscreen}
              color={isFull() ? tokens().accent : mutedFg}
              bg={isFull() ? tokens().sel : btnBg}
              border={isFull() ? tokens().accent : btnBorder}
              size={17}
            />
          </View>
        </View>

        {/* Long-Press Fast-Forward Rate Selector (2x / 3x / 4x / 5x, default 3x) */}
        <View
          testID="preview-video-boost-bar"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            paddingTop: 2,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: "600", color: mutedFg }}>
            长按快放 · {videoLongPressRate()}x
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {([2, 3, 4, 5] as const).map((spd) => {
              const active = () => videoLongPressRate() === spd;
              return (
                <View
                  testID={`preview-video-boost-${spd}x`}
                  role="button"
                  accessibilityLabel={`长按 ${spd}x 快放`}
                  onPress={() => {
                    videoLongPressRate.set(spd);
                    persistSettingsNow().catch(() => {});
                  }}
                  activeStyle={{ opacity: 0.78 }}
                  style={{
                    minWidth: 42,
                    height: 30,
                    paddingHorizontal: 8,
                    borderRadius: uiR(5),
                    backgroundColor: active() ? tokens().sel : btnBg,
                    borderWidth: 1,
                    borderColor: active() ? tokens().accent : btnBorder,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontFamily: FONT_MONO,
                      fontWeight: "700",
                      color: active() ? tokens().accent : iconFg,
                    }}
                  >
                    {spd}x
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      </View>
    );
  };

  return (
    <View
      testID="preview-video-player"
      style={{
        gap: isFull() ? 0 : 10,
        flex: isFull() ? 1 : undefined,
        width: "100%",
        height: isFull() ? "100%" : undefined,
        backgroundColor: isFull() ? "#000000" : undefined,
      }}
    >
      {/* Video Playback Canvas (keeps single mounted <Video> at invariant child index 0 across normal & fullscreen) */}
      <View
        testID="preview-video-canvas"
        onLayout={(e) => {
          const w = Math.round(e.bounds.size.width);
          if (w > 80 && w !== canvasWidth()) canvasWidth.set(w);
        }}
        style={{
          flex: isFull() ? 1 : undefined,
          width: "100%",
          height: isFull() ? "100%" : 210,
          borderRadius: isFull() ? 0 : uiR(5),
          backgroundColor: isFull() ? "#000000" : "#090b10",
          borderWidth: isFull() ? 0 : 1,
          borderColor: "#252936",
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
        }}
      >
        {/* Invariant surface wrapper so <Video> NEVER remounts, detaches, or shifts index on fullscreen toggle */}
        <View testID="preview-video-surface" style={{ width: "100%", height: "100%" }}>
          <If
            when={Boolean(props.entry().mediaSrc)}
            else={
              <View
                style={{
                  flex: 1,
                  width: "100%",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                }}
              >
                <View
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: uiR(6),
                    backgroundColor: playing() ? "#ffffff22" : "#165dff",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <SvgIcon name={playing() ? "mediaPause" : "mediaPlay"} size={22} color="#ffffff" />
                </View>
                <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: "#94a3b8" }}>
                  {props.entry().resolutionLabel ?? `${props.entry().ext.toUpperCase()} · ${effectiveRate().toFixed(1)}x`}
                </Text>
              </View>
            }
          >
            <Video
              ref={(node) => {
                videoRef = node;
              }}
              src={props.entry().mediaSrc!}
              paused={!playing()}
              muted={muted()}
              rate={effectiveRate()}
              onLoad={(e) => {
                if (e.duration > 0) loadedDuration.set(Math.round(e.duration));
              }}
              onProgress={(e) => {
                if (!gestureSeeking() && !barScrubbing()) currentSec.set(Math.floor(e.currentTime));
              }}
              onEnd={handleTrackEnd}
              style={{ width: "100%", height: "100%" }}
            />
          </If>
        </View>

        {/* Transparent Gesture Layer: Long-Press Boost + Horizontal Swipe Seek + Tap/Double-Tap */}
        <View
          testID="preview-video-gesture-layer"
          {...videoGestureResponder.panHandlers}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "transparent",
          }}
        />

        {/* Non-interfering fullscreen overlay marker (mounted AFTER <Video> & gesture layer) */}
        <If when={isFull()}>
          <View
            testID="preview-video-fullscreen-overlay"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              pointerEvents: "none",
            }}
          />
        </If>

        {/* Top-Center Long-Press Fast-Forward HUD Pill */}
        <If when={boostActive()}>
          <View
            testID="preview-video-boost-hud"
            style={{
              position: "absolute",
              top: isFull() ? Math.max(58, insets().top + 54) : 12,
              paddingHorizontal: 14,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: "#000000cc",
              borderWidth: 1,
              borderColor: `${tokens().accent}99`,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              pointerEvents: "none",
            }}
          >
            <Text style={{ fontSize: 12.5, fontFamily: FONT_MONO, fontWeight: "700", color: "#ffffff" }}>
              {videoLongPressRate().toFixed(1)}x 快放中 ››
            </Text>
          </View>
        </If>

        {/* Centered Swipe Seek HUD */}
        <If when={gestureSeeking()}>
          <View
            testID="preview-video-seek-hud"
            style={{
              position: "absolute",
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: uiR(6),
              backgroundColor: "#000000cc",
              borderWidth: 1,
              borderColor: "#ffffff26",
              alignItems: "center",
              justifyContent: "center",
              gap: 2,
            }}
          >
            <Text style={{ fontSize: 14, fontFamily: FONT_MONO, fontWeight: "700", color: "#ffffff" }}>
              {gestureDeltaSec() >= 0 ? `+${gestureDeltaSec()}s` : `${gestureDeltaSec()}s`}
            </Text>
            <Text style={{ fontSize: 11.5, fontFamily: FONT_MONO, color: "#cbd5e1" }}>
              {formatDuration(gestureTargetSec())} / {formatDuration(duration())}
            </Text>
          </View>
        </If>

        {/* Fullscreen Mode Toggleable Top & Bottom Translucent Overlay Bars */}
        <If when={isFull() && controlsVisible()}>
          <View
            testID="preview-video-fullscreen-topbar"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              paddingTop: Math.max(12, insets().top + 6),
              paddingHorizontal: 14,
              paddingBottom: 10,
              backgroundColor: "#000000a6",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <Text style={{ flex: 1, fontSize: 13.5, fontWeight: "700", color: "#ffffff", numberOfLines: 1 }}>
              {props.entry().name}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <MediaIconBtn
                testID="preview-video-rotate"
                icon="sync"
                accessibilityLabel={videoFullscreenOrientation() === "landscape" ? "旋转为竖屏全屏" : "旋转为横屏全屏"}
                onPress={() => toggleVideoFullscreenOrientation()}
                color="#ffffff"
                bg="#ffffff24"
                border="#ffffff38"
                size={17}
              />
              <MediaIconBtn
                testID="preview-video-exit-fullscreen"
                icon="mediaExitFullscreen"
                accessibilityLabel="退出全屏"
                onPress={() => exitVideoFullscreen()}
                color="#ffffff"
                bg="#ffffff24"
                border="#ffffff38"
                size={18}
              />
            </View>
          </View>
        </If>

        <If when={isFull() && controlsVisible()}>
          <View
            testID="preview-video-fullscreen-bottombar"
            style={{
              position: "absolute",
              bottom: 0,
              left: 0,
              right: 0,
              paddingTop: 10,
              paddingHorizontal: 14,
              paddingBottom: Math.max(18, insets().bottom + 10),
              backgroundColor: "#000000b8",
            }}
          >
            {renderPlaybackControls(true)}
          </View>
        </If>
      </View>

      {/* Fixed-slot Normal Mode Controls (never alters preview-video-canvas child index 0) */}
      <View
        style={{
          width: "100%",
          height: isFull() ? 0 : undefined,
          overflow: isFull() ? "hidden" : "visible",
        }}
      >
        <If when={!isFull()}>{renderPlaybackControls(false)}</If>
      </View>
    </View>
  );
}

function AudioPreviewStage(props: { entry: () => FileEntry; onNavigate: (next: FileEntry) => void }) {
  const playing = signal(false);
  const currentSec = signal(0);
  const loadedDuration = signal<number | null>(null);
  const rate = signal<1 | 1.25 | 1.5 | 2>(1);
  const muted = signal(false);
  const barScrubbing = signal(false);
  const barScrubSec = signal(0);
  let nativePlayer: AudioPlayer | null = null;

  const duration = () => loadedDuration() ?? props.entry().durationSec ?? 210;
  const displaySec = () => (barScrubbing() ? barScrubSec() : currentSec());
  const pct = () => Math.min(100, Math.max(0, Math.round((displaySec() / Math.max(1, duration())) * 100)));

  const handleTrackEnd = () => {
    const next = playNextInPlaylist(true);
    if (next && next.uri === props.entry().uri) {
      seekAudio(0);
      if (nativePlayer) {
        nativePlayer.play().catch(() => playing.set(false));
      }
      playing.set(true);
    } else if (!next) {
      playing.set(false);
    }
  };

  effect(() => {
    const src = props.entry().mediaSrc;
    currentSec.set(0);
    loadedDuration.set(null);
    playing.set(false);
    barScrubbing.set(false);
    if (!src) {
      nativePlayer = null;
      return;
    }
    try {
      const player = new AudioPlayer(src, { rate: rate(), volume: muted() ? 0 : 1 });
      nativePlayer = player;
      const offLoad = player.on("load", (ev) => {
        if (Number.isFinite(ev.duration) && ev.duration > 0) {
          loadedDuration.set(Math.round(ev.duration));
        }
      });
      const offProg = player.on("progress", (ev) => {
        if (!barScrubbing()) currentSec.set(Math.floor(ev.currentTime));
      });
      const offEnd = player.on("end", handleTrackEnd);
      const offErr = player.on("error", () => {
        playing.set(false);
      });
      player.preload();
      return () => {
        offLoad();
        offProg();
        offEnd();
        offErr();
        try {
          player.dispose();
        } catch {}
        if (nativePlayer === player) nativePlayer = null;
      };
    } catch {
      nativePlayer = null;
      return;
    }
  });

  effect(() => {
    if (!playing() || props.entry().mediaSrc) return;
    const handle = setInterval(() => {
      if (barScrubbing()) return;
      const next = currentSec() + rate();
      if (next >= duration()) {
        currentSec.set(duration());
        handleTrackEnd();
      } else {
        currentSec.set(next);
      }
    }, 1000);
    return () => clearInterval(handle);
  });

  const togglePlay = () => {
    const next = !playing();
    playing.set(next);
    if (nativePlayer) {
      if (next) {
        nativePlayer.play().catch(() => playing.set(false));
      } else {
        try {
          nativePlayer.pause();
        } catch {}
      }
    }
  };

  const toggleMute = () => {
    const next = !muted();
    muted.set(next);
    if (nativePlayer) {
      try {
        nativePlayer.volume = next ? 0 : 1;
      } catch {}
    }
  };

  const seekAudio = (nextSec: number) => {
    const clamped = Math.min(duration(), Math.max(0, Math.round(nextSec)));
    currentSec.set(clamped);
    try {
      nativePlayer?.seek(clamped);
    } catch {}
  };

  const cycleRate = () => {
    const r = rate();
    const next: 1 | 1.25 | 1.5 | 2 = r === 1 ? 1.25 : r === 1.25 ? 1.5 : r === 1.5 ? 2 : 1;
    rate.set(next);
    if (nativePlayer) {
      try {
        nativePlayer.rate = next;
      } catch {}
    }
  };

  const waveformBars = signal<number[]>(
    computeFallbackWaveform(props.entry().name, props.entry().durationSec ?? 210, WAVEFORM_BAR_COUNT),
  );
  const waveWidth = signal(280);
  let waveStartX = 0;

  effect(() => {
    const entry = props.entry();
    const targetUri = entry.uri;
    const dur = entry.durationSec ?? 210;
    waveformBars.set(computeFallbackWaveform(entry.name, dur, WAVEFORM_BAR_COUNT));
    const nativePath = uriToNativePath(targetUri, volumes(), nativePrimaryRoot());
    let cancelled = false;
    extractAudioWaveformEnvelope(nativePath, entry.size, entry.name, dur, WAVEFORM_BAR_COUNT)
      .then((env) => {
        if (!cancelled && props.entry().uri === targetUri) {
          waveformBars.set(env);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  });

  const waveSecFromX = (x: number): number => {
    const w = Math.max(40, waveWidth());
    const dur = Math.max(1, duration());
    const ratio = Math.min(1, Math.max(0, x / w));
    return Math.round(ratio * dur);
  };

  const waveformResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (evt) => {
      markInnerHorizontalTouch();
      const w = Math.max(40, waveWidth());
      const dur = Math.max(1, duration());
      const fallbackX = (displaySec() / dur) * w;
      const locX = (evt as any)?.locationX;
      waveStartX = typeof locX === "number" && Number.isFinite(locX) && locX >= 0 && locX <= w ? locX : fallbackX;
      barScrubbing.set(true);
      barScrubSec.set(waveSecFromX(waveStartX));
    },
    onPanResponderMove: (_evt, gs) => {
      markInnerHorizontalTouch();
      barScrubSec.set(waveSecFromX(waveStartX + gs.dx));
    },
    onPanResponderRelease: (_evt, gs) => {
      markInnerHorizontalTouch();
      const target = waveSecFromX(waveStartX + gs.dx);
      barScrubbing.set(false);
      seekAudio(target);
    },
    onPanResponderTerminate: () => {
      barScrubbing.set(false);
    },
  });

  return (
    <View testID="preview-audio-player" style={{ gap: 11 }}>
      {/* Cover + Interactive 52-Bar Waveform Card */}
      <View
        style={{
          padding: 14,
          borderRadius: uiR(5),
          backgroundColor: tokens().surface,
          borderWidth: 1,
          borderColor: tokens().border,
          gap: 11,
          alignItems: "center",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, width: "100%" }}>
          <View
            style={{
              width: 52,
              height: 52,
              borderRadius: uiR(5),
              backgroundColor: tokens().violetSoft,
              borderWidth: 1,
              borderColor: tokens().border,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <SvgIcon name="music" size={25} color={tokens().violet} />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ fontSize: 13.5, fontWeight: "700", color: tokens().text, numberOfLines: 1 }}>
              {props.entry().name}
            </Text>
            <Text style={{ fontSize: 11.5, color: tokens().muted, numberOfLines: 1 }}>
              {props.entry().artist ?? `${props.entry().ext.toUpperCase()} · ${formatBytes(props.entry().size)}`}
            </Text>
          </View>
        </View>

        {/* Interactive Dense 52-Bar Loudness Waveform (bi-directionally synced with MediaSeekBar) */}
        <View
          testID="preview-audio-waveform"
          onLayout={(e) => {
            const w = Math.round(e.bounds.size.width);
            if (w > 40 && w !== waveWidth()) waveWidth.set(w);
          }}
          {...waveformResponder.panHandlers}
          style={{
            height: 48,
            width: "100%",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 2,
          }}
        >
          <Each of={waveformBars()} key={(_, i) => i}>
            {(amp, idx) => {
              const barPct = () => ((idx() + 0.5) / WAVEFORM_BAR_COUNT) * 100;
              const activeBar = () => barPct() <= pct();
              const barH = () => {
                const base = Math.round(7 + amp() * 35);
                if (playing() && activeBar()) {
                  return Math.min(44, base + (idx() % 3 === 0 ? 3 : 0));
                }
                return base;
              };
              return (
                <View
                  testID={`preview-audio-wf-${idx()}`}
                  style={{
                    width: 2.5,
                    height: barH(),
                    borderRadius: 1.5,
                    backgroundColor: activeBar() ? tokens().violet : tokens().borderStrong,
                    pointerEvents: "none",
                  }}
                />
              );
            }}
          </Each>
        </View>

        {/* Follow-Finger MediaSeekBar (shares displaySec with Waveform for 1:1 bi-directional scrub) */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, width: "100%" }}>
          <Text testID="preview-audio-time" style={{ fontSize: 11, fontFamily: FONT_MONO, color: tokens().muted }}>
            {formatDuration(displaySec())}
          </Text>
          <MediaSeekBar
            testID="preview-audio-scrubber"
            currentSec={displaySec}
            durationSec={duration}
            fillColor={() => tokens().violet}
            trackColor={() => tokens().borderStrong}
            thumbColor={() => tokens().violet}
            onScrubStart={() => barScrubbing.set(true)}
            onScrubChange={(s) => barScrubSec.set(s)}
            onSeek={(s) => {
              barScrubbing.set(false);
              seekAudio(s);
            }}
          />
          <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tokens().faint }}>
            {formatDuration(duration())}
          </Text>
        </View>

        {/* Symmetrical Primary Media Icon Transport */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", width: "100%", gap: 12 }}>
          <MediaIconBtn
            testID="preview-audio-repeat"
            icon={repeatIconForMode(playlistRepeatMode())}
            accessibilityLabel={repeatLabelForMode(playlistRepeatMode())}
            onPress={() => cyclePlaylistRepeatMode()}
            color={playlistRepeatMode() !== "list" ? tokens().accent : tokens().muted}
            bg={playlistRepeatMode() !== "list" ? tokens().sel : tokens().raised}
            border={playlistRepeatMode() !== "list" ? tokens().accent : tokens().border}
            size={16}
          />
          <MediaIconBtn
            testID="preview-audio-prev"
            icon="mediaPrev"
            accessibilityLabel="上一曲"
            onPress={() => playPrevInPlaylist()}
            color={tokens().text}
            bg={tokens().raised}
            border={tokens().border}
          />
          <MediaIconBtn
            testID="preview-audio-playpause"
            icon={playing() ? "mediaPause" : "mediaPlay"}
            accessibilityLabel={playing() ? "暂停" : "播放"}
            onPress={togglePlay}
            color={tokens().primaryBtnFg}
            bg={tokens().primaryBtn}
            primary
          />
          <MediaIconBtn
            testID="preview-audio-next"
            icon="mediaNext"
            accessibilityLabel="下一曲"
            onPress={() => playNextInPlaylist(false)}
            color={tokens().text}
            bg={tokens().raised}
            border={tokens().border}
          />
          <MediaIconBtn
            testID="preview-audio-playlist"
            icon="mediaPlaylist"
            accessibilityLabel="播放列表"
            onPress={() => {
              playlistPickerOpen.set(false);
              playlistDrawerOpen.set(true);
            }}
            color={mediaPlaylist().length > 0 ? tokens().accent : tokens().muted}
            bg={tokens().raised}
            border={tokens().border}
            size={17}
            badgeCount={mediaPlaylist().length}
          />
        </View>

        {/* Compact Secondary Controls (Rewind / Forward / Volume / Numeric Speed) */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", width: "100%", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <MediaIconBtn
              testID="preview-audio-back10"
              icon="mediaRewind"
              accessibilityLabel="快退 10 秒"
              onPress={() => seekAudio(currentSec() - 10)}
              color={tokens().muted}
              bg={tokens().raised}
              border={tokens().border}
              size={16}
            />
            <MediaIconBtn
              testID="preview-audio-fwd10"
              icon="mediaForward"
              accessibilityLabel="快进 10 秒"
              onPress={() => seekAudio(currentSec() + 10)}
              color={tokens().muted}
              bg={tokens().raised}
              border={tokens().border}
              size={16}
            />
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <MediaIconBtn
              testID="preview-audio-mute"
              icon={muted() ? "mediaMute" : "mediaVolume"}
              accessibilityLabel={muted() ? "取消静音" : "静音"}
              onPress={toggleMute}
              color={muted() ? tokens().danger : tokens().muted}
              bg={muted() ? tokens().dangerSoft : tokens().raised}
              border={muted() ? tokens().dangerBorder : tokens().border}
              size={17}
            />
            <View
              testID="preview-audio-rate"
              role="button"
              accessibilityLabel="切换倍速"
              onPress={cycleRate}
              activeStyle={{ opacity: 0.78 }}
              style={{
                minWidth: 44,
                height: 40,
                paddingHorizontal: 9,
                borderRadius: uiR(5),
                backgroundColor: rate() !== 1 ? tokens().sel : tokens().raised,
                borderWidth: 1,
                borderColor: rate() !== 1 ? tokens().accent : tokens().border,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontFamily: FONT_MONO,
                  fontWeight: "700",
                  color: rate() !== 1 ? tokens().accent : tokens().text,
                }}
              >
                {rate()}x
              </Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

function isAndroidMarkdownEntry(entry: FileEntry): boolean {
  const ext = (entry.ext ?? "").trim().replace(/^\./, "").toLowerCase();
  if (ext === "md" || ext === "markdown" || ext === "mdx") return true;
  return /\.(md|markdown|mdx)$/i.test(entry.name.trim());
}

function DocumentPreviewStage(props: { entry: () => FileEntry; kind: "pdf" | "text" }) {
  const monoMode = signal(true);
  const showLineNumbers = signal(true);
  const mdViewMode = signal<"rendered" | "source">("rendered");
  const fontSize = signal(12);
  const pageIdx = signal(0);
  const pdfZoom = signal<1 | 1.5 | 2>(1);
  const nativePdfPageCount = signal<number | null>(null);
  const nativePdfUri = signal<string | null>(null);
  const nativePdfLoading = signal(false);
  const nativePdfError = signal<string | null>(null);
  const loadedText = signal<string | null>(null);

  effect(() => {
    const item = props.entry();
    pageIdx.set(0);
    pdfZoom.set(1);
    nativePdfPageCount.set(null);
    nativePdfUri.set(null);
    nativePdfError.set(null);
    loadedText.set(null);
    if (props.kind !== "text" || item.previewText || !isRealAndroidRuntime()) return;
    const nativePath = uriToNativePath(item.uri, volumes(), nativePrimaryRoot());
    if (!nativePath) return;
    let active = true;
    readNativeTextPreview(nativePath)
      .then((txt) => {
        if (active) loadedText.set(txt);
      })
      .catch((err) => {
        if (active) loadedText.set(`读取文件失败：${err instanceof Error ? err.message : String(err)}`);
      });
    return () => {
      active = false;
    };
  });

  // Render real local PDF page via Android native PdfRenderer when available
  effect(() => {
    if (props.kind !== "pdf") return;
    const item = props.entry();
    const idx = pageIdx();
    const z = pdfZoom();
    if (item.pdfPages && item.pdfPages.length > 0) return;
    const nativePath = uriToNativePath(item.uri, volumes(), nativePrimaryRoot());
    if (!nativePath) return;
    let active = true;
    nativePdfLoading.set(true);
    nativePdfError.set(null);
    const maxW = Math.round(1080 * z);
    renderPdfPageNative(nativePath, idx, maxW)
      .then((res) => {
        if (!active) return;
        if (res.ok && res.uri) {
          nativePdfUri.set(res.uri);
          if (typeof res.pageCount === "number" && res.pageCount > 0) {
            nativePdfPageCount.set(res.pageCount);
          }
          nativePdfError.set(null);
        } else if (res.error && res.error !== "native_unavailable") {
          nativePdfError.set(res.error);
        }
      })
      .catch((err) => {
        if (active) nativePdfError.set(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) nativePdfLoading.set(false);
      });
    return () => {
      active = false;
    };
  });

  if (props.kind === "pdf") {
    const pages = () =>
      props.entry().pdfPages && props.entry().pdfPages!.length > 0
        ? props.entry().pdfPages!
        : [`${props.entry().name}\n\nPDF 文档（${formatBytes(props.entry().size)}）。`];
    const totalPages = () => nativePdfPageCount() ?? pages().length;
    const safeIdx = () => Math.min(pageIdx(), Math.max(0, totalPages() - 1));

    return (
      <View testID="preview-pdf-viewer" style={{ gap: 9 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <Text testID="preview-pdf-page-indicator" style={{ fontSize: 12, fontFamily: FONT_MONO, fontWeight: "600", color: tokens().muted }}>
            第 {safeIdx() + 1} / {totalPages()} 页
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            {([1, 1.5, 2] as const).map((z) => (
              <View
                testID={`preview-pdf-zoom-${z}x`}
                onPress={() => pdfZoom.set(z)}
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 4,
                  borderRadius: uiR(5),
                  backgroundColor: pdfZoom() === z ? tokens().sel : tokens().surface,
                  borderWidth: 1,
                  borderColor: pdfZoom() === z ? tokens().accent : tokens().border,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontFamily: FONT_MONO,
                    fontWeight: "600",
                    color: pdfZoom() === z ? tokens().accent : tokens().muted,
                  }}
                >
                  {z}x
                </Text>
              </View>
            ))}
            <View
              testID="preview-pdf-prev"
              onPress={() => pageIdx.set(Math.max(0, safeIdx() - 1))}
              style={{
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: uiR(5),
                backgroundColor: tokens().surface,
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                opacity: safeIdx() > 0 ? 1 : 0.45,
              }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: tokens().text }}>上一页</Text>
            </View>
            <View
              testID="preview-pdf-next"
              onPress={() => pageIdx.set(Math.min(totalPages() - 1, safeIdx() + 1))}
              style={{
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: uiR(5),
                backgroundColor: tokens().surface,
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                opacity: safeIdx() < totalPages() - 1 ? 1 : 0.45,
              }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: tokens().text }}>下一页</Text>
            </View>
          </View>
        </View>

        <Scroll
          style={{
            maxHeight: 360,
            borderRadius: uiR(5),
            backgroundColor: "#ffffff",
            borderWidth: 1,
            borderColor: tokens().borderStrong,
          }}
        >
          <If
            when={Boolean(nativePdfUri())}
            else={
              <View style={{ padding: 14, gap: 6 }}>
                <If when={nativePdfLoading()}>
                  <Text style={{ fontSize: 12, color: tokens().accent }}>
                    正在通过 Android 原生 PdfRenderer 渲染第 {safeIdx() + 1} 页…
                  </Text>
                </If>
                <If when={Boolean(nativePdfError())}>
                  <Text style={{ fontSize: 11.5, color: tokens().danger }}>
                    PDF 渲染失败：{nativePdfError()}
                  </Text>
                </If>
                <Text style={{ fontSize: 13, lineHeight: 20, color: "#111827" }}>
                  {pages()[Math.min(safeIdx(), pages().length - 1)]}
                </Text>
              </View>
            }
          >
            <View style={{ padding: 6, alignItems: "center", justifyContent: "center" }}>
              <Image
                testID="preview-pdf-page-image"
                src={nativePdfUri()!}
                style={{
                  width: `${Math.round(pdfZoom() * 100)}%`,
                  height: Math.round(340 * pdfZoom()),
                  objectFit: "contain",
                }}
              />
            </View>
          </If>
        </Scroll>
      </View>
    );
  }

  const rawText = () =>
    props.entry().previewText ??
    loadedText() ??
    (isRealAndroidRuntime() ? "正在读取文件内容…" : `${props.entry().name}\n（暂无文本预览内容）`);
  const lines = () => rawText().split(/\r?\n/);
  const isMd = () => isAndroidMarkdownEntry(props.entry());

  return (
    <View testID="preview-doc-viewer" style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <View style={{ flexDirection: "row", gap: 5 }}>
          <If when={isMd()}>
            <View
              testID="preview-md-mode-toggle"
              onPress={() => mdViewMode.set(mdViewMode() === "rendered" ? "source" : "rendered")}
              style={{
                paddingHorizontal: 9,
                paddingVertical: 4,
                borderRadius: uiR(5),
                backgroundColor: mdViewMode() === "rendered" ? tokens().sel : tokens().surface,
                borderWidth: 1,
                borderColor: mdViewMode() === "rendered" ? tokens().accent : tokens().border,
              }}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: mdViewMode() === "rendered" ? tokens().accent : tokens().muted,
                }}
              >
                {mdViewMode() === "rendered" ? "渲染" : "源码"}
              </Text>
            </View>
          </If>
          <View
            testID="preview-doc-mode"
            onPress={() => monoMode.set(!monoMode())}
            style={{
              paddingHorizontal: 9,
              paddingVertical: 4,
              borderRadius: uiR(5),
              backgroundColor: monoMode() ? tokens().sel : tokens().surface,
              borderWidth: 1,
              borderColor: monoMode() ? tokens().accent : tokens().border,
            }}
          >
            <Text style={{ fontSize: 11.5, fontWeight: "600", color: monoMode() ? tokens().accent : tokens().muted }}>
              {monoMode() ? "等宽模式" : "阅读模式"}
            </Text>
          </View>
          <View
            testID="preview-doc-linenos"
            onPress={() => showLineNumbers.set(!showLineNumbers())}
            style={{
              paddingHorizontal: 9,
              paddingVertical: 4,
              borderRadius: uiR(5),
              backgroundColor: showLineNumbers() ? tokens().sel : tokens().surface,
              borderWidth: 1,
              borderColor: showLineNumbers() ? tokens().accent : tokens().border,
            }}
          >
            <Text style={{ fontSize: 11.5, fontWeight: "600", color: showLineNumbers() ? tokens().accent : tokens().muted }}>
              行号
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View
            testID="preview-doc-font-dec"
            onPress={() => fontSize.set(Math.max(10, fontSize() - 1))}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: uiR(5),
              backgroundColor: tokens().surface,
              borderWidth: 1,
              borderColor: tokens().border,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().text }}>A-</Text>
          </View>
          <Text testID="preview-doc-font-size" style={{ fontSize: 11, fontFamily: FONT_MONO, color: tokens().faint }}>
            {fontSize()}
          </Text>
          <View
            testID="preview-doc-font-inc"
            onPress={() => fontSize.set(Math.min(18, fontSize() + 1))}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: uiR(5),
              backgroundColor: tokens().surface,
              borderWidth: 1,
              borderColor: tokens().border,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().text }}>A+</Text>
          </View>
        </View>
      </View>

      <Scroll
        style={{
          maxHeight: 280,
          borderRadius: uiR(5),
          backgroundColor: tokens().bg,
          borderWidth: 1,
          borderColor: tokens().border,
        }}
      >
        <If
          when={isMd() && mdViewMode() === "rendered"}
          else={
            <View style={{ padding: 10, gap: 2 }}>
              <Each of={lines()} key={(_, i) => i}>
                {(line, idx) => (
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <If when={showLineNumbers()}>
                      <Text
                        style={{
                          width: 24,
                          textAlign: "right",
                          fontSize: fontSize() - 1,
                          fontFamily: FONT_MONO,
                          color: tokens().faint,
                        }}
                      >
                        {idx() + 1}
                      </Text>
                    </If>
                    <Text
                      style={{
                        flex: 1,
                        fontSize: fontSize(),
                        fontFamily: monoMode() ? FONT_MONO : undefined,
                        color: tokens().text,
                        lineHeight: Math.round(fontSize() * 1.5),
                      }}
                    >
                      {line() || " "}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          }
        >
          <View testID="preview-md-rendered-body" style={{ padding: 12 }}>
            <TextView
              markdown={rawText()}
              selectable
              styles={{
                root: {
                  color: tokens().text,
                  fontSize: fontSize(),
                  lineHeight: Math.round(fontSize() * 1.55),
                },
                paragraph: {
                  color: tokens().text,
                  fontSize: fontSize(),
                  lineHeight: Math.round(fontSize() * 1.55),
                },
                heading: {
                  color: tokens().text,
                  fontWeight: "600",
                },
                blockquote: {
                  color: tokens().muted,
                  backgroundColor: tokens().surface,
                  borderLeftWidth: 3,
                  borderLeftColor: tokens().accent,
                  borderRadius: uiR(5),
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 6,
                  paddingBottom: 6,
                },
                code: {
                  fontFamily: FONT_MONO,
                  fontSize: Math.max(10, fontSize() - 1),
                  color: tokens().text,
                  backgroundColor: tokens().surface,
                },
                codeBlock: {
                  backgroundColor: tokens().surface,
                  borderWidth: 1,
                  borderColor: tokens().border,
                  borderRadius: uiR(5),
                },
                codeBlockCode: {
                  fontFamily: FONT_MONO,
                  fontSize: Math.max(10, fontSize() - 1),
                  color: tokens().text,
                },
                link: {
                  color: tokens().accent,
                  textDecorationLine: "underline",
                },
                table: {
                  borderColor: tokens().border,
                },
                tableHeaderCell: {
                  color: tokens().text,
                  fontWeight: "600",
                  borderColor: tokens().border,
                },
                tableCell: {
                  color: tokens().text,
                  borderColor: tokens().border,
                },
              }}
            />
          </View>
        </If>
      </Scroll>
    </View>
  );
}

function ArchiveBrowserStage(props: { entry: () => FileEntry; onExtractedClose: () => void }) {
  const selectedPaths = signal<string[]>([]);
  const inspectingMember = signal<ArchiveMemberEntry | null>(null);
  const nativeMembers = signal<ArchiveMemberEntry[] | null>(null);
  const nativeArchiveError = signal<string | null>(null);

  effect(() => {
    const item = props.entry();
    selectedPaths.set([]);
    inspectingMember.set(null);
    nativeMembers.set(null);
    nativeArchiveError.set(null);
    if (!isRealAndroidRuntime()) return;
    const nativePath = uriToNativePath(item.uri, volumes(), nativePrimaryRoot());
    if (!nativePath) return;
    let active = true;
    readNativeZipMembers(nativePath)
      .then((list) => {
        if (active) nativeMembers.set(list);
      })
      .catch((err) => {
        if (active) nativeArchiveError.set(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  });

  const members = () => nativeMembers() ?? getArchiveMembers(props.entry());
  const totalUncompressed = () => members().reduce((acc, m) => acc + m.size, 0);
  const totalCompressed = () => members().reduce((acc, m) => acc + m.compressedSize, 0);

  const toggleMember = (path: string) => {
    const curr = selectedPaths();
    selectedPaths.set(curr.includes(path) ? curr.filter((p) => p !== path) : [...curr, path]);
  };

  const extractMembers = (paths: string[] | "all") => {
    const archive = props.entry();
    const targetDirUri = archive.parentUri;
    const loc = resolveLocation(targetDirUri, volumes(), peers());
    const res = runOperation({
      kind: "extract_archive",
      archiveEntry: archive,
      memberPaths: paths,
      targetDirUri,
      targetLabel: loc.displayName,
      conflictPolicy: conflictPolicy(),
    });
    if (res.ok) {
      props.onExtractedClose();
    }
  };

  return (
    <View testID="preview-archive-viewer" style={{ gap: 9 }}>
      <If
        when={inspectingMember() !== null}
        else={
          <View style={{ gap: 9 }}>
            {/* Archive Summary */}
            <If when={Boolean(nativeArchiveError())}>
              <View
                style={{
                  padding: 8,
                  borderRadius: uiR(5),
                  backgroundColor: tokens().dangerSoft,
                  borderWidth: 1,
                  borderColor: tokens().dangerBorder,
                }}
              >
                <Text style={{ fontSize: 11.5, color: tokens().danger }}>
                  解析压缩包失败：{nativeArchiveError()}
                </Text>
              </View>
            </If>
            <View
              style={{
                padding: 9,
                borderRadius: uiR(5),
                backgroundColor: tokens().surface,
                borderWidth: 1,
                borderColor: tokens().border,
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 11.5, color: tokens().muted }}>
                共 {members().length} 项 · 压缩后 {formatBytes(totalCompressed())}
              </Text>
              <Text style={{ fontSize: 11.5, fontFamily: FONT_MONO, color: tokens().faint }}>
                原始 {formatBytes(totalUncompressed())}
              </Text>
            </View>

            {/* Virtual Directory Listing */}
            <Scroll
              style={{
                maxHeight: 220,
                borderRadius: uiR(5),
                backgroundColor: tokens().bg,
                borderWidth: 1,
                borderColor: tokens().border,
              }}
            >
              <Each of={members()} key={(m) => m.path}>
                {(member, idx) => {
                  const checked = () => selectedPaths().includes(member().path);
                  const canPreview = () =>
                    Boolean(member().previewText) || IMAGE_EXTS.has(member().ext.toLowerCase());
                  return (
                    <View
                      style={{
                        minHeight: 46,
                        paddingHorizontal: 9,
                        paddingVertical: 6,
                        borderTopWidth: idx() === 0 ? 0 : 1,
                        borderTopColor: tokens().gridLine,
                        backgroundColor: checked() ? tokens().sel : "transparent",
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <View
                        testID={`archive-check-${member().name}`}
                        onPress={() => toggleMember(member().path)}
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: uiR(4),
                          backgroundColor: checked() ? tokens().accent : tokens().surface,
                          borderWidth: 1,
                          borderColor: checked() ? tokens().accent : tokens().borderStrong,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <If when={checked()}>
                          <SvgIcon name="check" size={13} color={tokens().accentFg} />
                        </If>
                      </View>

                      <View
                        testID={`archive-item-${member().name}`}
                        onPress={() => {
                          if (canPreview()) {
                            inspectingMember.set(member());
                          } else {
                            toggleMember(member().path);
                          }
                        }}
                        style={{ flex: 1, gap: 1 }}
                      >
                        <Text style={{ fontSize: 12.5, fontWeight: "500", color: tokens().text, numberOfLines: 1 }}>
                          {member().path}
                        </Text>
                        <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tokens().faint }}>
                          {formatBytes(member().compressedSize)} → {formatBytes(member().size)}
                        </Text>
                      </View>

                      <If when={canPreview()}>
                        <View
                          testID={`archive-preview-btn-${member().name}`}
                          onPress={() => inspectingMember.set(member())}
                          style={{
                            paddingHorizontal: 7,
                            paddingVertical: 3,
                            borderRadius: uiR(4),
                            backgroundColor: tokens().surface,
                            borderWidth: 1,
                            borderColor: tokens().border,
                          }}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().accent }}>预览</Text>
                        </View>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </Scroll>

            {/* Extract Buttons (Routed strictly through OperationDispatcher) */}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View
                testID="archive-extract-selected"
                onPress={() => {
                  if (selectedPaths().length === 0) {
                    showToast("请先勾选要提取的项目", "warn");
                    return;
                  }
                  extractMembers(selectedPaths());
                }}
                style={{
                  flex: 1,
                  minHeight: 36,
                  borderRadius: uiR(5),
                  backgroundColor: tokens().surface,
                  borderWidth: 1,
                  borderColor: selectedPaths().length > 0 ? tokens().accent : tokens().borderStrong,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: selectedPaths().length > 0 ? tokens().accent : tokens().muted,
                  }}
                >
                  提取选中项 ({selectedPaths().length})
                </Text>
              </View>
              <View
                testID="archive-extract-all"
                onPress={() => extractMembers("all")}
                style={{
                  flex: 1,
                  minHeight: 36,
                  borderRadius: uiR(5),
                  backgroundColor: tokens().primaryBtn,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().primaryBtnFg }}>
                  解压全部到当前目录
                </Text>
              </View>
            </View>
          </View>
        }
      >
        {/* Inline Member Preview inside Archive */}
        {() => {
          const m = () => inspectingMember()!;
          const isImg = () => IMAGE_EXTS.has(m().ext.toLowerCase());
          return (
            <View testID="archive-member-preview" style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <View
                  testID="archive-member-back"
                  onPress={() => inspectingMember.set(null)}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: uiR(5),
                    backgroundColor: tokens().surface,
                    borderWidth: 1,
                    borderColor: tokens().borderStrong,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 3,
                  }}
                >
                  <SvgIcon name="chevronLeft" size={13} color={tokens().text} />
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: tokens().text }}>返回压缩包</Text>
                </View>
                <Text style={{ fontSize: 12, fontFamily: FONT_MONO, color: tokens().muted, numberOfLines: 1, flexShrink: 1 }}>
                  {m().path}
                </Text>
              </View>

              <If
                when={isImg()}
                else={
                  <Scroll
                    style={{
                      maxHeight: 200,
                      borderRadius: uiR(5),
                      backgroundColor: tokens().bg,
                      borderWidth: 1,
                      borderColor: tokens().border,
                    }}
                  >
                    <View style={{ padding: 10 }}>
                      <Text style={{ fontSize: 12, fontFamily: FONT_MONO, color: tokens().text }}>
                        {m().previewText ?? "（无文本预览内容）"}
                      </Text>
                    </View>
                  </Scroll>
                }
              >
                <View
                  style={{
                    height: 170,
                    borderRadius: uiR(5),
                    backgroundColor: "#0b0d12",
                    borderWidth: 1,
                    borderColor: "#252936",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                  }}
                >
                  <SvgIcon name="image" size={30} color="#60a5fa" />
                  <Text style={{ fontSize: 12, fontWeight: "600", color: "#e2e8f0" }}>{m().name}</Text>
                  <If when={Boolean(m().imageMeta)}>
                    <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: "#94a3b8" }}>
                      {m().imageMeta!.width} × {m().imageMeta!.height} · {formatBytes(m().size)}
                    </Text>
                  </If>
                </View>
              </If>

              <View
                testID="archive-member-extract-one"
                onPress={() => extractMembers([m().path])}
                style={{
                  minHeight: 35,
                  borderRadius: uiR(5),
                  backgroundColor: tokens().primaryBtn,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().primaryBtnFg }}>
                  提取此文件到当前目录
                </Text>
              </View>
            </View>
          );
        }}
      </If>
    </View>
  );
}

export function FilePreviewModal() {
  const tk = tokens;

  return (
    <If when={previewEntry() !== null}>
      {() => {
        const entry = () => previewEntry()!;
        const kind = () => detectPreviewKind(entry());
        const isVideoFull = () => kind() === "video" && videoFullscreen();
        const close = () => {
          playlistPickerOpen.set(false);
          playlistDrawerOpen.set(false);
          exitVideoFullscreen();
          previewEntry.set(null);
        };

        const backdropOpacity = createAnimatedValue(0);
        const sheetY = createAnimatedValue(54);

        effect(() => {
          const raf = requestAnimationFrame(() => {
            void backdropOpacity.timing(1, { duration: 190, easing: Easing.out(Easing.cubic) });
            void sheetY.timing(0, { duration: 230, easing: Easing.out(Easing.cubic) });
          });
          return () => {
            cancelAnimationFrame(raf);
            playlistPickerOpen.set(false);
            playlistDrawerOpen.set(false);
            exitVideoFullscreen();
          };
        });

        return (
          <View
            testID="file-preview-sheet"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: isVideoFull() ? "#000000" : tk().scrim,
              justifyContent: isVideoFull() ? "flex-start" : "flex-end",
              opacity: backdropOpacity,
              zIndex: isVideoFull() ? 300 : 55,
            }}
          >
            {/* Always-mounted absolute backdrop dismiss layer: toggling videoFullscreen never removes/inserts child 0 before the preview card */}
            <View
              onPress={close}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                pointerEvents: isVideoFull() ? "none" : "auto",
              }}
            />
            <View
              style={{
                flex: isVideoFull() ? 1 : undefined,
                width: "100%",
                height: isVideoFull() ? "100%" : undefined,
                backgroundColor: isVideoFull() ? "#000000" : tk().raised,
                borderTopLeftRadius: isVideoFull() ? 0 : uiR(6),
                borderTopRightRadius: isVideoFull() ? 0 : uiR(6),
                borderTopWidth: isVideoFull() ? 0 : 1,
                borderColor: tk().borderStrong,
                padding: isVideoFull() ? 0 : 14,
                gap: isVideoFull() ? 0 : 10,
                maxHeight: isVideoFull() ? undefined : 660,
                transform: [{ translateY: sheetY }],
              }}
            >
              {/* Fixed-slot Header container: always child index 0 so VideoPreviewStage never shifts ViewGroup index on fullscreen toggle */}
              <View
                style={{
                  width: "100%",
                  height: isVideoFull() ? 0 : undefined,
                  overflow: isVideoFull() ? "hidden" : "visible",
                }}
              >
                <If when={!isVideoFull()}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ fontSize: 14, fontWeight: "700", color: tk().text, numberOfLines: 1 }}>
                        {entry().name}
                      </Text>
                      <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint }}>
                        {formatBytes(entry().size)} · {entry().modifiedAt}
                      </Text>
                    </View>
                    <View
                      testID="preview-close-btn"
                      onPress={close}
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: uiR(5),
                        backgroundColor: tk().surface,
                        borderWidth: 1,
                        borderColor: tk().border,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <SvgIcon name="close" size={15} color={tk().faint} />
                    </View>
                  </View>
                </If>
              </View>

              {/* Specialized Viewer Content */}
              <If when={kind() === "image"}>
                <ImagePreviewStage entry={entry} onNavigate={(next) => previewEntry.set(next)} />
              </If>

              <If when={kind() === "video"}>
                <VideoPreviewStage entry={entry} />
              </If>

              <If when={kind() === "audio"}>
                <AudioPreviewStage entry={entry} onNavigate={(next) => previewEntry.set(next)} />
              </If>

              <If when={kind() === "pdf"}>
                <DocumentPreviewStage entry={entry} kind="pdf" />
              </If>

              <If when={kind() === "text"}>
                <DocumentPreviewStage entry={entry} kind="text" />
              </If>

              <If when={kind() === "archive"}>
                <ArchiveBrowserStage entry={entry} onExtractedClose={close} />
              </If>

              <If when={kind() === "generic"}>
                {(() => {
                  const isApk = () => isApkFileEntry(entry());
                  const apkInfo = () => (isApk() ? requestApkIcon(entry()) : null);
                  return (
                    <View
                      testID="preview-generic-viewer"
                      style={{
                        padding: 12,
                        borderRadius: uiR(5),
                        backgroundColor: tk().surface,
                        borderWidth: 1,
                        borderColor: tk().border,
                        gap: 10,
                      }}
                    >
                      <If
                        when={isApk()}
                        else={
                          <View style={{ gap: 4 }}>
                            <Text style={{ fontSize: 12.5, fontWeight: "600", color: tk().text }}>
                              文件类型：{entry().ext ? `.${entry().ext.toUpperCase()}` : "未知"}
                            </Text>
                            <If when={Boolean(entry().sha256)}>
                              <Text style={{ fontSize: 10.5, fontFamily: FONT_MONO, color: tk().faint }}>
                                SHA-256: {entry().sha256!.slice(0, 28)}…
                              </Text>
                            </If>
                          </View>
                        }
                      >
                        <View style={{ gap: 10 }}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                            <View
                              style={{
                                width: 48,
                                height: 48,
                                borderRadius: uiR(6),
                                backgroundColor: tk().raised,
                                borderWidth: 1,
                                borderColor: tk().border,
                                alignItems: "center",
                                justifyContent: "center",
                                overflow: "hidden",
                              }}
                            >
                              <If
                                when={Boolean(apkInfo()?.uri)}
                                else={<SvgIcon name="apk" size={26} color={tk().ok} />}
                              >
                                <Image
                                  src={apkInfo()!.uri!}
                                  style={{ width: 42, height: 42, borderRadius: 8, objectFit: "cover" }}
                                />
                              </If>
                            </View>
                            <View style={{ flex: 1, gap: 2 }}>
                              <Text style={{ fontSize: 13.5, fontWeight: "700", color: tk().text, numberOfLines: 1 }}>
                                {apkInfo()?.appLabel || entry().name}
                              </Text>
                              <Text style={{ fontSize: 11, fontFamily: FONT_MONO, color: tk().faint, numberOfLines: 1 }}>
                                {apkInfo()?.packageName
                                  ? `${apkInfo()!.packageName}${apkInfo()?.versionName ? ` · v${apkInfo()!.versionName}` : ""}`
                                  : `Android 安装包 (.APK) · ${formatBytes(entry().size)}`}
                              </Text>
                            </View>
                          </View>

                          <View
                            testID="preview-apk-install-btn"
                            onPress={() => void installApkEntry(entry())}
                            activeStyle={{ opacity: 0.85 }}
                            style={{
                              minHeight: 40,
                              borderRadius: uiR(5),
                              backgroundColor: tk().primaryBtn,
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: 6,
                            }}
                          >
                            <SvgIcon name="apk" size={16} color={tk().primaryBtnFg} />
                            <Text style={{ fontSize: 13, fontWeight: "700", color: tk().primaryBtnFg }}>
                              安装此应用
                            </Text>
                          </View>
                        </View>
                      </If>
                    </View>
                  );
                })()}
              </If>

              {/* Fixed-slot Footer Actions container (hidden in true fullscreen video) */}
              <View
                style={{
                  width: "100%",
                  height: isVideoFull() ? 0 : undefined,
                  overflow: isVideoFull() ? "hidden" : "visible",
                }}
              >
                <If when={!isVideoFull()}>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <View
                      testID="preview-open-with-btn"
                      onPress={() => void openEntryWithSystemApp(entry())}
                      activeStyle={{ backgroundColor: tk().press }}
                      style={{
                        flex: 1,
                        minHeight: 36,
                        borderRadius: uiR(5),
                        backgroundColor: tk().surface,
                        borderWidth: 1,
                        borderColor: tk().borderStrong,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>其他应用</Text>
                    </View>
                    <View
                      testID="preview-copy-path"
                      onPress={async () => {
                        try {
                          await Clipboard.writeText(entry().uri);
                        } catch {}
                        showToast("已复制路径", "ok");
                      }}
                      style={{
                        flex: 1,
                        minHeight: 36,
                        borderRadius: uiR(5),
                        backgroundColor: tk().surface,
                        borderWidth: 1,
                        borderColor: tk().borderStrong,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "600", color: tk().text }}>复制路径</Text>
                    </View>
                    <View
                      testID="preview-send-peer"
                      onPress={() => {
                        const target = entry();
                        close();
                        sendToPeerModal.set({ entries: [target], sourcePane: activePaneSide() });
                      }}
                      style={{
                        flex: 1,
                        minHeight: 36,
                        borderRadius: uiR(5),
                        backgroundColor: tk().primaryBtn,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "600", color: tk().primaryBtnFg }}>发送到设备</Text>
                    </View>
                  </View>
                </If>
              </View>
            </View>
            <MediaPlaylistDrawer currentEntry={entry} />
          </View>
        );
      }}
    </If>
  );
}
