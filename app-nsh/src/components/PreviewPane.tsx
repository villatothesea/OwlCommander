import { Image, Scroll, signal, Text, View } from "nsh";
import { ContextMenu, MenuItem, MenuSeparator } from "nsh/base";
import { entryAccentColor, EntryIcon, SvgIcon } from "../icons";
import { t, tf } from "../lang";
import { detectProvider } from "../mockFs";
import {
  isMarkdownFile,
  MarkdownModeToggle,
  MarkdownPreview,
  type MarkdownViewMode,
} from "./MarkdownPreview";
import {
  activeDialog,
  activeMonoFont,
  activePaneId,
  activePaneState,
  activePreview,
  activeSansFont,
  activeSelectedEntry,
  copyTextToClipboard,
  currentPath,
  entryFullPath,
  getShellIconAccent,
  navigatePane,
  openWithEntry,
  pinPreview,
  quickLookOpen,
  revealEntryInExplorer,
  schedulePersistSettings,
  showEntryProperties,
  showPreview,
  tokens,
  uiRadius,
} from "../state";
import { badgePaletteForEntry } from "../theme";
import { clearActiveTooltip, tip } from "./Tip";

export function PreviewPane() {
  const path = () => currentPath(activePaneState());
  const paneId = () => activePaneId();
  const provider = () => detectProvider(path());
  const mdMode = signal<MarkdownViewMode>("rendered");

  return (
    <ContextMenu
      style={{ flex: 1 }}
      popupStyle={{
        width: 212,
        padding: 4,
        borderRadius: uiRadius(8),
        backgroundColor: tokens().raised,
        borderWidth: 1,
        borderColor: tokens().borderStrong,
        boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
        gap: 1,
      }}
      trigger={
        <View
          onMouseLeave={() => clearActiveTooltip()}
          style={{
            flex: 1,
            backgroundColor: tokens().surface,
            borderRadius: uiRadius(12),
            overflow: "hidden",
          }}
        >
          {/* Inspector Header (Preview title + Pin / Close) */}
          <View
            testID="preview-pane-header"
            style={{
              height: 36,
              flexShrink: 0,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingLeft: 10,
              paddingRight: 6,
              gap: 4,
              backgroundColor: tokens().surface,
              borderBottomWidth: 1,
              borderColor: tokens().border,
            }}
          >
            <Text
              style={{
                flex: 1,
                numberOfLines: 1,
                color: tokens().text,
                fontFamily: activeSansFont(),
                fontSize: 12,
                fontWeight: 600,
                textAlignVertical: "center",
              }}
            >
              {t("Preview")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 }}>
              <View
                onPress={() => {
                  pinPreview.update((v) => !v);
                  schedulePersistSettings();
                }}
                role="button"
                  tooltip={tip(t("Pin Preview"))}
                hoverStyle={{ backgroundColor: tokens().hoverStrong }}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: uiRadius(5),
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: pinPreview()
                    ? tokens().accentSoft
                    : "transparent",
                  cursor: "pointer",
                }}
              >
                <SvgIcon
                  name="pin"
                  size={14}
                  color={pinPreview() ? tokens().accent : tokens().iconFg}
                />
              </View>
              <View
                onPress={() => showPreview.set(false)}
                role="button"
                  tooltip={tip(t("Close Preview"))}
                hoverStyle={{ backgroundColor: tokens().hoverStrong }}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: uiRadius(5),
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <SvgIcon name="winClose" size={14} color={tokens().iconFg} />
              </View>
            </View>
          </View>

          {/* PREVIEW & DETAILS */}
          <If
            when={activeSelectedEntry()}
              else={
                <View
                  style={{
                    flex: 1,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                  }}
                >
                  <SvgIcon name="info" size={24} color={tokens().muted} />
                  <Text
                    style={{
                      color: tokens().muted,
                      fontFamily: activeSansFont(),
                      fontSize: 12,
                    }}
                  >
                    {t("Select an item to preview")}
                  </Text>
                </View>
              }
            >
              {(entry) => {
                const fullEntryPath = () => entryFullPath(path(), entry());
                const badge = () =>
                  badgePaletteForEntry(
                    entry().kind,
                    entry().extCategory,
                    tokens(),
                    {
                      ext: entry().ext,
                      tag: entry().tag,
                      name: entry().name,
                      iconAccent: getShellIconAccent(
                        fullEntryPath(),
                        entry().kind === "folder",
                        32,
                      ),
                    },
                  );

                return (
                  <View style={{ flex: 1, minHeight: 0, backgroundColor: tokens().bg }}>
                    <Scroll
                      onScroll={() => clearActiveTooltip()}
                      onWheel={() => clearActiveTooltip()}
                      style={{ flex: 1, backgroundColor: tokens().bg }}
                      contentStyle={{ padding: 0, gap: 0 }}
                    >
                      {/* Hero File Header */}
                      <View
                        style={{
                          width: "100%",
                          flexDirection: "row",
                          backgroundColor: tokens().bg,
                          borderBottomWidth: 1,
                          borderColor: tokens().border,
                        }}
                      >
                        <View
                          style={{
                            width: 3,
                            backgroundColor: badge().fg,
                            flexShrink: 0,
                          }}
                        />
                        <View
                          style={{
                            flex: 1,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 10,
                            paddingLeft: 10,
                            paddingRight: 12,
                            paddingTop: 10,
                            paddingBottom: 10,
                            minWidth: 0,
                          }}
                        >
                          <EntryIcon
                            kind={entry().kind}
                            extCategory={entry().extCategory}
                            tag={entry().tag}
                            targetPath={entry().targetPath}
                            fullPath={fullEntryPath()}
                            size={32}
                            tokens={tokens()}
                          />
                          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                            <Text
                              style={{
                                numberOfLines: 1,
                                color: tokens().text,
                                fontFamily: activeSansFont(),
                                fontSize: 13,
                                fontWeight: 700,
                              }}
                            >
                              {entry().name}
                            </Text>
                            <Text
                              style={{
                                numberOfLines: 1,
                                color: tokens().muted,
                                fontFamily: activeSansFont(),
                                fontSize: 12,
                              }}
                            >
                              {entry().type} · {entry().sizeLabel}
                            </Text>
                          </View>
                        </View>
                      </View>

                      {/* Preview Content Section */}
                      <View
                        style={{
                          width: "100%",
                          backgroundColor: tokens().bg,
                        }}
                      >
                          <View
                            style={{
                              height: 28,
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                              paddingLeft: 12,
                              paddingRight: 8,
                              gap: 6,
                              backgroundColor: tokens().headerBg,
                              borderBottomWidth: 1,
                              borderColor: tokens().border,
                            }}
                          >
                            <Text
                              style={{
                                numberOfLines: 1,
                                color: tokens().muted,
                                fontFamily: activeSansFont(),
                                fontSize: 11,
                                fontWeight: 700,
                              }}
                            >
                              {activePreview()?.kind === "image"
                                ? t("IMAGE PREVIEW")
                                : activePreview()?.kind === "archive"
                                  ? t("ARCHIVE CONTENTS")
                                  : activePreview()?.kind === "hex"
                                    ? t("HEX PREVIEW")
                                    : isMarkdownFile(entry().name, entry().ext) &&
                                        Boolean(activePreview()?.lines ?? entry().snippet)
                                      ? mdMode() === "rendered"
                                        ? t("MARKDOWN PREVIEW")
                                        : t("SOURCE PREVIEW")
                                      : activePreview()?.lines || entry().snippet
                                        ? t("SOURCE PREVIEW")
                                        : t("INSPECTOR")}
                            </Text>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
                              <If
                                when={
                                  isMarkdownFile(entry().name, entry().ext) &&
                                  activePreview()?.kind !== "image" &&
                                  activePreview()?.kind !== "archive" &&
                                  activePreview()?.kind !== "hex" &&
                                  Boolean(activePreview()?.lines ?? entry().snippet)
                                }
                              >
                                <MarkdownModeToggle
                                  mode={mdMode}
                                  onChange={(m) => mdMode.set(m)}
                                />
                              </If>
                              <Text
                                style={{
                                  color: tokens().muted,
                                  fontFamily: activeMonoFont(),
                                  fontSize: 11,
                                  fontWeight: 600,
                                }}
                              >
                                {activePreview()?.lines
                                  ? `${activePreview()!.lines!.length} LINES${activePreview()!.truncated ? "+" : ""}`
                                  : entry().snippet
                                    ? `${entry().snippet!.length} LINES`
                                    : entry().tag}
                              </Text>
                            </View>
                          </View>

                          <If
                            when={activePreview()?.kind === "image" && activePreview()?.imageSrc}
                            else={
                              <If
                                when={activePreview()?.lines ?? entry().snippet}
                                else={
                                  <View
                                    style={{
                                      minHeight: 144,
                                      alignItems: "center",
                                      justifyContent: "center",
                                      padding: 16,
                                      gap: 8,
                                    }}
                                  >
                                    <EntryIcon
                                      kind={entry().kind}
                                      extCategory={entry().extCategory}
                                      tag={entry().tag}
                                      targetPath={entry().targetPath}
                                      fullPath={fullEntryPath()}
                                      size={44}
                                      tokens={tokens()}
                                    />
                                    <Text
                                      style={{
                                        color: tokens().text,
                                        fontFamily: activeSansFont(),
                                        fontSize: 12,
                                        fontWeight: 600,
                                      }}
                                    >
                                      {entry().kind === "folder"
                                        ? t("Directory Container")
                                        : entry().extCategory === "image"
                                          ? t("Image Asset")
                                          : entry().extCategory === "archive"
                                            ? t("Archive Package")
                                            : entry().extCategory === "audio"
                                              ? t("Audio Track")
                                              : t("Binary / Document")}
                                    </Text>
                                    <View
                                      style={{
                                        paddingLeft: 8,
                                        paddingRight: 8,
                                        paddingTop: 3,
                                        paddingBottom: 3,
                                        backgroundColor: tokens().neutralPillBg,
                                        borderWidth: 1,
                                        borderColor: tokens().neutralPillBorder,
                                      }}
                                    >
                                      <Text
                                        style={{
                                          color: tokens().muted,
                                          fontFamily: activeMonoFont(),
                                          fontSize: 11,
                                          textAlign: "center",
                                          textAlignVertical: "center",
                                        }}
                                      >
                                        {activePreview()?.dims ??
                                          entry().dims ??
                                          (entry().originalPath
                                            ? tf("From: {path}", { path: entry().originalPath ?? "" })
                                            : t("Press Space for Quick Look"))}
                                      </Text>
                                    </View>
                                  </View>
                                }
                              >
                                {(snippet) => (
                                  <If
                                    when={
                                      isMarkdownFile(entry().name, entry().ext) &&
                                      activePreview()?.kind !== "archive" &&
                                      activePreview()?.kind !== "hex" &&
                                      mdMode() === "rendered"
                                    }
                                    else={
                                      <View style={{ paddingTop: 6, paddingBottom: 6 }}>
                                        <Each of={snippet().slice(0, 60)} key={(_, idx) => idx}>
                                          {(line, i) => (
                                            <View
                                              style={{
                                                flexDirection: "row",
                                                alignItems: "center",
                                                minHeight: 19,
                                              }}
                                            >
                                              <View
                                                style={{
                                                  width: 28,
                                                  paddingRight: 6,
                                                  borderRightWidth: 1,
                                                  borderColor: tokens().gridLine,
                                                  alignItems: "flex-end",
                                                  flexShrink: 0,
                                                }}
                                              >
                                                <Text
                                                  style={{
                                                    color: tokens().muted,
                                                    fontFamily: activeMonoFont(),
                                                    fontSize: 11,
                                                  }}
                                                >
                                                  {i() + 1}
                                                </Text>
                                              </View>
                                              <Text
                                                style={{
                                                  numberOfLines: 1,
                                                  flex: 1,
                                                  paddingLeft: 8,
                                                  paddingRight: 8,
                                                  color:
                                                    line().startsWith("#") ||
                                                    line().startsWith("//")
                                                      ? tokens().muted
                                                      : line().startsWith("import") ||
                                                          line().startsWith("fn ")
                                                        ? entryAccentColor("code", tokens())
                                                        : tokens().text,
                                                  fontFamily: activeMonoFont(),
                                                  fontSize: 11,
                                                }}
                                              >
                                                {line()}
                                              </Text>
                                            </View>
                                          )}
                                        </Each>
                                      </View>
                                    }
                                  >
                                    <MarkdownPreview lines={snippet} />
                                  </If>
                                )}
                              </If>
                            }
                          >
                            <View
                              style={{
                                padding: 12,
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 8,
                              }}
                            >
                              <Image
                                src={activePreview()!.imageSrc!}
                                style={{
                                  width: "100%",
                                  height: 180,
                                  objectFit: "contain",
                                }}
                              />
                              <If when={Boolean(activePreview()?.dims)}>
                                <Text
                                  style={{
                                    color: tokens().muted,
                                    fontFamily: activeMonoFont(),
                                    fontSize: 11,
                                  }}
                                >
                                  {activePreview()!.dims!}
                                </Text>
                              </If>
                            </View>
                          </If>
                        </View>
                    </Scroll>

                    {/* Details Metadata Table docked flush to the bottom with zero gap */}
                    <View
                      testID="preview-metadata-table"
                      style={{
                        width: "100%",
                        flexShrink: 0,
                        borderTopWidth: 1,
                        borderColor: tokens().border,
                        backgroundColor: tokens().bg,
                      }}
                    >
                      {[
                        { label: "Size", value: entry().sizeLabel, mono: true },
                        { label: "Modified", value: entry().modified, mono: true },
                        {
                          label: "Created",
                          value: entry().created || entry().modified,
                          mono: true,
                        },
                        {
                          label: "Type",
                          value: entry().type,
                          mono: false,
                        },
                        {
                          label: "Attributes",
                          value: entry().permissions ?? (entry().hidden ? t("Hidden") : t("Normal")),
                          mono: true,
                        },
                        {
                          label: "Provider",
                          value: provider().toUpperCase(),
                          mono: true,
                        },
                        {
                          label: "Location",
                          value: path(),
                          mono: true,
                        },
                      ].map((row, idx, arr) => (
                        <View
                          style={{
                            minHeight: 30,
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                            paddingLeft: 12,
                            paddingRight: 12,
                            borderBottomWidth: idx < arr.length - 1 ? 1 : 0,
                            borderColor: tokens().gridLine,
                          }}
                        >
                          <Text
                            style={{
                              color: tokens().muted,
                              fontFamily: activeSansFont(),
                              fontSize: 12,
                              fontWeight: 600,
                              flexShrink: 0,
                            }}
                          >
                            {t(row.label)}
                          </Text>
                          <Text
                            style={{
                              numberOfLines: 1,
                              flex: 1,
                              color: tokens().text,
                              fontFamily: row.mono ? activeMonoFont() : activeSansFont(),
                              fontSize: 11,
                              textAlign: "right",
                            }}
                          >
                            {row.value}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                );
              }}
            </If>
        </View>
      }
    >
      <MenuItem
        onSelect={() => quickLookOpen.set(true)}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          height: 27,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 8,
          paddingRight: 8,
          cursor: "pointer",
        }}
      >
        <SvgIcon name="quickLook" size={15} color={tokens().accent} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Quick Look")}</Text>
      </MenuItem>
      <MenuItem
        onSelect={() => activeDialog.set({ kind: "fileEditor", editable: true })}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          height: 27,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 8,
          paddingRight: 8,
          cursor: "pointer",
        }}
      >
        <SvgIcon name="editFile" size={15} color={tokens().iconFg} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Edit File")}</Text>
      </MenuItem>
      <MenuItem
        onSelect={() => {
          const e = activeSelectedEntry();
          if (e) openWithEntry(paneId(), e);
        }}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          height: 27,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 8,
          paddingRight: 8,
          cursor: "pointer",
        }}
      >
        <SvgIcon name="open" size={15} color={tokens().blue} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Open With...")}</Text>
      </MenuItem>
      <MenuItem
        onSelect={() => {
          const e = activeSelectedEntry();
          if (e) showEntryProperties(paneId(), e);
        }}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          height: 27,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 8,
          paddingRight: 8,
          cursor: "pointer",
        }}
      >
        <SvgIcon name="info" size={15} color={tokens().iconFg} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Properties")}</Text>
      </MenuItem>
      <MenuSeparator
        style={{ height: 1, backgroundColor: tokens().border, marginTop: 2, marginBottom: 2 }}
      />
      <MenuItem
        onSelect={() => {
          const e = activeSelectedEntry();
          copyTextToClipboard(e ? entryFullPath(path(), e) : path(), "Copied full path");
        }}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          height: 27,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 8,
          paddingRight: 8,
          cursor: "pointer",
        }}
      >
        <SvgIcon name="copyPath" size={15} color={tokens().iconFg} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>{t("Copy Path")}</Text>
      </MenuItem>
      <MenuItem
        onSelect={() => {
          const e = activeSelectedEntry();
          if (e) revealEntryInExplorer(paneId(), e);
          else navigatePane(paneId(), path());
        }}
        hoverStyle={{ backgroundColor: tokens().hover }}
        style={{
          height: 27,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 8,
          paddingRight: 8,
          cursor: "pointer",
        }}
      >
        <SvgIcon name="folder" size={15} color={tokens().amber} />
        <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
          Reveal in Explorer
        </Text>
      </MenuItem>
    </ContextMenu>
  );
}
