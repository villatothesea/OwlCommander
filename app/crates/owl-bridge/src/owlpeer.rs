//! OwlPeer (`owlpeer://`): persistent paired hosts over direct TCP or an
//! untrusted E2EE WebSocket relay (ADR 0079). No SSH server, no `sftp`/`scp`
//! or `curl` subprocess is involved.
//!
//! * [`crypto`] — Ed25519 identity, X25519 + HKDF + ChaCha20-Poly1305 channel.
//! * [`host`] — `OwlHost`: TCP listener, relay registration, file operations.
//! * [`client`] — Direct-first / relay-fallback sessions with request ids.
//! * [`ws`] — minimal RFC 6455 client for `relay/owl-relay`.
//! * [`proxy`] — system / env HTTP proxy (`CONNECT`) for the relay.
//! * [`firewall`] — Windows Firewall check and the explicit UAC allow.
//!
//! [`PeerNode`] owns one tokio runtime, this installation's identity, the
//! trust stores in the config directory, the optional host, and the client
//! session pool. The synchronous `vfs_*` functions back `remote.rs`.

pub mod cli;
pub mod client;
pub mod crypto;
pub mod firewall;
pub mod host;
pub mod proxy;
pub mod v2_transfer;
pub mod ws;

#[cfg(test)]
mod tests;

use crate::remote::{self, RemoteItem};
use anyhow::{Context as _, Result, bail};
use client::{ClientSession, Dial};
use crypto::{Identity, b64, host_id_for, is_valid_host_id, unb64_32};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

/// This PC's relay credentials, keyed by canonical relay URL.
///
/// A token is a local secret of each machine: it is sent only to its relay
/// (bearer header), never put in pairing offers, status, logs or the UI.
#[derive(Default)]
pub struct RelayTokens(Mutex<HashMap<String, String>>);

/// Redacted: lists which relays have a token, never the token.
impl std::fmt::Debug for RelayTokens {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let mut urls: Vec<String> = lock(&self.0).keys().cloned().collect();
        urls.sort();
        f.debug_struct("RelayTokens")
            .field("urls_with_token", &urls)
            .finish()
    }
}

impl RelayTokens {
    fn key(url: &str) -> Option<String> {
        ws::WsUrl::parse(url).ok().map(|u| u.canonical())
    }

    pub fn get(&self, url: &str) -> Option<String> {
        Self::key(url).and_then(|k| lock(&self.0).get(&k).cloned())
    }

    pub fn has(&self, url: &str) -> bool {
        self.get(url).is_some()
    }

    /// Sets (or with `None` / empty, clears) the token for `url`.
    pub fn set(&self, url: &str, token: Option<&str>) -> Result<()> {
        let key = Self::key(url).with_context(|| format!("Bad relay URL: {url}"))?;
        match token.map(str::trim).filter(|t| !t.is_empty()) {
            Some(t) => {
                if !ws::valid_relay_token(t) {
                    bail!("A relay token must be 1-512 printable characters without spaces");
                }
                lock(&self.0).insert(key, t.to_string());
            }
            None => {
                lock(&self.0).remove(&key);
            }
        }
        Ok(())
    }

    /// Replaces every token (settings are the source of truth).
    pub fn replace(&self, entries: &[RelayEntry]) {
        let mut map = HashMap::new();
        for e in entries {
            if let (Some(k), Some(t)) = (Self::key(&e.url), e.token.as_deref())
                && ws::valid_relay_token(t)
            {
                map.insert(k, t.to_string());
            }
        }
        *lock(&self.0) = map;
    }
}

/// One configured relay: URL plus this PC's optional token.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RelayEntry {
    pub url: String,
    pub token: Option<String>,
}
/// How long a client waits for `info` after connecting.
const INFO_TIMEOUT: Duration = Duration::from_secs(10);
pub const DEFAULT_PORT: u16 = 19427;
/// Bytes per file chunk message (OwlPeer v2: 1 MiB streaming chunks).
pub const CHUNK: usize = v2_transfer::CHUNK_V2;
/// Chunk requests kept in flight per transfer (16 MiB sliding pipeline).
const WINDOW: usize = v2_transfer::WINDOW_V2;
/// Largest direct-TCP frame accepted.
const MAX_TCP_FRAME: usize = 8 * 1024 * 1024;
const OFFER_TTL: Duration = Duration::from_secs(600);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

pub(crate) fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
pub(crate) fn now_nanos() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

pub(crate) fn write_json_atomic(path: &Path, value: &Value) -> Result<()> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(value)?)
        .with_context(|| format!("Write {}", tmp.display()))?;
    fs::rename(&tmp, path).with_context(|| format!("Replace {}", path.display()))
}

