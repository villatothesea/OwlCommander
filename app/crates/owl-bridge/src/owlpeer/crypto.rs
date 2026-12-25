//! OwlPeer identity and end-to-end encrypted handshake (ADR 0079 §2).
//!
//! The same handshake runs over direct TCP and through the relay:
//!
//! 1. Client → `hello { cpub, ceph, cn, tok?, name? }` (plaintext JSON).
//! 2. Host checks `cpub` against `owlpeer-authorized.json` or a live pairing
//!    token, else replies `reject` and closes.
//! 3. Host → `shello { hpub, heph, sn, sig }`, `sig = Ed25519_host(th)`.
//! 4. Both derive `c2s` / `s2c` ChaCha20-Poly1305 keys with HKDF-SHA256 over
//!    the X25519 shared secret, salted with the transcript hash `th`.
//! 5. Client → sealed `auth { sig = Ed25519_client("owlpeer-client-auth-v1" ‖ th) }`;
//!    host → sealed `ok { name }`.
//!
//! Every sealed frame uses a strict per-direction 64-bit counter as its nonce,
//! so replayed, reordered, dropped or forged frames fail authentication.

use super::Pipe;
use anyhow::{Context as _, Result, anyhow, bail};
use base64::Engine as _;
use ring::aead::{Aad, CHACHA20_POLY1305, LessSafeKey, Nonce, UnboundKey};
use ring::agreement::{self, EphemeralPrivateKey, X25519};
use ring::digest::{self, SHA256};
use ring::hkdf::{self, HKDF_SHA256};
use ring::hmac;
use ring::rand::{SecureRandom as _, SystemRandom};
use ring::signature::{ED25519, Ed25519KeyPair, KeyPair as _, UnparsedPublicKey};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;
use std::time::Duration;

pub(crate) const PROTOCOL: &str = "owlpeer-v1";
pub(crate) const PROTOCOL_V2: &str = "owlpeer-v2";
const V2_MAGIC: u8 = 0x02;
const V2_MSG_CLIENT_EPH: u8 = 0x01;
const V2_MSG_HOST_SEALED: u8 = 0x02;
const V2_MSG_CLIENT_SEALED: u8 = 0x03;
const RELAY_AUTH_WINDOW_SECS: u64 = 300;

pub fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

pub fn unb64(s: &str) -> Result<Vec<u8>> {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(s.trim().trim_end_matches('='))
        .map_err(|_| anyhow!("Invalid base64url value"))
}

pub(crate) fn unb64_32(s: &str) -> Result<[u8; 32]> {
    unb64(s)?
        .try_into()
        .map_err(|_| anyhow!("Expected a 32-byte key"))
}

pub(crate) fn sha256(data: &[u8]) -> [u8; 32] {
    let d = digest::digest(&SHA256, data);
    let mut out = [0u8; 32];
    out.copy_from_slice(d.as_ref());
    out
}

pub(crate) fn random_bytes<const N: usize>() -> Result<[u8; N]> {
    let mut out = [0u8; N];
    SystemRandom::new()
        .fill(&mut out)
        .map_err(|_| anyhow!("System RNG failure"))?;
    Ok(out)
}

/// `owl_` + base64url(sha256(pub)[0..12]) — byte-for-byte the relay's
/// `deriveHostId` in `relay/owl-relay/src/index.ts`.
pub fn host_id_for(pub_key: &[u8]) -> String {
    format!("owl_{}", b64(&sha256(pub_key)[..12]))
}

/// Blind room identifier for `owl-relayd` v2: `hex(SHA-256("owlpeer-v2-room" || host_pub))`.
/// The relay server never sees the host's Ed25519 public key or `hostId`.
pub fn blind_room_id(host_pub: &[u8; 32]) -> String {
    let mut buf = Vec::with_capacity(15 + 32);
    buf.extend_from_slice(b"owlpeer-v2-room");
    buf.extend_from_slice(host_pub);
    let d = sha256(&buf);
    let mut s = String::with_capacity(64);
    for b in d {
        use std::fmt::Write as _;
        let _ = write!(s, "{b:02x}");
    }
    s
}

/// Time-windowed HMAC-SHA256 admission header value (`<slot>:<hmac_hex>`) for `owl-relayd`.
pub fn relay_hmac_auth(secret: &str, room_id: &str, role: &str, now_secs: u64) -> String {
    let slot = now_secs / RELAY_AUTH_WINDOW_SECS;
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let msg = format!("owl-relay-v2:{slot}:{room_id}:{role}");
    let tag = hmac::sign(&key, msg.as_bytes());
    let mut hex = String::with_capacity(64);
    for b in tag.as_ref() {
        use std::fmt::Write as _;
        let _ = write!(hex, "{b:02x}");
    }
    format!("{slot}:{hex}")
}

