import { Image, Scroll, signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import { Dialog, Input } from "nsh/base";
import {
  backend,
  type ChecksumRowDto,
  type DiffLineDto,
  type OpenWithAppDto,
  type RemoteConnectParams,
  type SearchHitDto,
  type SyncRowDto,
} from "../backend";
import { SvgIcon, type IconName } from "../icons";
import {
  defaultRemotePort,
  INITIAL_DIRS,
  joinPath,
  REMOTE_SCHEMES,
  type RemoteScheme,
} from "../mockFs";
import {
  activeDialog,
  activePaneId,
  activePaneState,
  activeSelectedEntry,
  addLog,
  allPaneIds,
  applyBulkRename,
  applyGroupSelection,
  backendLive,
  bulkCreateItems,
  closeWorkspaceTab,
  connectRemote,
  connectToPeer,
  copyPeerAddress,
  copyTextToClipboard,
  createDockGroup,
  type DockGroupKind,
  createMockArchive,
  currentPath,
  defaultChecksumAlgo,
  defaultPackFormat,
  defaultSplitChunkMb,
  disconnectPeer,
  dirs,
  drives,
  emptyRecycleBin,
  entryFullPath,
  executeConfirmedPermanentDelete,
  executeCopyOrMove,
  getPaneState,
  invokeOpenWithApp,
  navigatePane,
  openSearchHitsInPane,
  otherPaneId,
  peerConnectBusy,
  peerConnections,
  peerError,
  peerShare,
  peerShareBusy,
  pushToast,
  refreshAllVisiblePanes,
  refreshPane,
  refreshTailcatStatus,
  remoteBookmarks,
  saveEditedSnippet,
  saveRemoteBookmark,
  selectEntry,
  sortedEntries,
  startPeerShare,
  stopPeerShare,
  tailcatAvailable,
  tokens,
  trashSelected,
  uiRadius,
} from "../state";
import { FONT_MONO, FONT_SANS, formatBytes } from "../theme";
import { t, tf } from "../lang";
import { ColorPalette } from "./ColorPalette";
import { clearActiveTooltip, tip } from "./Tip";

function ModalFrame(props: {
  open: () => boolean;
  title: () => string;
  icon: IconName;
  iconColor?: () => string;
  width?: number;
  height?: number;
  onClose: () => void;
  footer?: JSX.Element;
  children: JSX.Element | JSX.Element[];
}) {
  return (
    <Dialog
      open={props.open()}
      animation="fade"
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
      backdropStyle={{ backgroundColor: tokens().scrim }}
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        onPress={props.onClose}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
        }}
      />
      <View
        onPressDown={() => clearActiveTooltip()}
        style={{
          width: props.width ?? 640,
          height: props.height,
          maxHeight: 640,
          borderRadius: uiRadius(5),
          backgroundColor: tokens().bg,
          borderWidth: 1,
          borderColor: tokens().borderStrong,
          boxShadow: "0 20px 56px rgba(0,0,0,0.45)",
          overflow: "hidden",
        }}
      >
        <View style={{ flex: 1, flexDirection: "column" }}>
          <View
            style={{
              height: 42,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingLeft: 16,
              paddingRight: 10,
              backgroundColor: tokens().chrome,
              borderBottomWidth: 1,
              borderColor: tokens().border,
              flexShrink: 0,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <SvgIcon
                name={props.icon}
                size={16}
                color={props.iconColor ? props.iconColor() : tokens().accent}
              />
              <Text
                style={{
                  color: tokens().text,
                  fontFamily: FONT_SANS,
                  fontSize: 13,
                  fontWeight: 700,
                }}
              >
                {t(props.title())}
              </Text>
            </View>
            <View
              onPress={props.onClose}
              role="button"
              accessibilityLabel={t("Close dialog")}
              tooltip={tip(t("Close dialog (Esc)"))}
              hoverStyle={{ backgroundColor: tokens().hover }}
              style={{
                width: 28,
                height: 28,
                borderRadius: uiRadius(5),
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <SvgIcon name="winClose" size={15} color={tokens().iconFg} />
            </View>
          </View>

          <View style={{ flex: 1, minHeight: 0 }}>{props.children}</View>

          <If when={Boolean(props.footer)}>
            <View
              style={{
                height: 48,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 8,
                paddingLeft: 16,
                paddingRight: 16,
                backgroundColor: tokens().headerBg,
                borderTopWidth: 1,
                borderColor: tokens().border,
                flexShrink: 0,
              }}
            >
              {props.footer}
            </View>
          </If>
        </View>
      </View>
    </Dialog>
  );
}

function ModalBtn(props: {
  label: string;
  tooltip?: string;
  primary?: boolean;
  danger?: boolean;
  testID?: string;
  onPress: () => void;
}) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      role="button"
      tooltip={tip(t(props.tooltip ?? props.label))}
      hoverStyle={{ opacity: 0.9 }}
      style={{
        height: 30,
        borderRadius: uiRadius(5),
        paddingLeft: 12,
        paddingRight: 12,
        backgroundColor: props.danger
          ? tokens().danger
          : props.primary
            ? tokens().primaryBtn
            : tokens().raised,
        borderWidth: props.primary || props.danger ? 0 : 1,
        borderColor: tokens().borderStrong,
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
      }}
    >
      <Text
        style={{
          color: props.danger
            ? "#ffffff"
            : props.primary
              ? tokens().primaryBtnFg
              : tokens().text,
          fontFamily: FONT_SANS,
          fontSize: 12,
          fontWeight: props.primary || props.danger ? 600 : 400,
          textAlignVertical: "center",
        }}
      >
        {t(props.label)}
      </Text>
    </View>
  );
}

function FieldBox(props: {
  label: string;
  value: () => string;
  placeholder?: string;
  mono?: boolean;
  masked?: boolean;
  testID?: string;
  onChange: (v: string) => void;
}) {
  return (
    <View style={{ gap: 4, flex: 1 }}>
      <Text
        style={{
          color: tokens().muted,
          fontFamily: FONT_SANS,
          fontSize: 11,
          fontWeight: 600,
        }}
      >
        {t(props.label)}
      </Text>
      <View
        style={{
          height: 30,
          borderRadius: uiRadius(5),
          paddingLeft: 8,
          paddingRight: 8,
          backgroundColor: tokens().surface,
          borderWidth: 1,
          borderColor: tokens().borderStrong,
          justifyContent: "center",
        }}
      >
        <Input
          testID={props.testID}
          masked={props.masked}
          value={props.value()}
          placeholder={props.placeholder ? t(props.placeholder) : undefined}
          onChange={(e) => props.onChange(e.value)}
          style={{
            height: 24,
            color: tokens().text,
            placeholderColor: tokens().faint,
            caretColor: tokens().accent,
            fontFamily: props.mono ? FONT_MONO : FONT_SANS,
            fontSize: 12,
            backgroundColor: "transparent",
          }}
        />
      </View>
    </View>
  );
}

function ChipBtn(props: {
  label: string;
  tooltip?: string;
  active?: () => boolean;
  testID?: string;
  onPress: () => void;
}) {
  const isAct = () => props.active?.() ?? false;
  return (
    <View
      testID={props.testID}
      accessibilityValue={props.testID ? { text: isAct() ? "active" : "inactive" } : undefined}
      onPress={props.onPress}
      role="button"
      tooltip={tip(props.tooltip ? t(props.tooltip) : tf("Select {label}", { label: t(props.label) }))}
      hoverStyle={{ backgroundColor: tokens().hover }}
      style={{
        height: 24,
        borderRadius: uiRadius(5),
        paddingLeft: 8,
        paddingRight: 8,
        backgroundColor: isAct() ? tokens().blueSoft : tokens().neutralPillBg,
        borderWidth: 1,
        borderColor: isAct() ? tokens().blueBorder : tokens().neutralPillBorder,
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
      }}
    >
      <Text
        style={{
          color: isAct() ? tokens().blue : tokens().text,
          fontFamily: FONT_MONO,
          fontSize: 11,
          fontWeight: isAct() ? 700 : 400,
          textAlignVertical: "center",
        }}
      >
        {t(props.label)}
      </Text>
    </View>
  );
}

// 1. Bulk Create Dialog
function BulkCreateDialog() {
  const isOpen = () => activeDialog()?.kind === "bulkCreate";
  const kind = signal<"folder" | "file">("folder");
  const text = signal("module-a\nmodule-b\nmodule-c");
  const parsedNames = () =>
    text()
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

  return (
    <ModalFrame
      open={isOpen}
      title={() => "Bulk Create Items"}
      icon="bulk"
      width={540}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Cancel" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label={tf("Create {n} Item(s)", { n: parsedNames().length })}
            primary
            onPress={() => {
              bulkCreateItems(parsedNames(), kind() === "folder");
              activeDialog.set(null);
            }}
          />
        </View>
      }
    >
      <View style={{ padding: 14, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: tokens().muted, fontSize: 12, fontWeight: 600 }}>
            {t("Type:")}
          </Text>
          <ChipBtn
            label="Folders"
            active={() => kind() === "folder"}
            onPress={() => kind.set("folder")}
          />
          <ChipBtn
            label="Files"
            active={() => kind() === "file"}
            onPress={() => kind.set("file")}
          />
          <View style={{ flex: 1 }} />
          <ChipBtn
            label="Preset: 01..04"
            onPress={() =>
              text.set(
                kind() === "folder"
                  ? "sprint-01\nsprint-02\nsprint-03\nsprint-04"
                  : "draft-01.md\ndraft-02.md\ndraft-03.md\ndraft-04.md",
              )
            }
          />
        </View>

        <View style={{ gap: 4 }}>
          <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 600 }}>
            {tf("One name per line (target: {path})", { path: currentPath(activePaneState()) })}
          </Text>
          <View
            style={{
              height: 120,
              padding: 8,
              backgroundColor: tokens().surface,
              borderWidth: 1,
              borderColor: tokens().borderStrong,
            }}
          >
            <Input
              value={text()}
              multiline
              onChange={(e) => text.set(e.value)}
              style={{
                flex: 1,
                color: tokens().text,
                caretColor: tokens().accent,
                fontFamily: FONT_MONO,
                fontSize: 12,
                backgroundColor: "transparent",
              }}
            />
          </View>
        </View>

        <View
          style={{
            padding: 8,
            backgroundColor: tokens().bandBg,
            borderWidth: 1,
            borderColor: tokens().border,
            gap: 4,
          }}
        >
          <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
            {tf("PREVIEW ({n} TO CREATE)", { n: parsedNames().length })}
          </Text>
          <Text style={{ color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
            {parsedNames().slice(0, 8).join(" · ") || t("No items entered")}
          </Text>
        </View>
      </View>
    </ModalFrame>
  );
}

