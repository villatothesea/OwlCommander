use anyhow::{Result, bail};
use owl_relayd::{RelayConfig, spawn_relay_server};
use std::path::PathBuf;

fn parse_args(args: &[String]) -> Result<RelayConfig> {
    let mut cfg = RelayConfig {
        listen: std::env::var("OWL_RELAY_LISTEN").unwrap_or_else(|_| "0.0.0.0:19430".into()),
        udp_stun: std::env::var("OWL_RELAY_UDP_STUN")
            .ok()
            .filter(|s| !s.trim().is_empty()),
        secret: std::env::var("OWL_RELAY_SECRET")
            .ok()
            .filter(|s| !s.trim().is_empty()),
        allow_unauthenticated: std::env::var("OWL_RELAY_ALLOW_OPEN").ok().as_deref() == Some("1"),
        tls_cert: std::env::var("OWL_RELAY_TLS_CERT").ok().map(PathBuf::from),
        tls_key: std::env::var("OWL_RELAY_TLS_KEY").ok().map(PathBuf::from),
        ..Default::default()
    };

    for a in args {
        if let Some(v) = a.strip_prefix("--listen=") {
            cfg.listen = v.to_string();
        } else if let Some(v) = a.strip_prefix("--udp-stun=") {
            cfg.udp_stun = (!v.trim().is_empty() && v != "off").then(|| v.to_string());
        } else if let Some(v) = a.strip_prefix("--secret=") {
            cfg.secret = Some(v.to_string());
        } else if let Some(v) = a.strip_prefix("--tls-cert=") {
            cfg.tls_cert = Some(PathBuf::from(v));
        } else if let Some(v) = a.strip_prefix("--tls-key=") {
            cfg.tls_key = Some(PathBuf::from(v));
        } else if a == "--allow-unauthenticated" {
            cfg.allow_unauthenticated = true;
        } else if a == "--help" || a == "-h" {
            println!(
                "owl-relayd — Zero-Knowledge Blind E2EE Relay for OwlPeer v2\n\
                 Options:\n\
                   --listen=0.0.0.0:19430      TCP/WebSocket bind address (env: OWL_RELAY_LISTEN)\n\
                   --udp-stun=0.0.0.0:19429    Optional UDP STUN echo socket (env: OWL_RELAY_UDP_STUN)\n\
                   --secret=<secret>           Shared admission secret (env: OWL_RELAY_SECRET)\n\
                   --tls-cert=<pem>            TLS 1.3 certificate PEM (env: OWL_RELAY_TLS_CERT)\n\
                   --tls-key=<pem>             TLS 1.3 private key PEM (env: OWL_RELAY_TLS_KEY)\n\
                   --allow-unauthenticated     Allow open relay (isolated LAN/testing only)"
            );
            std::process::exit(0);
        } else {
            bail!("Unknown owl-relayd argument: {a}");
        }
    }
    Ok(cfg)
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cfg = parse_args(&args)?;
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .thread_name("owl-relayd")
        .build()?;
    rt.block_on(async move {
        let handle = spawn_relay_server(cfg.clone()).await?;
        println!(
            "owl-relayd listening on {} (tls={}, zero-knowledge=true, auth={})",
            handle.addr,
            handle.tls,
            if cfg.secret.is_some() {
                "hmac-sha256/bearer"
            } else if cfg.allow_unauthenticated {
                "open"
            } else {
                "unconfigured (set OWL_RELAY_SECRET)"
            }
        );
        if let Some(stun) = handle.udp_stun_addr {
            println!("owl-relayd UDP STUN echo listening on {stun}");
        }
        std::future::pending::<()>().await;
        #[allow(unreachable_code)]
        Ok(())
    })
}