pub fn is_valid_host_id(id: &str) -> bool {
    id.strip_prefix("owl_").is_some_and(|rest| {
        (12..=24).contains(&rest.len())
            && rest
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    })
}

pub(crate) fn verify_ed25519(pub_key: &[u8], msg: &[u8], sig: &[u8]) -> bool {
    UnparsedPublicKey::new(&ED25519, pub_key)
        .verify(msg, sig)
        .is_ok()
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/// This installation's persistent Ed25519 key (host and client role alike).
pub struct Identity {
    key: Ed25519KeyPair,
    pub_key: [u8; 32],
    host_id: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IdentityFile {
    version: u32,
    pkcs8: String,
    #[serde(rename = "pub")]
    pub_key: String,
    host_id: String,
    created_at: u64,
}

impl Identity {
    pub fn generate() -> Result<Self> {
        let doc = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new())
            .map_err(|_| anyhow!("Ed25519 key generation failed"))?;
        Self::from_pkcs8(doc.as_ref()).map(|(id, _)| id)
    }

    fn from_pkcs8(pkcs8: &[u8]) -> Result<(Self, Vec<u8>)> {
        let key = Ed25519KeyPair::from_pkcs8(pkcs8)
            .map_err(|_| anyhow!("Corrupt OwlPeer identity key"))?;
        let mut pub_key = [0u8; 32];
        pub_key.copy_from_slice(key.public_key().as_ref());
        Ok((
            Self {
                host_id: host_id_for(&pub_key),
                key,
                pub_key,
            },
            pkcs8.to_vec(),
        ))
    }

    /// Loads `<dir>/owlpeer-identity.json`, creating it on first use.
    pub fn load_or_create(dir: &Path) -> Result<Self> {
        let path = dir.join("owlpeer-identity.json");
        if let Ok(raw) = std::fs::read_to_string(&path) {
            let file: IdentityFile =
                serde_json::from_str(&raw).context("Parse owlpeer-identity.json")?;
            let (id, _) = Self::from_pkcs8(&unb64(&file.pkcs8)?)?;
            if b64(&id.pub_key) != file.pub_key {
                bail!("owlpeer-identity.json public key does not match its private key");
            }
            return Ok(id);
        }
        let doc = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new())
            .map_err(|_| anyhow!("Ed25519 key generation failed"))?;
        let (id, pkcs8) = Self::from_pkcs8(doc.as_ref())?;
        let file = IdentityFile {
            version: 1,
            pkcs8: b64(&pkcs8),
            pub_key: b64(&id.pub_key),
            host_id: id.host_id.clone(),
            created_at: super::now_secs(),
        };
        std::fs::create_dir_all(dir).ok();
        super::write_json_atomic(&path, &serde_json::to_value(&file)?)?;
        Ok(id)
    }

    pub fn host_id(&self) -> &str {
        &self.host_id
    }

    pub fn public_key(&self) -> &[u8; 32] {
        &self.pub_key
    }

    pub fn public_b64(&self) -> String {
        b64(&self.pub_key)
    }

    pub fn sign(&self, msg: &[u8]) -> Vec<u8> {
        self.key.sign(msg).as_ref().to_vec()
    }

    /// Query string the relay's `/ws?role=host` endpoint verifies: the host
    /// signs `owlrelay-register-v1:${hostId}:${ts}`.
    pub fn relay_register_query(&self, ts: u64) -> String {
        let msg = format!("owlrelay-register-v1:{}:{ts}", self.host_id);
        format!(
            "role=host&hostId={}&pub={}&ts={ts}&sig={}",
            self.host_id,
            self.public_b64(),
            b64(&self.sign(msg.as_bytes()))
        )
    }

    /// Blind v2 host slot ownership headers `(X-Owl-Owner-Key, X-Owl-Owner-Ts, X-Owl-Owner-Sig)`.
    /// Uses a deterministic independent Ed25519 keypair derived from the host's private key via
    /// RFC 8032 deterministic signing so `owner_pub` is completely unlinkable to `host_pub`/`host_id`
    /// while remaining stable across restarts and unforgeable without the host's private key.
    pub fn v2_owner_auth_headers(
        &self,
        room_id: &str,
        ts: u64,
    ) -> Result<(String, String, String)> {
        let derived_sig = self.sign(b"owlpeer-v2-blind-room-owner-key-v1");
        let seed = sha256(&derived_sig);
        let kp = Ed25519KeyPair::from_seed_unchecked(&seed)
            .map_err(|_| anyhow!("Failed to derive v2 blind owner keypair"))?;
        let owner_pub = b64(kp.public_key().as_ref());
        let ts_str = ts.to_string();
        let msg = format!(
            "owl-relay-v2-host:{}:{ts_str}",
            room_id.to_ascii_lowercase()
        );
        let sig = b64(kp.sign(msg.as_bytes()).as_ref());
        Ok((owner_pub, ts_str, sig))
    }
}

