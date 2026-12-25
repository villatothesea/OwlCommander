//! `owl-relayd`: Standalone self-hosted zero-knowledge blind E2EE relay + STUN echo server.
//!
//! Security properties:
//! - Blind routing: v2 rooms are keyed strictly by `room = hex(SHA-256("owlpeer-v2-room" || host_pub))`;
//!   the server never sees Ed25519 host public keys, client public keys, pairing codes, filenames, or file content.
//! - Zero-disk stateless forwarding: frames stay strictly in RAM channels and are dropped on disconnect.
//! - Time-windowed HMAC-SHA256 admission (`X-Owl-Auth: <slot>:<hmac>`) with Bearer fallback.
//! - Lightweight HTTP `/stun` and UDP reflexive endpoint echo for Tier 2 NAT traversal.

use anyhow::{Context as _, Result, anyhow, bail};
use base64::Engine as _;
use ring::hmac;
use ring::rand::{SecureRandom as _, SystemRandom};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde_json::{Value, json};
use sha1::{Digest as _, Sha1};
use sha2::Sha256;
use std::collections::HashMap;
use std::fs::File;
use std::io::BufReader as StdBufReader;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncRead, AsyncReadExt as _, AsyncWrite, AsyncWriteExt as _, BufReader};
use tokio::net::{TcpListener, UdpSocket};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
pub const DEFAULT_MAX_FRAME_BYTES: usize = 32 * 1024 * 1024;
pub const DEFAULT_MAX_CLIENTS_PER_ROOM: usize = 64;
const AUTH_WINDOW_SECS: u64 = 300;
const MAX_V1_AUTH_SKEW_SECS: i64 = 300;
const MAX_V2_OWNER_SKEW_SECS: i64 = 300;
const V2_OWNER_PIN_TTL: Duration = Duration::from_secs(24 * 3600);

const OP_CONT: u8 = 0x0;
const OP_TEXT: u8 = 0x1;
const OP_BINARY: u8 = 0x2;
const OP_CLOSE: u8 = 0x8;
const OP_PING: u8 = 0x9;
const OP_PONG: u8 = 0xA;

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn hex_encode(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(s, "{b:02x}");
    }
    s
}

pub fn hex_decode_exact<const N: usize>(s: &str) -> Option<[u8; N]> {
    if s.len() != N * 2 {
        return None;
    }
    let mut out = [0u8; N];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = u8::from_str_radix(s.get(i * 2..i * 2 + 2)?, 16).ok()?;
    }
    Some(out)
}

/// Blind room identifier: `hex(SHA-256("owlpeer-v2-room" || host_ed25519_pub))`.
pub fn blind_room_id(host_pub: &[u8; 32]) -> String {
    let mut h = Sha256::new();
    h.update(b"owlpeer-v2-room");
    h.update(host_pub);
    hex_encode(&h.finalize())
}

pub fn is_valid_room_id(room: &str) -> bool {
    room.len() == 64 && room.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Time-windowed HMAC-SHA256 admission tag for `X-Owl-Auth: <slot>:<hmac_hex>`.
pub fn compute_hmac_admission(secret: &str, slot: u64, room_id: &str, role: &str) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let msg = format!("owl-relay-v2:{slot}:{room_id}:{role}");
    let tag = hmac::sign(&key, msg.as_bytes());
    format!("{slot}:{}", hex_encode(tag.as_ref()))
}

/// Verifies `X-Owl-Auth` within `+-1` 5-minute time slots.
pub fn verify_hmac_admission(
    secret: &str,
    header_val: &str,
    room_id: &str,
    role: &str,
    now_unix: u64,
) -> bool {
    let Some((slot_str, hex_tag)) = header_val.trim().split_once(':') else {
        return false;
    };
    let Ok(slot) = slot_str.parse::<u64>() else {
        return false;
    };
    let Some(tag_bytes) = hex_decode_exact::<32>(hex_tag) else {
        return false;
    };
    let now_slot = now_unix / AUTH_WINDOW_SECS;
    if slot.abs_diff(now_slot) > 1 {
        return false;
    }
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let msg = format!("owl-relay-v2:{slot}:{room_id}:{role}");
    hmac::verify(&key, msg.as_bytes(), &tag_bytes).is_ok()
}

pub fn verify_bearer(secret: &str, auth_header: &str) -> bool {
    let Some(tok) = auth_header.trim().strip_prefix("Bearer ") else {
        return false;
    };
    let tok = tok.trim();
    // Constant-time equality via keyed HMAC-SHA256 verification.
    let key = hmac::Key::new(hmac::HMAC_SHA256, b"owl-relayd-bearer-eq");
    let expect = hmac::sign(&key, secret.as_bytes());
    let actual = hmac::sign(&key, tok.as_bytes());
    hmac::verify(&key, tok.as_bytes(), expect.as_ref()).is_ok()
        && actual.as_ref().len() == expect.as_ref().len()
}

/// Optional adversarial audit wire-tap capturing every HTTP request line and WebSocket frame.
#[derive(Default)]
pub struct WireTap {
    inner: Mutex<WireTapSnapshot>,
}

#[derive(Clone, Debug, Default)]
pub struct WireTapSnapshot {
    pub http_requests: Vec<String>,
    pub text_frames: Vec<String>,
    pub binary_frames: Vec<Vec<u8>>,
    pub total_binary_bytes: u64,
}

impl WireTap {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    pub fn record_http(&self, req_line: &str) {
        if let Ok(mut g) = self.inner.lock() {
            g.http_requests.push(req_line.to_string());
        }
    }

    pub fn record_text(&self, msg: &str) {
        if let Ok(mut g) = self.inner.lock() {
            g.text_frames.push(msg.to_string());
        }
    }

    pub fn record_binary(&self, data: &[u8]) {
        if let Ok(mut g) = self.inner.lock() {
            g.total_binary_bytes += data.len() as u64;
            g.binary_frames.push(data.to_vec());
        }
    }