/// Aborts a spawned task when dropped.
pub struct AbortOnDrop(pub(crate) JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// A bidirectional frame pipe (direct TCP, relay client socket, or one
/// relay sub-stream). Frames are opaque byte vectors.
pub struct Pipe {
    pub(crate) tx: mpsc::Sender<Vec<u8>>,
    pub(crate) rx: mpsc::Receiver<Vec<u8>>,
    pub(crate) guards: Vec<AbortOnDrop>,
}

/// Direct TCP framing: `[u32 BE length][frame]`.
pub(crate) fn tcp_pipe(stream: TcpStream) -> Pipe {
    let (mut r, mut w) = stream.into_split();
    let (in_tx, in_rx) = mpsc::channel::<Vec<u8>>(64);
    let (out_tx, mut out_rx) = mpsc::channel::<Vec<u8>>(64);
    let reader = tokio::spawn(async move {
        while let Ok(len) = r.read_u32().await {
            if len as usize > MAX_TCP_FRAME {
                break;
            }
            let mut buf = vec![0u8; len as usize];
            if r.read_exact(&mut buf).await.is_err() || in_tx.send(buf).await.is_err() {
                break;
            }
        }
    });
    // The writer is not aborted: it drains queued frames (e.g. a handshake
    // `reject`) and shuts the socket down once every sender is gone.
    tokio::spawn(async move {
        while let Some(f) = out_rx.recv().await {
            if w.write_u32(f.len() as u32).await.is_err() || w.write_all(&f).await.is_err() {
                break;
            }
        }
        let _ = w.shutdown().await;
    });
    Pipe {
        tx: out_tx,
        rx: in_rx,
        guards: vec![AbortOnDrop(reader)],
    }
}

// ---------------------------------------------------------------------------
// Trust stores
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuthorizedClient {
    #[serde(rename = "pub")]
    pub pub_key: String,
    pub name: String,
    pub added_at: u64,
}

/// `<config_dir>/owlpeer-authorized.json`: client keys this host serves.
pub struct AuthorizedStore {
    path: PathBuf,
    items: Mutex<Vec<AuthorizedClient>>,
}

impl AuthorizedStore {
    pub fn open(dir: &Path) -> Self {
        let path = dir.join("owlpeer-authorized.json");
        let items = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Self {
            path,
            items: Mutex::new(items),
        }
    }

    pub fn list(&self) -> Vec<AuthorizedClient> {
        lock(&self.items).clone()
    }

    pub fn contains(&self, key: &[u8; 32]) -> bool {
        let k = b64(key);
        lock(&self.items).iter().any(|c| c.pub_key == k)
    }

    pub fn add(&self, key: &[u8; 32], name: &str) -> Result<()> {
        let mut items = lock(&self.items);
        let k = b64(key);
        if !items.iter().any(|c| c.pub_key == k) {
            items.push(AuthorizedClient {
                pub_key: k,
                name: name.to_string(),
                added_at: now_secs(),
            });
            write_json_atomic(&self.path, &serde_json::to_value(&*items)?)?;
        }
        Ok(())
    }

    pub fn remove(&self, pub_b64: &str) -> Result<bool> {
        let mut items = lock(&self.items);
        let before = items.len();
        items.retain(|c| c.pub_key != pub_b64.trim());
        if items.len() == before {
            return Ok(false);
        }
        write_json_atomic(&self.path, &serde_json::to_value(&*items)?)?;
        Ok(true)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PairedHost {
    pub host_id: String,
    pub name: String,
    #[serde(rename = "pub")]
    pub pub_key: String,
    #[serde(default)]
    pub direct: Vec<String>,
    /// Primary relay (kept for older records / readers).
    #[serde(default)]
    pub relay: String,
    /// Every relay endpoint the host was registered on or offered.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub relays: Vec<String>,
    pub added_at: u64,
}

impl PairedHost {
    /// Relay endpoints of this record in preference order.
    pub fn relay_list(&self) -> Vec<String> {
        let mut out = self.relays.clone();
        if !self.relay.trim().is_empty() && !out.contains(&self.relay) {
            out.insert(0, self.relay.clone());
        }
        out
    }
}

/// Canonical (`wss://host[:port]/base`) relay URLs, deduplicated, invalid
/// entries dropped, order kept.
pub fn canonical_relays<S: AsRef<str>>(urls: &[S]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for u in urls {
        let u = u.as_ref().trim();
        if u.is_empty() {
            continue;
        }
        match ws::WsUrl::parse(u) {
            Ok(w) => {
                let c = w.canonical();
                if !out.contains(&c) {
                    out.push(c);
                }
            }
            Err(e) => log::warn!("owlpeer: ignoring relay {u}: {e:#}"),
        }
    }
    out
}

/// `<config_dir>/owlpeer-paired.json`: remote hosts this client trusts.
pub struct PairedStore {
    path: PathBuf,
    items: Mutex<Vec<PairedHost>>,
}

impl PairedStore {
    pub fn open(dir: &Path) -> Self {
        let path = dir.join("owlpeer-paired.json");
        let items = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Self {
            path,
            items: Mutex::new(items),
        }
    }

    pub fn list(&self) -> Vec<PairedHost> {
        lock(&self.items).clone()
    }

    pub fn get(&self, host_id: &str) -> Option<PairedHost> {
        lock(&self.items)
            .iter()
            .find(|h| h.host_id == host_id)
            .cloned()
    }

    fn save(&self, items: &[PairedHost]) -> Result<()> {
        write_json_atomic(&self.path, &serde_json::to_value(items)?)
    }

    pub fn upsert(&self, host: PairedHost) -> Result<()> {
        let mut items = lock(&self.items);
        match items.iter_mut().find(|h| h.host_id == host.host_id) {
            Some(h) => *h = host,
            None => items.push(host),
        }
        self.save(&items)
    }

    pub fn update(
        &self,
        host_id: &str,
        f: impl FnOnce(&mut PairedHost),
    ) -> Result<Option<PairedHost>> {
        let mut items = lock(&self.items);
        let Some(h) = items.iter_mut().find(|h| h.host_id == host_id) else {
            return Ok(None);
        };
        f(h);
        let out = h.clone();
        self.save(&items)?;
        Ok(Some(out))
    }

    pub fn remove(&self, host_id: &str) -> Result<bool> {
        let mut items = lock(&self.items);
        let before = items.len();
        items.retain(|h| h.host_id != host_id);
        if items.len() == before {
            return Ok(false);
        }
        self.save(&items)?;
        Ok(true)
    }
}

// ---------------------------------------------------------------------------
// Pairing offer URI
// ---------------------------------------------------------------------------

/// `owlpeer://offer?v=1&id=…&pub=…&direct=ip:port,…&relay=…[&relays=…]&token=…&name=…`
///
/// `relay` is the endpoint the host is registered on; `relays` (only when
/// there is more than one) lists every endpoint in preference order.
/// Older readers ignore `relays`.
#[derive(Clone, Debug, Eq)]
pub struct Offer {
    pub host_id: String,
    pub pub_key: [u8; 32],
    pub direct: Vec<String>,
    pub relays: Vec<String>,
    pub token: String,
    pub short_code: String,
    pub name: String,
}

impl PartialEq for Offer {
    fn eq(&self, other: &Self) -> bool {
        self.host_id == other.host_id
            && self.pub_key == other.pub_key
            && self.direct == other.direct
            && self.relays == other.relays
            && self.token == other.token
            && self.name == other.name
    }
}

fn query_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

impl Offer {
    /// Primary relay (first of `relays`).
    pub fn relay(&self) -> &str {
        self.relays.first().map(String::as_str).unwrap_or("")
    }

    pub fn to_uri(&self) -> String {
        let extra = if self.relays.len() > 1 {
            format!("&relays={}", query_encode(&self.relays.join(",")))
        } else {
            String::new()
        };
        format!(
            "owlpeer://offer?v=1&id={}&pub={}&direct={}&relay={}{extra}&token={}&name={}",
            self.host_id,
            b64(&self.pub_key),
            query_encode(&self.direct.join(",")),
            query_encode(self.relay()),
            query_encode(&self.token),
            query_encode(&self.name)
        )
    }

    pub fn parse(raw: &str) -> Result<Self> {
        let raw = raw.trim();
        let query = raw
            .strip_prefix("owlpeer://offer?")
            .or_else(|| raw.strip_prefix("owlpeer://offer/?"))
            .context("Not an OwlPeer pairing offer (expected owlpeer://offer?…)")?;
        let mut kv: HashMap<String, String> = HashMap::new();
        for pair in query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                kv.insert(k.to_string(), remote::percent_decode(&v.replace('+', " ")));
            }
        }
        if kv.get("v").map(String::as_str) != Some("1") {
            bail!("Unsupported OwlPeer offer version");
        }
        let host_id = kv.get("id").cloned().context("Offer has no host id")?;
        let pub_key = unb64_32(kv.get("pub").context("Offer has no host key")?)?;
        if !is_valid_host_id(&host_id) || host_id_for(&pub_key) != host_id {
            bail!("Offer host id does not match its public key");
        }
        let token = kv.get("token").cloned().unwrap_or_default();
        if token.is_empty() {
            bail!("Offer has no pairing token");
        }
        let direct: Vec<String> = kv
            .get("direct")
            .map(|d| {
                d.split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        for d in &direct {
            d.parse::<std::net::SocketAddr>()
                .with_context(|| format!("Bad direct address in offer: {d}"))?;
        }
        let mut relays: Vec<String> = Vec::new();
        for r in kv
            .get("relay")
            .into_iter()
            .chain(kv.get("relays"))
            .flat_map(|v| v.split(','))
            .map(str::trim)
            .filter(|r| !r.is_empty())
        {
            ws::WsUrl::parse(r).with_context(|| format!("Bad relay in offer: {r}"))?;
            if !relays.iter().any(|x| x == r) {
                relays.push(r.to_string());
            }
        }
        Ok(Self {
            host_id,
            pub_key,
            direct,
            relays,
            token,
            short_code: String::new(),
            name: kv.get("name").cloned().unwrap_or_default(),
        })
    }
}

// ---------------------------------------------------------------------------
// Host config / local addresses
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default)]
pub struct HostConfig {
    /// TCP port; `0` picks a free port.
    pub port: u16,
    /// Relay endpoints in failover order; empty disables the relay.
    pub relays: Vec<String>,
    pub share_root: Option<PathBuf>,
    /// Override the advertised `ip:port` list (else LAN + Tailscale probes);
    /// `ip:0` means "this ip, bound port".
    pub advertise: Option<Vec<String>>,
    /// Listen on `127.0.0.1` only (tests; avoids a firewall prompt).
    pub loopback_only: bool,
}

/// One IPv4 address of a local network adapter.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct AdapterAddr {
    /// Adapter friendly name (`Wi-Fi`, `vEthernet (WSL)`, `Tailscale`).
    pub name: String,
    /// IANA `ifType` (6 Ethernet, 71 Wi-Fi, 53 virtual/TUN, 24 loopback).
    pub if_type: u32,
    pub up: bool,
    /// The adapter has a default gateway (a real routed network).
    pub has_gateway: bool,
    pub ip: std::net::Ipv4Addr,
}

const IF_TYPE_ETHERNET: u32 = 6;
const IF_TYPE_SOFTWARE_LOOPBACK: u32 = 24;
const IF_TYPE_PROP_VIRTUAL: u32 = 53;
const IF_TYPE_WIFI: u32 = 71;
/// Most direct candidates put into one offer.
const MAX_CANDIDATES: usize = 8;

fn is_private_v4(ip: std::net::Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 10 || (o[0] == 172 && (16..=31).contains(&o[1])) || (o[0] == 192 && o[1] == 168)
}

fn is_cgnat_v4(ip: std::net::Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 100 && (64..=127).contains(&o[1])
}

/// Whether `ip` can plausibly be reached from another machine.
fn is_dialable_ipv4(ip: std::net::Ipv4Addr) -> bool {
    let o = ip.octets();
    if ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
    {
        return false;
    }
    // 0.0.0.0/8 "this network", 240.0.0.0/4 reserved.
    if o[0] == 0 || o[0] >= 240 {
        return false;
    }
    // 198.18.0.0/15: RFC 2544 benchmarking, hijacked by TUN fake-IP proxies.
    !(o[0] == 198 && (o[1] == 18 || o[1] == 19))
}

/// Host-only virtual switches: reachable from this PC's VMs, never from
/// another PC. (A Hyper-V *external* switch carries the real LAN address,
/// so a plain `vEthernet (…)` name is not enough to skip it.)
fn adapter_name_is_host_only(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    [
        "wsl",
        "default switch",
        "dockernat",
        "(nat)",
        "virtualbox host-only",
        "vmware network adapter vmnet",
        "loopback",
        "bluetooth",
    ]
    .iter()
    .any(|bad| n.contains(bad))
}

/// Rank of an address as a direct candidate (lower = better); `None` =
/// never advertise it.
///
/// 0. private address on a physical Ethernet / Wi-Fi adapter with a gateway
/// 1. Tailscale / CGNAT `100.64/10`
/// 2. other private addresses (gateway-less, internal switches)
/// 3. public addresses (port forward / static IP)
///
/// Never: down or loopback adapters, APIPA `169.254/16`, the `198.18/15`
/// TUN fake-IP range, host-only virtual switches, and gateway-less virtual
/// TUN adapters (a proxy's TUN adapter may use private addresses).
pub(crate) fn candidate_rank(a: &AdapterAddr) -> Option<u8> {
    if !a.up
        || a.if_type == IF_TYPE_SOFTWARE_LOOPBACK
        || !is_dialable_ipv4(a.ip)
        || adapter_name_is_host_only(&a.name)
    {
        return None;
    }
    if is_cgnat_v4(a.ip) {
        return Some(1);
    }
    if a.if_type == IF_TYPE_PROP_VIRTUAL && !a.has_gateway {
        return None;
    }
    if is_private_v4(a.ip) {
        let physical = matches!(a.if_type, IF_TYPE_ETHERNET | IF_TYPE_WIFI);
        return Some(if physical && a.has_gateway { 0 } else { 2 });
    }
    Some(3)
}

/// Filters and ranks adapter addresses into the advertised candidate list.
pub(crate) fn rank_candidates(addrs: &[AdapterAddr]) -> Vec<std::net::Ipv4Addr> {
    let mut ranked: Vec<(u8, usize, std::net::Ipv4Addr)> = addrs
        .iter()
        .enumerate()
        .filter_map(|(i, a)| candidate_rank(a).map(|r| (r, i, a.ip)))
        .collect();
    ranked.sort();
    let mut out: Vec<std::net::Ipv4Addr> = Vec::new();
    for (_, _, ip) in ranked {
        if !out.contains(&ip) {
            out.push(ip);
        }
    }
    out.truncate(MAX_CANDIDATES);
    out
}