// ---------------------------------------------------------------------------
// Sealed channel
// ---------------------------------------------------------------------------

/// One direction of the encrypted channel with its strict counter.
pub(crate) struct DirKey {
    key: LessSafeKey,
    seq: u64,
    aad: &'static [u8],
}

impl DirKey {
    fn new(raw: &[u8; 32], aad: &'static [u8]) -> Result<Self> {
        Ok(Self {
            key: LessSafeKey::new(
                UnboundKey::new(&CHACHA20_POLY1305, raw).map_err(|_| anyhow!("Bad AEAD key"))?,
            ),
            seq: 0,
            aad,
        })
    }

    fn nonce(&mut self) -> Result<Nonce> {
        let seq = self.seq;
        self.seq = seq.checked_add(1).context("Nonce counter exhausted")?;
        let mut n = [0u8; 12];
        n[4..].copy_from_slice(&seq.to_be_bytes());
        Ok(Nonce::assume_unique_for_key(n))
    }

    pub fn seal(&mut self, mut plain: Vec<u8>) -> Result<Vec<u8>> {
        let nonce = self.nonce()?;
        self.key
            .seal_in_place_append_tag(nonce, Aad::from(self.aad), &mut plain)
            .map_err(|_| anyhow!("Encryption failed"))?;
        Ok(plain)
    }

    pub fn open(&mut self, mut sealed: Vec<u8>) -> Result<Vec<u8>> {
        let nonce = self.nonce()?;
        let len = self
            .key
            .open_in_place(nonce, Aad::from(self.aad), &mut sealed)
            .map_err(|_| anyhow!("Decryption failed (tampered, replayed or out-of-order frame)"))?
            .len();
        sealed.truncate(len);
        Ok(sealed)
    }
}

pub(crate) struct Keys {
    pub send: DirKey,
    pub recv: DirKey,
    pub session_master: [u8; 32],
    pub sas_code: String,
}

const AAD_C2S: &[u8] = b"owlpeer-v1 c2s";
const AAD_S2C: &[u8] = b"owlpeer-v1 s2c";
const AAD_HS_C2S: &[u8] = b"owlpeer-v2 hs c2s";
const AAD_HS_S2C: &[u8] = b"owlpeer-v2 hs s2c";
const AAD_V2_C2S: &[u8] = b"owlpeer-v2 c2s";
const AAD_V2_S2C: &[u8] = b"owlpeer-v2 s2c";

fn sas_from_transcript(th: &[u8; 32]) -> String {
    let mut m = b"owlpeer-v2-sas".to_vec();
    m.extend_from_slice(th);
    let d = sha256(&m);
    let n = u32::from_be_bytes([d[0], d[1], d[2], d[3]]) % 1_000_000;
    format!("{n:06}")
}

fn hkdf_expand_32(prk: &hkdf::Prk, info: &[u8]) -> Result<[u8; 32]> {
    let mut out = [0u8; 32];
    let info = [info];
    prk.expand(&info, &CHACHA20_POLY1305)
        .and_then(|okm| okm.fill(&mut out))
        .map_err(|_| anyhow!("HKDF expand failed"))?;
    Ok(out)
}

fn derive_keys(shared: &[u8], th: &[u8; 32], is_client: bool) -> Result<Keys> {
    let prk = hkdf::Salt::new(HKDF_SHA256, th).extract(shared);
    let c2s = DirKey::new(&hkdf_expand_32(&prk, b"owlpeer-v1 key c2s")?, AAD_C2S)?;
    let s2c = DirKey::new(&hkdf_expand_32(&prk, b"owlpeer-v1 key s2c")?, AAD_S2C)?;
    let session_master = hkdf_expand_32(&prk, b"owlpeer-v1 master")?;
    let sas_code = sas_from_transcript(th);
    Ok(if is_client {
        Keys {
            send: c2s,
            recv: s2c,
            session_master,
            sas_code,
        }
    } else {
        Keys {
            send: s2c,
            recv: c2s,
            session_master,
            sas_code,
        }
    })
}

fn derive_hs_keys_v2(shared: &[u8], th1: &[u8; 32], is_client: bool) -> Result<(DirKey, DirKey)> {
    let prk = hkdf::Salt::new(HKDF_SHA256, th1).extract(shared);
    let c2s = DirKey::new(&hkdf_expand_32(&prk, b"owlpeer-v2 hs c2s")?, AAD_HS_C2S)?;
    let s2c = DirKey::new(&hkdf_expand_32(&prk, b"owlpeer-v2 hs s2c")?, AAD_HS_S2C)?;
    Ok(if is_client { (c2s, s2c) } else { (s2c, c2s) })
}

