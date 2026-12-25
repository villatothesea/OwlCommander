//! `OwlPeer v2` E2EE streaming file transfer primitives:
//! - Independent per-transfer key derived via HKDF-SHA256 from `session_master` + `transfer_nonce` + `transfer_id`.
//! - Supports both `AES-256-GCM` and `ChaCha20-Poly1305` via `ring::aead`.
//! - `seq = 0`: 4 KiB-padded `EncryptedManifest` hiding exact filename length and metadata size.
//! - `seq = 1..=M`: 1 MiB binary AEAD frames `[frame_type:u8][stream_id:u32][chunk_idx:u64][payload_len:u32][ct+tag]`.
//! - Receiver anonymous `<transfer_id>.owlpart` + `<transfer_id>.owlresume` chunk bitmap with 24h TTL resume.
//! - Open file handle pool (`1 CreateFileW / file`) eliminating per-chunk reopen overhead.

use anyhow::{Context as _, Result, anyhow, bail};
use ring::aead::{AES_256_GCM, Aad, CHACHA20_POLY1305, LessSafeKey, Nonce, UnboundKey};
use ring::hkdf::{self, HKDF_SHA256};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{Read as _, Seek as _, SeekFrom, Write as _};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub const MIN_CHUNK_V2: u32 = 4096;
pub const CHUNK_V2: usize = 1024 * 1024;
pub const MAX_CHUNK_V2: u32 = 4 * 1024 * 1024;
pub const MAX_FILE_SIZE_V2: u64 = 16 * 1024 * 1024 * 1024 * 1024; // 16 TiB hard cap
pub const MAX_TOTAL_CHUNKS_V2: u64 = 16 * 1024 * 1024; // <= 2 MiB chunk bitmap hard cap
pub const MAX_BITMAP_BYTES_V2: usize = (MAX_TOTAL_CHUNKS_V2 as usize) / 8;
pub const WINDOW_V2: usize = 16;
pub const MANIFEST_PAD_ALIGN: usize = 4096;
pub const RESUME_TTL_SECS: u64 = 24 * 3600;

pub const FRAME_TYPE_MANIFEST: u8 = 0x01;
pub const FRAME_TYPE_DATA: u8 = 0x02;
pub const FRAME_TYPE_EOF: u8 = 0x03;

const DIR_UPLOAD: u8 = 0x01;
const DIR_DOWNLOAD: u8 = 0x02;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TransferCipher {
    Aes256Gcm,
    ChaCha20Poly1305,
}

