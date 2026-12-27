import { signal } from "nsh";
import {
  backend,
  type PeerHostStatusDto,
  type PeerOfferDto,
  type PeerPairedHostDto,
  type PeerRelayEntry,
} from "./backend";
import { isOwlPeerHostId, owlPeerUrl, parseOwlPeerOffer } from "./fsTypes";
import { t, tf } from "./lang";
import {
  activeDialog,
  activePaneId,
  addLog,
  allPaneIds,
  backendLive,
  dirs,
  ensureMockFixtures,
  isValidPeerRelayToken,
  mockFsLoaded,
  navigatePane,
  normalizePeerRelayUrl,
  owlPeerStatusLabel,
  owlPeerStatusTone,
  paneMode,
  peerForceRelay,
  peerHostAutoStart,
  peerHostStatus,
  peerPairedHosts,
  peerRelayProbeBusy,
  peerRelayProbeResults,
  peerRelays,
  peerRelayUrls,
  peerRelayUseSystemProxy,
  persistSettingsNow,
  pushToast,
  schedulePersistSettings,
} from "./state";

export { owlPeerStatusLabel, owlPeerStatusTone };

/** The peer-panel copy button that just copied (highlighted ~1.6 s). */
export const peerCopiedKey = signal<string | null>(null);
let peerCopiedTimer: ReturnType<typeof setTimeout> | null = null;

export function copyWithFeedback(
  key: string,
  text: string,
  label: string,
  detail?: string,
): Promise<void> {
  const ok = () => {
    pushToast(label, detail, "ok");
    peerCopiedKey.set(key);
    if (peerCopiedTimer) clearTimeout(peerCopiedTimer);
    peerCopiedTimer = setTimeout(() => {
      peerCopiedKey.set(null);
      peerCopiedTimer = null;
    }, 1600);
  };
  if (!backendLive()) {
    ok();
    return Promise.resolve();
  }
  return backend
    .setClipboardText(text)
    .then(ok)
    .catch((err) => pushToast(t("Copy failed"), err.message, "danger"));
}

// --- OwlPeer v2 Direct & Zero-Knowledge E2EE Relay ---

export const peerOffer = signal<PeerOfferDto | null>(null);
export const peerHostBusy = signal(false);
export const peerPairBusy = signal(false);
/** Optional local folder root shared by this PC's OwlPeer host (empty = full drives). */
export const peerShareRoot = signal("");
/** Host ids with a connect in flight. */
export const peerConnectingIds = signal<string[]>([]);
export const owlPeerError = signal<string | null>(null);
/** UAC firewall action in flight. */
export const peerFirewallBusy = signal(false);

/** Mock: the first relay with a token is online, later ones share its room. */
function mockRelayEndpoints(): NonNullable<PeerHostStatusDto["relays"]> {
  const primary = peerRelays().find((r) => r.token)?.url ?? null;
  return peerRelays().map((r) => ({
    url: r.url,
    state: !r.token ? "tokenRequired" : r.url === primary ? "online" : "shared",
    error: r.token ? null : `relay token required: no token for ${r.url} on this PC`,
    lastError: null,
    lastErrorAt: null,
    onlineSince: r.url === primary ? Math.floor(Date.now() / 1000) : null,
    viaProxy: null,
    failures: 0,
    reachable: Boolean(r.token),
    sharedWith: r.token && r.url !== primary ? primary : null,
  }));
}

function mockRelayState(): PeerHostStatusDto["relayState"] {
  if (peerRelays().length === 0) return "notConfigured";
  return peerRelays().some((r) => r.token) ? "online" : "tokenRequired";
}

