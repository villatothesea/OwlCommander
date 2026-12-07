import { expect, open, test } from "nsh/test";
import {
  INITIAL_DIRS,
  isOwlPeerHostId,
  isRemoteUrl,
  leafName,
  MOCK_OWLPEER,
  MOCK_TAILCAT,
  mockOwlPeerOffer,
  owlPeerHostOf,
  owlPeerUrl,
  parseOwlPeerOffer,
  pathSegments,
  remoteSchemeLabel,
  remoteSchemeOf,
  upPath,
} from "./src/mockFs";
import {
  applySettingsObject,
  buildSettingsSnapshot,
  isValidPeerRelayToken,
  parsePeerRelaySettings,
  parseTailcatAllowList,
  peerConnections,
  peerRelays,
  TAILCAT_DERP_SLOW_BYTES_PER_SEC,
  tailcatDerpEta,
  tailcatHints,
  tailcatShareDir,
  tailcatTransportLabel,
  warnSlowTailcatTransfer,
} from "./src/state";

const HOST = MOCK_OWLPEER.remoteHostId;
const ROOT = owlPeerUrl(HOST);

test("OwlPeer (ADR 0079): offer parsing, host ids and owlpeer:// path helpers", () => {
  expect(isOwlPeerHostId(MOCK_OWLPEER.hostId)).toBe(true);
  expect(isOwlPeerHostId(HOST)).toBe(true);
  expect(isOwlPeerHostId("owl_short")).toBe(false);
  expect(isOwlPeerHostId("tc7Kq2mVx9PzR4sLw8NbT3")).toBe(false);

  const offer = parseOwlPeerOffer(MOCK_OWLPEER.remoteOffer)!;
  expect(offer.id).toBe(HOST);
  expect(offer.name).toBe("Studio PC");
  expect(offer.direct).toEqual(["192.168.1.20:19427", "100.64.0.9:19427"]);
  expect(offer.relay).toBe("wss://relay.example.net");
  expect(parseOwlPeerOffer(mockOwlPeerOffer(["wss://r.example"]))?.id).toBe(MOCK_OWLPEER.hostId);
  expect(parseOwlPeerOffer(mockOwlPeerOffer([]))?.relay).toBe("");
  expect(parseOwlPeerOffer("owlpeer://offer?v=1&id=owl_short&pub=x&token=y")).toBe(null);
  expect(parseOwlPeerOffer("owlpeer://offer?v=1&id=owl_MockHost0Peer&pub=x")).toBe(null);
  expect(parseOwlPeerOffer("hello")).toBe(null);

  // owlpeer:// browses through the remote VFS path helpers
  expect(remoteSchemeOf(`${ROOT}D:/Work`)).toBe("owlpeer");
  expect(isRemoteUrl(`${ROOT}D:/Work`)).toBe(true);
  expect(remoteSchemeLabel(ROOT)).toBe("OwlPeer");
  expect(owlPeerHostOf(`${ROOT}D:/Work`)).toBe(HOST);
  expect(owlPeerHostOf("owlpeer://offer?v=1")).toBe(null);
  expect(upPath(`${ROOT}D:/Work`)).toBe(`${ROOT}D:`);
  expect(upPath(`${ROOT}D:`)).toBe(ROOT);
  expect(upPath(ROOT)).toBe(null);
  expect(leafName(`${ROOT}D:/Work`)).toBe("Work");
  expect(leafName(`${ROOT}D:`)).toBe("D:");
  expect(pathSegments(`${ROOT}D:/Work`).map((s) => s.label)).toEqual([
    `owlpeer://${HOST}`,
    "D:",
    "Work",
  ]);
});

