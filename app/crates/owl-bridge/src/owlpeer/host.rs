//! `OwlHost`: serves paired OwlPeer clients over direct TCP and the relay
//! (ADR 0079 §4). Every request is decrypted by the session, then executed
//! against the local disk with canonical path containment.

use super::crypto::{self, HostAuth, Identity, b64, decode_msg, encode_msg};
use super::v2_transfer::{
    self, CHUNK_V2, DownloadSessionV2, EncryptedManifest, FileAead, OpenReadPool,
    ResumableUploadV2, ResumeBitmap, TransferCipher,
};
use super::ws::{self, WsIn, WsOut, WsUrl};
use super::{AbortOnDrop, AuthorizedStore, Pipe, now_secs, tcp_pipe};
use anyhow::{Context as _, Result, anyhow, bail};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio::sync::mpsc;
use tokio::task::AbortHandle;

/// Largest chunk a client may read or write per message.
pub(crate) const MAX_CHUNK: usize = 1024 * 1024;
/// UDP port for zero-secret LAN host discovery (`ADR 0081 Addendum B`).
pub(crate) const DISCOVERY_UDP_PORT: u16 = 19428;
/// Maximum wrong 6-digit short-code attempts before an active offer is revoked.
const MAX_SHORT_CODE_ATTEMPTS: u32 = 5;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(15);
/// Auto-detected direct candidates are re-read at most this often.
const ADVERTISE_REFRESH: Duration = Duration::from_secs(5);

/// Relay keepalive / watchdog timing (shortened by tests).
#[derive(Clone, Copy, Debug)]
pub(crate) struct RelayTiming {
    /// Text `ping` interval; the relay answers `pong`.
    pub ping: Duration,
    /// No inbound frame for this long = the link is dead (half-open TCP
    /// behind a TUN proxy / sleep / Wi-Fi change), so reconnect.
    pub dead: Duration,
    /// Longest wait for one outbound send to be accepted.
    pub send: Duration,
    /// First and largest retry delay after a full round of failures.
    pub backoff_min: Duration,
    pub backoff_max: Duration,
    /// A registration that stayed up this long resets the backoff.
    pub stable: Duration,
    /// While another endpoint is online, how often each other endpoint
    /// re-checks that it reaches the same room (`GET …/status`).
    pub room_check: Duration,
    /// An endpoint must be online this long before an "offline" room
    /// answer elsewhere counts as a separate room (not a reconnect blip).
    pub settle: Duration,
}