impl TransferCipher {
    pub fn as_str(self) -> &'static str {
        match self {
            TransferCipher::Aes256Gcm => "aes-256-gcm",
            TransferCipher::ChaCha20Poly1305 => "chacha20-poly1305",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "chacha20-poly1305" => TransferCipher::ChaCha20Poly1305,
            _ => TransferCipher::Aes256Gcm,
        }
    }

    fn ring_algo(self) -> &'static ring::aead::Algorithm {
        match self {
            TransferCipher::Aes256Gcm => &AES_256_GCM,
            TransferCipher::ChaCha20Poly1305 => &CHACHA20_POLY1305,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedManifest {
    pub file_name: String,
    pub rel_path: String,
    pub file_size: u64,
    pub chunk_size: u32,
    pub total_chunks: u64,
    pub mtime: i64,
    pub permissions: u32,
    pub expected_sha256: String,
    pub cipher: TransferCipher,
}

impl EncryptedManifest {
    /// Strict bounds validation protecting both client and host from OOM / integer overflow
    /// caused by malicious or corrupted `chunk_size`, `file_size`, or `total_chunks`.
    pub fn validate(&self) -> Result<()> {
        if !(MIN_CHUNK_V2..=MAX_CHUNK_V2).contains(&self.chunk_size) {
            bail!(
                "Invalid v2 chunk_size {} (allowed {}..={})",
                self.chunk_size,
                MIN_CHUNK_V2,
                MAX_CHUNK_V2
            );
        }
        if self.file_size > MAX_FILE_SIZE_V2 {
            bail!(
                "v2 file_size {} exceeds hard limit {}",
                self.file_size,
                MAX_FILE_SIZE_V2
            );
        }
        if self.total_chunks > MAX_TOTAL_CHUNKS_V2 {
            bail!(
                "v2 total_chunks {} exceeds hard limit {}",
                self.total_chunks,
                MAX_TOTAL_CHUNKS_V2
            );
        }
        let expected_chunks = if self.file_size == 0 {
            0
        } else {
            self.file_size.div_ceil(u64::from(self.chunk_size))
        };
        if self.total_chunks != expected_chunks {
            bail!(
                "v2 manifest total_chunks {} does not match file_size {} / chunk_size {} (expected {})",
                self.total_chunks,
                self.file_size,
                self.chunk_size,
                expected_chunks
            );
        }
        Ok(())
    }
}

pub struct FileAead {
    key: LessSafeKey,
    transfer_id: [u8; 16],
    dir_byte: u8,
}

impl FileAead {
    pub fn derive(
        session_master: &[u8; 32],
        transfer_nonce: &[u8; 16],
        transfer_id: [u8; 16],
        cipher: TransferCipher,
        is_upload: bool,
    ) -> Result<Self> {
        let prk = hkdf::Salt::new(HKDF_SHA256, transfer_nonce).extract(session_master);
        let mut info = Vec::with_capacity(15 + 16 + 16);
        info.extend_from_slice(b"owlpeer-file-v2");
        info.extend_from_slice(&transfer_id);
        info.extend_from_slice(cipher.as_str().as_bytes());
        let mut raw = [0u8; 32];
        let algo = cipher.ring_algo();
        let infos = [info.as_slice()];
        prk.expand(&infos, algo)
            .and_then(|okm| okm.fill(&mut raw))
            .map_err(|_| anyhow!("HKDF per-file key derivation failed"))?;
        let key = LessSafeKey::new(
            UnboundKey::new(algo, &raw).map_err(|_| anyhow!("Bad per-file AEAD key"))?,
        );
        Ok(Self {
            key,
            transfer_id,
            dir_byte: if is_upload { DIR_UPLOAD } else { DIR_DOWNLOAD },
        })
    }

    fn make_nonce(&self, seq: u64) -> Nonce {
        let mut n = [0u8; 12];
        n[0] = self.dir_byte;
        n[4..12].copy_from_slice(&seq.to_be_bytes());
        Nonce::assume_unique_for_key(n)
    }

    fn make_aad(&self, stream_id: u32, chunk_idx: u64, is_eof: bool) -> [u8; 29] {
        let mut aad = [0u8; 29];
        aad[0..16].copy_from_slice(&self.transfer_id);
        aad[16..20].copy_from_slice(&stream_id.to_be_bytes());
        aad[20..28].copy_from_slice(&chunk_idx.to_be_bytes());
        aad[28] = u8::from(is_eof);
        aad
    }

    /// Seals `EncryptedManifest` padded to the next 4 KiB boundary (`seq = 0`).
    pub fn seal_manifest(&self, stream_id: u32, manifest: &EncryptedManifest) -> Result<Vec<u8>> {
        let json = serde_json::to_vec(manifest)?;
        let raw_len = 4 + json.len();
        let padded_len = raw_len.div_ceil(MANIFEST_PAD_ALIGN) * MANIFEST_PAD_ALIGN;
        let mut plain = vec![0u8; padded_len];
        plain[..4].copy_from_slice(&(json.len() as u32).to_be_bytes());
        plain[4..4 + json.len()].copy_from_slice(&json);

        let nonce = self.make_nonce(0);
        let aad = self.make_aad(stream_id, 0, false);
        self.key
            .seal_in_place_append_tag(nonce, Aad::from(&aad), &mut plain)
            .map_err(|_| anyhow!("Manifest AEAD encryption failed"))?;

        let mut frame = Vec::with_capacity(17 + plain.len());
        frame.push(FRAME_TYPE_MANIFEST);
        frame.extend_from_slice(&stream_id.to_be_bytes());
        frame.extend_from_slice(&0u64.to_be_bytes());
        frame.extend_from_slice(&(plain.len() as u32).to_be_bytes());
        frame.extend_from_slice(&plain);
        Ok(frame)
    }

    /// Decrypts and authenticates a 4 KiB-padded `EncryptedManifest` (`seq = 0`).
    pub fn open_manifest(&self, frame: &[u8]) -> Result<(u32, EncryptedManifest)> {
        if frame.len() < 17 + 16 {
            bail!("Manifest frame too short");
        }
        if frame[0] != FRAME_TYPE_MANIFEST {
            bail!("Unexpected manifest frame type {}", frame[0]);
        }
        let stream_id = u32::from_be_bytes([frame[1], frame[2], frame[3], frame[4]]);
        let chunk_idx = u64::from_be_bytes([
            frame[5], frame[6], frame[7], frame[8], frame[9], frame[10], frame[11], frame[12],
        ]);
        let payload_len = u32::from_be_bytes([frame[13], frame[14], frame[15], frame[16]]) as usize;
        if chunk_idx != 0 || frame.len() != 17 + payload_len {
            bail!("Malformed manifest frame envelope");
        }
        let mut buf = frame[17..].to_vec();
        let nonce = self.make_nonce(0);
        let aad = self.make_aad(stream_id, 0, false);
        let plain_len = self
            .key
            .open_in_place(nonce, Aad::from(&aad), &mut buf)
            .map_err(|_| anyhow!("Manifest AEAD authentication failed (tampered or wrong key)"))?
            .len();
        buf.truncate(plain_len);
        if buf.len() < 4 || !buf.len().is_multiple_of(MANIFEST_PAD_ALIGN) {
            bail!("Invalid padded manifest length");
        }
        let json_len = u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
        if 4 + json_len > buf.len() {
            bail!("Corrupt manifest length prefix");
        }
        let manifest: EncryptedManifest =
            serde_json::from_slice(&buf[4..4 + json_len]).context("Parse decrypted manifest")?;
        manifest.validate()?;
        Ok((stream_id, manifest))
    }

    /// Seals one data chunk (`seq = chunk_idx + 1`) into pure binary wire format:
    /// `[frame_type:u8][stream_id:u32 BE][chunk_idx:u64 BE][payload_len:u32 BE][ciphertext+16B tag]`.
    pub fn seal_chunk(
        &self,
        stream_id: u32,
        chunk_idx: u64,
        is_eof: bool,
        plain: &[u8],
    ) -> Result<Vec<u8>> {
        let mut ct = Vec::with_capacity(plain.len() + 16);
        ct.extend_from_slice(plain);
        let seq = chunk_idx
            .checked_add(1)
            .context("Chunk sequence overflow")?;
        let nonce = self.make_nonce(seq);
        let aad = self.make_aad(stream_id, chunk_idx, is_eof);
        self.key
            .seal_in_place_append_tag(nonce, Aad::from(&aad), &mut ct)
            .map_err(|_| anyhow!("Chunk AEAD encryption failed"))?;

        let mut frame = Vec::with_capacity(17 + ct.len());
        frame.push(if is_eof {
            FRAME_TYPE_EOF
        } else {
            FRAME_TYPE_DATA
        });
        frame.extend_from_slice(&stream_id.to_be_bytes());
        frame.extend_from_slice(&chunk_idx.to_be_bytes());
        frame.extend_from_slice(&(ct.len() as u32).to_be_bytes());
        frame.extend_from_slice(&ct);
        Ok(frame)
    }

    /// Decrypts and authenticates a binary chunk frame. Returns `(stream_id, chunk_idx, is_eof, plaintext)`.
    pub fn open_chunk(&self, frame: &[u8]) -> Result<(u32, u64, bool, Vec<u8>)> {
        if frame.len() < 17 + 16 {
            bail!("Chunk frame too short");
        }
        let is_eof = match frame[0] {
            FRAME_TYPE_DATA => false,
            FRAME_TYPE_EOF => true,
            other => bail!("Unexpected chunk frame type {other}"),
        };
        let stream_id = u32::from_be_bytes([frame[1], frame[2], frame[3], frame[4]]);
        let chunk_idx = u64::from_be_bytes([
            frame[5], frame[6], frame[7], frame[8], frame[9], frame[10], frame[11], frame[12],
        ]);
        let payload_len = u32::from_be_bytes([frame[13], frame[14], frame[15], frame[16]]) as usize;
        if frame.len() != 17 + payload_len {
            bail!("Truncated chunk frame");
        }
        let mut buf = frame[17..].to_vec();
        let seq = chunk_idx
            .checked_add(1)
            .context("Chunk sequence overflow")?;
        let nonce = self.make_nonce(seq);
        let aad = self.make_aad(stream_id, chunk_idx, is_eof);
        let plain_len = self
            .key
            .open_in_place(nonce, Aad::from(&aad), &mut buf)
            .map_err(|_| {
                anyhow!("Chunk {chunk_idx} AEAD authentication failed (tampered ciphertext)")
            })?
            .len();
        buf.truncate(plain_len);
        Ok((stream_id, chunk_idx, is_eof, buf))
    }
}

/// Chunk bitmap for O(1) breakpoint resume state.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeBitmap {
    pub transfer_id: String,
    pub transfer_nonce_b64: String,
    pub dest_path: String,
    pub file_size: u64,
    pub chunk_size: u32,
    pub total_chunks: u64,
    pub expected_sha256: String,
    pub cipher: TransferCipher,
    pub created_at: u64,
    pub updated_at: u64,
    pub bitmap: Vec<u8>,
}

