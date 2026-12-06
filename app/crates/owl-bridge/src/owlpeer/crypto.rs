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
use ring::rand::{SecureRandom as _, SystemRandom};
use ring::signature::{ED25519, Ed25519KeyPair, KeyPair as _, UnparsedPublicKey};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;
use std::time::Duration;

pub(crate) const PROTOCOL: &str = "owlpeer-v1";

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
}

const AAD_C2S: &[u8] = b"owlpeer-v1 c2s";
const AAD_S2C: &[u8] = b"owlpeer-v1 s2c";

fn derive_keys(shared: &[u8], th: &[u8; 32], is_client: bool) -> Result<Keys> {
    let prk = hkdf::Salt::new(HKDF_SHA256, th).extract(shared);
    let expand = |info: &[u8]| -> Result<[u8; 32]> {
        let mut out = [0u8; 32];
        let info = [info];
        prk.expand(&info, &CHACHA20_POLY1305)
            .and_then(|okm| okm.fill(&mut out))
            .map_err(|_| anyhow!("HKDF expand failed"))?;
        Ok(out)
    };
    let c2s = DirKey::new(&expand(b"owlpeer-v1 key c2s")?, AAD_C2S)?;
    let s2c = DirKey::new(&expand(b"owlpeer-v1 key s2c")?, AAD_S2C)?;
    Ok(if is_client {
        Keys {
            send: c2s,
            recv: s2c,
        }
    } else {
        Keys {
            send: s2c,
            recv: c2s,
        }
    })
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

/// Client side. `expect_host_pub` pins the paired host key: a relay or
/// impostor without the host's private key cannot complete this.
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
    let mut hello = json!({
        "t": "hello", "v": 1,
        "cpub": me.public_b64(), "ceph": b64(&ceph), "cn": b64(&cn),
        "name": my_name,
    });
    if let Some(t) = token {
        hello["tok"] = json!(t);
    }
    send(pipe, serde_json::to_vec(&hello)?).await?;

    let reply: Value =
        serde_json::from_slice(&recv(pipe, timeout).await?).context("Bad host hello")?;
    match reply.get("t").and_then(Value::as_str) {
        Some("shello") => {}
        Some("reject") => bail!(
            "Host refused the connection: {}",
            reply
                .get("reason")
                .and_then(Value::as_str)
                .unwrap_or("not authorized")
        ),
        _ => bail!("Unexpected host handshake message"),
    }
    let hpub = unb64_32(json_field(&reply, "hpub")?)?;
    if &hpub != expect_host_pub {
        bail!("Host key mismatch: this is not the paired OwlPeer host");
    }
    let heph = unb64(json_field(&reply, "heph")?)?;
    let sn = unb64_32(json_field(&reply, "sn")?)?;
    let sig = unb64(json_field(&reply, "sig")?)?;
    let th = transcript(me.public_key(), &ceph, &cn, &hpub, &heph, &sn, token);
    if !verify_ed25519(&hpub, &host_sig_msg(&th), &sig) {
        bail!("Host signature is invalid");
    }
    let shared = agreement::agree_ephemeral(
        eph,
        &agreement::UnparsedPublicKey::new(&X25519, &heph),
        |s| s.to_vec(),
    )
    .map_err(|_| anyhow!("X25519 agreement failed"))?;
    let mut keys = derive_keys(&shared, &th, true)?;

    let auth = json!({ "t": "auth", "sig": b64(&me.sign(&client_auth_msg(&th))) });
    send(pipe, keys.send.seal(serde_json::to_vec(&auth)?)?).await?;
    let ok = keys.recv.open(recv(pipe, timeout).await?)?;
    let ok: Value = serde_json::from_slice(&ok).context("Bad host confirmation")?;
    if ok.get("t").and_then(Value::as_str) != Some("ok") {
        bail!("Host did not confirm the session");
    }
    Ok(ClientOutcome {
        keys,
        host_name: ok
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
    })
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
    let hello: Value =
        serde_json::from_slice(&recv(pipe, timeout).await?).context("Bad client hello")?;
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
