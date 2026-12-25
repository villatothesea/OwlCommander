//! End-to-end OwlPeer tests: real sockets, real crypto, temp config dirs.

use super::ws::{self, WsIn, WsOut};
use super::*;
use std::sync::atomic::AtomicUsize;

/// Scratch dir under `%TEMP%\owlpeer-tests\`. Helpers keep their stores
/// open for the whole test, so instead of per-test cleanup the first call of
/// each run removes run folders older than an hour (earlier runs).
fn temp(tag: &str) -> PathBuf {
    static N: AtomicUsize = AtomicUsize::new(0);
    static SWEPT: std::sync::Once = std::sync::Once::new();
    let parent = std::env::temp_dir().join("owlpeer-tests");
    SWEPT.call_once(|| {
        let stale = |e: &fs::DirEntry| {
            e.metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age > Duration::from_secs(3600))
        };
        for e in fs::read_dir(&parent).into_iter().flatten().flatten() {
            if stale(&e) {
                let _ = fs::remove_dir_all(e.path());
            }
        }
    });
    let d = parent.join(format!(
        "{}-{tag}-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst),
        now_nanos()
    ));
    fs::create_dir_all(&d).unwrap();
    d
}

fn pattern(len: usize, seed: u8) -> Vec<u8> {
    (0..len)
        .map(|i| ((i as u32).wrapping_mul(2_654_435_761) >> 13) as u8 ^ seed)
        .collect()
}

/// Host on loopback with a share root; returns (node, share dir, offer uri).
fn loopback_host(relay: Option<String>, direct: bool) -> (Arc<PeerNode>, PathBuf, String) {
    let node = PeerNode::open(&temp("host-cfg")).unwrap();
    let share = temp("share");
    node.host_start(HostConfig {
        port: 0,
        relays: relay.into_iter().collect(),
        share_root: Some(share.clone()),
        advertise: Some(if direct {
            vec!["127.0.0.1:0".into()]
        } else {
            vec![]
        }),
        loopback_only: true,
    })
    .unwrap();
    let uri = node.host_offer(Some("Test Host")).unwrap().to_uri();
    (node, share, uri)
}

fn client(relay_allowed: bool) -> Arc<PeerNode> {
    let c = PeerNode::open(&temp("client-cfg")).unwrap();
    c.set_allow_relay(relay_allowed);
    c
}

/// The secret every in-process test relay requires (`Authorization: Bearer`).
const TEST_RELAY_TOKEN: &str = "test-relay-token_0123";
/// A relay URL used only as offer data (never dialled).
const EXAMPLE_RELAY: &str = "wss://relay.example.net/owl";

/// Gives `node` this PC's token for each relay URL.
fn give_tokens(node: &PeerNode, urls: &[&str]) {
    for u in urls {
        node.set_relay_token(u, Some(TEST_RELAY_TOKEN)).unwrap();
    }
}

#[test]
fn offer_uri_round_trips_and_rejects_forgery() {
    let id = Identity::generate().unwrap();
    let offer = Offer {
        host_id: id.host_id().into(),
        pub_key: *id.public_key(),
        direct: vec!["192.168.1.5:19427".into(), "100.64.0.2:19427".into()],
        relays: vec![EXAMPLE_RELAY.into()],
        token: "tok-_123".into(),
        short_code: String::new(),
        name: "Studio PC & Co".into(),
    };
    let uri = offer.to_uri();
    assert!(uri.starts_with("owlpeer://offer?v=1&id=owl_"));
    assert!(uri.contains("relay=wss%3A%2F%2Frelay.example.net%2Fowl"));
    assert_eq!(Offer::parse(&uri).unwrap(), offer);
    // A host id that does not match the key is refused.
    let other = Identity::generate().unwrap();
    let forged = uri.replace(id.host_id(), other.host_id());
    assert!(Offer::parse(&forged).is_err());
    assert!(Offer::parse("owlpeer://owl_x/").is_err());
    assert!(Offer::parse(&uri.replace("token=tok-_123", "token=")).is_err());
    assert!(Offer::parse(&uri.replace("192.168.1.5%3A19427", "nope")).is_err());
}