    pub fn snapshot(&self) -> WireTapSnapshot {
        self.inner.lock().map(|g| g.clone()).unwrap_or_default()
    }

    /// Scans all captured HTTP request lines, text frames, and binary wire bytes for `needle`.
    pub fn contains_bytes(&self, needle: &[u8]) -> bool {
        if needle.is_empty() {
            return false;
        }
        let snap = self.snapshot();
        if snap
            .http_requests
            .iter()
            .any(|s| s.as_bytes().windows(needle.len()).any(|w| w == needle))
        {
            return true;
        }
        if snap
            .text_frames
            .iter()
            .any(|s| s.as_bytes().windows(needle.len()).any(|w| w == needle))
        {
            return true;
        }
        snap.binary_frames
            .iter()
            .any(|b| b.windows(needle.len()).any(|w| w == needle))
    }
}

#[derive(Clone)]
pub struct RelayConfig {
    pub listen: String,
    pub udp_stun: Option<String>,
    pub secret: Option<String>,
    pub allow_unauthenticated: bool,
    pub tls_cert: Option<PathBuf>,
    pub tls_key: Option<PathBuf>,
    pub max_frame_bytes: usize,
    pub max_clients_per_room: usize,
    pub wire_tap: Option<Arc<WireTap>>,
}

impl Default for RelayConfig {
    fn default() -> Self {
        Self {
            listen: "0.0.0.0:19430".into(),
            udp_stun: None,
            secret: None,
            allow_unauthenticated: false,
            tls_cert: None,
            tls_key: None,
            max_frame_bytes: DEFAULT_MAX_FRAME_BYTES,
            max_clients_per_room: DEFAULT_MAX_CLIENTS_PER_ROOM,
            wire_tap: None,
        }
    }
}

#[derive(Clone)]
enum OutMsg {
    Text(String),
    Binary(Vec<u8>),
    Pong(Vec<u8>),
    Close(u16, String),
}

struct HostSlot {
    conn_id: u64,
    owner_pub: Option<[u8; 32]>,
    tx: mpsc::Sender<OutMsg>,
}

#[derive(Default)]
struct RoomState {
    host: Option<HostSlot>,
    clients: HashMap<[u8; 8], mpsc::Sender<OutMsg>>,
}

struct SharedRelay {
    cfg: RelayConfig,
    rooms: Mutex<HashMap<String, RoomState>>,
    /// Blind v2 host slot ownership pins (`room_key -> (owner_pub, last_seen)`).
    v2_owners: Mutex<HashMap<String, ([u8; 32], Instant)>>,
    next_conn_id: AtomicU64,
}

impl SharedRelay {
    fn room_status(&self, room_key: &str) -> (bool, usize) {
        let g = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        match g.get(room_key) {
            Some(r) => (r.host.is_some(), r.clients.len()),
            None => (false, 0),
        }
    }

    fn register_host(
        &self,
        room_key: &str,
        owner_pub: Option<[u8; 32]>,
        tx: mpsc::Sender<OutMsg>,
    ) -> std::result::Result<u64, &'static str> {
        let mut g = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(req_owner) = owner_pub {
            let now = Instant::now();
            let mut owners = self.v2_owners.lock().unwrap_or_else(|p| p.into_inner());
            owners.retain(|_, (_, seen)| now.duration_since(*seen) <= V2_OWNER_PIN_TTL);
            if let Some(active) = g.get(room_key).and_then(|r| r.host.as_ref())
                && let Some(active_owner) = active.owner_pub
                && active_owner != req_owner
            {
                return Err("Room host slot is already owned by another key");
            }
            if let Some((pinned, _)) = owners.get(room_key)
                && *pinned != req_owner
            {
                return Err("Room host slot is reserved by another owner key");
            }
            owners.insert(room_key.to_string(), (req_owner, now));
        }
        let conn_id = self.next_conn_id.fetch_add(1, Ordering::Relaxed) + 1;
        let room = g.entry(room_key.to_string()).or_default();
        if let Some(old) = room.host.replace(HostSlot {
            conn_id,
            owner_pub,
            tx,
        }) {
            let _ = old.tx.try_send(OutMsg::Close(
                1000,
                "Replaced by newer host connection".into(),
            ));
        }
        Ok(conn_id)
    }

    fn unregister_host(&self, room_key: &str, conn_id: u64) {
        let mut g = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        let Some(room) = g.get_mut(room_key) else {
            return;
        };
        if room.host.as_ref().is_some_and(|h| h.conn_id == conn_id) {
            room.host = None;
            for (_, ctx) in room.clients.drain() {
                let _ = ctx.try_send(OutMsg::Close(1001, "Host disconnected".into()));
            }
            g.remove(room_key);
        }
    }

    fn attach_client(
        &self,
        room_key: &str,
        tx: mpsc::Sender<OutMsg>,
    ) -> Result<([u8; 8], mpsc::Sender<OutMsg>), &'static str> {
        let mut g = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        let Some(room) = g.get_mut(room_key) else {
            return Err("Host offline");
        };
        let Some(host) = &room.host else {
            return Err("Host offline");
        };
        if room.clients.len() >= self.cfg.max_clients_per_room {
            return Err("Room client limit reached");
        }
        let mut sid = [0u8; 8];
        let rng = SystemRandom::new();
        for _ in 0..8 {
            if rng.fill(&mut sid).is_err() {
                return Err("RNG error");
            }
            if !room.clients.contains_key(&sid) {
                break;
            }
        }
        room.clients.insert(sid, tx);
        Ok((sid, host.tx.clone()))
    }

    fn detach_client(&self, room_key: &str, sid: &[u8; 8]) -> Option<mpsc::Sender<OutMsg>> {
        let mut g = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        let room = g.get_mut(room_key)?;
        room.clients.remove(sid);
        room.host.as_ref().map(|h| h.tx.clone())
    }

    fn host_tx(&self, room_key: &str) -> Option<mpsc::Sender<OutMsg>> {
        let g = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        g.get(room_key)
            .and_then(|r| r.host.as_ref())
            .map(|h| h.tx.clone())
    }

    fn client_tx(&self, room_key: &str, sid: &[u8; 8]) -> Option<mpsc::Sender<OutMsg>> {
        let g = self.rooms.lock().unwrap_or_else(|p| p.into_inner());
        g.get(room_key).and_then(|r| r.clients.get(sid)).cloned()
    }
}