/// IPv4 addresses a peer on the same LAN / VPN can actually dial.
///
/// Adapter enumeration is required, not a default-route probe: with a TUN
/// proxy active, `UdpSocket::connect("8.8.8.8:80")`
/// reports the proxy's fake-IP address (`198.18.0.1`) instead of the real
/// Wi-Fi address, so an offer built from it can never be reached (0079).
pub fn local_ipv4s() -> Vec<std::net::Ipv4Addr> {
    let mut addrs = adapter_addrs();
    if addrs.is_empty() {
        addrs = probe_ipv4s()
            .into_iter()
            .map(|ip| AdapterAddr {
                name: String::new(),
                if_type: IF_TYPE_ETHERNET,
                up: true,
                has_gateway: true,
                ip,
            })
            .collect();
    }
    rank_candidates(&addrs)
}

/// Default-route + Tailscale probes (non-Windows fallback, and Windows when
/// adapter enumeration fails). No packets are sent.
fn probe_ipv4s() -> Vec<std::net::Ipv4Addr> {
    let mut out = Vec::new();
    for probe in ["8.8.8.8:80", "100.100.100.100:53"] {
        let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") else {
            continue;
        };
        if sock.connect(probe).is_err() {
            continue;
        }
        if let Ok(std::net::SocketAddr::V4(a)) = sock.local_addr() {
            let ip = *a.ip();
            if !ip.is_unspecified() && !ip.is_loopback() && !out.contains(&ip) {
                out.push(ip);
            }
        }
    }
    out
}

/// Every IPv4 unicast address of every adapter (`GetAdaptersAddresses`).
#[cfg(windows)]
#[allow(unsafe_code)]
pub(crate) fn adapter_addrs() -> Vec<AdapterAddr> {
    use windows::Win32::NetworkManagement::IpHelper::{
        GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER,
        GAA_FLAG_SKIP_MULTICAST, GetAdaptersAddresses, IP_ADAPTER_ADDRESSES_LH,
    };
    use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
    use windows::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};

    const ERROR_BUFFER_OVERFLOW: u32 = 111;
    let flags = GAA_FLAG_SKIP_ANYCAST
        | GAA_FLAG_SKIP_MULTICAST
        | GAA_FLAG_SKIP_DNS_SERVER
        | GAA_FLAG_INCLUDE_GATEWAYS;
    let mut size = 16 * 1024u32;
    // u64 storage keeps the adapter structs 8-byte aligned.
    let mut buf: Vec<u64> = Vec::new();
    let mut tries = 0;
    let base: *mut IP_ADAPTER_ADDRESSES_LH = loop {
        buf.resize((size as usize).div_ceil(8), 0);
        let first = buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH;
        let rc = unsafe { GetAdaptersAddresses(0, flags, None, Some(first), &mut size) };
        if rc == 0 {
            break first;
        }
        tries += 1;
        if rc != ERROR_BUFFER_OVERFLOW || tries > 3 {
            return Vec::new();
        }
    };

    let mut out = Vec::new();
    let mut cur = base;
    while !cur.is_null() {
        // SAFETY: the list lives in `buf` for the whole loop.
        let adapter = unsafe { &*cur };
        let name = unsafe { adapter.FriendlyName.to_string().unwrap_or_default() };
        let up = adapter.OperStatus == IfOperStatusUp;
        let has_gateway = !adapter.FirstGatewayAddress.is_null();
        let mut u = adapter.FirstUnicastAddress;
        while !u.is_null() {
            let entry = unsafe { &*u };
            let sa = entry.Address.lpSockaddr;
            if !sa.is_null() && unsafe { (*sa).sa_family } == AF_INET {
                let v4 = unsafe { &*(sa as *const SOCKADDR_IN) };
                // `S_addr` holds the four address bytes in network order.
                let ip = std::net::Ipv4Addr::from(unsafe { v4.sin_addr.S_un.S_addr }.to_ne_bytes());
                out.push(AdapterAddr {
                    name: name.clone(),
                    if_type: adapter.IfType,
                    up,
                    has_gateway,
                    ip,
                });
            }
            u = entry.Next;
        }
        cur = adapter.Next;
    }
    out
}

#[cfg(not(windows))]
pub(crate) fn adapter_addrs() -> Vec<AdapterAddr> {
    Vec::new()
}

struct HostRuntime {
    shared: Arc<host::HostShared>,
    port: u16,
    /// Canonical relay endpoints (empty = relay off).
    relays: Vec<String>,
    /// The request that started this host (restart is skipped when equal).
    cfg: HostConfig,
    guards: Vec<AbortOnDrop>,
}

fn same_host_config(running: &HostRuntime, want: &HostConfig) -> bool {
    (want.port == 0 || want.port == running.port)
        && canonical_relays(&want.relays) == running.relays
        && want.share_root == running.cfg.share_root
        && want.advertise == running.cfg.advertise
        && want.loopback_only == running.cfg.loopback_only
}

// ---------------------------------------------------------------------------
// Node
// ---------------------------------------------------------------------------

/// This installation's OwlPeer endpoint (host + client).
pub struct PeerNode {
    dir: PathBuf,
    rt: tokio::runtime::Runtime,
    identity: Arc<Identity>,
    name: String,
    authorized: Arc<AuthorizedStore>,
    paired: Arc<PairedStore>,
    sessions: Mutex<HashMap<String, Arc<ClientSession>>>,
    last_error: Mutex<HashMap<String, String>>,
    dialing: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    host: Mutex<Option<HostRuntime>>,
    /// Serializes host start/stop (GUI request vs. launch auto-start).
    host_gate: Mutex<()>,
    auto_start: AtomicBool,
    /// Tests turn relay fallback off for hosts that must stay offline.
    allow_relay: AtomicBool,
    /// Headless `--relay-only`: ignore direct candidates when dialling.
    relay_only: AtomicBool,
    /// Relay endpoints this client also tries (settings `peerRelays`),
    /// after the ones the host offered. Empty unless configured.
    client_relays: Mutex<Vec<String>>,
    /// This PC's relay tokens (never leave the machine except to the relay).
    relay_tokens: Arc<RelayTokens>,
    /// Last Windows Firewall verdict for the direct listener.
    firewall: Arc<Mutex<firewall::FirewallReport>>,
    /// Relay timing (tests shorten it).
    relay_timing: Mutex<host::RelayTiming>,
}