impl Default for RelayTiming {
    fn default() -> Self {
        Self {
            ping: Duration::from_secs(20),
            dead: Duration::from_secs(50),
            send: Duration::from_secs(20),
            backoff_min: Duration::from_secs(2),
            backoff_max: Duration::from_secs(30),
            stable: Duration::from_secs(60),
            room_check: Duration::from_secs(60),
            settle: Duration::from_secs(10),
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

// ---------------------------------------------------------------------------
// Path scope
// ---------------------------------------------------------------------------

/// What a client may reach: every drive (`/C:/…`), or one share root.
#[derive(Clone, Debug)]
pub(crate) struct Scope {
    /// Canonical share root; `None` exposes every drive.
    root: Option<PathBuf>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Target {
    Drives,
    Path(PathBuf),
}

const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

fn check_segment(seg: &str) -> Result<()> {
    if seg.trim_matches(['.', ' ']).is_empty() {
        bail!("Refused path segment '{seg}' (traversal)");
    }
    if seg.ends_with('.') || seg.ends_with(' ') {
        bail!("Refused path segment '{seg}' (trailing dot or space)");
    }
    if seg
        .chars()
        .any(|c| c.is_control() || matches!(c, '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*'))
    {
        bail!("Refused path segment '{seg}' (invalid character)");
    }
    let stem = seg.split('.').next().unwrap_or("").to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        bail!("Refused path segment '{seg}' (reserved device name)");
    }
    Ok(())
}

fn is_drive_segment(seg: &str) -> bool {
    let b = seg.as_bytes();
    b.len() == 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
}

impl Scope {
    pub fn new(share_root: Option<&Path>) -> Result<Self> {
        let root = match share_root {
            Some(p) => {
                let c = fs::canonicalize(p)
                    .with_context(|| format!("Share root {} does not exist", p.display()))?;
                if !c.is_dir() {
                    bail!("Share root {} is not a folder", p.display());
                }
                Some(c)
            }
            None => None,
        };
        Ok(Self { root })
    }

    pub fn share_root(&self) -> Option<&Path> {
        self.root.as_deref()
    }

    /// Maps a `/`-rooted URL path to a local target, refusing traversal,
    /// alternate data streams, device names and junction escapes.
    pub fn resolve(&self, url_path: &str) -> Result<Target> {
        let segs: Vec<&str> = url_path
            .split(['/', '\\'])
            .filter(|s| !s.is_empty())
            .collect();
        match &self.root {
            None => {
                let Some((drive, rest)) = segs.split_first() else {
                    return Ok(Target::Drives);
                };
                if !is_drive_segment(drive) {
                    bail!("Path must start with a drive (e.g. /C:/): {url_path}");
                }
                let mut p = PathBuf::from(format!("{}:\\", drive[..1].to_ascii_uppercase()));
                for s in rest {
                    check_segment(s)?;
                    p.push(s);
                }
                Ok(Target::Path(p))
            }
            Some(root) => {
                let mut p = root.clone();
                for s in &segs {
                    check_segment(s)?;
                    p.push(s);
                }
                // Junction / symlink escape: the deepest existing ancestor must
                // canonicalize inside the root.
                let mut probe = p.as_path();
                loop {
                    if probe.exists() {
                        let c = fs::canonicalize(probe)?;
                        if !c.starts_with(root) {
                            bail!("Refused path outside the shared folder: {url_path}");
                        }
                        break;
                    }
                    match probe.parent() {
                        Some(parent) => probe = parent,
                        None => break,
                    }
                }
                Ok(Target::Path(p))
            }
        }
    }

    pub fn resolve_path(&self, url_path: &str) -> Result<PathBuf> {
        match self.resolve(url_path)? {
            Target::Path(p) if !self.is_root(&p) => Ok(p),
            _ => bail!("Refused: cannot modify the host root ({url_path})"),
        }
    }

    fn is_root(&self, p: &Path) -> bool {
        match &self.root {
            Some(r) => p == r.as_path(),
            None => p.parent().is_none(),
        }
    }
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

fn fmt_mtime(m: &fs::Metadata) -> String {
    m.modified()
        .ok()
        .map(|t| {
            chrono::DateTime::<chrono::Local>::from(t)
                .format("%Y-%m-%d %H:%M")
                .to_string()
        })
        .unwrap_or_default()
}

fn list_drives() -> Vec<Value> {
    let mask = crate::fs_provider::logical_drives_bitmask();
    (0..26u8)
        .filter(|i| mask & (1 << i) != 0)
        .map(|i| {
            json!({ "name": format!("{}:", (b'A' + i) as char), "isDir": true, "size": 0, "mtime": "", "link": false })
        })
        .collect()
}

struct Upload {
    part: PathBuf,
    dest: PathBuf,
    file: File,
    hasher: Sha256,
    written: u64,
}

/// Per-session mutable state (legacy uploads, v2 resumable uploads, stateful v2 downloads, pooled read handles).
#[derive(Default)]
pub(crate) struct SessionState {
    uploads: HashMap<u64, Upload>,
    uploads_v2: HashMap<String, ResumableUploadV2>,
    downloads_v2: HashMap<String, DownloadSessionV2>,
    read_pool: OpenReadPool,
    session_master: [u8; 32],
    next_handle: u64,
}

impl Drop for SessionState {
    fn drop(&mut self) {
        // Legacy v1 uploads are non-resumable, so clean them up.
        for (_, u) in self.uploads.drain() {
            drop(u.file);
            let _ = fs::remove_file(&u.part);
        }
        // CRITICAL (OwlPeer v2): NEVER delete `.owlpart` / `.owlresume` staging files on disconnect;
        // they stay intact for 24h breakpoint resume on reconnect.
        self.uploads_v2.clear();
    }
}

fn str_arg<'a>(h: &'a Value, k: &str) -> Result<&'a str> {
    h.get(k)
        .and_then(Value::as_str)
        .with_context(|| format!("Missing '{k}'"))
}

fn u64_arg(h: &Value, k: &str) -> Result<u64> {
    h.get(k)
        .and_then(Value::as_u64)
        .with_context(|| format!("Missing '{k}'"))
}

fn part_path(dest: &Path, handle: u64) -> PathBuf {
    let name = dest
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    dest.with_file_name(format!(".{name}.{handle}.owlpeer-part"))
}

/// Executes one decoded request. Returns the response header fields and an
/// optional binary payload.
pub(crate) fn execute(
    shared: &HostShared,
    st: &mut SessionState,
    h: &Value,
    data: Vec<u8>,
) -> Result<(Value, Vec<u8>)> {
    let scope = &shared.scope;
    let op = str_arg(h, "op")?;
    match op {
        "ping" => Ok((json!({}), Vec::new())),
        "info" => Ok((
            json!({
                "name": shared.name,
                "hostId": shared.identity.host_id(),
                "direct": shared.advertise(),
                "scoped": scope.share_root().is_some(),
            }),
            Vec::new(),
        )),
        "list" => {
            let items = match scope.resolve(str_arg(h, "path")?)? {
                Target::Drives => list_drives(),
                Target::Path(p) => {
                    let mut out = Vec::new();
                    for e in
                        fs::read_dir(&p).with_context(|| format!("Cannot list {}", p.display()))?
                    {
                        let Ok(e) = e else { continue };
                        let name = e.file_name().to_string_lossy().into_owned();
                        let ft = e.file_type().ok();
                        let link = ft.is_some_and(|t| t.is_symlink());
                        let meta = fs::metadata(e.path()).or_else(|_| e.metadata());
                        let (is_dir, size, mtime) = match &meta {
                            Ok(m) => (
                                m.is_dir(),
                                if m.is_dir() { 0 } else { m.len() },
                                fmt_mtime(m),
                            ),
                            Err(_) => (ft.is_some_and(|t| t.is_dir()), 0, String::new()),
                        };
                        out.push(json!({ "name": name, "isDir": is_dir, "size": size, "mtime": mtime, "link": link }));
                    }
                    out
                }
            };
            Ok((json!({ "items": items }), Vec::new()))
        }
        "stat" => match scope.resolve(str_arg(h, "path")?)? {
            Target::Drives => Ok((
                json!({ "exists": true, "isDir": true, "size": 0, "mtime": "" }),
                Vec::new(),
            )),
            Target::Path(p) => Ok((
                match fs::metadata(&p) {
                    Ok(m) => {
                        json!({ "exists": true, "isDir": m.is_dir(), "size": m.len(), "mtime": fmt_mtime(&m) })
                    }
                    Err(_) => json!({ "exists": false, "isDir": false, "size": 0, "mtime": "" }),
                },
                Vec::new(),
            )),
        },
        "read" => {
            let Target::Path(p) = scope.resolve(str_arg(h, "path")?)? else {
                bail!("Cannot read the drive list");
            };
            let offset = u64_arg(h, "offset")?;
            let len = (u64_arg(h, "len")? as usize).min(MAX_CHUNK);
            let (size, buf) = st.read_pool.read_at(&p, offset, len, &shared.file_opens)?;
            let got = buf.len();
            Ok((
                json!({ "size": size, "eof": offset + got as u64 >= size }),
                buf,
            ))
        }
        "v2_put_begin" => {
            let tid_hex = str_arg(h, "transferId")?.to_ascii_lowercase();
            let tid = v2_transfer::hex_decode_16(&tid_hex)?;
            let nonce_vec = crypto::unb64(str_arg(h, "nonce")?)?;
            let nonce: [u8; 16] = nonce_vec
                .try_into()
                .map_err(|_| anyhow!("Expected 16-byte transfer nonce"))?;
            let cipher = TransferCipher::parse(
                h.get("cipher")
                    .and_then(Value::as_str)
                    .unwrap_or("aes-256-gcm"),
            );
            let aead = FileAead::derive(&st.session_master, &nonce, tid, cipher, true)?;
            let (_stream_id, manifest) = aead.open_manifest(&data)?;
            let dest = scope.resolve_path(&manifest.rel_path)?;
            if dest.is_dir() {
                bail!("A folder named {} already exists", dest.display());
            }
            let staging_dir = v2_transfer::staging_dir_for(&dest);
            fs::create_dir_all(&staging_dir).ok();
            let now = now_secs();
            v2_transfer::gc_expired_staging(&staging_dir, now);
            let (part_path, resume_path) = v2_transfer::staging_paths(&dest, &tid_hex);

            let (file, bitmap, resumed) = if part_path.exists()
                && let Some(rb) = v2_transfer::load_resume_bitmap(&resume_path, now)
                && rb.file_size == manifest.file_size
                && rb.chunk_size == manifest.chunk_size
                && rb
                    .expected_sha256
                    .eq_ignore_ascii_case(&manifest.expected_sha256)
            {
                let f = OpenOptions::new()
                    .read(true)
                    .write(true)
                    .open(&part_path)
                    .with_context(|| format!("Reopen staging {}", part_path.display()))?;
                (f, rb, true)
            } else {
                let f = OpenOptions::new()
                    .create(true)
                    .truncate(true)
                    .read(true)
                    .write(true)
                    .open(&part_path)
                    .with_context(|| format!("Create staging {}", part_path.display()))?;
                let rb = ResumeBitmap::try_new(
                    tid_hex.clone(),
                    str_arg(h, "nonce")?.to_string(),
                    dest.to_string_lossy().into_owned(),
                    &manifest,
                    now,
                )?;
                v2_transfer::save_resume_bitmap(&resume_path, &rb)?;
                (f, rb, false)
            };
            let received_chunks = bitmap.received_count();
            let bitmap_b64 = b64(&bitmap.bitmap);
            st.uploads_v2.insert(
                tid_hex.clone(),
                ResumableUploadV2 {
                    transfer_id_hex: tid_hex,
                    part_path,
                    resume_path,
                    dest_path: dest,
                    file,
                    aead,
                    bitmap,
                },
            );
            Ok((
                json!({
                    "resumed": resumed,
                    "receivedChunks": received_chunks,
                    "bitmap": bitmap_b64,
                }),
                Vec::new(),
            ))
        }
        "v2_put_chunk" => {
            let tid_hex = str_arg(h, "transferId")?.to_ascii_lowercase();
            let u = st
                .uploads_v2
                .get_mut(&tid_hex)
                .context("Unknown v2 upload transferId")?;
            let (_stream_id, chunk_idx, _is_eof, plain) = u.aead.open_chunk(&data)?;
            if plain.len() > MAX_CHUNK {
                bail!("Decrypted v2 chunk too large");
            }
            let received = u.write_verified_chunk(chunk_idx, &plain, now_secs())?;
            Ok((
                json!({ "chunkIdx": chunk_idx, "receivedChunks": received }),
                Vec::new(),
            ))
        }
        "v2_put_commit" => {
            let tid_hex = str_arg(h, "transferId")?.to_ascii_lowercase();
            let u = st
                .uploads_v2
                .remove(&tid_hex)
                .context("Unknown v2 upload transferId")?;
            let expected = u.bitmap.expected_sha256.clone();
            let size = u.finalize()?;
            Ok((
                json!({ "committed": true, "size": size, "sha256": expected }),
                Vec::new(),
            ))
        }
        "v2_put_abort" => {
            let tid_hex = str_arg(h, "transferId")?.to_ascii_lowercase();
            if let Some(u) = st.uploads_v2.remove(&tid_hex) {
                drop(u.file);
                let _ = fs::remove_file(&u.part_path);
                let _ = fs::remove_file(&u.resume_path);
                if let Some(staging) = u.part_path.parent() {
                    let _ = fs::remove_dir(staging);
                }
            }
            Ok((json!({ "aborted": true }), Vec::new()))
        }
        "v2_get_begin" => {
            if st.downloads_v2.len() >= 32 {
                bail!("Too many concurrent v2 downloads in session");
            }
            let rel_path = str_arg(h, "path")?;
            let Target::Path(p) = scope.resolve(rel_path)? else {
                bail!("Cannot read the drive list");
            };
            let meta = fs::metadata(&p).with_context(|| format!("Not found: {}", p.display()))?;
            if meta.is_dir() {
                bail!("Remote path is a folder: {rel_path}");
            }
            let file_size = meta.len();
            let chunk_size =
                (h.get("chunkSize")
                    .and_then(Value::as_u64)
                    .unwrap_or(CHUNK_V2 as u64) as usize)
                    .clamp(v2_transfer::MIN_CHUNK_V2 as usize, MAX_CHUNK) as u32;
            let total_chunks = if file_size == 0 {
                0
            } else {
                file_size.div_ceil(u64::from(chunk_size))
            };
            let tid_hex = str_arg(h, "transferId")?.to_ascii_lowercase();
            let tid = v2_transfer::hex_decode_16(&tid_hex)?;
            if st.downloads_v2.contains_key(&tid_hex) {
                bail!("Duplicate active v2 download transferId {tid_hex}");
            }
            // Host-authoritative cryptographic nonce: NEVER trust a client-supplied nonce for
            // encrypting host->client chunks (eliminates AEAD `(key, nonce)` reuse attacks).
            let server_nonce = crypto::random_bytes::<16>()?;
            let cipher = TransferCipher::parse(
                h.get("cipher")
                    .and_then(Value::as_str)
                    .unwrap_or("aes-256-gcm"),
            );
            let stream_id = h.get("streamId").and_then(Value::as_u64).unwrap_or(1) as u32;
            let expected_sha256 = if h.get("verify").and_then(Value::as_bool).unwrap_or(true) {
                v2_transfer::sha256_file(&p)?
            } else {
                String::new()
            };
            let file_name = p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            let manifest = EncryptedManifest {
                file_name,
                rel_path: rel_path.to_string(),
                file_size,
                chunk_size,
                total_chunks,
                mtime,
                permissions: 0o644,
                expected_sha256,
                cipher,
            };
            manifest.validate()?;
            let aead = FileAead::derive(&st.session_master, &server_nonce, tid, cipher, false)?;
            let sealed = aead.seal_manifest(stream_id, &manifest)?;
            if total_chunks > 0 {
                st.downloads_v2.insert(
                    tid_hex,
                    DownloadSessionV2 {
                        path: p,
                        file_size,
                        chunk_size,
                        total_chunks,
                        stream_id,
                        aead,
                        sent_chunks: HashSet::new(),
                    },
                );
            }
            Ok((
                json!({ "streamId": stream_id, "nonce": b64(&server_nonce) }),
                sealed,
            ))
        }
        "v2_get_chunk" => {
            if h.get("nonce").is_some() {
                bail!("v2_get_chunk refuses client-supplied nonce (host-authoritative AEAD)");
            }
            let tid_hex = str_arg(h, "transferId")?.to_ascii_lowercase();
            let chunk_idx = u64_arg(h, "chunkIdx")?;
            let d = st
                .downloads_v2
                .get_mut(&tid_hex)
                .context("Unknown or completed v2 download transferId")?;
            if chunk_idx >= d.total_chunks {
                bail!(
                    "v2_get_chunk index {chunk_idx} out of range (total {})",
                    d.total_chunks
                );
            }
            if !d.sent_chunks.insert(chunk_idx) {
                bail!(
                    "v2_get_chunk refused duplicate chunk {chunk_idx} for {tid_hex} (AEAD nonce reuse prevented)"
                );
            }
            let offset = chunk_idx
                .checked_mul(u64::from(d.chunk_size))
                .context("v2_get_chunk offset overflow")?;
            let (size, buf) =
                st.read_pool
                    .read_at(&d.path, offset, d.chunk_size as usize, &shared.file_opens)?;
            let is_eof =
                offset.saturating_add(buf.len() as u64) >= size || chunk_idx + 1 >= d.total_chunks;
            let sealed = d.aead.seal_chunk(d.stream_id, chunk_idx, is_eof, &buf)?;
            let finished = d.sent_chunks.len() as u64 >= d.total_chunks;
            if finished {
                st.downloads_v2.remove(&tid_hex);
            }
            Ok((json!({ "chunkIdx": chunk_idx, "eof": is_eof }), sealed))
        }
        "v2_get_abort" => {
            let tid_hex = str_arg(h, "transferId")?.to_ascii_lowercase();
            st.downloads_v2.remove(&tid_hex);
            Ok((json!({ "aborted": true }), Vec::new()))
        }
        "hash" => {
            let Target::Path(p) = scope.resolve(str_arg(h, "path")?)? else {
                bail!("Cannot hash the drive list");
            };
            let mut f = File::open(&p).with_context(|| format!("Cannot open {}", p.display()))?;
            let mut hasher = Sha256::new();
            let mut buf = vec![0u8; 1024 * 1024];
            loop {
                let n = f.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
            }
            Ok((json!({ "sha256": hex(&hasher.finalize()) }), Vec::new()))
        }
        "put_begin" => {
            let dest = scope.resolve_path(str_arg(h, "path")?)?;
            if dest.is_dir() {
                bail!("A folder named {} already exists", dest.display());
            }
            st.next_handle += 1;
            let handle = st.next_handle;
            let part = part_path(&dest, handle);
            let file = OpenOptions::new()
                .create(true)
                .truncate(true)
                .write(true)
                .open(&part)
                .with_context(|| format!("Cannot create {}", part.display()))?;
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
                .context("Unknown upload handle")?;
            if offset != u.written {
                bail!(
                    "Upload chunk out of order (expected offset {}, got {offset})",
                    u.written
                );
            }
            if data.len() > MAX_CHUNK {
                bail!("Upload chunk too large");
            }
            u.file.write_all(&data)?;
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
                .context("Unknown upload handle")?;
            let Upload {
                part,
                dest,
                mut file,
                hasher,
                written,
            } = u;
            let finish = (|| -> Result<()> {
                file.flush()?;
                file.sync_all().ok();
                drop(file);
                if written != size {
                    bail!("Upload size mismatch ({written} of {size} bytes arrived)");
                }
                if let Some(expect) = h.get("sha256").and_then(Value::as_str) {
                    let got = hex(&hasher.finalize());
                    if !got.eq_ignore_ascii_case(expect) {
                        bail!("SHA-256 mismatch after upload (got {got})");
                    }
                }
                fs::rename(&part, &dest)
                    .with_context(|| format!("Cannot finalize {}", dest.display()))?;
                Ok(())
            })();
            if finish.is_err() {
                let _ = fs::remove_file(&part);
            }
            finish.map(|_| (json!({ "size": size }), Vec::new()))
        }
        "put_abort" => {
            if let Some(u) = st.uploads.remove(&u64_arg(h, "h")?) {
                drop(u.file);
                let _ = fs::remove_file(&u.part);
            }
            Ok((json!({}), Vec::new()))
        }
        "mkdir" => {
            let p = scope.resolve_path(str_arg(h, "path")?)?;
            if !p.is_dir() {
                fs::create_dir_all(&p).with_context(|| format!("Cannot create {}", p.display()))?;
            }
            Ok((json!({}), Vec::new()))
        }
        "delete" => {
            let p = scope.resolve_path(str_arg(h, "path")?)?;
            st.read_pool.evict(&p);
            let recursive = h.get("recursive").and_then(Value::as_bool).unwrap_or(false);
            let meta =
                fs::symlink_metadata(&p).with_context(|| format!("Not found: {}", p.display()))?;
            if meta.is_dir() {
                if recursive {
                    fs::remove_dir_all(&p)
                } else {
                    fs::remove_dir(&p)
                }
            } else {
                fs::remove_file(&p)
            }
            .with_context(|| format!("Cannot delete {}", p.display()))?;
            Ok((json!({}), Vec::new()))
        }
        "rename" => {
            let from = scope.resolve_path(str_arg(h, "from")?)?;
            let to = scope.resolve_path(str_arg(h, "to")?)?;
            st.read_pool.evict(&from);
            st.read_pool.evict(&to);
            if fs::symlink_metadata(&to).is_ok() {
                bail!("Destination already exists: {}", to.display());
            }
            fs::rename(&from, &to)
                .with_context(|| format!("Cannot rename {} to {}", from.display(), to.display()))?;
            Ok((json!({}), Vec::new()))
        }
        other => bail!("Unknown OwlPeer operation '{other}'"),
    }
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

// ---------------------------------------------------------------------------
// Host runtime
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum RelayState {
    Off,
    /// Waiting for an earlier endpoint's attempt (failover order).
    Standby,
    Connecting,
    Online,
    /// Reachable and serving the same relay room as the endpoint the host
    /// is registered on, so clients arriving here reach this host without a
    /// second registration (which the room would evict as a duplicate).
    Shared,
    /// DNS / TCP / proxy / TLS failed: not reachable from this network.
    Unreachable(String),
    /// No token for this relay on this PC, or the relay rejected it (401).
    /// Nothing is retried until the local token changes.
    TokenRequired(String),
    /// Reachable but refused, or the link died.
    Error(String),
}

impl RelayState {
    pub fn as_str(&self) -> &'static str {
        match self {
            RelayState::Off => "off",
            RelayState::Standby => "standby",
            RelayState::Connecting => "connecting",
            RelayState::Online => "online",
            RelayState::Shared => "shared",
            RelayState::Unreachable(_) => "unreachable",
            RelayState::TokenRequired(_) => "tokenRequired",
            RelayState::Error(_) => "error",
        }
    }

    pub fn error(&self) -> Option<&str> {
        match self {
            RelayState::Unreachable(e) | RelayState::TokenRequired(e) | RelayState::Error(e) => {
                Some(e)
            }
            _ => None,
        }
    }
}

/// Live status of one configured relay endpoint.
#[derive(Clone, Debug)]
pub(crate) struct RelayEndpoint {
    pub url: String,
    pub state: RelayState,
    /// Most recent failure (kept after recovery for diagnosis).
    pub last_error: Option<String>,
    pub last_error_at: u64,
    pub online_since: u64,
    /// Monotonic twin of `online_since` (sub-second settle checks).
    pub online_at: Option<Instant>,
    pub via_proxy: Option<String>,
    /// Consecutive failed attempts.
    pub failures: u32,
    /// For `Shared`: the endpoint whose registration this one reaches.
    pub shared_with: Option<String>,
    /// Last time this endpoint answered at all (registration or `/status`).
    pub checked_at: u64,
}

impl RelayEndpoint {
    pub fn new(url: String) -> Self {
        Self {
            url,
            state: RelayState::Off,
            last_error: None,
            last_error_at: 0,
            online_since: 0,
            online_at: None,
            via_proxy: None,
            failures: 0,
            shared_with: None,
            checked_at: 0,
        }
    }

    /// Whether clients that can reach this endpoint reach the host.
    pub fn reachable(&self) -> bool {
        matches!(self.state, RelayState::Online | RelayState::Shared)
    }

    /// Status JSON. Only whether a token is set is reported, never the token.
    pub fn to_json(&self, has_token: bool) -> Value {
        json!({
            "url": self.url,
            "hasToken": has_token,
            "state": self.state.as_str(),
            "error": self.state.error(),
            "lastError": self.last_error,
            "lastErrorAt": (self.last_error_at > 0).then_some(self.last_error_at),
            "onlineSince": (self.online_since > 0).then_some(self.online_since),
            "viaProxy": self.via_proxy,
            "failures": self.failures,
            "reachable": self.reachable(),
            "sharedWith": self.shared_with,
            "checkedAt": (self.checked_at > 0).then_some(self.checked_at),
        })
    }
}

struct SessionEntry {
    client_pub: Option<[u8; 32]>,
    abort: AbortHandle,
}

struct IssuedOffer {
    token: String,
    short_code: String,
    expires_at: u64,
    short_failures: u32,
}

fn normalize_short_code(raw: &str) -> Option<String> {
    let digits: String = raw.chars().filter(|c| !c.is_ascii_whitespace()).collect();
    if digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_digit()) {
        Some(digits)
    } else {
        None
    }
}

fn generate_short_code() -> Result<String> {
    // Rejection sampling eliminates modulo bias over 0..1_000_000.
    const LIMIT: u32 = (u32::MAX / 1_000_000) * 1_000_000;
    loop {
        let bytes = crypto::random_bytes::<4>()?;
        let n = u32::from_be_bytes(bytes);
        if n < LIMIT {
            return Ok(format!("{:06}", n % 1_000_000));
        }
    }
}

/// State shared by every host task.
pub(crate) struct HostShared {
    pub identity: Arc<Identity>,
    pub name: String,
    pub scope: Scope,
    pub authorized: Arc<AuthorizedStore>,
    pub paired: Mutex<Option<Arc<super::PairedStore>>>,
    pub advertise: Mutex<Vec<String>>,
    /// Bound port when `advertise` is auto-detected (0 = fixed list).
    auto_port: AtomicU16,
    advertised_at: Mutex<Option<Instant>>,
    offers: Mutex<Vec<IssuedOffer>>,
    sessions: Mutex<HashMap<u64, SessionEntry>>,
    next_session: AtomicU64,
    /// One entry per configured relay endpoint, in failover order.
    pub relays: Mutex<Vec<RelayEndpoint>>,
    /// This PC's relay tokens (read on every attempt, so a token added or
    /// fixed in settings applies without restarting the host).
    pub relay_tokens: Arc<super::RelayTokens>,
    /// Per-host OS file opens performed by `OpenReadPool` (isolated per host instance).
    pub file_opens: AtomicU64,
}

impl HostShared {
    pub fn new(
        identity: Arc<Identity>,
        name: String,
        scope: Scope,
        authorized: Arc<AuthorizedStore>,
        relay_tokens: Arc<super::RelayTokens>,
    ) -> Arc<Self> {
        Arc::new(Self {
            identity,
            name,
            scope,
            authorized,
            paired: Mutex::new(None),
            advertise: Mutex::new(Vec::new()),
            auto_port: AtomicU16::new(0),
            advertised_at: Mutex::new(None),
            offers: Mutex::new(Vec::new()),
            sessions: Mutex::new(HashMap::new()),
            next_session: AtomicU64::new(1),
            relays: Mutex::new(Vec::new()),
            relay_tokens,
            file_opens: AtomicU64::new(0),
        })
    }