#[test]
fn host_args_and_settings_map_to_config() {
    let args: Vec<String> = [
        "--host",
        "--port=20000",
        "--relay=ws://127.0.0.1:9",
        "--share-root=D:\\Share",
        "--relay-token=abc_123-XYZ",
        "--print-offer",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let a = parse_host_args(&args).unwrap();
    assert!(a.print_offer);
    assert_eq!(a.cfg.port, 20000);
    assert_eq!(a.cfg.relays, vec!["ws://127.0.0.1:9".to_string()]);
    assert_eq!(a.cfg.share_root, Some(PathBuf::from("D:\\Share")));
    assert_eq!(a.relay_token.as_deref(), Some("abc_123-XYZ"));
    let a = parse_host_args(&["--host".into(), "--no-relay".into()]).unwrap();
    assert_eq!((a.cfg.port, a.cfg.relays.len()), (DEFAULT_PORT, 0));
    // No relay is built in: without --relay there is none.
    let a = parse_host_args(&["--host".into()]).unwrap();
    assert!(a.cfg.relays.is_empty());
    let a = parse_host_args(&["--relay=wss://a.example,wss://b.example/r".into()]).unwrap();
    assert_eq!(a.cfg.relays, vec!["wss://a.example", "wss://b.example/r"]);
    assert!(parse_host_args(&["--bogus".into()]).is_err());
    assert!(parse_host_args(&["--relay-token=has space".into()]).is_err());
    assert!(parse_host_args(&["--relay-token=".into()]).is_err());
    assert!(settings_host_config(&json!({})).is_none());
    let cfg = settings_host_config(&json!({ "peerHostAutoStart": true })).unwrap();
    assert!(cfg.relays.is_empty(), "{:?}", cfg.relays);
    // The legacy single `peerRelayUrl` (always the old default) is ignored.
    let cfg = settings_host_config(&json!({
        "peerHostAutoStart": true,
        "peerRelayUrl": "wss://legacy.example",
    }))
    .unwrap();
    assert!(cfg.relays.is_empty(), "{:?}", cfg.relays);
    // Configured relays, in order, with tokens only from `peerRelays`.
    let settings = json!({
        "peerRelays": [
            { "url": "wss://mine.example/relay/", "token": "t1" },
            { "url": "wss://two.example" },
            { "url": "wss://bad.example", "token": "bad token" },
            "wss://plain.example",
        ],
        "peerRelayUrls": ["wss://two.example", "wss://three.example"],
        "peerRelayUrl": "wss://custom.example",
    });
    let e = |url: &str, token: Option<&str>| RelayEntry {
        url: url.into(),
        token: token.map(str::to_string),
    };
    assert_eq!(
        settings_relay_entries(&settings),
        vec![
            e("wss://mine.example/relay", Some("t1")),
            e("wss://two.example", None),
            e("wss://bad.example", None),
            e("wss://plain.example", None),
            e("wss://three.example", None),
        ]
    );
    let node = client(true);
    apply_settings(&node, &settings);
    assert_eq!(node.client_relays().len(), 5);
    assert_eq!(
        node.relay_tokens()
            .get("wss://mine.example/relay/")
            .as_deref(),
        Some("t1")
    );
    assert!(!node.relay_tokens().has("wss://two.example"));
    assert!(!format!("{:?}", node.relay_tokens()).contains("t1\""));
    assert!(!node.relay_config().to_string().contains("\"t1\""));
}

#[test]
fn direct_tcp_pair_browse_transfer_and_refusals() {
    let (host, share, uri) = loopback_host(None, true);
    fs::create_dir_all(share.join("docs")).unwrap();
    fs::write(share.join("docs").join("hello.txt"), b"hello owl").unwrap();
    let hid = host.identity().host_id().to_string();

    let cli = client(false);
    let paired = cli.pair(&uri).unwrap();
    assert_eq!(paired["status"], "direct");
    assert_eq!(paired["name"], "Test Host");
    assert!(host.authorized.contains(cli.identity().public_key()));
    assert_eq!(host.host_status()["activeSessions"], 1);

    // Browse.
    let root = cli.list(&hid, "/").unwrap();
    assert!(root.iter().any(|i| i.name == "docs" && i.is_dir));
    let docs = cli.list(&hid, "/docs").unwrap();
    assert_eq!(docs.len(), 1);
    assert_eq!((docs[0].name.as_str(), docs[0].size), ("hello.txt", 9));

    // 1 MiB + a partial chunk: upload, download, SHA-256.
    let work = temp("work");
    let body = pattern(1024 * 1024 + 12_345, 7);
    fs::write(work.join("big.bin"), &body).unwrap();
    cli.mkdir(&hid, "/up").unwrap();
    cli.mkdir(&hid, "/up").unwrap(); // idempotent
    assert_eq!(
        cli.upload(&hid, &work.join("big.bin"), "/up/big.bin", None)
            .unwrap(),
        body.len() as u64
    );
    assert_eq!(fs::read(share.join("up").join("big.bin")).unwrap(), body);
    assert!(
        fs::read_dir(share.join("up")).unwrap().all(|e| !e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .contains("owlpeer-part")),
        "no part files left behind"
    );
    let back = work.join("back.bin");
    cli.download(&hid, "/up/big.bin", &back, None, true)
        .unwrap();
    assert_eq!(fs::read(&back).unwrap(), body);
    let mut h = Sha256::new();
    h.update(&body);
    assert_eq!(
        cli.remote_sha256(&hid, "/up/big.bin").unwrap(),
        host::hex(&h.finalize())
    );

    // Cancelled transfers leave nothing behind.
    let cancel = AtomicBool::new(true);
    let err = cli
        .upload(
            &hid,
            &work.join("big.bin"),
            "/up/cancelled.bin",
            Some(&cancel),
        )
        .unwrap_err();
    assert!(format!("{err:#}").contains("cancelled"));
    assert!(!share.join("up").join("cancelled.bin").exists());
    let err = cli
        .download(
            &hid,
            "/up/big.bin",
            &work.join("c.bin"),
            Some(&cancel),
            true,
        )
        .unwrap_err();
    assert!(format!("{err:#}").contains("cancelled"));
    assert!(!work.join("c.bin").exists());

    // Rename, then delete file and folder.
    cli.rename_path(&hid, "/up/big.bin", "/up/renamed.bin")
        .unwrap();
    assert!(share.join("up").join("renamed.bin").is_file());
    assert!(
        cli.rename_path(&hid, "/up/renamed.bin", "/docs/hello.txt")
            .is_err(),
        "rename never overwrites"
    );
    cli.delete(&hid, "/up/renamed.bin", false).unwrap();
    assert!(
        cli.delete(&hid, "/docs", false).is_err(),
        "non-empty folder"
    );
    cli.delete(&hid, "/up", false).unwrap();
    assert!(!share.join("up").exists());

    // Path traversal and scope escapes are refused by the host.
    for bad in [
        "/../..",
        "/docs/../../x",
        "/C:/Windows",
        "/docs/hello.txt:ads",
    ] {
        assert!(cli.list(&hid, bad).is_err(), "{bad} must be refused");
    }
    assert!(
        cli.delete(&hid, "/", true).is_err(),
        "share root is protected"
    );
    assert!(
        cli.upload(&hid, &work.join("big.bin"), "/../escape.bin", None)
            .is_err()
    );
    let parent = share.parent().unwrap();
    assert!(!parent.join("escape.bin").exists());

    // The offer token was single use: a second device cannot reuse it.
    let thief = client(false);
    let err = thief.pair(&uri).unwrap_err();
    assert!(format!("{err:#}").contains("refused"), "{err:#}");
    assert!(!host.authorized.contains(thief.identity().public_key()));

    // A device that never paired is rejected even with the right host key.
    let rogue = client(false);
    rogue
        .paired
        .upsert(PairedHost {
            host_id: hid.clone(),
            name: "x".into(),
            pub_key: host.identity().public_b64(),
            direct: cli.paired.get(&hid).unwrap().direct,
            relay: String::new(),
            relays: vec![],
            added_at: 0,
        })
        .unwrap();
    let err = rogue.list(&hid, "/").unwrap_err();
    assert!(format!("{err:#}").contains("refused"), "{err:#}");

    // An impostor host (different key on the paired address) is refused by the client.
    let (impostor, _s2, _u2) = loopback_host(None, true);
    let imp_port = impostor.host_port().unwrap();
    let mut fake = cli.paired.get(&hid).unwrap();
    fake.direct = vec![format!("127.0.0.1:{imp_port}")];
    let cli2 = client(false);
    cli2.paired.upsert(fake).unwrap();
    // Even if the impostor admits us, the pinned host key does not match.
    impostor
        .authorized
        .add(cli2.identity().public_key(), "cli2")
        .unwrap();
    let err = cli2.list(&hid, "/").unwrap_err();
    assert!(format!("{err:#}").contains("Host key mismatch"), "{err:#}");

    // Paired list shows live status; disconnect / reconnect / rename.
    let view = cli.paired_list();
    assert_eq!(view[0]["status"], "direct");
    assert!(cli.disconnect(&hid));
    assert_eq!(cli.paired_list()[0]["status"], "offline");
    assert_eq!(
        cli.connect(&hid).unwrap()["url"],
        format!("owlpeer://{hid}/")
    );
    assert_eq!(cli.rename(&hid, "Desk").unwrap()["name"], "Desk");

    // Revocation drops the live session and blocks reconnects.
    assert!(host.host_revoke(&cli.identity().public_b64()).unwrap());
    let err = cli.list(&hid, "/").unwrap_err();
    assert!(format!("{err:#}").contains("refused"), "{err:#}");

    // Paired store persists across restarts of the client node.
    drop(cli);
    host.host_stop();
    assert!(!host.host_running());
    let _ = fs::remove_dir_all(&share);
    let _ = fs::remove_dir_all(&work);
}

#[test]
fn host_start_is_idempotent_and_restart_reuses_the_port() {
    let node = PeerNode::open(&temp("restart")).unwrap();
    let cfg = |port, relay: Option<&str>| HostConfig {
        port,
        relays: relay.map(str::to_string).into_iter().collect(),
        share_root: None,
        advertise: Some(vec!["127.0.0.1:0".into()]),
        loopback_only: true,
    };
    let port = node.host_start(cfg(0, None)).unwrap()["port"]
        .as_u64()
        .unwrap() as u16;
    let offer = node.host_offer(None).unwrap();
    // Same request again (GUI start racing launch auto-start): no restart,
    // so the outstanding offer token stays valid.
    assert_eq!(node.host_start(cfg(port, None)).unwrap()["port"], port);
    let cli = client(false);
    cli.pair(&offer.to_uri()).unwrap();
    // A different config restarts on the same fixed port immediately.
    let st = node
        .host_start(cfg(port, Some("ws://127.0.0.1:1")))
        .unwrap();
    assert_eq!(st["port"], port);
    assert_eq!(st["relayEnabled"], true);
    assert_eq!(node.host_stop()["running"], false);
    assert!(
        node.host_start(cfg(port, None)).is_ok(),
        "port freed by stop"
    );
    node.host_stop();
}

#[test]
fn drive_mode_lists_windows_drives() {
    let node = PeerNode::open(&temp("drv-host")).unwrap();
    node.host_start(HostConfig {
        port: 0,
        relays: vec![],
        share_root: None,
        advertise: Some(vec!["127.0.0.1:0".into()]),
        loopback_only: true,
    })
    .unwrap();
    let uri = node.host_offer(None).unwrap().to_uri();
    let cli = client(false);
    cli.pair(&uri).unwrap();
    let hid = node.identity().host_id().to_string();
    let drives = cli.list(&hid, "/").unwrap();
    assert!(
        drives.iter().any(|d| d.name == "C:" && d.is_dir),
        "{drives:?}"
    );
    let sys = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    let drive = &sys[..2];
    let listing = cli.list(&hid, &format!("/{drive}/")).unwrap();
    assert!(!listing.is_empty());
    assert!(
        cli.delete(&hid, &format!("/{drive}"), true).is_err(),
        "drive roots are protected"
    );
}

// ---------------------------------------------------------------------------
// In-process relay with the exact `relay/owl-relay` wire contract
// ---------------------------------------------------------------------------

/// One relay room, like the Worker's Durable Object: a newer host
/// registration evicts the older socket.
#[derive(Default)]
struct Room {
    host: Option<(u64, mpsc::Sender<WsOut>)>,
    clients: HashMap<String, mpsc::Sender<WsOut>>,
    registrations: u64,
    /// The relay secret (`None`: an unconfigured, default-deny relay).
    token: Option<String>,
    /// Every request that reached the relay, and the ones refused with 401.
    requests: u64,
    auth_rejects: u64,
}

fn query_param(target: &str, key: &str) -> String {
    target
        .split_once('?')
        .map(|(_, q)| q)
        .unwrap_or("")
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .find(|(k, _)| *k == key)
        .map(|(_, v)| v.to_string())
        .unwrap_or_default()
}

async fn relay_conn(stream: TcpStream, room: Arc<Mutex<Room>>) -> Result<()> {
    use tokio::io::AsyncWriteExt as _;
    let (mut r, mut w) = stream.into_split();
    let head = ws::read_http_head(&mut r).await?;
    let target = head.split_whitespace().nth(1).unwrap_or("/").to_string();
    // Like relay/owl-relay: default-deny without a secret, then a bearer
    // token check before any room is touched.
    let auth = head
        .split("\r\n")
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case("authorization"))
        .map(|(_, v)| v.trim().to_string());
    let required = {
        let mut g = lock(&room);
        g.requests += 1;
        g.token.clone()
    };
    match required {
        None => {
            ws::reject_upgrade(&mut w, 503, "relay not configured").await?;
            return Ok(());
        }
        Some(t) if auth.as_deref() != Some(format!("Bearer {t}").as_str()) => {
            lock(&room).auth_rejects += 1;
            ws::reject_upgrade(&mut w, 401, "Unauthorized").await?;
            return Ok(());
        }
        Some(_) => {}
    }
    if target.split('?').next().unwrap_or("").ends_with("/status") {
        let (online, clients) = {
            let g = lock(&room);
            (g.host.is_some(), g.clients.len())
        };
        let body = json!({
            "ok": true,
            "hostId": query_param(&target, "hostId"),
            "online": online,
            "clients": clients,
        })
        .to_string();
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\
             Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        w.write_all(resp.as_bytes()).await?;
        return Ok(());
    }
    let key = head
        .split("\r\n")
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.trim().eq_ignore_ascii_case("sec-websocket-key"))
        .map(|(_, v)| v.trim().to_string())
        .context("Missing Sec-WebSocket-Key")?;
    let role = query_param(&target, "role");
    let host_id = query_param(&target, "hostId");
    if role == "host" {
        let pubk = crypto::unb64(&query_param(&target, "pub"))?;
        let sig = crypto::unb64(&query_param(&target, "sig"))?;
        let ts = query_param(&target, "ts");
        let skew = (now_secs() as i64 - ts.parse::<i64>().unwrap_or(0)).abs();
        let msg = format!("owlrelay-register-v1:{host_id}:{ts}");
        if host_id_for(&pubk) != host_id
            || skew > 300
            || !crypto::verify_ed25519(&pubk, msg.as_bytes(), &sig)
        {
            ws::reject_upgrade(&mut w, 403, "Bad Ed25519 host signature").await?;
            return Ok(());
        }
        ws::write_upgrade_accept(&mut w, &key).await?;
        let mut conn = ws::spawn(r, w, false);
        let (gen_id, evicted) = {
            let mut g = lock(&room);
            g.registrations += 1;
            let gen_id = g.registrations;
            (gen_id, g.host.replace((gen_id, conn.tx.clone())))
        };
        if let Some((_, old)) = evicted {
            // "Replaced by newer host connection".
            let _ = old.send(WsOut::Close).await;
        }
        while let Some(m) = conn.rx.recv().await {
            match m {
                WsIn::Text(t) if t == "ping" => {
                    let _ = conn.tx.send(WsOut::Text("pong".into())).await;
                }
                WsIn::Text(t) => {
                    let v: Value = serde_json::from_str(&t).unwrap_or(Value::Null);
                    let gone = match v["sid"].as_str() {
                        Some(sid) if v["type"] == "client_close" => lock(&room).clients.remove(sid),
                        _ => None,
                    };
                    if let Some(c) = gone {
                        let _ = c.send(WsOut::Close).await;
                    }
                }
                WsIn::Binary(b) if b.len() >= 8 => {
                    let sid = host::hex(&b[..8]);
                    let c = lock(&room).clients.get(&sid).cloned();
                    if let Some(c) = c {
                        let _ = c.send(WsOut::Binary(b[8..].to_vec())).await;
                    }
                }
                WsIn::Binary(_) => {}
            }
        }
        let mut g = lock(&room);
        if g.host.as_ref().is_some_and(|(id, _)| *id == gen_id) {
            g.host = None;
        }
        return Ok(());
    }
    let host_tx = lock(&room).host.as_ref().map(|(_, tx)| tx.clone());
    let Some(host_tx) = host_tx else {
        ws::reject_upgrade(&mut w, 503, "Host offline").await?;
        return Ok(());
    };
    ws::write_upgrade_accept(&mut w, &key).await?;
    let sid_bytes: [u8; 8] = crypto::random_bytes()?;
    let sid = host::hex(&sid_bytes);
    let mut conn = ws::spawn(r, w, false);
    lock(&room).clients.insert(sid.clone(), conn.tx.clone());
    host_tx
        .send(WsOut::Text(
            json!({ "type": "client_open", "sid": sid }).to_string(),
        ))
        .await?;
    while let Some(m) = conn.rx.recv().await {
        match m {
            WsIn::Text(t) if t == "ping" => {
                let _ = conn.tx.send(WsOut::Text("pong".into())).await;
            }
            WsIn::Binary(b) => {
                let mut wrapped = sid_bytes.to_vec();
                wrapped.extend_from_slice(&b);
                let _ = host_tx.send(WsOut::Binary(wrapped)).await;
            }
            WsIn::Text(_) => {}
        }
    }
    lock(&room).clients.remove(&sid);
    let _ = host_tx
        .send(WsOut::Text(
            json!({ "type": "client_close", "sid": sid }).to_string(),
        ))
        .await;
    Ok(())
}

/// Starts the test relay; returns its `ws://` URL and the runtime keeping it alive.
fn start_test_relay() -> (String, tokio::runtime::Runtime) {
    let (urls, _room, rt) = start_shared_relay(&[""]);
    (urls.into_iter().next().unwrap(), rt)
}

/// One relay room behind several listeners (one per base path), like the
/// Worker domain and the Pages `/relay` route sharing a Durable Object.
fn start_shared_relay(bases: &[&str]) -> (Vec<String>, Arc<Mutex<Room>>, tokio::runtime::Runtime) {
    start_relay_with(bases, Some(TEST_RELAY_TOKEN))
}

fn start_relay_with(
    bases: &[&str],
    token: Option<&str>,
) -> (Vec<String>, Arc<Mutex<Room>>, tokio::runtime::Runtime) {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let room = Arc::new(Mutex::new(Room {
        token: token.map(str::to_string),
        ..Room::default()
    }));
    let mut urls = Vec::new();
    for base in bases {
        let listener = rt
            .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let room = Arc::clone(&room);
        rt.spawn(async move {
            while let Ok((s, _)) = listener.accept().await {
                let room = Arc::clone(&room);
                tokio::spawn(async move {
                    let _ = relay_conn(s, room).await;
                });
            }
        });
        urls.push(format!("ws://127.0.0.1:{port}{base}"));
    }
    (urls, room, rt)
}

/// A web site that answers every path with its HTML shell (the homepage
/// before the relay route is deployed).
fn start_html_site() -> (String, tokio::runtime::Runtime) {
    use tokio::io::AsyncWriteExt as _;
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(1)
        .enable_all()
        .build()
        .unwrap();
    let listener = rt
        .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
        .unwrap();
    let port = listener.local_addr().unwrap().port();
    rt.spawn(async move {
        while let Ok((s, _)) = listener.accept().await {
            tokio::spawn(async move {
                let (mut r, mut w) = s.into_split();
                if ws::read_http_head(&mut r).await.is_ok() {
                    let body = "<!doctype html><title>OwlCommander</title>";
                    let _ = w
                        .write_all(
                            format!(
                                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\
                                 Transfer-Encoding: chunked\r\n\r\n{:x}\r\n{body}\r\n0\r\n\r\n",
                                body.len()
                            )
                            .as_bytes(),
                        )
                        .await;
                }
            });
        }
    });
    (format!("ws://127.0.0.1:{port}/relay"), rt)
}

/// Polls `host_status` until `ok` holds (5 s), returning that status.
fn wait_status(node: &PeerNode, what: &str, ok: impl Fn(&Value) -> bool) -> Value {
    let mut st = node.host_status();
    for _ in 0..250 {
        if ok(&st) {
            return st;
        }
        std::thread::sleep(Duration::from_millis(20));
        st = node.host_status();
    }
    panic!("{what}: never reached: {st}");
}