fn computer_name() -> String {
    std::env::var("COMPUTERNAME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "OwlCommander".into())
}

static GLOBAL: Mutex<Option<Arc<PeerNode>>> = Mutex::new(None);

impl PeerNode {
    /// Opens (or creates) the identity and stores under `dir`.
    pub fn open(dir: &Path) -> Result<Arc<Self>> {
        fs::create_dir_all(dir).ok();
        let rt = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("owlpeer")
            .enable_io()
            .enable_time()
            .build()
            .context("Start OwlPeer runtime")?;
        Ok(Arc::new(Self {
            identity: Arc::new(Identity::load_or_create(dir)?),
            authorized: Arc::new(AuthorizedStore::open(dir)),
            paired: Arc::new(PairedStore::open(dir)),
            dir: dir.to_path_buf(),
            rt,
            name: computer_name(),
            sessions: Mutex::new(HashMap::new()),
            last_error: Mutex::new(HashMap::new()),
            dialing: Mutex::new(HashMap::new()),
            host: Mutex::new(None),
            host_gate: Mutex::new(()),
            auto_start: AtomicBool::new(false),
            allow_relay: AtomicBool::new(true),
            relay_only: AtomicBool::new(false),
            client_relays: Mutex::new(Vec::new()),
            relay_tokens: Arc::new(RelayTokens::default()),
            firewall: Arc::new(Mutex::new(firewall::FirewallReport::unknown(
                "Host not running",
            ))),
            relay_timing: Mutex::new(host::RelayTiming::default()),
        }))
    }

    /// The process-wide node in `data_paths::config_dir()` (a private temp
    /// directory under unit tests).
    pub fn global() -> Result<Arc<Self>> {
        let mut g = lock(&GLOBAL);
        if let Some(n) = g.as_ref() {
            return Ok(Arc::clone(n));
        }
        let dir = if cfg!(test) {
            std::env::temp_dir().join(format!("owlpeer-test-global-{}", std::process::id()))
        } else {
            crate::data_paths::config_dir()
        };
        let node = Self::open(&dir)?;
        *g = Some(Arc::clone(&node));
        Ok(node)
    }

    /// Replaces the process-wide node (tests and embedding hosts).
    pub fn set_global(node: Arc<Self>) {
        *lock(&GLOBAL) = Some(node);
    }

    /// Stops the hosted listener and drops all active peer sessions if the
    /// global node was initialized, without lazily creating one (BE-05).
    pub fn shutdown_global() {
        let node = lock(&GLOBAL).as_ref().map(Arc::clone);
        if let Some(node) = node {
            let _ = node.host_stop();
            let drained: Vec<_> = {
                let mut sessions = lock(&node.sessions);
                sessions.drain().collect()
            };
            let _enter = node.rt.enter();
            drop(drained);
        }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn identity(&self) -> &Identity {
        &self.identity
    }

    pub fn set_allow_relay(&self, on: bool) {
        self.allow_relay.store(on, Ordering::SeqCst);
    }

    /// Dial through relays only (skip direct candidates): tests the relay
    /// path on PCs that could also reach each other directly.
    pub fn set_relay_only(&self, on: bool) {
        self.relay_only.store(on, Ordering::SeqCst);
    }

    pub fn relay_only(&self) -> bool {
        self.relay_only.load(Ordering::SeqCst)
    }

    fn dial_direct_list(&self, direct: Vec<String>) -> Vec<String> {
        if self.relay_only.load(Ordering::SeqCst) {
            Vec::new()
        } else {
            direct
        }
    }

    pub fn set_auto_start(&self, on: bool) {
        self.auto_start.store(on, Ordering::SeqCst);
    }

    /// Extra relay endpoints a client tries (settings `peerRelayUrls`).
    pub fn set_client_relays(&self, urls: &[String]) {
        *lock(&self.client_relays) = canonical_relays(urls);
    }

    pub fn client_relays(&self) -> Vec<String> {
        lock(&self.client_relays).clone()
    }

    pub fn relay_tokens(&self) -> &RelayTokens {
        &self.relay_tokens
    }

    /// Sets this PC's token for one relay URL (`None` clears it).
    pub fn set_relay_token(&self, url: &str, token: Option<&str>) -> Result<()> {
        self.relay_tokens.set(url, token)
    }

    /// The configured relays for the UI: URL and whether a token is set
    /// (the token itself is never returned).
    pub fn relay_config(&self) -> Value {
        let urls = self.client_relays();
        json!(
            urls.iter()
                .map(|u| json!({ "url": u, "hasToken": self.relay_tokens.has(u) }))
                .collect::<Vec<_>>()
        )
    }

    #[cfg(test)]
    pub(crate) fn set_relay_timing(&self, t: host::RelayTiming) {
        *lock(&self.relay_timing) = t;
    }

    // --- host ---------------------------------------------------------------

    /// Starts (or restarts) the host listener and relay registration.
    pub fn host_start(&self, cfg: HostConfig) -> Result<Value> {
        let _gate = lock(&self.host_gate);
        if lock(&self.host)
            .as_ref()
            .is_some_and(|h| same_host_config(h, &cfg))
        {
            return Ok(self.host_status());
        }
        self.stop_locked();
        let scope = host::Scope::new(cfg.share_root.as_deref())?;
        let shared = host::HostShared::new(
            Arc::clone(&self.identity),
            self.name.clone(),
            scope,
            Arc::clone(&self.authorized),
            Arc::clone(&self.relay_tokens),
        );
        shared.set_paired(Arc::clone(&self.paired));
        let listener = self
            .rt
            .block_on(tokio::net::TcpListener::bind((
                if cfg.loopback_only {
                    "127.0.0.1"
                } else {
                    "0.0.0.0"
                },
                cfg.port,
            )))
            .with_context(|| format!("Cannot listen on TCP port {}", cfg.port))?;
        let port = listener.local_addr()?.port();
        match cfg.advertise.clone() {
            // `ip:0` entries in an explicit list take the bound port.
            Some(list) => shared.set_advertise_fixed(
                list.into_iter()
                    .map(|a| match a.strip_suffix(":0") {
                        Some(ip) => format!("{ip}:{port}"),
                        None => a,
                    })
                    .collect(),
            ),
            None => shared.set_advertise_auto(port),
        }
        let mut guards = vec![AbortOnDrop(
            self.rt
                .spawn(host::accept_loop(Arc::clone(&shared), listener)),
        )];
        if !cfg.loopback_only {
            match self.rt.block_on(tokio::net::UdpSocket::bind((
                "0.0.0.0",
                host::DISCOVERY_UDP_PORT,
            ))) {
                Ok(udp) => {
                    let _ = udp.set_broadcast(true);
                    guards.push(AbortOnDrop(self.rt.spawn(host::discovery_loop(
                        Arc::clone(&shared),
                        udp,
                        port,
                    ))));
                }
                Err(e) => {
                    log::warn!(
                        "owlpeer: UDP LAN discovery on port {} unavailable (TCP host unaffected): {e}",
                        host::DISCOVERY_UDP_PORT
                    );
                }
            }
        }
        let relays = canonical_relays(&cfg.relays);
        if !relays.is_empty() {
            let urls = relays
                .iter()
                .map(|r| ws::WsUrl::parse(r))
                .collect::<Result<Vec<_>>>()?;
            shared.set_relays(&relays);
            let timing = *lock(&self.relay_timing);
            guards.push(AbortOnDrop(self.rt.spawn(host::relay_loop(
                Arc::clone(&shared),
                urls,
                timing,
            ))));
        }
        let loopback = cfg.loopback_only;
        *lock(&self.host) = Some(HostRuntime {
            shared,
            port,
            relays,
            cfg,
            guards,
        });
        if loopback {
            *lock(&self.firewall) = firewall::FirewallReport {
                state: firewall::FirewallState::Allowed,
                detail: "Loopback-only listener (no inbound rule needed)".into(),
                program: String::new(),
                port,
                checked_at: now_secs(),
                checking: false,
            };
        } else {
            self.spawn_firewall_check(port);
        }
        Ok(self.host_status())
    }

    /// Checks the firewall for the listener in the background (never
    /// blocks host start; the UI polls `peer.host.status`).
    fn spawn_firewall_check(&self, port: u16) {
        let slot = Arc::clone(&self.firewall);
        {
            let mut f = lock(&slot);
            f.checking = true;
            f.port = port;
            if f.checked_at == 0 {
                f.detail = "Checking Windows Firewall…".into();
            }
        }
        std::thread::spawn(move || {
            let exe = firewall::current_program();
            let r = firewall::check(Path::new(&exe), port);
            if r.state == firewall::FirewallState::Blocked {
                log::warn!("owlpeer: {}", r.detail);
            }
            *lock(&slot) = r;
        });
    }

    /// Re-checks the firewall now (synchronous).
    pub fn firewall_check(&self) -> Value {
        let Some(port) = self.host_port() else {
            return firewall::FirewallReport::unknown("Host not running").to_json();
        };
        if lock(&self.host)
            .as_ref()
            .is_some_and(|h| h.cfg.loopback_only)
        {
            return lock(&self.firewall).to_json();
        }
        let exe = firewall::current_program();
        let r = firewall::check(Path::new(&exe), port);
        *lock(&self.firewall) = r.clone();
        r.to_json()
    }

    /// Adds the inbound allow rule through UAC, then re-checks. Only on an
    /// explicit user action.
    pub fn firewall_allow(&self) -> Result<Value> {
        let port = self
            .host_port()
            .context("Start the host before allowing it through the firewall")?;
        let exe = firewall::current_program();
        firewall::allow(&exe, port)?;
        let v = self.firewall_check();
        log::warn!("owlpeer: firewall rule added for {exe} TCP {port}: {v}");
        Ok(v)
    }

    pub fn host_stop(&self) -> Value {
        let _gate = lock(&self.host_gate);
        self.stop_locked();
        self.host_status()
    }

    /// Stops the host and waits until its listener task is gone, so the
    /// port is free for an immediate restart.
    fn stop_locked(&self) {
        let Some(mut h) = lock(&self.host).take() else {
            return;
        };
        h.shared.abort_all();
        for g in &h.guards {
            g.0.abort();
        }
        self.rt.block_on(async {
            for g in h.guards.iter_mut() {
                let _ = tokio::time::timeout(Duration::from_secs(2), &mut g.0).await;
            }
        });
    }

    pub fn host_running(&self) -> bool {
        lock(&self.host).is_some()
    }

    /// Bound TCP port of the running host.
    pub fn host_port(&self) -> Option<u16> {
        lock(&self.host).as_ref().map(|h| h.port)
    }

    /// Number of OS file opens executed by this host's `OpenReadPool`.
    pub fn host_file_opens(&self) -> u64 {
        lock(&self.host)
            .as_ref()
            .map(|h| h.shared.file_opens.load(Ordering::Relaxed))
            .unwrap_or(0)
    }

    pub fn host_status(&self) -> Value {
        let host = lock(&self.host);
        let fw = lock(&self.firewall).clone();
        let base = json!({
            "hostId": self.identity.host_id(),
            "publicKey": self.identity.public_b64(),
            "name": self.name,
            "autoStart": self.auto_start.load(Ordering::SeqCst),
            "forceRelay": self.relay_only.load(Ordering::SeqCst),
            "authorized": self.authorized.list(),
            "relayProxy": proxy::describe(),
            "clientRelays": self.client_relays(),
        });
        let mut v = match host.as_ref() {
            Some(h) => {
                let eps = h.shared.relay_snapshot();
                let online = eps.iter().find(|e| e.state == host::RelayState::Online);
                let state = if h.relays.is_empty() {
                    // No relay configured: direct only, nothing retries.
                    "notConfigured"
                } else if online.is_some() {
                    "online"
                } else if eps.iter().any(|e| e.state == host::RelayState::Connecting) {
                    "connecting"
                } else if eps
                    .iter()
                    .all(|e| matches!(e.state, host::RelayState::TokenRequired(_)))
                {
                    "tokenRequired"
                } else if eps
                    .iter()
                    .all(|e| matches!(e.state, host::RelayState::Unreachable(_)))
                {
                    "unreachable"
                } else {
                    "error"
                };
                // Current problem (when not online), else nothing.
                let err = (online.is_none()).then(|| {
                    eps.iter()
                        .filter_map(|e| e.state.error().map(|m| format!("{}: {m}", e.url)))
                        .collect::<Vec<_>>()
                        .join("; ")
                });
                let last = eps
                    .iter()
                    .filter(|e| e.last_error.is_some())
                    .max_by_key(|e| e.last_error_at);
                json!({
                    "running": true,
                    "port": h.port,
                    "directAddrs": h.shared.advertise(),
                    "relayUrl": online.map(|e| e.url.clone()).or_else(|| h.relays.first().cloned()).unwrap_or_default(),
                    "relayUrls": h.relays,
                    "relayEnabled": !h.relays.is_empty(),
                    "relayState": state,
                    "relayError": err.filter(|e| !e.is_empty()),
                    "relayLastError": last.map(|e| format!("{}: {}", e.url, e.last_error.clone().unwrap_or_default())),
                    "relayLastErrorAt": last.map(|e| e.last_error_at),
                    "relays": eps.iter().map(|e| e.to_json(self.relay_tokens.has(&e.url))).collect::<Vec<_>>(),
                    "shareRoot": h.shared.scope.share_root().map(crate::fs_provider::local_path_string),
                    "activeSessions": h.shared.active_sessions(),
                    "firewall": fw.state.as_str(),
                    "firewallDetail": fw.detail,
                    "firewallChecking": fw.checking,
                    "firewallProgram": fw.program,
                })
            }
            None => json!({
                "running": false,
                "port": null,
                "directAddrs": [],
                "relayUrl": "",
                "relayUrls": [],
                "relayEnabled": false,
                "relayState": "off",
                "relayError": null,
                "relayLastError": null,
                "relayLastErrorAt": null,
                "relays": [],
                "shareRoot": null,
                "activeSessions": 0,
                "firewall": "unknown",
                "firewallDetail": "Host not running",
                "firewallChecking": false,
                "firewallProgram": "",
            }),
        };
        if let (Value::Object(m), Value::Object(b)) = (&mut v, base) {
            m.extend(b);
        }
        v
    }

    /// New single-use pairing offer (host must be running).
    pub fn host_offer(&self, name: Option<&str>) -> Result<Offer> {
        let host = lock(&self.host);
        let h = host
            .as_ref()
            .context("Start hosting before creating a pairing offer")?;
        // Every endpoint stays in the offer (a client may only reach one of
        // them); the ones that reach this host right now go first: the
        // registration, then endpoints sharing its room.
        let eps = h.shared.relay_snapshot();
        let rank = |url: &String| match eps.iter().find(|e| e.url == *url) {
            Some(e) if e.state == host::RelayState::Online => 0,
            Some(e) if e.reachable() => 1,
            _ => 2,
        };
        let mut relays = h.relays.clone();
        relays.sort_by_key(rank);
        let (token, short_code) = h.shared.issue_token_pair(OFFER_TTL)?;
        Ok(Offer {
            host_id: self.identity.host_id().to_string(),
            pub_key: *self.identity.public_key(),
            direct: h.shared.advertise(),
            relays,
            token,
            short_code,
            name: name
                .map(str::trim)
                .filter(|n| !n.is_empty())
                .unwrap_or(&self.name)
                .to_string(),
        })
    }

    pub fn offer_ttl() -> Duration {
        OFFER_TTL
    }

    /// Removes a client key and drops its live sessions.
    pub fn host_revoke(&self, pub_b64: &str) -> Result<bool> {
        let removed = self.authorized.remove(pub_b64)?;
        if let Ok(k) = unb64_32(pub_b64)
            && let Some(h) = lock(&self.host).as_ref()
        {
            h.shared.drop_client(&k);
        }
        Ok(removed)
    }

    // --- client -------------------------------------------------------------

    fn dial_for(&self, host_id: &str) -> Result<Dial> {
        let p = self
            .paired
            .get(host_id)
            .with_context(|| format!("OwlPeer host {host_id} is not paired"))?;
        Ok(Dial {
            host_id: p.host_id.clone(),
            host_pub: unb64_32(&p.pub_key)?,
            relays: self.relays_for(&p.relay_list()),
            direct: self.dial_direct_list(p.direct),
            token: None,
            relay_tokens: Arc::clone(&self.relay_tokens),
        })
    }

    /// The host's relays first, then this client's configured ones.
    fn relays_for(&self, host_relays: &[String]) -> Vec<String> {
        let mut all: Vec<String> = host_relays.to_vec();
        all.extend(self.client_relays());
        canonical_relays(&all)
    }

    async fn dial(&self, dial: Dial) -> Result<Arc<ClientSession>> {
        client::connect(
            Arc::clone(&self.identity),
            self.name.clone(),
            dial,
            self.allow_relay.load(Ordering::SeqCst),
        )
        .await
    }

    fn live_session(&self, host_id: &str) -> Option<Arc<ClientSession>> {
        let mut s = lock(&self.sessions);
        match s.get(host_id) {
            Some(x) if x.is_alive() => Some(Arc::clone(x)),
            Some(_) => {
                s.remove(host_id);
                None
            }
            None => None,
        }
    }

    /// Live session for a paired host, connecting (Direct-first) if needed.
    pub fn session(&self, host_id: &str) -> Result<Arc<ClientSession>> {
        if let Some(s) = self.live_session(host_id) {
            return Ok(s);
        }
        let gate = Arc::clone(
            lock(&self.dialing)
                .entry(host_id.to_string())
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
        );
        self.rt.block_on(async {
            let _g = gate.lock().await;
            if let Some(s) = self.live_session(host_id) {
                return Ok(s);
            }
            let dial = self.dial_for(host_id)?;
            match self.dial(dial).await {
                Ok(s) => {
                    lock(&self.sessions).insert(host_id.to_string(), Arc::clone(&s));
                    lock(&self.last_error).remove(host_id);
                    self.refresh_host_info(&s).await;
                    Ok(s)
                }
                Err(e) => {
                    log::warn!("owlpeer: connect to {host_id} failed: {e:#}");
                    lock(&self.last_error).insert(host_id.to_string(), format!("{e:#}"));
                    Err(e)
                }
            }
        })
    }

    /// Learns the host's current addresses and name after connecting.
    async fn refresh_host_info(&self, s: &ClientSession) {
        let Ok(Ok((info, _))) =
            tokio::time::timeout(INFO_TIMEOUT, s.call(json!({ "op": "info" }), &[])).await
        else {
            return;
        };
        let direct: Vec<String> = info
            .get("direct")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let _ = self.paired.update(&s.host_id, |h| {
            if !direct.is_empty() {
                h.direct = direct;
            }
        });
    }

    /// Runs `op` on the host's session; reconnects once if the link dropped.
    fn with_session<T>(
        &self,
        host_id: &str,
        op: impl Fn(&Arc<ClientSession>) -> Result<T>,
    ) -> Result<T> {
        let s = self.session(host_id)?;
        match op(&s) {
            Err(e) if !s.is_alive() => {
                lock(&self.sessions).remove(host_id);
                log::info!("owlpeer: session to {host_id} dropped ({e:#}); reconnecting");
                let s = self.session(host_id)?;
                op(&s)
            }
            r => r,
        }
    }

    fn call(&self, host_id: &str, header: Value) -> Result<(Value, Vec<u8>)> {
        self.with_session(host_id, |s| self.rt.block_on(s.call(header.clone(), &[])))
    }

    pub fn paired_view(&self, p: &PairedHost) -> Value {
        let live = self.live_session(&p.host_id);
        let err = lock(&self.last_error).get(&p.host_id).cloned();
        json!({
            "hostId": p.host_id,
            "name": p.name,
            "pub": p.pub_key,
            "direct": p.direct,
            "relay": p.relay,
            "relays": p.relay_list(),
            "addedAt": p.added_at,
            "status": live.as_ref().map(|s| s.via.status()).unwrap_or("offline"),
            "via": live.as_ref().map(|s| s.via.detail()),
            "sas": live.as_ref().map(|s| s.sas_code.clone()),
            "lastError": err,
        })
    }

    pub fn paired_list(&self) -> Value {
        Value::Array(
            self.paired
                .list()
                .iter()
                .map(|p| self.paired_view(p))
                .collect(),
        )
    }

    /// Pairs with a host from its offer: connects with the one-time token,
    /// proves our key, and stores the host as trusted.
    pub fn pair(&self, offer_uri: &str) -> Result<Value> {
        let offer = Offer::parse(offer_uri)?;
        if offer.host_id == self.identity.host_id() {
            bail!("This offer belongs to this PC; pair from another OwlCommander");
        }
        let dial = Dial {
            host_id: offer.host_id.clone(),
            host_pub: offer.pub_key,
            direct: self.dial_direct_list(offer.direct.clone()),
            relays: self.relays_for(&offer.relays),
            token: Some(offer.token.clone()),
            relay_tokens: Arc::clone(&self.relay_tokens),
        };
        let s = match self.rt.block_on(self.dial(dial)) {
            Ok(s) => s,
            Err(e) => {
                log::warn!("owlpeer: pairing with {} failed: {e:#}", offer.host_id);
                return Err(e.context("Pairing failed"));
            }
        };
        let name = if offer.name.trim().is_empty() {
            s.host_name.clone()
        } else {
            offer.name.clone()
        };
        let record = PairedHost {
            host_id: offer.host_id.clone(),
            name,
            pub_key: b64(&offer.pub_key),
            relay: offer.relay().to_string(),
            relays: offer.relays.clone(),
            direct: offer.direct,
            added_at: now_secs(),
        };
        self.paired.upsert(record.clone())?;
        lock(&self.sessions).insert(offer.host_id.clone(), Arc::clone(&s));
        lock(&self.last_error).remove(&offer.host_id);
        // Learn the host's current addresses right away.
        self.rt.block_on(self.refresh_host_info(&s));
        // If this PC also runs an OwlPeer Host, mutually authorize the remote
        // PC and reverse-register our Host into its REMOTE sidebar (best-effort).
        self.try_reverse_register(&s, &offer.pub_key, &record.name);
        let record = self.paired.get(&offer.host_id).unwrap_or(record);
        Ok(self.paired_view(&record))
    }

    fn try_reverse_register(
        &self,
        s: &Arc<ClientSession>,
        remote_pub: &[u8; 32],
        remote_name: &str,
    ) {
        let host_info = {
            let g = lock(&self.host);
            g.as_ref()
                .map(|h| (h.port, h.shared.advertise(), h.relays.clone()))
        };
        let Some((port, direct, relays)) = host_info else {
            return;
        };
        if let Err(e) = self.authorized.add(remote_pub, remote_name) {
            log::warn!("owlpeer: failed to mutually authorize remote peer: {e:#}");
            return;
        }
        let req = json!({
            "op": "register_reverse",
            "name": self.name,
            "port": port,
            "direct": direct,
            "relays": relays,
        });
        match self.rt.block_on(s.call(req, &[])) {
            Ok(_) => {
                log::info!(
                    "owlpeer: reverse-registered local host ({}:{}) with {}",
                    self.name,
                    port,
                    s.host_id
                );
            }
            Err(e) => {
                // Best-effort: older hosts without register_reverse still work one-way.
                log::debug!(
                    "owlpeer: reverse registration skipped for {}: {e:#}",
                    s.host_id
                );
            }
        }
    }

    pub fn connect(&self, host_id: &str) -> Result<Value> {
        let s = self.session(host_id)?;
        let p = self
            .paired
            .get(host_id)
            .context("OwlPeer host is not paired")?;
        if let Ok(pk) = crypto::unb64_32(&p.pub_key) {
            self.try_reverse_register(&s, &pk, &p.name);
        }
        let mut v = self.paired_view(&p);
        v["url"] = json!(format!("owlpeer://{host_id}/"));
        Ok(v)
    }

    pub fn disconnect(&self, host_id: &str) -> bool {
        let s = lock(&self.sessions).remove(host_id);
        let _enter = self.rt.enter();
        s.is_some()
    }

    pub fn remove(&self, host_id: &str) -> Result<bool> {
        self.disconnect(host_id);
        lock(&self.last_error).remove(host_id);
        self.paired.remove(host_id)
    }

    pub fn rename(&self, host_id: &str, name: &str) -> Result<Value> {
        let name = name.trim();
        if name.is_empty() {
            bail!("Name cannot be empty");
        }
        let p = self
            .paired
            .update(host_id, |h| h.name = name.to_string())?
            .context("OwlPeer host is not paired")?;
        Ok(self.paired_view(&p))
    }

    // --- remote VFS ---------------------------------------------------------

    pub fn list(&self, host_id: &str, path: &str) -> Result<Vec<RemoteItem>> {
        let (h, _) = self.call(host_id, json!({ "op": "list", "path": path }))?;
        Ok(h.get("items")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .map(|i| RemoteItem {
                        name: i.get("name").and_then(Value::as_str).unwrap_or("").into(),
                        is_dir: i.get("isDir").and_then(Value::as_bool).unwrap_or(false),
                        is_symlink: i.get("link").and_then(Value::as_bool).unwrap_or(false),
                        size: i.get("size").and_then(Value::as_u64).unwrap_or(0),
                        modified: i.get("mtime").and_then(Value::as_str).unwrap_or("").into(),
                        permissions: None,
                    })
                    .filter(|i| !i.name.is_empty())
                    .collect()
            })
            .unwrap_or_default())
    }

    /// `(exists, is_dir, size)`.
    pub fn stat(&self, host_id: &str, path: &str) -> Result<(bool, bool, u64)> {
        let (h, _) = self.call(host_id, json!({ "op": "stat", "path": path }))?;
        Ok((
            h.get("exists").and_then(Value::as_bool).unwrap_or(false),
            h.get("isDir").and_then(Value::as_bool).unwrap_or(false),
            h.get("size").and_then(Value::as_u64).unwrap_or(0),
        ))
    }

    pub fn mkdir(&self, host_id: &str, path: &str) -> Result<()> {
        self.call(host_id, json!({ "op": "mkdir", "path": path }))
            .map(|_| ())
    }

    pub fn delete(&self, host_id: &str, path: &str, recursive: bool) -> Result<()> {
        self.call(
            host_id,
            json!({ "op": "delete", "path": path, "recursive": recursive }),
        )
        .map(|_| ())
    }

    pub fn rename_path(&self, host_id: &str, from: &str, to: &str) -> Result<()> {
        self.call(host_id, json!({ "op": "rename", "from": from, "to": to }))
            .map(|_| ())
    }

    pub fn remote_sha256(&self, host_id: &str, path: &str) -> Result<String> {
        let (h, _) = self.call(host_id, json!({ "op": "hash", "path": path }))?;
        h.get("sha256")
            .and_then(Value::as_str)
            .map(str::to_string)
            .context("Host returned no hash")
    }

    /// Chunked, pipelined download into `local` (atomic via a `.part`
    /// file). Verifies SHA-256 against the host when `verify`.
    pub fn download(
        &self,
        host_id: &str,
        path: &str,
        local: &Path,
        cancel: Option<&AtomicBool>,
        verify: bool,
    ) -> Result<u64> {
        self.with_session(host_id, |s| {
            self.download_on(s, path, local, cancel, verify)
        })
    }

    fn download_on(
        &self,
        s: &Arc<ClientSession>,
        path: &str,
        local: &Path,
        cancel: Option<&AtomicBool>,
        verify: bool,
    ) -> Result<u64> {
        let tid: [u8; 16] = crypto::random_bytes()?;
        let tid_hex = host::hex(&tid);
        let cipher = v2_transfer::TransferCipher::Aes256Gcm;
        let stream_id = 1u32;

        // Host generates the authoritative transfer nonce so client can never induce nonce reuse.
        let (begin_resp, manifest_frame) = self.rt.block_on(s.call(
            json!({
                "op": "v2_get_begin",
                "path": path,
                "transferId": tid_hex,
                "cipher": cipher.as_str(),
                "streamId": stream_id,
                "chunkSize": CHUNK,
                "verify": verify,
            }),
            &[],
        ))?;
        let nonce_b64 = begin_resp
            .get("nonce")
            .and_then(Value::as_str)
            .context("v2_get_begin reply missing host-generated nonce")?;
        let nonce: [u8; 16] = crypto::unb64(nonce_b64)?
            .try_into()
            .map_err(|_| anyhow::anyhow!("Invalid 16-byte host transfer nonce"))?;
        let aead = v2_transfer::FileAead::derive(&s.session_master, &nonce, tid, cipher, false)?;
        let (_, manifest) = aead.open_manifest(&manifest_frame)?;
        let size = manifest.file_size;
        let total_chunks = manifest.total_chunks;

        let leaf = local
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "download".into());
        let part = local.with_file_name(format!(".{leaf}.{tid_hex}.owlpart"));
        let result = (|| -> Result<()> {
            let mut file =
                fs::File::create(&part).with_context(|| format!("Create {}", part.display()))?;
            let mut hasher = Sha256::new();
            let mut next_chunk = 0u64;
            let mut inflight = VecDeque::new();
            let mut done_chunks = 0u64;
            while done_chunks < total_chunks {
                while inflight.len() < WINDOW && next_chunk < total_chunks {
                    let rx = self.rt.block_on(s.start(
                        json!({
                            "op": "v2_get_chunk",
                            "transferId": tid_hex,
                            "chunkIdx": next_chunk,
                        }),
                        &[],
                    ))?;
                    inflight.push_back((next_chunk, rx));
                    next_chunk += 1;
                }
                let Some((expected_idx, rx)) = inflight.pop_front() else {
                    break;
                };
                let (_, sealed_frame) = self.rt.block_on(client::finish(rx))?;
                let (_, got_idx, _, plain) = aead.open_chunk(&sealed_frame)?;
                if got_idx != expected_idx {
                    bail!("Out-of-order decrypted chunk ({got_idx} != {expected_idx})");
                }
                file.write_all(&plain)?;
                hasher.update(&plain);
                done_chunks += 1;
                if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
                    let _ = self.rt.block_on(
                        s.call(json!({ "op": "v2_get_abort", "transferId": tid_hex }), &[]),
                    );
                    bail!("Transfer cancelled");
                }
            }
            file.flush()?;
            drop(file);
            if verify && !manifest.expected_sha256.is_empty() {
                let local_hash = host::hex(&hasher.finalize());
                if !manifest.expected_sha256.eq_ignore_ascii_case(&local_hash) {
                    bail!("SHA-256 mismatch after decrypted download of {path}");
                }
            }
            if local.exists() {
                let _ = fs::remove_file(local);
            }
            fs::rename(&part, local).with_context(|| format!("Replace {}", local.display()))?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&part);
        }
        result.map(|_| size)
    }

    /// Chunked, pipelined, per-file E2EE upload of `local` to `path` with 4 KiB-padded
    /// `EncryptedManifest`, 1 MiB binary AEAD frames, and automatic 24h chunk-bitmap resume.
    pub fn upload(
        &self,
        host_id: &str,
        local: &Path,
        path: &str,
        cancel: Option<&AtomicBool>,
    ) -> Result<u64> {
        self.upload_v2(
            host_id,
            local,
            path,
            v2_transfer::TransferCipher::Aes256Gcm,
            cancel,
            None,
        )
        .map(|(size, _)| size)
    }

    /// Upload returning `(total_size, chunks_actually_sent)` — skips already-verified chunks
    /// when resuming after a disconnect. `stop_after_chunks` is for deterministic interruption tests.
    pub fn upload_v2(
        &self,
        host_id: &str,
        local: &Path,
        path: &str,
        cipher: v2_transfer::TransferCipher,
        cancel: Option<&AtomicBool>,
        stop_after_chunks: Option<u64>,
    ) -> Result<(u64, u64)> {
        self.with_session(host_id, |s| {
            self.upload_on_v2(s, local, path, cipher, cancel, stop_after_chunks)
        })
    }

    fn upload_on_v2(
        &self,
        s: &Arc<ClientSession>,
        local: &Path,
        path: &str,
        cipher: v2_transfer::TransferCipher,
        cancel: Option<&AtomicBool>,
        stop_after_chunks: Option<u64>,
    ) -> Result<(u64, u64)> {
        let mut file =
            fs::File::open(local).with_context(|| format!("Open {}", local.display()))?;
        let meta = file.metadata()?;
        let size = meta.len();
        let expected_sha256 = v2_transfer::sha256_file(local)?;
        let chunk_size = CHUNK as u32;
        let total_chunks = if size == 0 {
            0
        } else {
            size.div_ceil(chunk_size as u64)
        };

        // Deterministic transferId over (host_id, dest path, size, content hash) so reconnect resumes automatically!
        let mut tid_hasher = Sha256::new();
        tid_hasher.update(b"owlpeer-v2-tid");
        tid_hasher.update(s.host_id.as_bytes());
        tid_hasher.update(b"\0");
        tid_hasher.update(path.as_bytes());
        tid_hasher.update(size.to_le_bytes());
        tid_hasher.update(expected_sha256.as_bytes());
        let tid_digest = tid_hasher.finalize();
        let mut tid = [0u8; 16];
        tid.copy_from_slice(&tid_digest[..16]);
        let tid_hex = host::hex(&tid);

        let nonce: [u8; 16] = crypto::random_bytes()?;
        let stream_id = 1u32;
        let aead = v2_transfer::FileAead::derive(&s.session_master, &nonce, tid, cipher, true)?;

        let file_name = Path::new(path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "file".into());
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let manifest = v2_transfer::EncryptedManifest {
            file_name,
            rel_path: path.to_string(),
            file_size: size,
            chunk_size,
            total_chunks,
            mtime,
            permissions: 0o644,
            expected_sha256,
            cipher,
        };
        let sealed_manifest = aead.seal_manifest(stream_id, &manifest)?;
        let (begin_resp, _) = self.rt.block_on(s.call(
            json!({
                "op": "v2_put_begin",
                "transferId": tid_hex,
                "nonce": b64(&nonce),
                "cipher": cipher.as_str(),
                "streamId": stream_id,
            }),
            &sealed_manifest,
        ))?;
        let existing_bitmap = begin_resp
            .get("bitmap")
            .and_then(Value::as_str)
            .and_then(|b| crypto::unb64(b).ok())
            .unwrap_or_default();
        let has_chunk = |idx: u64| -> bool {
            let bi = (idx / 8) as usize;
            let bit = (idx % 8) as u8;
            existing_bitmap
                .get(bi)
                .is_some_and(|b| (b & (1u8 << bit)) != 0)
        };

        let mut pending_chunks: VecDeque<u64> =
            (0..total_chunks).filter(|&i| !has_chunk(i)).collect();
        let mut inflight = VecDeque::new();
        let mut buf = vec![0u8; chunk_size as usize];
        let mut sent_now = 0u64;

        use std::io::{Seek as _, SeekFrom};
        while !pending_chunks.is_empty() || !inflight.is_empty() {
            while inflight.len() < WINDOW {
                if let Some(limit) = stop_after_chunks
                    && sent_now >= limit
                {
                    break;
                }
                let Some(chunk_idx) = pending_chunks.pop_front() else {
                    break;
                };
                let offset = chunk_idx * chunk_size as u64;
                let want = (chunk_size as u64).min(size.saturating_sub(offset)) as usize;
                file.seek(SeekFrom::Start(offset))?;
                let mut got = 0;
                while got < want {
                    let n = file.read(&mut buf[got..want])?;
                    if n == 0 {
                        break;
                    }
                    got += n;
                }
                if got != want {
                    bail!("Local file changed during upload: {}", local.display());
                }
                let is_eof = chunk_idx + 1 >= total_chunks;
                let sealed_chunk = aead.seal_chunk(stream_id, chunk_idx, is_eof, &buf[..got])?;
                let rx = self.rt.block_on(s.start(
                    json!({
                        "op": "v2_put_chunk",
                        "transferId": tid_hex,
                    }),
                    &sealed_chunk,
                ))?;
                inflight.push_back(rx);
                sent_now += 1;
            }
            let Some(rx) = inflight.pop_front() else {
                break;
            };
            self.rt.block_on(client::finish(rx))?;
            if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
                let _ = self.rt.block_on(s.call(
                    json!({
                        "op": "v2_put_abort",
                        "transferId": tid_hex,
                    }),
                    &[],
                ));
                bail!("Transfer cancelled");
            }
            if let Some(limit) = stop_after_chunks
                && sent_now >= limit
                && inflight.is_empty()
            {
                bail!("Simulated disconnect after {sent_now} chunks");
            }
        }

        self.rt.block_on(s.call(
            json!({
                "op": "v2_put_commit",
                "transferId": tid_hex,
            }),
            &[],
        ))?;
        Ok((size, sent_now))
    }
}

