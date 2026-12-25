//! Client side of an OwlPeer link: one persistent encrypted session per
//! paired host, request-id multiplexed, reached Direct-first with a relay
//! fallback (ADR 0079 §3).

use super::crypto::{self, Identity, decode_msg, encode_msg};
use super::ws::{self, WsIn, WsOut, WsUrl};
use super::{AbortOnDrop, Pipe, tcp_pipe};
use anyhow::{Context as _, Result, anyhow, bail};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot};

/// Per-candidate budget for Tier 1 direct LAN/IPv6 TCP race.
pub const DIRECT_TIMEOUT: Duration = Duration::from_millis(800);
/// Tier 3 relay attempts start after this head start (or immediately once every
/// direct/hole-punch candidate fails), achieving <= 1.8s failover when P2P is blocked.
const RELAY_HEAD_START: Duration = Duration::from_millis(900);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const RELAY_PING: Duration = Duration::from_secs(20);
/// No inbound relay frame (not even `pong`) for this long = dead link.
const RELAY_DEAD: Duration = Duration::from_secs(55);

type Reply = Result<(Value, Vec<u8>)>;

/// How a session reached its host (3-tier transport hierarchy).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Via {
    Direct(String),
    HolePunch(String),
    Relay(String),
}

impl Via {
    pub fn status(&self) -> &'static str {
        match self {
            Via::Direct(_) => "direct",
            Via::HolePunch(_) => "holepunch",
            Via::Relay(_) => "relay",
        }
    }

    pub fn detail(&self) -> String {
        match self {
            Via::Direct(a) | Via::HolePunch(a) | Via::Relay(a) => a.clone(),
        }
    }
}

/// One live encrypted session.
pub struct ClientSession {
    pub host_id: String,
    pub host_name: String,
    pub via: Via,
    pub session_master: [u8; 32],
    pub sas_code: String,
    out: mpsc::Sender<Vec<u8>>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Reply>>>>,
    next_id: AtomicU64,
    alive: Arc<AtomicBool>,
    _guards: Vec<AbortOnDrop>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// What the client needs to reach and authenticate a host.
#[derive(Clone, Debug)]
pub struct Dial {
    pub host_id: String,
    pub host_pub: [u8; 32],
    pub direct: Vec<String>,
    /// Relay endpoints in preference order.
    pub relays: Vec<String>,
    /// One-time pairing token from the offer.
    pub token: Option<String>,
    /// This PC's relay credentials (looked up per relay URL).
    pub relay_tokens: Arc<super::RelayTokens>,
}

impl ClientSession {
    async fn establish(
        mut pipe: Pipe,
        me: &Identity,
        my_name: &str,
        dial: &Dial,
        via: Via,
    ) -> Result<Arc<Self>> {
        let outcome = crypto::client_handshake(
            &mut pipe,
            me,
            my_name,
            &dial.host_pub,
            dial.token.as_deref(),
            HANDSHAKE_TIMEOUT,
        )
        .await?;
        let crypto::Keys {
            mut send,
            mut recv,
            session_master,
            sas_code,
        } = outcome.keys;
        let Pipe {
            tx: wire_tx,
            rx: mut wire_rx,
            mut guards,
        } = pipe;
        let (out_tx, mut out_rx) = mpsc::channel::<Vec<u8>>(64);
        let pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Reply>>>> = Arc::default();
        let alive = Arc::new(AtomicBool::new(true));

        guards.push(AbortOnDrop(tokio::spawn(async move {
            while let Some(plain) = out_rx.recv().await {
                let Ok(sealed) = send.seal(plain) else { break };
                if wire_tx.send(sealed).await.is_err() {
                    break;
                }
            }
        })));
        {
            let pending = Arc::clone(&pending);
            let alive = Arc::clone(&alive);
            guards.push(AbortOnDrop(tokio::spawn(async move {
                let mut why = "Connection to the OwlPeer host closed".to_string();
                while let Some(frame) = wire_rx.recv().await {
                    let msg = recv.open(frame).and_then(decode_msg);
                    let (header, data) = match msg {
                        Ok(m) => m,
                        Err(e) => {
                            why = format!("{e:#}");
                            break;
                        }
                    };
                    let Some(id) = header.get("id").and_then(Value::as_u64) else {
                        continue;
                    };
                    if let Some(tx) = lock(&pending).remove(&id) {
                        let reply = if header.get("ok").and_then(Value::as_bool) == Some(true) {
                            Ok((header, data))
                        } else {
                            Err(anyhow!(
                                "{}",
                                header
                                    .get("error")
                                    .and_then(Value::as_str)
                                    .unwrap_or("OwlPeer host error")
                            ))
                        };
                        let _ = tx.send(reply);
                    }
                }
                alive.store(false, Ordering::SeqCst);
                for (_, tx) in lock(&pending).drain() {
                    let _ = tx.send(Err(anyhow!("{why}")));
                }
            })));
        }
        Ok(Arc::new(Self {
            host_id: dial.host_id.clone(),
            host_name: outcome.host_name,
            via,
            session_master,
            sas_code,
            out: out_tx,
            pending,
            next_id: AtomicU64::new(1),
            alive,
            _guards: guards,
        }))
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst) && !self.out.is_closed()
    }