    /// Attaches the PC's `PairedStore` so authenticated mobile clients can
    /// reverse-register their own `OwlPeer Host` during bidirectional pairing.
    pub fn set_paired(&self, store: Arc<super::PairedStore>) {
        *lock(&self.paired) = Some(store);
    }

    /// Fixed advertised list (explicit `--advertise`).
    pub fn set_advertise_fixed(&self, list: Vec<String>) {
        self.auto_port.store(0, Ordering::SeqCst);
        *lock(&self.advertise) = list;
    }

    /// Advertise every dialable local IPv4 on `port`, re-detected on use so
    /// a DHCP / Wi-Fi change reaches clients through `info`.
    pub fn set_advertise_auto(&self, port: u16) {
        self.auto_port.store(port, Ordering::SeqCst);
        *lock(&self.advertised_at) = None;
        self.advertise();
    }

    pub fn advertise(&self) -> Vec<String> {
        let port = self.auto_port.load(Ordering::SeqCst);
        if port != 0 {
            let mut at = lock(&self.advertised_at);
            if at.is_none_or(|t| t.elapsed() >= ADVERTISE_REFRESH) {
                let fresh: Vec<String> = super::local_ipv4s()
                    .into_iter()
                    .map(|ip| format!("{ip}:{port}"))
                    .collect();
                let mut cur = lock(&self.advertise);
                if *cur != fresh {
                    log::info!("owlpeer: direct candidates {fresh:?}");
                    *cur = fresh;
                }
                *at = Some(Instant::now());
            }
        }
        lock(&self.advertise).clone()
    }