impl Drop for PeerNode {
    fn drop(&mut self) {
        let _enter = self.rt.enter();
        if let Some(h) = lock(&self.host).take() {
            h.shared.abort_all();
        }
        lock(&self.sessions).clear();
    }
}

// ---------------------------------------------------------------------------
// `owlpeer://` URL helpers used by remote.rs
// ---------------------------------------------------------------------------

/// `(host_id, decoded /-rooted path)` of an `owlpeer://` URL.
pub fn split_url(url: &str) -> Result<(String, String)> {
    let t = remote::parse_remote_url(url)?;
    if t.scheme != remote::RemoteScheme::OwlPeer {
        bail!("Not an owlpeer:// URL: {url}");
    }
    if !is_valid_host_id(&t.host) {
        bail!("Invalid OwlPeer host id in {url}");
    }
    Ok((t.host, t.path))
}

pub fn is_owlpeer_url(url: &str) -> bool {
    let t = url.trim();
    t.len() > 10 && t[..10].eq_ignore_ascii_case("owlpeer://")
}

fn node() -> Result<Arc<PeerNode>> {
    PeerNode::global()
}

pub fn vfs_list(url: &str) -> Result<Vec<RemoteItem>> {
    let (h, p) = split_url(url)?;
    node()?.list(&h, &p)
}