// 2. Select / Unselect Group Dialog
function SelectGroupDialog() {
  const isOpen = () => activeDialog()?.kind === "selectGroup";
  const isSelectMode = () => {
    const d = activeDialog();
    return d?.kind === "selectGroup" ? d.mode === "select" : true;
  };
  const mask = signal("*.md; *.tsx");

  return (
    <ModalFrame
      open={isOpen}
      title={() =>
        isSelectMode() ? "Select Group by Pattern" : "Unselect Group by Pattern"
      }
      icon="filter"
      width={500}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Cancel" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label={isSelectMode() ? t("Select Matching") : t("Unselect Matching")}
            primary
            onPress={() => {
              applyGroupSelection(mask(), isSelectMode());
              activeDialog.set(null);
            }}
          />
        </View>
      }
    >
      <View style={{ padding: 14, gap: 12 }}>
        <FieldBox
          label="Wildcard Mask (use ; for multiple, | for exclusions)"
          value={() => mask()}
          placeholder="*.tsx; *.md | *.lock"
          mono
          onChange={(v) => mask.set(v)}
        />
        <View style={{ gap: 6 }}>
          <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
            {t("QUICK PRESETS")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {["*.md", "*.tsx; *.ts", "*.json; *.toml", "*.zip; *.pdf", "* | *.lock"].map(
              (preset) => (
                <ChipBtn
                  label={preset}
                  active={() => mask() === preset}
                  onPress={() => mask.set(preset)}
                />
              ),
            )}
          </View>
        </View>
      </View>
    </ModalFrame>
  );
}