#[test]
fn relay_tokens_gate_registration_and_never_leave_the_pc() {
    let (urls, room, _rt) = start_shared_relay(&[""]);
    let url = urls[0].clone();
    let node = PeerNode::open(&temp("tok-host")).unwrap();
    node.set_relay_timing(fast_timing());
    node.host_start(HostConfig {
        port: 0,
        relays: vec![url.clone()],
        share_root: Some(temp("tok-share")),
        advertise: Some(vec![]),
        loopback_only: true,
    })
    .unwrap();
    // No token on this PC: "relay token required", and the relay is never
    // contacted (no retry loop).
    let st = wait_status(&node, "token required", |st| {
        st["relayState"] == "tokenRequired"
    });
    assert_eq!(st["relays"][0]["hasToken"], false, "{st}");
    assert!(
        st["relays"][0]["error"]
            .as_str()
            .unwrap()
            .starts_with("relay token required: no token for"),
        "{st}"
    );
    std::thread::sleep(Duration::from_millis(600));
    assert_eq!(lock(&room).requests, 0);
    // A wrong token is refused once per protocol tier (v2 HMAC probe without Bearer, then v1
    // fallback on a legacy v1 relay), then zero retries until the local token changes.
    node.set_relay_token(&url, Some("wrong-token")).unwrap();
    let st = wait_status(&node, "token rejected", |st| {
        st["relays"][0]["error"]
            .as_str()
            .is_some_and(|e| e.contains("rejected this PC's token"))
    });
    assert_eq!(st["relayState"], "tokenRequired", "{st}");
    let rejects_after_fail = lock(&room).auth_rejects;
    assert!(
        (1..=2).contains(&rejects_after_fail),
        "{rejects_after_fail}"
    );
    std::thread::sleep(Duration::from_millis(800));
    assert_eq!(lock(&room).auth_rejects, rejects_after_fail);
    // The right token: online without restarting the host.
    node.set_relay_token(&url, Some(TEST_RELAY_TOKEN)).unwrap();
    let st = wait_status(&node, "online", |st| st["relayState"] == "online");
    assert_eq!(st["relays"][0]["hasToken"], true, "{st}");
    // The token is in neither the offer, the status, nor Debug output.
    let uri = node.host_offer(None).unwrap().to_uri();
    for text in [
        uri.clone(),
        node.host_status().to_string(),
        format!("{:?}", node.relay_tokens()),
    ] {
        assert!(!text.contains(TEST_RELAY_TOKEN), "{text}");
    }
    // A client without its own token for that relay is told so.
    let cli = client(true);
    let err = format!("{:#}", cli.pair(&uri).unwrap_err());
    assert!(
        err.contains("relay token required: no token for this relay on this PC"),
        "{err}"
    );
    // With its own token it pairs through the relay.
    give_tokens(&cli, &[&url]);
    let paired = cli.pair(&uri).unwrap();
    assert_eq!(paired["status"], "relay", "{paired}");
    node.host_stop();

    // A relay whose operator set no secret refuses everyone (503).
    let (open, open_room, _rt2) = start_relay_with(&[""], None);
    let n2 = PeerNode::open(&temp("tok-host")).unwrap();
    n2.set_relay_timing(fast_timing());
    give_tokens(&n2, &[&open[0]]);
    n2.host_start(HostConfig {
        port: 0,
        relays: open.clone(),
        share_root: None,
        advertise: Some(vec![]),
        loopback_only: true,
    })
    .unwrap();
    let st = wait_status(&n2, "relay not configured", |st| {
        st["relays"][0]["error"]
            .as_str()
            .is_some_and(|e| e.contains("Relay not configured by its operator"))
    });
    assert_eq!(st["relayState"], "error", "{st}");
    assert_eq!(lock(&open_room).registrations, 0);
    n2.host_stop();
}

#[test]
fn host_is_reachable_through_every_relay_endpoint_without_flapping() {
    // Worker domain + Pages route bound to one Durable Object namespace.
    let (urls, room, _rt) = start_shared_relay(&["", "/relay"]);
    let node = PeerNode::open(&temp("rooms")).unwrap();
    give_tokens(&node, &[&urls[0], &urls[1]]);
    node.set_relay_timing(fast_timing());
    node.host_start(HostConfig {
        port: 0,
        relays: urls.clone(),
        share_root: Some(temp("rooms-share")),
        advertise: Some(vec![]),
        loopback_only: true,
    })
    .unwrap();
    let st = wait_status(&node, "shared room", |st| {
        st["relays"][1]["state"] == "shared"
    });
    assert_eq!(st["relays"][0]["state"], "online", "{st}");
    assert_eq!(st["relays"][1]["sharedWith"], urls[0], "{st}");
    assert_eq!(st["relays"][1]["reachable"], true, "{st}");
    // Many room checks later: still the one registration (a second one
    // would make the room evict the first, back and forth).
    std::thread::sleep(Duration::from_millis(1500));
    let st = node.host_status();
    assert_eq!(lock(&room).registrations, 1, "{st}");
    assert_eq!(
        (
            st["relays"][0]["state"].as_str(),
            st["relays"][1]["state"].as_str()
        ),
        (Some("online"), Some("shared")),
        "{st}"
    );
    // The offer carries both; a client that can only reach the second
    // domain (TX: *.workers.dev blocked, *.pages.dev fine) gets through it.
    let mut offer = node.host_offer(None).unwrap();
    assert_eq!(offer.relays, urls);
    offer.relays = vec![urls[1].clone()];
    let cli = client(true);
    give_tokens(&cli, &[&urls[1]]);
    let paired = cli.pair(&offer.to_uri()).unwrap();
    assert_eq!(
        (paired["status"].as_str(), paired["via"].as_str()),
        (Some("relay"), Some(urls[1].as_str())),
        "{paired}"
    );
    assert_eq!(lock(&room).registrations, 1);
    node.host_stop();

    // Two independent deployments (separate rooms): the host registers on
    // both, and a client reaching only the second still connects.
    let (a, _rta) = start_test_relay();
    let (b, _rtb) = start_test_relay();
    let node = PeerNode::open(&temp("rooms")).unwrap();
    give_tokens(&node, &[&a, &b]);
    node.set_relay_timing(fast_timing());
    node.host_start(HostConfig {
        port: 0,
        relays: vec![a.clone(), b.clone()],
        share_root: Some(temp("rooms-share")),
        advertise: Some(vec![]),
        loopback_only: true,
    })
    .unwrap();
    let st = wait_status(&node, "separate rooms", |st| {
        st["relays"][0]["state"] == "online" && st["relays"][1]["state"] == "online"
    });
    assert_eq!(st["relayState"], "online", "{st}");
    let mut offer = node.host_offer(None).unwrap();
    offer.relays = vec![b.clone()];
    let cli = client(true);
    give_tokens(&cli, &[&b]);
    let paired = cli.pair(&offer.to_uri()).unwrap();
    assert_eq!(paired["via"].as_str(), Some(b.as_str()), "{paired}");
    node.host_stop();
}