function mockPeerHostStatus(running: boolean): PeerHostStatusDto {
  const prev = peerHostStatus();
  const hostId = mockFsLoaded()?.MOCK_OWLPEER.hostId ?? "owl_ThisPcMock0001";
  const publicKey = mockFsLoaded()?.MOCK_OWLPEER.publicKey ?? "m0ckThisPcEd25519PublicKeyBase64urlAAAAAAAA";
  const name = mockFsLoaded()?.MOCK_OWLPEER.hostName ?? "This PC";
  const port = mockFsLoaded()?.MOCK_OWLPEER.port ?? 19427;
  const directAddrs = mockFsLoaded()?.MOCK_OWLPEER.directAddrs ?? ["192.168.1.5:19427", "100.64.0.2:19427"];
  return {
    running,
    hostId,
    publicKey,
    name,
    port: running ? port : null,
    directAddrs: running ? [...directAddrs] : [],
    relayUrl: peerRelayUrls()[0] ?? "",
    relayUrls: peerRelayUrls(),
    relayEnabled: running && peerRelays().length > 0,
    relayState: !running ? "off" : mockRelayState(),
    relayError: null,
    relayLastError: null,
    relays: running ? mockRelayEndpoints() : [],
    // Mock: a fresh PC has no inbound rule until "Allow Direct (UAC)".
    firewall: !running ? "unknown" : prev?.firewall === "allowed" ? "allowed" : "blocked",
    firewallDetail: !running
      ? "Host not running"
      : prev?.firewall === "allowed"
        ? (prev.firewallDetail ?? "")
        : "Windows Firewall: no inbound allow rule for OwlCommander.exe TCP 19427 (Private profile)",
    firewallChecking: false,
    autoStart: peerHostAutoStart(),
    shareRoot: peerShareRoot().trim() || null,
    authorized: prev?.authorized ?? [],
    activeSessions: 0,
  };
}

function upsertPairedHost(host: PeerPairedHostDto) {
  peerPairedHosts.update((prev) => {
    const idx = prev.findIndex((h) => h.hostId === host.hostId);
    return idx >= 0 ? prev.map((h, i) => (i === idx ? host : h)) : [...prev, host];
  });
}

function patchPairedHost(hostId: string, patch: Partial<PeerPairedHostDto>) {
  peerPairedHosts.update((prev) =>
    prev.map((h) => (h.hostId === hostId ? { ...h, ...patch } : h)),
  );
}

/** Mock mode: seed the paired host's drive listings so its URL browses. */
function seedMockOwlPeerDirs(hostId: string) {
  if (dirs()[owlPeerUrl(hostId)]) return;
  const loadedMock = mockFsLoaded();
  if (loadedMock) {
    const listings = loadedMock.mockOwlPeerListings(hostId);
    dirs.update((d) => ({ ...listings, ...d }));
    return;
  }
  void ensureMockFixtures().then((m) => {
    const listings = m.mockOwlPeerListings(hostId);
    dirs.update((d) => ({ ...listings, ...d }));
  });
}

/** Dock / dialog badge text for a paired host's link. */

/** Badge tone: green direct, violet relay, muted offline. */

/** Loads host status and paired hosts from the bridge (no-op data in mock mode). */
export function refreshOwlPeer(): Promise<void> {
  if (!backendLive()) {
    if (!peerHostStatus()) peerHostStatus.set(mockPeerHostStatus(false));
    return Promise.resolve();
  }
  ensureOwlPeerPairedAutoRefresh();
  return Promise.all([
    backend.peerHostStatus().then((st) => peerHostStatus.set(st)),
    backend.peerPairedList().then((list) => applyPeerPairedListIfChanged(list)),
  ])
    .then(() => undefined)
    .catch((err) => owlPeerError.set(err.message));
}

let owlPeerTimer: ReturnType<typeof setInterval> | undefined;
let owlPeerPairedBgTimer: ReturnType<typeof setInterval> | undefined;

function applyPeerPairedListIfChanged(list: PeerPairedHostDto[]) {
  const prev = peerPairedHosts();
  if (
    prev.length === list.length &&
    prev.every(
      (p, i) =>
        p.hostId === list[i].hostId &&
        p.name === list[i].name &&
        p.status === list[i].status &&
        p.direct.join(",") === list[i].direct.join(","),
    )
  ) {
    return;
  }
  peerPairedHosts.set(list);
}

