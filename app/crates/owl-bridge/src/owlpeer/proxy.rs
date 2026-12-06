//! Proxy awareness for the relay WebSocket (ADR 0079 addendum).
//!
//! Networks that cannot reach the relay directly often can through the
//! user's configured proxy (the system proxy or a corporate proxy). The relay connection
//! honours, in order: `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` (with
//! `NO_PROXY`), then the WinINET per-user proxy (`Internet Settings`
//! `ProxyEnable` / `ProxyServer` / `ProxyOverride`). Only HTTP `CONNECT`
//! proxies are used; SOCKS-only and PAC (`AutoConfigURL`) setups are
//! reported, not guessed. Loopback targets never use a proxy.
//!
//! The proxy only ever sees a TLS stream to the relay (and the relay only
//! sees E2EE frames), so tunnelling changes reachability, not trust.

use anyhow::{Result, bail};
use std::sync::atomic::{AtomicBool, Ordering};

static USE_PROXY: AtomicBool = AtomicBool::new(true);

/// Settings switch `peerRelayUseSystemProxy` (default on).
pub fn set_enabled(on: bool) {
    USE_PROXY.store(on, Ordering::SeqCst);
}

pub fn enabled() -> bool {
    USE_PROXY.load(Ordering::SeqCst)
}

/// The WinINET per-user proxy (`HKCU\…\Internet Settings`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct SystemProxy {
    pub enabled: bool,
    pub server: String,
    pub bypass: String,
    pub pac_url: String,
}

/// An HTTP proxy to tunnel through.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ProxyEndpoint {
    pub host: String,
    pub port: u16,
    /// `Basic …` credentials from an env URL (`http://user:pass@host:port`).
    pub auth: Option<String>,
    /// Human-readable origin (`system proxy` / `HTTPS_PROXY`).
    pub source: String,
}

impl ProxyEndpoint {
    pub fn label(&self) -> String {
        format!("{}:{} ({})", self.host, self.port, self.source)
    }
}

/// `host[:port]` or `scheme://[user:pass@]host[:port][/]` → endpoint parts.
pub(crate) fn parse_proxy_addr(raw: &str) -> Option<(String, u16, Option<String>)> {
    let mut s = raw.trim();
    let mut default_port = 80;
    if let Some((scheme, rest)) = s.split_once("://") {
        match scheme.to_ascii_lowercase().as_str() {
            "http" => {}
            "https" => default_port = 443,
            // SOCKS cannot carry HTTP CONNECT.
            _ => return None,
        }
        s = rest;
    }
    let s = s.trim_end_matches('/');
    let (auth, hostport) = match s.rsplit_once('@') {
        Some((cred, hp)) => (Some(cred.to_string()), hp),
        None => (None, s),
    };
    let (host, port) = if let Some(rest) = hostport.strip_prefix('[') {
        let (h, tail) = rest.split_once(']')?;
        let port = match tail.strip_prefix(':') {
            Some(p) => p.parse().ok()?,
            None => default_port,
        };
        (h.to_string(), port)
    } else {
        match hostport.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), p.parse().ok()?),
            None => (hostport.to_string(), default_port),
        }
    };
    if host.is_empty() {
        return None;
    }
    let auth = auth.map(|c| {
        use base64::Engine as _;
        let c = crate::remote::percent_decode(&c);
        format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(c.as_bytes())
        )
    });
    Some((host, port, auth))
}

/// Picks the entry of a WinINET `ProxyServer` value for an `https`
/// (`tls`) or `http` target: `host:port` applies to every scheme,
/// `http=…;https=…;socks=…` is per scheme.
pub(crate) fn wininet_server_for(server: &str, tls: bool) -> Option<(String, u16)> {
    let server = server.trim();
    if server.is_empty() {
        return None;
    }
    if !server.contains('=') {
        let first = server.split([';', ' ']).find(|s| !s.is_empty())?;
        return parse_proxy_addr(first).map(|(h, p, _)| (h, p));
    }
    let want = if tls { "https" } else { "http" };
    server
        .split([';', ' '])
        .filter_map(|kv| kv.split_once('='))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case(want))
        .and_then(|(_, v)| parse_proxy_addr(v).map(|(h, p, _)| (h, p)))
}

fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_ascii_lowercase().chars().collect();
    let t: Vec<char> = text.to_ascii_lowercase().chars().collect();
    let (mut pi, mut ti, mut star, mut mark) = (0usize, 0usize, None, 0usize);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == '*')
}

/// WinINET `ProxyOverride` (`;`-separated, `*` wildcards, `<local>` =
/// dotless names).
pub(crate) fn wininet_bypassed(bypass: &str, host: &str) -> bool {
    bypass
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .any(|pat| {
            if pat.eq_ignore_ascii_case("<local>") {
                !host.contains('.') && !host.contains(':')
            } else {
                wildcard_match(pat, host)
            }
        })
}

/// curl-style `NO_PROXY`: `*`, `host`, `.domain` / `domain` (suffix match).
pub(crate) fn no_proxy_matches(no_proxy: &str, host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    no_proxy
        .split([',', ' '])
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .any(|e| {
            if e == "*" {
                return true;
            }
            let e = e.split(':').next().unwrap_or("").trim_start_matches("*.");
            let e = e.trim_start_matches('.');
            !e.is_empty() && (host == e || host.ends_with(&format!(".{e}")))
        })
}

fn is_loopback_host(host: &str) -> bool {
    let h = host.trim_matches(['[', ']']);
    h.eq_ignore_ascii_case("localhost")
        || h.parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

/// Decides the proxy for a relay `host` (`tls` = `wss`). Pure: the
/// environment and the WinINET settings are passed in.
pub(crate) fn decide(
    host: &str,
    tls: bool,
    env: &dyn Fn(&str) -> Option<String>,
    system: Option<&SystemProxy>,
) -> Option<ProxyEndpoint> {
    if is_loopback_host(host) {
        return None;
    }
    let get = |k: &str| {
        env(k)
            .or_else(|| env(&k.to_ascii_lowercase()))
            .filter(|v| !v.trim().is_empty())
    };
    if get("NO_PROXY").is_some_and(|np| no_proxy_matches(&np, host)) {
        return None;
    }
    let vars: &[&str] = if tls {
        &["HTTPS_PROXY", "ALL_PROXY"]
    } else {
        &["HTTP_PROXY", "ALL_PROXY"]
    };
    for var in vars {
        if let Some(v) = get(var) {
            // A SOCKS-only env proxy is skipped, not fatal.
            if let Some((h, p, auth)) = parse_proxy_addr(&v) {
                return Some(ProxyEndpoint {
                    host: h,
                    port: p,
                    auth,
                    source: (*var).to_string(),
                });
            }
        }
    }
    let sys = system?;
    if !sys.enabled || wininet_bypassed(&sys.bypass, host) {
        return None;
    }
    let (h, p) = wininet_server_for(&sys.server, tls)?;
    Some(ProxyEndpoint {
        host: h,
        port: p,
        auth: None,
        source: "system proxy".into(),
    })
}

/// The live decision for `host` (honours the settings switch).
pub(crate) fn for_target(host: &str, tls: bool) -> Option<ProxyEndpoint> {
    if !enabled() {
        return None;
    }
    let sys = read_system_proxy();
    decide(host, tls, &|k| std::env::var(k).ok(), sys.as_ref())
}

/// Status summary for the UI (`relayProxy`).
pub fn describe() -> serde_json::Value {
    let sys = read_system_proxy().unwrap_or_default();
    let env_set = ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
        .iter()
        .find_map(|k| std::env::var(k).ok().filter(|v| !v.trim().is_empty()));
    serde_json::json!({
        "enabled": enabled(),
        "system": sys.enabled.then_some(sys.server.clone()),
        "env": env_set,
        "pac": (!sys.pac_url.is_empty()).then_some(sys.pac_url),
    })
}

#[cfg(windows)]
#[allow(unsafe_code)]
pub(crate) fn read_system_proxy() -> Option<SystemProxy> {
    use windows::Win32::System::Registry::{
        HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ, RegGetValueW,
    };
    use windows_core::HSTRING;
    let key = HSTRING::from(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings");
    let dword = |name: &str| -> Option<u32> {
        let mut v = 0u32;
        let mut len = 4u32;
        let rc = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &key,
                &HSTRING::from(name),
                RRF_RT_REG_DWORD,
                None,
                Some(&mut v as *mut u32 as *mut _),
                Some(&mut len),
            )
        };
        rc.is_ok().then_some(v)
    };
    let string = |name: &str| -> String {
        let mut buf = vec![0u16; 2048];
        let mut len = (buf.len() * 2) as u32;
        let rc = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &key,
                &HSTRING::from(name),
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr() as *mut _),
                Some(&mut len),
            )
        };
        if rc.is_err() {
            return String::new();
        }
        let n = (len as usize / 2).min(buf.len());
        String::from_utf16_lossy(&buf[..n])
            .trim_end_matches('\0')
            .to_string()
    };
    Some(SystemProxy {
        enabled: dword("ProxyEnable").unwrap_or(0) != 0,
        server: string("ProxyServer"),
        bypass: string("ProxyOverride"),
        pac_url: string("AutoConfigURL"),
    })
}