pub struct RelayHandle {
    pub addr: SocketAddr,
    pub udp_stun_addr: Option<SocketAddr>,
    pub tls: bool,
    tasks: Vec<JoinHandle<()>>,
}

impl RelayHandle {
    pub fn ws_url(&self) -> String {
        format!(
            "{}://127.0.0.1:{}",
            if self.tls { "wss" } else { "ws" },
            self.addr.port()
        )
    }

    pub fn shutdown(self) {
        for t in &self.tasks {
            t.abort();
        }
    }
}

impl Drop for RelayHandle {
    fn drop(&mut self) {
        for t in &self.tasks {
            t.abort();
        }
    }
}

fn load_tls_acceptor(cert_path: &Path, key_path: &Path) -> Result<tokio_rustls::TlsAcceptor> {
    let mut cert_reader = StdBufReader::new(
        File::open(cert_path).with_context(|| format!("Open TLS cert {}", cert_path.display()))?,
    );
    let certs: Vec<_> = rustls_pemfile::certs(&mut cert_reader)
        .collect::<std::result::Result<Vec<_>, _>>()
        .context("Parse TLS certificate PEM")?;
    if certs.is_empty() {
        bail!("No certificates found in {}", cert_path.display());
    }
    let mut key_reader = StdBufReader::new(
        File::open(key_path).with_context(|| format!("Open TLS key {}", key_path.display()))?,
    );
    let key = rustls_pemfile::private_key(&mut key_reader)
        .context("Parse TLS private key PEM")?
        .context("No private key found in PEM")?;
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let server_cfg = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| anyhow!("TLS protocol config failed: {e}"))?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|e| anyhow!("TLS cert/key pair invalid: {e}"))?;
    Ok(tokio_rustls::TlsAcceptor::from(Arc::new(server_cfg)))
}

/// Starts the relay TCP (or TLS) server and optional UDP STUN echo server on the current Tokio runtime.
pub async fn spawn_relay_server(cfg: RelayConfig) -> Result<RelayHandle> {
    let tls_acceptor = match (&cfg.tls_cert, &cfg.tls_key) {
        (Some(c), Some(k)) => Some(load_tls_acceptor(c, k)?),
        (None, None) => None,
        _ => bail!("Both tls_cert and tls_key must be provided together"),
    };
    let tls = tls_acceptor.is_some();
    let listener = TcpListener::bind(&cfg.listen)
        .await
        .with_context(|| format!("Bind owl-relayd TCP listener on {}", cfg.listen))?;
    let addr = listener.local_addr()?;

    let mut tasks = Vec::new();
    let udp_stun_addr = if let Some(ref udp_bind) = cfg.udp_stun {
        let sock = UdpSocket::bind(udp_bind)
            .await
            .with_context(|| format!("Bind owl-relayd UDP STUN on {udp_bind}"))?;
        let uaddr = sock.local_addr()?;
        tasks.push(tokio::spawn(run_udp_stun(sock)));
        Some(uaddr)
    } else {
        None
    };

    let shared = Arc::new(SharedRelay {
        cfg,
        rooms: Mutex::new(HashMap::new()),
        v2_owners: Mutex::new(HashMap::new()),
        next_conn_id: AtomicU64::new(0),
    });

    tasks.push(tokio::spawn(async move {
        loop {
            let Ok((stream, peer_addr)) = listener.accept().await else {
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            };
            let _ = stream.set_nodelay(true);
            let shared = Arc::clone(&shared);
            let tls_acc = tls_acceptor.clone();
            tokio::spawn(async move {
                if let Some(acc) = tls_acc {
                    match acc.accept(stream).await {
                        Ok(tls_stream) => {
                            let _ = handle_conn(tls_stream, peer_addr, shared).await;
                        }
                        Err(e) => {
                            log::debug!("owl-relayd: TLS accept failed from {peer_addr}: {e}")
                        }
                    }
                } else {
                    let _ = handle_conn(stream, peer_addr, shared).await;
                }
            });
        }
    }));

    Ok(RelayHandle {
        addr,
        udp_stun_addr,
        tls,
        tasks,
    })
}

async fn run_udp_stun(sock: UdpSocket) {
    let mut buf = [0u8; 512];
    loop {
        let Ok((n, src)) = sock.recv_from(&mut buf).await else {
            tokio::time::sleep(Duration::from_millis(50)).await;
            continue;
        };
        let Ok(msg) = std::str::from_utf8(&buf[..n]) else {
            continue;
        };
        if let Some(nonce) = msg.trim().strip_prefix("OWL_STUN_REQ:") {
            let clean_nonce: String = nonce
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
                .take(48)
                .collect();
            let reply = format!("OWL_STUN_RES:{clean_nonce}:{}:{}", src.ip(), src.port());
            let _ = sock.send_to(reply.as_bytes(), src).await;
        }
    }
}

async fn read_http_head<R: AsyncRead + Unpin>(r: &mut R) -> Result<String> {
    let mut buf = Vec::with_capacity(512);
    let mut b = [0u8; 1];
    while !buf.ends_with(b"\r\n\r\n") {
        if buf.len() > 16 * 1024 {
            bail!("HTTP header too large");
        }
        let n = r.read(&mut b).await?;
        if n == 0 {
            bail!("EOF before HTTP header");
        }
        buf.push(b[0]);
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

fn parse_query(q: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(k.to_string(), v.to_string());
        }
    }
    map
}