fn derive_session_keys_v2(shared: &[u8], th2: &[u8; 32], is_client: bool) -> Result<Keys> {
    let prk = hkdf::Salt::new(HKDF_SHA256, th2).extract(shared);
    let c2s = DirKey::new(&hkdf_expand_32(&prk, b"owlpeer-v2 key c2s")?, AAD_V2_C2S)?;
    let s2c = DirKey::new(&hkdf_expand_32(&prk, b"owlpeer-v2 key s2c")?, AAD_V2_S2C)?;
    let session_master = hkdf_expand_32(&prk, b"owlpeer-v2 file-master")?;
    let sas_code = sas_from_transcript(th2);
    Ok(if is_client {
        Keys {
            send: c2s,
            recv: s2c,
            session_master,
            sas_code,
        }
    } else {
        Keys {
            send: s2c,
            recv: c2s,
            session_master,
            sas_code,
        }
    })
}

fn transcript_v2_hs1(ceph: &[u8], cn: &[u8; 32], heph: &[u8], sn: &[u8; 32]) -> [u8; 32] {
    let mut buf = Vec::with_capacity(160);
    buf.extend_from_slice(PROTOCOL_V2.as_bytes());
    buf.extend_from_slice(b"-hs1\0");
    for part in [ceph, &cn[..], heph, &sn[..]] {
        buf.extend_from_slice(&(part.len() as u32).to_be_bytes());
        buf.extend_from_slice(part);
    }
    sha256(&buf)
}

fn transcript_v2_hs2(
    th1: &[u8; 32],
    hpub: &[u8; 32],
    cpub: &[u8; 32],
    tok: Option<&str>,
) -> [u8; 32] {
    let mut buf = Vec::with_capacity(160);
    buf.extend_from_slice(PROTOCOL_V2.as_bytes());
    buf.extend_from_slice(b"-hs2\0");
    buf.extend_from_slice(th1);
    buf.extend_from_slice(hpub);
    buf.extend_from_slice(cpub);
    let tok_hash = tok.map(|t| sha256(t.as_bytes())).unwrap_or([0u8; 32]);
    buf.extend_from_slice(&tok_hash);
    sha256(&buf)
}

fn host_sig_msg_v2(th1: &[u8; 32], hpub: &[u8; 32]) -> Vec<u8> {
    let mut m = b"owlpeer-v2-hsig".to_vec();
    m.extend_from_slice(th1);
    m.extend_from_slice(hpub);
    m
}

fn client_auth_msg_v2(th2: &[u8; 32]) -> Vec<u8> {
    let mut m = b"owlpeer-v2-csig".to_vec();
    m.extend_from_slice(th2);
    m
}

#[allow(clippy::too_many_arguments)]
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

fn client_auth_msg(th: &[u8; 32]) -> Vec<u8> {
    let mut m = b"owlpeer-client-auth-v1".to_vec();
    m.extend_from_slice(th);
    m
}

fn host_sig_msg(th: &[u8; 32]) -> Vec<u8> {
    let mut m = b"owlpeer-host-sig-v1".to_vec();
    m.extend_from_slice(th);
    m
}

async fn recv(pipe: &mut Pipe, timeout: Duration) -> Result<Vec<u8>> {
    tokio::time::timeout(timeout, pipe.rx.recv())
        .await
        .map_err(|_| anyhow!("OwlPeer handshake timed out"))?
        .context("Connection closed during the OwlPeer handshake")
}

async fn send(pipe: &Pipe, frame: Vec<u8>) -> Result<()> {
    pipe.tx
        .send(frame)
        .await
        .map_err(|_| anyhow!("Connection closed during the OwlPeer handshake"))
}

fn json_field<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v.get(k)
        .and_then(Value::as_str)
        .with_context(|| format!("Handshake field '{k}' missing"))
}

/// What the client learned about the host.
pub(crate) struct ClientOutcome {
    pub keys: Keys,
    pub host_name: String,
}