    /// Queues one request; await the receiver for its reply (pipelining).
    pub async fn start(&self, mut header: Value, data: &[u8]) -> Result<oneshot::Receiver<Reply>> {
        if !self.is_alive() {
            bail!("OwlPeer session is closed");
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        header["id"] = json!(id);
        let (tx, rx) = oneshot::channel();
        lock(&self.pending).insert(id, tx);
        if self.out.send(encode_msg(&header, data)).await.is_err() {
            lock(&self.pending).remove(&id);
            self.alive.store(false, Ordering::SeqCst);
            bail!("OwlPeer session is closed");
        }
        Ok(rx)
    }

    pub async fn call(&self, header: Value, data: &[u8]) -> Reply {
        let rx = self.start(header, data).await?;
        rx.await
            .map_err(|_| anyhow!("OwlPeer session closed before replying"))?
    }
}

/// Awaits a queued request's reply.
pub async fn finish(rx: oneshot::Receiver<Reply>) -> Reply {
    rx.await
        .map_err(|_| anyhow!("OwlPeer session closed before replying"))?
}

/// Client pipe over a relay WebSocket: each binary message is one frame.
/// A watchdog closes the pipe when the relay stops answering pings, so
/// pending calls fail instead of hanging on a half-open socket.
fn ws_pipe(mut conn: ws::WsConn) -> Pipe {
    let (in_tx, in_rx) = mpsc::channel::<Vec<u8>>(64);
    let (out_tx, mut out_rx) = mpsc::channel::<Vec<u8>>(64);
    let mut guards = std::mem::take(&mut conn.guards);
    let mut ws_rx = conn.rx;
    let started = Instant::now();
    let last_rx = Arc::new(AtomicU64::new(0));
    let reader = {
        let last_rx = Arc::clone(&last_rx);
        tokio::spawn(async move {
            while let Some(m) = ws_rx.recv().await {
                last_rx.store(started.elapsed().as_millis() as u64, Ordering::Relaxed);
                if let WsIn::Binary(b) = m
                    && in_tx.send(b).await.is_err()
                {
                    break;
                }
            }
        })
    };
    let reader_abort = reader.abort_handle();
    guards.push(AbortOnDrop(reader));
    let ws_tx = conn.tx.clone();
    tokio::spawn(async move {
        while let Some(f) = out_rx.recv().await {
            if ws_tx.send(WsOut::Binary(f)).await.is_err() {
                break;
            }
        }
        let _ = ws_tx.send(WsOut::Close).await;
    });
    let ping_tx = conn.tx;
    guards.push(AbortOnDrop(tokio::spawn(async move {
        loop {
            tokio::time::sleep(RELAY_PING).await;
            let idle = started.elapsed().as_millis() as u64 - last_rx.load(Ordering::Relaxed);
            if idle >= RELAY_DEAD.as_millis() as u64 {
                log::warn!(
                    "owlpeer: relay session silent for {} s; closing it",
                    idle / 1000
                );
                reader_abort.abort();
                break;
            }
            if ping_tx.send(WsOut::Text("ping".into())).await.is_err() {
                break;
            }
        }
    })));
    Pipe {
        tx: out_tx,
        rx: in_rx,
        guards,
    }
}

/// Short, honest reason for a failed direct TCP connect.
fn describe_connect_error(e: &std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::ConnectionRefused => {
            "connection refused (no OwlPeer host listening on that port)".into()
        }
        std::io::ErrorKind::TimedOut => {
            "timed out (blocked by a firewall, or the PCs are not on the same network)".into()
        }
        _ => format!("connect failed: {e}"),
    }
}