/** Keeps PC's left REMOTE sidebar synchronized when a phone reverse-registers after QR / 6-digit pairing. */
export function ensureOwlPeerPairedAutoRefresh(intervalMs = 4000) {
  if (owlPeerPairedBgTimer !== undefined || !backendLive()) return;
  owlPeerPairedBgTimer = setInterval(() => {
    if (!backendLive() || !peerHostStatus()?.running) return;
    backend
      .peerPairedList()
      .then((list) => applyPeerPairedListIfChanged(list))
      .catch(() => {});
  }, intervalMs);
}

/** While the Remote dialog is open, refresh host status and paired peers every 3 s so relay
 *  reconnects, firewall checks, and newly paired phones show up immediately (live bridge only). */
export function startOwlPeerPolling(intervalMs = 3000) {
  ensureOwlPeerPairedAutoRefresh();
  if (owlPeerTimer !== undefined || !backendLive()) return;
  owlPeerTimer = setInterval(() => {
    if (activeDialog()?.kind !== "remoteSftp") {
      clearInterval(owlPeerTimer);
      owlPeerTimer = undefined;
      return;
    }
    backend
      .peerHostStatus()
      .then((st) => peerHostStatus.set(st))
      .catch(() => {});
    backend
      .peerPairedList()
      .then((list) => applyPeerPairedListIfChanged(list))
      .catch(() => {});
  }, intervalMs);
}

/** Explicit user action: add the inbound firewall rule through UAC. */
export function allowPeerFirewall(): Promise<void> {
  if (peerFirewallBusy()) return Promise.resolve();
  owlPeerError.set(null);
  if (!backendLive()) {
    const st = peerHostStatus();
    if (st) {
      peerHostStatus.set({
        ...st,
        firewall: "allowed",
        firewallDetail: "allowed by rule 'OwlCommander OwlPeer Direct (TCP 19427)' (Private)",
      });
    }
    pushToast(t("Direct allowed through Windows Firewall"), undefined, "ok");
    return Promise.resolve();
  }
  peerFirewallBusy.set(true);
  return backend
    .peerFirewallAllow()
    .then((st) => {
      peerHostStatus.set(st);
      if (st.firewall === "allowed") {
        pushToast(t("Direct allowed through Windows Firewall"), st.firewallDetail, "ok");
      } else {
        pushToast(t("Firewall rule failed"), st.firewallDetail, "warn");
      }
    })
    .catch((err) => {
      owlPeerError.set(err.message);
      pushToast(t("Firewall rule failed"), err.message, "danger");
    })
    .finally(() => peerFirewallBusy.set(false));
}

/** Settings switch: tunnel the relay through the system proxy. */
export function setPeerRelayUseSystemProxy(on: boolean): Promise<void> {
  peerRelayUseSystemProxy.set(on);
  schedulePersistSettings();
  if (!backendLive()) return Promise.resolve();
  return backend
    .peerRelayConfig({ useSystemProxy: on })
    .then(() => refreshOwlPeer())
    .catch((err) => owlPeerError.set(err.message));
}

/** Settings switch: force all transfers through self-hosted E2EE relay (hides local/public IP). */
export function setPeerForceRelay(on: boolean): Promise<void> {
  peerForceRelay.set(on);
  schedulePersistSettings();
  if (!backendLive()) return Promise.resolve();
  return backend
    .peerRelayConfig({ forceRelay: on })
    .then(() => refreshOwlPeer())
    .catch((err) => owlPeerError.set(err.message));
}

/**
 * "Test relays": DNS/TCP/TLS/WebSocket preflight from this PC to every relay
 * endpoint (and a paired host's, when given), one verdict per endpoint.
 */