#[cfg(not(windows))]
pub(crate) fn read_system_proxy() -> Option<SystemProxy> {
    None
}

/// `CONNECT host:port` request for an HTTP proxy.
pub(crate) fn connect_request(host: &str, port: u16, auth: Option<&str>) -> String {
    let authority = if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let mut req = format!(
        "CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\
         User-Agent: OwlCommander-owlpeer/{}\r\nProxy-Connection: Keep-Alive\r\n",
        env!("CARGO_PKG_VERSION")
    );
    if let Some(a) = auth {
        req.push_str(&format!("Proxy-Authorization: {a}\r\n"));
    }
    req.push_str("\r\n");
    req
}

/// Validates the proxy's reply head to a `CONNECT`.
pub(crate) fn check_connect_response(head: &str) -> Result<()> {
    let status = head.lines().next().unwrap_or("").trim();
    let code = status
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse::<u16>().ok())
        .unwrap_or(0);
    match code {
        200..=299 => Ok(()),
        407 => {
            bail!("proxy requires authentication (407); set HTTPS_PROXY=http://user:pass@host:port")
        }
        0 => bail!("proxy sent an invalid reply: {status:?}"),
        _ => bail!("proxy refused the tunnel: {status}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env_of<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |k| {
            pairs
                .iter()
                .find(|(n, _)| *n == k)
                .map(|(_, v)| v.to_string())
        }
    }

    fn sys(server: &str, bypass: &str) -> SystemProxy {
        SystemProxy {
            enabled: true,
            server: server.into(),
            bypass: bypass.into(),
            pac_url: String::new(),
        }
    }

    const RELAY: &str = "owl-relay.example.workers.dev";

    #[test]
    fn wininet_server_formats() {
        assert_eq!(
            wininet_server_for("127.0.0.1:7890", true),
            Some(("127.0.0.1".into(), 7890))
        );
        let per = "http=10.0.0.1:8080;https=10.0.0.2:8443;socks=10.0.0.3:1080";
        assert_eq!(
            wininet_server_for(per, true),
            Some(("10.0.0.2".into(), 8443))
        );
        assert_eq!(
            wininet_server_for(per, false),
            Some(("10.0.0.1".into(), 8080))
        );
        assert_eq!(wininet_server_for("socks=127.0.0.1:1080", true), None);
        assert_eq!(
            wininet_server_for("http://proxy.corp", true),
            Some(("proxy.corp".into(), 80))
        );
        assert_eq!(wininet_server_for("", true), None);
    }

    #[test]
    fn proxy_decision_table() {
        let none = env_of(&[]);
        // System proxy applies to the relay…
        let s = sys("127.0.0.1:7890", "localhost;127.*;10.*;<local>");
        let p = decide(RELAY, true, &none, Some(&s)).unwrap();
        assert_eq!((p.host.as_str(), p.port), ("127.0.0.1", 7890));
        assert_eq!(p.source, "system proxy");
        // …but never to loopback (the in-process test relay) or bypassed hosts.
        assert_eq!(decide("127.0.0.1", false, &none, Some(&s)), None);
        assert_eq!(decide("localhost", true, &none, Some(&s)), None);
        assert_eq!(decide("10.1.2.3", true, &none, Some(&s)), None);
        assert_eq!(decide("relayhost", true, &none, Some(&s)), None, "<local>");
        let wild = sys("p:1", "*.workers.dev");
        assert_eq!(decide(RELAY, true, &none, Some(&wild)), None);
        // Disabled system proxy, or none at all → direct.
        let mut off = s.clone();
        off.enabled = false;
        assert_eq!(decide(RELAY, true, &none, Some(&off)), None);
        assert_eq!(decide(RELAY, true, &none, None), None);
        // Env wins over the system proxy, with credentials.
        let env = env_of(&[("HTTPS_PROXY", "http://u%40x:p@corp:3128")]);
        let p = decide(RELAY, true, &env, Some(&s)).unwrap();
        assert_eq!((p.host.as_str(), p.port), ("corp", 3128));
        assert_eq!(p.source, "HTTPS_PROXY");
        assert_eq!(p.auth.as_deref(), Some("Basic dUB4OnA="));
        // Lower-case variants and ALL_PROXY.
        let env = env_of(&[("all_proxy", "http://ap:8000")]);
        assert_eq!(decide(RELAY, true, &env, None).unwrap().host, "ap");
        // NO_PROXY suffix / wildcard beats both.
        for np in [
            "workers.dev",
            ".workers.dev",
            "*",
            "x.org, owl-relay.example.workers.dev",
        ] {
            let pairs = [("HTTPS_PROXY", "http://corp:3128"), ("NO_PROXY", np)];
            let env = env_of(&pairs);
            assert_eq!(decide(RELAY, true, &env, Some(&s)), None, "{np}");
        }
        let env = env_of(&[("NO_PROXY", "pages.dev")]);
        assert!(decide(RELAY, true, &env, Some(&s)).is_some());
        // A SOCKS-only env proxy falls through to the system proxy.
        let env = env_of(&[("HTTPS_PROXY", "socks5://127.0.0.1:1080")]);
        assert_eq!(decide(RELAY, true, &env, Some(&s)).unwrap().port, 7890);
    }

    #[test]
    fn connect_request_framing_and_reply() {
        let req = connect_request(RELAY, 443, None);
        assert_eq!(
            req,
            format!(
                "CONNECT {RELAY}:443 HTTP/1.1\r\nHost: {RELAY}:443\r\nUser-Agent: OwlCommander-owlpeer/{}\r\nProxy-Connection: Keep-Alive\r\n\r\n",
                env!("CARGO_PKG_VERSION")
            )
        );
        assert!(connect_request("::1", 443, None).starts_with("CONNECT [::1]:443 HTTP/1.1\r\n"));
        assert!(
            connect_request("h", 1, Some("Basic eA=="))
                .contains("\r\nProxy-Authorization: Basic eA==\r\n\r\n")
        );
        assert!(check_connect_response("HTTP/1.1 200 Connection established\r\n\r\n").is_ok());
        assert!(check_connect_response("HTTP/1.0 200 OK\r\n\r\n").is_ok());
        let e = check_connect_response("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
        assert!(format!("{:#}", e.unwrap_err()).contains("407"));
        assert!(check_connect_response("HTTP/1.1 502 Bad Gateway\r\n\r\n").is_err());
        assert!(check_connect_response("garbage").is_err());
    }

    #[test]
    fn bypass_and_no_proxy_patterns() {
        assert!(wininet_bypassed("192.168.*;<local>", "192.168.1.9"));
        assert!(wininet_bypassed("<local>", "nas"));
        assert!(!wininet_bypassed("<local>", "nas.lan"));
        assert!(!wininet_bypassed("", RELAY));
        assert!(wildcard_match("*.dev", "a.b.dev"));
        assert!(!wildcard_match("a?c", "abbc"));
        assert!(no_proxy_matches("example.com:443", "api.example.com"));
        assert!(!no_proxy_matches("ample.com", "example.com"));
    }
}
