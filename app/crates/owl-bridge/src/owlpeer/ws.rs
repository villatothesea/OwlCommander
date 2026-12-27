//! Minimal RFC 6455 WebSocket client (and test-only server half) used to talk
//! to the untrusted OwlPeer relay (`relay/owl-relay`, ADR 0079).
//!
//! The relay only ever sees opaque binary frames; everything sensitive is
//! sealed by the OwlPeer E2EE channel before it reaches this module.

use anyhow::{Context as _, Result, anyhow, bail};
use base64::Engine as _;
use ring::rand::{SecureRandom as _, SystemRandom};
use sha1::{Digest as _, Sha1};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt as _, AsyncWrite, AsyncWriteExt as _, BufReader};
use tokio::net::TcpStream;
use tokio::sync::mpsc;

const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
/// Largest single WebSocket message accepted (Cloudflare caps at 32 MiB).
pub(crate) const MAX_WS_MESSAGE: usize = 32 * 1024 * 1024;

pub(crate) type BoxRead = Box<dyn AsyncRead + Unpin + Send>;
pub(crate) type BoxWrite = Box<dyn AsyncWrite + Unpin + Send>;

/// `ws://` or `wss://` endpoint split into its parts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct WsUrl {
    pub tls: bool,
    pub host: String,
    pub port: u16,
    /// Base path without a trailing slash (`""` for the origin root).
    pub base_path: String,
}

impl WsUrl {
    /// Accepts `wss://h[:p][/base]`, `ws://…`, and `https://`/`http://` aliases.
    pub fn parse(raw: &str) -> Result<Self> {
        let raw = raw.trim();
        let (tls, rest) = if let Some(r) = raw.strip_prefix("wss://") {
            (true, r)
        } else if let Some(r) = raw.strip_prefix("https://") {
            (true, r)
        } else if let Some(r) = raw.strip_prefix("ws://") {
            (false, r)
        } else if let Some(r) = raw.strip_prefix("http://") {
            (false, r)
        } else {
            bail!("Relay URL must start with wss:// or ws://: {raw}");
        };
        let (authority, path) = match rest.find('/') {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, ""),
        };
        let default_port = if tls { 443 } else { 80 };
        let (host, port) = match authority.rsplit_once(':') {
            Some((h, p)) if !h.contains(':') => (
                h.to_string(),
                p.parse::<u16>()
                    .with_context(|| format!("Bad relay port in {raw}"))?,
            ),
            _ => (authority.to_string(), default_port),
        };
        if host.is_empty() {
            bail!("Relay URL has no host: {raw}");
        }
        let base_path = path
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .trim_end_matches('/')
            .to_string();
        Ok(Self {
            tls,
            host,
            port,
            base_path,
        })
    }

    pub fn canonical(&self) -> String {
        let default_port = if self.tls { 443 } else { 80 };
        let port = if self.port == default_port {
            String::new()
        } else {
            format!(":{}", self.port)
        };
        format!(
            "{}://{}{}{}",
            if self.tls { "wss" } else { "ws" },
            self.host,
            port,
            self.base_path
        )
    }
}

fn tls_config() -> Result<Arc<rustls::ClientConfig>> {
    static CONFIG: OnceLock<std::result::Result<Arc<rustls::ClientConfig>, String>> =
        OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let mut roots = rustls::RootCertStore::empty();
            let loaded = rustls_native_certs::load_native_certs();
            let (added, _ignored) = roots.add_parsable_certificates(loaded.certs);
            if added == 0 {
                return Err("No trusted root certificates found in the Windows store".into());
            }
            #[allow(deprecated)]
            let provider = Arc::new(rustls::crypto::ring::default_provider());
            let mut cfg = rustls::ClientConfig::builder_with_provider(provider)
                .with_safe_default_protocol_versions()
                .map_err(|e| e.to_string())?
                .with_root_certificates(roots)
                .with_no_client_auth();
            cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
            Ok(Arc::new(cfg))
        })
        .clone()
        .map_err(|e| anyhow!(e))
}

/// Where a relay connection attempt failed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    Dns,
    Tcp,
    Proxy,
    Tls,
    Upgrade,
}

impl Stage {
    pub fn as_str(self) -> &'static str {
        match self {
            Stage::Dns => "dns",
            Stage::Tcp => "tcp",
            Stage::Proxy => "proxy",
            Stage::Tls => "tls",
            Stage::Upgrade => "upgrade",
        }
    }
}