export function probePeerRelays(hostId?: string): Promise<void> {
  if (peerRelayProbeBusy()) return Promise.resolve();
  if (!backendLive()) {
    peerRelayProbeResults.set(
      peerRelays().map((r, i) => ({
        url: r.url,
        ok: Boolean(r.token),
        verdict: r.token ? ("reachable" as const) : ("tokenRequired" as const),
        stage: r.token ? "ok" : "auth",
        error: r.token ? null : "relay token required",
        ms: 120 + i * 40,
        viaProxy: null,
        hasToken: Boolean(r.token),
      })),
    );
    return Promise.resolve();
  }
  peerRelayProbeBusy.set(true);
  return backend
    .peerRelayProbe({ relays: peerRelays(), ...(hostId ? { hostId } : {}) })
    .then((r) => peerRelayProbeResults.set(r.results))
    .catch((err) => owlPeerError.set(err.message))
    .finally(() => peerRelayProbeBusy.set(false));
}

/**
 * Replaces this PC's relay list: saved to settings first (the bridge reads
 * relays and tokens from there), then applied; a running host re-registers.
 * Returns an error message, or null when saved.
 */
function applyPeerRelays(next: PeerRelayEntry[]): Promise<string | null> {
  peerRelays.set(next);
  peerRelayProbeResults.set([]);
  if (!backendLive()) {
    if (peerHostStatus()?.running) peerHostStatus.set(mockPeerHostStatus(true));
    return Promise.resolve(null);
  }
  return persistSettingsNow()
    .then(() => backend.peerRelayConfig({ relays: next }))
    .then(() => (peerHostStatus()?.running ? startPeerHost(true) : refreshOwlPeer()))
    .then(() => null)
    .catch((err) => err.message as string);
}