fn accept_key(key: &str) -> String {
    let mut h = Sha1::new();
    h.update(key.as_bytes());
    h.update(WS_GUID.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(h.finalize())
}

async fn write_http_response<W: AsyncWrite + Unpin>(
    w: &mut W,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
) -> Result<()> {
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nX-Owl-Relay: owl-relayd-v2\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    w.write_all(head.as_bytes()).await?;
    w.write_all(body).await?;
    w.flush().await?;
    Ok(())
}

async fn write_json<W: AsyncWrite + Unpin>(w: &mut W, status: u16, v: &Value) -> Result<()> {
    let body = serde_json::to_vec(v)?;
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        503 => "Service Unavailable",
        _ => "Error",
    };
    write_http_response(w, status, reason, "application/json", &body).await
}

fn check_admission(
    cfg: &RelayConfig,
    headers: &HashMap<String, String>,
    room_id: &str,
    role: &str,
    require_hmac_only: bool,
) -> std::result::Result<(), (u16, &'static str)> {
    match &cfg.secret {
        Some(secret) => {
            if let Some(owl_auth) = headers.get("x-owl-auth")
                && verify_hmac_admission(secret, owl_auth, room_id, role, now_secs())
            {
                return Ok(());
            }
            if !require_hmac_only
                && let Some(auth) = headers.get("authorization")
                && verify_bearer(secret, auth)
            {
                return Ok(());
            }
            Err((401, "Unauthorized"))
        }
        None if cfg.allow_unauthenticated => Ok(()),
        None => Err((
            503,
            "Relay not configured by its operator (set OWL_RELAY_SECRET)",
        )),
    }
}

/// Verifies blind Ed25519 host slot ownership proof on `/v2/ws?role=host&room=<room>`:
/// - `X-Owl-Owner-Key`: base64url 32-byte blind owner Ed25519 public key (unlinkable to `host_pub`/`host_id`)
/// - `X-Owl-Owner-Ts`: unix seconds (`+-300s` replay window)
/// - `X-Owl-Owner-Sig`: base64url 64-byte Ed25519 signature over `owl-relay-v2-host:<room>:<ts>`
pub fn verify_v2_host_owner(
    headers: &HashMap<String, String>,
    room: &str,
    now_unix: u64,
) -> Option<[u8; 32]> {
    let key_b64 = headers.get("x-owl-owner-key")?;
    let ts_str = headers.get("x-owl-owner-ts")?;
    let sig_b64 = headers.get("x-owl-owner-sig")?;
    let ts: i64 = ts_str.trim().parse().ok()?;
    if (now_unix as i64 - ts).abs() > MAX_V2_OWNER_SKEW_SECS {
        return None;
    }
    let pub_bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(key_b64.trim().trim_end_matches('='))
        .ok()?;
    let sig_bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(sig_b64.trim().trim_end_matches('='))
        .ok()?;
    if pub_bytes.len() != 32 || sig_bytes.len() != 64 {
        return None;
    }
    let msg = format!("owl-relay-v2-host:{}:{ts}", room.to_ascii_lowercase());
    UnparsedPublicKey::new(&ED25519, &pub_bytes)
        .verify(msg.as_bytes(), &sig_bytes)
        .ok()?;
    let mut out = [0u8; 32];
    out.copy_from_slice(&pub_bytes);
    Some(out)
}

fn verify_v1_host_auth(params: &HashMap<String, String>, host_id: &str) -> bool {
    let (Some(pub_b64), Some(ts_str), Some(sig_b64)) =
        (params.get("pub"), params.get("ts"), params.get("sig"))
    else {
        return false;
    };
    let Ok(ts) = ts_str.parse::<i64>() else {
        return false;
    };
    if (now_secs() as i64 - ts).abs() > MAX_V1_AUTH_SKEW_SECS {
        return false;
    }
    let Ok(pub_bytes) = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(pub_b64.trim().trim_end_matches('='))
    else {
        return false;
    };
    let Ok(sig_bytes) = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(sig_b64.trim().trim_end_matches('='))
    else {
        return false;
    };
    if pub_bytes.len() != 32 || sig_bytes.len() != 64 {
        return false;
    }
    let digest = Sha256::digest(&pub_bytes);
    let expected_id = format!(
        "owl_{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&digest[..12])
    );
    if expected_id != host_id {
        return false;
    }
    let msg = format!("owlrelay-register-v1:{host_id}:{ts_str}");
    UnparsedPublicKey::new(&ED25519, &pub_bytes)
        .verify(msg.as_bytes(), &sig_bytes)
        .is_ok()
}

fn is_valid_v1_host_id(id: &str) -> bool {
    id.strip_prefix("owl_").is_some_and(|rest| {
        (12..=24).contains(&rest.len())
            && rest
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    })
}

