//! Lightweight, 100% wire-compatible `owlpeer-v1` E2EE Host embedded inside
//! Android `owl-android-native`.
//!
//! Allows any paired desktop OwlCommander (`owl-bridge`) to appear in the PC's
//! left `REMOTE` sidebar and directly browse, download, upload, rename, mkdir,
//! and delete files on the Android phone (`/storage/emulated/0` + mounted OTG
//! volumes) over direct LAN TCP with strict canonical path containment.

use base64::Engine as _;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use ed25519_dalek::{Signature, Signer as _, SigningKey, Verifier as _, VerifyingKey};
use hkdf::Hkdf;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{Read as _, Seek as _, SeekFrom, Write as _};
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};
use x25519_dalek::{PublicKey as X25519PublicKey, StaticSecret as X25519Secret};

const PROTOCOL: &str = "owlpeer-v1";
const AAD_C2S: &[u8] = b"owlpeer-v1 c2s";
const AAD_S2C: &[u8] = b"owlpeer-v1 s2c";
const MAX_TCP_FRAME: usize = 8 * 1024 * 1024;
const MAX_CHUNK: usize = 1024 * 1024;
const PRIMARY_ROOT_LABEL: &str = "本机存储";

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn unb64(raw: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(raw.trim().trim_end_matches('='))
        .map_err(|_| "invalid base64url".to_string())
}

fn unb64_32(raw: &str) -> Result<[u8; 32], String> {
    unb64(raw)?
        .try_into()
        .map_err(|_| "expected 32-byte key".to_string())
}

fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(data);
    let out = h.finalize();
    let mut arr = [0u8; 32];
    arr.copy_from_slice(&out);
    arr
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn random_32() -> Result<[u8; 32], String> {
    let mut buf = [0u8; 32];
    getrandom::getrandom(&mut buf).map_err(|e| format!("rng failed: {e}"))?;
    Ok(buf)
}

pub fn host_id_for(pub_key: &[u8; 32]) -> String {
    format!("owl_{}", b64(&sha256(pub_key)[..12]))
}

// ---------------------------------------------------------------------------
// Wire framing + E2EE channel (byte-for-byte identical to owl-bridge/crypto.rs)
// ---------------------------------------------------------------------------

struct DirKey {
    cipher: ChaCha20Poly1305,
    seq: u64,
    aad: &'static [u8],
}

impl DirKey {
    fn new(raw: &[u8; 32], aad: &'static [u8]) -> Self {
        Self {
            cipher: ChaCha20Poly1305::new(raw.into()),
            seq: 0,
            aad,
        }
    }

    fn next_nonce(&mut self) -> Result<Nonce, String> {
        let seq = self.seq;
        self.seq = seq.checked_add(1).ok_or_else(|| "nonce exhausted".to_string())?;
        let mut n = [0u8; 12];
        n[4..].copy_from_slice(&seq.to_be_bytes());
        Ok(*Nonce::from_slice(&n))
    }

    fn seal(&mut self, plain: &[u8]) -> Result<Vec<u8>, String> {
        let nonce = self.next_nonce()?;
        self.cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: plain,
                    aad: self.aad,
                },
            )
            .map_err(|_| "AEAD seal failed".to_string())
    }

    fn open(&mut self, sealed: &[u8]) -> Result<Vec<u8>, String> {
        let nonce = self.next_nonce()?;
        self.cipher
            .decrypt(
                &nonce,
                Payload {
                    msg: sealed,
                    aad: self.aad,
                },
            )
            .map_err(|_| "AEAD open failed".to_string())
    }
}

struct SessionKeys {
    send: DirKey,
    recv: DirKey,
}

fn derive_keys(shared: &[u8; 32], th: &[u8; 32], is_client: bool) -> Result<SessionKeys, String> {
    let hk = Hkdf::<Sha256>::new(Some(th), shared);
    let mut c2s_raw = [0u8; 32];
    let mut s2c_raw = [0u8; 32];
    hk.expand(b"owlpeer-v1 key c2s", &mut c2s_raw)
        .map_err(|_| "HKDF c2s expand failed".to_string())?;
    hk.expand(b"owlpeer-v1 key s2c", &mut s2c_raw)
        .map_err(|_| "HKDF s2c expand failed".to_string())?;
    let c2s = DirKey::new(&c2s_raw, AAD_C2S);
    let s2c = DirKey::new(&s2c_raw, AAD_S2C);
    Ok(if is_client {
        SessionKeys { send: c2s, recv: s2c }
    } else {
        SessionKeys { send: s2c, recv: c2s }
    })
}

fn transcript(
    cpub: &[u8; 32],
    ceph: &[u8],
    cn: &[u8; 32],
    hpub: &[u8; 32],
    heph: &[u8],
    sn: &[u8; 32],
    tok: Option<&str>,
) -> [u8; 32] {
    let mut buf = Vec::with_capacity(256);
    buf.extend_from_slice(PROTOCOL.as_bytes());
    buf.push(0);
    for part in [&cpub[..], ceph, &cn[..], &hpub[..], heph, &sn[..]] {
        buf.extend_from_slice(&(part.len() as u32).to_be_bytes());
        buf.extend_from_slice(part);
    }
    let tok_hash = tok.map(|t| sha256(t.as_bytes())).unwrap_or([0u8; 32]);
    buf.extend_from_slice(&tok_hash);
    sha256(&buf)
}