/// A failed relay connection, tagged with the stage that failed.
#[derive(Debug)]
pub struct RelayConnectError {
    pub stage: Stage,
    /// HTTP status when the relay (or something in front of it) answered.
    pub http_status: Option<u16>,
    /// Something answered, but not the OwlPeer relay (a web page, a
    /// redirect): typically the relay route is not deployed at this URL.
    pub not_relay: bool,
    /// Server advertised `X-Owl-Relay: owl-relayd-v2`.
    pub is_v2_relay: bool,
    pub msg: String,
}

impl std::fmt::Display for RelayConnectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.msg)
    }
}

impl std::error::Error for RelayConnectError {}

impl RelayConnectError {
    fn new(stage: Stage, msg: impl Into<String>) -> Self {
        Self {
            stage,
            http_status: None,
            not_relay: false,
            is_v2_relay: false,
            msg: msg.into(),
        }
    }

    /// The relay could not be reached from this network at all (as
    /// opposed to answering with a refusal such as `503 Host offline`).
    pub fn unreachable(&self) -> bool {
        self.http_status.is_none()
    }
}

/// Whether an error chain says "relay unreachable from this network".
pub fn is_unreachable(e: &anyhow::Error) -> bool {
    find_error(e).is_some_and(RelayConnectError::unreachable)
}

/// The [`RelayConnectError`] inside an error chain, if any.
pub fn find_error(e: &anyhow::Error) -> Option<&RelayConnectError> {
    e.chain()
        .find_map(|c| c.downcast_ref::<RelayConnectError>())
}

/// Message prefix for a relay whose operator never set `RELAY_TOKEN`.
pub const RELAY_NOT_CONFIGURED: &str = "Relay not configured by its operator";

impl RelayConnectError {
    /// The relay refused this PC's token (or its lack of one): `401`.
    pub fn auth_failed(&self) -> bool {
        self.http_status == Some(401)
    }

    /// A default-deny relay with no `RELAY_TOKEN` secret: `503`.
    pub fn relay_unconfigured(&self) -> bool {
        self.http_status == Some(503) && self.msg.starts_with(RELAY_NOT_CONFIGURED)
    }
}

/// A relay token is sent as `Authorization: Bearer <token>`: printable
/// ASCII without spaces, so it can never inject a header.
pub fn valid_relay_token(t: &str) -> bool {
    (1..=512).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_graphic())
}

fn auth_header(token: Option<&str>) -> String {
    match token {
        Some(t) if valid_relay_token(t) => format!("Authorization: Bearer {t}\r\n"),
        _ => String::new(),
    }
}

const DNS_TIMEOUT: Duration = Duration::from_secs(5);
const TCP_TIMEOUT: Duration = Duration::from_secs(7);
const TLS_TIMEOUT: Duration = Duration::from_secs(8);
const UPGRADE_TIMEOUT: Duration = Duration::from_secs(8);
/// One outbound frame must reach the kernel within this time.
const WRITE_TIMEOUT: Duration = Duration::from_secs(60);

/// 198.18.0.0/15 answers come from a TUN proxy's fake-IP DNS.
fn fake_ip_hint(ip: Option<std::net::IpAddr>) -> &'static str {
    match ip {
        Some(std::net::IpAddr::V4(v4))
            if v4.octets()[0] == 198 && matches!(v4.octets()[1], 18 | 19) =>
        {
            " (DNS returned a TUN-proxy fake IP; the proxy could not reach the relay)"
        }
        _ => "",
    }
}

/// A connected, upgraded relay WebSocket.
pub(crate) struct Connected {
    pub r: BufReader<BoxRead>,
    pub w: BoxWrite,
    /// `host:port (source)` of the HTTP proxy used, if any.
    pub via_proxy: Option<String>,
}

/// Opens TCP (directly, or through the system/env HTTP proxy with
/// `CONNECT`), TLS for `wss`, and performs the HTTP/1.1 upgrade for
/// `{base}{path_and_query}`. Every stage has its own timeout, so a dead
/// network can never hang the caller.
///
/// `token` is this PC's relay credential (sent as a bearer header, never in
/// the URL, so it stays out of relay and proxy access logs).
pub(crate) async fn connect_ex(
    url: &WsUrl,
    path_and_query: &str,
    token: Option<&str>,
) -> std::result::Result<Connected, RelayConnectError> {
    let proxy = super::proxy::for_target(&url.host, url.tls);
    connect_with_headers(url, path_and_query, proxy, token, &[]).await
}