async fn dial_direct(
    me: Arc<Identity>,
    name: String,
    dial: Dial,
    addr: String,
) -> Result<Arc<ClientSession>> {
    let sa: SocketAddr = addr
        .parse()
        .with_context(|| format!("bad address {addr}"))?;
    let stream = tokio::time::timeout(DIRECT_TIMEOUT, TcpStream::connect(sa))
        .await
        .map_err(|_| {
            anyhow!(
                "timed out after {:.1} s (blocked by a firewall, or the PCs are not on the same network)",
                DIRECT_TIMEOUT.as_secs_f32()
            )
        })?
        .map_err(|e| anyhow!(describe_connect_error(&e)))?;
    let _ = stream.set_nodelay(true);
    ClientSession::establish(
        tcp_pipe(stream),
        &me,
        &name,
        &dial,
        Via::Direct(addr.clone()),
    )
    .await
}

/// Tier 2 STUN discovery: asks a self-hosted `owl-relayd` `/stun` endpoint for our reflexive IP:port.
pub async fn discover_stun_endpoint(relay: &str, token: Option<&str>) -> Option<String> {
    let url = WsUrl::parse(relay).ok()?;
    let hmac = token.map(|t| crypto::relay_hmac_auth(t, "stun", "stun", super::now_secs()));
    let extra: Vec<(&str, &str)> = hmac
        .as_deref()
        .map(|h| vec![("X-Owl-Auth", h)])
        .unwrap_or_default();
    // v2 HMAC contract: never send plaintext `Authorization: Bearer` on v2 endpoints.
    let reply = ws::http_get_headers(&url, "/stun", None, &extra)
        .await
        .ok()?;
    if reply.status != 200 {
        return None;
    }
    let v: Value = serde_json::from_str(&reply.body).ok()?;
    let ip = v.get("ip").and_then(Value::as_str)?;
    let port = v.get("port").and_then(Value::as_u64)?;
    Some(format!("{ip}:{port}"))
}

async fn dial_relay(
    me: Arc<Identity>,
    name: String,
    dial: Dial,
    relay: String,
) -> Result<Arc<ClientSession>> {
    let url = WsUrl::parse(&relay)?;
    // The relay token is local to each PC; the offer never carries it.
    let Some(token) = dial.relay_tokens.get(&url.canonical()) else {
        bail!(
            "relay token required: no token for this relay on this PC (add it under OwlPeer → Relays)"
        );
    };
    let room = crypto::blind_room_id(&dial.host_pub);
    let hmac_hdr = crypto::relay_hmac_auth(&token, &room, "client", super::now_secs());
    let v2_path = format!("/v2/ws?role=client&room={room}");
    // Strict v2 HMAC admission: never send plaintext `Authorization: Bearer` on `/v2/ws`.
    let v2_res = ws::connect_ex_headers(&url, &v2_path, None, &[("X-Owl-Auth", &hmac_hdr)]).await;
    let res = match v2_res {
        Ok(c) => Ok(c),
        Err(e) if !e.is_v2_relay && matches!(e.http_status, Some(400 | 401 | 404)) => {
            let v1_path = format!("/ws?role=client&hostId={}", dial.host_id);
            ws::connect_ex(&url, &v1_path, Some(&token)).await
        }
        Err(e) => Err(e),
    };
    let c = match res {
        Ok(c) => c,
        Err(e) if e.unreachable() => bail!("unreachable from this network: {e}"),
        Err(e) if e.auth_failed() => bail!("relay token required: {e}"),
        Err(e) if e.http_status == Some(503) => {
            bail!(
                "{e} (the host is not registered on this relay: is Start Host running with Relay Online?)"
            )
        }
        Err(e) => return Err(e.into()),
    };
    let via = match &c.via_proxy {
        Some(p) => format!("{} (proxy {p})", url.canonical()),
        None => url.canonical(),
    };
    let pipe = ws_pipe(ws::spawn(c.r, c.w, true));
    ClientSession::establish(pipe, &me, &name, &dial, Via::Relay(via)).await
}

