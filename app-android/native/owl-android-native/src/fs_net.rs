use base64::Engine as _;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, ToSocketAddrs, UdpSocket};
use std::path::Path;
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const STREAM_BUF_BYTES: usize = 256 * 1024;
pub const DISCOVERY_UDP_PORT: u16 = 19428;

static NEXT_CONN_ID: AtomicI32 = AtomicI32::new(1);
static TCP_POOL: OnceLock<Mutex<HashMap<i32, Arc<Mutex<TcpStream>>>>> = OnceLock::new();

fn pool() -> &'static Mutex<HashMap<i32, Arc<Mutex<TcpStream>>>> {
    TCP_POOL.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn copy_file_streaming(src: &str, dst: &str) -> Value {
    let src_path = Path::new(src);
    let dst_path = Path::new(dst);
    if !src_path.is_file() {
        return json!({ "ok": false, "error": format!("source file not found: {src}") });
    }
    if let Some(parent) = dst_path.parent()
        && !parent.as_os_str().is_empty()
        && let Err(err) = fs::create_dir_all(parent)
    {
        return json!({ "ok": false, "error": format!("failed to create destination dir: {err}") });
    }

    let mut reader = match File::open(src_path) {
        Ok(f) => f,
        Err(err) => return json!({ "ok": false, "error": format!("open source failed: {err}") }),
    };
    let mut writer = match File::create(dst_path) {
        Ok(f) => f,
        Err(err) => {
            return json!({ "ok": false, "error": format!("create destination failed: {err}") });
        }
    };

    let mut buf = vec![0u8; STREAM_BUF_BYTES];
    let mut total: u64 = 0;
    loop {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if let Err(err) = writer.write_all(&buf[..n]) {
                    let _ = fs::remove_file(dst_path);
                    return json!({ "ok": false, "error": format!("write failed: {err}") });
                }
                total += n as u64;
            }
            Err(err) => {
                let _ = fs::remove_file(dst_path);
                return json!({ "ok": false, "error": format!("read failed: {err}") });
            }
        }
    }
    if let Err(err) = writer.flush() {
        return json!({ "ok": false, "error": format!("flush failed: {err}") });
    }
    json!({ "ok": true, "bytes": total })
}

pub fn move_file_streaming(src: &str, dst: &str) -> Value {
    let src_path = Path::new(src);
    let dst_path = Path::new(dst);
    if !src_path.exists() {
        return json!({ "ok": false, "error": format!("source path not found: {src}") });
    }
    if let Some(parent) = dst_path.parent()
        && !parent.as_os_str().is_empty()
        && let Err(err) = fs::create_dir_all(parent)
    {
        return json!({ "ok": false, "error": format!("failed to create destination dir: {err}") });
    }
    if fs::rename(src_path, dst_path).is_ok() {
        let bytes = fs::metadata(dst_path).map(|m| m.len()).unwrap_or(0);
        return json!({ "ok": true, "bytes": bytes, "renamed": true });
    }
    // Cross-volume fallback (e.g. internal storage <-> OTG USB/SD)
    let copied = copy_file_streaming(src, dst);
    if copied.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        return copied;
    }
    if let Err(err) = fs::remove_file(src_path) {
        return json!({
            "ok": false,
            "error": format!("copied to destination but failed to remove source: {err}")
        });
    }
    let bytes = copied.get("bytes").and_then(|v| v.as_u64()).unwrap_or(0);
    json!({ "ok": true, "bytes": bytes, "renamed": false })
}

pub fn tcp_connect(host: &str, port: i32, timeout_ms: i32) -> Value {
    if !(1..=65535).contains(&port) {
        return json!({ "ok": false, "error": format!("invalid port: {port}") });
    }
    let timeout = Duration::from_millis(timeout_ms.clamp(200, 60_000) as u64);
    let addr_str = format!("{host}:{port}");
    let addrs: Vec<_> = match addr_str.to_socket_addrs() {
        Ok(it) => it.collect(),
        Err(err) => {
            return json!({ "ok": false, "error": format!("resolve {addr_str} failed: {err}") });
        }
    };
    if addrs.is_empty() {
        return json!({ "ok": false, "error": format!("no addresses resolved for {addr_str}") });
    }

    let mut last_err = String::new();
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, timeout) {
            Ok(stream) => {
                let _ = stream.set_nodelay(true);
                let _ = stream.set_read_timeout(Some(timeout));
                let _ = stream.set_write_timeout(Some(timeout));
                let peer = stream
                    .peer_addr()
                    .map(|p| p.to_string())
                    .unwrap_or_else(|_| addr.to_string());
                let conn_id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
                let mut map = pool().lock().unwrap_or_else(|e| e.into_inner());
                map.insert(conn_id, Arc::new(Mutex::new(stream)));
                return json!({ "ok": true, "connId": conn_id, "peer": peer });
            }
            Err(err) => {
                last_err = err.to_string();
            }
        }
    }
    json!({ "ok": false, "error": format!("connect {addr_str} failed: {last_err}") })
}

pub fn tcp_send_base64(conn_id: i32, data_b64: &str) -> Value {
    let bytes = match base64::engine::general_purpose::STANDARD.decode(data_b64.trim()) {
        Ok(b) => b,
        Err(err) => return json!({ "ok": false, "error": format!("invalid base64: {err}") }),
    };
    let stream_arc = {
        let map = pool().lock().unwrap_or_else(|e| e.into_inner());
        map.get(&conn_id).cloned()
    };
    let Some(stream_arc) = stream_arc else {
        return json!({ "ok": false, "error": format!("unknown tcp connId: {conn_id}") });
    };
    let mut stream = stream_arc.lock().unwrap_or_else(|e| e.into_inner());
    match stream.write_all(&bytes) {
        Ok(()) => {
            let _ = stream.flush();
            json!({ "ok": true, "bytes": bytes.len() })
        }
        Err(err) => json!({ "ok": false, "error": format!("tcp write failed: {err}") }),
    }
}

