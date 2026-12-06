//! Headless OwlPeer client: `owl-bridge.exe --peer <command> …`.
//!
//! Scripted pairing and transfers without the GUI (testers, CI). Every
//! command prints one JSON document on stdout; failures exit non-zero with
//! the error on stderr. Relay tokens come from `--relay-token=` or the
//! `OWLPEER_RELAY_TOKEN` environment variable and are never printed.

use super::{PeerNode, ws};
use anyhow::{Context as _, Result, bail};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

pub const USAGE: &str = "\
owl-bridge.exe --peer <command> [options]

Commands:
  pair <owlpeer://offer?...>        pair with a host (single-use offer)
  hosts                             list paired hosts
  connect <hostId>                  connect and report direct/relay + address
  ls <hostId> [/path]               list a folder on the host
  put <hostId> <local file> </remote path>
  get <hostId> </remote path> <local file>   (SHA-256 verified)
  mkdir <hostId> </remote path>
  rm <hostId> </remote path>        delete one file or empty folder
  probe                             DNS/TCP/TLS/WebSocket check of --relay URLs
  unpair <hostId>

Options:
  --config-dir=DIR     identity + paired hosts (default: the app data dir)
  --relay=URL[,URL]    relays this PC may use (none is built in); repeatable
  --relay-token=TOKEN  this PC's token for those relays and for the relays a
                       host offers (or env OWLPEER_RELAY_TOKEN)
  --relay-only         skip direct candidates (test the relay path)
  --direct-only        never use a relay
  --no-proxy           do not use the system / env HTTP proxy for relays";

/// Parsed `--peer` command line.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct PeerCliArgs {
    /// Command and its positional arguments.
    pub command: Vec<String>,
    pub config_dir: Option<PathBuf>,
    pub relays: Vec<String>,
    pub relay_token: Option<String>,
    pub relay_only: bool,
    pub direct_only: bool,
    pub no_proxy: bool,
}

pub fn parse_args(args: &[String]) -> Result<PeerCliArgs> {
    let mut out = PeerCliArgs {
        relay_token: std::env::var("OWLPEER_RELAY_TOKEN")
            .ok()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty()),
        ..PeerCliArgs::default()
    };
    for a in args {
        if a == "--peer" {
            continue;
        } else if a == "--relay-only" {
            out.relay_only = true;
        } else if a == "--direct-only" {
            out.direct_only = true;
        } else if a == "--no-proxy" {
            out.no_proxy = true;
        } else if let Some(v) = a.strip_prefix("--config-dir=") {
            out.config_dir = Some(PathBuf::from(v));
        } else if let Some(v) = a.strip_prefix("--relay=") {
            for r in v.split(',').map(str::trim).filter(|r| !r.is_empty()) {
                ws::WsUrl::parse(r)?;
                out.relays.push(r.to_string());
            }
        } else if let Some(v) = a.strip_prefix("--relay-token=") {
            if !ws::valid_relay_token(v.trim()) {
                bail!("--relay-token must be 1-512 printable characters without spaces");
            }
            out.relay_token = Some(v.trim().to_string());
        } else if a.starts_with("--") {
            bail!("Unknown --peer option: {a}\n\n{USAGE}");
        } else {
            out.command.push(a.clone());
        }
    }
    if out.relay_only && out.direct_only {
        bail!("--relay-only and --direct-only exclude each other");
    }
    let Some(cmd) = out.command.first() else {
        bail!("{USAGE}");
    };
    let n = out.command.len() - 1;
    let ok = match cmd.as_str() {
        "hosts" | "probe" => n == 0,
        "pair" | "connect" | "unpair" => n == 1,
        "ls" => (1..=2).contains(&n),
        "mkdir" | "rm" => n == 2,
        "put" | "get" => n == 3,
        other => bail!("Unknown --peer command: {other}\n\n{USAGE}"),
    };
    if !ok {
        bail!("Wrong number of arguments for `{cmd}`\n\n{USAGE}");
    }
    Ok(out)
}