// 3. Remote Connection Dialog (ADR 0063): Server (SFTP/FTP/FTPS/FTPES/WebDAV(S)/SMB)
//    and Peer Transfer (tailcat share / connect). Passwords are session-only.
function RemoteSftpDialog() {
  const isOpen = () => activeDialog()?.kind === "remoteSftp";
  const tab = signal<"server" | "peer">("server");
  const scheme = signal<RemoteScheme>("sftp");
  const label = signal("prod-web");
  const host = signal("10.0.4.18");
  const port = signal("22");
  const user = signal("prod-web");
  const password = signal("");
  const keyPath = signal("");
  const rootPath = signal("/var/www/owl");
  const testStatus = signal<{ ok: boolean; msg: string } | null>(null);
  const testing = signal(false);
  const connecting = signal(false);
  const shareDir = signal("");
  const shareRw = signal(false);
  const peerAddress = signal("");

  const isSftp = () => scheme() === "sftp";
  const schemeLabel = () =>
    REMOTE_SCHEMES.find((s) => s.scheme === scheme())?.label ?? "SFTP";

  /** Swap the port only while it still holds the previous scheme's default. */
  const pickScheme = (next: RemoteScheme) => {
    const prev = scheme();
    if (prev === next) return;
    const cur = parseInt(port(), 10);
    if (!port().trim() || Number.isNaN(cur) || cur === defaultRemotePort(prev)) {
      port.set(String(defaultRemotePort(next)));
    }
    scheme.set(next);
    testStatus.set(null);
  };

  const params = (): RemoteConnectParams => ({
    scheme: scheme(),
    host: host().trim(),
    port: parseInt(port(), 10) || defaultRemotePort(scheme()),
    user: user().trim(),
    remotePath: rootPath().trim() || "/",
    keyPath: isSftp() ? keyPath().trim() || undefined : undefined,
    password: isSftp() ? undefined : password() || undefined,
  });

  const validationError = (): string | null => {
    if (!host().trim()) return t("Host is required");
    if (isSftp() && !user().trim()) return t("SFTP requires a user name");
    if (scheme() === "smb" && !rootPath().replace(/[\\/]/g, "").trim()) {
      return t("SMB path must name a share (e.g. /share)");
    }
    return null;
  };

  const runTest = () => {
    const invalid = validationError();
    if (invalid) {
      testStatus.set({ ok: false, msg: invalid });
      return;
    }
    if (!backendLive()) {
      testStatus.set({
        ok: true,
        msg: isSftp()
          ? `SSH-2.0-OpenSSH · Handshake OK (${user()}@${host()}:${port()})`
          : tf("{scheme} handshake OK ({host}:{port})", {
              scheme: schemeLabel(),
              host: host(),
              port: port(),
            }),
      });
      return;
    }
    testing.set(true);
    testStatus.set(null);
    backend
      .testRemote(params())
      .then((res) => testStatus.set({ ok: true, msg: res.message }))
      .catch((err) => testStatus.set({ ok: false, msg: err.message }))
      .finally(() => testing.set(false));
  };

  const runConnect = () => {
    const invalid = validationError();
    if (invalid) {
      testStatus.set({ ok: false, msg: invalid });
      return;
    }
    connecting.set(true);
    const target = activePaneId();
    connectRemote(params(), target)
      .then((url) => {
        password.set("");
        pushToast(tf("Connecting {scheme}", { scheme: schemeLabel() }), url, "ok");
        activeDialog.set(null);
      })
      .catch((err) => testStatus.set({ ok: false, msg: err.message }))
      .finally(() => connecting.set(false));
  };

  const showPeer = () => {
    tab.set("peer");
    if (!shareDir()) shareDir.set(currentPath(activePaneState()));
    refreshTailcatStatus();
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() => t("Remote Connection")}
      icon="remote"
      iconColor={() => tokens().emerald}
      width={660}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <If when={tab() === "server"}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <ModalBtn
                testID="remote-test"
                label={testing() ? t("Testing...") : t("Test Connection")}
                onPress={runTest}
              />
              <ModalBtn
                testID="remote-save-bookmark"
                label="Save Bookmark"
                tooltip="Save host, port, user and path (never the password)"
                onPress={() => {
                  if (validationError()) {
                    testStatus.set({ ok: false, msg: validationError()! });
                    return;
                  }
                  saveRemoteBookmark({
                    id: `rm-${Date.now()}`,
                    label: label().trim() || `${user()}@${host()}`,
                    host: host().trim(),
                    port: parseInt(port(), 10) || defaultRemotePort(scheme()),
                    user: user().trim(),
                    remotePath: rootPath().trim() || "/",
                    keyPath: isSftp() ? keyPath().trim() : "",
                    scheme: scheme(),
                  });
                  pushToast(t("Saved remote bookmark"), host(), "ok");
                }}
              />
              <ModalBtn label="Cancel" onPress={() => activeDialog.set(null)} />
              <ModalBtn
                testID="remote-connect"
                label={
                  connecting()
                    ? t("Connecting...")
                    : tf("Connect {scheme}", { scheme: schemeLabel() })
                }
                primary
                onPress={runConnect}
              />
            </View>
          </If>
          <If when={tab() === "peer"}>
            <ModalBtn label="Close" onPress={() => activeDialog.set(null)} />
          </If>
        </View>
      }
    >
      <View style={{ padding: 14, gap: 12 }}>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <ChipBtn
            label="Server"
            testID="remote-tab-server"
            tooltip="Connect to an SFTP, FTP, WebDAV or SMB server"
            active={() => tab() === "server"}
            onPress={() => tab.set("server")}
          />
          <ChipBtn
            label="Peer Transfer"
            testID="remote-tab-peer"
            tooltip="Share a folder with, or connect to, another OwlCommander via tailcat"
            active={() => tab() === "peer"}
            onPress={showPeer}
          />
        </View>

        <If when={tab() === "server"}>
          <View style={{ gap: 12 }}>
            <View style={{ gap: 6 }}>
              <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
                {tf("SAVED BOOKMARKS ({n})", { n: remoteBookmarks().length })}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Each of={remoteBookmarks()} key={(bm) => bm.id}>
                  {(bm) => (
                    <View
                      onPress={() => {
                        const s = (bm().scheme || "sftp") as RemoteScheme;
                        scheme.set(
                          REMOTE_SCHEMES.some((x) => x.scheme === s) ? s : "sftp",
                        );
                        label.set(bm().label);
                        host.set(bm().host);
                        port.set(String(bm().port));
                        user.set(bm().user);
                        rootPath.set(bm().remotePath);
                        keyPath.set(bm().keyPath);
                        password.set("");
                        testStatus.set(null);
                      }}
                      role="button"
                      tooltip={tip(tf("Load {label} bookmark", { label: bm().label }))}
                      hoverStyle={{ backgroundColor: tokens().hover }}
                      style={{
                        minWidth: 160,
                        padding: 8,
                        borderRadius: uiRadius(5),
                        backgroundColor:
                          host() === bm().host ? tokens().emeraldSoft : tokens().surface,
                        borderWidth: 1,
                        borderColor:
                          host() === bm().host ? tokens().emeraldBorder : tokens().border,
                        gap: 2,
                        cursor: "pointer",
                      }}
                    >
                      <Text
                        style={{
                          numberOfLines: 1,
                          color: tokens().text,
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      >
                        {bm().label}
                      </Text>
                      <Text
                        style={{
                          numberOfLines: 1,
                          color: tokens().muted,
                          fontFamily: FONT_MONO,
                          fontSize: 10,
                        }}
                      >
                        {(bm().scheme || "sftp").toUpperCase()} · {bm().user}@{bm().host}:
                        {bm().port}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
                {t("PROTOCOL")}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Each of={REMOTE_SCHEMES} key={(s) => s.scheme}>
                  {(s) => (
                    <ChipBtn
                      label={s().label}
                      testID={`remote-scheme-${s().scheme}`}
                      tooltip={tf("Use {scheme} (default port {port})", {
                        scheme: s().label,
                        port: s().defaultPort,
                      })}
                      active={() => scheme() === s().scheme}
                      onPress={() => pickScheme(s().scheme)}
                    />
                  )}
                </Each>
              </View>
            </View>

            <View style={{ flexDirection: "row", gap: 10 }}>
              <FieldBox label="Label" value={() => label()} onChange={(v) => label.set(v)} />
              <FieldBox
                label="Host"
                testID="remote-host"
                value={() => host()}
                mono
                onChange={(v) => host.set(v)}
              />
              <View style={{ width: 80 }}>
                <FieldBox
                  label="Port"
                  testID="remote-port"
                  value={() => port()}
                  mono
                  onChange={(v) => port.set(v)}
                />
              </View>
              <FieldBox
                label="Username"
                testID="remote-user"
                value={() => user()}
                placeholder={isSftp() ? undefined : "anonymous"}
                mono
                onChange={(v) => user.set(v)}
              />
            </View>

            <View style={{ flexDirection: "row", gap: 10 }}>
              <If when={isSftp()}>
                <FieldBox
                  label="Identity Key (-i, optional)"
                  testID="remote-key"
                  value={() => keyPath()}
                  placeholder={t("C:\\Users\\...\\id_ed25519")}
                  mono
                  onChange={(v) => keyPath.set(v)}
                />
              </If>
              <If when={!isSftp()}>
                <FieldBox
                  label="Password (this session only)"
                  testID="remote-password"
                  value={() => password()}
                  masked
                  onChange={(v) => password.set(v)}
                />
              </If>
              <FieldBox
                label={scheme() === "smb" ? "Share / Path" : "Remote Root Path"}
                testID="remote-path"
                value={() => rootPath()}
                mono
                onChange={(v) => rootPath.set(v)}
              />
            </View>

            <Text testID="remote-auth-hint" style={{ color: tokens().faint, fontSize: 11 }}>
              {isSftp()
                ? t("Key-based auth via Windows OpenSSH; no password is stored.")
                : scheme() === "smb"
                  ? t("Leave user empty for guest / current Windows credentials. Opens as a UNC path.")
                  : t("Passwords stay in memory for this session only and are never saved.")}
            </Text>

            <If when={Boolean(testStatus())}>
              <View
                style={{
                  padding: 8,
                  borderRadius: uiRadius(5),
                  backgroundColor: testStatus()!.ok ? tokens().emeraldSoft : tokens().roseSoft,
                  borderWidth: 1,
                  borderColor: testStatus()!.ok ? tokens().emeraldBorder : tokens().roseBorder,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <SvgIcon
                  name={testStatus()!.ok ? "check" : "alert"}
                  size={14}
                  color={testStatus()!.ok ? tokens().emerald : tokens().danger}
                />
                <Text
                  style={{
                    flex: 1,
                    color: testStatus()!.ok ? tokens().emerald : tokens().danger,
                    fontFamily: FONT_MONO,
                    fontSize: 11,
                  }}
                >
                  {testStatus()!.msg}
                </Text>
              </View>
            </If>
          </View>
        </If>

        <If when={tab() === "peer"}>
          <View testID="peer-transfer" style={{ gap: 12 }}>
            <If when={tailcatAvailable() === false}>
              <View
                style={{
                  padding: 8,
                  borderRadius: uiRadius(5),
                  backgroundColor: tokens().roseSoft,
                  borderWidth: 1,
                  borderColor: tokens().roseBorder,
                }}
              >
                <Text style={{ color: tokens().danger, fontSize: 11 }}>
                  {t("tailcat.exe not found. Place it in the tools folder next to OwlCommander.")}
                </Text>
              </View>
            </If>

            <View
              style={{
                gap: 8,
                padding: 10,
                borderRadius: uiRadius(5),
                borderWidth: 1,
                borderColor: tokens().border,
              }}
            >
              <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
                {t("SHARE A FOLDER")}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
                <FieldBox
                  label="Folder"
                  testID="peer-share-dir"
                  value={() => shareDir()}
                  mono
                  onChange={(v) => shareDir.set(v)}
                />
                <ModalBtn
                  label="Use Current Folder"
                  tooltip="Share the folder shown in the active pane"
                  onPress={() => shareDir.set(currentPath(activePaneState()))}
                />
              </View>
              <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                <ChipBtn
                  label="Read-Only"
                  testID="peer-share-ro"
                  tooltip="Peers can browse and download only"
                  active={() => !shareRw()}
                  onPress={() => shareRw.set(false)}
                />
                <ChipBtn
                  label="Read-Write"
                  testID="peer-share-rw"
                  tooltip="Peers can also upload, rename and delete"
                  active={() => shareRw()}
                  onPress={() => shareRw.set(true)}
                />
                <View style={{ flex: 1 }} />
                <If when={!peerShare()}>
                  <ModalBtn
                    testID="peer-share-start"
                    label={peerShareBusy() ? t("Starting...") : t("Start Sharing")}
                    primary
                    onPress={() => {
                      startPeerShare(shareDir(), shareRw());
                    }}
                  />
                </If>
                <If when={Boolean(peerShare())}>
                  <ModalBtn
                    testID="peer-share-stop"
                    label="Stop Sharing"
                    danger
                    onPress={() => {
                      stopPeerShare();
                    }}
                  />
                </If>
              </View>
              <If when={Boolean(peerShare())}>
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Text
                    testID="peer-share-address"
                    style={{
                      flex: 1,
                      numberOfLines: 1,
                      color: tokens().emerald,
                      fontFamily: FONT_MONO,
                      fontSize: 11,
                    }}
                  >
                    {peerShare()?.address ?? ""}
                  </Text>
                  <ModalBtn
                    testID="peer-share-copy"
                    label="Copy Address"
                    tooltip="Copy the tc… address; anyone holding it can open this share"
                    onPress={copyPeerAddress}
                  />
                </View>
                <Text style={{ color: tokens().faint, fontSize: 11 }}>
                  {tf("Sharing {dir} ({mode}). Treat the address like a password.", {
                    dir: peerShare()?.dir ?? "",
                    mode: peerShare()?.readWrite ? t("read-write") : t("read-only"),
                  })}
                </Text>
              </If>
            </View>

            <View
              style={{
                gap: 8,
                padding: 10,
                borderRadius: uiRadius(5),
                borderWidth: 1,
                borderColor: tokens().border,
              }}
            >
              <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
                {t("CONNECT TO A PEER")}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
                <FieldBox
                  label="Peer Address"
                  testID="peer-address"
                  value={() => peerAddress()}
                  placeholder="tc…"
                  mono
                  onChange={(v) => peerAddress.set(v)}
                />
                <ModalBtn
                  testID="peer-connect"
                  label={peerConnectBusy() ? t("Connecting...") : t("Connect to Peer")}
                  primary
                  tooltip="Open the peer's shared folder in the other pane"
                  onPress={() => {
                    connectToPeer(peerAddress());
                  }}
                />
              </View>
              <If when={Boolean(peerError())}>
                <Text testID="peer-error" style={{ color: tokens().danger, fontSize: 11 }}>
                  {peerError() ?? ""}
                </Text>
              </If>
              <Each of={peerConnections()} key={(p) => String(p.id)}>
                {(p) => (
                  <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                    <Text
                      style={{
                        flex: 1,
                        color: tokens().text,
                        fontFamily: FONT_MONO,
                        fontSize: 11,
                      }}
                    >
                      {p().url}
                    </Text>
                    <ModalBtn
                      label="Open"
                      tooltip="Open this peer in the other pane"
                      onPress={() => navigatePane(otherPaneId(), p().url)}
                    />
                    <ModalBtn
                      testID={`peer-disconnect-${p().id}`}
                      label="Disconnect"
                      tooltip="Stop forwarding to this peer"
                      onPress={() => {
                        disconnectPeer(p().id);
                      }}
                    />
                  </View>
                )}
              </Each>
            </View>
          </View>
        </If>
      </View>
    </ModalFrame>
  );
}

// 4. Shell Command Dialog (Real cmd execution with $0..$9 / $@ expansion & streaming)
function ShellCommandDialog() {
  const isOpen = () => activeDialog()?.kind === "shellCommand";
  const cmd = signal("git status -sb");
  const running = signal(false);
  const output = signal<string[]>([
        t("Ready in active directory. Use $0..$9 or $@ for selected files."),
  ]);

  const runCmd = () => {
    const raw = cmd().trim();
    if (!raw) return;
    const pane = activePaneState();
    const cwd = currentPath(pane);
    const selectedPaths = sortedEntries(pane)
      .filter((e) => pane.selectedNames.includes(e.name))
      .map((e) => entryFullPath(cwd, e));

    if (!backendLive()) {
      const sel = activeSelectedEntry()?.name ?? "";
      const resolved = raw
        .replace(/\$0/g, sel)
        .replace(/\$@/g, pane.selectedNames.join(" "))
        .replace(/\$d/g, cwd);
      output.update((prev) => [
        ...prev,
        `> ${resolved}`,
        `[mock-shell] Executed cleanly (exit 0) · target=${sel || cwd}`,
      ]);
      addLog(`[shell] ${resolved}`);
      return;
    }

    const runId = `sh-${Date.now()}`;
    running.set(true);
    output.update((prev) => [...prev, `PS ${cwd}> ${raw}`]);
    const unsub = backend.on("shell.output", (ev: any) => {
      if (ev.runId === runId) {
        output.update((prev) => [
          ...prev.slice(-200),
          ev.stream === "stderr" ? `[stderr] ${ev.line}` : ev.line,
        ]);
      }
    });
    backend
      .execShell({ command: raw, cwd, selectedPaths, runId })
      .then((res) => {
        output.update((prev) => [...prev, `[exit ${res.exitCode}]`]);
        addLog(`[shell] ${raw} (exit ${res.exitCode})`);
        refreshPane(activePaneId());
      })
      .catch((err) => {
        output.update((prev) => [...prev, `[error] ${err.message}`]);
      })
      .finally(() => {
        unsub();
        running.set(false);
      });
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() => "Shell Command (:)"}
      icon="terminal"
      width={640}
      height={440}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Clear" onPress={() => output.set([])} />
          <ModalBtn label="Close" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label={running() ? t("Running...") : t("Run Command")}
            primary
            onPress={runCmd}
          />
        </View>
      }
    >
      <View style={{ flex: 1, padding: 14, gap: 10 }}>
        <View
          style={{
            padding: 8,
            backgroundColor: tokens().surface,
            borderWidth: 1,
            borderColor: tokens().border,
            flexDirection: "row",
            justifyContent: "space-between",
          }}
        >
          <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 600 }}>
            {t("Working Dir:")}
          </Text>
          <Text style={{ color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
            {currentPath(activePaneState())}
          </Text>
        </View>

        <View style={{ flexDirection: "row", gap: 6 }}>
          <FieldBox
            label="Command"
            value={() => cmd()}
            mono
            onChange={(v) => cmd.set(v)}
          />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
            {t("MACROS:")}
          </Text>
          {[
            { tok: "$0", tip: "Primary selected" },
            { tok: "$@", tip: "All selected" },
            { tok: "$1", tip: "Second selected" },
          ].map((m) => (
            <ChipBtn
              label={`${m.tok} ${t(m.tip)}`}
              onPress={() => cmd.update((c) => `${c} ${m.tok}`)}
            />
          ))}
        </View>

        <Scroll
          onScroll={() => clearActiveTooltip()}
          onWheel={() => clearActiveTooltip()}
          style={{
            flex: 1,
            backgroundColor: tokens().chrome,
            borderWidth: 1,
            borderColor: tokens().border,
          }}
          contentStyle={{ padding: 10, gap: 4 }}
        >
          <Each of={output()} key={(_, i) => i}>
            {(line) => (
              <Text style={{ color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
                {line()}
              </Text>
            )}
          </Each>
        </Scroll>
      </View>
    </ModalFrame>
  );
}

// 6. Bulk Rename Dialog
function BulkRenameDialog() {
  const isOpen = () => activeDialog()?.kind === "bulkRename";
  const findText = signal("");
  const replaceText = signal("");
  const caseMode = signal<"keep" | "lower" | "upper">("keep");
  const useCounter = signal<boolean>(false);
  const counterStart = signal("1");

  const targets = () => {
    const pane = activePaneState();
    const list = sortedEntries(pane);
    const sel = list.filter((e) => pane.selectedNames.includes(e.name));
    return sel.length > 0 ? sel : list.slice(0, 8);
  };

  const previews = () => {
    const f = findText();
    const r = replaceText();
    const cm = caseMode();
    const start = Math.max(0, parseInt(counterStart(), 10) || 1);
    return targets().map((e, idx) => {
      let next = e.name;
      if (f) next = next.split(f).join(r);
      if (cm === "lower") next = next.toLowerCase();
      if (cm === "upper") next = next.toUpperCase();
      if (useCounter()) {
        const num = String(start + idx).padStart(2, "0");
        next = `${num}_${next}`;
      }
      return { oldName: e.name, newName: next };
    });
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() => "Bulk Rename"}
      icon="rename"
      width={660}
      height={470}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Cancel" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label="Apply Rename"
            primary
            onPress={() => {
              applyBulkRename(previews());
              activeDialog.set(null);
            }}
          />
        </View>
      }
    >
      <View style={{ flex: 1, padding: 14, gap: 10 }}>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <FieldBox
            label="Find"
            value={() => findText()}
            placeholder="e.g. owl-"
            mono
            onChange={(v) => findText.set(v)}
          />
          <FieldBox
            label="Replace With"
            value={() => replaceText()}
            placeholder="e.g. duck-"
            mono
            onChange={(v) => replaceText.set(v)}
          />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 600 }}>
            {t("Case:")}
          </Text>
          <ChipBtn
            label="Keep"
            active={() => caseMode() === "keep"}
            onPress={() => caseMode.set("keep")}
          />
          <ChipBtn
            label="lowercase"
            active={() => caseMode() === "lower"}
            onPress={() => caseMode.set("lower")}
          />
          <ChipBtn
            label="UPPERCASE"
            active={() => caseMode() === "upper"}
            onPress={() => caseMode.set("upper")}
          />
          <View style={{ width: 1, height: 16, backgroundColor: tokens().border }} />
          <ChipBtn
            label={useCounter() ? t("Counter: ON") : t("Counter: OFF")}
            active={() => useCounter()}
            onPress={() => useCounter.update((v) => !v)}
          />
          <View style={{ width: 64 }}>
            <Input
              value={counterStart()}
              onChange={(e) => counterStart.set(e.value)}
              style={{
                height: 24,
                paddingLeft: 6,
                paddingRight: 6,
                backgroundColor: tokens().surface,
                borderWidth: 1,
                borderColor: tokens().borderStrong,
                color: tokens().text,
                fontFamily: FONT_MONO,
                fontSize: 11,
              }}
            />
          </View>
        </View>

        <View
          style={{
            flex: 1,
            borderWidth: 1,
            borderColor: tokens().border,
            backgroundColor: tokens().surface,
          }}
        >
          <View
            style={{
              height: 26,
              flexDirection: "row",
              alignItems: "center",
              paddingLeft: 10,
              paddingRight: 10,
              backgroundColor: tokens().headerBg,
              borderBottomWidth: 1,
              borderColor: tokens().border,
            }}
          >
            <Text style={{ flex: 1, color: tokens().muted, fontSize: 11, fontWeight: 700 }}>
              {t("Original Name")}
            </Text>
            <Text style={{ width: 24, color: tokens().muted, fontSize: 11 }}>-&gt;</Text>
            <Text style={{ flex: 1, color: tokens().muted, fontSize: 11, fontWeight: 700 }}>
              {t("New Name")}
            </Text>
          </View>
          <Scroll onScroll={() => clearActiveTooltip()} onWheel={() => clearActiveTooltip()} style={{ flex: 1 }}>
            <Each of={previews()} key={(p) => p.oldName}>
              {(row) => {
                const changed = () => row().oldName !== row().newName;
                return (
                  <View
                    style={{
                      height: 28,
                      flexDirection: "row",
                      alignItems: "center",
                      paddingLeft: 10,
                      paddingRight: 10,
                      backgroundColor: changed() ? tokens().emeraldSoft : "transparent",
                      borderBottomWidth: 1,
                      borderColor: tokens().gridLine,
                    }}
                  >
                    <Text
                      style={{
                        flex: 1,
                        numberOfLines: 1,
                        color: tokens().muted,
                        fontFamily: FONT_MONO,
                        fontSize: 11,
                      }}
                    >
                      {row().oldName}
                    </Text>
                    <Text style={{ width: 24, color: tokens().muted, fontSize: 11 }}>-&gt;</Text>
                    <Text
                      style={{
                        flex: 1,
                        numberOfLines: 1,
                        color: changed() ? tokens().emerald : tokens().text,
                        fontFamily: FONT_MONO,
                        fontSize: 11,
                        fontWeight: changed() ? 700 : 400,
                      }}
                    >
                      {row().newName}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </Scroll>
        </View>
      </View>
    </ModalFrame>
  );
}

// 7. Pack Files & Extract Archive Dialog
function PackExtractDialog() {
  const isPack = () => activeDialog()?.kind === "packFiles";
  const isExtract = () => activeDialog()?.kind === "extractArchive";
  const isOpen = () => isPack() || isExtract();
  const initialFmt = defaultPackFormat() === "TAR.GZ" ? "TAR.GZ" : "ZIP";
  const format = signal<"ZIP" | "TAR.GZ">(initialFmt);
  const dest = signal(`owl-bundle.${initialFmt.toLowerCase()}`);
  const extractDir = signal("");

  const resolvedExtractDir = () => {
    if (extractDir().trim()) return extractDir().trim();
    const base = currentPath(activePaneState());
    if (base.startsWith("archive://")) {
      const zipPart = base.slice("archive://".length).split("!")[0].replace(/\//g, "\\");
      return zipPart.replace(/\.zip$/i, "_extracted");
    }
    const sel = activeSelectedEntry()?.name ?? "extracted";
    return joinPath(base, sel.replace(/\.zip$/i, "_extracted"));
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() => (isPack() ? "Pack Files into Archive" : "Extract Archive")}
      icon={isPack() ? "zip" : "extract"}
      iconColor={() => tokens().violet}
      width={560}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Cancel" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label={isPack() ? "Create Archive" : "Extract Now"}
            primary
            onPress={() => {
              if (isPack()) {
                createMockArchive(dest(), format());
              } else if (backendLive()) {
                const base = currentPath(activePaneState());
                const arcPath = base.startsWith("archive://")
                  ? base.slice("archive://".length).split("!")[0]
                  : activeSelectedEntry()
                    ? entryFullPath(base, activeSelectedEntry()!)
                    : base;
                const targetDir = resolvedExtractDir();
                backend
                  .extractArchive(arcPath, targetDir)
                  .then((res) => {
                    pushToast(
                      tf("Extracted {n} file(s)", { n: res.extracted }),
                      res.destDir,
                      "ok",
                    );
                    addLog(`[archive] extracted ${arcPath} -> ${res.destDir}`);
                    refreshAllVisiblePanes();
                  })
                  .catch((err) =>
                    pushToast(t("Extract failed"), err.message, "danger"),
                  );
              } else {
                pushToast(
                  t("Extracted archive"),
                  tf("Into {path}", { path: resolvedExtractDir() }),
                  "ok",
                );
              }
              activeDialog.set(null);
            }}
          />
        </View>
      }
    >
      <View style={{ padding: 14, gap: 12 }}>
        <FieldBox
          label={isPack() ? "Destination Archive Name" : "Extract Destination Folder"}
          value={() => (isPack() ? dest() : resolvedExtractDir())}
          mono
          onChange={(v) => (isPack() ? dest.set(v) : extractDir.set(v))}
        />

        <If when={isPack()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ width: 88, color: tokens().muted, fontSize: 11, fontWeight: 600 }}>
              {t("Format")}:
            </Text>
            {(["ZIP", "TAR.GZ"] as const).map((fmt) => (
              <ChipBtn
                label={fmt}
                active={() => format() === fmt}
                onPress={() => {
                  format.set(fmt);
                  dest.set(`owl-bundle.${fmt.toLowerCase()}`);
                }}
              />
            ))}
          </View>
        </If>

        <View
          style={{
            padding: 10,
            backgroundColor: tokens().surface,
            borderWidth: 1,
            borderColor: tokens().border,
            gap: 4,
          }}
        >
          <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
            {tf("SELECTED ITEMS ({n})", { n: activePaneState().selectedNames.length || 1 })}
          </Text>
          <Text style={{ color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
            {activePaneState().selectedNames.join(", ") ||
              activeSelectedEntry()?.name ||
              "archive.zip"}
          </Text>
        </View>
      </View>
    </ModalFrame>
  );
}

// 8. Synchronize Directories Dialog (Real tree diff + dispatched sync)
function SyncDirsDialog() {
  const isOpen = () => activeDialog()?.kind === "syncDirs";
  const rows = signal<SyncRowDto[]>([]);
  const comparing = signal(false);
  const syncing = signal(false);

  const leftPath = () => getPaneState(allPaneIds()[0] ?? activePaneId()).path;
  const rightPath = () =>
    getPaneState(allPaneIds()[1] ?? allPaneIds()[0] ?? activePaneId()).path;

  const runCompare = () => {
    if (!backendLive()) {
      rows.set([
        {
          relPath: "AGENTS.md",
          leftSize: "6.2 KB",
          rightSize: "missing",
          leftBytes: 6348,
          rightBytes: 0,
          action: "copy_right",
          leftPath: joinPath(leftPath(), "AGENTS.md"),
          rightPath: joinPath(rightPath(), "AGENTS.md"),
        },
        {
          relPath: "App.tsx",
          leftSize: "missing",
          rightSize: "16.0 KB",
          leftBytes: 0,
          rightBytes: 16420,
          action: "copy_left",
          leftPath: joinPath(leftPath(), "App.tsx"),
          rightPath: joinPath(rightPath(), "App.tsx"),
        },
      ]);
      pushToast(t("Compared directories"), tf("{n} difference(s) found", { n: 2 }), "info");
      return;
    }
    comparing.set(true);
    backend
      .syncCompare(leftPath(), rightPath())
      .then((res) => {
        rows.set(res.rows);
        const diffs = res.rows.filter((r) => r.action !== "equal").length;
        pushToast(t("Compared directories"), tf("{n} difference(s) found", { n: diffs }), "info");
      })
      .catch((err) => pushToast(t("Compare failed"), err.message, "danger"))
      .finally(() => comparing.set(false));
  };

  const actionable = () => rows().filter((r) => r.action === "copy_right" || r.action === "copy_left");

  const runSync = () => {
    const acts = actionable();
    if (acts.length === 0) {
      pushToast(t("Directories are already synchronized"), undefined, "info");
      return;
    }
    if (!backendLive()) {
      pushToast(t("Synchronized directories"), tf("{n} item(s)", { n: acts.length }), "ok");
      activeDialog.set(null);
      return;
    }
    syncing.set(true);
    const payload = acts.map((r) => {
      if (r.action === "copy_right") {
        const destDir = r.rightPath.replace(/\\[^\\]+$/, "");
        return { source: r.leftPath, destDir };
      }
      const destDir = r.leftPath.replace(/\\[^\\]+$/, "");
      return { source: r.rightPath, destDir };
    });
    backend
      .syncExecute(payload)
      .then((res) => {
        pushToast(t("Synchronized directories"), tf("{n} file(s) synced", { n: res.synced }), "ok");
        refreshAllVisiblePanes();
        activeDialog.set(null);
      })
      .catch((err) => pushToast(t("Sync failed"), err.message, "danger"))
      .finally(() => syncing.set(false));
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() => "Synchronize Directories"}
      icon="sync"
      iconColor={() => tokens().emerald}
      width={700}
      height={470}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label={comparing() ? t("Comparing...") : t("Compare")} onPress={runCompare} />
          <ModalBtn label={t("Close")} onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label={syncing() ? t("Syncing...") : tf("Synchronize ({n})", { n: actionable().length })}
            primary
            onPress={runSync}
          />
        </View>
      }
    >
      <View style={{ flex: 1, padding: 14, gap: 10 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View
            style={{
              flex: 1,
              padding: 8,
              backgroundColor: tokens().surface,
              borderWidth: 1,
              borderColor: tokens().border,
            }}
          >
            <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>{t("LEFT")}</Text>
            <Text style={{ numberOfLines: 1, color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
              {leftPath()}
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              padding: 8,
              backgroundColor: tokens().surface,
              borderWidth: 1,
              borderColor: tokens().border,
            }}
          >
            <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>{t("RIGHT")}</Text>
            <Text style={{ numberOfLines: 1, color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
              {rightPath()}
            </Text>
          </View>
        </View>

        <View
          style={{
            flex: 1,
            borderWidth: 1,
            borderColor: tokens().border,
            backgroundColor: tokens().surface,
          }}
        >
          <View
            style={{
              height: 26,
              flexDirection: "row",
              alignItems: "center",
              paddingLeft: 10,
              paddingRight: 10,
              backgroundColor: tokens().headerBg,
              borderBottomWidth: 1,
              borderColor: tokens().border,
            }}
          >
            <Text style={{ flex: 1, color: tokens().muted, fontSize: 11, fontWeight: 700 }}>{t("File")}</Text>
            <Text style={{ width: 84, color: tokens().muted, fontSize: 11, fontWeight: 700, textAlign: "right" }}>{t("Left")}</Text>
            <Text style={{ width: 52, color: tokens().muted, fontSize: 11, fontWeight: 700, textAlign: "center" }}>{t("Action")}</Text>
            <Text style={{ width: 84, color: tokens().muted, fontSize: 11, fontWeight: 700 }}>{t("Right")}</Text>
          </View>
          <Scroll onScroll={() => clearActiveTooltip()} onWheel={() => clearActiveTooltip()} style={{ flex: 1 }}>
            <If
              when={rows().length > 0}
              else={
                <View style={{ padding: 24, alignItems: "center" }}>
                  <Text style={{ color: tokens().muted, fontSize: 12 }}>
                    {t("Click \"Compare\" to diff left and right pane directories.")}
                  </Text>
                </View>
              }
            >
              <Each of={rows()} key={(r) => r.relPath}>
                {(r) => (
                  <View
                    style={{
                      height: 28,
                      flexDirection: "row",
                      alignItems: "center",
                      paddingLeft: 10,
                      paddingRight: 10,
                      borderBottomWidth: 1,
                      borderColor: tokens().gridLine,
                    }}
                  >
                    <Text style={{ flex: 1, numberOfLines: 1, color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
                      {r().relPath}
                    </Text>
                    <Text style={{ width: 84, color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11, textAlign: "right" }}>
                      {r().leftSize}
                    </Text>
                    <Text
                      style={{
                        width: 52,
                        color:
                          r().action === "copy_right"
                            ? tokens().emerald
                            : r().action === "copy_left"
                              ? tokens().blue
                              : r().action === "conflict"
                                ? tokens().rose
                                : tokens().muted,
                        fontFamily: FONT_MONO,
                        fontSize: 12,
                        fontWeight: 700,
                        textAlign: "center",
                      }}
                    >
                      {r().action === "copy_right"
                        ? "->"
                        : r().action === "copy_left"
                          ? "<-"
                          : r().action === "conflict"
                            ? "!="
                            : "="}
                    </Text>
                    <Text style={{ width: 84, color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>
                      {r().rightSize}
                    </Text>
                  </View>
                )}
              </Each>
            </If>
          </Scroll>
        </View>
      </View>
    </ModalFrame>
  );
}

// 9. Compare Contents Dialog (Real line-by-line diff)
function CompareContentsDialog() {
  const isOpen = () => activeDialog()?.kind === "compareContents";
  const mode = signal<"side" | "unified">("side");
  const leftFile = signal("");
  const rightFile = signal("");
  const lines = signal<DiffLineDto[]>([
    { ln: 1, kind: "eq", left: "Select two files and click Diff.", right: "Select two files and click Diff." },
  ]);

  const initDefaults = () => {
    const ids = allPaneIds();
    const p1 = getPaneState(ids[0] ?? activePaneId());
    const p2 = getPaneState(ids[1] ?? ids[0] ?? activePaneId());
    const f1 = sortedEntries(p1).find((e) => p1.selectedNames.includes(e.name) && e.kind === "file");
    const f2 = sortedEntries(p2).find((e) => p2.selectedNames.includes(e.name) && e.kind === "file");
    if (!leftFile() && f1) leftFile.set(entryFullPath(currentPath(p1), f1));
    if (!rightFile() && f2) rightFile.set(entryFullPath(currentPath(p2), f2));
  };

  const runDiff = () => {
    initDefaults();
    if (!backendLive()) {
      lines.set([
        { ln: 1, kind: "eq", left: "export const FONT_MONO = 'Consolas';", right: "export const FONT_MONO = 'Consolas';" },
        { ln: 2, kind: "del", left: "tabWidth: 4,", right: "" },
        { ln: 3, kind: "add", left: "", right: "tabWidth: 2," },
      ]);
      return;
    }
    backend
      .diffFiles(leftFile(), rightFile())
      .then((res) => lines.set(res.lines))
      .catch((err) => pushToast(t("Diff failed"), err.message, "danger"));
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() => "Compare File Contents"}
      icon="compare"
      width={740}
      height={500}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ChipBtn label="Side-by-Side" active={() => mode() === "side"} onPress={() => mode.set("side")} />
          <ChipBtn label="Unified Diff" active={() => mode() === "unified"} onPress={() => mode.set("unified")} />
          <View style={{ flex: 1 }} />
          <ModalBtn label="Run Diff" primary onPress={runDiff} />
          <ModalBtn label="Close" onPress={() => activeDialog.set(null)} />
        </View>
      }
    >
      <View style={{ flex: 1, padding: 14, gap: 8 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <FieldBox
            label="Left File"
            value={() => {
              if (isOpen() && !leftFile()) initDefaults();
              return leftFile();
            }}
            mono
            onChange={(v) => leftFile.set(v)}
          />
          <FieldBox
            label="Right File"
            value={() => rightFile()}
            mono
            onChange={(v) => rightFile.set(v)}
          />
        </View>

        <View
          style={{
            flex: 1,
            borderWidth: 1,
            borderColor: tokens().border,
            backgroundColor: tokens().surface,
          }}
        >
          <Scroll onScroll={() => clearActiveTooltip()} onWheel={() => clearActiveTooltip()} style={{ flex: 1 }}>
            <Each of={lines()} key={(r) => r.ln}>
              {(row) => (
                <View
                  style={{
                    minHeight: 24,
                    flexDirection: "row",
                    alignItems: "center",
                    backgroundColor:
                      row().kind === "add"
                        ? tokens().emeraldSoft
                        : row().kind === "del"
                          ? tokens().roseSoft
                          : "transparent",
                    borderBottomWidth: 1,
                    borderColor: tokens().gridLine,
                  }}
                >
                  <Text
                    style={{
                      width: 34,
                      paddingRight: 6,
                      color: tokens().muted,
                      fontFamily: FONT_MONO,
                      fontSize: 10,
                      textAlign: "right",
                      borderRightWidth: 1,
                      borderColor: tokens().gridLine,
                    }}
                  >
                    {row().ln}
                  </Text>
                  <Text
                    style={{
                      width: 20,
                      color:
                        row().kind === "add"
                          ? tokens().emerald
                          : row().kind === "del"
                            ? tokens().rose
                            : tokens().muted,
                      fontFamily: FONT_MONO,
                      fontSize: 11,
                      fontWeight: 700,
                      textAlign: "center",
                    }}
                  >
                    {row().kind === "add" ? "+" : row().kind === "del" ? "-" : " "}
                  </Text>
                  <If
                    when={mode() === "side"}
                    else={
                      <Text style={{ flex: 1, paddingLeft: 6, color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
                        {row().right || row().left}
                      </Text>
                    }
                  >
                    <View style={{ flex: 1, flexDirection: "row" }}>
                      <Text
                        style={{
                          flex: 1,
                          paddingLeft: 6,
                          paddingRight: 6,
                          color: tokens().text,
                          fontFamily: FONT_MONO,
                          fontSize: 11,
                          borderRightWidth: 1,
                          borderColor: tokens().gridLine,
                        }}
                      >
                        {row().left}
                      </Text>
                      <Text
                        style={{
                          flex: 1,
                          paddingLeft: 8,
                          paddingRight: 6,
                          color: tokens().text,
                          fontFamily: FONT_MONO,
                          fontSize: 11,
                        }}
                      >
                        {row().right}
                      </Text>
                    </View>
                  </If>
                </View>
              )}
            </Each>
          </Scroll>
        </View>
      </View>
    </ModalFrame>
  );
}

// 10. Checksums (Create / Verify) Dialog (Real SHA-256 / SHA-1 / MD5 / CRC32)
function ChecksumsDialog() {
  const isOpen = () => activeDialog()?.kind === "checksums";
  const isVerify = () => {
    const d = activeDialog();
    return d?.kind === "checksums" && d.mode === "verify";
  };
  const algo = signal<"SHA-256" | "SHA-1" | "MD5" | "CRC32">(defaultChecksumAlgo());
  const rows = signal<ChecksumRowDto[]>([]);
  const computing = signal(false);

  const computeNow = (writeManifest: boolean) => {
    const pane = activePaneState();
    const dir = currentPath(pane);
    const list = sortedEntries(pane).filter((e) => e.kind === "file");
    const sel = list.filter((e) => pane.selectedNames.includes(e.name));
    const targets = sel.length > 0 ? sel : list.slice(0, 12);

    if (!backendLive()) {
      rows.set(
        targets.map((e, i) => ({
          name: e.name,
          path: joinPath(dir, e.name),
          hash:
            algo() === "CRC32"
              ? `9f4a${(1024 + i * 73).toString(16)}`
              : `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b8${i}5`,
          status: "ok",
        })),
      );
      pushToast(tf("Computed {algo} checksums", { algo: algo() }), tf("{n} file(s)", { n: targets.length }), "ok");
      return;
    }

    computing.set(true);
    if (isVerify()) {
      const manifest = activeSelectedEntry()
        ? entryFullPath(dir, activeSelectedEntry()!)
        : joinPath(dir, "checksums.sha256");
      backend
        .verifyChecksums(manifest)
        .then((res) => {
          rows.set(res.rows);
          const okCount = res.rows.filter((r) => r.status === "ok").length;
          pushToast(t("Verified manifest"), tf("{ok}/{n} OK", { ok: okCount, n: res.rows.length }), okCount === res.rows.length ? "ok" : "warn");
        })
        .catch((err) => pushToast(t("Verify failed"), err.message, "danger"))
        .finally(() => computing.set(false));
      return;
    }

    const paths = targets.map((e) => entryFullPath(dir, e));
    backend
      .computeChecksums(paths, algo(), writeManifest ? dir : undefined)
      .then((res) => {
        rows.set(res.rows);
        if (res.manifestPath) {
          pushToast(tf("Wrote {algo} manifest", { algo: algo() }), res.manifestPath, "ok");
          refreshPane(activePaneId());
        } else {
          pushToast(tf("Computed {algo}", { algo: algo() }), tf("{n} file(s)", { n: res.rows.length }), "ok");
        }
      })
      .catch((err) => pushToast(t("Checksum failed"), err.message, "danger"))
      .finally(() => computing.set(false));
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() => (isVerify() ? "Verify Checksums" : "Create Checksums")}
      icon="checksum"
      iconColor={() => tokens().emerald}
      width={700}
      height={460}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn
            label="Copy Digest"
            onPress={() => {
              const txt = rows()
                .map((r) => `${r.hash}  ${r.name}`)
                .join("\n");
              copyTextToClipboard(txt || t("No digests yet"), t("Copied checksums"));
            }}
          />
          <ModalBtn
            label={computing() ? t("Hashing...") : isVerify() ? t("Verify Manifest") : t("Compute")}
            onPress={() => computeNow(false)}
          />
          <If when={!isVerify()}>
            <ModalBtn
              label="Write Manifest"
              primary
              onPress={() => computeNow(true)}
            />
          </If>
          <ModalBtn label="Close" onPress={() => activeDialog.set(null)} />
        </View>
      }
    >
      <View style={{ flex: 1, padding: 14, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 600 }}>
            {t("Algorithm:")}
          </Text>
          {(["SHA-256", "SHA-1", "MD5", "CRC32"] as const).map((a) => (
            <ChipBtn label={a} active={() => algo() === a} onPress={() => algo.set(a)} />
          ))}
        </View>

        <View
          style={{
            flex: 1,
            borderWidth: 1,
            borderColor: tokens().border,
            backgroundColor: tokens().surface,
          }}
        >
          <Scroll onScroll={() => clearActiveTooltip()} onWheel={() => clearActiveTooltip()} style={{ flex: 1 }}>
            <If
              when={rows().length > 0}
              else={
                <View style={{ padding: 24, alignItems: "center" }}>
                  <Text style={{ color: tokens().muted, fontSize: 12 }}>
                    {isVerify()
                      ? t("Select a .sha256 / .md5 / .sfv manifest and click Verify Manifest.")
                      : t("Click Compute or Write Manifest to hash selected files.")}
                  </Text>
                </View>
              }
            >
              <Each of={rows()} key={(r) => r.name}>
                {(row) => (
                  <View
                    style={{
                      height: 30,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingLeft: 10,
                      paddingRight: 10,
                      borderBottomWidth: 1,
                      borderColor: tokens().gridLine,
                    }}
                  >
                    <Text style={{ width: 148, numberOfLines: 1, color: tokens().text, fontSize: 11, fontWeight: 600 }}>
                      {row().name}
                    </Text>
                    <Text style={{ flex: 1, numberOfLines: 1, color: tokens().muted, fontFamily: FONT_MONO, fontSize: 10 }}>
                      {row().hash}
                    </Text>
                    <View
                      style={{
                        height: 18,
                        paddingLeft: 6,
                        paddingRight: 6,
                        backgroundColor:
                          row().status === "ok"
                            ? tokens().emeraldSoft
                            : tokens().roseSoft,
                        borderWidth: 1,
                        borderColor:
                          row().status === "ok"
                            ? tokens().emeraldBorder
                            : tokens().roseBorder,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          color:
                            row().status === "ok"
                              ? tokens().emerald
                              : tokens().danger,
                          fontFamily: FONT_MONO,
                          fontSize: 10,
                          fontWeight: 700,
                        }}
                      >
                        {row().status.toUpperCase()}
                      </Text>
                    </View>
                  </View>
                )}
              </Each>
            </If>
          </Scroll>
        </View>
      </View>
    </ModalFrame>
  );
}

// 11. Split File Dialog (Real binary chunk splitting + .crc)
function SplitFileDialog() {
  const isOpen = () => activeDialog()?.kind === "splitFile";
  const initPreset = (): "10 MB" | "100 MB" | "700 MB" | "Custom" => {
    const mb = defaultSplitChunkMb();
    if (mb === 10) return "10 MB";
    if (mb === 100) return "100 MB";
    if (mb === 700) return "700 MB";
    return "Custom";
  };
  const partPreset = signal<"10 MB" | "100 MB" | "700 MB" | "Custom">(initPreset());
  const customMb = signal(String(defaultSplitChunkMb()));
  const targetName = () => activeSelectedEntry()?.name ?? "file.bin";

  const partBytes = () => {
    if (partPreset() === "10 MB") return 10 * 1024 * 1024;
    if (partPreset() === "100 MB") return 100 * 1024 * 1024;
    if (partPreset() === "700 MB") return 700 * 1024 * 1024;
    const mb = Math.max(1, parseInt(customMb(), 10) || 10);
    return mb * 1024 * 1024;
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() => "Split File into Parts"}
      icon="splitFile"
      width={520}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Cancel" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label="Split File"
            primary
            onPress={() => {
              const e = activeSelectedEntry();
              if (backendLive() && e) {
                const full = entryFullPath(currentPath(activePaneState()), e);
                backend
                  .splitFile(full, partBytes())
                  .then((res) => {
                    pushToast(
                      tf("Split {name}", { name: e.name }),
                      tf("Created {n} files (.001.. + .crc)", { n: res.parts.length }),
                      "ok",
                    );
                    refreshPane(activePaneId());
                  })
                  .catch((err) =>
                      pushToast(t("Split failed"), err.message, "danger"),
                  );
              } else {
                pushToast(
                  tf("Split {name}", { name: targetName() }),
                  tf("Created .001, .002, .crc ({preset})", { preset: partPreset() }),
                  "ok",
                );
              }
              activeDialog.set(null);
            }}
          />
        </View>
      }
    >
      <View style={{ padding: 14, gap: 12 }}>
        <View
          style={{
            padding: 10,
            backgroundColor: tokens().surface,
            borderWidth: 1,
            borderColor: tokens().border,
            flexDirection: "row",
            justifyContent: "space-between",
          }}
        >
          <Text style={{ color: tokens().text, fontSize: 12, fontWeight: 600 }}>
            {targetName()}
          </Text>
          <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>
            {activeSelectedEntry()?.sizeLabel ?? "0 B"}
          </Text>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 600 }}>
            {t("Part Size:")}
          </Text>
          {(["10 MB", "100 MB", "700 MB", "Custom"] as const).map((p) => (
            <ChipBtn label={p} active={() => partPreset() === p} onPress={() => partPreset.set(p)} />
          ))}
        </View>

        <If when={partPreset() === "Custom"}>
          <FieldBox
            label="Custom Part Size (MB)"
            value={() => customMb()}
            mono
            onChange={(v) => customMb.set(v)}
          />
        </If>

        <View
          style={{
            padding: 10,
            backgroundColor: tokens().bandBg,
            borderWidth: 1,
            borderColor: tokens().border,
            gap: 4,
          }}
        >
          <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
            {t("GENERATED PARTS PREVIEW")}
          </Text>
          <Text style={{ color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
            {targetName()}.001 · {targetName()}.002 · {targetName()}.crc
          </Text>
        </View>
      </View>
    </ModalFrame>
  );
}

// 12. View / Edit File Modal (Real file read & save)
function FileEditorDialog() {
  const isOpen = () => activeDialog()?.kind === "fileEditor";
  const isEditable = () => {
    const d = activeDialog();
    return d?.kind === "fileEditor" && d.editable;
  };
  const draft = signal("");
  const lastLoaded = signal("");

  const syncDraft = () => {
    if (!isOpen()) return draft();
    const e = activeSelectedEntry();
    const dir = currentPath(activePaneState());
    const key = e ? entryFullPath(dir, e) : "";
    if (key && key !== lastLoaded()) {
      lastLoaded.set(key);
      if (backendLive()) {
        draft.set(t("Loading..."));
        backend
          .readPreview(key, 512, true)
          .then((res) => {
            if (res.fullText !== undefined) {
              draft.set(res.fullText);
            } else if (res.lines) {
              draft.set(res.lines.join("\n"));
            } else {
              draft.set(res.message ?? t("// Binary file cannot be edited as text."));
            }
          })
          .catch((err) => draft.set(tf("// Failed to read file: {error}", { error: err.message })));
      } else {
        draft.set(
          e?.snippet?.join("\n") ??
            `// ${e?.name ?? "file"}\n// Size: ${e?.sizeLabel ?? "0 B"}\n`,
        );
      }
    }
    return draft();
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() =>
        tf("{action} — {name}", { action: isEditable() ? t("Edit File") : t("View File"), name: activeSelectedEntry()?.name ?? t("Document") })
      }
      icon={isEditable() ? "editFile" : "fileText"}
      width={700}
      height={490}
      onClose={() => {
        lastLoaded.set("");
        activeDialog.set(null);
      }}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn
            label="Close"
            onPress={() => {
              lastLoaded.set("");
              activeDialog.set(null);
            }}
          />
          <If when={isEditable()}>
            <ModalBtn
              label="Save Changes"
              primary
              onPress={() => {
                const name = activeSelectedEntry()?.name;
                if (name) saveEditedSnippet(name, draft());
                lastLoaded.set("");
                activeDialog.set(null);
              }}
            />
          </If>
        </View>
      }
    >
      <View style={{ flex: 1, padding: 14, gap: 8 }}>
        <View
          style={{
            flex: 1,
            padding: 10,
            backgroundColor: tokens().surface,
            borderWidth: 1,
            borderColor: tokens().borderStrong,
          }}
        >
          <Input
            value={syncDraft()}
            multiline
            readonly={!isEditable()}
            onChange={(e) => draft.set(e.value)}
            style={{
              flex: 1,
              color: tokens().text,
              caretColor: tokens().accent,
              fontFamily: FONT_MONO,
              fontSize: 12,
              backgroundColor: "transparent",
            }}
          />
        </View>
      </View>
    </ModalFrame>
  );
}

// 13. Empty Recycle Bin Confirm Modal
function EmptyRecycleConfirmDialog() {
  const isOpen = () => activeDialog()?.kind === "emptyRecycleConfirm";
  const count = () => (dirs()["trash://"] ?? []).length;

  return (
    <ModalFrame
      open={isOpen}
      title={() => "Empty System Recycle Bin"}
      icon="emptyRecycle"
      iconColor={() => tokens().danger}
      width={440}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Cancel" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label={tf("Empty ({n} items)", { n: count() })}
            danger
            onPress={() => {
              emptyRecycleBin();
              activeDialog.set(null);
            }}
          />
        </View>
      }
    >
      <View style={{ padding: 14, gap: 10 }}>
        <View
          style={{
            padding: 10,
            backgroundColor: tokens().roseSoft,
            borderWidth: 1,
            borderColor: tokens().roseBorder,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          <SvgIcon name="alert" size={18} color={tokens().rose} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {tf("Permanently purge {n} item(s) from the Windows Recycle Bin? This cannot be undone.", { n: count() })}
          </Text>
        </View>
      </View>
    </ModalFrame>
  );
}

// 14. Permanent Delete / Ask-First Recycle Confirmation Dialog (Decision 0035 / platform-operation-contract.md)
function PermanentDeleteConfirmDialog() {
  const data = () => {
    const d = activeDialog();
    return d?.kind === "permanentDeleteConfirm" ? d : null;
  };
  const isRecycleAsk = () => Boolean(data()?.isRecycleAsk);
  return (
    <ModalFrame
      open={() => Boolean(data())}
      title={() =>
        isRecycleAsk() ? "Confirm Move to Recycle Bin" : "Confirm Permanent Deletion"
      }
      icon={isRecycleAsk() ? "recycleBin" : "alert"}
      iconColor={() => (isRecycleAsk() ? tokens().amber : tokens().danger)}
      width={480}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Cancel" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label={
              isRecycleAsk()
                ? tf("Move to Recycle Bin ({n})", { n: data()?.names.length ?? 0 })
                : tf("Delete Permanently ({n})", { n: data()?.names.length ?? 0 })
            }
            primary={isRecycleAsk()}
            danger={!isRecycleAsk()}
            onPress={() => {
              const d = data();
              activeDialog.set(null);
              if (!d) return;
              if (d.isRecycleAsk) {
                trashSelected(false, true);
              } else {
                executeConfirmedPermanentDelete(
                  d.sources,
                  d.names,
                  d.isTrashPurge,
                  d.binPaths,
                );
              }
            }}
          />
        </View>
      }
    >
      <View style={{ padding: 14, gap: 10 }}>
        <View
          style={{
            padding: 10,
            backgroundColor: isRecycleAsk() ? tokens().amberSoft : tokens().roseSoft,
            borderWidth: 1,
            borderColor: isRecycleAsk() ? tokens().amberBorder : tokens().roseBorder,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          <SvgIcon
            name={isRecycleAsk() ? "recycleBin" : "alert"}
            size={18}
            color={isRecycleAsk() ? tokens().amber : tokens().danger}
          />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {data()?.reason ?? t("Files will be permanently deleted.")}
          </Text>
        </View>
        <View
          style={{
            maxHeight: 120,
            padding: 8,
            backgroundColor: tokens().surface,
            borderWidth: 1,
            borderColor: tokens().border,
            gap: 3,
          }}
        >
          <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
            {isRecycleAsk() ? t("ITEMS TO MOVE TO RECYCLE BIN") : t("ITEMS TO DELETE PERMANENTLY")}
          </Text>
          <Text style={{ color: tokens().text, fontFamily: FONT_MONO, fontSize: 11 }}>
            {(data()?.names ?? []).slice(0, 8).join(", ")}
            {(data()?.names.length ?? 0) > 8
              ? ` (+${data()!.names.length - 8} ${t("more")})`
              : ""}
          </Text>
        </View>
      </View>
    </ModalFrame>
  );
}

// 15. Conflict Resolution Dialog (Replace / Skip / Rename new / Cancel)
function ConflictResolutionDialog() {
  const data = () => {
    const d = activeDialog();
    return d?.kind === "conflict" ? d : null;
  };
  const applyAll = signal(true);

  const resolveWith = (policy: "replace" | "skip" | "rename") => {
    const d = data();
    if (!d) return;
    activeDialog.set(null);
    executeCopyOrMove(d.isMove, d.sources, d.destDir, policy);
  };

  return (
    <ModalFrame
      open={() => Boolean(data())}
      title={() =>
        tf("Destination Conflict ({n} item(s) exist)", { n: data()?.conflicts.length ?? 0 })
      }
      icon="alert"
      iconColor={() => tokens().amber}
      width={620}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8, flex: 1, alignItems: "center" }}>
          <ChipBtn
            label={applyAll() ? t("[x] Apply to all") : t("[ ] Apply to all")}
            active={() => applyAll()}
            onPress={() => applyAll.update((v) => !v)}
          />
          <View style={{ flex: 1 }} />
          <ModalBtn label="Cancel" onPress={() => activeDialog.set(null)} />
          <ModalBtn label="Skip" onPress={() => resolveWith("skip")} />
          <ModalBtn label="Rename New" onPress={() => resolveWith("rename")} />
          <ModalBtn label="Replace" danger onPress={() => resolveWith("replace")} />
        </View>
      }
    >
      <View style={{ padding: 14, gap: 10 }}>
        <Text style={{ color: tokens().muted, fontSize: 12 }}>
          {tf("The destination folder ({dir}) already contains files with the same name:", { dir: data()?.destDir ?? "" })}
        </Text>
        <Scroll
          onScroll={() => clearActiveTooltip()}
          onWheel={() => clearActiveTooltip()}
          style={{
            maxHeight: 200,
            borderWidth: 1,
            borderColor: tokens().border,
            backgroundColor: tokens().surface,
          }}
        >
          <Each of={data()?.conflicts ?? []} key={(c) => c.targetPath}>
            {(c) => (
              <View
                style={{
                  padding: 8,
                  borderBottomWidth: 1,
                  borderColor: tokens().gridLine,
                  gap: 2,
                }}
              >
                <Text style={{ color: tokens().text, fontSize: 12, fontWeight: 600 }}>
                  {c().name}
                </Text>
                <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 10 }}>
                  {tf("Source: {src} | Existing: {dst}", { src: `${formatBytes(c().sourceSize)} · ${c().sourceModified}`, dst: `${formatBytes(c().targetSize)} · ${c().targetModified}` })}
                </Text>
              </View>
            )}
          </Each>
        </Scroll>
      </View>
    </ModalFrame>
  );
}

// 16. Open With Application Picker Dialog (win_open_with parity)
function OpenWithDialog() {
  const data = () => {
    const d = activeDialog();
    return d?.kind === "openWith" ? d : null;
  };
  const apps = signal<OpenWithAppDto[]>([]);
  const lastPath = signal("");
  const loading = signal(false);
  const makeDefault = signal(false);

  const ensureLoaded = () => {
    const d = data();
    if (!d || d.path === lastPath()) return;
    lastPath.set(d.path);
    makeDefault.set(false);
    if (!backendLive()) {
      apps.set([
        { name: "Notepad", invokeName: "notepad.exe", isDefault: true },
        { name: "Visual Studio Code", invokeName: "code.exe", isDefault: false },
      ]);
      return;
    }
    loading.set(true);
    backend
      .openWithList(d.path)
      .then((res) => apps.set(res))
      .catch(() => apps.set([]))
      .finally(() => loading.set(false));
  };

  return (
    <ModalFrame
      open={() => {
        if (data()) ensureLoaded();
        return Boolean(data());
      }}
      title={() => `Open With — ${data()?.name ?? ""}`}
      icon="open"
      width={480}
      onClose={() => {
        lastPath.set("");
        activeDialog.set(null);
      }}
      footer={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <ChipBtn
            label={makeDefault() ? t("[x] Set as default") : t("[ ] Set as default")}
            tooltip={t("Register selected app as the default handler for this file type")}
            active={() => makeDefault()}
            onPress={() => makeDefault.update((v) => !v)}
          />
          <View style={{ flex: 1 }} />
          <ModalBtn
            label="Windows App Picker..."
            onPress={() => {
              const d = data();
              if (d && backendLive()) {
                backend.openWithInvoke(d.path, "", true).catch(() => {});
              }
              lastPath.set("");
              activeDialog.set(null);
            }}
          />
          <ModalBtn
            label="Cancel"
            onPress={() => {
              lastPath.set("");
              activeDialog.set(null);
            }}
          />
        </View>
      }
    >
      <View style={{ padding: 12, gap: 8 }}>
        <If
          when={!loading()}
          else={
            <Text style={{ color: tokens().muted, fontSize: 12, padding: 12 }}>
              {t("Querying Windows Shell handlers...")}
            </Text>
          }
        >
          <Scroll
            onScroll={() => clearActiveTooltip()}
            onWheel={() => clearActiveTooltip()}
            style={{
              maxHeight: 280,
              borderRadius: uiRadius(5),
              borderWidth: 1,
              borderColor: tokens().border,
              backgroundColor: tokens().surface,
            }}
          >
            <If
              when={apps().length > 0}
              else={
                <View style={{ padding: 14 }}>
                  <Text style={{ color: tokens().muted, fontSize: 12 }}>
                    {t("No registered handlers found. Use Windows App Picker to choose an app.")}
                  </Text>
                </View>
              }
            >
              <Each of={apps()} key={(a) => `${a.name}-${a.invokeName}-${a.progId ?? ""}`}>
                {(app) => (
                  <View
                    onPress={() => {
                      const d = data();
                      if (d) {
                        invokeOpenWithApp(d.path, app(), { makeDefault: makeDefault() });
                      }
                      lastPath.set("");
                      activeDialog.set(null);
                    }}
                    role="button"
                    tooltip={tip(tf("Open with {name}", { name: app().name }))}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={{
                      height: 36,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      paddingLeft: 12,
                      paddingRight: 12,
                      borderBottomWidth: 1,
                      borderColor: tokens().gridLine,
                      cursor: "pointer",
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
                      <If
                        when={Boolean(app().iconUri)}
                        else={<SvgIcon name="open" size={16} color={tokens().iconFg} />}
                      >
                        <Image
                          src={app().iconUri!}
                          style={{ width: 18, height: 18, objectFit: "contain", flexShrink: 0 }}
                        />
                      </If>
                      <Text
                        style={{
                          numberOfLines: 1,
                          flex: 1,
                          color: tokens().text,
                          fontSize: 12,
                          fontWeight: app().isDefault ? 700 : 400,
                          textAlignVertical: "center",
                        }}
                      >
                        {app().name}
                      </Text>
                    </View>
                    <If when={app().isDefault}>
                      <View
                        style={{
                          height: 18,
                          borderRadius: uiRadius(5),
                          paddingLeft: 6,
                          paddingRight: 6,
                          backgroundColor: tokens().blueSoft,
                          borderWidth: 1,
                          borderColor: tokens().blueBorder,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text
                          style={{
                            color: tokens().blue,
                            fontFamily: FONT_MONO,
                            fontSize: 10,
                            fontWeight: 700,
                            textAlignVertical: "center",
                          }}
                        >
                          {t("DEFAULT")}
                        </Text>
                      </View>
                    </If>
                  </View>
                )}
              </Each>
            </If>
          </Scroll>
        </If>
      </View>
    </ModalFrame>
  );
}

// 17. Duplicate Finder Dialog (yazi_dupes parity)
function DuplicateFinderDialog() {
  const isOpen = () => activeDialog()?.kind === "duplicateFinder";
  const byName = signal(false);
  const bySize = signal(true);
  const byContent = signal(true);
  const scanning = signal(false);
  const hits = signal<SearchHitDto[]>([]);

  const scanDupes = () => {
    const root = currentPath(activePaneState());
    if (!backendLive()) {
      hits.set([
        {
          name: "owl-v0.1.0.zip",
          path: "D:\\Projects\\OwlCommander\\owl-v0.1.0.zip",
          dirPath: "D:\\Projects\\OwlCommander",
          isDir: false,
          sizeBytes: 19293798,
          sizeLabel: "18.4 MB",
          typeLabel: "ZIP Archive",
          group: 1,
        },
        {
          name: "owl-v0.1.0.zip",
          path: "C:\\Users\\demo\\Downloads\\owl-v0.1.0.zip",
          dirPath: "C:\\Users\\demo\\Downloads",
          isDir: false,
          sizeBytes: 19293798,
          sizeLabel: "18.4 MB",
          typeLabel: "ZIP Archive",
          group: 1,
        },
      ]);
      return;
    }
    scanning.set(true);
    backend
      .findDuplicates({
        root,
        byName: byName(),
        bySize: bySize(),
        byContent: byContent(),
      })
      .then((res) => {
        hits.set(res.hits);
        pushToast(t("Duplicate scan complete"), tf("{n} matching file(s)", { n: res.hits.length }), "info");
      })
      .catch((err) => pushToast(t("Duplicate scan failed"), err.message, "danger"))
      .finally(() => scanning.set(false));
  };

  return (
    <ModalFrame
      open={isOpen}
      title={() => "Find Duplicate Files"}
      icon="scan"
      iconColor={() => tokens().amber}
      width={680}
      height={470}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn
            label="Feed to Pane"
            onPress={() => {
              if (hits().length > 0) {
                openSearchHitsInPane("duplicates", hits());
                activeDialog.set(null);
              }
            }}
          />
          <ModalBtn label="Close" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label={scanning() ? t("Scanning...") : t("Find Duplicates")}
            primary
            onPress={scanDupes}
          />
        </View>
      }
    >
      <View style={{ flex: 1, padding: 14, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ color: tokens().muted, fontSize: 11, fontWeight: 600 }}>
            {t("Criteria:")}
          </Text>
          <ChipBtn
            label={byName() ? t("[x] Same Name") : t("[ ] Same Name")}
            active={() => byName()}
            onPress={() => byName.update((v) => !v)}
          />
          <ChipBtn
            label={bySize() ? t("[x] Same Size") : t("[ ] Same Size")}
            active={() => bySize()}
            onPress={() => bySize.update((v) => !v)}
          />
          <ChipBtn
            label={byContent() ? t("[x] Same Content (MD5)") : t("[ ] Same Content (MD5)")}
            active={() => byContent()}
            onPress={() => byContent.update((v) => !v)}
          />
        </View>

        <View
          style={{
            flex: 1,
            borderWidth: 1,
            borderColor: tokens().border,
            backgroundColor: tokens().surface,
          }}
        >
          <Scroll onScroll={() => clearActiveTooltip()} onWheel={() => clearActiveTooltip()} style={{ flex: 1 }}>
            <If
              when={hits().length > 0}
              else={
                <View style={{ padding: 24, alignItems: "center" }}>
                  <Text style={{ color: tokens().muted, fontSize: 12 }}>
                    {tf("Click Find Duplicates to scan {path}.", { path: currentPath(activePaneState()) })}
                  </Text>
                </View>
              }
            >
              <Each of={hits()} key={(h, idx) => `${idx}-${h.path}`}>
                {(hit) => (
                  <View
                    onPress={() => {
                      navigatePane(activePaneId(), hit().dirPath);
                      selectEntry(activePaneId(), hit().name);
                      activeDialog.set(null);
                    }}
                    role="button"
                    tooltip={tip(tf("Jump to {path}", { path: hit().path }))}
                    hoverStyle={{ backgroundColor: tokens().hover }}
                    style={{
                      height: 30,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingLeft: 10,
                      paddingRight: 10,
                      backgroundColor:
                        (hit().group ?? 0) % 2 === 1 ? tokens().bandBg : "transparent",
                      borderBottomWidth: 1,
                      borderColor: tokens().gridLine,
                      cursor: "pointer",
                    }}
                  >
                    <Text style={{ width: 34, color: tokens().amber, fontFamily: FONT_MONO, fontSize: 10, fontWeight: 700 }}>
                      #{hit().group ?? 1}
                    </Text>
                    <Text style={{ width: 160, numberOfLines: 1, color: tokens().text, fontSize: 12, fontWeight: 600 }}>
                      {hit().name}
                    </Text>
                    <Text style={{ flex: 1, numberOfLines: 1, color: tokens().muted, fontFamily: FONT_MONO, fontSize: 10 }}>
                      {hit().dirPath}
                    </Text>
                    <Text style={{ color: tokens().muted, fontFamily: FONT_MONO, fontSize: 11 }}>
                      {hit().sizeLabel}
                    </Text>
                  </View>
                )}
              </Each>
            </If>
          </Scroll>
        </View>
      </View>
    </ModalFrame>
  );
}

// 18. New Dock Group Dialog (LeftDock persistence)
function NewDockGroupDialog() {
  const data = () => {
    const d = activeDialog();
    return d?.kind === "newDockGroup" ? d : null;
  };
  const groupName = signal("My Group");
  const color = signal("#2563eb");
  /** Kind picked in the dialog; null = the kind the dialog was opened with. */
  const pickedKind = signal<DockGroupKind | null>(null);
  const kind = (): DockGroupKind => pickedKind() ?? data()?.groupKind ?? "file";
  const close = () => {
    pickedKind.set(null);
    activeDialog.set(null);
  };
  const KINDS: { id: DockGroupKind; label: string; icon: IconName }[] = [
    { id: "file", label: "Files", icon: "fileText" },
    { id: "apps", label: "Apps", icon: "terminal" },
  ];

  return (
    <ModalFrame
      open={() => Boolean(data())}
      title={() => t("New Quick Access Group")}
      icon="plus"
      width={420}
      onClose={close}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Cancel" onPress={close} />
          <ModalBtn
            label="Create Group"
            primary
            onPress={() => {
              if (data()) createDockGroup(kind(), groupName(), color());
              close();
            }}
          />
        </View>
      }
    >
      <View style={{ padding: 14, gap: 12 }}>
        <View style={{ gap: 6 }}>
          <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
            {t("GROUP TYPE")}
          </Text>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {KINDS.map((k) => {
              const on = () => kind() === k.id;
              return (
                <View
                  testID={`dock-group-kind-${k.id}`}
                  accessibilityValue={{ text: on() ? "selected" : "none" }}
                  onPress={() => pickedKind.set(k.id)}
                  role="button"
                  hoverStyle={{ backgroundColor: on() ? tokens().sel : tokens().hover }}
                  style={{
                    height: 28,
                    paddingLeft: 10,
                    paddingRight: 12,
                    borderRadius: uiRadius(5),
                    borderWidth: 1,
                    borderColor: on() ? tokens().accent : tokens().border,
                    backgroundColor: on() ? tokens().sel : "transparent",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    cursor: "pointer",
                  }}
                >
                  <SvgIcon name={k.icon} size={13} color={on() ? tokens().accent : tokens().muted} />
                  <Text style={{ color: on() ? tokens().text : tokens().muted, fontSize: 12, fontWeight: on() ? 600 : 400 }}>
                    {t(k.label)}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
        <FieldBox
          label="Group Name"
          value={() => groupName()}
          onChange={(v) => groupName.set(v)}
        />
        <View style={{ gap: 6 }}>
          <Text style={{ color: tokens().muted, fontSize: 10, fontWeight: 700 }}>
            {t("ACCENT COLOR")}
          </Text>
          <View style={{ width: 224 }}>
            <ColorPalette
              compact
              testID="dock-group-color-palette"
              value={() => color()}
              onPick={(hex) => color.set(hex)}
            />
          </View>
        </View>
      </View>
    </ModalFrame>
  );
}

// 19. Confirm Close Tab with Running Tasks (Behavior -> Safety setting)
function ConfirmCloseBusyTabDialog() {
  const data = () => {
    const d = activeDialog();
    return d?.kind === "confirmCloseBusyTab" ? d : null;
  };
  return (
    <ModalFrame
      open={() => Boolean(data())}
      title={() => "Close Tab with Running Tasks?"}
      icon="alert"
      iconColor={() => tokens().amber}
      width={440}
      onClose={() => activeDialog.set(null)}
      footer={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <ModalBtn label="Keep Open" onPress={() => activeDialog.set(null)} />
          <ModalBtn
            label="Close Tab"
            danger
            onPress={() => {
              const d = data();
              activeDialog.set(null);
              if (d) closeWorkspaceTab(d.tabId, true);
            }}
          />
        </View>
      }
    >
      <View style={{ padding: 14, gap: 10 }}>
        <View
          style={{
            padding: 10,
            backgroundColor: tokens().amberSoft,
            borderWidth: 1,
            borderColor: tokens().amberBorder,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
          }}
        >
          <SvgIcon name="alert" size={18} color={tokens().amber} />
          <Text style={{ flex: 1, color: tokens().text, fontSize: 12 }}>
            {tf("{n} background task(s) are still running. Close \"{title}\" anyway?", { n: data()?.runningCount ?? 1, title: data()?.tabTitle ?? t("tab") })}
          </Text>
        </View>
      </View>
    </ModalFrame>
  );
}

export function ToolDialogsLayer() {
  return (
    <View>
      <BulkCreateDialog />
      <SelectGroupDialog />
      <RemoteSftpDialog />
      <ShellCommandDialog />
      <BulkRenameDialog />
      <PackExtractDialog />
      <SyncDirsDialog />
      <CompareContentsDialog />
      <ChecksumsDialog />
      <SplitFileDialog />
      <FileEditorDialog />
      <EmptyRecycleConfirmDialog />
      <PermanentDeleteConfirmDialog />
      <ConflictResolutionDialog />
      <OpenWithDialog />
      <DuplicateFinderDialog />
      <NewDockGroupDialog />
      <ConfirmCloseBusyTabDialog />
    </View>
  );
}