fn host_sig_msg(th: &[u8; 32]) -> Vec<u8> {
    let mut m = b"owlpeer-host-sig-v1".to_vec();
    m.extend_from_slice(th);
    m
}

fn client_auth_msg(th: &[u8; 32]) -> Vec<u8> {
    let mut m = b"owlpeer-client-auth-v1".to_vec();
    m.extend_from_slice(th);
    m
}

fn encode_msg(header: &Value, payload: &[u8]) -> Vec<u8> {
    let hb = serde_json::to_vec(header).unwrap_or_default();
    let mut out = Vec::with_capacity(4 + hb.len() + payload.len());
    out.extend_from_slice(&(hb.len() as u32).to_be_bytes());
    out.extend_from_slice(&hb);
    out.extend_from_slice(payload);
    out
}

fn decode_msg(raw: &[u8]) -> Result<(Value, Vec<u8>), String> {
    if raw.len() < 4 {
        return Err("truncated OwlPeer message".into());
    }
    let hlen = u32::from_be_bytes([raw[0], raw[1], raw[2], raw[3]]) as usize;
    if 4 + hlen > raw.len() {
        return Err("corrupt OwlPeer message length".into());
    }
    let header: Value =
        serde_json::from_slice(&raw[4..4 + hlen]).map_err(|e| format!("bad JSON header: {e}"))?;
    Ok((header, raw[4 + hlen..].to_vec()))
}

fn read_frame(stream: &mut TcpStream) -> Result<Option<Vec<u8>>, String> {
    let mut len_buf = [0u8; 4];
    match stream.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(format!("read frame length failed: {e}")),
    }
    let len = u32::from_be_bytes(len_buf) as usize;
    if len > MAX_TCP_FRAME {
        return Err(format!("frame exceeds {MAX_TCP_FRAME} bytes"));
    }
    let mut buf = vec![0u8; len];
    stream
        .read_exact(&mut buf)
        .map_err(|e| format!("read frame body failed: {e}"))?;
    Ok(Some(buf))
}

fn write_frame(stream: &mut TcpStream, frame: &[u8]) -> Result<(), String> {
    let len = (frame.len() as u32).to_be_bytes();
    stream
        .write_all(&len)
        .and_then(|_| stream.write_all(frame))
        .map_err(|e| format!("write frame failed: {e}"))
}

// ---------------------------------------------------------------------------
// Virtual Android filesystem scope (strict traversal containment)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtraRootConfig {
    pub name: String,
    pub path: String,
}

#[derive(Clone, Debug)]
struct MountedRoot {
    label: String,
    canonical: PathBuf,
}

enum ResolvedTarget {
    VirtualRoot,
    Path(PathBuf),
}

fn sanitize_label(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    if clean.is_empty() {
        "外接存储".to_string()
    } else {
        clean
    }
}

fn check_segment(seg: &str) -> Result<(), String> {
    if seg.is_empty() || seg == "." || seg == ".." || seg.trim_matches(['.', ' ']).is_empty() {
        return Err(format!("Refused path segment '{seg}' (traversal)"));
    }
    if seg.chars().any(|c| c.is_control() || matches!(c, '/' | '\\' | '\0')) {
        return Err(format!("Refused path segment '{seg}' (invalid character)"));
    }
    Ok(())
}

struct MobileScope {
    primary_root: PathBuf,
    extra_roots: Mutex<Vec<ExtraRootConfig>>,
}

impl MobileScope {
    fn new(primary_root: PathBuf, extra_roots: Vec<ExtraRootConfig>) -> Self {
        Self {
            primary_root,
            extra_roots: Mutex::new(extra_roots),
        }
    }

    fn active_roots(&self) -> Vec<MountedRoot> {
        let mut out = Vec::new();
        let mut seen_paths: HashSet<PathBuf> = HashSet::new();

        if let Ok(canon) = fs::canonicalize(&self.primary_root)
            && canon.is_dir()
        {
            seen_paths.insert(canon.clone());
            out.push(MountedRoot {
                label: PRIMARY_ROOT_LABEL.to_string(),
                canonical: canon,
            });
        }

        // Configured external roots (e.g. OTG / SD card passed from JS)
        let extras = self
            .extra_roots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        for ext in extras {
            let p = PathBuf::from(ext.path.trim());
            if let Ok(canon) = fs::canonicalize(&p)
                && canon.is_dir()
                && seen_paths.insert(canon.clone())
            {
                out.push(MountedRoot {
                    label: sanitize_label(&ext.name),
                    canonical: canon,
                });
            }
        }

        // Auto-discover mounted Android external volumes under /storage/<UUID>
        #[cfg(target_os = "android")]
        if let Ok(entries) = fs::read_dir("/storage") {
            for ent in entries.flatten() {
                let fname = ent.file_name().to_string_lossy().into_owned();
                if fname == "emulated" || fname == "self" || fname.starts_with('.') {
                    continue;
                }
                if let Ok(canon) = fs::canonicalize(ent.path())
                    && canon.is_dir()
                    && fs::read_dir(&canon).is_ok()
                    && seen_paths.insert(canon.clone())
                {
                    out.push(MountedRoot {
                        label: format!("外接存储 ({})", sanitize_label(&fname)),
                        canonical: canon,
                    });
                }
            }
        }

        out
    }