    /// Configures the relay endpoints (failover order).
    pub fn set_relays(&self, urls: &[String]) {
        *lock(&self.relays) = urls.iter().cloned().map(RelayEndpoint::new).collect();
    }

    pub fn relay_snapshot(&self) -> Vec<RelayEndpoint> {
        lock(&self.relays).clone()
    }

    fn update_relay(&self, i: usize, f: impl FnOnce(&mut RelayEndpoint)) {
        if let Some(r) = lock(&self.relays).get_mut(i) {
            f(r);
        }
    }

    /// Another endpoint the host is registered on: `(url, online for)`.
    fn other_online(&self, i: usize) -> Option<(String, Duration)> {
        lock(&self.relays)
            .iter()
            .enumerate()
            .filter(|(j, r)| *j != i && r.state == RelayState::Online)
            .map(|(_, r)| {
                let up = r.online_at.map(|t| t.elapsed()).unwrap_or_default();
                (r.url.clone(), up)
            })
            .max_by_key(|(_, up)| *up)
    }

    /// An earlier endpoint has not given its verdict yet (failover order).
    fn earlier_pending(&self, i: usize) -> bool {
        lock(&self.relays).iter().take(i).any(|r| {
            matches!(
                r.state,
                RelayState::Off | RelayState::Standby | RelayState::Connecting
            )
        })
    }