pub fn vfs_test(url: &str) -> Result<String> {
    let (h, _) = split_url(url)?;
    let n = node()?;
    let s = n.session(&h)?;
    Ok(format!(
        "Connected to {} ({}, {})",
        if s.host_name.is_empty() {
            &h
        } else {
            &s.host_name
        },
        s.via.status(),
        s.via.detail()
    ))
}

pub fn vfs_download(url: &str, local: &Path, cancel: Option<&AtomicBool>) -> Result<()> {
    let (h, p) = split_url(url)?;
    node()?.download(&h, &p, local, cancel, true).map(|_| ())
}

pub fn vfs_upload(local: &Path, url: &str, cancel: Option<&AtomicBool>) -> Result<()> {
    let (h, p) = split_url(url)?;
    node()?.upload(&h, local, &p, cancel).map(|_| ())
}

pub fn vfs_mkdir(url: &str) -> Result<()> {
    let (h, p) = split_url(url)?;
    node()?.mkdir(&h, &p)
}

pub fn vfs_delete(url: &str, recursive: bool) -> Result<()> {
    let (h, p) = split_url(url)?;
    node()?.delete(&h, &p, recursive)
}

pub fn vfs_rename(from: &str, to: &str) -> Result<()> {
    let (h, a) = split_url(from)?;
    let (h2, b) = split_url(to)?;
    if h != h2 {
        bail!("OwlPeer rename must stay on the same host");
    }
    node()?.rename_path(&h, &a, &b)
}