pub(crate) async fn connect_ex_headers(
    url: &WsUrl,
    path_and_query: &str,
    token: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> std::result::Result<Connected, RelayConnectError> {
    let proxy = super::proxy::for_target(&url.host, url.tls);
    connect_with_headers(url, path_and_query, proxy, token, extra_headers).await
}

/// [`connect_ex`] with an explicit proxy decision.
#[cfg(test)]
pub(crate) async fn connect_with(
    url: &WsUrl,
    path_and_query: &str,
    proxy: Option<super::proxy::ProxyEndpoint>,
    token: Option<&str>,
) -> std::result::Result<Connected, RelayConnectError> {
    connect_with_headers(url, path_and_query, proxy, token, &[]).await
}

pub(crate) async fn connect_with_headers(
    url: &WsUrl,
    path_and_query: &str,
    proxy: Option<super::proxy::ProxyEndpoint>,
    token: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> std::result::Result<Connected, RelayConnectError> {
    let Stream {
        r,
        w,
        via_proxy,
        via,
    } = open_stream(url, proxy).await?;
    match tokio::time::timeout(
        UPGRADE_TIMEOUT,
        upgrade(r, w, url, path_and_query, token, extra_headers),
    )
    .await
    {
        Err(_) => Err(RelayConnectError::new(
            Stage::Upgrade,
            format!("WebSocket upgrade at {}{via} timed out", url.canonical()),
        )),
        Ok(Err(e)) => Err(match e.downcast::<RelayConnectError>() {
            Ok(rc) => rc,
            Err(e) => RelayConnectError::new(
                Stage::Upgrade,
                format!(
                    "WebSocket upgrade at {}{via} failed: {e:#}",
                    url.canonical()
                ),
            ),
        }),
        Ok(Ok((r, w))) => Ok(Connected { r, w, via_proxy }),
    }
}

/// A plain HTTP answer from a relay endpoint (`/status`, `/health`).
#[derive(Clone, Debug)]
pub(crate) struct HttpReply {
    pub status: u16,
    pub content_type: String,
    /// At most [`MAX_HTTP_BODY`] bytes, lossily decoded.
    pub body: String,
    pub via_proxy: Option<String>,
    pub is_v2_relay: bool,
}

const MAX_HTTP_BODY: usize = 64 * 1024;

/// `GET {base}{path_and_query}` over the same staged, proxy-aware path as
/// [`connect_ex`]. Any HTTP answer is `Ok` (the caller judges the status);
/// only a failure to get one is an error.
pub(crate) async fn http_get(
    url: &WsUrl,
    path_and_query: &str,
    token: Option<&str>,
) -> std::result::Result<HttpReply, RelayConnectError> {
    http_get_headers(url, path_and_query, token, &[]).await
}

pub(crate) async fn http_get_headers(
    url: &WsUrl,
    path_and_query: &str,
    token: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> std::result::Result<HttpReply, RelayConnectError> {
    let proxy = super::proxy::for_target(&url.host, url.tls);
    let Stream {
        r,
        w,
        via_proxy,
        via,
    } = open_stream(url, proxy).await?;
    match tokio::time::timeout(
        UPGRADE_TIMEOUT,
        plain_get(r, w, url, path_and_query, token, extra_headers),
    )
    .await
    {
        Err(_) => Err(RelayConnectError::new(
            Stage::Upgrade,
            format!(
                "HTTP GET {}{path_and_query}{via} timed out",
                url.canonical()
            ),
        )),
        Ok(Err(e)) => Err(RelayConnectError::new(
            Stage::Upgrade,
            format!(
                "HTTP GET {}{path_and_query}{via} failed: {e:#}",
                url.canonical()
            ),
        )),
        Ok(Ok((status, content_type, body, is_v2_relay))) => Ok(HttpReply {
            status,
            content_type,
            body,
            via_proxy,
            is_v2_relay,
        }),
    }
}

/// A connected (and, for `wss`, TLS-wrapped) byte stream to a relay.
struct Stream {
    r: BoxRead,
    w: BoxWrite,
    via_proxy: Option<String>,
    /// `" via proxy …"` for messages, or empty.
    via: String,
}

/// DNS → TCP (or proxy `CONNECT`) → TLS, each stage with its own timeout.
async fn open_stream(
    url: &WsUrl,
    proxy: Option<super::proxy::ProxyEndpoint>,
) -> std::result::Result<Stream, RelayConnectError> {
    let endpoint = format!("{}:{}", url.host, url.port);
    let mut resolved: Option<std::net::IpAddr> = None;
    let (tcp, via_proxy) = match &proxy {
        Some(p) => {
            let label = p.label();
            let mut s =
                tokio::time::timeout(TCP_TIMEOUT, TcpStream::connect((p.host.as_str(), p.port)))
                    .await
                    .map_err(|_| {
                        RelayConnectError::new(Stage::Proxy, format!("proxy {label} timed out"))
                    })?
                    .map_err(|e| {
                        RelayConnectError::new(
                            Stage::Proxy,
                            format!("cannot reach proxy {label}: {e}"),
                        )
                    })?;
            let tunnel = async {
                s.write_all(
                    super::proxy::connect_request(&url.host, url.port, p.auth.as_deref())
                        .as_bytes(),
                )
                .await?;
                s.flush().await?;
                let head = read_http_head(&mut s).await?;
                super::proxy::check_connect_response(&head)
            };
            match tokio::time::timeout(TCP_TIMEOUT, tunnel).await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => {
                    return Err(RelayConnectError::new(
                        Stage::Proxy,
                        format!("proxy {label} could not open a tunnel to {endpoint}: {e:#}"),
                    ));
                }
                Err(_) => {
                    return Err(RelayConnectError::new(
                        Stage::Proxy,
                        format!("proxy {label} did not open a tunnel to {endpoint} in time"),
                    ));
                }
            }
            (s, Some(label))
        }
        None => {
            let addrs: Vec<std::net::SocketAddr> = tokio::time::timeout(
                DNS_TIMEOUT,
                tokio::net::lookup_host((url.host.as_str(), url.port)),
            )
            .await
            .map_err(|_| {
                RelayConnectError::new(Stage::Dns, format!("DNS lookup for {} timed out", url.host))
            })?
            .map_err(|e| {
                RelayConnectError::new(
                    Stage::Dns,
                    format!("DNS lookup for {} failed: {e}", url.host),
                )
            })?
            .collect();
            let mut addrs = addrs;
            addrs.sort_by_key(|a| !a.is_ipv4());
            resolved = addrs.first().map(|a| a.ip());
            if addrs.is_empty() {
                return Err(RelayConnectError::new(
                    Stage::Dns,
                    format!("DNS lookup for {} returned no address", url.host),
                ));
            }
            let ip = addrs[0].ip();
            let s = tokio::time::timeout(TCP_TIMEOUT, TcpStream::connect(&addrs[..]))
                .await
                .map_err(|_| {
                    RelayConnectError::new(
                        Stage::Tcp,
                        format!(
                            "TCP connect to {endpoint} ({ip}) timed out{}",
                            fake_ip_hint(resolved)
                        ),
                    )
                })?
                .map_err(|e| {
                    RelayConnectError::new(
                        Stage::Tcp,
                        format!(
                            "TCP connect to {endpoint} ({ip}) failed: {e}{}",
                            fake_ip_hint(resolved)
                        ),
                    )
                })?;
            (s, None)
        }
    };
    let _ = tcp.set_nodelay(true);
    let via = via_proxy
        .as_deref()
        .map(|p| format!(" via proxy {p}"))
        .unwrap_or_default();
    let (r, w): (BoxRead, BoxWrite) = if url.tls {
        let cfg = tls_config().map_err(|e| RelayConnectError::new(Stage::Tls, format!("{e:#}")))?;
        let connector = tokio_rustls::TlsConnector::from(cfg);
        let name = rustls::pki_types::ServerName::try_from(url.host.clone()).map_err(|_| {
            RelayConnectError::new(Stage::Tls, format!("Invalid relay host name {}", url.host))
        })?;
        let tls = tokio::time::timeout(TLS_TIMEOUT, connector.connect(name, tcp))
            .await
            .map_err(|_| {
                RelayConnectError::new(
                    Stage::Tls,
                    format!(
                        "TLS handshake with {}{via} timed out{}",
                        url.host,
                        fake_ip_hint(resolved)
                    ),
                )
            })?
            .map_err(|e| {
                RelayConnectError::new(
                    Stage::Tls,
                    format!(
                        "TLS handshake with {}{via} failed: {e}{}",
                        url.host,
                        fake_ip_hint(resolved)
                    ),
                )
            })?;
        let (r, w) = tokio::io::split(tls);
        (Box::new(r), Box::new(w))
    } else {
        let (r, w) = tcp.into_split();
        (Box::new(r), Box::new(w))
    };
    Ok(Stream {
        r,
        w,
        via_proxy,
        via,
    })
}

/// "This URL answers, but it is not the OwlPeer relay."
pub(crate) fn not_a_relay(url: &str, code: u16, content_type: &str) -> String {
    let kind = if content_type.is_empty() {
        String::new()
    } else {
        format!(", {content_type}")
    };
    format!(
        "{url} answered HTTP {code}{kind}, not the OwlPeer relay (is the relay deployed at this URL?)"
    )
}

fn host_header(url: &WsUrl) -> String {
    let default_port = if url.tls { 443 } else { 80 };
    if url.port == default_port {
        url.host.clone()
    } else {
        format!("{}:{}", url.host, url.port)
    }
}

/// Header value (case-insensitive name) from an HTTP head.
fn header<'a>(head: &'a str, name: &str) -> Option<&'a str> {
    head.split("\r\n")
        .skip(1)
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case(name))
        .map(|(_, v)| v.trim())
}