    /// Marks endpoint `i` failed (`msg` is the raw error for `lastError`);
    /// returns its consecutive failure count.
    fn record_relay_failure(&self, i: usize, state: RelayState, msg: String) -> u32 {
        let mut failures = 0;
        self.update_relay(i, |r| {
            r.failures += 1;
            failures = r.failures;
            r.last_error = Some(msg);
            r.last_error_at = now_secs();
            r.online_since = 0;
            r.online_at = None;
            r.shared_with = None;
            r.state = state;
        });
        failures
    }

    /// New single-use pairing `(full_token, 6-digit short_code)` valid for `ttl`.
    pub fn issue_token_pair(&self, ttl: Duration) -> Result<(String, String)> {
        let tok = b64(&crypto::random_bytes::<18>()?);
        let mut offers = lock(&self.offers);
        let now = now_secs();
        offers.retain(|o| o.expires_at > now);
        let mut short_code = generate_short_code()?;
        while offers.iter().any(|o| o.short_code == short_code) {
            short_code = generate_short_code()?;
        }
        offers.push(IssuedOffer {
            token: tok.clone(),
            short_code: short_code.clone(),
            expires_at: now + ttl.as_secs(),
            short_failures: 0,
        });
        Ok((tok, short_code))
    }

    pub fn active_sessions(&self) -> usize {
        lock(&self.sessions)
            .values()
            .filter(|s| s.client_pub.is_some())
            .count()
    }

    /// Ends every live session of `client_pub` (revocation).
    pub fn drop_client(&self, client_pub: &[u8; 32]) -> usize {
        let mut n = 0;
        for s in lock(&self.sessions).values() {
            if s.client_pub.as_ref() == Some(client_pub) {
                s.abort.abort();
                n += 1;
            }
        }
        n
    }

    pub fn abort_all(&self) {
        for (_, s) in lock(&self.sessions).drain() {
            s.abort.abort();
        }
    }

    /// Spawns a session over `pipe`, tracked for revocation and shutdown.
    pub fn spawn_session(self: &Arc<Self>, pipe: Pipe) {
        self.spawn_session_with_peer(pipe, None);
    }

    /// Spawns a session with optional remote TCP peer IP for bidirectional reverse registration.
    pub fn spawn_session_with_peer(
        self: &Arc<Self>,
        pipe: Pipe,
        peer_ip: Option<std::net::IpAddr>,
    ) {
        let id = self.next_session.fetch_add(1, Ordering::Relaxed);
        let me = Arc::clone(self);
        let mut sessions = lock(&self.sessions);
        let task = tokio::spawn(async move {
            let res = serve_session(&me, id, pipe, peer_ip).await;
            if let Err(e) = res {
                log::debug!("owlpeer session {id} ended: {e:#}");
            }
            lock(&me.sessions).remove(&id);
        });
        sessions.insert(
            id,
            SessionEntry {
                client_pub: None,
                abort: task.abort_handle(),
            },
        );
    }
}

impl HostAuth for HostShared {
    fn admit(&self, client_pub: &[u8; 32], token: Option<&str>) -> bool {
        if self.authorized.contains(client_pub) {
            return true;
        }
        let Some(raw) = token else {
            return false;
        };
        let now = now_secs();
        let mut offers = lock(&self.offers);
        offers.retain(|o| o.expires_at > now);
        if offers.iter().any(|o| o.token == raw) {
            return true;
        }
        if let Some(digits) = normalize_short_code(raw) {
            if offers.iter().any(|o| o.short_code == digits) {
                return true;
            }
            // Anti-brute-force: 5 failed 6-digit attempts invalidate active offers.
            let mut revoked = 0usize;
            offers.retain_mut(|o| {
                o.short_failures = o.short_failures.saturating_add(1);
                let keep = o.short_failures < MAX_SHORT_CODE_ATTEMPTS;
                if !keep {
                    revoked += 1;
                }
                keep
            });
            if revoked > 0 {
                log::warn!(
                    "owlpeer: revoked {revoked} active pairing offer(s) after {MAX_SHORT_CODE_ATTEMPTS} invalid 6-digit code attempts"
                );
            }
        }
        false
    }

    fn confirm(&self, client_pub: &[u8; 32], token: Option<&str>, name: &str) -> bool {
        let now = now_secs();
        let consume_match = |raw: &str| -> bool {
            let mut offers = lock(&self.offers);
            offers.retain(|o| o.expires_at > now);
            let digits = normalize_short_code(raw);
            if let Some(idx) = offers
                .iter()
                .position(|o| o.token == raw || digits.as_deref() == Some(o.short_code.as_str()))
            {
                offers.remove(idx);
                true
            } else {
                false
            }
        };
        if self.authorized.contains(client_pub) {
            if let Some(t) = token {
                let _ = consume_match(t);
            }
            return true;
        }
        let Some(t) = token else { return false };
        consume_match(t) && self.authorized.add(client_pub, name).is_ok()
    }
}

fn handle_register_reverse(
    shared: &HostShared,
    client_pub: &[u8; 32],
    client_name: &str,
    peer_ip: Option<std::net::IpAddr>,
    header: &Value,
) -> Result<(Value, Vec<u8>)> {
    let Some(paired) = lock(&shared.paired).clone() else {
        bail!("Reverse pairing store is not attached on this host");
    };
    let host_id = crypto::host_id_for(client_pub);
    let pub_key = b64(client_pub);
    let name = header
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let trimmed = client_name.trim();
            (!trimmed.is_empty()).then_some(trimmed)
        })
        .unwrap_or("Android Device")
        .chars()
        .take(64)
        .collect::<String>();

    let port = header
        .get("port")
        .and_then(Value::as_u64)
        .and_then(|p| u16::try_from(p).ok())
        .filter(|&p| p > 0);

    let mut direct: Vec<String> = Vec::new();
    // Prefer the real TCP peer IP observed on this authenticated LAN connection first.
    if let (Some(ip), Some(p)) = (peer_ip, port)
        && !ip.is_unspecified()
    {
        let observed = match ip {
            std::net::IpAddr::V4(v4) => format!("{v4}:{p}"),
            std::net::IpAddr::V6(v6) => format!("[{v6}]:{p}"),
        };
        direct.push(observed);
    }
    if let Some(arr) = header.get("direct").and_then(Value::as_array) {
        for item in arr {
            if let Some(raw) = item.as_str() {
                let s = raw.trim();
                if !s.is_empty()
                    && s.contains(':')
                    && !s.chars().any(|c| c.is_whitespace() || c.is_control())
                    && !direct.iter().any(|d| d == s)
                {
                    direct.push(s.to_string());
                }
            }
        }
    }

    let mut relay_inputs: Vec<String> = Vec::new();
    if let Some(r) = header.get("relay").and_then(Value::as_str) {
        relay_inputs.push(r.to_string());
    }
    if let Some(arr) = header.get("relays").and_then(Value::as_array) {
        for item in arr {
            if let Some(r) = item.as_str() {
                relay_inputs.push(r.to_string());
            }
        }
    }
    let relays = super::canonical_relays(&relay_inputs);
    let relay = relays.first().cloned().unwrap_or_default();

    let record = super::PairedHost {
        host_id: host_id.clone(),
        name: name.clone(),
        pub_key,
        direct: direct.clone(),
        relay,
        relays,
        added_at: now_secs(),
    };
    paired.upsert(record)?;
    log::info!("owlpeer: reverse-registered paired peer {name} ({host_id}) direct={direct:?}");
    Ok((
        json!({
            "hostId": host_id,
            "name": name,
            "direct": direct,
        }),
        Vec::new(),
    ))
}

