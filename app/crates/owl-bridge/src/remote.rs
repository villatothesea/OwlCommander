//! Desktop remote providers (ADR 0052 → 0063).
//!
//! * **SFTP** — Windows OpenSSH `%SystemRoot%\System32\OpenSSH\sftp.exe` in
//!   batch mode (no SSH exec, never `scp`, never a PATH lookup: a Git/MSYS
//!   `scp`/`sftp` on PATH breaks tailcat forwards, ADR 0063 addendum).
//! * **FTP / FTPS / FTPES / WebDAV(S)** — always `%SystemRoot%\System32\curl.exe`
//!   driven entirely through a per-invocation temporary `-K` config file that
//!   holds the URL, credentials and request options. The file is removed by an
//!   RAII guard as soon as curl exits, so passwords never reach a command line
//!   and are never persisted.
//! * **SMB** — `WNetAddConnection2W` (the API behind `net use`) binds the share
//!   for this logon session; the pane then browses the UNC path through the
//!   ordinary local provider.
//!
//! * **OwlPeer** (`owlpeer://<hostId>/…`, ADR 0079) — paired OwlCommander
//!   hosts over the in-process E2EE channel in [`crate::owlpeer`]; no
//!   subprocess at all.
//!
//! Passwords live only in the in-process [`session_password`] store.
#![allow(unsafe_code)]

use crate::fs_provider::{classify_extension, format_bytes};
use crate::protocol::{FsEntryDto, ListDirResult};
use anyhow::{Context as _, Result, anyhow, bail};
use std::collections::HashMap;
use std::io::Write;
#[cfg(test)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

#[cfg(test)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ---------------------------------------------------------------------------
// Scheme model
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RemoteScheme {
    Sftp,
    Ftp,
    Ftps,
    Ftpes,
    WebDav,
    WebDavS,
    Smb,
    OwlPeer,
}

impl RemoteScheme {
    pub const ALL: [RemoteScheme; 8] = [
        RemoteScheme::Sftp,
        RemoteScheme::Ftp,
        RemoteScheme::Ftps,
        RemoteScheme::Ftpes,
        RemoteScheme::WebDav,
        RemoteScheme::WebDavS,
        RemoteScheme::Smb,
        RemoteScheme::OwlPeer,
    ];

    pub fn name(self) -> &'static str {
        match self {
            RemoteScheme::Sftp => "sftp",
            RemoteScheme::Ftp => "ftp",
            RemoteScheme::Ftps => "ftps",
            RemoteScheme::Ftpes => "ftpes",
            RemoteScheme::WebDav => "webdav",
            RemoteScheme::WebDavS => "webdavs",
            RemoteScheme::Smb => "smb",
            RemoteScheme::OwlPeer => "owlpeer",
        }
    }

    pub fn default_port(self) -> u16 {
        match self {
            RemoteScheme::Sftp => 22,
            RemoteScheme::Ftp | RemoteScheme::Ftpes => 21,
            RemoteScheme::Ftps => 990,
            RemoteScheme::WebDav => 80,
            RemoteScheme::WebDavS => 443,
            RemoteScheme::Smb => 445,
            RemoteScheme::OwlPeer => crate::owlpeer::DEFAULT_PORT,
        }
    }

    /// Accepts canonical names plus the aliases `ssh`, `dav`, `davs`, `cifs`.
    pub fn parse(raw: &str) -> Option<RemoteScheme> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "sftp" | "ssh" => Some(RemoteScheme::Sftp),
            "ftp" => Some(RemoteScheme::Ftp),
            "ftps" => Some(RemoteScheme::Ftps),
            "ftpes" => Some(RemoteScheme::Ftpes),
            "webdav" | "dav" => Some(RemoteScheme::WebDav),
            "webdavs" | "davs" => Some(RemoteScheme::WebDavS),
            "smb" | "cifs" => Some(RemoteScheme::Smb),
            "owlpeer" => Some(RemoteScheme::OwlPeer),
            _ => None,
        }
    }

    pub fn is_ftp_family(self) -> bool {
        matches!(
            self,
            RemoteScheme::Ftp | RemoteScheme::Ftps | RemoteScheme::Ftpes
        )
    }

    pub fn is_webdav(self) -> bool {
        matches!(self, RemoteScheme::WebDav | RemoteScheme::WebDavS)
    }

    /// Schemes whose transport runs through System32 `curl.exe`.
    pub fn uses_curl(self) -> bool {
        self.is_ftp_family() || self.is_webdav()
    }
}

/// Detects the remote scheme of a location string. `\\server\share` UNC paths
/// report [`RemoteScheme::Smb`]; `http(s)://` is not a remote location.
pub fn url_scheme(raw: &str) -> Option<RemoteScheme> {
    let t = raw.trim();
    if t.starts_with(r"\\") && !t.starts_with(r"\\?\") && !t.starts_with(r"\\.\") {
        return Some(RemoteScheme::Smb);
    }
    let (scheme, _) = t.split_once("://")?;
    RemoteScheme::parse(scheme)
}

