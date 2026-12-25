import { expect, open, test } from "nsh/test";
import {
  INITIAL_DIRS,
  isOwlPeerHostId,
  isRemoteUrl,
  leafName,
  MOCK_OWLPEER,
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
  owlPeerStatusLabel,
  parsePeerRelaySettings,
  peerForceRelay,
  peerRelays,
} from "./src/state";

const HOST = MOCK_OWLPEER.remoteHostId;
const ROOT = owlPeerUrl(HOST);

test("OwlPeer v2: offer parsing, host ids, transport status labels and owlpeer:// path helpers", () => {
  expect(isOwlPeerHostId(MOCK_OWLPEER.hostId)).toBe(true);
  expect(isOwlPeerHostId(HOST)).toBe(true);
  expect(isOwlPeerHostId("owl_short")).toBe(false);
  expect(isOwlPeerHostId("tc7Kq2mVx9PzR4sLw8NbT3")).toBe(false);

  expect(owlPeerStatusLabel("direct")).toBe("DIRECT");
  expect(owlPeerStatusLabel("holepunch")).toBe("P2P NAT");
  expect(owlPeerStatusLabel("relay")).toBe("E2EE RELAY");
  expect(owlPeerStatusLabel("offline")).toBe("OFFLINE");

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

test("OwlPeer v2: host, Force E2EE Relay, self-hosted relay config, pair, browse from REMOTE and copy file (zero legacy tailcat)", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });

  // 1. Remote dialog -> OwlPeer tab (legacy tailcat section is retired)
  await app.press("id:leftdock-remote-add");
  await app.press("id:remote-tab-peer");
  expect(app.shows("id:owlpeer-panel")).toBe(true);
  expect(app.shows("id:peer-share-start")).toBe(false);
  expect(app.shows("id:owlpeer-legacy-toggle")).toBe(false);
  expect(app.shows("id:owlpeer-host-start")).toBe(true);
  expect(app.shows("id:owlpeer-host-stop")).toBe(false);
  expect(app.shows("id:owlpeer-pill-direct >> text:Direct · Off")).toBe(true);
  expect(app.shows("id:owlpeer-pill-relay >> text:Relay · Not configured")).toBe(true);
  expect(app.shows("id:owlpeer-host-id")).toBe(true);
  expect(app.texts()).toContain(MOCK_OWLPEER.hostId);

  // Force Self-Hosted E2EE Relay toggle works cleanly
  expect(app.shows("id:owlpeer-force-relay")).toBe(true);
  expect(app.accessibility("id:owlpeer-force-relay")?.value).toBe("inactive");
  await app.press("id:owlpeer-force-relay");
  expect(app.accessibility("id:owlpeer-force-relay")?.value).toBe("active");
  await app.press("id:owlpeer-force-relay");
  expect(app.accessibility("id:owlpeer-force-relay")?.value).toBe("inactive");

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

  // Self-hosted relay config + secret validation
  await app.type("id:owlpeer-relay-url", "https://relay.example.com");
  await app.press("id:owlpeer-relay-add");
  expect(app.texts()).toContain("Relay URL must start with wss:// or ws://");
  await app.clear("id:owlpeer-relay-url");
  await app.type("id:owlpeer-relay-url", "wss://relay.example.com/");
  await app.press("id:owlpeer-relay-add");
  expect(app.shows("id:owlpeer-relay-0 >> text:wss://relay.example.com")).toBe(true);
  expect(app.shows("id:owlpeer-relay-0 >> text:No token")).toBe(true);
  expect(app.shows("id:owlpeer-pill-relay >> text:Relay · Token required")).toBe(true);
  await app.press("id:owlpeer-relay-test");
  expect(app.shows("id:owlpeer-relay-0 >> text:Token required")).toBe(true);
  await app.type("id:owlpeer-relay-url", "wss://relay.example.com");
  await app.type("id:owlpeer-relay-token", "has space");
  await app.press("id:owlpeer-relay-add");
  expect(app.texts()).toContain("Relay token must be 1-512 printable characters without spaces");
  await app.clear("id:owlpeer-relay-token");
  await app.type("id:owlpeer-relay-token", "s3cret-relay-token");
  await app.press("id:owlpeer-relay-add");
  expect(app.shows("id:owlpeer-relay-0 >> text:Token saved")).toBe(true);
  expect(app.shows("id:owlpeer-pill-relay >> text:Relay · Online")).toBe(true);
  await app.press("id:owlpeer-relay-test");
  expect(app.shows("id:owlpeer-relay-0 >> text:Reachable")).toBe(true);
  expect(app.texts().join("\n").includes("s3cret-relay-token")).toBe(false);

  // Firewall UAC action
  expect(app.shows("id:owlpeer-firewall-blocked")).toBe(true);
  await app.press("id:owlpeer-firewall-allow");
  expect(app.shows("id:owlpeer-firewall-blocked")).toBe(false);

  // System proxy & Auto-start toggles
  expect(app.accessibility("id:owlpeer-proxy")?.value).toBe("active");
  await app.press("id:owlpeer-proxy");
  expect(app.accessibility("id:owlpeer-proxy")?.value).toBe("inactive");
  await app.press("id:owlpeer-proxy");
  expect(app.accessibility("id:owlpeer-proxy")?.value).toBe("active");
  expect(app.accessibility("id:owlpeer-autostart")?.value).toBe("inactive");
  await app.press("id:owlpeer-autostart");
  expect(app.accessibility("id:owlpeer-autostart")?.value).toBe("active");

  // 3. Copy Pairing Offer -> URI, QR code & 6-digit pairCode
  await app.press("id:owlpeer-offer-copy");
  expect(app.texts()).toContain(mockOwlPeerOffer(["wss://relay.example.com"]));
  expect(app.shows("id:owlpeer-offer-qr-card")).toBe(true);
  expect(app.shows("id:owlpeer-offer-pair-code")).toBe(true);
  expect(app.texts()).toContain("482 916");
  expect(app.texts().join("\n").includes("s3cret-relay-token")).toBe(false);

  // 4. Pair with host
  await app.type("id:owlpeer-offer-input", "hello");
  await app.press("id:owlpeer-pair");
  expect(app.shows("id:owlpeer-error")).toBe(true);
  await app.clear("id:owlpeer-offer-input");
  await app.type("id:owlpeer-offer-input", MOCK_OWLPEER.remoteOffer);
  await app.press("id:owlpeer-pair");
  expect(app.shows("id:owlpeer-error")).toBe(false);
  expect(app.shows(`id:owlpeer-paired-${HOST}`)).toBe(true);
  expect(app.shows(`id:owlpeer-paired-${HOST} >> text:DIRECT`)).toBe(true);

  await app.press(`id:owlpeer-disconnect-${HOST}`);
  expect(app.shows(`id:owlpeer-paired-${HOST} >> text:OFFLINE`)).toBe(true);

  await app.keyboard.press("Escape");
  expect(app.shows("id:owlpeer-panel")).toBe(false);

  // 5. LeftDock REMOTE lists paired host -> click -> browse -> copy to local pane
  const row = `id:leftdock-remote-owlpeer-${HOST}`;
  expect(app.shows(row)).toBe(true);
  await app.press(row);
  expect(app.shows(`${row}-badge >> text:DIRECT`)).toBe(true);
  await app.press("id:file-pane-pane-1 >> text:D:");
  await app.keyboard.press("Enter");
  expect(app.shows("id:file-pane-pane-1 >> text:studio-notes.txt")).toBe(true);
  await app.hover("id:leftdock-remote-header");
  await app.press("id:file-pane-pane-1 >> text:studio-notes.txt");
  await app.keyboard.press("Control+c");

  const localDir = "D:\\Projects\\OwlCommander\\app-nsh";
  const localName = INITIAL_DIRS[localDir][0].name;
  await app.press(`id:file-pane-pane-2 >> text:${localName}`);
  await app.keyboard.press("Control+v");
  expect(app.shows("id:file-pane-pane-2 >> text:studio-notes.txt")).toBe(true);

  // 6. Rename & remove paired host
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

test("OwlPeer v2 relays & Force E2EE Relay settings round-trip cleanly", () => {
  expect(parsePeerRelaySettings({})).toEqual([]);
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

  applySettingsObject({
    peerRelays: [{ url: "wss://relay.example.com", token: "s3cret-relay-token" }, "wss://b.example"],
    peerForceRelay: true,
  });
  applySettingsObject({ leftDockOrder: ["places"] });
  expect(peerRelays().length).toBe(2);
  expect(peerForceRelay()).toBe(true);
  const snap = buildSettingsSnapshot() as Record<string, unknown>;
  expect(snap.peerRelays).toEqual([
    { url: "wss://relay.example.com", token: "s3cret-relay-token" },
    { url: "wss://b.example" },
  ]);
  expect(snap.peerForceRelay).toBe(true);
  expect("peerRelayUrl" in snap).toBe(false);
  expect("tailcatShareDir" in snap).toBe(false);
  applySettingsObject({ peerRelays: [], peerForceRelay: false });
  expect(peerRelays()).toEqual([]);
  expect(peerForceRelay()).toBe(false);
});