/// Runs one `--peer` command and returns its JSON result.
pub fn run(args: &[String]) -> Result<Value> {
    let a = parse_args(args)?;
    if a.no_proxy {
        super::proxy::set_enabled(false);
    }
    let node = match &a.config_dir {
        Some(dir) => PeerNode::open(dir)?,
        None => PeerNode::global()?,
    };
    node.set_client_relays(&a.relays);
    node.set_allow_relay(!a.direct_only);
    node.set_relay_only(a.relay_only);
    give_token(&node, &a, &a.relays)?;
    let arg = |i: usize| a.command[i].as_str();
    let host_relays = |host_id: &str| -> Result<()> {
        if let Some(p) = node.paired.get(host_id) {
            give_token(&node, &a, &p.relay_list())?;
        }
        Ok(())
    };
    let ms = |t0: Instant| t0.elapsed().as_millis() as u64;
    Ok(match arg(0) {
        "pair" => {
            let offer = super::Offer::parse(arg(1))?;
            give_token(&node, &a, &offer.relays)?;
            let t0 = Instant::now();
            let mut v = node.pair(arg(1))?;
            v["ms"] = json!(ms(t0));
            v
        }
        "hosts" => node.paired_list(),
        "connect" => {
            host_relays(arg(1))?;
            let t0 = Instant::now();
            let mut v = node.connect(arg(1))?;
            v["ms"] = json!(ms(t0));
            v
        }
        "ls" => {
            host_relays(arg(1))?;
            let path = a.command.get(2).map(String::as_str).unwrap_or("/");
            let items = node.list(arg(1), path)?;
            json!({
                "path": path,
                "items": items.iter().map(|i| json!({
                    "name": i.name,
                    "isDir": i.is_dir,
                    "size": i.size,
                    "modified": i.modified,
                })).collect::<Vec<_>>(),
            })
        }
        "put" => {
            host_relays(arg(1))?;
            let conn = node.connect(arg(1))?;
            let t0 = Instant::now();
            let bytes = node.upload(arg(1), Path::new(arg(2)), arg(3), None)?;
            transfer_json(conn, bytes, ms(t0))
        }
        "get" => {
            host_relays(arg(1))?;
            let conn = node.connect(arg(1))?;
            let t0 = Instant::now();
            let bytes = node.download(arg(1), arg(2), Path::new(arg(3)), None, true)?;
            transfer_json(conn, bytes, ms(t0))
        }
        "mkdir" => {
            host_relays(arg(1))?;
            node.mkdir(arg(1), arg(2))?;
            json!({ "created": arg(2) })
        }
        "rm" => {
            host_relays(arg(1))?;
            node.delete(arg(1), arg(2), false)?;
            json!({ "deleted": arg(2) })
        }
        "probe" => {
            if a.relays.is_empty() {
                bail!("probe needs --relay=URL (no relay is built in)");
            }
            json!({ "results": node.probe_relays(&super::canonical_relays(&a.relays)) })
        }
        "unpair" => json!({ "removed": node.remove(arg(1))? }),
        other => bail!("Unknown --peer command: {other}"),
    })
}

fn give_token(node: &Arc<PeerNode>, a: &PeerCliArgs, urls: &[String]) -> Result<()> {
    if let Some(t) = a.relay_token.as_deref() {
        for u in urls {
            node.set_relay_token(u, Some(t))
                .with_context(|| format!("relay {u}"))?;
        }
    }
    Ok(())
}

fn transfer_json(conn: Value, bytes: u64, ms: u64) -> Value {
    let mbps = if ms == 0 {
        0.0
    } else {
        (bytes as f64 / 1_048_576.0) / (ms as f64 / 1000.0)
    };
    json!({
        "bytes": bytes,
        "ms": ms,
        "MiBps": (mbps * 100.0).round() / 100.0,
        "status": conn["status"],
        "via": conn["via"],
    })
}