fn status_code(head: &str) -> u16 {
    head.split_whitespace()
        .nth(1)
        .and_then(|c| c.parse::<u16>().ok())
        .unwrap_or(0)
}

fn format_extra_headers(extra_headers: &[(&str, &str)]) -> String {
    let mut out = String::new();
    for (k, v) in extra_headers {
        if !k.is_empty() && !v.is_empty() && !v.contains(['\r', '\n']) {
            out.push_str(k);
            out.push_str(": ");
            out.push_str(v);
            out.push_str("\r\n");
        }
    }
    out
}

async fn plain_get(
    mut r: BoxRead,
    mut w: BoxWrite,
    url: &WsUrl,
    path_and_query: &str,
    token: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> Result<(u16, String, String, bool)> {
    let req = format!(
        "GET {}{} HTTP/1.1\r\nHost: {}\r\nAccept: application/json\r\n\
         User-Agent: OwlCommander-owlpeer/{}\r\n{}{}Connection: close\r\n\r\n",
        url.base_path,
        path_and_query,
        host_header(url),
        env!("CARGO_PKG_VERSION"),
        auth_header(token),
        format_extra_headers(extra_headers),
    );
    w.write_all(req.as_bytes()).await?;
    w.flush().await?;
    let head = read_http_head(&mut r).await?;
    let status = status_code(&head);
    let content_type = header(&head, "content-type").unwrap_or("").to_string();
    let is_v2_relay =
        header(&head, "x-owl-relay").is_some_and(|v| v.trim().starts_with("owl-relayd-v2"));
    let chunked = header(&head, "transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    let raw = match header(&head, "content-length").and_then(|v| v.parse::<usize>().ok()) {
        Some(len) if !chunked => {
            let mut body = vec![0u8; len.min(MAX_HTTP_BODY)];
            r.read_exact(&mut body).await?;
            body
        }
        _ => {
            let mut body = Vec::new();
            (&mut r)
                .take(MAX_HTTP_BODY as u64 + 1024)
                .read_to_end(&mut body)
                .await?;
            if chunked { dechunk(&body) } else { body }
        }
    };
    Ok((
        status,
        content_type,
        String::from_utf8_lossy(&raw).into_owned(),
        is_v2_relay,
    ))
}

/// Decodes an HTTP/1.1 chunked body (trailers ignored; a truncated body
/// yields what arrived).
pub(crate) fn dechunk(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut rest = raw;
    while let Some(eol) = rest.windows(2).position(|w| w == b"\r\n") {
        let size_line = String::from_utf8_lossy(&rest[..eol]);
        let size_hex = size_line.split(';').next().unwrap_or("").trim();
        let Ok(size) = usize::from_str_radix(size_hex, 16) else {
            break;
        };
        rest = &rest[eol + 2..];
        if size == 0 {
            break;
        }
        let take = size.min(rest.len());
        out.extend_from_slice(&rest[..take]);
        if take < size || out.len() > MAX_HTTP_BODY {
            break;
        }
        rest = rest.get(size + 2..).unwrap_or(&[]);
    }
    out.truncate(MAX_HTTP_BODY);
    out
}

async fn upgrade(
    mut r: BoxRead,
    mut w: BoxWrite,
    url: &WsUrl,
    path_and_query: &str,
    token: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> Result<(BufReader<BoxRead>, BoxWrite)> {
    let mut key_bytes = [0u8; 16];
    SystemRandom::new()
        .fill(&mut key_bytes)
        .map_err(|_| anyhow!("RNG failure"))?;
    let key = base64::engine::general_purpose::STANDARD.encode(key_bytes);
    let host_header = host_header(url);
    let req = format!(
        "GET {}{} HTTP/1.1\r\nHost: {}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
         Sec-WebSocket-Key: {}\r\nSec-WebSocket-Version: 13\r\n\
         User-Agent: OwlCommander-owlpeer/{}\r\n{}{}\r\n",
        url.base_path,
        path_and_query,
        host_header,
        key,
        env!("CARGO_PKG_VERSION"),
        auth_header(token),
        format_extra_headers(extra_headers),
    );
    w.write_all(req.as_bytes()).await?;
    w.flush().await?;
    let head = read_http_head(&mut r).await?;
    let mut lines = head.split("\r\n");
    let status_line = lines.next().unwrap_or_default().to_string();
    let code = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse::<u16>().ok())
        .unwrap_or(0);
    let mut accept = None;
    let mut content_length = 0usize;
    let mut is_v2_relay = false;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let k = k.trim().to_ascii_lowercase();
            if k == "sec-websocket-accept" {
                accept = Some(v.trim().to_string());
            } else if k == "content-length" {
                content_length = v.trim().parse().unwrap_or(0);
            } else if k == "x-owl-relay" && v.trim().starts_with("owl-relayd-v2") {
                is_v2_relay = true;
            }
        }
    }
    if code != 101 {
        let content_type = header(&head, "content-type").unwrap_or("");
        // A web page (or a success/redirect) instead of the relay's plain
        // refusal: the URL is not the relay, e.g. not deployed yet.
        if (200..400).contains(&code) || content_type.contains("html") {
            return Err(RelayConnectError {
                stage: Stage::Upgrade,
                http_status: Some(code),
                not_relay: true,
                is_v2_relay,
                msg: not_a_relay(&url.canonical(), code, content_type),
            }
            .into());
        }
        let mut body = vec![0u8; content_length.min(512)];
        let _ = tokio::time::timeout(Duration::from_secs(2), r.read_exact(&mut body)).await;
        let body = String::from_utf8_lossy(&body).trim().to_string();
        let sent_auth = token.is_some()
            || extra_headers
                .iter()
                .any(|(k, _)| k.eq_ignore_ascii_case("x-owl-auth"));
        let msg = match code {
            401 if sent_auth => "Relay rejected this PC's relay token (HTTP 401)".to_string(),
            401 => {
                "Relay requires a token (HTTP 401): add this relay's token on this PC".to_string()
            }
            503 if body.to_ascii_lowercase().contains("not configured") => format!(
                "{RELAY_NOT_CONFIGURED} (HTTP 503: no RELAY_TOKEN secret is set on the relay)"
            ),
            _ => format!(
                "Relay refused the WebSocket ({code}){}",
                if body.is_empty() {
                    String::new()
                } else {
                    format!(": {body}")
                }
            ),
        };
        return Err(RelayConnectError {
            stage: Stage::Upgrade,
            http_status: (code != 0).then_some(code),
            not_relay: false,
            is_v2_relay,
            msg,
        }
        .into());
    }
    if accept.as_deref() != Some(accept_key(&key).as_str()) {
        bail!("Relay returned a bad Sec-WebSocket-Accept");
    }
    Ok((BufReader::new(r), w))
}