test("OwlPeer (ADR 0079): host, pair, browse a paired host from REMOTE and copy a file to the local pane", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });

  // 1. Remote dialog → OwlPeer tab
  await app.press("id:leftdock-remote-add");
  await app.press("id:remote-tab-peer");
  expect(app.shows("id:owlpeer-panel")).toBe(true);
  // Legacy tailcat quick share stays reachable below OwlPeer
  expect(app.shows("id:peer-share-start")).toBe(true);
  expect(app.shows("id:owlpeer-host-start")).toBe(true);
  expect(app.shows("id:owlpeer-host-stop")).toBe(false);
  expect(app.shows("id:owlpeer-pill-direct >> text:Direct · Off")).toBe(true);
  expect(app.shows("id:owlpeer-pill-relay >> text:Relay · Not configured")).toBe(true);
  expect(app.shows("id:owlpeer-host-id")).toBe(true);
  expect(app.texts()).toContain(MOCK_OWLPEER.hostId);

  // Copying an offer before the host runs explains why
  await app.press("id:owlpeer-offer-copy");
  expect(app.texts()).toContain("Start the host before creating a pairing offer");

  // 2. Start the host: Direct lights up; no relay is built in.
  await app.press("id:owlpeer-host-start");
  expect(app.shows("id:owlpeer-host-stop")).toBe(true);
  expect(app.shows("id:owlpeer-pill-direct >> text:Direct · :19427")).toBe(true);
  expect(app.shows("id:owlpeer-pill-relay >> text:Relay · Not configured")).toBe(true);
  expect(app.shows("id:owlpeer-relays-empty")).toBe(true);
  expect(app.shows("id:owlpeer-relay-endpoints")).toBe(false);
  expect(app.shows("id:owlpeer-relay-test")).toBe(false);
  expect(app.texts()).toContain(MOCK_OWLPEER.directAddrs.join("  ·  "));

  // Relays are the user's own: a bad URL is rejected inline.
  await app.type("id:owlpeer-relay-url", "https://relay.example.com");
  await app.press("id:owlpeer-relay-add");
  expect(app.texts()).toContain("Relay URL must start with wss:// or ws://");
  await app.clear("id:owlpeer-relay-url");
  // Without a token: "token required", no endless retry.
  await app.type("id:owlpeer-relay-url", "wss://relay.example.com/");
  await app.press("id:owlpeer-relay-add");
  expect(app.shows("id:owlpeer-relay-0 >> text:wss://relay.example.com")).toBe(true);
  expect(app.shows("id:owlpeer-relay-0 >> text:No token")).toBe(true);
  expect(app.shows("id:owlpeer-pill-relay >> text:Relay · Token required")).toBe(true);
  expect(app.texts()).toContain(
    "wss://relay.example.com · Token required · relay token required: no token for wss://relay.example.com on this PC",
  );
  await app.press("id:owlpeer-relay-test");
  expect(app.shows("id:owlpeer-relay-0 >> text:Token required")).toBe(true);
  // A token with a space is refused; a valid one is saved (masked, local only).
  await app.type("id:owlpeer-relay-url", "wss://relay.example.com");
  await app.type("id:owlpeer-relay-token", "has space");
  await app.press("id:owlpeer-relay-add");
  expect(app.texts()).toContain("Relay token must be 1-512 printable characters without spaces");
  await app.clear("id:owlpeer-relay-token");
  await app.type("id:owlpeer-relay-token", "s3cret-relay-token");
  await app.press("id:owlpeer-relay-add");
  expect(app.shows("id:owlpeer-relay-0 >> text:Token saved")).toBe(true);
  expect(app.shows("id:owlpeer-relay-1")).toBe(false);
  expect(app.shows("id:owlpeer-pill-relay >> text:Relay · Online")).toBe(true);
  expect(app.shows("id:owlpeer-relay-endpoints")).toBe(true);
  expect(app.texts()).toContain("wss://relay.example.com · Online");
  await app.press("id:owlpeer-relay-test");
  expect(app.shows("id:owlpeer-relay-0 >> text:Reachable")).toBe(true);
  expect(app.texts().join("\n").includes("s3cret-relay-token")).toBe(false);

  // Windows Firewall blocks direct: explained, with an explicit UAC action.
  expect(app.shows("id:owlpeer-firewall-blocked")).toBe(true);
  expect(app.texts()).toContain("Direct is blocked by Windows Firewall");
  expect(app.shows("id:owlpeer-firewall-allow >> text:Allow Direct (UAC)")).toBe(true);
  await app.press("id:owlpeer-firewall-allow");
  expect(app.shows("id:owlpeer-firewall-blocked")).toBe(false);

  // System proxy switch (default on) toggles
  expect(app.accessibility("id:owlpeer-proxy")?.value).toBe("active");
  await app.press("id:owlpeer-proxy");
  expect(app.accessibility("id:owlpeer-proxy")?.value).toBe("inactive");
  await app.press("id:owlpeer-proxy");
  expect(app.accessibility("id:owlpeer-proxy")?.value).toBe("active");

  // Auto-start chip toggles
  expect(app.accessibility("id:owlpeer-autostart")?.value).toBe("inactive");
  await app.press("id:owlpeer-autostart");
  expect(app.accessibility("id:owlpeer-autostart")?.value).toBe("active");

  // 3. Copy Pairing Offer → the single-use owlpeer://offer?… URI, standard QR code & 6-digit pairCode are shown
  await app.press("id:owlpeer-offer-copy");
  expect(app.texts()).toContain(mockOwlPeerOffer(["wss://relay.example.com"]));
  expect(app.shows("id:owlpeer-offer-qr-card")).toBe(true);
  expect(app.shows("id:owlpeer-offer-qr")).toBe(true);
  expect(app.shows("id:owlpeer-offer-pair-code")).toBe(true);
  expect(app.texts()).toContain("482 916");
  expect(app.texts().join("\n").includes("s3cret-relay-token")).toBe(false);

  // 4. Pair: a non-offer is rejected inline, a valid offer saves the host
  await app.type("id:owlpeer-offer-input", "hello");
  await app.press("id:owlpeer-pair");
  expect(app.shows("id:owlpeer-error")).toBe(true);
  expect(app.texts()).toContain("Not an OwlPeer pairing offer (expected owlpeer://offer?…)");
  await app.clear("id:owlpeer-offer-input");
  await app.type("id:owlpeer-offer-input", MOCK_OWLPEER.remoteOffer);
  await app.press("id:owlpeer-pair");
  expect(app.shows("id:owlpeer-error")).toBe(false);
  expect(app.shows(`id:owlpeer-paired-${HOST}`)).toBe(true);
  expect(app.shows(`id:owlpeer-paired-${HOST} >> text:Studio PC`)).toBe(true);
  expect(app.shows(`id:owlpeer-paired-${HOST} >> text:DIRECT`)).toBe(true);
  expect(app.shows(`id:owlpeer-connect-${HOST}`)).toBe(true);
  expect(app.shows(`id:owlpeer-disconnect-${HOST}`)).toBe(true);
  expect(app.shows(`id:owlpeer-remove-${HOST}`)).toBe(true);

  // Disconnect flips the badge to OFFLINE
  await app.press(`id:owlpeer-disconnect-${HOST}`);
  expect(app.shows(`id:owlpeer-paired-${HOST} >> text:OFFLINE`)).toBe(true);

  await app.keyboard.press("Escape");
  expect(app.shows("id:owlpeer-panel")).toBe(false);

  // 5. LeftDock REMOTE lists the paired host; clicking it connects and browses drives
  const row = `id:leftdock-remote-owlpeer-${HOST}`;
  expect(app.shows(row)).toBe(true);
  expect(app.shows(`${row} >> text:Studio PC`)).toBe(true);
  expect(app.shows(`${row}-badge >> text:OFFLINE`)).toBe(true);
  await app.press(row);
  expect(app.shows(`${row}-badge >> text:DIRECT`)).toBe(true);
  expect(app.texts()).toContain(`OwlPeer Remote Session — ${ROOT}`);
  expect(app.shows("id:file-pane-pane-1 >> text:C:")).toBe(true);
  expect(app.shows("id:file-pane-pane-1 >> text:D:")).toBe(true);

  // 6. Into D:, then copy a remote file and paste it into the local pane
  await app.press("id:file-pane-pane-1 >> text:D:");
  await app.keyboard.press("Enter");
  expect(app.texts()).toContain(`OwlPeer Remote Session — ${ROOT}D:`);
  expect(app.shows("id:file-pane-pane-1 >> text:studio-notes.txt")).toBe(true);
  expect(app.shows("id:file-pane-pane-1 >> text:Work")).toBe(true);
  // Move the pointer off the row it opened so its tooltip does not cover the list.
  await app.hover("id:leftdock-remote-header");
  await app.press("id:file-pane-pane-1 >> text:studio-notes.txt");
  expect(app.texts()).toContain("Text · 2.0 KB");
  await app.keyboard.press("Control+c");

  const localDir = "D:\\Projects\\OwlCommander\\app-nsh";
  const localName = INITIAL_DIRS[localDir][0].name;
  expect(app.shows("id:file-pane-pane-2 >> text:studio-notes.txt")).toBe(false);
  await app.press(`id:file-pane-pane-2 >> text:${localName}`);
  await app.keyboard.press("Control+v");
  expect(app.shows("id:file-pane-pane-2 >> text:studio-notes.txt")).toBe(true);

  // 7. Context menu: rename and remove the paired host
  await app.rightClick(row);
  await app.press(`${row}-rename`);
  await app.clear("id:owlpeer-rename-input");
  await app.type("id:owlpeer-rename-input", "Studio Workstation");
  await app.press("id:owlpeer-rename-ok");
  expect(app.shows(`${row} >> text:Studio Workstation`)).toBe(true);
  await app.rightClick(row);
  await app.press(`${row}-remove`);
  expect(app.shows(row)).toBe(false);
});