impl ResumeBitmap {
    pub fn try_new(
        transfer_id_hex: String,
        transfer_nonce_b64: String,
        dest_path: String,
        manifest: &EncryptedManifest,
        now: u64,
    ) -> Result<Self> {
        manifest.validate()?;
        let total_chunks = manifest.total_chunks;
        let bytes = usize::try_from(total_chunks)
            .ok()
            .map(|c| c.div_ceil(8))
            .filter(|&b| b <= MAX_BITMAP_BYTES_V2)
            .context("Resume bitmap size exceeds hard limit")?;
        Ok(Self {
            transfer_id: transfer_id_hex,
            transfer_nonce_b64,
            dest_path,
            file_size: manifest.file_size,
            chunk_size: manifest.chunk_size,
            total_chunks,
            expected_sha256: manifest.expected_sha256.clone(),
            cipher: manifest.cipher,
            created_at: now,
            updated_at: now,
            bitmap: vec![0u8; bytes],
        })
    }

    pub fn validate(&self) -> Result<()> {
        if !(MIN_CHUNK_V2..=MAX_CHUNK_V2).contains(&self.chunk_size) {
            bail!("Corrupt resume bitmap chunk_size {}", self.chunk_size);
        }
        if self.file_size > MAX_FILE_SIZE_V2 || self.total_chunks > MAX_TOTAL_CHUNKS_V2 {
            bail!("Corrupt resume bitmap exceeds size/chunk hard limit");
        }
        let expected_chunks = if self.file_size == 0 {
            0
        } else {
            self.file_size.div_ceil(u64::from(self.chunk_size))
        };
        if self.total_chunks != expected_chunks {
            bail!("Corrupt resume bitmap total_chunks mismatch");
        }
        let expected_bytes = (self.total_chunks as usize).div_ceil(8);
        if expected_bytes > MAX_BITMAP_BYTES_V2 || self.bitmap.len() != expected_bytes {
            bail!("Corrupt resume bitmap length");
        }
        Ok(())
    }