async fn serve_session(
    shared: &Arc<HostShared>,
    id: u64,
    mut pipe: Pipe,
    peer_ip: Option<std::net::IpAddr>,
) -> Result<()> {
    let out = crypto::host_handshake(
        &mut pipe,
        &shared.identity,
        &shared.name,
        shared.as_ref(),
        HANDSHAKE_TIMEOUT,
    )
    .await?;
    if let Some(e) = lock(&shared.sessions).get_mut(&id) {
        e.client_pub = Some(out.client_pub);
    }
    log::info!(
        "owlpeer: session {id} opened by {} ({})",
        out.client_name,
        b64(&out.client_pub)
    );
    let crypto::Keys {
        mut send,
        mut recv,
        session_master,
        sas_code: _,
    } = out.keys;
    let Pipe { tx, mut rx, guards } = pipe;
    let _guards = guards;
    let mut state = SessionState::default();
    state.session_master = session_master;
    let client_name = out.client_name.clone();
    while let Some(frame) = rx.recv().await {
        // A revoked key stops being served even mid-session.
        if !shared.authorized.contains(&out.client_pub) {
            bail!("Client key was revoked");
        }
        let (header, data) = decode_msg(recv.open(frame)?)?;
        let req_id = header.get("id").cloned().unwrap_or(Value::Null);
        let result = if header.get("op").and_then(Value::as_str) == Some("register_reverse") {
            handle_register_reverse(shared, &out.client_pub, &client_name, peer_ip, &header)
        } else {
            let me = Arc::clone(shared);
            let (st, r) = tokio::task::spawn_blocking(move || {
                let r = execute(&me, &mut state, &header, data);
                (state, r)
            })
            .await
            .map_err(|e| anyhow!("Host worker failed: {e}"))?;
            state = st;
            r
        };
        let (mut resp, payload) = match result {
            Ok((mut v, d)) => {
                v["ok"] = json!(true);
                (v, d)
            }
            Err(e) => (
                json!({ "ok": false, "error": format!("{e:#}") }),
                Vec::new(),
            ),
        };
        resp["id"] = req_id;
        let sealed = send.seal(encode_msg(&resp, &payload))?;
        if tx.send(sealed).await.is_err() {
            break;
        }
    }
    Ok(())
}