    fn resolve(&self, url_path: &str) -> Result<ResolvedTarget, String> {
        let segs: Vec<&str> = url_path
            .split(['/', '\\'])
            .filter(|s| !s.is_empty())
            .collect();
        if segs.is_empty() {
            return Ok(ResolvedTarget::VirtualRoot);
        }

        let roots = self.active_roots();
        let (first, rest) = (segs[0], &segs[1..]);
        let selected = roots
            .iter()
            .find(|r| r.label == first)
            .ok_or_else(|| format!("Unknown Android storage root '{first}'"))?;

        let mut target = selected.canonical.clone();
        for seg in rest {
            check_segment(seg)?;
            target.push(seg);
        }

        // Symlink / traversal escape guard: deepest existing ancestor must stay inside root
        let mut probe = target.as_path();
        loop {
            if probe.exists() {
                let canon = fs::canonicalize(probe)
                    .map_err(|e| format!("canonicalize failed: {e}"))?;
                if !canon.starts_with(&selected.canonical) {
                    return Err(format!("Refused path outside shared storage: {url_path}"));
                }
                break;
            }
            match probe.parent() {
                Some(parent) => probe = parent,
                None => break,
            }
        }

        Ok(ResolvedTarget::Path(target))
    }

    fn resolve_mutable_path(&self, url_path: &str) -> Result<PathBuf, String> {
        let segs: Vec<&str> = url_path
            .split(['/', '\\'])
            .filter(|s| !s.is_empty())
            .collect();
        if segs.len() < 2 {
            return Err(format!("Refused: cannot modify virtual storage root ({url_path})"));
        }
        match self.resolve(url_path)? {
            ResolvedTarget::Path(p) => Ok(p),
            ResolvedTarget::VirtualRoot => Err("Cannot modify virtual root".into()),
        }
    }
}

fn fmt_mtime(m: &fs::Metadata) -> String {
    let secs = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if secs == 0 {
        return String::new();
    }
    // Simple UTC YYYY-MM-DD HH:MM formatting (zero chrono dependency needed)
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hh = rem / 3600;
    let mm = (rem % 3600) / 60;
    let (y, mo, d) = civil_from_days(days);
    format!("{y:04}-{mo:02}-{d:02} {hh:02}:{mm:02}")
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m as u32, d as u32)
}

// ---------------------------------------------------------------------------
// Local LAN IPv4 discovery (no external crate needed)
// ---------------------------------------------------------------------------

pub fn detect_local_lan_ipv4s() -> Vec<String> {
    let mut ips: Vec<Ipv4Addr> = Vec::new();
    for probe in ["192.168.1.1:80", "10.0.0.1:80", "172.16.0.1:80", "8.8.8.8:80"] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0")
            && sock.connect(probe).is_ok()
            && let Ok(local) = sock.local_addr()
            && let IpAddr::V4(v4) = local.ip()
            && !v4.is_loopback()
            && !v4.is_unspecified()
            && !v4.is_link_local()
            && !ips.contains(&v4)
        {
            ips.push(v4);
        }
    }
    ips.into_iter().map(|ip| ip.to_string()).collect()
}

// ---------------------------------------------------------------------------
// Per-session uploads & RPC executor
// ---------------------------------------------------------------------------

struct Upload {
    part: PathBuf,
    dest: PathBuf,
    file: File,
    hasher: Sha256,
    written: u64,
}

#[derive(Default)]
struct SessionState {
    uploads: HashMap<u64, Upload>,
    next_handle: u64,
}

impl Drop for SessionState {
    fn drop(&mut self) {
        for (_, u) in self.uploads.drain() {
            drop(u.file);
            let _ = fs::remove_file(&u.part);
        }
    }
}

fn part_path(dest: &Path, handle: u64) -> PathBuf {
    let name = dest
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    dest.with_file_name(format!(".{name}.{handle}.owlpeer-part"))
}

fn str_arg<'a>(h: &'a Value, k: &str) -> Result<&'a str, String> {
    h.get(k)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Missing '{k}'"))
}

fn u64_arg(h: &Value, k: &str) -> Result<u64, String> {
    h.get(k)
        .and_then(Value::as_u64)
        .ok_or_else(|| format!("Missing '{k}'"))
}

struct HostShared {
    signing_key: SigningKey,
    pub_key: [u8; 32],
    host_id: String,
    name: Mutex<String>,
    port: u16,
    scope: MobileScope,
    authorized: Mutex<HashSet<[u8; 32]>>,
    stop_flag: AtomicBool,
}

impl HostShared {
    fn direct_addrs(&self) -> Vec<String> {
        let mut addrs: Vec<String> = detect_local_lan_ipv4s()
            .into_iter()
            .map(|ip| format!("{ip}:{}", self.port))
            .collect();
        if addrs.is_empty() {
            addrs.push(format!("127.0.0.1:{}", self.port));
        }
        addrs
    }