pub(crate) fn accept_key(key: &str) -> String {
    let mut h = Sha1::new();
    h.update(key.as_bytes());
    h.update(WS_GUID.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(h.finalize())
}

/// Reads an HTTP head byte-by-byte (no over-read past `\r\n\r\n`).
pub(crate) async fn read_http_head<R: AsyncRead + Unpin + ?Sized>(r: &mut R) -> Result<String> {
    let mut buf = Vec::with_capacity(512);
    let mut b = [0u8; 1];
    while !buf.ends_with(b"\r\n\r\n") {
        if buf.len() > 16 * 1024 {
            bail!("HTTP header too large");
        }
        let n = r.read(&mut b).await?;
        if n == 0 {
            bail!("Connection closed during WebSocket upgrade");
        }
        buf.push(b[0]);
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

// ---------------------------------------------------------------------------
// Framing
// ---------------------------------------------------------------------------

pub(crate) const OP_CONT: u8 = 0x0;
pub(crate) const OP_TEXT: u8 = 0x1;
pub(crate) const OP_BINARY: u8 = 0x2;
pub(crate) const OP_CLOSE: u8 = 0x8;
pub(crate) const OP_PING: u8 = 0x9;
pub(crate) const OP_PONG: u8 = 0xA;

/// One raw frame: `(fin, opcode, unmasked payload)`.
pub(crate) async fn read_frame<R: AsyncRead + Unpin>(r: &mut R) -> Result<(bool, u8, Vec<u8>)> {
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
    if len as usize > MAX_WS_MESSAGE {
        bail!("WebSocket frame too large ({len} bytes)");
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

/// Encodes one final frame. Clients must mask (RFC 6455 §5.3).
pub(crate) fn encode_frame(opcode: u8, payload: &[u8], mask: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(payload.len() + 14);
    out.push(0x80 | opcode);
    let mbit = if mask { 0x80 } else { 0 };
    let len = payload.len();
    if len < 126 {
        out.push(mbit | len as u8);
    } else if len <= 0xFFFF {
        out.push(mbit | 126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(mbit | 127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
    if mask {
        let mut key = [0u8; 4];
        let _ = SystemRandom::new().fill(&mut key);
        out.extend_from_slice(&key);
        out.extend(payload.iter().enumerate().map(|(i, b)| b ^ key[i % 4]));
    } else {
        out.extend_from_slice(payload);
    }
    out
}

/// A complete inbound message.
#[derive(Debug)]
pub(crate) enum WsIn {
    Text(String),
    Binary(Vec<u8>),
}

/// Outbound message for the writer task.
#[derive(Debug)]
pub(crate) enum WsOut {
    Text(String),
    Binary(Vec<u8>),
    Pong(Vec<u8>),
    Close,
}

/// A running WebSocket: inbound messages on `rx` (closed when the socket
/// ends), outbound through `tx`. Dropping both ends stops the tasks.
pub(crate) struct WsConn {
    pub tx: mpsc::Sender<WsOut>,
    pub rx: mpsc::Receiver<WsIn>,
    pub guards: Vec<super::AbortOnDrop>,
}

/// Spawns reader + writer tasks over an upgraded stream. `mask` is true on
/// the client side.
pub(crate) fn spawn<R, W>(mut r: R, mut w: W, mask: bool) -> WsConn
where
    R: AsyncRead + Unpin + Send + 'static,
    W: AsyncWrite + Unpin + Send + 'static,
{
    let (out_tx, mut out_rx) = mpsc::channel::<WsOut>(64);
    let (in_tx, in_rx) = mpsc::channel::<WsIn>(64);
    // Not aborted on drop: drains queued messages (a final `Close`, a
    // handshake reject) and ends once every sender is gone.
    tokio::spawn(async move {
        while let Some(msg) = out_rx.recv().await {
            let (op, data, close) = match msg {
                WsOut::Text(s) => (OP_TEXT, s.into_bytes(), false),
                WsOut::Binary(b) => (OP_BINARY, b, false),
                WsOut::Pong(b) => (OP_PONG, b, false),
                WsOut::Close => (OP_CLOSE, 1000u16.to_be_bytes().to_vec(), true),
            };
            // A dead peer must not pin this task (and the socket) forever.
            let frame = encode_frame(op, &data, mask);
            let wrote = tokio::time::timeout(WRITE_TIMEOUT, async {
                w.write_all(&frame).await?;
                w.flush().await
            })
            .await;
            if !matches!(wrote, Ok(Ok(()))) {
                break;
            }
            if close {
                break;
            }
        }
        let _ = w.shutdown().await;
    });
    let pong_tx = out_tx.clone();
    let reader = tokio::spawn(async move {
        let mut partial: Option<(u8, Vec<u8>)> = None;
        loop {
            let Ok((fin, op, payload)) = read_frame(&mut r).await else {
                break;
            };
            let (op, data) = match op {
                OP_PING => {
                    let _ = pong_tx.send(WsOut::Pong(payload)).await;
                    continue;
                }
                OP_PONG => continue,
                OP_CLOSE => {
                    let _ = pong_tx.send(WsOut::Close).await;
                    break;
                }
                OP_CONT => {
                    let Some((first_op, mut buf)) = partial.take() else {
                        break;
                    };
                    buf.extend_from_slice(&payload);
                    if buf.len() > MAX_WS_MESSAGE {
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
            let msg = if op == OP_TEXT {
                WsIn::Text(String::from_utf8_lossy(&data).into_owned())
            } else {
                WsIn::Binary(data)
            };
            if in_tx.send(msg).await.is_err() {
                break;
            }
        }
    });
    WsConn {
        tx: out_tx,
        rx: in_rx,
        guards: vec![super::AbortOnDrop(reader)],
    }
}

/// Server half of the upgrade (in-process test relay): request target and
/// `Sec-WebSocket-Key`.
#[cfg(test)]
pub(crate) async fn read_upgrade_request<R: AsyncRead + Unpin>(
    r: &mut R,
) -> Result<(String, String)> {
    let head = read_http_head(r).await?;
    let mut lines = head.split("\r\n");
    let target = lines
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .unwrap_or("/")
        .to_string();
    let key = lines
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case("sec-websocket-key"))
        .map(|(_, v)| v.trim().to_string())
        .context("Missing Sec-WebSocket-Key")?;
    Ok((target, key))
}

#[cfg(test)]
pub(crate) async fn write_upgrade_accept<W: AsyncWrite + Unpin>(
    w: &mut W,
    key: &str,
) -> Result<()> {
    let resp = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
         Sec-WebSocket-Accept: {}\r\n\r\n",
        accept_key(key)
    );
    w.write_all(resp.as_bytes()).await?;
    w.flush().await?;
    Ok(())
}

/// Writes a plain HTTP error (test relay refusing an upgrade).
#[cfg(test)]
pub(crate) async fn reject_upgrade<W: AsyncWrite + Unpin>(
    w: &mut W,
    code: u16,
    body: &str,
) -> Result<()> {
    let resp = format!(
        "HTTP/1.1 {code} Refused\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    w.write_all(resp.as_bytes()).await?;
    w.flush().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_reply_helpers_parse_heads_and_chunked_bodies() {
        let head = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\
                    transfer-encoding: chunked\r\n\r\n";
        assert_eq!(status_code(head), 200);
        assert_eq!(header(head, "content-type"), Some("application/json"));
        assert_eq!(header(head, "Transfer-Encoding"), Some("chunked"));
        assert_eq!(header(head, "content-length"), None);
        assert_eq!(status_code("garbage"), 0);
        assert_eq!(
            dechunk(b"7\r\n{\"ok\":t\r\n6;ext=1\r\nrue,1}\r\n0\r\n\r\n"),
            b"{\"ok\":true,1}"
        );
        // Truncated or malformed input keeps what arrived, never panics.
        assert_eq!(dechunk(b"a\r\nabc"), b"abc");
        assert_eq!(dechunk(b"zz\r\nabc"), b"");
        assert_eq!(dechunk(b""), b"");
    }

    #[test]
    fn ws_urls_parse_and_canonicalize() {
        let u = WsUrl::parse("wss://owl-relay.example.workers.dev/").unwrap();
        assert!(u.tls);
        assert_eq!(u.port, 443);
        assert_eq!(u.base_path, "");
        assert_eq!(u.canonical(), "wss://owl-relay.example.workers.dev");
        let u = WsUrl::parse("https://r.example:8443/base/").unwrap();
        assert_eq!((u.tls, u.port, u.base_path.as_str()), (true, 8443, "/base"));
        let u = WsUrl::parse("ws://127.0.0.1:9000").unwrap();
        assert_eq!(u.canonical(), "ws://127.0.0.1:9000");
        assert!(WsUrl::parse("ftp://x").is_err());
    }

    #[test]
    fn accept_key_matches_rfc6455_example() {
        assert_eq!(
            accept_key("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
    }

    #[test]
    fn frames_round_trip_masked_and_unmasked_at_every_length_class() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        for len in [0usize, 125, 126, 65535, 65536, 300_000] {
            for mask in [false, true] {
                let payload: Vec<u8> = (0..len).map(|i| (i % 251) as u8).collect();
                let bytes = encode_frame(OP_BINARY, &payload, mask);
                let (fin, op, back) = rt
                    .block_on(async { read_frame(&mut bytes.as_slice()).await })
                    .unwrap();
                assert!(fin);
                assert_eq!(op, OP_BINARY);
                assert_eq!(back, payload);
            }
        }
    }
}