/// TCP accept loop for direct LAN / Tailscale clients.
pub(crate) async fn accept_loop(shared: Arc<HostShared>, listener: TcpListener) {
    loop {
        match listener.accept().await {
            Ok((stream, addr)) => {
                let _ = stream.set_nodelay(true);
                shared.spawn_session_with_peer(tcp_pipe(stream), Some(addr.ip()));
            }
            Err(e) => {
                log::warn!("owlpeer accept failed: {e}");
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    }
}

/// UDP LAN discovery responder (ADR 0081 Addendum B): replies only with public
/// host identity and dialable LAN endpoints — never pairing tokens or secrets.
pub(crate) async fn discovery_loop(
    shared: Arc<HostShared>,
    socket: tokio::net::UdpSocket,
    tcp_port: u16,
) {
    let mut buf = [0u8; 2048];
    loop {
        let Ok((n, src)) = socket.recv_from(&mut buf).await else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let Ok(req) = serde_json::from_slice::<Value>(&buf[..n]) else {
            continue;
        };
        if req.get("t").and_then(Value::as_str) != Some("owlpeer_discover_v1") {
            continue;
        }
        let nonce: String = req
            .get("nonce")
            .and_then(Value::as_str)
            .unwrap_or("")
            .chars()
            .take(64)
            .collect();
        let reply = json!({
            "t": "owlpeer_here_v1",
            "nonce": nonce,
            "hostId": shared.identity.host_id(),
            "name": shared.name,
            "pub": shared.identity.public_b64(),
            "port": tcp_port,
            "direct": shared.advertise(),
        });
        if let Ok(bytes) = serde_json::to_vec(&reply) {
            let _ = socket.send_to(&bytes, src).await;
        }
    }
}

enum RelayEv {
    Ws(WsIn),
    WsClosed,
    Out([u8; 8], Vec<u8>),
    Ended([u8; 8]),
    Ping,
}

fn sid_hex(sid: &[u8; 8]) -> String {
    hex(sid)
}

fn sid_from_hex(s: &str) -> Option<[u8; 8]> {
    if s.len() != 16 {
        return None;
    }
    let mut out = [0u8; 8];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(s.get(i * 2..i * 2 + 2)?, 16).ok()?;
    }
    Some(out)
}

/// Keeps the host reachable through every configured relay endpoint.
///
/// One lane per endpoint. Lane 0 registers; a later lane waits until every
/// earlier one has a verdict (failover order). Once the host is registered
/// somewhere, every other lane asks its endpoint for this host's room
/// (`GET …/status?hostId=`): the Worker domain and the Pages route bind the
/// same Durable Object namespace, so normally the room is shared and the
/// lane reports `shared` — a second registration would only make the room
/// evict one socket for the other. If an endpoint reports the room empty
/// while the host has been online elsewhere for `settle`, its rooms are
/// separate (another deployment), and the lane registers there too.
/// Never returns; every failure is visible per endpoint and in the log.
pub(crate) async fn relay_loop(shared: Arc<HostShared>, relays: Vec<WsUrl>, timing: RelayTiming) {
    let _lanes: Vec<AbortOnDrop> = relays
        .into_iter()
        .enumerate()
        .map(|(i, url)| {
            AbortOnDrop(tokio::spawn(relay_lane(
                Arc::clone(&shared),
                i,
                url,
                timing,
            )))
        })
        .collect();
    std::future::pending::<()>().await;
}

async fn relay_lane(shared: Arc<HostShared>, i: usize, url: WsUrl, timing: RelayTiming) {
    let mut backoff = timing.backoff_min;
    let host_id = shared.identity.host_id().to_string();
    let canonical = url.canonical();
    loop {
        // No token on this PC: say so and wait for one (no network traffic).
        let Some(token) = shared.relay_tokens.get(&canonical) else {
            wait_for_token(&shared, i, &canonical, None).await;
            continue;
        };
        if let Some((primary, up)) = shared.other_online(i) {
            match check_room(&url, &host_id, shared.identity.public_key(), &token).await {
                Ok((RoomCheck::Online, via_proxy)) => {
                    let first = shared.relay_snapshot().get(i).map(|r| r.state.clone())
                        != Some(RelayState::Shared);
                    shared.update_relay(i, |r| {
                        r.state = RelayState::Shared;
                        r.shared_with = Some(primary.clone());
                        r.failures = 0;
                        r.via_proxy = via_proxy;
                        r.checked_at = now_secs();
                    });
                    if first {
                        log::info!(
                            "owlpeer relay {}: reachable, same room as {primary}",
                            url.canonical()
                        );
                    }
                    backoff = timing.backoff_min;
                    // Re-check periodically; wake early if the primary drops.
                    let until = Instant::now() + timing.room_check;
                    while Instant::now() < until && shared.other_online(i).is_some() {
                        tokio::time::sleep(Duration::from_millis(250).min(timing.room_check)).await;
                    }
                    continue;
                }
                Ok((RoomCheck::Offline, _)) if up < timing.settle => {
                    // The primary only just came up: ask again shortly.
                    tokio::time::sleep(timing.backoff_min).await;
                    continue;
                }
                Ok((RoomCheck::Offline, _)) => {
                    log::warn!(
                        "owlpeer relay {}: separate room from {primary}; registering here too",
                        url.canonical()
                    );
                }
                Err((RelayState::TokenRequired(_), _)) => {
                    wait_for_token(&shared, i, &canonical, Some(token)).await;
                    continue;
                }
                Err((state, msg)) => {
                    let failures = shared.record_relay_failure(i, state, msg.clone());
                    log_failure(&url, &msg, failures, false);
                    tokio::time::sleep(backoff.max(timing.backoff_min)).await;
                    backoff = (backoff * 2).min(timing.room_check.max(timing.backoff_max));
                    continue;
                }
            }
        } else if shared.earlier_pending(i) {
            shared.update_relay(i, |r| {
                if matches!(r.state, RelayState::Off | RelayState::Shared) {
                    r.state = RelayState::Standby;
                }
            });
            tokio::time::sleep(timing.backoff_min.min(Duration::from_millis(500))).await;
            continue;
        }

        shared.update_relay(i, |r| r.state = RelayState::Connecting);
        let started = Instant::now();
        let (was_online, res) = relay_once(&shared, i, &url, &token, timing).await;
        let err = match res {
            Ok(()) => anyhow!("the relay closed the connection"),
            Err(e) => e,
        };
        if ws::find_error(&err).is_some_and(ws::RelayConnectError::auth_failed) {
            wait_for_token(&shared, i, &canonical, Some(token)).await;
            continue;
        }
        let unconfigured =
            ws::find_error(&err).is_some_and(ws::RelayConnectError::relay_unconfigured);
        let unreachable = !was_online && ws::is_unreachable(&err);
        let msg = format!("{err:#}");
        let state = if unreachable {
            RelayState::Unreachable(format!("Relay unreachable from this network: {msg}"))
        } else {
            RelayState::Error(msg.clone())
        };
        let failures = shared.record_relay_failure(i, state, msg.clone());
        log_failure(&url, &msg, failures, was_online);
        if was_online && started.elapsed() >= timing.stable {
            // Was up for a while: retry promptly.
            backoff = timing.backoff_min;
        }
        if unconfigured {
            // The operator must set RELAY_TOKEN first: check rarely.
            backoff = timing.backoff_max;
        }
        tokio::time::sleep(backoff).await;
        backoff = (backoff * 2).min(timing.backoff_max);
    }
}

/// Marks endpoint `i` "relay token required" (none on this PC, or `rejected`
/// by the relay) and waits — without touching the network — until this
/// PC's token for it changes.
async fn wait_for_token(shared: &HostShared, i: usize, url: &str, rejected: Option<String>) {
    let msg = if rejected.is_some() {
        format!("relay token required: {url} rejected this PC's token (HTTP 401)")
    } else {
        format!("relay token required: no token for {url} on this PC")
    };
    let first = !matches!(
        shared.relay_snapshot().get(i).map(|r| &r.state),
        Some(RelayState::TokenRequired(m)) if *m == msg
    );
    if first {
        shared.record_relay_failure(i, RelayState::TokenRequired(msg.clone()), msg.clone());
        log::warn!("owlpeer relay: {msg}");
    }
    while shared.relay_tokens.get(url) == rejected {
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

/// Logs every state change, then every 10th repeat (no flood).
fn log_failure(url: &WsUrl, msg: &str, failures: u32, was_online: bool) {
    if failures <= 3 || failures.is_multiple_of(10) || was_online {
        log::warn!(
            "owlpeer relay {}: {msg} (attempt {failures})",
            url.canonical()
        );
    }
}

/// What an endpoint's `/status` says about this host's relay room.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RoomCheck {
    Online,
    Offline,
}

/// Reads a relay `/status` reply. Anything but the relay's JSON (e.g. the
/// site's HTML before the relay route is deployed) is an error naming what
/// answered.
pub(crate) fn interpret_status(url: &str, reply: &ws::HttpReply) -> Result<RoomCheck, String> {
    if reply.status == 200
        && let Ok(v) = serde_json::from_str::<Value>(&reply.body)
        && v["ok"] == true
        && let Some(online) = v["online"].as_bool()
    {
        return Ok(if online {
            RoomCheck::Online
        } else {
            RoomCheck::Offline
        });
    }
    Err(match reply.status {
        500..=599 => format!("{url} answered HTTP {}: relay error", reply.status),
        code => ws::not_a_relay(url, code, &reply.content_type),
    })
}

/// `GET {base}/v2/status?room=` (fallback to legacy `/status?hostId=` on v1 relays).
async fn check_room(
    url: &WsUrl,
    host_id: &str,
    host_pub: &[u8; 32],
    token: &str,
) -> Result<(RoomCheck, Option<String>), (RelayState, String)> {
    let room = crypto::blind_room_id(host_pub);
    let hmac_hdr = crypto::relay_hmac_auth(token, &room, "status", now_secs());
    // Strict v2 HMAC admission: never send plaintext `Authorization: Bearer` on `/v2/status`.
    let v2_reply = ws::http_get_headers(
        url,
        &format!("/v2/status?room={room}"),
        None,
        &[("X-Owl-Auth", &hmac_hdr)],
    )
    .await;
    let reply = match v2_reply {
        Ok(r) if !r.is_v2_relay && matches!(r.status, 400 | 401 | 404) => {
            ws::http_get(url, &format!("/status?hostId={host_id}"), Some(token)).await
        }
        other => other,
    };
    match reply {
        Ok(reply) if reply.status == 401 => {
            let msg = format!(
                "{} rejected this PC's relay token (HTTP 401)",
                url.canonical()
            );
            Err((RelayState::TokenRequired(msg.clone()), msg))
        }
        Ok(reply) => match interpret_status(&url.canonical(), &reply) {
            Ok(room) => Ok((room, reply.via_proxy)),
            Err(msg) => Err((RelayState::Error(msg.clone()), msg)),
        },
        Err(e) => {
            let msg = e.to_string();
            Err((
                RelayState::Unreachable(format!("Relay unreachable from this network: {msg}")),
                msg,
            ))
        }
    }
}

async fn send_bounded<T>(tx: &mpsc::Sender<T>, v: T, limit: Duration) -> Result<()> {
    match tokio::time::timeout(limit, tx.send(v)).await {
        Ok(Ok(())) => Ok(()),
        Ok(Err(_)) => bail!("relay socket writer stopped"),
        Err(_) => bail!(
            "relay socket stalled: a send waited over {} s",
            limit.as_secs()
        ),
    }
}

/// One registration on endpoint `i`. Prefers blind v2 `/v2/ws?role=host&room=<sha256>`
/// with time-windowed `X-Owl-Auth` HMAC (zero Ed25519 pubkey/hostId exposure on the relay),
/// falling back seamlessly to legacy v1 `/ws?role=host&hostId=...` only on v1 relays.
async fn relay_once(
    shared: &Arc<HostShared>,
    i: usize,
    relay: &WsUrl,
    token: &str,
    timing: RelayTiming,
) -> (bool, Result<()>) {
    let now = now_secs();
    let room = crypto::blind_room_id(shared.identity.public_key());
    let hmac_hdr = crypto::relay_hmac_auth(token, &room, "host", now);
    let (owner_key, owner_ts, owner_sig) = match shared.identity.v2_owner_auth_headers(&room, now) {
        Ok(h) => h,
        Err(e) => return (false, Err(e)),
    };
    // Strict v2 HMAC admission + blind Ed25519 host ownership proof (zero Bearer / host_pub leak).
    let v2_res = ws::connect_ex_headers(
        relay,
        &format!("/v2/ws?role=host&room={room}"),
        None,
        &[
            ("X-Owl-Auth", &hmac_hdr),
            ("X-Owl-Owner-Key", &owner_key),
            ("X-Owl-Owner-Ts", &owner_ts),
            ("X-Owl-Owner-Sig", &owner_sig),
        ],
    )
    .await;
    let c = match v2_res {
        Ok(c) => c,
        Err(e) if !e.is_v2_relay && matches!(e.http_status, Some(400 | 401 | 403 | 404)) => {
            let q = shared.identity.relay_register_query(now_secs());
            match ws::connect_ex(relay, &format!("/ws?{q}"), Some(token)).await {
                Ok(c) => c,
                Err(e2) => return (false, Err(e2.into())),
            }
        }
        Err(e) => return (false, Err(e.into())),
    };
    let mut recovered = 0;
    shared.update_relay(i, |r| {
        recovered = r.failures;
        r.failures = 0;
        r.state = RelayState::Online;
        r.online_since = now_secs();
        r.online_at = Some(Instant::now());
        r.checked_at = now_secs();
        r.shared_with = None;
        r.via_proxy = c.via_proxy.clone();
    });
    let via = c
        .via_proxy
        .as_deref()
        .map(|p| format!(" via proxy {p}"))
        .unwrap_or_default();
    if recovered > 0 {
        log::warn!(
            "owlpeer relay: registered {} at {}{via} after {recovered} failed attempt(s)",
            shared.identity.host_id(),
            relay.canonical()
        );
    } else {
        log::info!(
            "owlpeer relay: registered {} at {}{via}",
            shared.identity.host_id(),
            relay.canonical()
        );
    }
    (true, serve_relay(shared, c, timing).await)
}

async fn serve_relay(
    shared: &Arc<HostShared>,
    c: ws::Connected,
    timing: RelayTiming,
) -> Result<()> {
    let mut conn = ws::spawn(c.r, c.w, true);
    let (ev_tx, mut ev_rx) = mpsc::channel::<RelayEv>(256);
    let mut guards: Vec<AbortOnDrop> = std::mem::take(&mut conn.guards);
    let ws_tx = conn.tx.clone();
    {
        let ev_tx = ev_tx.clone();
        let mut rx = conn.rx;
        guards.push(AbortOnDrop(tokio::spawn(async move {
            while let Some(m) = rx.recv().await {
                if ev_tx.send(RelayEv::Ws(m)).await.is_err() {
                    return;
                }
            }
            let _ = ev_tx.send(RelayEv::WsClosed).await;
        })));
    }
    {
        let ev_tx = ev_tx.clone();
        guards.push(AbortOnDrop(tokio::spawn(async move {
            loop {
                tokio::time::sleep(timing.ping).await;
                if ev_tx.send(RelayEv::Ping).await.is_err() {
                    return;
                }
            }
        })));
    }
    let mut last_rx = Instant::now();
    let mut subs: HashMap<[u8; 8], mpsc::Sender<Vec<u8>>> = HashMap::new();
    let result = loop {
        let Some(ev) = ev_rx.recv().await else {
            break Ok(());
        };
        if let RelayEv::Ws(_) = &ev {
            last_rx = Instant::now();
        }
        match ev {
            RelayEv::Ws(WsIn::Text(t)) => {
                if t == "pong" {
                    continue;
                }
                let Ok(ctrl) = serde_json::from_str::<Value>(&t) else {
                    continue;
                };
                let Some(sid) = ctrl
                    .get("sid")
                    .and_then(Value::as_str)
                    .and_then(sid_from_hex)
                else {
                    continue;
                };
                match ctrl.get("type").and_then(Value::as_str) {
                    Some("client_open") => {
                        let (in_tx, in_rx) = mpsc::channel::<Vec<u8>>(64);
                        let (out_tx, mut out_rx) = mpsc::channel::<Vec<u8>>(64);
                        let ev_tx = ev_tx.clone();
                        // Drains the session's last frames, then reports the end.
                        tokio::spawn(async move {
                            while let Some(f) = out_rx.recv().await {
                                if ev_tx.send(RelayEv::Out(sid, f)).await.is_err() {
                                    return;
                                }
                            }
                            let _ = ev_tx.send(RelayEv::Ended(sid)).await;
                        });
                        subs.insert(sid, in_tx);
                        shared.spawn_session(Pipe {
                            tx: out_tx,
                            rx: in_rx,
                            guards: Vec::new(),
                        });
                    }
                    Some("client_close") => {
                        subs.remove(&sid);
                    }
                    _ => {}
                }
            }
            RelayEv::Ws(WsIn::Binary(b)) => {
                if b.len() < 8 {
                    continue;
                }
                let mut sid = [0u8; 8];
                sid.copy_from_slice(&b[..8]);
                // Never block the relay loop on one slow session (that would
                // stall pings and every other session): a client that floods
                // past the window is closed instead.
                if let Some(tx) = subs.get(&sid) {
                    match tx.try_send(b[8..].to_vec()) {
                        Ok(()) => {}
                        Err(mpsc::error::TrySendError::Closed(_)) => {
                            subs.remove(&sid);
                        }
                        Err(mpsc::error::TrySendError::Full(_)) => {
                            subs.remove(&sid);
                            log::warn!(
                                "owlpeer relay: stream {} overflowed; closing it",
                                sid_hex(&sid)
                            );
                            let msg = json!({ "type": "client_close", "sid": sid_hex(&sid), "reason": "Host overloaded" });
                            if let Err(e) =
                                send_bounded(&ws_tx, WsOut::Text(msg.to_string()), timing.send)
                                    .await
                            {
                                break Err(e);
                            }
                        }
                    }
                }
            }
            RelayEv::Out(sid, frame) => {
                let mut wrapped = Vec::with_capacity(8 + frame.len());
                wrapped.extend_from_slice(&sid);
                wrapped.extend_from_slice(&frame);
                if let Err(e) = send_bounded(&ws_tx, WsOut::Binary(wrapped), timing.send).await {
                    break Err(e);
                }
            }
            RelayEv::Ended(sid) => {
                if subs.remove(&sid).is_some() {
                    let msg = json!({ "type": "client_close", "sid": sid_hex(&sid), "reason": "Host closed stream" });
                    if let Err(e) =
                        send_bounded(&ws_tx, WsOut::Text(msg.to_string()), timing.send).await
                    {
                        break Err(e);
                    }
                }
            }
            RelayEv::Ping => {
                let silent = last_rx.elapsed();
                if silent >= timing.dead {
                    break Err(anyhow!(
                        "relay went silent for {} s (no pong); the connection stalled, reconnecting",
                        silent.as_secs()
                    ));
                }
                if let Err(e) = send_bounded(&ws_tx, WsOut::Text("ping".into()), timing.send).await
                {
                    break Err(e);
                }
            }
            RelayEv::WsClosed => break Ok(()),
        }
    };
    drop(subs);
    drop(guards);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drive_scope_maps_and_refuses_traversal() {
        let s = Scope::new(None).unwrap();
        assert_eq!(s.resolve("/").unwrap(), Target::Drives);
        assert_eq!(s.resolve("").unwrap(), Target::Drives);
        assert_eq!(
            s.resolve("/d:/Work/a b.txt").unwrap(),
            Target::Path(PathBuf::from(r"D:\Work\a b.txt"))
        );
        assert_eq!(
            s.resolve("/C:").unwrap(),
            Target::Path(PathBuf::from(r"C:\"))
        );
        for bad in [
            "/D:/x/../../Windows",
            "/D:/..",
            "/D:/./x",
            "/D:/a/ ..",
            "/D:/file.txt:stream",
            "/D:/con",
            "/D:/nul.txt",
            "/D:/trail.",
            "/etc/passwd",
            "/D:/a\u{0}b",
            "/D:/a*",
        ] {
            assert!(s.resolve(bad).is_err(), "{bad} must be refused");
        }
        assert!(
            s.resolve_path("/C:").is_err(),
            "drive roots are not writable targets"
        );
    }

    #[test]
    fn share_scope_contains_paths() {
        let dir = std::env::temp_dir().join(format!("owlpeer-scope-{}", super::super::now_nanos()));
        fs::create_dir_all(dir.join("inner")).unwrap();
        let s = Scope::new(Some(&dir)).unwrap();
        let root = s.share_root().unwrap().to_path_buf();
        assert_eq!(s.resolve("/").unwrap(), Target::Path(root.clone()));
        assert_eq!(
            s.resolve("/inner/new.txt").unwrap(),
            Target::Path(root.join("inner").join("new.txt"))
        );
        assert!(s.resolve("/../x").is_err());
        assert!(s.resolve("/C:/Windows").is_err());
        assert!(s.resolve_path("/").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sid_hex_round_trips() {
        let sid = [0, 1, 0xab, 0xff, 9, 8, 7, 6];
        assert_eq!(sid_from_hex(&sid_hex(&sid)), Some(sid));
        assert_eq!(sid_from_hex("zz"), None);
    }
}