    fn execute(&self, st: &mut SessionState, h: &Value, data: Vec<u8>) -> Result<(Value, Vec<u8>), String> {
        let op = str_arg(h, "op")?;
        match op {
            "ping" => Ok((json!({}), Vec::new())),
            "info" => {
                let name = self.name.lock().unwrap_or_else(|e| e.into_inner()).clone();
                Ok((
                    json!({
                        "name": name,
                        "hostId": self.host_id,
                        "direct": self.direct_addrs(),
                        "scoped": true,
                    }),
                    Vec::new(),
                ))
            }
            "list" => {
                let items = match self.scope.resolve(str_arg(h, "path")?)? {
                    ResolvedTarget::VirtualRoot => self
                        .scope
                        .active_roots()
                        .into_iter()
                        .map(|r| {
                            json!({
                                "name": r.label,
                                "isDir": true,
                                "size": 0,
                                "mtime": "",
                                "link": false
                            })
                        })
                        .collect::<Vec<_>>(),
                    ResolvedTarget::Path(p) => {
                        let mut out = Vec::new();
                        let entries =
                            fs::read_dir(&p).map_err(|e| format!("Cannot list {}: {e}", p.display()))?;
                        for ent in entries.flatten() {
                            let name = ent.file_name().to_string_lossy().into_owned();
                            let ft = ent.file_type().ok();
                            let link = ft.is_some_and(|t| t.is_symlink());
                            let meta = fs::metadata(ent.path()).or_else(|_| ent.metadata());
                            let (is_dir, size, mtime) = match &meta {
                                Ok(m) => (
                                    m.is_dir(),
                                    if m.is_dir() { 0 } else { m.len() },
                                    fmt_mtime(m),
                                ),
                                Err(_) => (ft.is_some_and(|t| t.is_dir()), 0, String::new()),
                            };
                            out.push(json!({
                                "name": name,
                                "isDir": is_dir,
                                "size": size,
                                "mtime": mtime,
                                "link": link
                            }));
                        }
                        out
                    }
                };
                Ok((json!({ "items": items }), Vec::new()))
            }
            "stat" => match self.scope.resolve(str_arg(h, "path")?)? {
                ResolvedTarget::VirtualRoot => Ok((
                    json!({ "exists": true, "isDir": true, "size": 0, "mtime": "" }),
                    Vec::new(),
                )),
                ResolvedTarget::Path(p) => Ok((
                    match fs::metadata(&p) {
                        Ok(m) => json!({
                            "exists": true,
                            "isDir": m.is_dir(),
                            "size": m.len(),
                            "mtime": fmt_mtime(&m)
                        }),
                        Err(_) => json!({ "exists": false, "isDir": false, "size": 0, "mtime": "" }),
                    },
                    Vec::new(),
                )),
            },
            "read" => {
                let ResolvedTarget::Path(p) = self.scope.resolve(str_arg(h, "path")?)? else {
                    return Err("Cannot read virtual storage root".into());
                };
                let offset = u64_arg(h, "offset")?;
                let len = (u64_arg(h, "len")? as usize).min(MAX_CHUNK);
                let mut f = File::open(&p).map_err(|e| format!("Cannot open {}: {e}", p.display()))?;
                let size = f.metadata().map_err(|e| format!("metadata failed: {e}"))?.len();
                f.seek(SeekFrom::Start(offset))
                    .map_err(|e| format!("seek failed: {e}"))?;
                let mut buf = vec![0u8; len];
                let mut got = 0;
                while got < len {
                    let n = f.read(&mut buf[got..]).map_err(|e| format!("read failed: {e}"))?;
                    if n == 0 {
                        break;
                    }
                    got += n;
                }
                buf.truncate(got);
                Ok((
                    json!({ "size": size, "eof": offset + got as u64 >= size }),
                    buf,
                ))
            }
            "hash" => {
                let ResolvedTarget::Path(p) = self.scope.resolve(str_arg(h, "path")?)? else {
                    return Err("Cannot hash virtual storage root".into());
                };
                let mut f = File::open(&p).map_err(|e| format!("Cannot open {}: {e}", p.display()))?;
                let mut hasher = Sha256::new();
                let mut buf = vec![0u8; 256 * 1024];
                loop {
                    let n = f.read(&mut buf).map_err(|e| format!("read failed: {e}"))?;
                    if n == 0 {
                        break;
                    }
                    hasher.update(&buf[..n]);
                }
                Ok((json!({ "sha256": hex_lower(&hasher.finalize()) }), Vec::new()))
            }
            "put_begin" => {
                let dest = self.scope.resolve_mutable_path(str_arg(h, "path")?)?;
                if dest.is_dir() {
                    return Err(format!("A folder named {} already exists", dest.display()));
                }
                if let Some(parent) = dest.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                st.next_handle += 1;
                let handle = st.next_handle;
                let part = part_path(&dest, handle);
                let file = OpenOptions::new()
                    .create(true)
                    .truncate(true)
                    .write(true)
                    .open(&part)
                    .map_err(|e| format!("Cannot create {}: {e}", part.display()))?;
                st.uploads.insert(
                    handle,
                    Upload {
                        part,
                        dest,
                        file,
                        hasher: Sha256::new(),
                        written: 0,
                    },
                );
                Ok((json!({ "h": handle }), Vec::new()))
            }
            "put_chunk" => {
                let handle = u64_arg(h, "h")?;
                let offset = u64_arg(h, "offset")?;
                let u = st
                    .uploads
                    .get_mut(&handle)
                    .ok_or_else(|| "Unknown upload handle".to_string())?;
                if offset != u.written {
                    return Err(format!(
                        "Upload chunk out of order (expected {}, got {offset})",
                        u.written
                    ));
                }
                if data.len() > MAX_CHUNK {
                    return Err("Upload chunk too large".into());
                }
                u.file.write_all(&data).map_err(|e| format!("write failed: {e}"))?;
                u.hasher.update(&data);
                u.written += data.len() as u64;
                Ok((json!({ "written": u.written }), Vec::new()))
            }
            "put_end" => {
                let handle = u64_arg(h, "h")?;
                let size = u64_arg(h, "size")?;
                let u = st
                    .uploads
                    .remove(&handle)
                    .ok_or_else(|| "Unknown upload handle".to_string())?;
                let Upload {
                    part,
                    dest,
                    mut file,
                    hasher,
                    written,
                } = u;
                let finish = (|| -> Result<(), String> {
                    file.flush().map_err(|e| format!("flush failed: {e}"))?;
                    let _ = file.sync_all();
                    drop(file);
                    if written != size {
                        return Err(format!("Upload size mismatch ({written} of {size} bytes)"));
                    }
                    if let Some(expect) = h.get("sha256").and_then(Value::as_str) {
                        let got = hex_lower(&hasher.finalize());
                        if !got.eq_ignore_ascii_case(expect) {
                            return Err(format!("SHA-256 mismatch (got {got})"));
                        }
                    }
                    let _ = fs::remove_file(&dest);
                    fs::rename(&part, &dest)
                        .map_err(|e| format!("Cannot finalize {}: {e}", dest.display()))?;
                    Ok(())
                })();
                if finish.is_err() {
                    let _ = fs::remove_file(&part);
                }
                finish.map(|()| (json!({ "size": size }), Vec::new()))
            }
            "put_abort" => {
                if let Some(u) = st.uploads.remove(&u64_arg(h, "h")?) {
                    drop(u.file);
                    let _ = fs::remove_file(&u.part);
                }
                Ok((json!({}), Vec::new()))
            }
            "mkdir" => {
                let p = self.scope.resolve_mutable_path(str_arg(h, "path")?)?;
                if !p.is_dir() {
                    fs::create_dir_all(&p)
                        .map_err(|e| format!("Cannot create {}: {e}", p.display()))?;
                }
                Ok((json!({}), Vec::new()))
            }
            "delete" => {
                let p = self.scope.resolve_mutable_path(str_arg(h, "path")?)?;
                let recursive = h.get("recursive").and_then(Value::as_bool).unwrap_or(false);
                let meta =
                    fs::symlink_metadata(&p).map_err(|e| format!("Not found {}: {e}", p.display()))?;
                if meta.is_dir() {
                    if recursive {
                        fs::remove_dir_all(&p)
                    } else {
                        fs::remove_dir(&p)
                    }
                } else {
                    fs::remove_file(&p)
                }
                .map_err(|e| format!("Cannot delete {}: {e}", p.display()))?;
                Ok((json!({}), Vec::new()))
            }
            "rename" => {
                let from = self.scope.resolve_mutable_path(str_arg(h, "from")?)?;
                let to = self.scope.resolve_mutable_path(str_arg(h, "to")?)?;
                if fs::symlink_metadata(&to).is_ok() {
                    return Err(format!("Destination already exists: {}", to.display()));
                }
                fs::rename(&from, &to)
                    .map_err(|e| format!("Cannot rename {} to {}: {e}", from.display(), to.display()))?;
                Ok((json!({}), Vec::new()))
            }
            other => Err(format!("Unknown OwlPeer operation '{other}'")),
        }
    }
}