async fn handle_conn<S>(stream: S, peer_addr: SocketAddr, shared: Arc<SharedRelay>) -> Result<()>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (r_half, mut w) = tokio::io::split(stream);
    let mut r = BufReader::new(r_half);
    let head = tokio::time::timeout(Duration::from_secs(10), read_http_head(&mut r)).await??;
    let mut lines = head.split("\r\n");
    let req_line = lines.next().unwrap_or_default().to_string();
    if let Some(tap) = &shared.cfg.wire_tap {
        // Capture full HTTP head (request line + headers) for adversarial wire-capture audits.
        tap.record_http(&head);
    }
    let target = req_line.split_whitespace().nth(1).unwrap_or("/");
    let (path, query_str) = target.split_once('?').unwrap_or((target, ""));
    let params = parse_query(query_str);

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    if path == "/health" || path == "/" {
        let configured = shared.cfg.secret.is_some() || shared.cfg.allow_unauthenticated;
        let status = if configured { 200 } else { 503 };
        return write_json(
            &mut w,
            status,
            &json!({
                "ok": configured,
                "service": "owl-relayd",
                "protocols": ["owlpeer-v2", "owlpeer-v1"],
                "zeroKnowledge": true,
                "stun": true,
                "auth": if shared.cfg.secret.is_some() { "hmac-or-bearer" } else if shared.cfg.allow_unauthenticated { "open" } else { "unconfigured" },
            }),
        )
        .await;
    }

    if path == "/stun" {
        if let Err((code, msg)) = check_admission(&shared.cfg, &headers, "stun", "stun", true) {
            return write_http_response(&mut w, code, "Denied", "text/plain", msg.as_bytes()).await;
        }
        return write_json(
            &mut w,
            200,
            &json!({
                "ok": true,
                "ip": peer_addr.ip().to_string(),
                "port": peer_addr.port(),
            }),
        )
        .await;
    }

    // Determine v2 blind room vs legacy v1 hostId room
    let (is_v2, room_key, is_status, is_ws) = match path {
        "/v2/status" => {
            let room = params.get("room").map(String::as_str).unwrap_or("");
            if !is_valid_room_id(room) {
                return write_http_response(
                    &mut w,
                    400,
                    "Bad Request",
                    "text/plain",
                    b"Invalid room id",
                )
                .await;
            }
            (
                true,
                format!("v2:{}", room.to_ascii_lowercase()),
                true,
                false,
            )
        }
        "/v2/ws" => {
            let room = params.get("room").map(String::as_str).unwrap_or("");
            if !is_valid_room_id(room) {
                return write_http_response(
                    &mut w,
                    400,
                    "Bad Request",
                    "text/plain",
                    b"Invalid room id",
                )
                .await;
            }
            (
                true,
                format!("v2:{}", room.to_ascii_lowercase()),
                false,
                true,
            )
        }
        "/status" => {
            let hid = params.get("hostId").map(String::as_str).unwrap_or("");
            if !is_valid_v1_host_id(hid) {
                return write_http_response(
                    &mut w,
                    400,
                    "Bad Request",
                    "text/plain",
                    b"Invalid hostId",
                )
                .await;
            }
            (false, format!("v1:{hid}"), true, false)
        }
        "/ws" => {
            let hid = params.get("hostId").map(String::as_str).unwrap_or("");
            if !is_valid_v1_host_id(hid) {
                return write_http_response(
                    &mut w,
                    400,
                    "Bad Request",
                    "text/plain",
                    b"Invalid hostId",
                )
                .await;
            }
            (false, format!("v1:{hid}"), false, true)
        }
        _ => {
            return write_http_response(&mut w, 404, "Not Found", "text/plain", b"Not found").await;
        }
    };

    let role = params.get("role").map(String::as_str).unwrap_or("status");
    let raw_room = if is_v2 {
        params.get("room").map(String::as_str).unwrap_or("")
    } else {
        params.get("hostId").map(String::as_str).unwrap_or("")
    };
    if let Err((code, msg)) = check_admission(&shared.cfg, &headers, raw_room, role, is_v2) {
        return write_http_response(&mut w, code, "Denied", "text/plain", msg.as_bytes()).await;
    }

    if is_status {
        let (online, clients) = shared.room_status(&room_key);
        return write_json(
            &mut w,
            200,
            &json!({
                "ok": true,
                "protocol": if is_v2 { "owlpeer-v2" } else { "owlpeer-v1" },
                "online": online,
                "clients": clients,
            }),
        )
        .await;
    }

    if !is_ws {
        return write_http_response(&mut w, 404, "Not Found", "text/plain", b"Not found").await;
    }

    let is_upgrade = headers
        .get("upgrade")
        .is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
    let Some(ws_key) = headers.get("sec-websocket-key").cloned() else {
        return write_http_response(
            &mut w,
            426,
            "Upgrade Required",
            "text/plain",
            b"Expected Upgrade: websocket",
        )
        .await;
    };
    if !is_upgrade {
        return write_http_response(
            &mut w,
            426,
            "Upgrade Required",
            "text/plain",
            b"Expected Upgrade: websocket",
        )
        .await;
    }

    if role != "host" && role != "client" {
        return write_http_response(&mut w, 400, "Bad Request", "text/plain", b"Invalid role")
            .await;
    }
    let v2_owner_pub = if is_v2 && role == "host" {
        match verify_v2_host_owner(&headers, raw_room, now_secs()) {
            Some(pk) => Some(pk),
            None => {
                return write_http_response(
                    &mut w,
                    403,
                    "Forbidden",
                    "text/plain",
                    b"Missing or invalid v2 blind host ownership proof",
                )
                .await;
            }
        }
    } else {
        None
    };
    if !is_v2 && role == "host" && !verify_v1_host_auth(&params, raw_room) {
        return write_http_response(
            &mut w,
            403,
            "Forbidden",
            "text/plain",
            b"Bad Ed25519 host signature",
        )
        .await;
    }

    let (out_tx, mut out_rx) = mpsc::channel::<OutMsg>(128);
    let host_conn_id;
    let mut client_sid: Option<[u8; 8]> = None;

    if role == "host" {
        match shared.register_host(&room_key, v2_owner_pub, out_tx.clone()) {
            Ok(cid) => host_conn_id = Some(cid),
            Err(reason) => {
                return write_http_response(
                    &mut w,
                    403,
                    "Forbidden",
                    "text/plain",
                    reason.as_bytes(),
                )
                .await;
            }
        }
    } else {
        host_conn_id = None;
        match shared.attach_client(&room_key, out_tx.clone()) {
            Ok((sid, host_tx)) => {
                client_sid = Some(sid);
                let open_msg =
                    json!({ "type": "client_open", "sid": hex_encode(&sid) }).to_string();
                let _ = host_tx.send(OutMsg::Text(open_msg)).await;
            }
            Err(reason) => {
                return write_http_response(
                    &mut w,
                    503,
                    "Service Unavailable",
                    "text/plain",
                    reason.as_bytes(),
                )
                .await;
            }
        }
    }

    let resp = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
         Sec-WebSocket-Accept: {}\r\nX-Owl-Relay: owl-relayd-v2\r\n\r\n",
        accept_key(&ws_key)
    );
    w.write_all(resp.as_bytes()).await?;
    w.flush().await?;

    let writer = tokio::spawn(async move {
        while let Some(msg) = out_rx.recv().await {
            let (op, payload, close) = match msg {
                OutMsg::Text(s) => (OP_TEXT, s.into_bytes(), false),
                OutMsg::Binary(b) => (OP_BINARY, b, false),
                OutMsg::Pong(b) => (OP_PONG, b, false),
                OutMsg::Close(code, reason) => {
                    let mut buf = code.to_be_bytes().to_vec();
                    buf.extend_from_slice(reason.as_bytes());
                    (OP_CLOSE, buf, true)
                }
            };
            let frame = encode_server_frame(op, &payload);
            if w.write_all(&frame).await.is_err() || w.flush().await.is_err() {
                break;
            }
            if close {
                break;
            }
        }
        let _ = w.shutdown().await;
    });

    let max_frame = shared.cfg.max_frame_bytes;
    let tap = shared.cfg.wire_tap.clone();
    let mut partial: Option<(u8, Vec<u8>)> = None;

    while let Ok((fin, op, payload)) = read_ws_frame(&mut r, max_frame).await {
        let (msg_op, data) = match op {
            OP_PING => {
                if payload.len() > 125 {
                    break;
                }
                let _ = out_tx.send(OutMsg::Pong(payload)).await;
                continue;
            }
            OP_PONG => continue,
            OP_CLOSE => break,
            OP_CONT => {
                let Some((first_op, mut buf)) = partial.take() else {
                    break;
                };
                buf.extend_from_slice(&payload);
                if buf.len() > max_frame {
                    break;
                }
                if !fin {
                    partial = Some((first_op, buf));
                    continue;
                }
                (first_op, buf)
            }
            OP_TEXT | OP_BINARY => {
                if !fin {
                    partial = Some((op, payload));
                    continue;
                }
                (op, payload)
            }
            _ => break,
        };

        if msg_op == OP_TEXT {
            let text = String::from_utf8_lossy(&data).into_owned();
            if let Some(t) = &tap {
                t.record_text(&text);
            }
            if text == "ping" {
                let _ = out_tx.send(OutMsg::Text("pong".into())).await;
                continue;
            }
            if role == "host"
                && let Ok(ctrl) = serde_json::from_str::<Value>(&text)
                && ctrl.get("type").and_then(Value::as_str) == Some("client_close")
                && let Some(sid_hex) = ctrl.get("sid").and_then(Value::as_str)
                && let Some(sid) = hex_decode_exact::<8>(sid_hex)
            {
                let reason = ctrl
                    .get("reason")
                    .and_then(Value::as_str)
                    .unwrap_or("Host closed stream")
                    .to_string();
                if let Some(ctx) = shared.client_tx(&room_key, &sid) {
                    let _ = ctx.send(OutMsg::Close(1000, reason)).await;
                }
            }
        } else if msg_op == OP_BINARY {
            if let Some(t) = &tap {
                t.record_binary(&data);
            }
            if let Some(sid) = client_sid {
                let Some(htx) = shared.host_tx(&room_key) else {
                    break;
                };
                let mut wrapped = Vec::with_capacity(8 + data.len());
                wrapped.extend_from_slice(&sid);
                wrapped.extend_from_slice(&data);
                if htx.send(OutMsg::Binary(wrapped)).await.is_err() {
                    break;
                }
            } else {
                if data.len() < 8 {
                    continue;
                }
                let mut sid = [0u8; 8];
                sid.copy_from_slice(&data[..8]);
                if let Some(ctx) = shared.client_tx(&room_key, &sid) {
                    let _ = ctx.send(OutMsg::Binary(data[8..].to_vec())).await;
                }
            }
        }
    }

    if let Some(cid) = host_conn_id {
        shared.unregister_host(&room_key, cid);
    }
    if let Some(sid) = client_sid
        && let Some(htx) = shared.detach_client(&room_key, &sid)
    {
        let close_msg = json!({ "type": "client_close", "sid": hex_encode(&sid) }).to_string();
        let _ = htx.send(OutMsg::Text(close_msg)).await;
    }
    drop(out_tx);
    let _ = writer.await;
    Ok(())
}