/// Configured relays from `settings.json`, in order:
/// `peerRelays: [{ "url", "token"? }]`, then the URL-only `peerRelayUrls`
/// array and the legacy single `peerRelayUrl`. Nothing is built in; the
/// legacy key is ignored when it still holds a pre-0.2.2 built-in default.
pub fn settings_relay_entries(settings: &Value) -> Vec<RelayEntry> {
    let mut out: Vec<RelayEntry> = Vec::new();
    let mut push = |url: &str, token: Option<&str>| {
        let Ok(u) = ws::WsUrl::parse(url) else {
            log::warn!("owlpeer: ignoring relay setting {url:?}: not a ws:// or wss:// URL");
            return;
        };
        let url = u.canonical();
        let token = token
            .map(str::trim)
            .filter(|t| ws::valid_relay_token(t))
            .map(str::to_string);
        match out.iter_mut().find(|e| e.url == url) {
            Some(e) => {
                if e.token.is_none() {
                    e.token = token;
                }
            }
            None => out.push(RelayEntry { url, token }),
        }
    };
    if let Some(arr) = settings.get("peerRelays").and_then(Value::as_array) {
        for e in arr {
            match e {
                Value::String(u) => push(u, None),
                Value::Object(_) => {
                    if let Some(u) = e.get("url").and_then(Value::as_str) {
                        push(u, e.get("token").and_then(Value::as_str));
                    }
                }
                _ => {}
            }
        }
    }
    if let Some(arr) = settings.get("peerRelayUrls").and_then(Value::as_array) {
        for u in arr.iter().filter_map(Value::as_str) {
            push(u, None);
        }
    }
    // The single `peerRelayUrl` key of 0.2.1 and earlier is ignored on
    // purpose: its UI always saved the former built-in endpoint there, so it
    // cannot tell a user's choice from the old default (ADR 0079 addendum B).
    out
}

/// Configured relay URLs from `settings.json` (see [`settings_relay_entries`]).
pub fn settings_relays(settings: &Value) -> Vec<String> {
    settings_relay_entries(settings)
        .into_iter()
        .map(|e| e.url)
        .collect()
}