fn serve_client_stream(shared: Arc<HostShared>, mut stream: TcpStream) {
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let handshake_res: Result<(SessionKeys, [u8; 32]), String> = (|| {
        let hello_raw = read_frame(&mut stream)?
            .ok_or_else(|| "connection closed before hello".to_string())?;
        let hello: Value =
            serde_json::from_slice(&hello_raw).map_err(|e| format!("bad hello json: {e}"))?;
        if hello.get("t").and_then(Value::as_str) != Some("hello") {
            return Err("expected hello".into());
        }
        let cpub = unb64_32(
            hello
                .get("cpub")
                .and_then(Value::as_str)
                .ok_or_else(|| "missing cpub".to_string())?,
        )?;
        let ceph = unb64(
            hello
                .get("ceph")
                .and_then(Value::as_str)
                .ok_or_else(|| "missing ceph".to_string())?,
        )?;
        if ceph.len() != 32 {
            return Err("invalid ceph length".into());
        }
        let cn = unb64_32(
            hello
                .get("cn")
                .and_then(Value::as_str)
                .ok_or_else(|| "missing cn".to_string())?,
        )?;
        let tok = hello.get("tok").and_then(Value::as_str);

        let is_authorized = shared
            .authorized
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&cpub);
        if !is_authorized {
            let reject = serde_json::to_vec(&json!({ "t": "reject", "reason": "not authorized" }))
                .unwrap_or_default();
            let _ = write_frame(&mut stream, &reject);
            return Err("client not authorized".into());
        }

        let eph_seed = random_32()?;
        let heph_secret = X25519Secret::from(eph_seed);
        let heph_pub = X25519PublicKey::from(&heph_secret).to_bytes();
        let sn = random_32()?;
        let th = transcript(&cpub, &ceph, &cn, &shared.pub_key, &heph_pub, &sn, tok);
        let sig = shared.signing_key.sign(&host_sig_msg(&th)).to_bytes();

        let shello = json!({
            "t": "shello",
            "v": 1,
            "hpub": b64(&shared.pub_key),
            "heph": b64(&heph_pub),
            "sn": b64(&sn),
            "sig": b64(&sig),
        });
        write_frame(&mut stream, &serde_json::to_vec(&shello).unwrap_or_default())?;

        let mut ceph_arr = [0u8; 32];
        ceph_arr.copy_from_slice(&ceph);
        let shared_secret = heph_secret
            .diffie_hellman(&X25519PublicKey::from(ceph_arr))
            .to_bytes();
        let mut keys = derive_keys(&shared_secret, &th, false)?;

        let auth_sealed = read_frame(&mut stream)?
            .ok_or_else(|| "connection closed before auth".to_string())?;
        let auth_plain = keys.recv.open(&auth_sealed)?;
        let auth: Value =
            serde_json::from_slice(&auth_plain).map_err(|e| format!("bad auth json: {e}"))?;
        if auth.get("t").and_then(Value::as_str) != Some("auth") {
            return Err("expected auth".into());
        }
        let csig_bytes = unb64(
            auth.get("sig")
                .and_then(Value::as_str)
                .ok_or_else(|| "missing client sig".to_string())?,
        )?;
        let csig = Signature::from_slice(&csig_bytes).map_err(|_| "bad signature length".to_string())?;
        let verify_key = VerifyingKey::from_bytes(&cpub).map_err(|_| "bad client pubkey".to_string())?;
        verify_key
            .verify(&client_auth_msg(&th), &csig)
            .map_err(|_| "invalid client signature".to_string())?;

        let host_name = shared.name.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let ok_msg = serde_json::to_vec(&json!({ "t": "ok", "name": host_name })).unwrap_or_default();
        write_frame(&mut stream, &keys.send.seal(&ok_msg)?)?;

        Ok((keys, cpub))
    })();

    let Ok((mut keys, client_pub)) = handshake_res else {
        return;
    };

    // Switch to steady-state idle timeout after handshake completes
    let _ = stream.set_read_timeout(Some(Duration::from_secs(120)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));

    let mut st = SessionState::default();
    while !shared.stop_flag.load(Ordering::Relaxed) {
        let frame = match read_frame(&mut stream) {
            Ok(Some(f)) => f,
            _ => break,
        };
        if !shared
            .authorized
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&client_pub)
        {
            break;
        }
        let Ok(plain) = keys.recv.open(&frame) else {
            break;
        };
        let Ok((header, data)) = decode_msg(&plain) else {
            break;
        };
        let req_id = header.get("id").cloned().unwrap_or(Value::Null);
        let (mut resp, payload) = match shared.execute(&mut st, &header, data) {
            Ok((mut v, d)) => {
                v["ok"] = json!(true);
                (v, d)
            }
            Err(err) => (json!({ "ok": false, "error": err }), Vec::new()),
        };
        resp["id"] = req_id;
        let Ok(sealed) = keys.send.seal(&encode_msg(&resp, &payload)) else {
            break;
        };
        if write_frame(&mut stream, &sealed).is_err() {
            break;
        }
    }
}