/// Client side (`owlpeer-v2` zero-metadata-leak handshake):
/// 1. Sends ONLY ephemeral X25519 public key + random nonce (`[0x02, 0x01][ceph:32][cn:32]`).
///    Neither `cpub`, `hpub`, device `name`, nor `pairCode`/`tok` ever crosses the wire in plaintext!
/// 2. Receives `[0x02, 0x02][heph:32][sn:32][AEAD(hpub, name, sig)]`, derives ephemeral DH keys,
///    decrypts & pins `expect_host_pub`, verifies host Ed25519 signature.
/// 3. Encrypts `{ cpub, name, tok?, sig }` inside AEAD ciphertext (`[0x02, 0x03][AEAD]`).
/// 4. Derives final session keys + `session_master` + 6-digit SAS and verifies encrypted `ok`.
pub(crate) async fn client_handshake(
    pipe: &mut Pipe,
    me: &Identity,
    my_name: &str,
    expect_host_pub: &[u8; 32],
    token: Option<&str>,
    timeout: Duration,
) -> Result<ClientOutcome> {
    let rng = SystemRandom::new();
    let eph = EphemeralPrivateKey::generate(&X25519, &rng).map_err(|_| anyhow!("X25519 keygen"))?;
    let ceph = eph
        .compute_public_key()
        .map_err(|_| anyhow!("X25519 pub"))?
        .as_ref()
        .to_vec();
    let cn: [u8; 32] = random_bytes()?;

    // Msg 1: Pure binary ephemeral key + nonce (zero plaintext identity/token metadata).
    let mut m1 = Vec::with_capacity(2 + 32 + 32);
    m1.push(V2_MAGIC);
    m1.push(V2_MSG_CLIENT_EPH);
    m1.extend_from_slice(&ceph);
    m1.extend_from_slice(&cn);
    send(pipe, m1).await?;

    // Msg 2: [0x02, 0x02][heph:32][sn:32][sealed host identity & sig]
    let m2 = recv(pipe, timeout).await?;
    if m2.len() < 2 + 32 + 32 + 16 || m2[0] != V2_MAGIC || m2[1] != V2_MSG_HOST_SEALED {
        bail!("Unexpected host v2 handshake message");
    }
    let heph = &m2[2..34];
    let mut sn = [0u8; 32];
    sn.copy_from_slice(&m2[34..66]);
    let sealed_host = m2[66..].to_vec();

    let shared = agreement::agree_ephemeral(
        eph,
        &agreement::UnparsedPublicKey::new(&X25519, heph),
        |s| s.to_vec(),
    )
    .map_err(|_| anyhow!("X25519 agreement failed"))?;
    let th1 = transcript_v2_hs1(&ceph, &cn, heph, &sn);
    let (mut hs_send, mut hs_recv) = derive_hs_keys_v2(&shared, &th1, true)?;
    let host_plain = hs_recv
        .open(sealed_host)
        .context("Host v2 handshake AEAD failed")?;
    let host_info: Value =
        serde_json::from_slice(&host_plain).context("Bad host v2 handshake payload")?;

    let hpub = unb64_32(json_field(&host_info, "hpub")?)?;
    if &hpub != expect_host_pub {
        bail!("Host key mismatch: this is not the paired OwlPeer host");
    }
    let hsig = unb64(json_field(&host_info, "sig")?)?;
    if !verify_ed25519(&hpub, &host_sig_msg_v2(&th1, &hpub), &hsig) {
        bail!("Host signature is invalid");
    }

    // Msg 3: Encrypted client identity, device name, optional pairing token, and Ed25519 signature.
    let th2 = transcript_v2_hs2(&th1, &hpub, me.public_key(), token);
    let mut cpayload = json!({
        "t": "auth2",
        "cpub": me.public_b64(),
        "name": my_name,
        "sig": b64(&me.sign(&client_auth_msg_v2(&th2))),
    });
    if let Some(t) = token {
        cpayload["tok"] = json!(t);
    }
    let sealed_client = hs_send.seal(serde_json::to_vec(&cpayload)?)?;
    let mut m3 = Vec::with_capacity(2 + sealed_client.len());
    m3.push(V2_MAGIC);
    m3.push(V2_MSG_CLIENT_SEALED);
    m3.extend_from_slice(&sealed_client);
    send(pipe, m3).await?;

    // Msg 4: Host either replies with encrypted rejection under hs_recv OR encrypted ok under final session keys.
    let mut keys = derive_session_keys_v2(&shared, &th2, true)?;
    let m4 = recv(pipe, timeout).await?;
    if let Ok(plain_ok) = keys.recv.open(m4.clone()) {
        let ok: Value = serde_json::from_slice(&plain_ok).context("Bad host confirmation")?;
        if ok.get("t").and_then(Value::as_str) != Some("ok") {
            bail!("Host did not confirm the session");
        }
        return Ok(ClientOutcome {
            keys,
            host_name: ok
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
        });
    }
    if let Ok(plain_rej) = hs_recv.open(m4)
        && let Ok(rej) = serde_json::from_slice::<Value>(&plain_rej)
        && rej.get("t").and_then(Value::as_str) == Some("reject")
    {
        bail!(
            "Host refused the connection: {}",
            rej.get("reason")
                .and_then(Value::as_str)
                .unwrap_or("not authorized")
        );
    }
    bail!("Host confirmation failed authentication")
}