test("OwlPeer relays: settings parsing ignores the legacy key and bad tokens", () => {
  expect(parsePeerRelaySettings({})).toEqual([]);
  // The legacy single key always held the old default: never a configured relay.
  expect(parsePeerRelaySettings({ peerRelayUrl: "wss://legacy.example" })).toEqual([]);
  expect(
    parsePeerRelaySettings({
      peerRelays: [
        { url: "wss://a.example", token: "tok_1" },
        "wss://b.example",
        { url: "wss://a.example/", token: "dupe" },
        { url: "https://not-ws.example", token: "x" },
        { url: "wss://c.example", token: "bad token" },
        42,
      ],
      peerRelayUrl: "wss://ignored-when-peerRelays-exists.example",
    }),
  ).toEqual([
    { url: "wss://a.example", token: "tok_1" },
    { url: "wss://b.example", token: "" },
    { url: "wss://c.example", token: "" },
  ]);
  expect(isValidPeerRelayToken("abc-DEF_123.~")).toBe(true);
  expect(isValidPeerRelayToken("")).toBe(false);
  expect(isValidPeerRelayToken("a b")).toBe(false);
  expect(isValidPeerRelayToken("x".repeat(513))).toBe(false);

  // Round trip through settings.json: tokens stay local settings; an
  // unrelated partial settings object leaves the relay list alone.
  applySettingsObject({
    peerRelays: [{ url: "wss://relay.example.com", token: "s3cret-relay-token" }, "wss://b.example"],
    tailcatShareDir: "D:\\Shared",
    tailcatShareRw: true,
    tailcatShareStable: true,
    tailcatShareAllow: "nodekey:" + "ab".repeat(32),
    tailcatPeerAddress: "tcAbc",
    tailcatRole: "connect",
  });
  applySettingsObject({ leftDockOrder: ["places"] });
  expect(peerRelays().length).toBe(2);
  const snap = buildSettingsSnapshot() as Record<string, unknown>;
  expect(snap.peerRelays).toEqual([
    { url: "wss://relay.example.com", token: "s3cret-relay-token" },
    { url: "wss://b.example" },
  ]);
  expect("peerRelayUrl" in snap).toBe(false);
  expect([snap.tailcatShareDir, snap.tailcatShareStable, snap.tailcatShareAllow]).toEqual([
    "D:\\Shared",
    true,
    "nodekey:" + "ab".repeat(32),
  ]);
  // Read-write is never remembered: every share starts read-only.
  expect("tailcatShareRw" in snap).toBe(false);
  // Allow-list parsing: nodekey:<64 hex>, separators, case, duplicates.
  const k1 = "nodekey:" + "0f".repeat(32);
  const k2 = "nodekey:" + "a1".repeat(32);
  expect(parseTailcatAllowList("")).toEqual([]);
  expect(parseTailcatAllowList(`${k1}, ${k2.toUpperCase().replace("NODEKEY", "nodekey")}; ${k1}`)).toEqual([k1, k2]);
  expect(parseTailcatAllowList("nodekey:12")).toBe(null);
  expect(parseTailcatAllowList("tcAddressNotAKey0123456789")).toBe(null);
  expect([snap.tailcatPeerAddress, snap.tailcatRole]).toEqual(["tcAbc", "connect"]);
  applySettingsObject({ peerRelays: [] });
  expect(peerRelays()).toEqual([]);
  tailcatShareDir.set("");
});