    #[inline]
    pub fn has_chunk(&self, idx: u64) -> bool {
        let byte_i = (idx / 8) as usize;
        let bit_i = (idx % 8) as u8;
        self.bitmap
            .get(byte_i)
            .is_some_and(|b| (b & (1u8 << bit_i)) != 0)
    }

    #[inline]
    pub fn mark_chunk(&mut self, idx: u64, now: u64) {
        let byte_i = (idx / 8) as usize;
        let bit_i = (idx % 8) as u8;
        if let Some(b) = self.bitmap.get_mut(byte_i) {
            *b |= 1u8 << bit_i;
            self.updated_at = now;
        }
    }

    pub fn received_count(&self) -> u64 {
        (0..self.total_chunks)
            .filter(|&i| self.has_chunk(i))
            .count() as u64
    }

    pub fn is_complete(&self) -> bool {
        self.received_count() == self.total_chunks
    }
}

pub fn staging_dir_for(dest: &Path) -> PathBuf {
    let parent = dest.parent().unwrap_or_else(|| Path::new("."));
    parent.join(".owlpeer-staging")
}

pub fn staging_paths(dest: &Path, transfer_id_hex: &str) -> (PathBuf, PathBuf) {
    let dir = staging_dir_for(dest);
    (
        dir.join(format!("{transfer_id_hex}.owlpart")),
        dir.join(format!("{transfer_id_hex}.owlresume")),
    )
}