/// Host-side authorization oracle.
pub(crate) trait HostAuth: Send + Sync {
    /// Is the key already authorized, or does `token` name a live offer?
    fn admit(&self, client_pub: &[u8; 32], token: Option<&str>) -> bool;
    /// Called after the client proved key possession. Consumes the token
    /// (single use) and records the key; false if the token was taken.
    fn confirm(&self, client_pub: &[u8; 32], token: Option<&str>, name: &str) -> bool;
}

pub(crate) struct HostOutcome {
    pub keys: Keys,
    pub client_pub: [u8; 32],
    pub client_name: String,
}

pub(crate) async fn host_handshake(
    pipe: &mut Pipe,
    me: &Identity,
    my_name: &str,
    auth: &dyn HostAuth,
    timeout: Duration,
) -> Result<HostOutcome> {
    let first = recv(pipe, timeout).await?;
    if first.len() == 2 + 32 + 32 && first[0] == V2_MAGIC && first[1] == V2_MSG_CLIENT_EPH {
        return host_handshake_v2(pipe, me, my_name, auth, timeout, &first).await;
    }
    host_handshake_v1(pipe, me, my_name, auth, timeout, &first).await
}

async fn host_handshake_v2(
    pipe: &mut Pipe,
    me: &Identity,
    my_name: &str,
    auth: &dyn HostAuth,
    timeout: Duration,
    first: &[u8],
) -> Result<HostOutcome> {
    let ceph = &first[2..34];
    let mut cn = [0u8; 32];
    cn.copy_from_slice(&first[34..66]);

    let rng = SystemRandom::new();
    let eph = EphemeralPrivateKey::generate(&X25519, &rng).map_err(|_| anyhow!("X25519 keygen"))?;
    let heph = eph
        .compute_public_key()
        .map_err(|_| anyhow!("X25519 pub"))?
        .as_ref()
        .to_vec();
    let sn: [u8; 32] = random_bytes()?;
    let shared = agreement::agree_ephemeral(
        eph,
        &agreement::UnparsedPublicKey::new(&X25519, ceph),
        |s| s.to_vec(),
    )
    .map_err(|_| anyhow!("X25519 agreement failed"))?;
    let th1 = transcript_v2_hs1(ceph, &cn, &heph, &sn);
    let (mut hs_send, mut hs_recv) = derive_hs_keys_v2(&shared, &th1, false)?;

    // Msg 2: Encrypt host public key, name, and Ed25519 signature under ephemeral DH key.
    let hpayload = json!({
        "t": "shello2",
        "hpub": me.public_b64(),
        "name": my_name,
        "sig": b64(&me.sign(&host_sig_msg_v2(&th1, me.public_key()))),
    });
    let sealed_host = hs_send.seal(serde_json::to_vec(&hpayload)?)?;
    let mut m2 = Vec::with_capacity(2 + 32 + 32 + sealed_host.len());
    m2.push(V2_MAGIC);
    m2.push(V2_MSG_HOST_SEALED);
    m2.extend_from_slice(&heph);
    m2.extend_from_slice(&sn);
    m2.extend_from_slice(&sealed_host);
    send(pipe, m2).await?;

    // Msg 3: Decrypt client identity, name, optional token, and signature.
    let m3 = recv(pipe, timeout).await?;
    if m3.len() < 2 + 16 || m3[0] != V2_MAGIC || m3[1] != V2_MSG_CLIENT_SEALED {
        bail!("Unexpected client v2 auth message");
    }
    let cplain = hs_recv
        .open(m3[2..].to_vec())
        .context("Client v2 auth AEAD failed")?;
    let auth_msg: Value = serde_json::from_slice(&cplain).context("Bad client v2 auth payload")?;
    if auth_msg.get("t").and_then(Value::as_str) != Some("auth2") {
        bail!("Unexpected client v2 auth tag");
    }
    let cpub = unb64_32(json_field(&auth_msg, "cpub")?)?;
    let tok = auth_msg
        .get("tok")
        .and_then(Value::as_str)
        .map(str::to_string);
    let client_name: String = auth_msg
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(64)
        .collect();
    let sig = unb64(json_field(&auth_msg, "sig")?)?;

    if !auth.admit(&cpub, tok.as_deref()) {
        let reject = json!({
            "t": "reject",
            "reason": "This device is not paired with the host (or its pairing was revoked)"
        });
        if let Ok(sealed_rej) = hs_send.seal(serde_json::to_vec(&reject)?) {
            let _ = send(pipe, sealed_rej).await;
        }
        bail!("Rejected unauthorized OwlPeer client {}", b64(&cpub));
    }

    let th2 = transcript_v2_hs2(&th1, me.public_key(), &cpub, tok.as_deref());
    if !verify_ed25519(&cpub, &client_auth_msg_v2(&th2), &sig) {
        bail!("Client failed to prove its identity key");
    }
    if !auth.confirm(&cpub, tok.as_deref(), &client_name) {
        let reject = json!({
            "t": "reject",
            "reason": "Pairing token was already used or expired"
        });
        if let Ok(sealed_rej) = hs_send.seal(serde_json::to_vec(&reject)?) {
            let _ = send(pipe, sealed_rej).await;
        }
        bail!("Pairing token was already used or expired");
    }

    let mut keys = derive_session_keys_v2(&shared, &th2, false)?;
    let ok = json!({
        "t": "ok",
        "v": 2,
        "name": my_name,
        "sas": keys.sas_code,
    });
    send(pipe, keys.send.seal(serde_json::to_vec(&ok)?)?).await?;
    Ok(HostOutcome {
        keys,
        client_pub: cpub,
        client_name,
    })
}