test("tailcat share (ADR 0063 addendum): explicit Start, read-only default, allow-list, survives closing the dialog, status-bar Stop, per-folder address", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  expect(app.shows("id:statusbar-tailcat-share")).toBe(false);
  await app.press("id:leftdock-remote-add");
  await app.press("id:remote-tab-peer");
  await app.clear("id:peer-share-dir");
  await app.type("id:peer-share-dir", "D:\\Projects\\Shared");
  expect(app.accessibility("id:peer-share-ro")?.value).toBe("active");
  expect(app.accessibility("id:peer-share-stable")?.value).toBe("inactive");
  expect(app.shows("id:peer-share-new-address")).toBe(false);
  // A bad allow-list entry is refused before anything starts.
  await app.type("id:peer-share-allow", "nodekey:12");
  await app.press("id:peer-share-start");
  expect(app.texts()).toContain("Not a tailcat client key (expected nodekey: followed by 64 hex digits)");
  expect(app.shows("id:peer-share-address")).toBe(false);
  await app.clear("id:peer-share-allow");
  // Read-write must be chosen explicitly, and only lasts for this share.
  await app.press("id:peer-share-rw");
  await app.press("id:peer-share-stable");
  expect(app.shows("id:peer-share-new-address")).toBe(true);
  await app.press("id:peer-share-start");
  expect(app.shows("id:peer-share-lifetime")).toBe(true);
  expect(app.texts()).toContain(
    "Anyone with this address can connect until you press New address: it is a standing password.",
  );
  // Closing the dialog keeps the share; the status bar shows root + mode with a Stop.
  await app.keyboard.press("Escape");
  expect(app.shows("id:owlpeer-panel")).toBe(false);
  expect(app.shows("id:statusbar-tailcat-share")).toBe(true);
  expect(app.texts()).toContain("Sharing D:\\Projects\\Shared · RW · TOK");
  await app.press("id:statusbar-tailcat-share-stop");
  expect(app.shows("id:statusbar-tailcat-share")).toBe(false);
  // Reopen: last folder and "Same address" restored, read-only again, nothing running.
  await app.press("id:leftdock-remote-add");
  await app.press("id:remote-tab-peer");
  expect(app.value("id:peer-share-dir")).toBe("D:\\Projects\\Shared");
  expect(app.accessibility("id:peer-share-stable")?.value).toBe("active");
  expect(app.accessibility("id:peer-share-ro")?.value).toBe("active");
  expect(app.shows("id:peer-share-start")).toBe(true);
  // Limited to one client key: the dialog says so.
  await app.type("id:peer-share-allow", "nodekey:" + "c3".repeat(32));
  await app.press("id:peer-share-start");
  expect(app.texts()).toContain("Only 1 listed client key(s) can connect.");
  expect(app.texts()).toContain("Sharing D:\\Projects\\Shared · RO · TOK");
  await app.press("id:peer-share-stop");
  // "New address" discards this folder's key once; then there is none.
  await app.press("id:peer-share-new-address");
  expect(app.texts().some((t) => t.includes("The next stable share gets a new address"))).toBe(true);
  await app.press("id:peer-share-new-address");
  expect(app.texts().some((t) => t.includes("No saved address for this folder yet"))).toBe(true);
  // This PC's client key, for a sharer's allow-list.
  expect(app.shows("id:peer-client-key")).toBe(false);
  await app.press("id:peer-client-key-copy");
  expect(app.texts()).toContain(MOCK_TAILCAT.clientKey);
  expect(app.accessibility("id:peer-client-key-copy")?.value).toBe("copied");
  expect(app.texts().some((t) => t.startsWith("Key copied"))).toBe(true);
});