// ---------------------------------------------------------------------------
// Global mobile Host singleton API
// ---------------------------------------------------------------------------

struct RunningHost {
    shared: Arc<HostShared>,
}

fn host_slot() -> &'static Mutex<Option<RunningHost>> {
    static SLOT: OnceLock<Mutex<Option<RunningHost>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartHostConfig {
    seed_b64: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    port: u16,
    #[serde(default)]
    primary_root: String,
    #[serde(default)]
    extra_roots: Vec<ExtraRootConfig>,
    #[serde(default)]
    authorized_pubs: Vec<String>,
}

pub fn start_peer_host(config_json: &str) -> Value {
    let cfg: StartHostConfig = match serde_json::from_str(config_json) {
        Ok(c) => c,
        Err(e) => return json!({ "ok": false, "error": format!("invalid host config: {e}") }),
    };

    let seed = match unb64_32(&cfg.seed_b64) {
        Ok(s) => s,
        Err(e) => return json!({ "ok": false, "error": format!("invalid seedB64: {e}") }),
    };
    let signing_key = SigningKey::from_bytes(&seed);
    let pub_key = signing_key.verifying_key().to_bytes();
    let host_id = host_id_for(&pub_key);
    let display_name = if cfg.name.trim().is_empty() {
        "我的 Android 手机".to_string()
    } else {
        cfg.name.trim().to_string()
    };

    let mut guard = host_slot().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(existing) = guard.as_ref()
        && existing.shared.pub_key == pub_key
        && !existing.shared.stop_flag.load(Ordering::Relaxed)
    {
        // Already running with same identity: update name, extra roots & merge authorized keys!
        *existing.shared.name.lock().unwrap_or_else(|e| e.into_inner()) = display_name;
        if !cfg.extra_roots.is_empty() {
            *existing
                .shared
                .scope
                .extra_roots
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = cfg.extra_roots;
        }
        {
            let mut auth = existing
                .shared
                .authorized
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            for raw in &cfg.authorized_pubs {
                if let Ok(k) = unb64_32(raw) {
                    auth.insert(k);
                }
            }
        }
        return json!({
            "ok": true,
            "running": true,
            "hostId": existing.shared.host_id,
            "pub": b64(&existing.shared.pub_key),
            "port": existing.shared.port,
            "direct": existing.shared.direct_addrs(),
            "authorizedCount": existing.shared.authorized.lock().unwrap_or_else(|e| e.into_inner()).len()
        });
    }

    // Stop any previous host before starting a new one
    if let Some(prev) = guard.take() {
        prev.shared.stop_flag.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect_timeout(
            &format!("127.0.0.1:{}", prev.shared.port).parse().unwrap(),
            Duration::from_millis(120),
        );
    }

    let preferred_port = if cfg.port == 0 { 19427 } else { cfg.port };
    let listener = TcpListener::bind(("0.0.0.0", preferred_port))
        .or_else(|_| TcpListener::bind(("0.0.0.0", 0)));
    let listener = match listener {
        Ok(l) => l,
        Err(e) => return json!({ "ok": false, "error": format!("TCP bind failed: {e}") }),
    };
    let bound_port = match listener.local_addr() {
        Ok(a) => a.port(),
        Err(e) => return json!({ "ok": false, "error": format!("local_addr failed: {e}") }),
    };
    let _ = listener.set_nonblocking(true);

    let primary = if cfg.primary_root.trim().is_empty() {
        PathBuf::from("/storage/emulated/0")
    } else {
        PathBuf::from(cfg.primary_root.trim())
    };
    let mut authorized = HashSet::new();
    for raw in &cfg.authorized_pubs {
        if let Ok(k) = unb64_32(raw) {
            authorized.insert(k);
        }
    }

    let shared = Arc::new(HostShared {
        signing_key,
        pub_key,
        host_id: host_id.clone(),
        name: Mutex::new(display_name),
        port: bound_port,
        scope: MobileScope::new(primary, cfg.extra_roots),
        authorized: Mutex::new(authorized),
        stop_flag: AtomicBool::new(false),
    });

    let accept_shared = Arc::clone(&shared);
    let _ = std::thread::Builder::new()
        .name("owl-mobile-peer-host".into())
        .spawn(move || {
            while !accept_shared.stop_flag.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, _addr)) => {
                        if accept_shared.stop_flag.load(Ordering::Relaxed) {
                            break;
                        }
                        let _ = stream.set_nonblocking(false);
                        let s = Arc::clone(&accept_shared);
                        let _ = std::thread::Builder::new()
                            .name("owl-mobile-peer-session".into())
                            .spawn(move || serve_client_stream(s, stream));
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(40));
                    }
                    Err(_) => {
                        std::thread::sleep(Duration::from_millis(120));
                    }
                }
            }
        });

    let direct = shared.direct_addrs();
    let auth_count = shared
        .authorized
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .len();
    *guard = Some(RunningHost { shared });

    json!({
        "ok": true,
        "running": true,
        "hostId": host_id,
        "pub": b64(&pub_key),
        "port": bound_port,
        "direct": direct,
        "authorizedCount": auth_count
    })
}