/// Direct-first race over every advertised candidate, then every relay
/// endpoint. A failure names each candidate and each relay with its reason.
pub async fn connect(
    me: Arc<Identity>,
    name: String,
    dial: Dial,
    allow_relay: bool,
) -> Result<Arc<ClientSession>> {
    let relays: Vec<String> = if allow_relay {
        dial.relays
            .iter()
            .map(|r| r.trim().to_string())
            .filter(|r| !r.is_empty())
            .collect()
    } else {
        Vec::new()
    };
    let n_direct = dial.direct.len();
    if n_direct == 0 && relays.is_empty() {
        bail!(
            "No relay configured; direct candidates failed: host {} advertised no direct address",
            dial.host_id
        );
    }
    type Outcome = (usize, String, Result<Arc<ClientSession>>);
    let (tx, mut rx) = mpsc::channel::<Outcome>(n_direct + relays.len() + 1);
    let (go_tx, go_rx) = tokio::sync::watch::channel(n_direct == 0);
    let mut tasks: Vec<AbortOnDrop> = Vec::new();
    for (i, addr) in dial.direct.iter().enumerate() {
        let tx = tx.clone();
        let fut = dial_direct(Arc::clone(&me), name.clone(), dial.clone(), addr.clone());
        let label = addr.clone();
        tasks.push(AbortOnDrop(tokio::spawn(async move {
            let _ = tx.send((i, label, fut.await)).await;
        })));
    }
    for (j, relay) in relays.iter().enumerate() {
        let tx = tx.clone();
        let mut go = go_rx.clone();
        let fut = dial_relay(Arc::clone(&me), name.clone(), dial.clone(), relay.clone());
        let label = format!("relay {relay}");
        tasks.push(AbortOnDrop(tokio::spawn(async move {
            let _ = tokio::time::timeout(RELAY_HEAD_START, go.wait_for(|v| *v)).await;
            let _ = tx.send((n_direct + j, label, fut.await)).await;
        })));
    }
    drop(tx);
    let mut errors: Vec<(usize, String)> = Vec::new();
    let mut direct_failed = 0;
    while let Some((idx, label, r)) = rx.recv().await {
        match r {
            // Dropping `tasks` aborts the slower attempts.
            Ok(s) => return Ok(s),
            Err(e) => {
                errors.push((idx, format!("{label}: {e:#}")));
                if idx < n_direct {
                    direct_failed += 1;
                    if direct_failed == n_direct {
                        let _ = go_tx.send(true);
                    }
                }
            }
        }
    }
    drop(tasks);
    errors.sort_by_key(|(i, _)| *i);
    let errors: Vec<String> = errors.into_iter().map(|(_, e)| e).collect();
    // A host-side refusal is the most useful message.
    if let Some(refused) = errors.iter().find(|e| e.contains("refused the connection")) {
        bail!("{refused}");
    }
    let mut msg = if relays.is_empty() && allow_relay {
        format!(
            "No relay configured; direct candidates failed: {}",
            errors.join("; ")
        )
    } else {
        format!(
            "Cannot reach OwlPeer host {}: {}",
            dial.host_id,
            errors.join("; ")
        )
    };
    if !allow_relay && n_direct > 0 {
        msg.push_str(" (relay fallback is off)");
    }
    bail!("{msg}")
}