/// Lazily removes expired (older than 24h) staging artifacts; active resumable parts are preserved.
pub fn gc_expired_staging(dir: &Path, now: u64) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        let p = ent.path();
        if p.extension().and_then(|e| e.to_str()) != Some("owlresume") {
            continue;
        }
        let expired = fs::read_to_string(&p)
            .ok()
            .and_then(|s| serde_json::from_str::<ResumeBitmap>(&s).ok())
            .is_none_or(|rb| now.saturating_sub(rb.updated_at) > RESUME_TTL_SECS);
        if expired {
            let _ = fs::remove_file(&p);
            let _ = fs::remove_file(p.with_extension("owlpart"));
        }
    }
}

pub fn save_resume_bitmap(path: &Path, rb: &ResumeBitmap) -> Result<()> {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).ok();
    }
    let tmp = path.with_extension("owlresume.tmp");
    fs::write(&tmp, serde_json::to_vec(rb)?)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

pub fn load_resume_bitmap(path: &Path, now: u64) -> Option<ResumeBitmap> {
    let raw = fs::read_to_string(path).ok()?;
    let rb: ResumeBitmap = serde_json::from_str(&raw).ok()?;
    if now.saturating_sub(rb.updated_at) > RESUME_TTL_SECS {
        return None;
    }
    rb.validate().ok()?;
    Some(rb)
}