/// Applies the client-side settings (relay list + tokens, proxy switch, force-relay switch).
pub fn apply_settings(node: &PeerNode, settings: &Value) {
    let entries = settings_relay_entries(settings);
    node.relay_tokens.replace(&entries);
    node.set_client_relays(&entries.into_iter().map(|e| e.url).collect::<Vec<_>>());
    proxy::set_enabled(
        settings
            .get("peerRelayUseSystemProxy")
            .and_then(Value::as_bool)
            .unwrap_or(true),
    );
    if let Some(force) = settings.get("peerForceRelay").and_then(Value::as_bool) {
        node.set_relay_only(force);
    }
}

/// Settings keys (`settings.json`) that drive the host at launch.
pub fn settings_host_config(settings: &Value) -> Option<HostConfig> {
    if settings.get("peerHostAutoStart").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    Some(HostConfig {
        port: DEFAULT_PORT,
        relays: settings_relays(settings),
        share_root: None,
        advertise: None,
        loopback_only: false,
    })
}

/// Headless `--host` options.
#[derive(Debug, Default)]
pub struct HostArgs {
    pub cfg: HostConfig,
    pub print_offer: bool,
    /// `--relay-token=` (or env `OWLPEER_RELAY_TOKEN`), applied to every
    /// `--relay=` URL. Never printed.
    pub relay_token: Option<String>,
    /// `--config-dir=`: identity / paired / authorized stores (default: the
    /// app's data directory). Lets a host and a client run on one PC.
    pub config_dir: Option<PathBuf>,
}

/// Parses the headless `--host` flags. `--relay=` takes a comma list and
/// may repeat; with no `--relay` there is no relay (none is built in).
pub fn parse_host_args(args: &[String]) -> Result<HostArgs> {
    let mut token = std::env::var("OWLPEER_RELAY_TOKEN")
        .ok()
        .filter(|t| !t.trim().is_empty());
    let mut config_dir: Option<PathBuf> = None;
    let mut cfg = HostConfig {
        port: DEFAULT_PORT,
        relays: Vec::new(),
        share_root: None,
        advertise: None,
        loopback_only: false,
    };
    let mut relays: Option<Vec<String>> = None;
    let mut print_offer = false;
    for a in args {
        if a == "--host" {
            continue;
        } else if a == "--print-offer" {
            print_offer = true;
        } else if a == "--no-relay" {
            relays = Some(Vec::new());
        } else if a == "--no-proxy" {
            proxy::set_enabled(false);
        } else if let Some(v) = a.strip_prefix("--relay-token=") {
            if !ws::valid_relay_token(v.trim()) {
                bail!("--relay-token must be 1-512 printable characters without spaces");
            }
            token = Some(v.trim().to_string());
        } else if let Some(v) = a.strip_prefix("--port=") {
            cfg.port = v.parse().with_context(|| format!("Bad --port: {v}"))?;
        } else if let Some(v) = a.strip_prefix("--relay=") {
            let list = relays.get_or_insert_with(Vec::new);
            if !(v.trim().is_empty() || v == "off") {
                for r in v.split(',').map(str::trim).filter(|r| !r.is_empty()) {
                    ws::WsUrl::parse(r)?;
                    list.push(r.to_string());
                }
            }
        } else if let Some(v) = a.strip_prefix("--config-dir=") {
            config_dir = Some(PathBuf::from(v));
        } else if let Some(v) = a.strip_prefix("--share-root=") {
            cfg.share_root = Some(PathBuf::from(v));
        } else if let Some(v) = a.strip_prefix("--advertise=") {
            cfg.advertise = Some(
                v.split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .collect(),
            );
        } else {
            bail!("Unknown --host option: {a}");
        }
    }
    cfg.relays = relays.unwrap_or_default();
    Ok(HostArgs {
        cfg,
        print_offer,
        relay_token: token,
        config_dir,
    })
}

/// Reachability of each relay endpoint from this network: DNS → TCP (or
/// proxy `CONNECT`) → TLS → WebSocket upgrade. The probe asks for a random
/// unregistered host id, so a healthy relay answers `503 Host offline`
/// without creating any state.
pub fn relay_probe(
    rt: &tokio::runtime::Runtime,
    urls: &[String],
    tokens: &RelayTokens,
) -> Vec<Value> {
    let probe_id = crypto::Identity::generate()
        .map(|i| i.host_id().to_string())
        .unwrap_or_else(|_| "owl_AAAAAAAAAAAAAAAA".into());
    rt.block_on(async {
        let mut handles = Vec::new();
        for u in urls {
            let u = u.clone();
            let id = probe_id.clone();
            let token = tokens.get(&u);
            handles.push(tokio::spawn(async move {
                let t0 = std::time::Instant::now();
                let url = match ws::WsUrl::parse(&u) {
                    Ok(x) => x,
                    Err(e) => {
                        return json!({ "url": u, "ok": false, "stage": "url", "error": format!("{e:#}"), "ms": 0 });
                    }
                };
                let r = ws::connect_ex(&url, &format!("/ws?role=client&hostId={id}"), token.as_deref())
                    .await;
                let ms = t0.elapsed().as_millis() as u64;
                let has_token = token.is_some();
                // verdict: reachable | blocked (this network cannot reach it)
                // | notRelay (answers, but not the relay: not deployed?)
                // | tokenRequired (no token on this PC) | tokenRejected (401)
                // | notConfigured (relay operator set no RELAY_TOKEN) | error.
                match r {
                    Ok(c) => json!({ "url": u, "ok": true, "verdict": "reachable", "stage": "ok", "error": null, "ms": ms, "viaProxy": c.via_proxy, "hasToken": has_token }),
                    // The relay itself answered: reachable.
                    Err(e) if e.http_status == Some(503) && !e.relay_unconfigured() => json!({ "url": u, "ok": true, "verdict": "reachable", "stage": "ok", "error": null, "ms": ms, "detail": e.msg, "hasToken": has_token }),
                    Err(e) => json!({
                        "url": u,
                        "ok": false,
                        "verdict": if e.unreachable() {
                            "blocked"
                        } else if e.not_relay {
                            "notRelay"
                        } else if e.auth_failed() {
                            if has_token { "tokenRejected" } else { "tokenRequired" }
                        } else if e.relay_unconfigured() {
                            "notConfigured"
                        } else {
                            "error"
                        },
                        "hasToken": has_token,
                        "stage": e.stage.as_str(),
                        "unreachable": e.unreachable(),
                        "error": if e.unreachable() { format!("Relay unreachable from this network: {}", e.msg) } else { e.msg.clone() },
                        "ms": ms,
                    }),
                }
            }));
        }
        let mut out = Vec::new();
        for h in handles {
            out.push(h.await.unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() })));
        }
        out
    })
}

impl PeerNode {
    /// [`relay_probe`] on this node's runtime.
    pub fn probe_relays(&self, urls: &[String]) -> Vec<Value> {
        relay_probe(&self.rt, urls, &self.relay_tokens)
    }
}

/// `owl-bridge.exe --host …`: run the host until the process is killed.
pub fn run_headless_host(args: &[String]) -> Result<()> {
    let HostArgs {
        cfg,
        print_offer,
        relay_token,
        config_dir,
    } = parse_host_args(args)?;
    let node = match config_dir {
        Some(dir) => {
            let n = PeerNode::open(&dir)?;
            PeerNode::set_global(Arc::clone(&n));
            n
        }
        None => PeerNode::global()?,
    };
    for r in &cfg.relays {
        node.set_relay_token(r, relay_token.as_deref())?;
    }
    if !cfg.relays.is_empty() && relay_token.is_none() {
        println!(
            "No --relay-token given: relays will report \"relay token required\" (direct only)."
        );
    }
    let status = node.host_start(cfg)?;
    println!(
        "OwlPeer host {} listening on TCP {} ({})",
        node.identity().host_id(),
        status["port"],
        status["directAddrs"]
    );
    if status["relayEnabled"] == json!(true) {
        println!("Relays: {}", status["relayUrls"]);
    }
    if print_offer {
        // Give the relay a moment so the offer names the endpoint in use.
        for _ in 0..40 {
            if node.host_status()["relayState"] != "connecting" {
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        let offer = node.host_offer(None)?;
        println!(
            "Pairing offer (single use, valid {} min):\n{}",
            OFFER_TTL.as_secs() / 60,
            offer.to_uri()
        );
    }
    let mut last = String::new();
    loop {
        let st = node.host_status();
        let now = format!(
            "relay={} ({}) sessions={} firewall={} direct={}{}",
            st["relayState"].as_str().unwrap_or(""),
            st["relayUrl"].as_str().unwrap_or(""),
            st["activeSessions"],
            st["firewall"].as_str().unwrap_or(""),
            st["directAddrs"],
            st["relayError"]
                .as_str()
                .map(|e| format!(" error={e}"))
                .unwrap_or_default()
        );
        if now != last {
            println!("{now}");
            let _ = std::io::stdout().flush();
            last = now;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
}

/// Lazily-built shared global check used by `Bridge::start`.
pub fn autostart_from_settings(settings: &Value) {
    static DONE: OnceLock<()> = OnceLock::new();
    if DONE.set(()).is_err() {
        return;
    }
    let Some(cfg) = settings_host_config(settings) else {
        return;
    };
    std::thread::spawn(move || match PeerNode::global() {
        Ok(n) => {
            n.set_auto_start(true);
            if n.host_running() {
                return;
            }
            if let Err(e) = n.host_start(cfg) {
                log::warn!("OwlPeer auto-start failed: {e:#}");
            }
        }
        Err(e) => log::warn!("OwlPeer unavailable: {e:#}"),
    });
}