/** Adds (or updates the token of) a relay. An empty token keeps the current one. */
export function addPeerRelay(rawUrl: string, rawToken: string): Promise<string | null> {
  const url = normalizePeerRelayUrl(rawUrl);
  const token = rawToken.trim();
  if (!/^wss?:\/\/[^\s/?#]+/i.test(url)) {
    return Promise.resolve(t("Relay URL must start with wss:// or ws://"));
  }
  if (token !== "" && !isValidPeerRelayToken(token)) {
    return Promise.resolve(t("Relay token must be 1-512 printable characters without spaces"));
  }
  const list = peerRelays();
  const i = list.findIndex((r) => r.url === url);
  const next =
    i < 0
      ? [...list, { url, token }]
      : list.map((r, j) => (j === i ? { url, token: token || r.token } : r));
  return applyPeerRelays(next);
}

export function removePeerRelay(url: string): Promise<string | null> {
  return applyPeerRelays(peerRelays().filter((r) => r.url !== url));
}

/** Clears the saved token of one relay (the URL stays). */
export function clearPeerRelayToken(url: string): Promise<string | null> {
  return applyPeerRelays(peerRelays().map((r) => (r.url === url ? { url, token: "" } : r)));
}

/** Startup: refresh, then honour `peerHostAutoStart`. */
export function initOwlPeer(): Promise<void> {
  if (backendLive()) {
    backend
      .peerRelayConfig({ useSystemProxy: peerRelayUseSystemProxy(), relays: peerRelays() })
      .catch(() => {});
  }
  return refreshOwlPeer().then(() => {
    if (peerHostAutoStart() && !peerHostStatus()?.running) return startPeerHost(true);
  });
}

export function startPeerHost(quiet = false): Promise<void> {
  if (peerHostBusy()) return Promise.resolve();
  owlPeerError.set(null);
  if (!backendLive()) {
    return ensureMockFixtures().then((m) => {
      peerHostStatus.set(mockPeerHostStatus(true));
      if (!quiet) pushToast(t("OwlPeer host started"), m.MOCK_OWLPEER.directAddrs[0], "ok");
    });
  }
  peerHostBusy.set(true);
  const customRoot = peerShareRoot().trim();
  return backend
    .peerHostStart({
      relays: peerRelays(),
      relay: true,
      useSystemProxy: peerRelayUseSystemProxy(),
      ...(customRoot ? { shareRoot: customRoot } : {}),
    })
    .then((st) => {
      peerHostStatus.set(st);
      if (!quiet) pushToast(t("OwlPeer host started"), st.directAddrs[0] ?? st.hostId, "ok");
    })
    .catch((err) => {
      owlPeerError.set(err.message);
      if (!quiet) pushToast(t("OwlPeer host failed"), err.message, "danger");
    })
    .finally(() => peerHostBusy.set(false));
}

export function stopPeerHost(): Promise<void> {
  if (peerHostBusy()) return Promise.resolve();
  owlPeerError.set(null);
  peerOffer.set(null);
  if (!backendLive()) {
    peerHostStatus.set(mockPeerHostStatus(false));
    pushToast(t("OwlPeer host stopped"), undefined, "ok");
    return Promise.resolve();
  }
  peerHostBusy.set(true);
  return backend
    .peerHostStop()
    .then((st) => {
      peerHostStatus.set(st);
      pushToast(t("OwlPeer host stopped"), undefined, "ok");
    })
    .catch((err) => owlPeerError.set(err.message))
    .finally(() => peerHostBusy.set(false));
}

export function setPeerHostAutoStart(enabled: boolean): Promise<void> {
  peerHostAutoStart.set(enabled);
  schedulePersistSettings();
  const st = peerHostStatus();
  if (st) peerHostStatus.set({ ...st, autoStart: enabled });
  if (!backendLive()) return Promise.resolve();
  return backend
    .peerHostAutostart(enabled)
    .then(() => undefined)
    .catch((err) => owlPeerError.set(err.message));
}

/** Creates a single-use (10 min) pairing offer; the host must be running. */
export function generatePeerOffer(): Promise<PeerOfferDto | null> {
  owlPeerError.set(null);
  if (!peerHostStatus()?.running) {
    owlPeerError.set(t("Start the host before creating a pairing offer"));
    return Promise.resolve(null);
  }
  if (!backendLive()) {
    return ensureMockFixtures().then((m) => {
      const offer: PeerOfferDto = {
        uri: m.mockOwlPeerOffer(peerRelayUrls()),
        pairCode: "482916",
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      };
      peerOffer.set(offer);
      return offer;
    });
  }
  return backend
    .peerHostOffer()
    .then((offer) => {
      peerOffer.set(offer);
      return offer;
    })
    .catch((err) => {
      owlPeerError.set(err.message);
      return null;
    });
}

/** Copies the active 6-digit short pairing code to the clipboard. */
export function copyPeerPairCode(): Promise<void> {
  const code = peerOffer()?.pairCode?.trim();
  if (!code) return Promise.resolve();
  return copyWithFeedback(
    "pairCode",
    code,
    t("Pairing code copied"),
    t("Single-use 6-digit code (valid 10 min, locks after 5 wrong attempts)."),
  );
}

/** Generates a fresh offer and copies it to the clipboard. */
export function copyPeerOffer(): Promise<void> {
  return generatePeerOffer().then((offer) => {
    if (offer) {
      return copyWithFeedback(
        "offer",
        offer.uri,
        t("Pairing offer copied"),
        t("Single-use, valid for 10 minutes. Treat it like a password."),
      );
    }
  });
}

export function revokePeerClient(pub: string): Promise<void> {
  const drop = () => {
    const st = peerHostStatus();
    if (st) {
      peerHostStatus.set({ ...st, authorized: st.authorized.filter((a) => a.pub !== pub) });
    }
    pushToast(t("Peer access revoked"), undefined, "warn");
  };
  if (!backendLive()) {
    drop();
    return Promise.resolve();
  }
  return backend
    .peerHostRevoke(pub)
    .then(drop)
    .catch((err) => owlPeerError.set(err.message));
}

/** Pairs with a host from its `owlpeer://offer?...` invite. */
export function pairWithOffer(uri: string): Promise<PeerPairedHostDto | null> {
  const raw = uri.trim();
  owlPeerError.set(null);
  const parsed = parseOwlPeerOffer(raw);
  if (!parsed) {
    owlPeerError.set(t("Not an OwlPeer pairing offer (expected owlpeer://offer?…)"));
    return Promise.resolve(null);
  }
  if (peerPairBusy()) return Promise.resolve(null);
  const done = (host: PeerPairedHostDto) => {
    upsertPairedHost(host);
    pushToast(t("Paired with host"), host.name, "ok");
    return host;
  };
  if (!backendLive()) {
    seedMockOwlPeerDirs(parsed.id);
    return Promise.resolve(
      done({
        hostId: parsed.id,
        name: parsed.name,
        pub: parsed.pub,
        direct: parsed.direct,
        relay: parsed.relay,
        addedAt: Math.floor(Date.now() / 1000),
        status: "direct",
        via: parsed.direct[0] ?? null,
        lastError: null,
      }),
    );
  }
  peerPairBusy.set(true);
  return backend
    .peerPair(raw)
    .then(done)
    .catch((err) => {
      owlPeerError.set(err.message);
      pushToast(t("Pairing failed"), err.message, "danger");
      return null;
    })
    .finally(() => peerPairBusy.set(false));
}

/** Connects (direct first, relay fallback) and opens the host's drives in `paneId`. */
export function connectPairedHost(hostId: string, paneId = activePaneId()): Promise<boolean> {
  owlPeerError.set(null);
  if (peerConnectingIds().includes(hostId)) return Promise.resolve(false);
  if (!backendLive()) {
    seedMockOwlPeerDirs(hostId);
    const host = peerPairedHosts().find((h) => h.hostId === hostId);
    patchPairedHost(hostId, { status: "direct", via: host?.direct[0] ?? null, lastError: null });
    return navigatePane(paneId, owlPeerUrl(hostId));
  }
  peerConnectingIds.update((ids) => [...ids, hostId]);
  return backend
    .peerConnect(hostId)
    .then(({ url, ...host }) => {
      upsertPairedHost(host);
      return navigatePane(paneId, url || owlPeerUrl(hostId));
    })
    .catch((err) => {
      patchPairedHost(hostId, { status: "offline", lastError: err.message });
      owlPeerError.set(err.message);
      pushToast(t("OwlPeer connection failed"), err.message, "danger");
      return false;
    })
    .finally(() => peerConnectingIds.update((ids) => ids.filter((x) => x !== hostId)));
}

export function disconnectPairedHost(hostId: string): Promise<void> {
  patchPairedHost(hostId, { status: "offline", via: null });
  if (!backendLive()) return Promise.resolve();
  return backend
    .peerDisconnect(hostId)
    .then(() => undefined)
    .catch(() => undefined);
}

export function removePairedHost(hostId: string): Promise<void> {
  const host = peerPairedHosts().find((h) => h.hostId === hostId);
  peerPairedHosts.update((prev) => prev.filter((h) => h.hostId !== hostId));
  if (host) pushToast(t("Removed paired host"), host.name, "warn");
  if (!backendLive()) return Promise.resolve();
  return backend
    .peerRemove(hostId)
    .then(() => undefined)
    .catch((err) => owlPeerError.set(err.message));
}

export function renamePairedHost(hostId: string, name: string): Promise<boolean> {
  const clean = name.trim();
  if (!clean) return Promise.resolve(false);
  if (!backendLive()) {
    patchPairedHost(hostId, { name: clean });
    return Promise.resolve(true);
  }
  return backend
    .peerRename(hostId, clean)
    .then((host) => {
      upsertPairedHost(host);
      return true;
    })
    .catch((err) => {
      pushToast(t("Rename failed"), err.message, "danger");
      return false;
    });
}