pub fn sha256_file(path: &Path) -> Result<String> {
    let mut f = File::open(path).with_context(|| format!("Open {} for sha256", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(super::host::hex(&hasher.finalize()))
}

/// Active v2 resumable upload session on the receiver. Dropping this struct NEVER deletes
/// the `.owlpart` or `.owlresume` staging files, enabling 24h breakpoint resume after disconnect!
pub struct ResumableUploadV2 {
    pub transfer_id_hex: String,
    pub part_path: PathBuf,
    pub resume_path: PathBuf,
    pub dest_path: PathBuf,
    pub file: File,
    pub aead: FileAead,
    pub bitmap: ResumeBitmap,
}

impl ResumableUploadV2 {
    pub fn write_verified_chunk(&mut self, chunk_idx: u64, data: &[u8], now: u64) -> Result<u64> {
        if chunk_idx >= self.bitmap.total_chunks && self.bitmap.file_size > 0 {
            bail!("Chunk index {chunk_idx} out of range");
        }
        let offset = chunk_idx
            .checked_mul(u64::from(self.bitmap.chunk_size))
            .context("Chunk byte offset overflow")?;
        self.file.seek(SeekFrom::Start(offset))?;
        self.file.write_all(data)?;
        self.bitmap.mark_chunk(chunk_idx, now);
        save_resume_bitmap(&self.resume_path, &self.bitmap)?;
        Ok(self.bitmap.received_count())
    }

    pub fn finalize(mut self) -> Result<u64> {
        if !self.bitmap.is_complete() {
            bail!(
                "Cannot finalize incomplete upload ({}/{} chunks)",
                self.bitmap.received_count(),
                self.bitmap.total_chunks
            );
        }
        self.file.flush()?;
        self.file.sync_all().ok();
        drop(self.file);
        let got_sha = sha256_file(&self.part_path)?;
        if !got_sha.eq_ignore_ascii_case(&self.bitmap.expected_sha256) {
            let _ = fs::remove_file(&self.part_path);
            let _ = fs::remove_file(&self.resume_path);
            bail!(
                "Full-file SHA-256 verification failed after decryption (got {got_sha}, expected {})",
                self.bitmap.expected_sha256
            );
        }
        if let Some(parent) = self.dest_path.parent() {
            fs::create_dir_all(parent).ok();
        }
        if self.dest_path.exists() {
            let _ = fs::remove_file(&self.dest_path);
        }
        fs::rename(&self.part_path, &self.dest_path)
            .with_context(|| format!("Finalize decrypted file {}", self.dest_path.display()))?;
        let _ = fs::remove_file(&self.resume_path);
        if let Some(staging) = self.part_path.parent() {
            let _ = fs::remove_dir(staging);
        }
        Ok(self.bitmap.file_size)
    }
}

/// Host-authoritative v2 download session binding server-generated AEAD nonce,
/// path, chunk sizing, and single-use chunk tracking (prevents AEAD `(key, nonce)` reuse).
pub struct DownloadSessionV2 {
    pub path: PathBuf,
    pub file_size: u64,
    pub chunk_size: u32,
    pub total_chunks: u64,
    pub stream_id: u32,
    pub aead: FileAead,
    pub sent_chunks: HashSet<u64>,
}

/// Per-session read file-handle cache: eliminates repeated `CreateFileW` on every chunk read.
#[derive(Default)]
pub struct OpenReadPool {
    handles: HashMap<PathBuf, (File, u64)>,
}

impl OpenReadPool {
    const MAX_OPEN: usize = 16;

    pub fn read_at(
        &mut self,
        path: &Path,
        offset: u64,
        len: usize,
        host_opens: &AtomicU64,
    ) -> Result<(u64, Vec<u8>)> {
        if !self.handles.contains_key(path) {
            if self.handles.len() >= Self::MAX_OPEN
                && let Some(first_key) = self.handles.keys().next().cloned()
            {
                self.handles.remove(&first_key);
            }
            let f = OpenOptions::new()
                .read(true)
                .open(path)
                .with_context(|| format!("Cannot open {}", path.display()))?;
            let size = f.metadata()?.len();
            host_opens.fetch_add(1, Ordering::Relaxed);
            self.handles.insert(path.to_path_buf(), (f, size));
        }
        let (f, size) = self.handles.get_mut(path).unwrap();
        let file_size = *size;
        f.seek(SeekFrom::Start(offset))?;
        let mut buf = vec![0u8; len];
        let mut got = 0;
        while got < len {
            let n = f.read(&mut buf[got..])?;
            if n == 0 {
                break;
            }
            got += n;
        }
        buf.truncate(got);
        Ok((file_size, buf))
    }

    pub fn evict(&mut self, path: &Path) {
        self.handles.remove(path);
    }
}

pub fn hex_decode_16(s: &str) -> Result<[u8; 16]> {
    if s.len() != 32 {
        bail!("Expected 32-char hex transfer id");
    }
    let mut out = [0u8; 16];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16)
            .map_err(|_| anyhow!("Invalid hex transfer id"))?;
    }
    Ok(out)
}