async fn read_ws_frame<R: AsyncRead + Unpin>(
    r: &mut R,
    max_len: usize,
) -> Result<(bool, u8, Vec<u8>)> {
    let mut h = [0u8; 2];
    r.read_exact(&mut h).await?;
    let fin = h[0] & 0x80 != 0;
    let opcode = h[0] & 0x0F;
    let masked = h[1] & 0x80 != 0;
    let mut len = u64::from(h[1] & 0x7F);
    if len == 126 {
        len = u64::from(r.read_u16().await?);
    } else if len == 127 {
        len = r.read_u64().await?;
    }
    if len as usize > max_len {
        bail!("WebSocket frame exceeds limit ({len} > {max_len})");
    }
    let mut mask = [0u8; 4];
    if masked {
        r.read_exact(&mut mask).await?;
    }
    let mut payload = vec![0u8; len as usize];
    r.read_exact(&mut payload).await?;
    if masked {
        for (i, b) in payload.iter_mut().enumerate() {
            *b ^= mask[i % 4];
        }
    }
    Ok((fin, opcode, payload))
}

fn encode_server_frame(opcode: u8, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(payload.len() + 10);
    out.push(0x80 | opcode);
    let len = payload.len();
    if len < 126 {
        out.push(len as u8);
    } else if len <= 0xFFFF {
        out.push(126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
    out.extend_from_slice(payload);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blind_room_and_hmac_window_verify() {
        let pub_key = [42u8; 32];
        let room = blind_room_id(&pub_key);
        assert!(is_valid_room_id(&room));
        assert!(!room.contains("owl_"));

        let now = 1_765_000_000u64;
        let slot = now / AUTH_WINDOW_SECS;
        let hdr = compute_hmac_admission("top-secret-key", slot, &room, "host");
        assert!(verify_hmac_admission(
            "top-secret-key",
            &hdr,
            &room,
            "host",
            now
        ));
        assert!(verify_hmac_admission(
            "top-secret-key",
            &hdr,
            &room,
            "host",
            now + 290
        ));
        assert!(!verify_hmac_admission(
            "top-secret-key",
            &hdr,
            &room,
            "host",
            now + 700
        ));
        assert!(!verify_hmac_admission(
            "wrong-secret",
            &hdr,
            &room,
            "host",
            now
        ));
        assert!(!verify_hmac_admission(
            "top-secret-key",
            &hdr,
            &room,
            "client",
            now
        ));
    }

    #[test]
    fn udp_stun_echoes_reflexive_address() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let handle = spawn_relay_server(RelayConfig {
                listen: "127.0.0.1:0".into(),
                udp_stun: Some("127.0.0.1:0".into()),
                secret: Some("s3cr3t".into()),
                ..Default::default()
            })
            .await
            .unwrap();
            let stun_addr = handle.udp_stun_addr.unwrap();
            let cli = UdpSocket::bind("127.0.0.1:0").await.unwrap();
            let cli_port = cli.local_addr().unwrap().port();
            cli.send_to(b"OWL_STUN_REQ:abc123", stun_addr)
                .await
                .unwrap();
            let mut buf = [0u8; 256];
            let (n, _) = cli.recv_from(&mut buf).await.unwrap();
            let reply = std::str::from_utf8(&buf[..n]).unwrap();
            assert_eq!(reply, format!("OWL_STUN_RES:abc123:127.0.0.1:{cli_port}"));
            handle.shutdown();
        });
    }

    fn encode_masked_client_frame(opcode: u8, payload: &[u8]) -> Vec<u8> {
        let mask = [0x37u8, 0xFA, 0x21, 0x3D];
        let mut out = Vec::with_capacity(payload.len() + 14);
        out.push(0x80 | opcode);
        let len = payload.len();
        if len < 126 {
            out.push(0x80 | (len as u8));
        } else if len <= 0xFFFF {
            out.push(0x80 | 126);
            out.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            out.push(0x80 | 127);
            out.extend_from_slice(&(len as u64).to_be_bytes());
        }
        out.extend_from_slice(&mask);
        for (i, &b) in payload.iter().enumerate() {
            out.push(b ^ mask[i % 4]);
        }
        out
    }

    fn sign_v2_owner(seed: [u8; 32], room: &str, ts: u64) -> (String, String, String) {
        use ring::signature::{Ed25519KeyPair, KeyPair as _};
        let kp = Ed25519KeyPair::from_seed_unchecked(&seed).unwrap();
        let pub_b64 =
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(kp.public_key().as_ref());
        let ts_s = ts.to_string();
        let msg = format!("owl-relay-v2-host:{}:{ts_s}", room.to_ascii_lowercase());
        let sig_b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(kp.sign(msg.as_bytes()).as_ref());
        (pub_b64, ts_s, sig_b64)
    }

    #[test]
    fn ws_ping_replies_with_op_pong_not_binary_and_preserves_session() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let secret = "ping-pong-secret";
            let handle = spawn_relay_server(RelayConfig {
                listen: "127.0.0.1:0".into(),
                secret: Some(secret.into()),
                ..Default::default()
            })
            .await
            .unwrap();
            let room = blind_room_id(&[9u8; 32]);
            let now = now_secs();
            let slot = now / AUTH_WINDOW_SECS;
            let host_auth = compute_hmac_admission(secret, slot, &room, "host");
            let (okey, ots, osig) = sign_v2_owner([7u8; 32], &room, now);

            let mut host_sock = tokio::net::TcpStream::connect(handle.addr).await.unwrap();
            let req = format!(
                "GET /v2/ws?role=host&room={room} HTTP/1.1\r\n\
                 Host: 127.0.0.1\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
                 Sec-WebSocket-Version: 13\r\n\
                 X-Owl-Auth: {host_auth}\r\n\
                 X-Owl-Owner-Key: {okey}\r\n\
                 X-Owl-Owner-Ts: {ots}\r\n\
                 X-Owl-Owner-Sig: {osig}\r\n\r\n"
            );
            host_sock.write_all(req.as_bytes()).await.unwrap();
            let head = read_http_head(&mut host_sock).await.unwrap();
            assert!(head.starts_with("HTTP/1.1 101"), "{head}");

            // Send RFC 6455 OP_PING and verify server replies strictly with OP_PONG (0xA), never OP_BINARY!
            host_sock
                .write_all(&encode_masked_client_frame(OP_PING, b"hb-42"))
                .await
                .unwrap();
            let (fin, op, payload) = read_ws_frame(&mut host_sock, 4096).await.unwrap();
            assert!(fin);
            assert_eq!(
                op, OP_PONG,
                "OP_PING must receive OP_PONG (0xA), got {op:#x}"
            );
            assert_eq!(payload, b"hb-42");

            // Verify a client can still connect and exchange binary E2EE payload right after OP_PING!
            let cli_auth = compute_hmac_admission(secret, slot, &room, "client");
            let mut cli_sock = tokio::net::TcpStream::connect(handle.addr).await.unwrap();
            let creq = format!(
                "GET /v2/ws?role=client&room={room} HTTP/1.1\r\n\
                 Host: 127.0.0.1\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
                 Sec-WebSocket-Version: 13\r\n\
                 X-Owl-Auth: {cli_auth}\r\n\r\n"
            );
            cli_sock.write_all(creq.as_bytes()).await.unwrap();
            let chead = read_http_head(&mut cli_sock).await.unwrap();
            assert!(chead.starts_with("HTTP/1.1 101"), "{chead}");

            // Host receives client_open text control frame
            let (_, open_op, _) = read_ws_frame(&mut host_sock, 4096).await.unwrap();
            assert_eq!(open_op, OP_TEXT);

            // Client sends OP_PING -> receives OP_PONG, then sends binary E2EE ciphertext -> host receives it
            cli_sock
                .write_all(&encode_masked_client_frame(OP_PING, b"cli-hb"))
                .await
                .unwrap();
            let (_, cop, cpl) = read_ws_frame(&mut cli_sock, 4096).await.unwrap();
            assert_eq!(cop, OP_PONG);
            assert_eq!(cpl, b"cli-hb");

            cli_sock
                .write_all(&encode_masked_client_frame(OP_BINARY, b"ciphertext-blob"))
                .await
                .unwrap();
            let (_, hop, hpl) = read_ws_frame(&mut host_sock, 4096).await.unwrap();
            assert_eq!(hop, OP_BINARY);
            assert_eq!(&hpl[8..], b"ciphertext-blob");

            handle.shutdown();
        });
    }

    #[test]
    fn v2_host_slot_ownership_blocks_hijack_and_rejects_bearer_only() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            let secret = "owner-secret-123";
            let handle = spawn_relay_server(RelayConfig {
                listen: "127.0.0.1:0".into(),
                secret: Some(secret.into()),
                ..Default::default()
            })
            .await
            .unwrap();
            let room = blind_room_id(&[55u8; 32]);
            let now = now_secs();
            let slot = now / AUTH_WINDOW_SECS;
            let host_auth = compute_hmac_admission(secret, slot, &room, "host");
            let (owner_a_key, owner_a_ts, owner_a_sig) = sign_v2_owner([1u8; 32], &room, now);
            let (owner_b_key, owner_b_ts, owner_b_sig) = sign_v2_owner([2u8; 32], &room, now);

            // 1. Plaintext `Authorization: Bearer` WITHOUT `X-Owl-Auth` MUST be rejected (401) on `/v2/ws`!
            let mut s_bearer = tokio::net::TcpStream::connect(handle.addr).await.unwrap();
            let req_bearer = format!(
                "GET /v2/ws?role=host&room={room} HTTP/1.1\r\n\
                 Host: 127.0.0.1\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
                 Sec-WebSocket-Version: 13\r\n\
                 Authorization: Bearer {secret}\r\n\
                 X-Owl-Owner-Key: {owner_a_key}\r\n\
                 X-Owl-Owner-Ts: {owner_a_ts}\r\n\
                 X-Owl-Owner-Sig: {owner_a_sig}\r\n\r\n"
            );
            s_bearer.write_all(req_bearer.as_bytes()).await.unwrap();
            let head_bearer = read_http_head(&mut s_bearer).await.unwrap();
            assert!(
                head_bearer.starts_with("HTTP/1.1 401"),
                "v2 must reject plaintext Bearer without HMAC: {head_bearer}"
            );

            // 2. Missing blind ownership headers on `/v2/ws?role=host` MUST be rejected (403)!
            let mut s_no_owner = tokio::net::TcpStream::connect(handle.addr).await.unwrap();
            let req_no_owner = format!(
                "GET /v2/ws?role=host&room={room} HTTP/1.1\r\n\
                 Host: 127.0.0.1\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
                 Sec-WebSocket-Version: 13\r\n\
                 X-Owl-Auth: {host_auth}\r\n\r\n"
            );
            s_no_owner.write_all(req_no_owner.as_bytes()).await.unwrap();
            let head_no_owner = read_http_head(&mut s_no_owner).await.unwrap();
            assert!(
                head_no_owner.starts_with("HTTP/1.1 403"),
                "v2 host without blind ownership proof must be 403: {head_no_owner}"
            );

            // 3. Legitimate Host A registers with valid blind owner_a proof -> 101 Switching Protocols.
            let mut host_a = tokio::net::TcpStream::connect(handle.addr).await.unwrap();
            let req_a = format!(
                "GET /v2/ws?role=host&room={room} HTTP/1.1\r\n\
                 Host: 127.0.0.1\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
                 Sec-WebSocket-Version: 13\r\n\
                 X-Owl-Auth: {host_auth}\r\n\
                 X-Owl-Owner-Key: {owner_a_key}\r\n\
                 X-Owl-Owner-Ts: {owner_a_ts}\r\n\
                 X-Owl-Owner-Sig: {owner_a_sig}\r\n\r\n"
            );
            host_a.write_all(req_a.as_bytes()).await.unwrap();
            let head_a = read_http_head(&mut host_a).await.unwrap();
            assert!(head_a.starts_with("HTTP/1.1 101"), "{head_a}");

            // 4. Attacker B with valid relay HMAC + DIFFERENT owner_b key tries to hijack Host A -> 403!
            let mut attacker_b = tokio::net::TcpStream::connect(handle.addr).await.unwrap();
            let req_b = format!(
                "GET /v2/ws?role=host&room={room} HTTP/1.1\r\n\
                 Host: 127.0.0.1\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
                 Sec-WebSocket-Version: 13\r\n\
                 X-Owl-Auth: {host_auth}\r\n\
                 X-Owl-Owner-Key: {owner_b_key}\r\n\
                 X-Owl-Owner-Ts: {owner_b_ts}\r\n\
                 X-Owl-Owner-Sig: {owner_b_sig}\r\n\r\n"
            );
            attacker_b.write_all(req_b.as_bytes()).await.unwrap();
            let head_b = read_http_head(&mut attacker_b).await.unwrap();
            assert!(
                head_b.starts_with("HTTP/1.1 403"),
                "attacker with different blind owner key must be rejected with 403: {head_b}"
            );

            // Host A is still alive (responds to OP_PING)!
            host_a
                .write_all(&encode_masked_client_frame(OP_PING, b"still-alive"))
                .await
                .unwrap();
            let (_, op, pl) = read_ws_frame(&mut host_a, 4096).await.unwrap();
            assert_eq!(op, OP_PONG);
            assert_eq!(pl, b"still-alive");

            // 5. Legitimate Host A reconnects with same owner_a key -> 101 allowed!
            let mut host_a2 = tokio::net::TcpStream::connect(handle.addr).await.unwrap();
            host_a2.write_all(req_a.as_bytes()).await.unwrap();
            let head_a2 = read_http_head(&mut host_a2).await.unwrap();
            assert!(head_a2.starts_with("HTTP/1.1 101"), "{head_a2}");

            handle.shutdown();
        });
    }
}