pub fn tcp_recv_base64(conn_id: i32, max_bytes: i32, timeout_ms: i32) -> Value {
    let stream_arc = {
        let map = pool().lock().unwrap_or_else(|e| e.into_inner());
        map.get(&conn_id).cloned()
    };
    let Some(stream_arc) = stream_arc else {
        return json!({ "ok": false, "error": format!("unknown tcp connId: {conn_id}") });
    };
    let cap = max_bytes.clamp(64, 4 * 1024 * 1024) as usize;
    let timeout = Duration::from_millis(timeout_ms.clamp(100, 60_000) as u64);
    let mut stream = stream_arc.lock().unwrap_or_else(|e| e.into_inner());
    let _ = stream.set_read_timeout(Some(timeout));
    let mut buf = vec![0u8; cap];
    match stream.read(&mut buf) {
        Ok(0) => json!({ "ok": true, "dataB64": "", "bytes": 0, "eof": true }),
        Ok(n) => {
            let data_b64 = base64::engine::general_purpose::STANDARD.encode(&buf[..n]);
            json!({ "ok": true, "dataB64": data_b64, "bytes": n, "eof": false })
        }
        Err(err)
            if err.kind() == std::io::ErrorKind::WouldBlock
                || err.kind() == std::io::ErrorKind::TimedOut =>
        {
            json!({ "ok": true, "dataB64": "", "bytes": 0, "eof": false, "timeout": true })
        }
        Err(err) => json!({ "ok": false, "error": format!("tcp read failed: {err}") }),
    }
}

pub fn tcp_close(conn_id: i32) -> Value {
    let removed = {
        let mut map = pool().lock().unwrap_or_else(|e| e.into_inner());
        map.remove(&conn_id)
    };
    if let Some(stream_arc) = removed {
        let stream = stream_arc.lock().unwrap_or_else(|e| e.into_inner());
        let _ = stream.shutdown(std::net::Shutdown::Both);
        json!({ "ok": true })
    } else {
        json!({ "ok": false, "error": format!("unknown tcp connId: {conn_id}") })
    }
}

pub fn discover_lan_peers(timeout_ms: i32) -> Value {
    let target = SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), DISCOVERY_UDP_PORT);
    discover_lan_peers_to(&[target], timeout_ms)
}

pub fn discover_lan_peers_to(targets: &[SocketAddr], timeout_ms: i32) -> Value {
    let socket = match UdpSocket::bind("0.0.0.0:0") {
        Ok(s) => s,
        Err(err) => return json!({ "ok": false, "error": format!("udp bind failed: {err}") }),
    };
    let _ = socket.set_broadcast(true);
    let _ = socket.set_read_timeout(Some(Duration::from_millis(120)));

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let nonce = format!("owl-{}-{now_ms}", std::process::id());
    let probe = json!({ "t": "owlpeer_discover_v1", "nonce": nonce });
    let probe_bytes = match serde_json::to_vec(&probe) {
        Ok(b) => b,
        Err(err) => return json!({ "ok": false, "error": format!("serialize probe failed: {err}") }),
    };

    for target in targets {
        let _ = socket.send_to(&probe_bytes, target);
    }

    let window = Duration::from_millis(timeout_ms.clamp(250, 5000) as u64);
    let started = Instant::now();
    let mut resent = false;
    let mut seen: HashMap<String, Value> = HashMap::new();
    let mut buf = [0u8; 4096];

    while started.elapsed() < window {
        if !resent && started.elapsed() >= Duration::from_millis(180) {
            resent = true;
            for target in targets {
                let _ = socket.send_to(&probe_bytes, target);
            }
        }
        match socket.recv_from(&mut buf) {
            Ok((n, src)) => {
                let Ok(reply) = serde_json::from_slice::<Value>(&buf[..n]) else {
                    continue;
                };
                if reply.get("t").and_then(Value::as_str) != Some("owlpeer_here_v1") {
                    continue;
                }
                if reply.get("nonce").and_then(Value::as_str) != Some(nonce.as_str()) {
                    continue;
                }
                let Some(host_id) = reply.get("hostId").and_then(Value::as_str) else {
                    continue;
                };
                let Some(pub_b64) = reply.get("pub").and_then(Value::as_str) else {
                    continue;
                };
                let name = reply
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("OwlCommander PC");
                let port = reply
                    .get("port")
                    .and_then(Value::as_u64)
                    .unwrap_or(19427) as u16;
                let src_ip = src.ip().to_string();
                let mut direct: Vec<String> = reply
                    .get("direct")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(Value::as_str)
                            .map(str::to_string)
                            .collect()
                    })
                    .unwrap_or_default();
                let src_endpoint = format!("{src_ip}:{port}");
                if !direct.iter().any(|d| d == &src_endpoint) {
                    direct.insert(0, src_endpoint);
                }
                seen.insert(
                    host_id.to_string(),
                    json!({
                        "hostId": host_id,
                        "name": name,
                        "pub": pub_b64,
                        "port": port,
                        "ip": src_ip,
                        "direct": direct,
                    }),
                );
            }
            Err(err)
                if err.kind() == std::io::ErrorKind::WouldBlock
                    || err.kind() == std::io::ErrorKind::TimedOut =>
            {
                continue;
            }
            Err(_) => break,
        }
    }

    let mut peers: Vec<Value> = seen.into_values().collect();
    peers.sort_by(|a, b| {
        a.get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .cmp(b.get("name").and_then(Value::as_str).unwrap_or(""))
    });
    json!({ "ok": true, "peers": peers })
}