fn wait_relay_online(node: &PeerNode) {
    for _ in 0..200 {
        if node.host_status()["relayState"] == "online" {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("relay never came online: {}", node.host_status());
}

#[test]
fn relay_fallback_carries_the_same_e2ee_session() {
    let (relay_url, _relay_rt) = start_test_relay();
    // Host advertises an unreachable direct address: the client must fall back.
    let node = PeerNode::open(&temp("relay-host")).unwrap();
    give_tokens(&node, &[&relay_url]);
    let share = temp("relay-share");
    node.host_start(HostConfig {
        port: 0,
        relays: vec![relay_url.clone()],
        share_root: Some(share.clone()),
        advertise: Some(vec!["127.0.0.1:1".into()]),
        loopback_only: true,
    })
    .unwrap();
    wait_relay_online(&node);
    let hid = node.identity().host_id().to_string();
    let offer = node.host_offer(None).unwrap();
    assert_eq!(offer.relay(), relay_url);

    let cli = client(true);
    give_tokens(&cli, &[&relay_url]);
    let paired = cli.pair(&offer.to_uri()).unwrap();
    assert_eq!(paired["status"], "relay", "{paired}");
    assert_eq!(paired["via"], relay_url);

    let work = temp("relay-work");
    let body = pattern(700_000, 3);
    fs::write(work.join("r.bin"), &body).unwrap();
    cli.upload(&hid, &work.join("r.bin"), "/r.bin", None)
        .unwrap();
    assert_eq!(fs::read(share.join("r.bin")).unwrap(), body);
    cli.download(&hid, "/r.bin", &work.join("back.bin"), None, true)
        .unwrap();
    assert_eq!(fs::read(work.join("back.bin")).unwrap(), body);
    assert!(
        cli.list(&hid, "/")
            .unwrap()
            .iter()
            .any(|i| i.name == "r.bin")
    );

    // The session survives a relay round trip of many small requests.
    for _ in 0..20 {
        cli.stat(&hid, "/r.bin").unwrap();
    }
    // Dropping the client session sends client_close; the host session ends.
    cli.disconnect(&hid);
    for _ in 0..100 {
        if node.host_status()["activeSessions"] == 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(node.host_status()["activeSessions"], 0);

    // Unpaired clients are refused through the relay as well.
    let rogue = client(true);
    give_tokens(&rogue, &[&relay_url]);
    rogue
        .paired
        .upsert(PairedHost {
            host_id: hid.clone(),
            name: "x".into(),
            pub_key: node.identity().public_b64(),
            direct: vec![],
            relay: relay_url.clone(),
            relays: vec![],
            added_at: 0,
        })
        .unwrap();
    let err = rogue.list(&hid, "/").unwrap_err();
    assert!(format!("{err:#}").contains("refused"), "{err:#}");

    // Host offline → the relay answers 503 and the client reports it.
    node.host_stop();
    std::thread::sleep(Duration::from_millis(200));
    cli.disconnect(&hid);
    let err = cli.list(&hid, "/").unwrap_err();
    assert!(format!("{err:#}").contains("Host offline"), "{err:#}");
    assert_eq!(cli.paired_list()[0]["status"], "offline");
    assert!(cli.paired_list()[0]["lastError"].is_string());
    let _ = fs::remove_dir_all(&share);
    let _ = fs::remove_dir_all(&work);
}

#[test]
fn dispatcher_copies_and_moves_through_owlpeer() {
    use crate::dispatcher::BridgeDispatcher;
    use yazi_gui_platform_windows::WindowsShellExecutor;

    let (host, share, uri) = loopback_host(None, true);
    let hid = host.identity().host_id().to_string();
    // remote.rs routes owlpeer:// through the process-wide node.
    let global = PeerNode::global().unwrap();
    global.set_allow_relay(false);
    global.pair(&uri).unwrap();
    fs::create_dir_all(share.join("inbox")).unwrap();

    let work = temp("disp");
    let local = work.join("report.txt");
    fs::write(&local, b"owl report").unwrap();
    fs::create_dir_all(work.join("tree").join("sub")).unwrap();
    fs::write(work.join("tree").join("sub").join("n.txt"), b"nested").unwrap();

    let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));
    let disp = BridgeDispatcher::new(Arc::clone(&shell));
    let inbox = format!("owlpeer://{hid}/inbox");
    disp.dispatch_copy_or_move(
        false,
        &[
            local.to_string_lossy().into_owned(),
            work.join("tree").to_string_lossy().into_owned(),
        ],
        &inbox,
        "rename",
    )
    .expect("upload copy");
    assert_eq!(
        fs::read(share.join("inbox").join("report.txt")).unwrap(),
        b"owl report"
    );
    assert_eq!(
        fs::read(share.join("inbox").join("tree").join("sub").join("n.txt")).unwrap(),
        b"nested"
    );
    // Conflict policy: a second copy is renamed, not overwritten.
    disp.dispatch_copy_or_move(
        false,
        &[local.to_string_lossy().into_owned()],
        &inbox,
        "rename",
    )
    .expect("second copy");
    assert!(
        share.join("inbox").join("report (2).txt").is_file()
            || share.join("inbox").join("report - Copy.txt").is_file()
            || fs::read_dir(share.join("inbox")).unwrap().count() == 3
    );

    // Same-host move = remote rename.
    fs::create_dir_all(share.join("archive")).unwrap();
    disp.dispatch_copy_or_move(
        true,
        &[format!("{inbox}/report.txt")],
        &format!("owlpeer://{hid}/archive"),
        "rename",
    )
    .expect("remote move");
    assert!(share.join("archive").join("report.txt").is_file());
    assert!(!share.join("inbox").join("report.txt").exists());

    // Remote → local move: arrives, then the remote source is removed.
    let down = work.join("down");
    fs::create_dir_all(&down).unwrap();
    disp.dispatch_copy_or_move(
        true,
        &[format!("owlpeer://{hid}/archive/report.txt")],
        &down.to_string_lossy(),
        "rename",
    )
    .expect("download move");
    assert_eq!(fs::read(down.join("report.txt")).unwrap(), b"owl report");
    assert!(!share.join("archive").join("report.txt").exists());

    // Listing goes through the remote VFS with permanent-delete semantics.
    let listing = crate::remote::list_remote_dir(&inbox, None).unwrap();
    assert_eq!(listing.delete_capability, "permanent");
    assert!(
        listing
            .entries
            .iter()
            .any(|e| e.name == "tree" && e.kind == "folder")
    );
    crate::remote::delete_remote(&format!("{inbox}/tree"), None).unwrap();
    assert!(!share.join("inbox").join("tree").exists());

    global.remove(&hid).unwrap();
    host.host_stop();
    let _ = fs::remove_dir_all(&share);
    let _ = fs::remove_dir_all(&work);
}

/// Live check against a self-hosted relay (with its token):
/// `OWL_TEST_RELAY_URL=wss://<relay> OWL_TEST_RELAY_TOKEN=<token> cargo test -- --ignored live_relay_round_trip`
#[test]
#[ignore = "needs the live relay in OWL_TEST_RELAY_URL"]
fn live_relay_round_trip() {
    let Ok(relay) = std::env::var("OWL_TEST_RELAY_URL") else {
        eprintln!("OWL_TEST_RELAY_URL not set; skipping");
        return;
    };
    let node = PeerNode::open(&temp("live-host")).unwrap();
    let live_token = std::env::var("OWL_TEST_RELAY_TOKEN").ok();
    node.set_relay_token(&relay, live_token.as_deref()).unwrap();
    let share = temp("live-share");
    node.host_start(HostConfig {
        port: 0,
        relays: vec![relay.clone()],
        share_root: Some(share.clone()),
        advertise: Some(vec![]), // relay only
        loopback_only: true,
    })
    .unwrap();
    for _ in 0..300 {
        if node.host_status()["relayState"] == "online" {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(
        node.host_status()["relayState"],
        "online",
        "{}",
        node.host_status()
    );
    let hid = node.identity().host_id().to_string();
    let cli = client(true);
    cli.set_relay_token(&relay, live_token.as_deref()).unwrap();
    let t0 = std::time::Instant::now();
    let paired = cli.pair(&node.host_offer(None).unwrap().to_uri()).unwrap();
    eprintln!("paired via {} in {:?}", paired["via"], t0.elapsed());
    assert_eq!(paired["status"], "relay");

    let work = temp("live-work");
    let body = pattern(1024 * 1024, 11);
    fs::write(work.join("live.bin"), &body).unwrap();
    let t1 = std::time::Instant::now();
    cli.upload(&hid, &work.join("live.bin"), "/live.bin", None)
        .unwrap();
    eprintln!("1 MiB upload via relay: {:?}", t1.elapsed());
    assert_eq!(fs::read(share.join("live.bin")).unwrap(), body);
    let t2 = std::time::Instant::now();
    cli.download(&hid, "/live.bin", &work.join("back.bin"), None, true)
        .unwrap();
    eprintln!(
        "1 MiB download + SHA-256 verify via relay: {:?}",
        t2.elapsed()
    );
    assert_eq!(fs::read(work.join("back.bin")).unwrap(), body);
    assert!(
        cli.list(&hid, "/")
            .unwrap()
            .iter()
            .any(|i| i.name == "live.bin")
    );
    cli.rename_path(&hid, "/live.bin", "/live2.bin").unwrap();
    cli.delete(&hid, "/live2.bin", false).unwrap();
    assert!(!share.join("live2.bin").exists());
    node.host_stop();
    let _ = fs::remove_dir_all(&share);
    let _ = fs::remove_dir_all(&work);
}

// ---------------------------------------------------------------------------
// ADR 0079 addendum: candidates, honest errors, relay watchdog / failover,
// proxy tunnel
// ---------------------------------------------------------------------------

fn ad(name: &str, if_type: u32, up: bool, gw: bool, ip: &str) -> AdapterAddr {
    AdapterAddr {
        name: name.into(),
        if_type,
        up,
        has_gateway: gw,
        ip: ip.parse().unwrap(),
    }
}

#[test]
fn candidate_filter_and_rank_table() {
    // The host PC from the bug report, plus the usual extra adapters.
    let addrs = vec![
        ad("TUN proxy A", 53, true, false, "198.18.0.1"), // TUN proxy fake-IP
        ad(
            "vEthernet (WSL (Hyper-V firewall))",
            6,
            true,
            false,
            "172.26.144.1",
        ),
        ad("WLAN", 71, true, true, "192.168.1.102"),
        ad("以太网 2", 6, true, false, "169.254.12.3"), // APIPA
        ad("Tailscale", 53, true, false, "100.101.102.103"),
        ad("TUN proxy B", 53, true, false, "172.19.0.1"), // proxy TUN, no gateway
        ad("Loopback Pseudo-Interface 1", 24, true, false, "127.0.0.1"),
        ad("Ethernet", 6, false, true, "192.168.50.7"), // cable unplugged
        ad(
            "VirtualBox Host-Only Network",
            6,
            true,
            false,
            "192.168.56.1",
        ),
        ad("vEthernet (Default Switch)", 6, true, false, "172.20.32.1"),
        ad("vEthernet (External LAN)", 6, true, true, "10.0.0.20"), // external switch = real LAN
        ad("Ethernet 3", 6, true, false, "10.8.0.2"),               // gateway-less private
        ad("WAN", 6, true, true, "203.0.113.9"),
        ad("WLAN", 71, true, true, "192.168.1.102"), // duplicate
    ];
    let ips: Vec<String> = rank_candidates(&addrs)
        .iter()
        .map(|i| i.to_string())
        .collect();
    assert_eq!(
        ips,
        [
            "192.168.1.102",
            "10.0.0.20",
            "100.101.102.103",
            "10.8.0.2",
            "203.0.113.9"
        ]
    );
    // The second PC (TX): WLAN 172.16.40.2 plus an APIPA address.
    let tx = vec![
        ad("以太网", 6, true, false, "169.254.77.1"),
        ad("WLAN", 71, true, true, "172.16.40.2"),
    ];
    assert_eq!(
        rank_candidates(&tx),
        vec!["172.16.40.2".parse::<std::net::Ipv4Addr>().unwrap()]
    );
    // Ranks: physical LAN with gateway < Tailscale < other private < public.
    assert_eq!(
        candidate_rank(&ad("WLAN", 71, true, true, "192.168.1.2")),
        Some(0)
    );
    assert_eq!(
        candidate_rank(&ad("Tailscale", 53, true, false, "100.64.0.1")),
        Some(1)
    );
    assert_eq!(
        candidate_rank(&ad("x", 6, true, false, "192.168.9.9")),
        Some(2)
    );
    assert_eq!(candidate_rank(&ad("x", 6, true, true, "8.8.4.4")), Some(3));
    assert_eq!(
        candidate_rank(&ad("x", 71, true, true, "198.19.255.1")),
        None
    );
    // Never more than the cap.
    let many: Vec<AdapterAddr> = (1..=20)
        .map(|i| ad("x", 6, true, true, &format!("10.0.0.{i}")))
        .collect();
    assert_eq!(rank_candidates(&many).len(), MAX_CANDIDATES);
}

#[test]
fn this_pc_never_advertises_fake_or_link_local_addresses() {
    for a in adapter_addrs() {
        eprintln!(
            "adapter {:?} ifType={} up={} gw={} {} -> rank {:?}",
            a.name,
            a.if_type,
            a.up,
            a.has_gateway,
            a.ip,
            candidate_rank(&a)
        );
    }
    let ips = local_ipv4s();
    eprintln!("advertised: {ips:?}");
    for ip in ips {
        let o = ip.octets();
        assert!(!(o[0] == 198 && matches!(o[1], 18 | 19)), "{ip}");
        assert!(!ip.is_link_local() && !ip.is_loopback(), "{ip}");
    }
}

#[test]
fn offer_with_several_candidates_pairs_over_the_live_one() {
    let (host, _share, _) = loopback_host(None, true);
    let hid = host.identity().host_id().to_string();
    let offer = host.host_offer(None).unwrap();
    let live = offer.direct[0].clone();
    let mut o = offer.clone();
    o.direct = vec!["127.0.0.1:1".into(), live.clone(), "127.0.0.1:2".into()];
    o.relays = vec!["ws://127.0.0.1:3".into(), EXAMPLE_RELAY.into()];
    let uri = o.to_uri();
    assert!(
        uri.contains("&relay=ws%3A%2F%2F127.0.0.1%3A3&relays="),
        "{uri}"
    );
    assert_eq!(Offer::parse(&uri).unwrap(), o);
    // An older offer with only `relay=` still parses.
    let legacy = uri
        .split("&relays=")
        .next()
        .map(|head| format!("{head}&token={}&name=", o.token))
        .unwrap();
    assert_eq!(
        Offer::parse(&legacy).unwrap().relays,
        vec!["ws://127.0.0.1:3".to_string()]
    );
    let cli = client(false);
    let paired = cli.pair(&uri).unwrap();
    assert_eq!(paired["status"], "direct");
    assert_eq!(paired["via"], live);
    // `info` replaced the offered list with the host's live candidates.
    assert_eq!(cli.paired.get(&hid).unwrap().direct, vec![live]);
    assert_eq!(
        cli.paired.get(&hid).unwrap().relay_list(),
        vec!["ws://127.0.0.1:3".to_string(), EXAMPLE_RELAY.to_string()]
    );
    host.host_stop();
}

#[test]
fn failed_connect_names_every_candidate_and_relay_in_order() {
    let id = Identity::generate().unwrap();
    let cli = client(true);
    give_tokens(&cli, &["ws://127.0.0.1:3", "ws://127.0.0.1:4/relay"]);
    let dial = Dial {
        host_id: id.host_id().into(),
        host_pub: *id.public_key(),
        direct: vec!["127.0.0.1:1".into(), "127.0.0.1:2".into()],
        relays: vec!["ws://127.0.0.1:3".into(), "ws://127.0.0.1:4/relay".into()],
        token: None,
        relay_tokens: Arc::clone(&cli.relay_tokens),
    };
    let t0 = std::time::Instant::now();
    let err = format!("{:#}", cli.rt.block_on(cli.dial(dial)).err().unwrap());
    eprintln!("{err} ({:?})", t0.elapsed());
    // Windows retries a refused loopback SYN for ~2 s, so a closed port
    // may show up as either refusal or the 1.2 s direct timeout.
    let parts = [
        "127.0.0.1:1: ",
        "127.0.0.1:2: ",
        "relay ws://127.0.0.1:3: unreachable from this network: TCP connect to 127.0.0.1:3",
        "relay ws://127.0.0.1:4/relay: unreachable from this network: TCP connect to 127.0.0.1:4",
    ];
    let timeout_prefix = format!(
        "timed out after {:.1} s",
        client::DIRECT_TIMEOUT.as_secs_f32()
    );
    for direct in ["127.0.0.1:1: ", "127.0.0.1:2: "] {
        let tail = &err[err.find(direct).unwrap() + direct.len()..];
        assert!(
            tail.starts_with("connection refused") || tail.starts_with(&timeout_prefix),
            "{err}"
        );
    }
    let mut at = 0;
    for p in parts {
        let i = err[at..]
            .find(p)
            .unwrap_or_else(|| panic!("missing {p:?} in order: {err}"));
        at += i + p.len();
    }
    assert!(err.starts_with(&format!("Cannot reach OwlPeer host {}", id.host_id())));
    // Direct ≤ 1.2 s, relays start once every direct candidate failed.
    assert!(t0.elapsed() < Duration::from_secs(12), "{:?}", t0.elapsed());

    // No relay configured anywhere: say exactly that.
    let bare = client(true);
    let dial = Dial {
        host_id: id.host_id().into(),
        host_pub: *id.public_key(),
        direct: vec!["127.0.0.1:1".into()],
        relays: vec![],
        token: None,
        relay_tokens: Arc::clone(&bare.relay_tokens),
    };
    let err = format!("{:#}", bare.rt.block_on(bare.dial(dial)).err().unwrap());
    assert!(
        err.starts_with("No relay configured; direct candidates failed: 127.0.0.1:1: "),
        "{err}"
    );
    // A relay URL without a token on this PC is never dialled.
    let dial = Dial {
        host_id: id.host_id().into(),
        host_pub: *id.public_key(),
        direct: vec![],
        relays: vec!["ws://127.0.0.1:3".into()],
        token: None,
        relay_tokens: Arc::clone(&bare.relay_tokens),
    };
    let err = format!("{:#}", bare.rt.block_on(bare.dial(dial)).err().unwrap());
    assert!(
        err.contains(
            "relay ws://127.0.0.1:3: relay token required: no token for this relay on this PC"
        ),
        "{err}"
    );
}

fn fast_timing() -> host::RelayTiming {
    host::RelayTiming {
        ping: Duration::from_millis(150),
        dead: Duration::from_millis(500),
        send: Duration::from_secs(1),
        backoff_min: Duration::from_millis(100),
        backoff_max: Duration::from_millis(200),
        stable: Duration::from_secs(60),
        room_check: Duration::from_millis(200),
        settle: Duration::from_millis(400),
    }
}

/// A relay that accepts the upgrade, then either swallows everything and
/// never answers (`silent`: half-open link behind a TUN proxy) or drops the
/// socket (`drop`). Counts registrations.
fn start_fake_relay(mode: &'static str) -> (String, Arc<AtomicUsize>, tokio::runtime::Runtime) {
    use tokio::io::AsyncReadExt as _;
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(1)
        .enable_all()
        .build()
        .unwrap();
    let listener = rt
        .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
        .unwrap();
    let port = listener.local_addr().unwrap().port();
    let count = Arc::new(AtomicUsize::new(0));
    let c2 = Arc::clone(&count);
    rt.spawn(async move {
        while let Ok((s, _)) = listener.accept().await {
            let count = Arc::clone(&c2);
            tokio::spawn(async move {
                let (mut r, mut w) = s.into_split();
                let Ok((_, key)) = ws::read_upgrade_request(&mut r).await else {
                    return;
                };
                let _ = ws::write_upgrade_accept(&mut w, &key).await;
                count.fetch_add(1, Ordering::SeqCst);
                if mode == "silent" {
                    let mut buf = [0u8; 4096];
                    while r.read(&mut buf).await.unwrap_or(0) > 0 {}
                } else {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
            });
        }
    });
    (format!("ws://127.0.0.1:{port}"), count, rt)
}

#[test]
fn relay_watchdog_reconnects_a_silent_or_dropped_relay() {
    for (mode, why) in [
        ("silent", "relay went silent"),
        ("drop", "the relay closed the connection"),
    ] {
        let (url, count, _rt) = start_fake_relay(mode);
        let node = PeerNode::open(&temp("watchdog")).unwrap();
        give_tokens(&node, &[&url]);
        node.set_relay_timing(fast_timing());
        node.host_start(HostConfig {
            port: 0,
            relays: vec![url.clone()],
            share_root: None,
            advertise: Some(vec![]),
            loopback_only: true,
        })
        .unwrap();
        let t0 = std::time::Instant::now();
        while count.load(Ordering::SeqCst) < 3 && t0.elapsed() < Duration::from_secs(15) {
            std::thread::sleep(Duration::from_millis(25));
        }
        let st = node.host_status();
        eprintln!(
            "{mode}: {} registrations in {:?}; last error: {}",
            count.load(Ordering::SeqCst),
            t0.elapsed(),
            st["relayLastError"]
        );
        assert!(count.load(Ordering::SeqCst) >= 3, "{mode}: {st}");
        let ep = &st["relays"][0];
        assert!(
            ep["lastError"].as_str().unwrap_or("").contains(why),
            "{mode}: {ep}"
        );
        assert!(st["relayLastError"].as_str().unwrap().contains(why));
        assert!(ep["lastErrorAt"].as_u64().unwrap() > 0);
        node.host_stop();
    }
}

#[test]
fn relay_failover_and_unreachable_state() {
    let (relay_url, _relay_rt) = start_test_relay();
    let dead = "ws://127.0.0.1:1".to_string();
    let node = PeerNode::open(&temp("failover")).unwrap();
    give_tokens(&node, &[&dead, &relay_url]);
    node.set_relay_timing(fast_timing());
    node.host_start(HostConfig {
        port: 0,
        relays: vec![dead.clone(), relay_url.clone()],
        share_root: Some(temp("failover-share")),
        advertise: Some(vec![]),
        loopback_only: true,
    })
    .unwrap();
    wait_relay_online(&node);
    let st = node.host_status();
    assert_eq!(st["relayUrl"], relay_url, "{st}");
    assert_eq!(st["relays"][0]["state"], "unreachable", "{st}");
    assert!(
        st["relays"][0]["error"]
            .as_str()
            .unwrap()
            .starts_with("Relay unreachable from this network: TCP connect to 127.0.0.1:1")
    );
    assert_eq!(st["relays"][1]["state"], "online");
    // The offer leads with the endpoint the host is registered on.
    let offer = node.host_offer(None).unwrap();
    assert_eq!(offer.relays, vec![relay_url.clone(), dead.clone()]);
    let cli = client(true);
    give_tokens(&cli, &[&relay_url]);
    let paired = cli.pair(&offer.to_uri()).unwrap();
    assert_eq!(
        (paired["status"].as_str(), paired["via"].as_str()),
        (Some("relay"), Some(relay_url.as_str()))
    );
    node.host_stop();

    // Primary online: every other endpoint gets its own verdict, and status
    // stays readable (regression: a status lock held across an update).
    // `site` is the homepage before the relay route is deployed.
    let (site, _site_rt) = start_html_site();
    let primary = PeerNode::open(&temp("primary")).unwrap();
    give_tokens(&primary, &[&dead, &site, &relay_url]);
    primary.set_relay_timing(fast_timing());
    primary
        .host_start(HostConfig {
            port: 0,
            relays: vec![dead.clone(), site.clone(), relay_url.clone()],
            share_root: None,
            advertise: Some(vec![]),
            loopback_only: true,
        })
        .unwrap();
    let st = wait_status(&primary, "endpoint verdicts", |st| {
        st["relays"][2]["state"] == "online"
            && st["relays"][0]["state"] == "unreachable"
            && st["relays"][1]["state"] == "error"
    });
    assert_eq!(st["relayState"], "online", "{st}");
    assert_eq!(st["relayError"], Value::Null, "{st}");
    let not_relay = st["relays"][1]["error"].as_str().unwrap();
    assert!(
        not_relay.contains("answered HTTP 200, text/html")
            && not_relay.contains("not the OwlPeer relay"),
        "{not_relay}"
    );
    assert_eq!(st["relays"][1]["reachable"], false);
    assert_eq!(
        primary.host_offer(None).unwrap().relays,
        vec![relay_url.clone(), dead.clone(), site.clone()]
    );
    primary.host_stop();

    // Only unreachable endpoints: an explicit state and message, and it
    // keeps retrying in the background.
    let lonely = PeerNode::open(&temp("unreach")).unwrap();
    give_tokens(&lonely, &[&dead]);
    lonely.set_relay_timing(fast_timing());
    lonely
        .host_start(HostConfig {
            port: 0,
            relays: vec![dead.clone()],
            share_root: None,
            advertise: Some(vec![]),
            loopback_only: true,
        })
        .unwrap();
    let mut st = lonely.host_status();
    for _ in 0..600 {
        st = lonely.host_status();
        if st["relays"][0]["failures"].as_u64().unwrap_or(0) >= 2 {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(st["relays"][0]["failures"].as_u64().unwrap() >= 2, "{st}");
    assert!(
        matches!(
            st["relayState"].as_str(),
            Some("unreachable" | "connecting")
        ),
        "{st}"
    );
    let err = st["relayLastError"].as_str().unwrap();
    assert!(
        err.contains("ws://127.0.0.1:1") && err.contains("TCP connect"),
        "{err}"
    );
    lonely.host_stop();
}

#[test]
fn relay_connect_tunnels_through_an_http_connect_proxy() {
    use tokio::io::AsyncWriteExt as _;
    let (relay_url, rt) = start_test_relay();
    let relay_port: u16 = relay_url.rsplit(':').next().unwrap().parse().unwrap();
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let listener = rt
        .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
        .unwrap();
    let proxy_port = listener.local_addr().unwrap().port();
    let seen2 = Arc::clone(&seen);
    rt.spawn(async move {
        while let Ok((mut s, _)) = listener.accept().await {
            let seen = Arc::clone(&seen2);
            tokio::spawn(async move {
                let Ok(head) = ws::read_http_head(&mut s).await else {
                    return;
                };
                let line = head.lines().next().unwrap_or("").to_string();
                lock(&seen).push(line.clone());
                if line.contains("deny.invalid") {
                    let _ = s
                        .write_all(b"HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n")
                        .await;
                    return;
                }
                // Map any requested host to the test relay.
                let Ok(mut up) = TcpStream::connect(("127.0.0.1", relay_port)).await else {
                    return;
                };
                let _ = s.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n").await;
                let _ = tokio::io::copy_bidirectional(&mut s, &mut up).await;
            });
        }
    });
    let proxy = proxy::ProxyEndpoint {
        host: "127.0.0.1".into(),
        port: proxy_port,
        auth: None,
        source: "test".into(),
    };
    // Through the tunnel the relay answers (503: no such host registered),
    // proving reachability; the proxy saw a CONNECT for the relay host.
    let url = ws::WsUrl::parse("ws://owl-relay.invalid:8080").unwrap();
    let e = rt
        .block_on(ws::connect_with(
            &url,
            "/ws?role=client&hostId=owl_AAAAAAAAAAAAAAAA",
            Some(proxy.clone()),
            Some(TEST_RELAY_TOKEN),
        ))
        .err()
        .unwrap();
    assert_eq!(e.http_status, Some(503), "{e}");
    assert!(!e.unreachable());
    assert_eq!(lock(&seen)[0], "CONNECT owl-relay.invalid:8080 HTTP/1.1");
    // A host registers through the same tunnel (signed upgrade, online).
    let q = Identity::generate()
        .unwrap()
        .relay_register_query(now_secs());
    let ok = rt.block_on(ws::connect_with(
        &url,
        &format!("/ws?{q}"),
        Some(proxy.clone()),
        Some(TEST_RELAY_TOKEN),
    ));
    assert_eq!(
        ok.unwrap().via_proxy.as_deref(),
        Some(&*format!("127.0.0.1:{proxy_port} (test)"))
    );
    // A refusing proxy is a proxy-stage, unreachable failure.
    let denied = ws::WsUrl::parse("wss://deny.invalid").unwrap();
    let e = rt
        .block_on(ws::connect_with(&denied, "/ws", Some(proxy), None))
        .err()
        .unwrap();
    assert_eq!(e.stage, ws::Stage::Proxy);
    assert!(e.unreachable() && e.msg.contains("407"), "{e}");
}

/// Second process of the two-process check: start
/// `owl-bridge --host --share-root=DIR --print-offer` in one process, then
/// `OWL_TEST_OFFER=<uri> [OWL_TEST_FORCE_RELAY=1] cargo test -- --ignored pair_with_external_offer`.
#[test]
#[ignore = "needs OWL_TEST_OFFER from a running owl-bridge --host"]
fn pair_with_external_offer() {
    let Ok(raw) = std::env::var("OWL_TEST_OFFER") else {
        eprintln!("OWL_TEST_OFFER not set; skipping");
        return;
    };
    let mut offer = Offer::parse(&raw).unwrap();
    eprintln!("offer direct={:?} relays={:?}", offer.direct, offer.relays);
    let force_relay = std::env::var("OWL_TEST_FORCE_RELAY").is_ok();
    if force_relay {
        offer.direct.clear();
    }
    let cli = client(true);
    if let Ok(t) = std::env::var("OWL_TEST_RELAY_TOKEN") {
        for r in &offer.relays {
            cli.set_relay_token(r, Some(&t)).unwrap();
        }
    }
    let t0 = std::time::Instant::now();
    let paired = cli
        .pair(&offer.to_uri())
        .unwrap_or_else(|e| panic!("{e:#}"));
    eprintln!(
        "paired: status={} via={} in {:?}",
        paired["status"],
        paired["via"],
        t0.elapsed()
    );
    if force_relay {
        assert_eq!(paired["status"], "relay");
    } else {
        assert_eq!(paired["status"], "direct");
    }
    let hid = offer.host_id.clone();
    eprintln!(
        "refreshed direct list: {:?}",
        cli.paired.get(&hid).unwrap().direct
    );
    let root = cli.list(&hid, "/").unwrap();
    eprintln!("listed {} entries at /", root.len());
    let work = temp("e2e-work");
    let body = pattern(4 * 1024 * 1024, 21);
    fs::write(work.join("e2e.bin"), &body).unwrap();
    let t1 = std::time::Instant::now();
    cli.upload(&hid, &work.join("e2e.bin"), "/owlpeer-e2e.bin", None)
        .unwrap();
    let up = t1.elapsed();
    let t2 = std::time::Instant::now();
    cli.download(&hid, "/owlpeer-e2e.bin", &work.join("back.bin"), None, true)
        .unwrap();
    let down = t2.elapsed();
    assert_eq!(fs::read(work.join("back.bin")).unwrap(), body);
    cli.delete(&hid, "/owlpeer-e2e.bin", false).unwrap();
    eprintln!("4 MiB upload {up:?}, download + SHA-256 verify {down:?}; deleted");
    cli.remove(&hid).unwrap();
    let _ = fs::remove_dir_all(&work);
}

fn strings(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

#[test]
fn peer_cli_parses_commands_and_flags() {
    let a = cli::parse_args(&strings(&[
        "--peer",
        "--config-dir=C:/x",
        "--relay=wss://a.example/r,wss://b.example",
        "--relay-token=tok_1",
        "--relay-only",
        "put",
        "owl_x",
        "C:/f.bin",
        "/f.bin",
    ]))
    .unwrap();
    assert_eq!(a.command, strings(&["put", "owl_x", "C:/f.bin", "/f.bin"]));
    assert_eq!(a.config_dir, Some(PathBuf::from("C:/x")));
    assert_eq!(a.relays, strings(&["wss://a.example/r", "wss://b.example"]));
    assert_eq!(a.relay_token.as_deref(), Some("tok_1"));
    assert!(a.relay_only && !a.direct_only);
    for bad in [
        &["--peer"][..],
        &["--peer", "get", "h", "/x"],
        &["--peer", "frob"],
        &["--peer", "--relay-only", "--direct-only", "hosts"],
        &["--peer", "--relay=ftp://x", "hosts"],
        &["--peer", "--relay-token=a b", "hosts"],
        &["--peer", "--bogus", "hosts"],
    ] {
        assert!(cli::parse_args(&strings(bad)).is_err(), "{bad:?}");
    }
}

#[test]
fn peer_cli_pairs_lists_and_transfers_direct_and_over_relay() {
    // Direct.
    let (host, share, uri) = loopback_host(None, true);
    let hid = host.identity().host_id().to_string();
    let cfg = format!("--config-dir={}", temp("cli-client").display());
    let run = |extra: &[&str]| -> Value {
        let mut v = vec!["--peer".to_string(), cfg.clone()];
        v.extend(extra.iter().map(|x| x.to_string()));
        cli::run(&v).unwrap_or_else(|e| panic!("{extra:?}: {e:#}"))
    };
    assert_eq!(run(&["pair", &uri])["status"], "direct");
    let work = temp("cli-work");
    let body = pattern(300_000, 7);
    fs::write(work.join("a.bin"), &body).unwrap();
    let up = run(&["put", &hid, work.join("a.bin").to_str().unwrap(), "/a.bin"]);
    assert_eq!(
        (up["bytes"].as_u64(), up["status"].as_str()),
        (Some(300_000), Some("direct"))
    );
    assert_eq!(fs::read(share.join("a.bin")).unwrap(), body);
    let ls = run(&["ls", &hid, "/"]);
    assert!(
        ls["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["name"] == "a.bin" && i["size"] == 300_000),
        "{ls}"
    );
    run(&["get", &hid, "/a.bin", work.join("b.bin").to_str().unwrap()]);
    assert_eq!(fs::read(work.join("b.bin")).unwrap(), body);
    run(&["mkdir", &hid, "/d"]);
    run(&["rm", &hid, "/a.bin"]);
    assert!(!share.join("a.bin").exists() && share.join("d").is_dir());
    assert_eq!(run(&["hosts"]).as_array().unwrap().len(), 1);
    host.host_stop();

    // Relay only, token from the command line (never printed back).
    let (relay_url, _rt) = start_test_relay();
    let node = PeerNode::open(&temp("cli-relay-host")).unwrap();
    give_tokens(&node, &[&relay_url]);
    node.host_start(HostConfig {
        port: 0,
        relays: vec![relay_url.clone()],
        share_root: Some(temp("cli-relay-share")),
        advertise: Some(vec!["127.0.0.1:0".into()]),
        loopback_only: true,
    })
    .unwrap();
    wait_relay_online(&node);
    let hid2 = node.identity().host_id().to_string();
    let uri = node.host_offer(None).unwrap().to_uri();
    let cfg2 = format!("--config-dir={}", temp("cli-client2").display());
    let with_token = |extra: &[&str]| -> Result<Value> {
        let mut v = strings(&["--peer", &cfg2, "--relay-only"]);
        v.push(format!("--relay-token={TEST_RELAY_TOKEN}"));
        v.extend(extra.iter().map(|x| x.to_string()));
        cli::run(&v)
    };
    let paired = with_token(&["pair", &uri]).unwrap();
    assert_eq!(paired["status"], "relay", "{paired}");
    assert!(!paired.to_string().contains(TEST_RELAY_TOKEN));
    let ls = with_token(&["ls", &hid2]).unwrap();
    assert!(ls["items"].is_array(), "{ls}");
    // A new process without the token: the relay path says why it fails.
    let err = format!(
        "{:#}",
        cli::run(&strings(&[
            "--peer",
            &cfg2,
            "--relay-only",
            "connect",
            &hid2
        ]))
        .unwrap_err()
    );
    assert!(err.contains("relay token required"), "{err}");
    node.host_stop();
}

#[test]
fn udp_discovery_replies_with_public_identity_only_and_no_secrets() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        let dir = temp("udp-disc");
        let id = Arc::new(Identity::load_or_create(&dir).unwrap());
        let auth = Arc::new(AuthorizedStore::open(&dir));
        let tokens = Arc::new(RelayTokens::default());
        let scope = host::Scope::new(None).unwrap();
        let shared = host::HostShared::new(Arc::clone(&id), "DeskPC".into(), scope, auth, tokens);
        shared.set_advertise_fixed(vec!["192.168.1.42:19427".into()]);
        let (secret_tok, secret_code) = shared.issue_token_pair(Duration::from_secs(600)).unwrap();

        let host_udp = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let disc_addr = host_udp.local_addr().unwrap();
        let task = tokio::spawn(host::discovery_loop(Arc::clone(&shared), host_udp, 19427));

        let client_udp = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let probe = json!({ "t": "owlpeer_discover_v1", "nonce": "n-7741" });
        client_udp
            .send_to(&serde_json::to_vec(&probe).unwrap(), disc_addr)
            .await
            .unwrap();

        let mut buf = [0u8; 2048];
        let (n, _) = tokio::time::timeout(Duration::from_secs(2), client_udp.recv_from(&mut buf))
            .await
            .unwrap()
            .unwrap();
        let raw = String::from_utf8(buf[..n].to_vec()).unwrap();
        let reply: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(reply["t"], "owlpeer_here_v1");
        assert_eq!(reply["nonce"], "n-7741");
        assert_eq!(reply["hostId"], id.host_id());
        assert_eq!(reply["name"], "DeskPC");
        assert_eq!(reply["pub"], id.public_b64());
        assert_eq!(reply["port"], 19427);
        assert_eq!(reply["direct"], json!(["192.168.1.42:19427"]));
        // Zero secret leakage invariant
        assert!(!raw.contains(&secret_tok));
        assert!(!raw.contains(&secret_code));
        task.abort();
    });
}

#[test]
fn six_digit_short_code_pairs_via_e2ee_and_is_single_use() {
    let (host, share, _full_uri) = loopback_host(None, true);
    fs::write(share.join("hello.txt"), b"paired by 6 digits").unwrap();

    let offer = host.host_offer(None).unwrap();
    assert_eq!(offer.short_code.len(), 6);
    assert!(offer.short_code.bytes().all(|b| b.is_ascii_digit()));

    // Client constructs an offer carrying ONLY the 6-digit short code (as from LAN discovery)
    let short_offer = Offer {
        host_id: offer.host_id.clone(),
        pub_key: offer.pub_key,
        direct: offer.direct.clone(),
        relays: vec![],
        token: offer.short_code.clone(),
        short_code: String::new(),
        name: offer.name.clone(),
    };
    let cli = client(false);
    let paired = cli
        .pair(&short_offer.to_uri())
        .expect("pair using 6-digit code");
    assert_eq!(paired["hostId"], offer.host_id);
    assert_eq!(paired["status"], "direct");

    // Reusing either the 6-digit code or the full token from a second device must fail (single-use)
    let intruder = client(false);
    assert!(intruder.pair(&short_offer.to_uri()).is_err());
    assert!(intruder.pair(&offer.to_uri()).is_err());

    host.host_stop();
}

#[test]
fn six_digit_short_code_revokes_offer_after_five_wrong_attempts() {
    let dir = temp("brute-host");
    let id = Arc::new(Identity::load_or_create(&dir).unwrap());
    let auth = Arc::new(AuthorizedStore::open(&dir));
    let tokens = Arc::new(RelayTokens::default());
    let scope = host::Scope::new(None).unwrap();
    let shared = host::HostShared::new(id, "VaultPC".into(), scope, auth, tokens);

    let (full_tok, code) = shared.issue_token_pair(Duration::from_secs(600)).unwrap();
    let wrong_code = if code == "000000" { "999999" } else { "000000" };
    let attacker_pub = [7u8; 32];

    // 4 wrong attempts: still rejected, offer remains alive
    for _ in 0..4 {
        assert!(!crypto::HostAuth::admit(
            shared.as_ref(),
            &attacker_pub,
            Some(wrong_code)
        ));
    }
    assert!(crypto::HostAuth::admit(
        shared.as_ref(),
        &attacker_pub,
        Some(&code)
    ));

    // 5th wrong attempt triggers immediate invalidation of BOTH short code and full token
    assert!(!crypto::HostAuth::admit(
        shared.as_ref(),
        &attacker_pub,
        Some(wrong_code)
    ));
    assert!(!crypto::HostAuth::admit(
        shared.as_ref(),
        &attacker_pub,
        Some(&code)
    ));
    assert!(!crypto::HostAuth::admit(
        shared.as_ref(),
        &attacker_pub,
        Some(&full_tok)
    ));
}

#[test]
fn bidirectional_reverse_registration_adds_mobile_peer_to_pc_paired_store_and_allows_browse() {
    // 1. Start PC Host
    let (pc, _pc_share, pc_uri) = loopback_host(None, true);
    let pc_hid = pc.identity().host_id().to_string();

    // 2. Start simulated Mobile PeerNode acting as BOTH client & mobile Host
    let mobile = PeerNode::open(&temp("mobile-cfg")).unwrap();
    let mobile_storage = temp("mobile-storage");
    fs::create_dir_all(mobile_storage.join("DCIM")).unwrap();
    fs::write(
        mobile_storage.join("DCIM").join("IMG_001.jpg"),
        b"mobile-photo-bytes",
    )
    .unwrap();
    mobile
        .host_start(HostConfig {
            port: 0,
            relays: vec![],
            share_root: Some(mobile_storage.clone()),
            advertise: Some(vec!["127.0.0.1:0".into()]),
            loopback_only: true,
        })
        .unwrap();
    let mobile_port = mobile.host_port().expect("mobile host port");
    let mobile_hid = mobile.identity().host_id().to_string();

    // Mobile authorizes PC's public key before reverse-registering
    mobile
        .authorized
        .add(pc.identity().public_key(), "Test Host")
        .unwrap();

    // 3. Mobile pairs with PC via QR / 6-digit offer URI, then sends `register_reverse`
    let paired = mobile.pair(&pc_uri).unwrap();
    assert_eq!(paired["hostId"], pc_hid);
    let (rev_resp, _) = mobile
        .call(
            &pc_hid,
            json!({
                "op": "register_reverse",
                "name": "我的 Android 手机",
                "port": mobile_port,
                "direct": [format!("127.0.0.1:{mobile_port}")],
            }),
        )
        .expect("register_reverse should succeed over authenticated session");
    assert_eq!(rev_resp["ok"], true);
    assert_eq!(rev_resp["hostId"], mobile_hid);
    assert_eq!(rev_resp["name"], "我的 Android 手机");

    // 4. PC's paired store IMMEDIATELY contains the phone (powers PC's left REMOTE sidebar)
    let pc_paired = pc.paired_list();
    let phone_entry = pc_paired
        .as_array()
        .expect("paired_list must be JSON array")
        .iter()
        .find(|p| p["hostId"] == mobile_hid)
        .expect("phone must appear in PC paired_list immediately");
    assert_eq!(phone_entry["name"], "我的 Android 手机");

    // 5. PC connects directly back to Mobile Host and browses & reads mobile files!
    let dcim = pc.list(&mobile_hid, "/DCIM").unwrap();
    assert!(dcim.iter().any(|it| it.name == "IMG_001.jpg"));
    let out_file = temp("pc-dl").join("IMG_001.jpg");
    pc.download(&mobile_hid, "/DCIM/IMG_001.jpg", &out_file, None, true)
        .unwrap();
    assert_eq!(fs::read(&out_file).unwrap(), b"mobile-photo-bytes");

    mobile.host_stop();
    pc.host_stop();
}

#[test]
fn pc_to_pc_pair_auto_reverse_registers_when_both_hosts_run() {
    let dir_a = temp("pc-a-root");
    let dir_b = temp("pc-b-root");
    fs::write(dir_a.join("from-a.txt"), b"hello-from-pc-a").unwrap();
    fs::write(dir_b.join("from-b.txt"), b"hello-from-pc-b").unwrap();

    let pc_a = PeerNode::open(&temp("pc-a-node")).unwrap();
    let pc_b = PeerNode::open(&temp("pc-b-node")).unwrap();
    let a_hid = pc_a.identity().host_id();
    let b_hid = pc_b.identity().host_id();

    let st_a = pc_a
        .host_start(HostConfig {
            port: 0,
            relays: vec![],
            share_root: Some(dir_a.clone()),
            advertise: Some(vec!["127.0.0.1:0".into()]),
            loopback_only: true,
        })
        .unwrap();
    let st_b = pc_b
        .host_start(HostConfig {
            port: 0,
            relays: vec![],
            share_root: Some(dir_b.clone()),
            advertise: Some(vec!["127.0.0.1:0".into()]),
            loopback_only: true,
        })
        .unwrap();
    let _port_a = st_a["port"].as_u64().unwrap() as u16;
    let _port_b = st_b["port"].as_u64().unwrap() as u16;
    let b_uri = pc_b.host_offer(None).unwrap().to_uri();

    // PC A pairs with PC B using a single offer — no manual second pair!
    let paired_b = pc_a.pair(&b_uri).unwrap();
    assert_eq!(paired_b["hostId"], b_hid);

    // PC B's paired_list AUTOMATICALLY contains PC A so PC B's REMOTE sidebar shows PC A!
    let b_paired = pc_b.paired_list();
    let a_on_b = b_paired
        .as_array()
        .expect("paired_list array")
        .iter()
        .find(|p| p["hostId"] == a_hid)
        .expect("PC A must auto-register into PC B's paired_list");
    assert!(!a_on_b["name"].as_str().unwrap_or("").is_empty());

    // PC B can immediately browse PC A without a second offer.
    let a_entries = pc_b.list(a_hid, "/").unwrap();
    assert!(a_entries.iter().any(|it| it.name == "from-a.txt"));

    pc_a.host_stop();
    pc_b.host_stop();
}

// ===========================================================================
// Wave C1: OwlPeer v2 + Self-Hosted Zero-Knowledge Blind Relay (`owl-relayd`)
// ===========================================================================

use std::time::Instant;

fn temp_dir(name: &str) -> PathBuf {
    let p = std::env::temp_dir().join("owlpeer-v2-tests").join(format!(
        "{}-{name}-{}",
        std::process::id(),
        now_nanos()
    ));
    fs::create_dir_all(&p).unwrap();
    p
}

fn start_real_relayd(
    secret: &str,
    wire_tap: Option<Arc<owl_relayd::WireTap>>,
) -> (String, owl_relayd::RelayHandle, tokio::runtime::Runtime) {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let handle = rt
        .block_on(owl_relayd::spawn_relay_server(owl_relayd::RelayConfig {
            listen: "127.0.0.1:0".into(),
            udp_stun: Some("127.0.0.1:0".into()),
            secret: Some(secret.into()),
            wire_tap,
            ..Default::default()
        }))
        .unwrap();
    let url = handle.ws_url();
    (url, handle, rt)
}

#[test]
fn owlpeer_v2_zero_knowledge_wire_capture_over_owl_relayd() {
    let secret = "owl-relayd-zk-audit-secret-2026";
    let tap = owl_relayd::WireTap::new();
    let (relay_url, _relay, _rt) = start_real_relayd(secret, Some(Arc::clone(&tap)));

    let host_share = temp_dir("v2-zk-share");
    fs::create_dir_all(host_share.join("保密目录")).unwrap();
    let host_node = PeerNode::open(&temp_dir("v2-zk-host")).unwrap();
    let client_node = PeerNode::open(&temp_dir("v2-zk-client")).unwrap();
    host_node.set_relay_token(&relay_url, Some(secret)).unwrap();
    client_node
        .set_relay_token(&relay_url, Some(secret))
        .unwrap();
    client_node.set_relay_only(true);

    host_node
        .host_start(HostConfig {
            port: 0,
            relays: vec![relay_url.clone()],
            share_root: Some(host_share.clone()),
            advertise: Some(vec![]),
            loopback_only: true,
        })
        .unwrap();
    wait_status(&host_node, "owl-relayd online", |st| {
        st["relayState"] == "online"
    });

    let offer = host_node.host_offer(Some("SecretVaultHost")).unwrap();
    let pair_code = offer.short_code.clone();
    let pair_token = offer.token.clone();
    let offer_uri = offer.to_uri();

    let paired = client_node.pair(&offer_uri).unwrap();
    assert_eq!(paired["status"], "relay");

    // Upload a sensitive CJK filename + secret payload through blind owl-relayd
    let src_dir = temp_dir("v2-zk-src");
    let local_src = src_dir.join("机密报表_2026.xlsx");
    let mut payload = vec![0xA5u8; 320 * 1024];
    let marker = b"CONFIDENTIAL_QUARTERLY_LEDGER_99887766";
    payload[1024..1024 + marker.len()].copy_from_slice(marker);
    fs::write(&local_src, &payload).unwrap();

    let remote_rel = "/保密目录/机密报表_2026.xlsx";
    let uploaded = client_node
        .upload(&offer.host_id, &local_src, remote_rel, None)
        .unwrap();
    assert_eq!(uploaded, payload.len() as u64);

    // Arrival auto-decrypted and matches byte-for-byte on host disk
    let arrived = host_share.join("保密目录").join("机密报表_2026.xlsx");
    assert_eq!(fs::read(&arrived).unwrap(), payload);

    // Download back through owl-relayd and verify byte-for-byte SHA-256
    let dl_dest = src_dir.join("downloaded_报表.xlsx");
    let downloaded = client_node
        .download(&offer.host_id, remote_rel, &dl_dest, None, true)
        .unwrap();
    assert_eq!(downloaded, payload.len() as u64);
    assert_eq!(fs::read(&dl_dest).unwrap(), payload);

    // ADVERSARIAL ZERO-KNOWLEDGE WIRE CAPTURE AUDIT:
    let snap = tap.snapshot();
    assert!(
        snap.http_requests
            .iter()
            .any(|r| r.contains("/v2/ws?role=host&room=")),
        "host must use blind v2 room URL: {:?}",
        snap.http_requests
    );
    assert!(
        snap.http_requests
            .iter()
            .any(|r| r.contains("/v2/ws?role=client&room=")),
        "client must use blind v2 room URL: {:?}",
        snap.http_requests
    );
    assert!(
        snap.total_binary_bytes > payload.len() as u64,
        "encrypted binary traffic must have traversed owl-relayd"
    );

    // Zero plaintext metadata, keys, pairing secrets, relay Bearer/secret, filenames, or file content anywhere on wire!
    let forbidden: Vec<(&str, Vec<u8>)> = vec![
        ("host_id", offer.host_id.as_bytes().to_vec()),
        (
            "host_pub_b64",
            host_node.identity().public_b64().into_bytes(),
        ),
        (
            "client_pub_b64",
            client_node.identity().public_b64().into_bytes(),
        ),
        ("pair_token", pair_token.into_bytes()),
        ("pair_code", pair_code.into_bytes()),
        ("authorization_header", b"Authorization:".to_vec()),
        ("bearer_token_prefix", b"Bearer ".to_vec()),
        ("relay_secret_plaintext", secret.as_bytes().to_vec()),
        ("cjk_dir", "保密目录".as_bytes().to_vec()),
        ("cjk_filename", "机密报表_2026.xlsx".as_bytes().to_vec()),
        ("cjk_stem", "机密报表".as_bytes().to_vec()),
        ("xlsx_ext", b".xlsx".to_vec()),
        ("payload_marker", marker.to_vec()),
        ("v1_json_cpub", b"\"cpub\"".to_vec()),
        ("v1_json_shello", b"\"shello\"".to_vec()),
    ];
    for (label, needle) in forbidden {
        assert!(
            !tap.contains_bytes(&needle),
            "ZERO-KNOWLEDGE VIOLATION: relay wiretap saw plaintext {label}!"
        );
    }

    host_node.host_stop();
}

#[test]
fn owlpeer_v2_aead_rejects_one_bit_tamper_on_manifest_and_chunk() {
    let master = [0x33u8; 32];
    let nonce = [0x77u8; 16];
    let tid = [0x11u8; 16];
    for cipher in [
        v2_transfer::TransferCipher::Aes256Gcm,
        v2_transfer::TransferCipher::ChaCha20Poly1305,
    ] {
        let aead = v2_transfer::FileAead::derive(&master, &nonce, tid, cipher, true).unwrap();
        let manifest = v2_transfer::EncryptedManifest {
            file_name: "secret.docx".into(),
            rel_path: "/secret.docx".into(),
            file_size: 4096,
            chunk_size: v2_transfer::CHUNK_V2 as u32,
            total_chunks: 1,
            mtime: 1_765_000_000,
            permissions: 0o644,
            expected_sha256: "00".repeat(32),
            cipher,
        };
        let sealed_m = aead.seal_manifest(1, &manifest).unwrap();
        // 4 KiB padding envelope: 17B header + 4096B padded plaintext + 16B AEAD tag
        assert_eq!(sealed_m.len(), 17 + 4096 + 16);
        assert_eq!(aead.open_manifest(&sealed_m).unwrap().1, manifest);

        // 1-bit flip in manifest ciphertext -> 100% AEAD rejection
        let mut bad_m = sealed_m.clone();
        bad_m[40] ^= 0x01;
        assert!(aead.open_manifest(&bad_m).is_err());

        // 1-bit flip in manifest auth tag -> 100% AEAD rejection
        let mut bad_m_tag = sealed_m.clone();
        let last = bad_m_tag.len() - 1;
        bad_m_tag[last] ^= 0x80;
        assert!(aead.open_manifest(&bad_m_tag).is_err());

        // 1-bit flip in chunk payload, tag, and chunk_idx AAD -> 100% AEAD rejection
        let chunk_plain = vec![0x5Au8; 64 * 1024];
        let sealed_c = aead.seal_chunk(1, 0, true, &chunk_plain).unwrap();
        assert_eq!(aead.open_chunk(&sealed_c).unwrap().3, chunk_plain);

        let mut bad_c = sealed_c.clone();
        bad_c[200] ^= 0x01;
        assert!(aead.open_chunk(&bad_c).is_err());

        let mut bad_c_aad = sealed_c.clone();
        bad_c_aad[12] ^= 0x01; // flip chunk_idx AAD bit
        assert!(aead.open_chunk(&bad_c_aad).is_err());
    }

    // End-to-end tampered chunk injection on live host leaves destination untouched
    let share = temp_dir("v2-tamper-share");
    let host_node = PeerNode::open(&temp_dir("v2-tamper-host")).unwrap();
    let cli_node = PeerNode::open(&temp_dir("v2-tamper-cli")).unwrap();
    host_node
        .host_start(HostConfig {
            port: 0,
            relays: vec![],
            share_root: Some(share.clone()),
            advertise: Some(vec!["127.0.0.1:0".into()]),
            loopback_only: true,
        })
        .unwrap();
    let offer = host_node.host_offer(None).unwrap();
    cli_node.pair(&offer.to_uri()).unwrap();
    let sess = cli_node.session(&offer.host_id).unwrap();

    let tid = [0x44u8; 16];
    let tid_hex = host::hex(&tid);
    let nonce = [0x55u8; 16];
    let aead = v2_transfer::FileAead::derive(
        &sess.session_master,
        &nonce,
        tid,
        v2_transfer::TransferCipher::Aes256Gcm,
        true,
    )
    .unwrap();
    let manifest = v2_transfer::EncryptedManifest {
        file_name: "clean.bin".into(),
        rel_path: "/clean.bin".into(),
        file_size: 16,
        chunk_size: v2_transfer::CHUNK_V2 as u32,
        total_chunks: 1,
        mtime: 0,
        permissions: 0o644,
        expected_sha256: "aa".repeat(32),
        cipher: v2_transfer::TransferCipher::Aes256Gcm,
    };
    let sealed_m = aead.seal_manifest(1, &manifest).unwrap();
    cli_node
        .rt
        .block_on(sess.call(
            json!({
                "op": "v2_put_begin",
                "transferId": tid_hex,
                "nonce": b64(&nonce),
                "cipher": "aes-256-gcm",
                "streamId": 1,
            }),
            &sealed_m,
        ))
        .unwrap();
    let mut bad_chunk = aead.seal_chunk(1, 0, true, b"0123456789abcdef").unwrap();
    bad_chunk[20] ^= 0x01;
    let chunk_res = cli_node.rt.block_on(sess.call(
        json!({ "op": "v2_put_chunk", "transferId": tid_hex }),
        &bad_chunk,
    ));
    assert!(chunk_res.is_err(), "tampered chunk must fail AEAD on host");
    assert!(
        !share.join("clean.bin").exists(),
        "corrupted destination file must never be finalized"
    );
    host_node.host_stop();
}

#[test]
fn owlpeer_v2_auto_fallback_from_blocked_p2p_to_owl_relayd_under_2s() {
    let secret = "fallback-secret-999";
    let (relay_url, _relay, _rt) = start_real_relayd(secret, None);

    let host_share = temp_dir("v2-fb-share");
    let host_node = PeerNode::open(&temp_dir("v2-fb-host")).unwrap();
    let cli_node = PeerNode::open(&temp_dir("v2-fb-cli")).unwrap();
    host_node.set_relay_token(&relay_url, Some(secret)).unwrap();
    cli_node.set_relay_token(&relay_url, Some(secret)).unwrap();

    // Advertise a blocked/unreachable direct port alongside real owl-relayd
    host_node
        .host_start(HostConfig {
            port: 0,
            relays: vec![relay_url.clone()],
            share_root: Some(host_share.clone()),
            advertise: Some(vec!["127.0.0.1:1".into()]),
            loopback_only: true,
        })
        .unwrap();
    wait_status(&host_node, "relay online", |st| {
        st["relayState"] == "online"
    });

    let offer_uri = host_node.host_offer(None).unwrap().to_uri();
    let t0 = Instant::now();
    let paired = cli_node.pair(&offer_uri).unwrap();
    let elapsed = t0.elapsed();
    assert_eq!(paired["status"], "relay");
    assert!(
        elapsed <= Duration::from_millis(2000),
        "P2P blocked -> owl-relayd fallback took {:?}, expected <= 2.0s",
        elapsed
    );

    // Also verify STUN reflexive discovery endpoint on owl-relayd
    let stun = cli_node
        .rt
        .block_on(client::discover_stun_endpoint(&relay_url, Some(secret)));
    assert!(
        stun.as_deref().is_some_and(|s| s.starts_with("127.0.0.1:")),
        "expected reflexive STUN address, got {stun:?}"
    );
    host_node.host_stop();
}

#[test]
fn owlpeer_v2_disconnect_at_50_percent_and_resume_remaining_chunks() {
    let secret = "resume-secret-42";
    let (relay_url, _relay, _rt) = start_real_relayd(secret, None);

    let host_share = temp_dir("v2-res-share");
    let host_node = PeerNode::open(&temp_dir("v2-res-host")).unwrap();
    let cli_node = PeerNode::open(&temp_dir("v2-res-cli")).unwrap();
    host_node.set_relay_token(&relay_url, Some(secret)).unwrap();
    cli_node.set_relay_token(&relay_url, Some(secret)).unwrap();
    cli_node.set_relay_only(true);

    host_node
        .host_start(HostConfig {
            port: 0,
            relays: vec![relay_url.clone()],
            share_root: Some(host_share.clone()),
            advertise: Some(vec![]),
            loopback_only: true,
        })
        .unwrap();
    wait_status(&host_node, "relay online", |st| {
        st["relayState"] == "online"
    });
    let offer = host_node.host_offer(None).unwrap();
    cli_node.pair(&offer.to_uri()).unwrap();

    // 4.5 MiB payload -> 5 chunks (1 MiB each)
    let src_dir = temp_dir("v2-res-src");
    let src_file = src_dir.join("large_archive.bin");
    let total_len = 4 * 1024 * 1024 + 512 * 1024;
    let payload: Vec<u8> = (0..total_len)
        .map(|i| ((i * 31 + 17) & 0xFF) as u8)
        .collect();
    fs::write(&src_file, &payload).unwrap();

    // Phase 1: Interrupt after 2 of 5 chunks (~44%) and hard-disconnect session!
    let first_attempt = cli_node.upload_v2(
        &offer.host_id,
        &src_file,
        "/large_archive.bin",
        v2_transfer::TransferCipher::ChaCha20Poly1305,
        None,
        Some(2),
    );
    assert!(first_attempt.is_err());
    cli_node.disconnect(&offer.host_id);
    std::thread::sleep(Duration::from_millis(80));
    assert!(
        !host_share.join("large_archive.bin").exists(),
        "incomplete upload must not be finalized"
    );
    assert!(
        host_share.join(".owlpeer-staging").exists(),
        "staging files must survive disconnect for 24h resume"
    );

    // Phase 2: Reconnect and resume — ONLY the remaining 3 chunks must be transmitted!
    let (sz, chunks_sent) = cli_node
        .upload_v2(
            &offer.host_id,
            &src_file,
            "/large_archive.bin",
            v2_transfer::TransferCipher::ChaCha20Poly1305,
            None,
            None,
        )
        .unwrap();
    assert_eq!(sz, total_len as u64);
    assert_eq!(
        chunks_sent, 3,
        "breakpoint resume must skip 2 completed chunks and send only 3 remaining"
    );
    assert_eq!(
        v2_transfer::sha256_file(&host_share.join("large_archive.bin")).unwrap(),
        v2_transfer::sha256_file(&src_file).unwrap()
    );
    assert!(
        !host_share.join(".owlpeer-staging").exists(),
        "empty staging dir cleaned up after commit"
    );
    host_node.host_stop();
}

#[test]
fn owlpeer_v2_handle_pooling_one_open_per_file_and_throughput() {
    let secret = "bench-secret-777";
    let (relay_url, _relay, _rt) = start_real_relayd(secret, None);

    let host_share = temp_dir("v2-perf-share");
    let host_node = PeerNode::open(&temp_dir("v2-perf-host")).unwrap();
    let cli_node = PeerNode::open(&temp_dir("v2-perf-cli")).unwrap();
    host_node.set_relay_token(&relay_url, Some(secret)).unwrap();
    cli_node.set_relay_token(&relay_url, Some(secret)).unwrap();

    host_node
        .host_start(HostConfig {
            port: 0,
            relays: vec![relay_url.clone()],
            share_root: Some(host_share.clone()),
            advertise: Some(vec!["127.0.0.1:0".into()]),
            loopback_only: true,
        })
        .unwrap();
    wait_status(&host_node, "relay online", |st| {
        st["relayState"] == "online"
    });
    let offer = host_node.host_offer(None).unwrap();
    cli_node.pair(&offer.to_uri()).unwrap();

    // 16 MiB file (16 chunks of 1 MiB)
    let total_bytes = 16 * 1024 * 1024usize;
    let data: Vec<u8> = (0..total_bytes).map(|i| ((i * 13) & 0xFF) as u8).collect();
    fs::write(host_share.join("perf16m.bin"), &data).unwrap();
    let dl_dir = temp_dir("v2-perf-dl");

    // 1. Direct TCP download: measure THIS host's isolated open handle count (must be exactly 1!)
    let opens_before = host_node.host_file_opens();
    let t_dir = Instant::now();
    cli_node
        .download(
            &offer.host_id,
            "/perf16m.bin",
            &dl_dir.join("direct.bin"),
            None,
            true,
        )
        .unwrap();
    let direct_ms = t_dir.elapsed().as_secs_f64() * 1000.0;
    let opens_after = host_node.host_file_opens();
    assert_eq!(
        opens_after - opens_before,
        1,
        "16-chunk download must open host file handle exactly ONCE on this host"
    );

    // 2. Forced self-hosted owl-relayd E2EE download
    cli_node.disconnect(&offer.host_id);
    cli_node.set_relay_only(true);
    let t_rel = Instant::now();
    cli_node
        .download(
            &offer.host_id,
            "/perf16m.bin",
            &dl_dir.join("relay.bin"),
            None,
            true,
        )
        .unwrap();
    let relay_ms = t_rel.elapsed().as_secs_f64() * 1000.0;

    let direct_mbps = 16.0 / (direct_ms / 1000.0);
    let relay_mbps = 16.0 / (relay_ms / 1000.0);
    let profile = if cfg!(debug_assertions) {
        "debug"
    } else {
        "release"
    };
    println!(
        "OwlPeer v2 16MiB E2EE ({profile}) | Direct: {:.1} MB/s ({:.1} ms, 1 file open) | owl-relayd: {:.1} MB/s ({:.1} ms)",
        direct_mbps, direct_ms, relay_mbps, relay_ms
    );
    host_node.host_stop();
}

#[test]
fn owlpeer_v2_refuses_client_nonce_reuse_and_oom_manifest_bounds() {
    // 1. Hard OOM bounds validation on `chunk_size`, `total_chunks`, `file_size`, and persisted bitmap.
    let base = v2_transfer::EncryptedManifest {
        file_name: "evil.bin".into(),
        rel_path: "/evil.bin".into(),
        file_size: 4096,
        chunk_size: 4096,
        total_chunks: 1,
        mtime: 0,
        permissions: 0o644,
        expected_sha256: "00".repeat(32),
        cipher: v2_transfer::TransferCipher::Aes256Gcm,
    };
    assert!(base.validate().is_ok());

    for bad in [
        v2_transfer::EncryptedManifest {
            chunk_size: 0,
            ..base.clone()
        },
        v2_transfer::EncryptedManifest {
            chunk_size: v2_transfer::MIN_CHUNK_V2 - 1,
            ..base.clone()
        },
        v2_transfer::EncryptedManifest {
            chunk_size: v2_transfer::MAX_CHUNK_V2 + 1,
            ..base.clone()
        },
        v2_transfer::EncryptedManifest {
            file_size: u64::MAX,
            total_chunks: u64::MAX,
            ..base.clone()
        },
        v2_transfer::EncryptedManifest {
            file_size: (v2_transfer::MAX_TOTAL_CHUNKS_V2 + 1) * 4096,
            total_chunks: v2_transfer::MAX_TOTAL_CHUNKS_V2 + 1,
            ..base.clone()
        },
        v2_transfer::EncryptedManifest {
            total_chunks: 999, // inconsistent with file_size / chunk_size
            ..base.clone()
        },
    ] {
        assert!(
            bad.validate().is_err(),
            "must reject invalid manifest {bad:?}"
        );
        assert!(
            v2_transfer::ResumeBitmap::try_new(
                "00".repeat(16),
                "nonce".into(),
                "evil.bin".into(),
                &bad,
                100
            )
            .is_err(),
            "ResumeBitmap::try_new must refuse OOM / invalid manifest without allocating"
        );
        // Even if sealed under a valid AEAD key, `open_manifest` MUST reject it!
        let aead = v2_transfer::FileAead::derive(
            &[0x11u8; 32],
            &[0x22u8; 16],
            [0x33u8; 16],
            v2_transfer::TransferCipher::Aes256Gcm,
            true,
        )
        .unwrap();
        let sealed = aead.seal_manifest(1, &bad).unwrap();
        assert!(
            aead.open_manifest(&sealed).is_err(),
            "open_manifest must enforce bounds validation"
        );
    }

    // 2. Live host `v2_get_begin` / `v2_get_chunk`: host-authoritative nonce & single-use chunk enforcement.
    let share = temp_dir("v2-nonce-share");
    let data = vec![0x42u8; 12_000];
    fs::write(share.join("secret.bin"), &data).unwrap();
    let host_node = PeerNode::open(&temp_dir("v2-nonce-host")).unwrap();
    let cli_node = PeerNode::open(&temp_dir("v2-nonce-cli")).unwrap();
    host_node
        .host_start(HostConfig {
            port: 0,
            relays: vec![],
            share_root: Some(share.clone()),
            advertise: Some(vec!["127.0.0.1:0".into()]),
            loopback_only: true,
        })
        .unwrap();
    let offer = host_node.host_offer(None).unwrap();
    cli_node.pair(&offer.to_uri()).unwrap();
    let sess = cli_node.session(&offer.host_id).unwrap();

    let tid_hex = host::hex(&[0xABu8; 16]);
    let client_forged_nonce = b64(&[0xEEu8; 16]);
    let (begin_resp, _) = cli_node
        .rt
        .block_on(sess.call(
            json!({
                "op": "v2_get_begin",
                "path": "/secret.bin",
                "transferId": tid_hex,
                "nonce": client_forged_nonce, // host MUST ignore this and generate its own!
                "cipher": "aes-256-gcm",
                "streamId": 1,
                "chunkSize": 4096,
            }),
            &[],
        ))
        .unwrap();
    let host_nonce = begin_resp["nonce"].as_str().expect("host-generated nonce");
    assert_ne!(
        host_nonce, client_forged_nonce,
        "host must generate its own authoritative nonce and never echo client-supplied nonce"
    );

    // Passing a client nonce to `v2_get_chunk` MUST be refused!
    let err_nonce = cli_node.rt.block_on(sess.call(
        json!({
            "op": "v2_get_chunk",
            "transferId": tid_hex,
            "nonce": client_forged_nonce,
            "chunkIdx": 0,
        }),
        &[],
    ));
    assert!(
        err_nonce.is_err(),
        "v2_get_chunk must reject client-supplied nonce"
    );

    // First request for chunk 0 succeeds; re-requesting chunk 0 MUST be refused (zero AEAD nonce reuse)!
    cli_node
        .rt
        .block_on(sess.call(
            json!({
                "op": "v2_get_chunk",
                "transferId": tid_hex,
                "chunkIdx": 0,
            }),
            &[],
        ))
        .unwrap();
    let err_dup = cli_node.rt.block_on(sess.call(
        json!({
            "op": "v2_get_chunk",
            "transferId": tid_hex,
            "chunkIdx": 0,
        }),
        &[],
    ));
    assert!(
        err_dup.is_err(),
        "v2_get_chunk must refuse encrypting the same chunk index twice under one key"
    );

    // Out-of-range chunk index MUST be refused!
    let err_oob = cli_node.rt.block_on(sess.call(
        json!({
            "op": "v2_get_chunk",
            "transferId": tid_hex,
            "chunkIdx": 999,
        }),
        &[],
    ));
    assert!(err_oob.is_err());

    host_node.host_stop();
}
