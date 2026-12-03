import { Scroll, Text, View } from "nsh";
import { Input, Progress } from "nsh/base";
import { SvgIcon } from "../icons";
import { t, tf } from "../lang";
import { INITIAL_DIRS } from "../mockFs";
import {
  activePaneId,
  activePaneState,
  activityLogs,
  backendLive,
  bottomDockTab,
  cancelTask,
  currentPath,
  globalSearchLoading,
  globalSearchMode,
  globalSearchQuery,
  globalSearchRegex,
  globalSearchResults,
  navigatePane,
  openSearchHitsInPane,
  runGlobalSearch,
  selectEntry,
  showBottomDock,
  tasks,
  toggleTaskPause,
  tokens,
  uiRadius,
  type BottomDockTab,
} from "../state";
import { FONT_MONO, FONT_SANS } from "../theme";
import { clearActiveTooltip, tip } from "./Tip";

export function BottomDock() {
  const displayHits = () => {
    const liveHits = globalSearchResults();
    if (backendLive() || liveHits.length > 0) {
      return liveHits.slice(0, 80).map((h) => ({
        dirPath: h.dirPath,
        name: h.name,
        type: h.line ?? h.typeLabel,
        size: h.sizeLabel,
      }));
    }
    const q = globalSearchQuery().trim().toLowerCase();
    const hits: { dirPath: string; name: string; type: string; size: string }[] = [];
    for (const [dirPath, entries] of Object.entries(INITIAL_DIRS)) {
      for (const e of entries) {
        if (
          !q ||
          e.name.toLowerCase().includes(q) ||
          e.type.toLowerCase().includes(q)
        ) {
          hits.push({
            dirPath,
            name: e.name,
            type: e.type,
            size: e.sizeLabel,
          });
        }
      }
    }
    return hits.slice(0, 24);
  };

  return (
    <View
      onMouseLeave={() => clearActiveTooltip()}
      style={{
        flex: 1,
        backgroundColor: tokens().surface,
        borderRadius: uiRadius(12),
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height: 32,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 10,
          paddingRight: 8,
          gap: 6,
          backgroundColor: tokens().chrome,
          borderBottomWidth: 1,
          borderColor: tokens().border,
        }}
      >
        {(
          [
            { id: "tasks", label: () => `${t("Task Queue")} (${tasks().length})` },
            { id: "search", label: () => t("Global Search") },
            { id: "log", label: () => t("Activity Log") },
          ] as { id: BottomDockTab; label: () => string }[]
        ).map((tab) => {
          const active = () => bottomDockTab() === tab.id;
          return (
            <View
              onPress={() => bottomDockTab.set(tab.id)}
              role="button"
              tooltip={tip(tf("Switch bottom dock to {name}", { name: tab.label() }))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                height: 24,
                borderRadius: uiRadius(5),
                paddingLeft: 9,
                paddingRight: 9,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: active() ? tokens().raised : "transparent",
                borderWidth: active() ? 1 : 0,
                borderColor: active() ? tokens().border : "transparent",
                cursor: "pointer",
              }}
            >
              <Text
                style={{
                  color: active() ? tokens().text : tokens().muted,
                  fontFamily: FONT_SANS,
                  fontSize: 12,
                  fontWeight: active() ? 600 : 400,
                  textAlignVertical: "center",
                }}
              >
                {tab.label()}
              </Text>
            </View>
          );
        })}

        <View style={{ flex: 1 }} />

        <View
          onPress={() => showBottomDock.set(false)}
          role="button"
          tooltip={tip(t("Close Bottom Dock"))}
          hoverStyle={{ backgroundColor: tokens().hover }}
          style={{
            width: 24,
            height: 24,
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
          }}
        >
          <SvgIcon name="winClose" size={14} color={tokens().iconFg} />
        </View>
      </View>

      <If when={bottomDockTab() === "tasks"}>
        <Scroll
          onScroll={() => clearActiveTooltip()}
          onWheel={() => clearActiveTooltip()}
          style={{ flex: 1 }}
          contentStyle={{ padding: 0, gap: 0 }}
        >
          <If
            when={tasks().length > 0}
            else={
              <View style={{ padding: 18, alignItems: "center" }}>
                <Text style={{ color: tokens().muted, fontSize: 12 }}>
                  {t("No active background operations")}
                </Text>
              </View>
            }
          >
            <Each of={tasks()} key={(t) => t.id}>
              {(task) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingTop: 8,
                    paddingBottom: 8,
                    backgroundColor: tokens().bg,
                    borderBottomWidth: 1,
                    borderColor: tokens().border,
                  }}
                >
                  <View style={{ flex: 1, gap: 4 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <Text
                        style={{
                          numberOfLines: 1,
                          flex: 1,
                          color: tokens().text,
                          fontFamily: FONT_SANS,
                          fontSize: 12,
                          fontWeight: 600,
                        }}
                      >
                        {task().title}
                      </Text>
                      <Text
                        style={{
                          color: tokens().muted,
                          fontFamily: FONT_MONO,
                          fontSize: 11,
                        }}
                      >
                        {task().detail} · {task().speed} · {task().eta}
                      </Text>
                    </View>
                    <Progress
                      value={task().progress}
                      trackStyle={{
                        height: 4,
                        borderRadius: uiRadius(2),
                        backgroundColor: tokens().gridLine,
                        overflow: "hidden",
                      }}
                      indicatorStyle={{
                        height: 4,
                        borderRadius: uiRadius(2),
                        backgroundColor:
                          task().status === "done"
                            ? tokens().ok
                            : task().status === "failed" ||
                                task().status === "cancelled"
                              ? tokens().danger
                              : task().status === "paused"
                                ? tokens().warn
                                : tokens().accent,
                      }}
                    />
                  </View>

                  <View
                    onPress={() => toggleTaskPause(task().id)}
                    role="button"
                    tooltip={tip(t("Pause or resume background task"))}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={{
                      height: 24,
                      borderRadius: uiRadius(5),
                      paddingLeft: 9,
                      paddingRight: 9,
                      backgroundColor: tokens().surface,
                      borderWidth: 1,
                      borderColor: tokens().border,
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <Text
                      style={{
                        color: tokens().text,
                        fontSize: 11,
                        fontWeight: 600,
                        textAlignVertical: "center",
                      }}
                    >
                      {task().status === "done"
                        ? t("Done")
                        : task().status === "cancelled"
                          ? t("Cancelled")
                          : task().status === "failed"
                            ? t("Failed")
                            : task().status === "paused"
                              ? t("Resume")
                              : t("Pause")}
                    </Text>
                  </View>

                  <If
                    when={
                      task().status === "running" || task().status === "paused"
                    }
                  >
                    <View
                      onPress={() => cancelTask(task().id)}
                      role="button"
                      tooltip={tip(t("Cancel task"))}
                      hoverStyle={{ backgroundColor: tokens().dangerSoft }}
                      style={{
                        height: 24,
                        borderRadius: uiRadius(5),
                        paddingLeft: 9,
                        paddingRight: 9,
                        backgroundColor: tokens().surface,
                        borderWidth: 1,
                        borderColor: tokens().roseBorder,
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <Text
                        style={{
                          color: tokens().danger,
                          fontSize: 11,
                          fontWeight: 600,
                          textAlignVertical: "center",
                        }}
                      >
                        {t("Cancel")}
                      </Text>
                    </View>
                  </If>
                </View>
              )}
            </Each>
          </If>
        </Scroll>
      </If>

      <If when={bottomDockTab() === "search"}>
        <View style={{ flex: 1, padding: 0, gap: 0 }}>
          <View
            style={{
              height: 34,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingLeft: 10,
              paddingRight: 10,
              backgroundColor: tokens().bg,
              borderBottomWidth: 1,
              borderColor: tokens().border,
            }}
          >
            <SvgIcon name="search" size={14} color={tokens().accent} />
            <Input
              value={globalSearchQuery()}
              placeholder={tf("Search inside {path}...", { path: currentPath(activePaneState()) })}
              onChange={(e) => globalSearchQuery.set(e.value)}
              onSubmit={(e) =>
                runGlobalSearch(
                  e.text,
                  globalSearchMode(),
                  globalSearchRegex(),
                  false,
                )
              }
              style={{
                flex: 1,
                height: 24,
                color: tokens().text,
                placeholderColor: tokens().faint,
                caretColor: tokens().accent,
                fontFamily: FONT_SANS,
                fontSize: 12,
                backgroundColor: "transparent",
              }}
            />

            {(
              [
                { id: "name", label: t("Names") },
                { id: "content", label: t("Content") },
                { id: "dupes", label: t("Dupes") },
              ] as const
            ).map((m) => (
              <View
                onPress={() => globalSearchMode.set(m.id)}
                role="button"
                tooltip={tip(tf("Search mode: {name}", { name: m.label }))}
                hoverStyle={{ backgroundColor: tokens().hover }}
                style={{
                  height: 22,
                  borderRadius: uiRadius(4),
                  paddingLeft: 7,
                  paddingRight: 7,
                  backgroundColor:
                    globalSearchMode() === m.id
                      ? tokens().accentSoft
                      : tokens().neutralPillBg,
                  borderWidth: 1,
                  borderColor:
                    globalSearchMode() === m.id
                      ? tokens().accentBorder
                      : tokens().border,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <Text
                  style={{
                    color:
                      globalSearchMode() === m.id
                        ? tokens().accent
                        : tokens().muted,
                    fontFamily: FONT_MONO,
                    fontSize: 10,
                    fontWeight: 700,
                    textAlignVertical: "center",
                  }}
                >
                  {m.label}
                </Text>
              </View>
            ))}

            <View
              onPress={() => globalSearchRegex.update((v) => !v)}
              role="button"
              tooltip={tip(t("Toggle Regular Expression"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                height: 22,
                borderRadius: uiRadius(4),
                paddingLeft: 7,
                paddingRight: 7,
                backgroundColor: globalSearchRegex()
                  ? tokens().accentSoft
                  : tokens().neutralPillBg,
                borderWidth: 1,
                borderColor: globalSearchRegex()
                  ? tokens().accentBorder
                  : tokens().border,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <Text
                style={{
                  color: globalSearchRegex() ? tokens().accent : tokens().muted,
                  fontFamily: FONT_MONO,
                  fontSize: 10,
                  fontWeight: 700,
                  textAlignVertical: "center",
                }}
              >
                .*
              </Text>
            </View>

            <View
              onPress={() =>
                runGlobalSearch(
                  globalSearchQuery(),
                  globalSearchMode(),
                  globalSearchRegex(),
                  false,
                )
              }
              role="button"
              tooltip={tip(t("Run recursive search in active pane folder"))}
              hoverStyle={{ opacity: 0.9 }}
              style={{
                height: 22,
                borderRadius: uiRadius(5),
                paddingLeft: 9,
                paddingRight: 9,
                backgroundColor: tokens().primaryBtn,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <Text
                style={{
                  color: tokens().primaryBtnFg,
                  fontSize: 11,
                  fontWeight: 600,
                  textAlignVertical: "center",
                }}
              >
                {globalSearchLoading() ? "..." : t("Find")}
              </Text>
            </View>

            <View
              onPress={() => {
                if (globalSearchResults().length > 0) {
                  openSearchHitsInPane(
                    globalSearchQuery() || globalSearchMode(),
                    globalSearchResults(),
                  );
                } else {
                  runGlobalSearch(
                    globalSearchQuery(),
                    globalSearchMode(),
                    globalSearchRegex(),
                    true,
                  );
                }
              }}
              role="button"
              tooltip={tip(t("Feed results into active pane as search:// view"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                height: 22,
                borderRadius: uiRadius(5),
                paddingLeft: 8,
                paddingRight: 8,
                backgroundColor: tokens().raised,
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <Text
                style={{
                  color: tokens().text,
                  fontSize: 10,
                  fontWeight: 600,
                  textAlignVertical: "center",
                }}
              >
                {t("To Pane")}
              </Text>
            </View>

            <Text
              style={{
                color: tokens().muted,
                fontFamily: FONT_MONO,
                fontSize: 11,
              }}
            >
              {tf("{n} hits", { n: displayHits().length })}
            </Text>
          </View>
          <Scroll
            onScroll={() => clearActiveTooltip()}
            onWheel={() => clearActiveTooltip()}
            style={{ flex: 1 }}
            contentStyle={{ padding: 0, gap: 0 }}
          >
            <Each
              of={displayHits()}
              key={(h, idx) => `${idx}-${h.dirPath}-${h.name}`}
            >
              {(hit) => (
                <View
                  onPress={() => {
                    navigatePane(activePaneId(), hit().dirPath);
                    selectEntry(activePaneId(), hit().name);
                  }}
                  role="button"
                  tooltip={tip(tf("Jump to {name} in {path}", { name: hit().name, path: hit().dirPath }))}
                  hoverStyle={{ backgroundColor: tokens().hover }}
                  style={{
                    height: 28,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 12,
                    paddingRight: 12,
                    borderBottomWidth: 1,
                    borderColor: tokens().gridLine,
                    cursor: "pointer",
                  }}
                >
                  <Text
                    style={{
                      width: 180,
                      numberOfLines: 1,
                      color: tokens().text,
                      fontFamily: FONT_SANS,
                      fontSize: 12,
                      fontWeight: 400,
                    }}
                  >
                    {hit().name}
                  </Text>
                  <Text
                    style={{
                      flex: 1,
                      numberOfLines: 1,
                      color: tokens().muted,
                      fontFamily: FONT_MONO,
                      fontSize: 11,
                    }}
                  >
                    {hit().dirPath}
                  </Text>
                  <Text
                    style={{
                      width: 140,
                      numberOfLines: 1,
                      color: tokens().muted,
                      fontFamily: FONT_MONO,
                      fontSize: 10,
                    }}
                  >
                    {hit().type}
                  </Text>
                  <Text
                    style={{
                      color: tokens().muted,
                      fontFamily: FONT_MONO,
                      fontSize: 11,
                    }}
                  >
                    {hit().size}
                  </Text>
                </View>
              )}
            </Each>
          </Scroll>
        </View>
      </If>

      <If when={bottomDockTab() === "log"}>
        <Scroll
          onScroll={() => clearActiveTooltip()}
          onWheel={() => clearActiveTooltip()}
          style={{ flex: 1 }}
          contentStyle={{ padding: 0, gap: 0 }}
        >
          <Each of={activityLogs()} key={(_, idx) => idx}>
            {(line) => (
              <View
                style={{
                  paddingLeft: 12,
                  paddingRight: 12,
                  paddingTop: 5,
                  paddingBottom: 5,
                  borderBottomWidth: 1,
                  borderColor: tokens().gridLine,
                }}
              >
                <Text
                  style={{
                    numberOfLines: 1,
                    color: tokens().muted,
                    fontFamily: FONT_MONO,
                    fontSize: 11,
                  }}
                >
                  {line()}
                </Text>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}