pub fn stop_peer_host() -> Value {
    let mut guard = host_slot().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(prev) = guard.take() {
        prev.shared.stop_flag.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect_timeout(
            &format!("127.0.0.1:{}", prev.shared.port).parse().unwrap(),
            Duration::from_millis(120),
        );
    }
    json!({ "ok": true, "running": false })
}

pub fn get_peer_host_status() -> Value {
    let guard = host_slot().lock().unwrap_or_else(|e| e.into_inner());
    match guard.as_ref() {
        Some(h) if !h.shared.stop_flag.load(Ordering::Relaxed) => json!({
            "ok": true,
            "running": true,
            "hostId": h.shared.host_id,
            "pub": b64(&h.shared.pub_key),
            "port": h.shared.port,
            "direct": h.shared.direct_addrs(),
            "authorizedCount": h.shared.authorized.lock().unwrap_or_else(|e| e.into_inner()).len()
        }),
        _ => json!({ "ok": true, "running": false, "port": 0, "direct": [], "authorizedCount": 0 }),
    }
}

pub fn authorize_peer_key(pub_b64: &str) -> Value {
    let key = match unb64_32(pub_b64) {
        Ok(k) => k,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    let guard = host_slot().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(h) = guard.as_ref() {
        let mut auth = h.shared.authorized.lock().unwrap_or_else(|e| e.into_inner());
        auth.insert(key);
        return json!({ "ok": true, "authorizedCount": auth.len() });
    }
    json!({ "ok": false, "error": "peer host not running" })
}

pub fn revoke_peer_key(pub_b64: &str) -> Value {
    let key = match unb64_32(pub_b64) {
        Ok(k) => k,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    let guard = host_slot().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(h) = guard.as_ref() {
        let mut auth = h.shared.authorized.lock().unwrap_or_else(|e| e.into_inner());
        let removed = auth.remove(&key);
        return json!({ "ok": true, "removed": removed, "authorizedCount": auth.len() });
    }
    json!({ "ok": true, "removed": false, "authorizedCount": 0 })
}

/// Minimal test client speaking the exact desktop `owl-bridge` `client_handshake` + RPC framing,
/// used to prove 100% end-to-end wire interoperability in `cargo test`.
#[cfg(test)]
pub fn test_client_roundtrip(
    port: u16,
    client_seed: [u8; 32],
    expect_host_pub: [u8; 32],
) -> Result<(Value, Vec<Value>, Vec<u8>), String> {
    let client_sk = SigningKey::from_bytes(&client_seed);
    let cpub = client_sk.verifying_key().to_bytes();
    let eph_seed = random_32()?;
    let ceph_secret = X25519Secret::from(eph_seed);
    let ceph_pub = X25519PublicKey::from(&ceph_secret).to_bytes();
    let cn = random_32()?;

    let mut stream = TcpStream::connect(("127.0.0.1", port)).map_err(|e| e.to_string())?;
    let hello = json!({
        "t": "hello",
        "v": 1,
        "cpub": b64(&cpub),
        "ceph": b64(&ceph_pub),
        "cn": b64(&cn),
        "name": "Desktop-PC-Test"
    });
    write_frame(&mut stream, &serde_json::to_vec(&hello).unwrap())?;

    let shello_raw = read_frame(&mut stream)?.ok_or("eof shello")?;
    let shello: Value = serde_json::from_slice(&shello_raw).map_err(|e| e.to_string())?;
    if shello["t"] != "shello" {
        return Err(format!("expected shello, got {shello}"));
    }
    let hpub = unb64_32(shello["hpub"].as_str().unwrap())?;
    if hpub != expect_host_pub {
        return Err("host pub mismatch".into());
    }
    let heph = unb64_32(shello["heph"].as_str().unwrap())?;
    let sn = unb64_32(shello["sn"].as_str().unwrap())?;
    let hsig = Signature::from_slice(&unb64(shello["sig"].as_str().unwrap())?)
        .map_err(|e| e.to_string())?;
    let th = transcript(&cpub, &ceph_pub, &cn, &hpub, &heph, &sn, None);
    VerifyingKey::from_bytes(&hpub)
        .map_err(|e| e.to_string())?
        .verify(&host_sig_msg(&th), &hsig)
        .map_err(|_| "invalid host sig".to_string())?;

    let shared = ceph_secret
        .diffie_hellman(&X25519PublicKey::from(heph))
        .to_bytes();
    let mut keys = derive_keys(&shared, &th, true)?;

    let csig = client_sk.sign(&client_auth_msg(&th)).to_bytes();
    let auth = json!({ "t": "auth", "sig": b64(&csig) });
    write_frame(&mut stream, &keys.send.seal(&serde_json::to_vec(&auth).unwrap())?)?;

    let ok_plain = keys.recv.open(&read_frame(&mut stream)?.ok_or("eof ok")?)?;
    let ok_val: Value = serde_json::from_slice(&ok_plain).map_err(|e| e.to_string())?;
    if ok_val["t"] != "ok" {
        return Err(format!("expected ok, got {ok_val}"));
    }

    let mut rpc = |req: Value, data: &[u8]| -> Result<(Value, Vec<u8>), String> {
        write_frame(&mut stream, &keys.send.seal(&encode_msg(&req, data))?)?;
        let resp_plain = keys.recv.open(&read_frame(&mut stream)?.ok_or("eof resp")?)?;
        decode_msg(&resp_plain)
    };

    let (info, _) = rpc(json!({ "id": 1, "op": "info" }), &[])?;
    let (root_list, _) = rpc(json!({ "id": 2, "op": "list", "path": "/" }), &[])?;
    let items = root_list["items"].as_array().cloned().unwrap_or_default();

    // Traversal attack MUST be refused
    let (trav, _) = rpc(json!({ "id": 3, "op": "list", "path": "/本机存储/../../etc" }), &[])?;
    if trav["ok"] != false {
        return Err("path traversal was not rejected!".into());
    }

    // Upload + hash + download round-trip
    let payload = b"OwlCommander-Bidirectional-E2EE-Payload-2026".to_vec();
    let (begin, _) = rpc(
        json!({ "id": 4, "op": "put_begin", "path": "/本机存储/pc-to-phone.txt" }),
        &[],
    )?;
    let handle = begin["h"].as_u64().ok_or("missing upload handle")?;
    let (chunk_r, _) = rpc(
        json!({ "id": 5, "op": "put_chunk", "h": handle, "offset": 0 }),
        &payload,
    )?;
    if chunk_r["ok"] != true {
        return Err(format!("put_chunk failed: {chunk_r}"));
    }
    let expect_hash = hex_lower(&sha256(&payload));
    let (end_r, _) = rpc(
        json!({ "id": 6, "op": "put_end", "h": handle, "size": payload.len(), "sha256": expect_hash }),
        &[],
    )?;
    if end_r["ok"] != true {
        return Err(format!("put_end failed: {end_r}"));
    }
    let (read_r, downloaded) = rpc(
        json!({ "id": 7, "op": "read", "path": "/本机存储/pc-to-phone.txt", "offset": 0, "len": 4096 }),
        &[],
    )?;
    if read_r["ok"] != true {
        return Err(format!("read failed: {read_r}"));
    }

    Ok((info, items, downloaded))
}