/// True for locations served by the remote VFS (everything except SMB, which
/// is browsed as a local UNC path once the share is bound).
pub fn is_remote_url(raw: &str) -> bool {
    matches!(url_scheme(raw), Some(s) if s != RemoteScheme::Smb)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteTarget {
    pub scheme: RemoteScheme,
    pub user: String,
    pub host: String,
    pub port: u16,
    /// Decoded, `/`-rooted path (relative to the login directory for FTP).
    pub path: String,
    pub key_path: Option<String>,
}

impl RemoteTarget {
    pub fn new(scheme: RemoteScheme, user: &str, host: &str, port: u16, path: &str) -> Self {
        let path = if path.is_empty() {
            "/".to_string()
        } else if path.starts_with('/') {
            path.to_string()
        } else {
            format!("/{path}")
        };
        Self {
            scheme,
            user: user.trim().to_string(),
            host: host.trim().to_string(),
            port: if port == 0 {
                scheme.default_port()
            } else {
                port
            },
            path,
            key_path: None,
        }
    }

    fn with_path(&self, path: String) -> Self {
        let mut t = self.clone();
        t.path = path;
        t
    }

    fn is_loopback(&self) -> bool {
        matches!(
            self.host.to_ascii_lowercase().as_str(),
            "127.0.0.1" | "localhost" | "::1" | "[::1]"
        )
    }
}

/// Parses `{scheme}://[user@]host[:port][/path]` (and `\\host\share\…` UNC).
/// Percent escapes in the path are decoded.
pub fn parse_remote_url(raw: &str) -> Result<RemoteTarget> {
    let t = raw.trim();
    if t.starts_with(r"\\") {
        let rest = t.trim_start_matches('\\').replace('\\', "/");
        let (host, path) = match rest.split_once('/') {
            Some((h, p)) => (h.to_string(), format!("/{p}")),
            None => (rest.clone(), "/".to_string()),
        };
        if host.is_empty() {
            bail!("UNC host cannot be empty");
        }
        return Ok(RemoteTarget::new(RemoteScheme::Smb, "", &host, 0, &path));
    }
    let (scheme_raw, rest) = t
        .split_once("://")
        .with_context(|| format!("Not a remote URL: {raw}"))?;
    let scheme =
        RemoteScheme::parse(scheme_raw).with_context(|| format!("Unsupported scheme: {raw}"))?;
    let (authority, path_part) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    let (user, host_port) = match authority.rsplit_once('@') {
        Some((u, hp)) => (percent_decode(u), hp),
        None => (
            if scheme == RemoteScheme::Sftp {
                std::env::var("USERNAME").unwrap_or_else(|_| "root".into())
            } else {
                String::new()
            },
            authority,
        ),
    };
    let (host, port) = split_host_port(host_port, scheme.default_port());
    if host.is_empty() {
        bail!(
            "{} host cannot be empty",
            scheme.name().to_ascii_uppercase()
        );
    }
    let path = percent_decode(path_part);
    Ok(RemoteTarget::new(scheme, &user, &host, port, &path))
}

fn split_host_port(hp: &str, default_port: u16) -> (String, u16) {
    if let Some(rest) = hp.strip_prefix('[') {
        // [ipv6]:port
        if let Some((h, tail)) = rest.split_once(']') {
            let port = tail
                .strip_prefix(':')
                .and_then(|p| p.parse().ok())
                .unwrap_or(default_port);
            return (format!("[{h}]"), port);
        }
    }
    match hp.rsplit_once(':') {
        Some((h, p)) if !h.contains(':') => (h.to_string(), p.parse().unwrap_or(default_port)),
        _ => (hp.to_string(), default_port),
    }
}

/// Canonical pane URL; omits the port when it is the scheme default and the
/// `user@` part when the user is empty (anonymous).
pub fn format_remote_url(t: &RemoteTarget) -> String {
    let port_part = if t.port == t.scheme.default_port() {
        String::new()
    } else {
        format!(":{}", t.port)
    };
    let user_part = if t.user.is_empty() {
        String::new()
    } else {
        format!("{}@", t.user)
    };
    let p = if t.path.starts_with('/') {
        t.path.clone()
    } else {
        format!("/{}", t.path)
    };
    format!(
        "{}://{}{}{}{}",
        t.scheme.name(),
        user_part,
        t.host,
        port_part,
        p
    )
}

/// `\\host\share\rest` for an SMB target (`smb://host/share/rest`).
pub fn smb_unc(t: &RemoteTarget) -> Result<String> {
    let segments: Vec<&str> = t.path.split('/').filter(|s| !s.is_empty()).collect();
    if segments.is_empty() {
        bail!("SMB path must name a share: smb://host/share");
    }
    Ok(format!(r"\\{}\{}", t.host, segments.join(r"\")))
}

fn smb_share_root(t: &RemoteTarget) -> Result<String> {
    let share = t
        .path
        .split('/')
        .find(|s| !s.is_empty())
        .context("SMB path must name a share: smb://host/share")?;
    Ok(format!(r"\\{}\{}", t.host, share))
}

/// Converts `smb://`/`cifs://` URLs to UNC; returns `None` for other input.
pub fn smb_url_to_unc(raw: &str) -> Option<String> {
    let t = raw.trim();
    if !(t.starts_with("smb://") || t.starts_with("cifs://")) {
        return None;
    }
    parse_remote_url(t).ok().and_then(|t| smb_unc(&t).ok())
}

// ---------------------------------------------------------------------------
// Percent encoding
// ---------------------------------------------------------------------------

pub fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2]))
        {
            out.push(h << 4 | l);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Encodes a `/`-separated path for a URL, keeping `/` and RFC 3986
/// unreserved characters.
pub fn percent_encode_path(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for b in path.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~' | b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Session-only credential store
// ---------------------------------------------------------------------------

fn credential_store() -> &'static Mutex<HashMap<String, String>> {
    static STORE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// `scheme://user@host:port` — the key a session password is stored under.
pub fn credential_key(t: &RemoteTarget) -> String {
    format!(
        "{}://{}@{}:{}",
        t.scheme.name(),
        t.user.to_ascii_lowercase(),
        t.host.to_ascii_lowercase(),
        t.port
    )
}

/// Stores a password for this process only. Never written to disk.
pub fn remember_password(t: &RemoteTarget, password: &str) {
    let mut store = credential_store().lock().unwrap_or_else(|p| p.into_inner());
    if password.is_empty() {
        store.remove(&credential_key(t));
    } else {
        store.insert(credential_key(t), password.to_string());
    }
}

pub fn forget_password(t: &RemoteTarget) -> bool {
    credential_store()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .remove(&credential_key(t))
        .is_some()
}

pub fn session_password(t: &RemoteTarget) -> Option<String> {
    credential_store()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get(&credential_key(t))
        .cloned()
}

// ---------------------------------------------------------------------------
// curl transport (-K temp config)
// ---------------------------------------------------------------------------

/// `%SystemRoot%\System32\OpenSSH\<name>.exe` (Windows OpenSSH Client) —
/// never a PATH lookup, so an MSYS/Git build on PATH is never used.
pub fn openssh_exe(name: &str) -> PathBuf {
    let root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("System32")
        .join("OpenSSH")
        .join(format!("{name}.exe"))
}

/// Connect budget for an SSH target. A loopback target is a tailcat
/// forward: its first dial crosses DERP and measured 13–21 s cold, so it
/// gets 30 s; real servers keep the short budget.
fn ssh_connect_timeout_secs(loopback: bool) -> u32 {
    if loopback { 30 } else { 6 }
}

/// `%SystemRoot%\System32\curl.exe` — never a PATH lookup.
pub fn curl_exe() -> PathBuf {
    let root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("System32").join("curl.exe")
}

/// Quotes a value for a curl config file. Rejects CR/LF/NUL so a value can
/// never start a new config directive.
pub fn curl_config_quote(value: &str) -> Result<String> {
    if value.contains(['\r', '\n', '\0']) {
        bail!("Value contains a line break or NUL and cannot be passed to curl");
    }
    Ok(format!(
        "\"{}\"",
        value.replace('\\', "\\\\").replace('"', "\\\"")
    ))
}

/// Builder for one curl config file.
#[derive(Default)]
pub struct CurlConfig {
    lines: Vec<String>,
}

impl CurlConfig {
    pub fn flag(&mut self, name: &str) -> &mut Self {
        self.lines.push(name.to_string());
        self
    }

    pub fn opt(&mut self, name: &str, value: &str) -> Result<&mut Self> {
        let q = curl_config_quote(value)?;
        self.lines.push(format!("{name} = {q}"));
        Ok(self)
    }

    pub fn text(&self) -> String {
        let mut s = self.lines.join("\n");
        s.push('\n');
        s
    }
}

/// Temp file removed on drop (normal exit, error or panic).
pub struct TempConfigFile {
    path: PathBuf,
}

impl TempConfigFile {
    pub fn create(contents: &str) -> Result<Self> {
        static NONCE: AtomicU64 = AtomicU64::new(0);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.subsec_nanos())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!(
            "owl-curl-{}-{}-{nanos:08x}.cfg",
            std::process::id(),
            NONCE.fetch_add(1, Ordering::Relaxed)
        ));
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .context("Create curl config file")?;
        let guard = Self { path };
        f.write_all(contents.as_bytes())
            .context("Write curl config file")?;
        Ok(guard)
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempConfigFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

pub struct CurlOutput {
    pub stdout: Vec<u8>,
}

/// Runs `exe -q -K <tempfile>`; the temp file is deleted before returning.
/// `observed` receives the config path (tests assert it is gone).
pub fn run_curl_at(
    exe: &Path,
    config: &CurlConfig,
    observed: Option<&mut PathBuf>,
) -> Result<CurlOutput> {
    let file = TempConfigFile::create(&config.text())?;
    if let Some(o) = observed {
        *o = file.path().to_path_buf();
    }
    let mut cmd = crate::proc_supervisor::SupervisedCommand::new(exe);
    cmd.arg("-q")
        .arg("-K")
        .arg(file.path())
        .timeout(std::time::Duration::from_secs(125));
    let out = cmd
        .run()
        .with_context(|| format!("Failed to run {}", exe.display()));
    drop(file);
    let out = out?;
    if out.timed_out {
        bail!("curl timed out after 125s");
    }
    if !out.success {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        bail!(
            "curl failed (exit {}): {}",
            out.exit_code,
            if err.is_empty() { "no details" } else { &err }
        );
    }
    Ok(CurlOutput { stdout: out.stdout })
}

fn run_curl(config: &CurlConfig) -> Result<CurlOutput> {
    let exe = curl_exe();
    if !exe.is_file() {
        bail!(
            "System curl not found at {} (Windows 10 1803+ ships it)",
            exe.display()
        );
    }
    run_curl_at(&exe, config, None)
}

/// Transport URL for a curl-backed target (`ftpes` → `ftp`, `webdav` → `http`).
pub fn curl_url(t: &RemoteTarget, trailing_slash: bool) -> String {
    let scheme = match t.scheme {
        RemoteScheme::Ftp | RemoteScheme::Ftpes => "ftp",
        RemoteScheme::Ftps => "ftps",
        RemoteScheme::WebDav => "http",
        RemoteScheme::WebDavS => "https",
        RemoteScheme::Sftp => "sftp",
        RemoteScheme::Smb => "smb",
        // Never sent to curl; kept for a total match.
        RemoteScheme::OwlPeer => "owlpeer",
    };
    let mut path = percent_encode_path(&t.path);
    if trailing_slash && !path.ends_with('/') {
        path.push('/');
    }
    format!("{scheme}://{}:{}{}", t.host, t.port, path)
}

/// Base config: URL, TLS requirement, timeouts, credentials.
fn base_curl_config(t: &RemoteTarget, url: &str, password: Option<&str>) -> Result<CurlConfig> {
    let mut c = CurlConfig::default();
    c.flag("silent").flag("show-error");
    c.opt("url", url)?;
    c.opt("connect-timeout", "10")?;
    c.opt("max-time", "120")?;
    if matches!(t.scheme, RemoteScheme::Ftps | RemoteScheme::Ftpes) {
        c.flag("ssl-reqd");
    }
    if t.scheme.is_webdav() {
        c.flag("fail");
    }
    if !t.user.is_empty() {
        if t.user.contains(':') {
            bail!("User name cannot contain ':'");
        }
        let pw = password
            .map(str::to_string)
            .or_else(|| session_password(t))
            .unwrap_or_default();
        c.opt("user", &format!("{}:{}", t.user, pw))?;
    }
    Ok(c)
}

// ---------------------------------------------------------------------------
// Listing parsers
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RemoteItem {
    pub name: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified: String,
    pub permissions: Option<String>,
}

/// One `ls -l` row (OpenSSH sftp and Unix FTP `LIST`).
pub fn parse_unix_ls_line(line: &str) -> Option<RemoteItem> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with("sftp>") || trimmed.starts_with("total ") {
        return None;
    }
    let first = *trimmed.as_bytes().first()?;
    if first != b'-' && first != b'd' && first != b'l' {
        return None;
    }
    let parts: Vec<&str> = trimmed.split_whitespace().collect();
    if parts.len() < 9 {
        return None;
    }
    let perms = parts[0];
    let is_dir = perms.starts_with('d');
    let is_symlink = perms.starts_with('l');
    let size = parts[4].parse::<u64>().unwrap_or(0);
    let modified = format!("{} {} {}", parts[5], parts[6], parts[7]);
    let joined = parts[8..].join(" ");
    let name = if is_symlink {
        joined.split(" -> ").next().unwrap_or(&joined).to_string()
    } else {
        joined
    };
    if name.is_empty() || name == "." || name == ".." {
        return None;
    }
    Some(RemoteItem {
        name,
        is_dir,
        is_symlink,
        size,
        modified,
        permissions: Some(perms.to_string()),
    })
}

/// One IIS/DOS-style `LIST` row: `01-15-24  10:30AM  <DIR>  name`.
pub fn parse_dos_ls_line(line: &str) -> Option<RemoteItem> {
    let parts: Vec<&str> = line.split_whitespace().collect();
    if parts.len() < 4 {
        return None;
    }
    let date = parts[0];
    if date.len() < 8 || date.matches('-').count() != 2 || !date.as_bytes()[0].is_ascii_digit() {
        return None;
    }
    let time = parts[1];
    let (is_dir, size) = if parts[2].eq_ignore_ascii_case("<DIR>") {
        (true, 0)
    } else {
        (false, parts[2].parse::<u64>().ok()?)
    };
    let name = parts[3..].join(" ");
    if name.is_empty() || name == "." || name == ".." {
        return None;
    }
    Some(RemoteItem {
        name,
        is_dir,
        is_symlink: false,
        size,
        modified: format!("{date} {time}"),
        permissions: None,
    })
}

/// FTP `LIST` output, Unix or IIS rows.
pub fn parse_ftp_listing(text: &str) -> Vec<RemoteItem> {
    text.lines()
        .filter_map(|l| parse_unix_ls_line(l).or_else(|| parse_dos_ls_line(l)))
        .collect()
}

/// FTP `MLSD` output (RFC 3659): `type=file;size=12;modify=20240115103000; name`.
pub fn parse_mlsd(text: &str) -> Vec<RemoteItem> {
    let mut items = Vec::new();
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        let Some((facts, name)) = line.split_once(' ') else {
            continue;
        };
        if name.is_empty() || !facts.contains('=') {
            continue;
        }
        let mut item = RemoteItem {
            name: name.to_string(),
            ..Default::default()
        };
        let mut kind = String::new();
        for fact in facts.split(';') {
            let Some((k, v)) = fact.split_once('=') else {
                continue;
            };
            match k.to_ascii_lowercase().as_str() {
                "type" => kind = v.to_ascii_lowercase(),
                "size" | "sizd" => item.size = v.parse().unwrap_or(0),
                "modify" => item.modified = format_mlsd_time(v),
                "unix.mode" | "perm" => {
                    item.permissions.get_or_insert_with(|| v.to_string());
                }
                _ => {}
            }
        }
        if kind == "cdir" || kind == "pdir" || name == "." || name == ".." {
            continue;
        }
        item.is_dir = kind == "dir";
        item.is_symlink = kind.starts_with("os.unix=slink") || kind == "os.unix=symlink";
        if item.is_dir {
            item.size = 0;
        }
        items.push(item);
    }
    items
}

fn format_mlsd_time(v: &str) -> String {
    if v.len() >= 12 && v.as_bytes()[..12].iter().all(u8::is_ascii_digit) {
        format!(
            "{}-{}-{} {}:{}",
            &v[0..4],
            &v[4..6],
            &v[6..8],
            &v[8..10],
            &v[10..12]
        )
    } else {
        v.to_string()
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DavItem {
    pub href: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: String,
    pub display_name: String,
}

fn xml_unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(idx) = rest.find('&') {
        out.push_str(&rest[..idx]);
        let tail = &rest[idx..];
        let Some(end) = tail.find(';') else {
            out.push_str(tail);
            return out;
        };
        let ent = &tail[1..end];
        let decoded = match ent {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => ent
                .strip_prefix("#x")
                .or_else(|| ent.strip_prefix("#X"))
                .and_then(|h| u32::from_str_radix(h, 16).ok())
                .or_else(|| ent.strip_prefix('#').and_then(|d| d.parse().ok()))
                .and_then(char::from_u32),
        };
        match decoded {
            Some(c) => {
                out.push(c);
                rest = &tail[end + 1..];
            }
            None => {
                out.push('&');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Namespace-agnostic WebDAV `207 Multi-Status` parser (no XML dependency).
pub fn parse_multistatus(xml: &str) -> Vec<DavItem> {
    let mut items = Vec::new();
    let mut cur: Option<DavItem> = None;
    let mut leaf = String::new();
    let mut rest = xml;
    while let Some(lt) = rest.find('<') {
        let text = &rest[..lt];
        if let Some(item) = cur.as_mut()
            && !leaf.is_empty()
            && !text.trim().is_empty()
        {
            let v = xml_unescape(text.trim());
            match leaf.as_str() {
                "href" => item.href = v,
                "getcontentlength" => item.size = v.parse().unwrap_or(0),
                "getlastmodified" => item.modified = v,
                "displayname" => item.display_name = v,
                _ => {}
            }
        }
        let after = &rest[lt + 1..];
        let Some(gt) = after.find('>') else {
            break;
        };
        let tag = &after[..gt];
        rest = &after[gt + 1..];
        if tag.starts_with('?') || tag.starts_with('!') {
            continue;
        }
        let closing = tag.starts_with('/');
        let self_closing = tag.ends_with('/');
        let raw_name = tag
            .trim_start_matches('/')
            .split(|c: char| c.is_whitespace() || c == '/')
            .next()
            .unwrap_or("");
        let local = raw_name
            .rsplit(':')
            .next()
            .unwrap_or(raw_name)
            .to_ascii_lowercase();
        if closing {
            if local == "response"
                && let Some(item) = cur.take()
            {
                items.push(item);
            }
            leaf.clear();
            continue;
        }
        if local == "response" {
            cur = Some(DavItem::default());
            leaf.clear();
            continue;
        }
        if local == "collection"
            && let Some(item) = cur.as_mut()
        {
            item.is_dir = true;
        }
        leaf = if self_closing { String::new() } else { local };
    }
    items
}

/// Strips `scheme://authority` from a DAV href and percent-decodes it.
fn dav_href_path(href: &str) -> String {
    let path = match href.split_once("://") {
        Some((_, rest)) => rest.find('/').map(|i| &rest[i..]).unwrap_or("/"),
        None => href,
    };
    percent_decode(path)
}

// ---------------------------------------------------------------------------
// Listing → DTO
// ---------------------------------------------------------------------------

fn item_to_entry(base: &RemoteTarget, item: RemoteItem) -> FsEntryDto {
    let child_path = format!("{}/{}", base.path.trim_end_matches('/'), item.name);
    let child_url = format_remote_url(&base.with_path(child_path));
    let is_dir = item.is_dir;
    let (ext, type_label, ext_category, tag) = classify_extension(&item.name, is_dir);
    FsEntryDto {
        id: child_url.clone(),
        name: item.name.clone(),
        kind: if is_dir { "folder" } else { "file" }.into(),
        size_bytes: item.size,
        size_label: if is_dir {
            "—".into()
        } else {
            format_bytes(item.size)
        },
        modified: if item.modified.is_empty() {
            "—".into()
        } else {
            item.modified
        },
        modified_order: 0,
        created: "—".into(),
        created_order: 0,
        ext,
        attributes: if is_dir { "D----" } else { "-----" }.into(),
        type_label,
        ext_category,
        tag,
        hidden: item.name.starts_with('.'),
        target_path: if is_dir { Some(child_url) } else { None },
        original_path: None,
        deleted_at: None,
        bin_path: None,
        permissions: item.permissions,
        snippet: None,
        dims: None,
        is_symlink: item.is_symlink,
    }
}

fn build_listing(target: &RemoteTarget, items: Vec<RemoteItem>) -> ListDirResult {
    let mut entries: Vec<FsEntryDto> = items
        .into_iter()
        .map(|i| item_to_entry(target, i))
        .collect();
    entries.sort_by(|a, b| {
        let ad = a.kind == "folder";
        let bd = b.kind == "folder";
        bd.cmp(&ad).then_with(|| {
            a.name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase())
        })
    });
    let label = match target.scheme {
        RemoteScheme::Sftp => "SFTP",
        RemoteScheme::Ftp | RemoteScheme::Ftps | RemoteScheme::Ftpes => "FTP",
        RemoteScheme::WebDav | RemoteScheme::WebDavS => "WebDAV",
        RemoteScheme::Smb => "SMB",
        RemoteScheme::OwlPeer => "OwlPeer",
    };
    ListDirResult {
        path: format_remote_url(target),
        // "sftp" is the pane's provider kind for every remote VFS location.
        provider: "sftp".into(),
        entries,
        delete_capability: "permanent".into(),
        delete_reason: Some(format!(
            "Remote {label} servers do not have a Recycle Bin. Deleted files are permanently removed."
        )),
    }
}

// ---------------------------------------------------------------------------
// SFTP (OpenSSH)
// ---------------------------------------------------------------------------

fn ssh_common_opts(t: &RemoteTarget) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-o".into(),
        "BatchMode=yes".into(),
        "-o".into(),
        format!(
            "ConnectTimeout={}",
            ssh_connect_timeout_secs(t.is_loopback())
        ),
    ];
    if t.is_loopback() {
        // tailcat forwards use a fresh random port + ephemeral host key.
        args.extend([
            "-o".into(),
            "StrictHostKeyChecking=no".into(),
            "-o".into(),
            "UserKnownHostsFile=NUL".into(),
            // A peer that vanished mid-session ends it after ~60 s.
            "-o".into(),
            "ServerAliveInterval=15".into(),
            "-o".into(),
            "ServerAliveCountMax=4".into(),
        ]);
    } else {
        args.extend(["-o".into(), "StrictHostKeyChecking=accept-new".into()]);
    }
    args.push("-P".into());
    args.push(t.port.to_string());
    if let Some(key) = &t.key_path
        && !key.trim().is_empty()
    {
        args.push("-i".into());
        args.push(key.clone());
    }
    args
}

fn sftp_base_args(t: &RemoteTarget) -> Vec<String> {
    let mut args = ssh_common_opts(t);
    args.push(format!("{}@{}", t.user, t.host));
    args
}

fn shell_quote_sftp(path: &str) -> String {
    format!("\"{}\"", path.replace('"', "\\\""))
}

fn sftp_batch(t: &RemoteTarget, commands: &[String], what: &str) -> Result<String> {
    let exe = openssh_exe("sftp");
    if !exe.is_file() {
        bail!(
            "Windows OpenSSH Client is not installed ({} not found). \
             Add it in Settings → System → Optional features.",
            exe.display()
        );
    }
    let mut batch = String::new();
    for c in commands {
        batch.push_str(c);
        batch.push('\n');
    }
    batch.push_str("bye\n");

    let mut cmd = crate::proc_supervisor::SupervisedCommand::new(&exe);
    cmd.args(sftp_base_args(t))
        .stdin_bytes(batch.into_bytes())
        .stall_timeout(SFTP_STALL_TIMEOUT)
        .timeout(std::time::Duration::from_secs(3600));
    let out = cmd
        .run()
        .context("Failed to spawn OpenSSH 'sftp'. Ensure Windows OpenSSH Client is installed.")?;
    if out.stalled || out.timed_out {
        bail!(
            "SFTP {what} stalled: no data moved for {} s, so it was stopped. The remote link may be too slow, or the peer stopped answering (a read-only share also refuses uploads).",
            SFTP_STALL_TIMEOUT.as_secs()
        );
    }
    if !out.success {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        bail!("SFTP {what} failed: {}", crate::crash_log::redact(&err));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// No-progress limit for one `sftp` batch. Longer than the 30 s tailcat
/// connect budget and the ~20 s mid-transfer stall seen over DERP, so only
/// a transfer that has really stopped is aborted instead of hanging forever.
const SFTP_STALL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

#[cfg(test)]
enum Waited {
    Done(std::process::Output),
    /// Killed after this many seconds without I/O.
    Stalled(#[allow(dead_code)] u64),
}

/// Total bytes a process has read + written + other I/O (files and pipes).
#[cfg(test)]
#[allow(unsafe_code)]
fn process_io_bytes(child: &std::process::Child) -> Option<u64> {
    use std::os::windows::io::AsRawHandle as _;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::Threading::{GetProcessIoCounters, IO_COUNTERS};
    let mut c = IO_COUNTERS::default();
    // SAFETY: the handle is owned by `child` and valid for the call.
    unsafe { GetProcessIoCounters(HANDLE(child.as_raw_handle()), &mut c) }.ok()?;
    Some(
        c.ReadTransferCount
            .wrapping_add(c.WriteTransferCount)
            .wrapping_add(c.OtherTransferCount),
    )
}

/// `wait_with_output` with a watchdog: `sftp` moves every byte through its
/// own pipes to `ssh` and to the local file, so when its I/O counters stop
/// changing for `stall` the transfer is stuck; the process is killed.
#[cfg(test)]
fn wait_with_stall_watchdog(
    mut child: std::process::Child,
    stall: std::time::Duration,
) -> Result<Waited> {
    use std::io::Read as _;
    use std::time::Instant;
    let drain = |r: Option<Box<dyn std::io::Read + Send>>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut r) = r {
                let _ = r.read_to_end(&mut buf);
            }
            buf
        })
    };
    let out_t = drain(child.stdout.take().map(|r| Box::new(r) as _));
    let err_t = drain(child.stderr.take().map(|r| Box::new(r) as _));
    let mut last_io = process_io_bytes(&child);
    let mut last_change = Instant::now();
    let status = loop {
        if let Some(st) = child.try_wait()? {
            break st;
        }
        let io = process_io_bytes(&child);
        if io != last_io {
            last_io = io;
            last_change = Instant::now();
        } else if last_change.elapsed() >= stall {
            let _ = child.kill();
            let _ = child.wait();
            // Not joined: a grandchild (`ssh`) may hold the pipes a moment
            // longer; the readers end on their own when it exits.
            drop((out_t, err_t));
            return Ok(Waited::Stalled(stall.as_secs().max(1)));
        }
        std::thread::sleep(std::time::Duration::from_millis(250).min(stall));
    };
    Ok(Waited::Done(std::process::Output {
        status,
        stdout: out_t.join().unwrap_or_default(),
        stderr: err_t.join().unwrap_or_default(),
    }))
}

// ---------------------------------------------------------------------------
// FTP / WebDAV operations
// ---------------------------------------------------------------------------

fn ftp_rel(path: &str) -> String {
    path.trim_start_matches('/').to_string()
}

fn ftp_list(t: &RemoteTarget, password: Option<&str>) -> Result<Vec<RemoteItem>> {
    let url = curl_url(t, true);
    let mut mlsd = base_curl_config(t, &url, password)?;
    mlsd.opt("request", "MLSD")?;
    if let Ok(out) = run_curl(&mlsd) {
        let text = String::from_utf8_lossy(&out.stdout);
        let items = parse_mlsd(&text);
        if !items.is_empty() || text.trim().is_empty() {
            return Ok(items);
        }
    }
    let list = base_curl_config(t, &url, password)?;
    let out = run_curl(&list).context("FTP list failed")?;
    Ok(parse_ftp_listing(&String::from_utf8_lossy(&out.stdout)))
}

fn ftp_quote(t: &RemoteTarget, commands: &[String], password: Option<&str>) -> Result<()> {
    let root = t.with_path("/".into());
    let mut c = base_curl_config(&root, &curl_url(&root, true), password)?;
    c.flag("no-body");
    for cmd in commands {
        c.opt("quote", cmd)?;
    }
    run_curl(&c).map(|_| ())
}

const DAV_PROPFIND: &str = "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:displayname/></d:prop></d:propfind>";

fn dav_list(t: &RemoteTarget, password: Option<&str>) -> Result<Vec<RemoteItem>> {
    let mut c = base_curl_config(t, &curl_url(t, true), password)?;
    c.opt("request", "PROPFIND")?
        .opt("header", "Depth: 1")?
        .opt("header", "Content-Type: application/xml; charset=utf-8")?
        .opt("data", DAV_PROPFIND)?;
    let out = run_curl(&c).context("WebDAV PROPFIND failed")?;
    let xml = String::from_utf8_lossy(&out.stdout);
    Ok(dav_items_for(&t.path, parse_multistatus(&xml)))
}

/// Maps multistatus rows to children of `dir_path`, skipping the directory itself.
pub fn dav_items_for(dir_path: &str, rows: Vec<DavItem>) -> Vec<RemoteItem> {
    let base = dir_path.trim_end_matches('/');
    rows.into_iter()
        .filter_map(|row| {
            let path = dav_href_path(&row.href);
            let trimmed = path.trim_end_matches('/');
            if trimmed == base || trimmed.is_empty() {
                return None;
            }
            let name = trimmed.rsplit('/').next().unwrap_or(trimmed).to_string();
            if name.is_empty() {
                return None;
            }
            Some(RemoteItem {
                name,
                is_dir: row.is_dir,
                is_symlink: false,
                size: if row.is_dir { 0 } else { row.size },
                modified: row.modified,
                permissions: None,
            })
        })
        .collect()
}

// ---------------------------------------------------------------------------
// SMB (WNetAddConnection2W — the API behind `net use`)
// ---------------------------------------------------------------------------

#[repr(C)]
struct NetResourceW {
    scope: u32,
    kind: u32,
    display_type: u32,
    usage: u32,
    local_name: *mut u16,
    remote_name: *mut u16,
    comment: *mut u16,
    provider: *mut u16,
}

#[link(name = "mpr", kind = "raw-dylib")]
unsafe extern "system" {
    fn WNetAddConnection2W(
        net_resource: *const NetResourceW,
        password: *const u16,
        user_name: *const u16,
        flags: u32,
    ) -> u32;
    fn WNetCancelConnection2W(name: *const u16, flags: u32, force: i32) -> u32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Binds `\\host\share` for this logon session (not persistent). Empty user
/// and password use the current Windows credentials / guest access.
pub fn smb_connect(t: &RemoteTarget, password: &str) -> Result<String> {
    let share = smb_share_root(t)?;
    let mut remote = wide(&share);
    let res = NetResourceW {
        scope: 0,
        kind: 1, // RESOURCETYPE_DISK
        display_type: 0,
        usage: 0,
        local_name: std::ptr::null_mut(),
        remote_name: remote.as_mut_ptr(),
        comment: std::ptr::null_mut(),
        provider: std::ptr::null_mut(),
    };
    let user_w = (!t.user.is_empty()).then(|| wide(&t.user));
    let mut pass_w = (!password.is_empty()).then(|| wide(password));
    // SAFETY: all pointers reference live, NUL-terminated buffers.
    let code = unsafe {
        WNetAddConnection2W(
            &res,
            pass_w.as_ref().map_or(std::ptr::null(), |v| v.as_ptr()),
            user_w.as_ref().map_or(std::ptr::null(), |v| v.as_ptr()),
            0,
        )
    };
    if let Some(p) = pass_w.as_mut() {
        p.iter_mut().for_each(|c| *c = 0);
    }
    // 1219 = ERROR_SESSION_CREDENTIAL_CONFLICT: already bound with other creds.
    let ok = code == 0 || (code == 1219 && Path::new(&share).exists());
    if !ok {
        bail!(
            "SMB connect to {share} failed: {}",
            std::io::Error::from_raw_os_error(code as i32)
        );
    }
    smb_unc(t)
}

pub fn smb_disconnect(t: &RemoteTarget) -> Result<()> {
    let share = wide(&smb_share_root(t)?);
    // SAFETY: `share` is a live NUL-terminated buffer.
    let code = unsafe { WNetCancelConnection2W(share.as_ptr(), 0, 1) };
    if code != 0 && code != 2250 {
        bail!(
            "SMB disconnect failed: {}",
            std::io::Error::from_raw_os_error(code as i32)
        );
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Public, scheme-dispatched API
// ---------------------------------------------------------------------------

fn parse_vfs_target(raw: &str, key_path: Option<String>) -> Result<RemoteTarget> {
    let mut t = parse_remote_url(raw)?;
    if t.scheme == RemoteScheme::Smb {
        bail!("SMB locations are browsed as UNC paths, not through the remote VFS");
    }
    t.key_path = key_path;
    Ok(t)
}

fn list_items(t: &RemoteTarget, password: Option<&str>) -> Result<Vec<RemoteItem>> {
    match t.scheme {
        RemoteScheme::Sftp => {
            let out = sftp_batch(
                t,
                &[format!("ls -la {}", shell_quote_sftp(&t.path))],
                "list",
            )?;
            Ok(out.lines().filter_map(parse_unix_ls_line).collect())
        }
        s if s.is_ftp_family() => ftp_list(t, password),
        s if s.is_webdav() => dav_list(t, password),
        RemoteScheme::OwlPeer => crate::owlpeer::vfs_list(&format_remote_url(t)),
        _ => bail!("SMB is browsed through UNC paths"),
    }
}

/// Connection probe. `password` overrides the session store for this call
/// only (it is not remembered).
pub fn test_connection(t: &RemoteTarget, password: Option<&str>) -> Result<String> {
    match t.scheme {
        RemoteScheme::Sftp => {
            let out = sftp_batch(t, &["pwd".into()], "connection")?;
            let out = out.trim();
            Ok(if out.is_empty() {
                format!("Connected to {}@{}", t.user, t.host)
            } else {
                out.to_string()
            })
        }
        RemoteScheme::Smb => {
            let unc = smb_connect(t, password.unwrap_or(""))?;
            let n = std::fs::read_dir(&unc)
                .with_context(|| format!("Cannot read {unc}"))?
                .count();
            Ok(format!("Connected to {unc} ({n} items)"))
        }
        RemoteScheme::OwlPeer => crate::owlpeer::vfs_test(&format_remote_url(t)),
        _ => {
            let n = list_items(t, password)?.len();
            Ok(format!(
                "Connected to {}://{} ({n} items)",
                t.scheme.name(),
                t.host
            ))
        }
    }
}

pub fn list_remote_dir(raw_url: &str, key_path: Option<String>) -> Result<ListDirResult> {
    let t = parse_vfs_target(raw_url, key_path)?;
    let items = list_items(&t, None)?;
    Ok(build_listing(&t, items))
}

pub fn download_file(raw_url: &str, local_dest: &Path, key_path: Option<String>) -> Result<()> {
    let t = parse_vfs_target(raw_url, key_path)?;
    if t.scheme == RemoteScheme::OwlPeer {
        return crate::owlpeer::vfs_download(raw_url, local_dest, None);
    }
    if t.scheme == RemoteScheme::Sftp {
        // `sftp get`, not `scp`: one transport for every SFTP operation.
        sftp_batch(
            &t,
            &[format!(
                "get {} {}",
                shell_quote_sftp(&t.path),
                sftp_local_arg(local_dest)
            )],
            "download",
        )?;
        return Ok(());
    }
    let mut c = base_curl_config(&t, &curl_url(&t, false), None)?;
    c.opt("output", &local_dest.to_string_lossy())?;
    run_curl(&c).context("Remote download failed")?;
    Ok(())
}

pub fn delete_remote(raw_url: &str, key_path: Option<String>) -> Result<()> {
    let t = parse_vfs_target(raw_url, key_path)?;
    match t.scheme {
        RemoteScheme::Sftp => {
            let q = shell_quote_sftp(&t.path);
            sftp_batch(&t, &[format!("-rm {q}"), format!("-rmdir {q}")], "delete")?;
            Ok(())
        }
        // Permanent, recursive (the pane already confirmed "no undo").
        RemoteScheme::OwlPeer => crate::owlpeer::vfs_delete(raw_url, true),
        s if s.is_ftp_family() => {
            let rel = ftp_rel(&t.path);
            if rel.is_empty() {
                bail!("Refusing to delete the FTP root");
            }
            ftp_quote(&t, &[format!("DELE {rel}")], None)
                .or_else(|_| ftp_quote(&t, &[format!("RMD {rel}")], None))
                .context("FTP delete failed")
        }
        _ => {
            if t.path.trim_matches('/').is_empty() {
                bail!("Refusing to delete the WebDAV root");
            }
            let mut c = base_curl_config(&t, &curl_url(&t, false), None)?;
            c.opt("request", "DELETE")?;
            run_curl(&c).context("WebDAV delete failed")?;
            Ok(())
        }
    }
}

pub fn rename_remote(src_url: &str, dst_url: &str, key_path: Option<String>) -> Result<()> {
    let src = parse_vfs_target(src_url, key_path)?;
    let dst = parse_remote_url(dst_url)?;
    if dst.scheme != src.scheme || !dst.host.eq_ignore_ascii_case(&src.host) || dst.port != src.port
    {
        bail!("Remote rename must stay on the same server");
    }
    match src.scheme {
        RemoteScheme::OwlPeer => crate::owlpeer::vfs_rename(src_url, dst_url),
        RemoteScheme::Sftp => {
            sftp_batch(
                &src,
                &[format!(
                    "rename {} {}",
                    shell_quote_sftp(&src.path),
                    shell_quote_sftp(&dst.path)
                )],
                "rename",
            )?;
            Ok(())
        }
        s if s.is_ftp_family() => ftp_quote(
            &src,
            &[
                format!("RNFR {}", ftp_rel(&src.path)),
                format!("RNTO {}", ftp_rel(&dst.path)),
            ],
            None,
        )
        .context("FTP rename failed"),
        _ => {
            let mut c = base_curl_config(&src, &curl_url(&src, false), None)?;
            c.opt("request", "MOVE")?
                .opt("header", &format!("Destination: {}", curl_url(&dst, false)))?
                .opt("header", "Overwrite: F")?;
            run_curl(&c).context("WebDAV rename failed")?;
            Ok(())
        }
    }
}

// ---------------------------------------------------------------------------
// Transfer primitives (ADR 0077): used only by `remote_transfer`, through the
// dispatcher's remote executor.
// ---------------------------------------------------------------------------

/// Children of a remote directory (no `.` / `..`).
pub(crate) fn list_remote_items(raw_url: &str) -> Result<Vec<RemoteItem>> {
    let t = parse_vfs_target(raw_url, None)?;
    list_items(&t, None)
}

/// Local path as OpenSSH `sftp` batch mode reads it: forward slashes, quoted.
fn sftp_local_arg(local: &Path) -> String {
    shell_quote_sftp(&local.to_string_lossy().replace('\\', "/"))
}

/// Upload one local file to `raw_url` (the file's full remote URL).
pub(crate) fn upload_file(local: &Path, raw_url: &str) -> Result<()> {
    let t = parse_vfs_target(raw_url, None)?;
    if !local.is_file() {
        bail!("Not a file: {}", local.display());
    }
    match t.scheme {
        RemoteScheme::Sftp => {
            sftp_batch(
                &t,
                &[format!(
                    "put {} {}",
                    sftp_local_arg(local),
                    shell_quote_sftp(&t.path)
                )],
                "upload",
            )?;
            Ok(())
        }
        s if s.is_ftp_family() || s.is_webdav() => {
            let mut c = base_curl_config(&t, &curl_url(&t, false), None)?;
            c.opt("upload-file", &local.to_string_lossy())?;
            c.opt("max-time", "0")?;
            if s.is_ftp_family() {
                c.flag("ftp-create-dirs");
            }
            run_curl(&c)
                .map_err(|e| anyhow!(crate::crash_log::redact(&e.to_string())))
                .context("Remote upload failed")?;
            Ok(())
        }
        RemoteScheme::OwlPeer => crate::owlpeer::vfs_upload(local, raw_url, None),
        _ => bail!("SMB is written through UNC paths"),
    }
}

/// Create one remote directory; an existing directory is not an error.
pub(crate) fn make_remote_dir(raw_url: &str) -> Result<()> {
    let t = parse_vfs_target(raw_url, None)?;
    let attempt = match t.scheme {
        RemoteScheme::Sftp => sftp_batch(
            &t,
            &[format!("-mkdir {}", shell_quote_sftp(&t.path))],
            "mkdir",
        )
        .map(|_| ()),
        s if s.is_ftp_family() => ftp_quote(&t, &[format!("MKD {}", ftp_rel(&t.path))], None),
        s if s.is_webdav() => {
            let mut c = base_curl_config(&t, &curl_url(&t, true), None)?;
            c.opt("request", "MKCOL")?;
            run_curl(&c).map(|_| ())
        }
        // Idempotent on the host (an existing folder is not an error).
        RemoteScheme::OwlPeer => return crate::owlpeer::vfs_mkdir(raw_url),
        _ => bail!("SMB is written through UNC paths"),
    };
    if attempt.is_ok() {
        return Ok(());
    }
    // Already there? Look it up in the parent listing.
    let leaf = t
        .path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("");
    let parent = remote_parent_url(raw_url)?;
    let exists = list_remote_items(&parent)?
        .into_iter()
        .any(|i| i.is_dir && i.name == leaf);
    if exists {
        Ok(())
    } else {
        attempt.context("Remote mkdir failed")
    }
}

/// Delete one remote file (`dir = false`) or one empty remote directory.
pub(crate) fn delete_remote_entry(raw_url: &str, dir: bool) -> Result<()> {
    let t = parse_vfs_target(raw_url, None)?;
    if t.path.trim_matches('/').is_empty() {
        bail!("Refusing to delete the remote root");
    }
    match t.scheme {
        RemoteScheme::Sftp => {
            let q = shell_quote_sftp(&t.path);
            let cmd = if dir {
                format!("rmdir {q}")
            } else {
                format!("rm {q}")
            };
            sftp_batch(&t, &[cmd], "delete")?;
            Ok(())
        }
        s if s.is_ftp_family() => {
            let verb = if dir { "RMD" } else { "DELE" };
            ftp_quote(&t, &[format!("{verb} {}", ftp_rel(&t.path))], None)
                .context("FTP delete failed")
        }
        RemoteScheme::OwlPeer => crate::owlpeer::vfs_delete(raw_url, false),
        _ => {
            let mut c = base_curl_config(&t, &curl_url(&t, dir), None)?;
            c.opt("request", "DELETE")?;
            run_curl(&c).context("WebDAV delete failed")?;
            Ok(())
        }
    }
}

/// `scheme://user@host:port/dir/name` for a child of a remote directory URL.
pub fn remote_child_url(dir_url: &str, name: &str) -> Result<String> {
    let t = parse_remote_url(dir_url)?;
    let base = t.path.trim_end_matches('/');
    Ok(format_remote_url(&t.with_path(format!("{base}/{name}"))))
}

/// Parent directory URL of a remote item (the root's parent is the root).
pub fn remote_parent_url(raw_url: &str) -> Result<String> {
    let t = parse_remote_url(raw_url)?;
    let trimmed = t.path.trim_end_matches('/');
    let parent = match trimmed.rsplit_once('/') {
        Some((p, _)) if !p.is_empty() => p.to_string(),
        _ => "/".to_string(),
    };
    Ok(format_remote_url(&t.with_path(parent)))
}

/// Leaf name of a remote item URL (`""` for the root).
pub fn remote_leaf(raw_url: &str) -> Result<String> {
    let t = parse_remote_url(raw_url)?;
    Ok(t.path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("")
        .to_string())
}

/// Same scheme, host, port and user: a server-side rename can move between them.
pub fn same_remote_server(a: &str, b: &str) -> bool {
    match (parse_remote_url(a), parse_remote_url(b)) {
        (Ok(x), Ok(y)) => {
            x.scheme == y.scheme
                && x.host.eq_ignore_ascii_case(&y.host)
                && x.port == y.port
                && x.user == y.user
        }
        _ => false,
    }
}

/// Parent URL + new leaf for a rename (`…/dir/old` → `…/dir/new`).
pub fn sibling_url(source: &str, new_name: &str) -> Result<String> {
    let t = parse_remote_url(source)?;
    let trimmed = t.path.trim_end_matches('/');
    let (parent, _) = trimmed
        .rsplit_once('/')
        .ok_or_else(|| anyhow!("Cannot rename the remote root"))?;
    Ok(format_remote_url(
        &t.with_path(format!("{parent}/{new_name}")),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scheme_names_ports_and_aliases_round_trip() {
        for s in RemoteScheme::ALL {
            assert_eq!(RemoteScheme::parse(s.name()), Some(s));
        }
        assert_eq!(RemoteScheme::parse("SSH"), Some(RemoteScheme::Sftp));
        assert_eq!(RemoteScheme::parse("davs"), Some(RemoteScheme::WebDavS));
        assert_eq!(RemoteScheme::parse("cifs"), Some(RemoteScheme::Smb));
        assert_eq!(RemoteScheme::parse("https"), None);
        assert_eq!(RemoteScheme::Ftps.default_port(), 990);
        assert_eq!(RemoteScheme::Ftpes.default_port(), 21);
        assert_eq!(RemoteScheme::WebDavS.default_port(), 443);
        assert_eq!(RemoteScheme::Smb.default_port(), 445);
        assert!(!RemoteScheme::OwlPeer.uses_curl());
    }

    #[test]
    fn owlpeer_urls_parse_and_navigate() {
        let u = "owlpeer://owl_Zmh6rfhivXdsj8GL/D:/Work/a b.txt";
        assert!(is_remote_url(u));
        let t = parse_remote_url(u).unwrap();
        assert_eq!(t.scheme, RemoteScheme::OwlPeer);
        assert_eq!(t.host, "owl_Zmh6rfhivXdsj8GL");
        assert_eq!(t.user, "");
        assert_eq!(t.path, "/D:/Work/a b.txt");
        assert_eq!(format_remote_url(&t), u);
        assert_eq!(
            remote_parent_url(u).unwrap(),
            "owlpeer://owl_Zmh6rfhivXdsj8GL/D:/Work"
        );
        assert_eq!(
            remote_child_url("owlpeer://owl_Zmh6rfhivXdsj8GL/", "C:").unwrap(),
            "owlpeer://owl_Zmh6rfhivXdsj8GL/C:"
        );
        assert!(same_remote_server(u, "owlpeer://owl_Zmh6rfhivXdsj8GL/C:"));
        assert!(!same_remote_server(u, "owlpeer://owl_AAAAAAAAAAAAAAAA/C:"));
    }

    #[test]
    fn url_scheme_detects_remote_locations() {
        assert_eq!(url_scheme("sftp://a@h/x"), Some(RemoteScheme::Sftp));
        assert_eq!(url_scheme("ssh://h"), Some(RemoteScheme::Sftp));
        assert_eq!(url_scheme("ftpes://h/"), Some(RemoteScheme::Ftpes));
        assert_eq!(url_scheme("dav://h/"), Some(RemoteScheme::WebDav));
        assert_eq!(url_scheme(r"\\nas\share\x"), Some(RemoteScheme::Smb));
        assert_eq!(url_scheme(r"\\?\C:\x"), None);
        assert_eq!(url_scheme("https://example.com"), None);
        assert_eq!(url_scheme(r"C:\Users"), None);
        assert_eq!(url_scheme("trash://x"), None);
        assert!(is_remote_url("ftp://h/"));
        assert!(is_remote_url("webdavs://h/"));
        assert!(!is_remote_url("smb://nas/share"));
        assert!(!is_remote_url("file:///C:/x"));
    }

    #[test]
    fn parse_and_format_remote_urls_round_trip() {
        let t = parse_remote_url("ftp://bob@files.example.com:2121/pub/My%20Docs").unwrap();
        assert_eq!(t.scheme, RemoteScheme::Ftp);
        assert_eq!(t.user, "bob");
        assert_eq!(t.host, "files.example.com");
        assert_eq!(t.port, 2121);
        assert_eq!(t.path, "/pub/My Docs");
        assert_eq!(
            format_remote_url(&t),
            "ftp://bob@files.example.com:2121/pub/My Docs"
        );

        let anon = parse_remote_url("ftps://mirror.example.org").unwrap();
        assert_eq!(anon.user, "");
        assert_eq!(anon.port, 990);
        assert_eq!(anon.path, "/");
        assert_eq!(format_remote_url(&anon), "ftps://mirror.example.org/");

        let dav = parse_remote_url("webdavs://alice@cloud.example.net/remote.php/dav/").unwrap();
        assert_eq!(dav.port, 443);
        assert_eq!(
            curl_url(&dav, true),
            "https://cloud.example.net:443/remote.php/dav/"
        );
        let ftpes = parse_remote_url("ftpes://u@h/a b").unwrap();
        assert_eq!(curl_url(&ftpes, false), "ftp://h:21/a%20b");

        let v6 = parse_remote_url("sftp://root@[::1]:2222/srv").unwrap();
        assert_eq!(v6.host, "[::1]");
        assert_eq!(v6.port, 2222);
        assert!(v6.is_loopback());

        assert!(parse_remote_url("ftp:///nohost").is_err());
        assert!(parse_remote_url("gopher://h/").is_err());
    }

    #[test]
    fn smb_urls_map_to_unc() {
        assert_eq!(
            smb_url_to_unc("smb://nas/media/Movies").as_deref(),
            Some(r"\\nas\media\Movies")
        );
        let t = parse_remote_url(r"\\nas\media\Movies").unwrap();
        assert_eq!(t.scheme, RemoteScheme::Smb);
        assert_eq!(smb_share_root(&t).unwrap(), r"\\nas\media");
        assert!(smb_unc(&parse_remote_url("smb://nas").unwrap()).is_err());
        assert_eq!(smb_url_to_unc("ftp://nas/x"), None);
    }

    #[test]
    fn percent_codec_round_trips_unicode() {
        let p = "/文档/a b#c%.txt";
        let enc = percent_encode_path(p);
        assert!(!enc.contains(' ') && !enc.contains('#'));
        assert_eq!(percent_decode(&enc), p);
        assert_eq!(percent_decode("bad%zz%4"), "bad%zz%4");
    }

    #[test]
    fn parses_unix_and_iis_ftp_listings() {
        let text = "total 12\r\n\
drwxr-xr-x    2 ftp  ftp      4096 Jan 15 10:30 incoming\r\n\
-rw-r--r--    1 ftp  ftp    123456 Feb  1  2024 read me.txt\r\n\
lrwxrwxrwx    1 ftp  ftp         7 Mar  3 09:00 latest -> v1.2\r\n\
01-15-24  10:30AM       <DIR>          Reports\r\n\
01-16-24  11:05PM                 2048 data.csv\r\n\
garbage line\r\n";
        let items = parse_ftp_listing(text);
        assert_eq!(items.len(), 5);
        assert!(items[0].is_dir && items[0].name == "incoming");
        assert_eq!(items[1].name, "read me.txt");
        assert_eq!(items[1].size, 123_456);
        assert!(items[2].is_symlink && items[2].name == "latest");
        assert!(items[3].is_dir && items[3].name == "Reports");
        assert_eq!(items[4].size, 2048);
        assert_eq!(items[4].modified, "01-16-24 11:05PM");
    }

    #[test]
    fn parses_mlsd_and_skips_cdir_pdir() {
        let text = "type=cdir;modify=20240101000000; .\r\n\
type=pdir;modify=20240101000000; ..\r\n\
type=dir;modify=20240115103000;UNIX.mode=0755; photos\r\n\
type=file;size=4096;modify=20240116110500; notes 2024.md\r\n";
        let items = parse_mlsd(text);
        assert_eq!(items.len(), 2);
        assert!(items[0].is_dir);
        assert_eq!(items[0].modified, "2024-01-15 10:30");
        assert_eq!(items[0].permissions.as_deref(), Some("0755"));
        assert_eq!(items[1].name, "notes 2024.md");
        assert_eq!(items[1].size, 4096);
    }

    #[test]
    fn parses_webdav_multistatus_namespace_agnostic() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
 <D:response><D:href>/dav/docs/</D:href><D:propstat><D:prop>
  <D:resourcetype><D:collection/></D:resourcetype>
  <D:getlastmodified>Mon, 15 Jan 2024 10:30:00 GMT</D:getlastmodified>
 </D:prop></D:propstat></D:response>
 <D:response><D:href>/dav/docs/Q%201%20%26%20Q2.pdf</D:href><D:propstat><D:prop>
  <D:resourcetype/><D:getcontentlength>52341</D:getcontentlength>
 </D:prop></D:propstat></D:response>
 <D:response><D:href>https://h.example/dav/docs/%E6%96%87%E6%A1%A3/</D:href><D:propstat><D:prop>
  <D:resourcetype><D:collection/></D:resourcetype>
 </D:prop></D:propstat></D:response>
</D:multistatus>"#;
        let rows = parse_multistatus(xml);
        assert_eq!(rows.len(), 3);
        assert!(rows[0].is_dir);
        let items = dav_items_for("/dav/docs", rows);
        assert_eq!(items.len(), 2, "the directory itself is skipped");
        assert_eq!(items[0].name, "Q 1 & Q2.pdf");
        assert_eq!(items[0].size, 52_341);
        assert!(!items[0].is_dir);
        assert_eq!(items[1].name, "文档");
        assert!(items[1].is_dir);

        // Other prefixes / entity escapes.
        let lower = "<multistatus xmlns=\"DAV:\"><response><href>/a/b&amp;c.txt</href>\
<propstat><prop><resourcetype/></prop></propstat></response></multistatus>";
        let items = dav_items_for("/a/", parse_multistatus(lower));
        assert_eq!(items[0].name, "b&c.txt");
    }

    #[test]
    fn curl_config_escapes_and_rejects_line_breaks() {
        assert_eq!(
            curl_config_quote(r#"pa"ss\word"#).unwrap(),
            r#""pa\"ss\\word""#
        );
        assert!(curl_config_quote("x\nurl = \"file:///etc\"").is_err());
        assert!(curl_config_quote("x\ry").is_err());
        assert!(curl_config_quote("x\0y").is_err());

        let t = RemoteTarget::new(RemoteScheme::Ftpes, "bob", "h", 0, "/");
        let c = base_curl_config(&t, &curl_url(&t, true), Some("s3\"cr\\et")).unwrap();
        let text = c.text();
        assert!(text.contains("ssl-reqd\n"));
        assert!(text.contains(r#"user = "bob:s3\"cr\\et""#));
        assert!(text.contains(r#"url = "ftp://h:21/""#));
        assert!(base_curl_config(&t, "ftp://h/", Some("a\nb")).is_err());
        let bad_user = RemoteTarget::new(RemoteScheme::Ftp, "a:b", "h", 0, "/");
        assert!(base_curl_config(&bad_user, "ftp://h/", None).is_err());
        // Anonymous: no user directive at all.
        let anon = RemoteTarget::new(RemoteScheme::Ftp, "", "h", 0, "/");
        assert!(
            !base_curl_config(&anon, "ftp://h/", None)
                .unwrap()
                .text()
                .contains("user")
        );
    }

    #[test]
    fn stalled_child_is_killed_and_a_progressing_one_is_not() {
        let spawn = |script: &str| {
            Command::new("cmd.exe")
                .args(["/d", "/c", script])
                .creation_flags(CREATE_NO_WINDOW)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap()
        };
        let t0 = std::time::Instant::now();
        // Waits ~5 s without any I/O of its own: stopped after ~1.5 s.
        let stuck = spawn("ping -n 6 127.0.0.1 >nul");
        assert!(matches!(
            wait_with_stall_watchdog(stuck, std::time::Duration::from_millis(1500)).unwrap(),
            Waited::Stalled(_)
        ));
        assert!(t0.elapsed() < std::time::Duration::from_secs(8));
        // Writes every ~1 s for ~3 s: never idle for 2.5 s, finishes normally.
        let busy = spawn(
            "echo a& ping -n 2 127.0.0.1 >nul& echo b& ping -n 2 127.0.0.1 >nul& echo c& ping -n 2 127.0.0.1 >nul& echo done",
        );
        match wait_with_stall_watchdog(busy, std::time::Duration::from_millis(2500)).unwrap() {
            Waited::Done(out) => {
                assert!(out.status.success());
                assert!(String::from_utf8_lossy(&out.stdout).contains("done"));
            }
            Waited::Stalled(_) => panic!("a progressing child was killed"),
        }
    }

    #[test]
    fn sftp_runs_from_system32_openssh_with_a_tailcat_dial_budget() {
        // Never a PATH lookup (a Git/MSYS sftp/scp on PATH breaks tailcat).
        assert!(openssh_exe("sftp").ends_with(r"System32\OpenSSH\sftp.exe"));
        let tailcat = parse_vfs_target("sftp://tailcat@127.0.0.1:50123/", None).unwrap();
        let server = parse_vfs_target("sftp://bob@files.example.com/srv", None).unwrap();
        let opts = |t: &RemoteTarget| ssh_common_opts(t).join(" ");
        assert!(
            opts(&tailcat).contains("ConnectTimeout=30"),
            "{}",
            opts(&tailcat)
        );
        assert!(
            opts(&server).contains("ConnectTimeout=6"),
            "{}",
            opts(&server)
        );
        assert!(opts(&tailcat).contains("ServerAliveInterval=15"));
        // No code path spawns scp.
        let src = include_str!("remote.rs");
        let needle = ["Command::new(", "\"scp\")"].concat();
        assert!(!src.contains(&needle));
    }

    #[test]
    fn curl_runs_from_system32_and_temp_config_is_deleted() {
        let exe = curl_exe();
        assert!(exe.ends_with(r"System32\curl.exe"));

        // Failure path: config file still removed.
        let mut seen = PathBuf::new();
        let missing = Path::new(r"C:\definitely\not\curl.exe");
        let mut c = CurlConfig::default();
        c.opt("user", "u:secret").unwrap();
        assert!(run_curl_at(missing, &c, Some(&mut seen)).is_err());
        assert!(!seen.as_os_str().is_empty());
        assert!(!seen.exists(), "temp -K file must be deleted on error");

        if !exe.is_file() {
            return;
        }
        // Success path against a file:// URL with a credential line present.
        let dir = std::env::temp_dir().join(format!("owl-curl-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("hello world.txt");
        std::fs::write(&src, b"owl").unwrap();
        let url = format!(
            "file:///{}",
            percent_encode_path(&src.to_string_lossy().replace('\\', "/")).replacen("%3A", ":", 1)
        );
        let mut c = CurlConfig::default();
        c.flag("silent").flag("show-error");
        c.opt("url", &url).unwrap();
        c.opt("user", "u:p\"w\\d").unwrap();
        let mut seen = PathBuf::new();
        let out = run_curl_at(&exe, &c, Some(&mut seen)).expect("curl file://");
        assert_eq!(out.stdout, b"owl");
        assert!(!seen.exists(), "temp -K file must be deleted after success");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn session_credentials_are_keyed_and_forgettable() {
        let t = RemoteTarget::new(RemoteScheme::WebDav, "Carol", "DAV.example", 0, "/x");
        let same = RemoteTarget::new(RemoteScheme::WebDav, "carol", "dav.example", 80, "/y");
        assert_eq!(credential_key(&t), "webdav://carol@dav.example:80");
        remember_password(&t, "pw-1");
        assert_eq!(session_password(&same).as_deref(), Some("pw-1"));
        let other = RemoteTarget::new(RemoteScheme::WebDavS, "carol", "dav.example", 0, "/");
        assert_eq!(session_password(&other), None);
        assert!(forget_password(&t));
        assert_eq!(session_password(&t), None);
        // A bookmark DTO has no password field at all.
        let b: crate::protocol::RemoteBookmarkDto = serde_json::from_value(serde_json::json!({
            "id": "1", "label": "x", "host": "h", "port": 21, "user": "u",
            "remotePath": "/", "keyPath": "", "password": "leak"
        }))
        .unwrap();
        let s = serde_json::to_string(&b).unwrap();
        assert!(!s.contains("leak"));
        assert!(s.contains("\"scheme\":\"\""));
    }

    #[test]
    fn sibling_url_and_loopback_ssh_options() {
        assert_eq!(
            sibling_url("ftp://u@h/a/b.txt", "c.txt").unwrap(),
            "ftp://u@h/a/c.txt"
        );
        assert_eq!(
            sibling_url("webdav://h/dir/", "new").unwrap(),
            "webdav://h/new"
        );
        let lo = parse_remote_url("sftp://tailcat@127.0.0.1:50123/").unwrap();
        let args = ssh_common_opts(&lo);
        assert!(args.contains(&"UserKnownHostsFile=NUL".to_string()));
        let far = parse_remote_url("sftp://u@example.com/").unwrap();
        assert!(ssh_common_opts(&far).contains(&"StrictHostKeyChecking=accept-new".to_string()));
        assert!(parse_vfs_target("smb://nas/share", None).is_err());
    }
}
