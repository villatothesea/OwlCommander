import { Scroll, Text, View } from "nsh";
import { Input } from "nsh/base";
import { inputTextColors, markInnerHorizontalTouch, tokens, uiR } from "../state";
import { FONT_MONO } from "../theme";
import type { FileCategoryId, SearchSizeFilter, SearchTimeFilter } from "../types";

const CATEGORY_OPTIONS: readonly { id: FileCategoryId | "all"; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "photos", label: "图片" },
  { id: "videos", label: "视频" },
  { id: "audio", label: "音频" },
  { id: "documents", label: "文档" },
  { id: "archives", label: "压缩包" },
  { id: "apks", label: "安装包" },
];

const QUICK_EXTS = ["pdf", "mp4", "jpg", "zip", "md", "apk"] as const;

const SIZE_OPTIONS: readonly { id: SearchSizeFilter; label: string }[] = [
  { id: "gt_10mb", label: ">10MB" },
  { id: "gt_100mb", label: ">100MB" },
  { id: "lt_1mb", label: "<1MB" },
];

const TIME_OPTIONS: readonly { id: SearchTimeFilter; label: string }[] = [
  { id: "today", label: "今天" },
  { id: "week", label: "近7天" },
];

export interface SearchFilterBarProps {
  prefix: string;
  category: () => FileCategoryId | "all";
  onCategory: (next: FileCategoryId | "all") => void;
  ext: () => string;
  onExt: (next: string) => void;
  sizeFilter: () => SearchSizeFilter;
  onSizeFilter: (next: SearchSizeFilter) => void;
  timeFilter: () => SearchTimeFilter;
  onTimeFilter: (next: SearchTimeFilter) => void;
  onReset: () => void;
}

export function SearchFilterBar(props: SearchFilterBarProps) {
  const tk = tokens;

  const hasAny = () =>
    props.category() !== "all" ||
    props.ext().trim().length > 0 ||
    props.sizeFilter() !== "any" ||
    props.timeFilter() !== "any";

  const chipStyle = (active: boolean) => ({
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: uiR(5),
    backgroundColor: active ? tk().sel : tk().raised,
    borderWidth: 1,
    borderColor: active ? tk().accent : tk().border,
  });

  const chipTextStyle = (active: boolean, mono = false) => ({
    fontSize: 11,
    fontFamily: mono ? FONT_MONO : undefined,
    fontWeight: (active ? "600" : "500") as "600" | "500",
    color: active ? tk().accent : tk().muted,
  });

  const toggleExtChip = (chipExt: string) => {
    const clean = props.ext().trim().replace(/^\*?\./, "").toLowerCase();
    props.onExt(clean === chipExt ? "" : chipExt);
  };

  return (
    <View
      testID={`${props.prefix}-filter-panel`}
      style={{
        backgroundColor: tk().surface,
        borderRadius: uiR(5),
        borderWidth: 1,
        borderColor: tk().border,
        padding: 8,
        gap: 7,
      }}
    >
      {/* Row 1: Category */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ fontSize: 11, fontWeight: "600", color: tk().faint, minWidth: 28 }}>类别</Text>
        <Scroll horizontal scrollbar={false} onPressDown={markInnerHorizontalTouch} style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", gap: 5 }}>
            <Each of={CATEGORY_OPTIONS} key={(c) => c.id}>
              {(opt) => {
                const active = () => props.category() === opt().id;
                return (
                  <View
                    testID={`${props.prefix}-fcat-${opt().id}`}
                    onPress={() => props.onCategory(opt().id)}
                    style={chipStyle(active())}
                  >
                    <Text style={chipTextStyle(active())}>{opt().label}</Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </Scroll>
      </View>

      {/* Row 2: Extension quick chips + custom extension input */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ fontSize: 11, fontWeight: "600", color: tk().faint, minWidth: 28 }}>后缀</Text>
        <Scroll horizontal scrollbar={false} onPressDown={markInnerHorizontalTouch} style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Each of={QUICK_EXTS} key={(e) => e}>
              {(extItem) => {
                const active = () =>
                  props.ext().trim().replace(/^\*?\./, "").toLowerCase() === extItem();
                return (
                  <View
                    testID={`${props.prefix}-fext-${extItem()}`}
                    onPress={() => toggleExtChip(extItem())}
                    style={chipStyle(active())}
                  >
                    <Text style={chipTextStyle(active(), true)}>.{extItem()}</Text>
                  </View>
                );
              }}
            </Each>
            <Input
              testID={`${props.prefix}-fext-input`}
              value={props.ext()}
              onChange={(e) => props.onExt(e.value)}
              placeholder="自定义后缀…"
              style={{
                width: 96,
                minHeight: 26,
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: uiR(5),
                backgroundColor: tk().raised,
                borderWidth: 1,
                borderColor: props.ext().trim() ? tk().accentBorder : tk().border,
                fontSize: 11,
                fontFamily: FONT_MONO,
                ...inputTextColors(),
              }}
            />
          </View>
        </Scroll>
      </View>

      {/* Row 3: Size & Time + Reset */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <Scroll horizontal scrollbar={false} onPressDown={markInnerHorizontalTouch} style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Text style={{ fontSize: 11, fontWeight: "600", color: tk().faint, minWidth: 28 }}>条件</Text>
            <Each of={SIZE_OPTIONS} key={(s) => s.id}>
              {(opt) => {
                const active = () => props.sizeFilter() === opt().id;
                return (
                  <View
                    testID={`${props.prefix}-fsize-${opt().id}`}
                    onPress={() => props.onSizeFilter(active() ? "any" : opt().id)}
                    style={chipStyle(active())}
                  >
                    <Text style={chipTextStyle(active(), true)}>{opt().label}</Text>
                  </View>
                );
              }}
            </Each>
            <View style={{ width: 1, height: 14, backgroundColor: tk().border }} />
            <Each of={TIME_OPTIONS} key={(tm) => tm.id}>
              {(opt) => {
                const active = () => props.timeFilter() === opt().id;
                return (
                  <View
                    testID={`${props.prefix}-ftime-${opt().id}`}
                    onPress={() => props.onTimeFilter(active() ? "any" : opt().id)}
                    style={chipStyle(active())}
                  >
                    <Text style={chipTextStyle(active())}>{opt().label}</Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </Scroll>

        <If when={hasAny()}>
          <View
            testID={`${props.prefix}-freset`}
            onPress={props.onReset}
            style={{
              paddingHorizontal: 7,
              paddingVertical: 4,
              borderRadius: uiR(5),
              backgroundColor: tk().raised,
              borderWidth: 1,
              borderColor: tk().borderStrong,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "600", color: tk().muted }}>清空</Text>
          </View>
        </If>
      </View>
    </View>
  );
}