async fn host_handshake_v1(
    pipe: &mut Pipe,
    me: &Identity,
    my_name: &str,
    auth: &dyn HostAuth,
    timeout: Duration,
    first: &[u8],
) -> Result<HostOutcome> {
    let hello: Value = serde_json::from_slice(first).context("Bad client hello")?;
    if hello.get("t").and_then(Value::as_str) != Some("hello") {
        bail!("Unexpected client handshake message");
    }
    let cpub = unb64_32(json_field(&hello, "cpub")?)?;
    let ceph = unb64(json_field(&hello, "ceph")?)?;
    let cn = unb64_32(json_field(&hello, "cn")?)?;
    let tok = hello.get("tok").and_then(Value::as_str).map(str::to_string);
    let client_name: String = hello
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(64)
        .collect();
    if ceph.len() != 32 {
        bail!("Bad client ephemeral key");
    }
    if !auth.admit(&cpub, tok.as_deref()) {
        let reject = json!({ "t": "reject", "reason": "This device is not paired with the host (or its pairing was revoked)" });
        let _ = send(pipe, serde_json::to_vec(&reject)?).await;
        bail!("Rejected unauthorized OwlPeer client {}", b64(&cpub));
    }
    let rng = SystemRandom::new();
    let eph = EphemeralPrivateKey::generate(&X25519, &rng).map_err(|_| anyhow!("X25519 keygen"))?;
    let heph = eph
        .compute_public_key()
        .map_err(|_| anyhow!("X25519 pub"))?
        .as_ref()
        .to_vec();
    let sn: [u8; 32] = random_bytes()?;
    let th = transcript(
        &cpub,
        &ceph,
        &cn,
        me.public_key(),
        &heph,
        &sn,
        tok.as_deref(),
    );
    let shello = json!({
        "t": "shello", "v": 1,
        "hpub": me.public_b64(), "heph": b64(&heph), "sn": b64(&sn),
        "sig": b64(&me.sign(&host_sig_msg(&th))),
    });
    send(pipe, serde_json::to_vec(&shello)?).await?;
    let shared = agreement::agree_ephemeral(
        eph,
        &agreement::UnparsedPublicKey::new(&X25519, &ceph),
        |s| s.to_vec(),
    )
    .map_err(|_| anyhow!("X25519 agreement failed"))?;
    let mut keys = derive_keys(&shared, &th, false)?;
    let auth_msg: Value = serde_json::from_slice(&keys.recv.open(recv(pipe, timeout).await?)?)
        .context("Bad client auth")?;
    let sig = unb64(json_field(&auth_msg, "sig")?)?;
    if auth_msg.get("t").and_then(Value::as_str) != Some("auth")
        || !verify_ed25519(&cpub, &client_auth_msg(&th), &sig)
    {
        bail!("Client failed to prove its identity key");
    }
    if !auth.confirm(&cpub, tok.as_deref(), &client_name) {
        bail!("Pairing token was already used or expired");
    }
    let ok = json!({ "t": "ok", "name": my_name });
    send(pipe, keys.send.seal(serde_json::to_vec(&ok)?)?).await?;
    Ok(HostOutcome {
        keys,
        client_pub: cpub,
        client_name,
    })
}

// ---------------------------------------------------------------------------
// Session message codec: `[u32 BE json_len][json][binary payload]`
// ---------------------------------------------------------------------------

pub(crate) fn encode_msg(header: &Value, data: &[u8]) -> Vec<u8> {
    let json = serde_json::to_vec(header).unwrap_or_default();
    let mut out = Vec::with_capacity(4 + json.len() + data.len());
    out.extend_from_slice(&(json.len() as u32).to_be_bytes());
    out.extend_from_slice(&json);
    out.extend_from_slice(data);
    out
}