test("tailcat field test (ADR 0063 addendum): chosen relay region, key guard, DERP transport and slow-link warning", async () => {
  // Pure helpers: ~28 KB/s over DERP → a 16 MB build takes ~10 minutes.
  expect(tailcatDerpEta(16 * 1024 * 1024)).toBe("~10 min");
  expect(tailcatDerpEta(28 * 1024 * 30)).toBe("~30 s");
  // 28 KB/s is the best case; the measured 2.8 KB/s makes 16 MB take ~1.6 h.
  expect(tailcatDerpEta(16 * 1024 * 1024, TAILCAT_DERP_SLOW_BYTES_PER_SEC)).toBe("~1.6 h");
  expect(tailcatTransportLabel({ id: 1, port: 1, url: "x" })).toBe("DERP relay");
  expect(
    tailcatTransportLabel({
      id: 1,
      port: 1,
      url: "x",
      transport: { kind: "direct", region: null, path: "192.168.1.20:41641" },
    }),
  ).toBe("DIRECT 192.168.1.20:41641");
  // Copying the 18.4 MB zip to a DERP peer warns with an ETA; direct or small does not.
  const zip = "D:\\Projects\\OwlCommander\\owl-v0.1.0.zip";
  peerConnections.set([{ id: 9, port: 50123, url: MOCK_TAILCAT.peerUrl, transport: MOCK_TAILCAT.transport }]);
  expect(warnSlowTailcatTransfer([zip], MOCK_TAILCAT.peerUrl + "Holiday Photos")).toBe(
    "DERP relay · Tokyo: ~28 KB/s at best, 2.8 KB/s also measured. 18.4 MB takes ~11 min at best, up to ~1.9 h.",
  );
  expect(warnSlowTailcatTransfer([zip], "D:\\Temp")).toBe(null);
  expect(warnSlowTailcatTransfer(["D:\\Projects\\OwlCommander\\Cargo.toml"], MOCK_TAILCAT.peerUrl)).toBe(null);
  peerConnections.set([
    { id: 9, port: 50123, url: MOCK_TAILCAT.peerUrl, transport: { kind: "direct", region: null, path: "10.0.0.2:41641" } },
  ]);
  expect(warnSlowTailcatTransfer([zip], MOCK_TAILCAT.peerUrl)).toBe(null);
  peerConnections.set([]);
  // Diagnostic hints only: proxied traffic and far regions (no proxy config is touched).
  const none = { proxyEnv: [], tunProxy: false };
  expect(tailcatHints(none, null, [], "tok")).toEqual([]);
  const hints = tailcatHints(
    { proxyEnv: ["HTTPS_PROXY"], tunProxy: true },
    { id: 1, address: "tc", dir: "D:", readWrite: false, region: { code: "sfo", name: "San Francisco" } },
    [{ id: 2, port: 1, url: "x", transport: { kind: "derp", region: { code: "fra", name: "Frankfurt" }, path: null } }],
    "tok",
  );
  expect(hints.length).toBe(4);
  expect(hints[0].startsWith("Traffic appears proxied")).toBe(true);
  expect(hints[1]).toContain("HTTPS_PROXY");
  expect(hints[2]).toContain("San Francisco is far from this PC (nearest: Tokyo)");
  expect(hints[3]).toContain("relays through Frankfurt");
  expect(
    tailcatHints(none, null, [{ id: 3, port: 1, url: "x", transport: { kind: "direct", region: null, path: "198.18.0.7:1", proxied: true } }], "tok")[0],
  ).toContain("Traffic appears proxied");

  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:leftdock-remote-add");
  await app.press("id:remote-tab-peer");
  // Default region: the one nearest this PC (mock: Tokyo), never a blind auto-pick.
  expect(app.accessibility("id:peer-share-region-tok")?.value).toBe("active");
  expect(app.accessibility("id:peer-share-region-auto")?.value).toBe("inactive");
  // "Choose Folder…" sits next to the text field and fills in an absolute path.
  expect(app.shows("id:peer-share-choose")).toBe(true);
  await app.press("id:peer-share-choose");
  expect(app.value("id:peer-share-dir")).toBe(MOCK_TAILCAT.pickedFolder);
  // A root that contains the app's key folder is refused outright.
  await app.clear("id:peer-share-dir");
  await app.type("id:peer-share-dir", "D:\\Programs\\OwlCommander");
  await app.press("id:peer-share-start");
  expect(app.texts().some((t) => t.startsWith("Refusing to share D:\\Programs\\OwlCommander"))).toBe(true);
  expect(app.shows("id:peer-share-address")).toBe(false);
  // Key-like files inside the root: warn, list them, start only on "Share anyway".
  await app.clear("id:peer-share-dir");
  await app.type("id:peer-share-dir", "D:\\Projects\\Keys");
  await app.press("id:peer-share-region-fra");
  await app.press("id:peer-share-start");
  expect(app.shows("id:peer-share-keywarn")).toBe(true);
  expect(app.shows("id:peer-share-address")).toBe(false);
  expect(app.texts().some((t) => t.includes("deploy.private.json"))).toBe(true);
  await app.press("id:peer-share-anyway");
  expect(app.shows("id:peer-share-keywarn")).toBe(false);
  expect(app.texts()).toContain("Relay region: Frankfurt");
  expect(app.shows("id:peer-diag")).toBe(true);
  // Copy Address: a toast and a short "✓ Copied" state; the toast never repeats the address.
  expect(app.accessibility("id:peer-share-copy")?.value).toBe("idle");
  await app.press("id:peer-share-copy");
  expect(app.accessibility("id:peer-share-copy")?.value).toBe("copied");
  expect(app.shows("id:peer-share-copy >> text:✓ Copied")).toBe(true);
  expect(app.texts().some((t) => t.startsWith("Address copied"))).toBe(true);
  expect(app.texts().some((t) => t.startsWith("Address copied") && t.includes(MOCK_TAILCAT.shareAddress))).toBe(false);
  expect(app.texts()).toContain("Sharing D:\\Projects\\Keys · RO · FRA");
  await app.press("id:peer-share-stop");
  expect(app.accessibility("id:peer-share-region-fra")?.value).toBe("active");
  await app.press("id:peer-share-region-tok");

  // Connect: the transport is shown (DERP + region); never "fast".
  await app.clear("id:peer-address");
  await app.type("id:peer-address", MOCK_TAILCAT.shareAddress);
  await app.press("id:peer-connect");
  expect(app.texts().some((t) => t.includes("DERP relay · Tokyo: ~28 KB/s at best and often far less"))).toBe(true);
  await app.press("id:leftdock-remote-add");
  await app.press("id:remote-tab-peer");
  expect(app.texts()).toContain("DERP relay · Tokyo");
  expect(app.texts().some((t) => /fast/i.test(t) && t.includes("tailcat"))).toBe(false);
});