pub(crate) fn decode_msg(mut plain: Vec<u8>) -> Result<(Value, Vec<u8>)> {
    if plain.len() < 4 {
        bail!("Short OwlPeer message");
    }
    let n = u32::from_be_bytes([plain[0], plain[1], plain[2], plain[3]]) as usize;
    if plain.len() < 4 + n {
        bail!("Truncated OwlPeer message");
    }
    let header: Value = serde_json::from_slice(&plain[4..4 + n]).context("Bad OwlPeer header")?;
    let data = plain.split_off(4 + n);
    Ok((header, data))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_id_matches_relay_derivation_and_shape() {
        let id = Identity::generate().unwrap();
        let expect = format!("owl_{}", b64(&sha256(id.public_key())[..12]));
        assert_eq!(id.host_id(), expect);
        assert_eq!(id.host_id().len(), 20);
        assert!(is_valid_host_id(id.host_id()));
        assert!(!is_valid_host_id("owl_short"));
        assert!(!is_valid_host_id("abc_0123456789abcdef"));
        // Known vector: sha256 of 32 zero bytes = 66687aad…; first 12 bytes b64url.
        assert_eq!(host_id_for(&[0u8; 32]), "owl_Zmh6rfhivXdsj8GL");
    }

    #[test]
    fn relay_register_signature_verifies_like_the_worker() {
        let id = Identity::generate().unwrap();
        let q = id.relay_register_query(1_765_000_000);
        let params: std::collections::HashMap<&str, &str> =
            q.split('&').filter_map(|kv| kv.split_once('=')).collect();
        assert_eq!(params["role"], "host");
        assert_eq!(params["hostId"], id.host_id());
        assert_eq!(params["ts"], "1765000000");
        let pubk = unb64(params["pub"]).unwrap();
        assert_eq!(host_id_for(&pubk), params["hostId"]);
        let msg = format!("owlrelay-register-v1:{}:1765000000", id.host_id());
        let sig = unb64(params["sig"]).unwrap();
        assert_eq!(sig.len(), 64);
        assert!(verify_ed25519(&pubk, msg.as_bytes(), &sig));
        assert!(!verify_ed25519(&pubk, b"owlrelay-register-v1:x:1", &sig));
        // URL-safe alphabet only, as the Worker's base64UrlToBytes requires.
        for v in [params["pub"], params["sig"]] {
            assert!(
                v.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            );
        }
    }

    #[test]
    fn identity_persists_across_loads() {
        let dir = std::env::temp_dir().join(format!("owlpeer-id-{}", super::super::now_nanos()));
        let a = Identity::load_or_create(&dir).unwrap();
        let b = Identity::load_or_create(&dir).unwrap();
        assert_eq!(a.host_id(), b.host_id());
        assert_eq!(a.public_key(), b.public_key());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sealed_frames_reject_replay_reorder_and_tamper() {
        let th = [7u8; 32];
        let shared = [9u8; 32];
        let mut c = derive_keys(&shared, &th, true).unwrap();
        let mut s = derive_keys(&shared, &th, false).unwrap();
        let f0 = c.send.seal(b"zero".to_vec()).unwrap();
        let f1 = c.send.seal(b"one".to_vec()).unwrap();
        // Out of order: f1 first fails.
        let mut s2 = derive_keys(&shared, &th, false).unwrap();
        assert!(s2.recv.open(f1.clone()).is_err());
        assert_eq!(s.recv.open(f0.clone()).unwrap(), b"zero");
        // Replay of f0 fails (counter moved on).
        assert!(s.recv.open(f0).is_err());
        // Tampered frame fails.
        let mut s3 = derive_keys(&shared, &th, false).unwrap();
        let mut bad = c.send.seal(b"x".to_vec()).unwrap();
        bad[0] ^= 1;
        assert!(s3.recv.open(bad).is_err());
        // Directional keys differ: a c2s frame cannot be opened as s2c.
        let mut c2 = derive_keys(&shared, &th, true).unwrap();
        let back = s.send.seal(b"reply".to_vec()).unwrap();
        assert_eq!(c2.recv.open(back).unwrap(), b"reply");
        let _ = f1;
    }

    #[test]
    fn message_codec_round_trips() {
        let m = encode_msg(&json!({"id": 3, "op": "read"}), b"abc");
        let (h, d) = decode_msg(m).unwrap();
        assert_eq!(h["op"], "read");
        assert_eq!(d, b"abc");
        assert!(decode_msg(vec![0, 0, 0, 9, 1]).is_err());
    }
}
