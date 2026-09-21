//! Remote / SFTP MVP via OpenSSH client (`ssh` / `scp` / `sftp`). No ssh2 crate.
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct RemoteBookmark {
    pub label: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub key_path: String,
    pub remote_path: String,
}

#[derive(Clone, Debug)]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    /// Best-effort mtime string from `ls -la` (e.g. "Sep 20 12:00" or "2024-01-02").
    pub mtime: String,
}

#[derive(Clone, Debug)]
pub struct RemoteSession {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub password: String,
    pub key_path: String,
    pub cwd: String,
}

impl RemoteSession {
    pub fn target(&self) -> String {
        format!("{}@{}", self.user, self.host)
    }
}

pub fn bookmarks_path() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("YaziGPUI").join("remote-bookmarks.json");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home)
            .join(".config")
            .join("YaziGPUI")
            .join("remote-bookmarks.json");
    }
    PathBuf::from("YaziGPUI-remote-bookmarks.json")
}

pub fn load_bookmarks() -> Vec<RemoteBookmark> {
    let path = bookmarks_path();
    let Ok(text) = std::fs::read_to_string(&path) else {
        return Vec::new();
    };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Vec::new();
    };
    let Some(arr) = v.as_array() else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            Some(RemoteBookmark {
                label: item.get("label")?.as_str()?.to_string(),
                host: item.get("host")?.as_str()?.to_string(),
                port: item.get("port").and_then(|p| p.as_u64()).unwrap_or(22) as u16,
                user: item.get("user")?.as_str()?.to_string(),
                key_path: item
                    .get("key_path")
                    .and_then(|p| p.as_str())
                    .unwrap_or("")
                    .to_string(),
                remote_path: item
                    .get("remote_path")
                    .and_then(|p| p.as_str())
                    .unwrap_or(".")
                    .to_string(),
            })
        })
        .collect()
}

pub fn save_bookmarks(list: &[RemoteBookmark]) -> Result<(), String> {
    let path = bookmarks_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let arr: Vec<serde_json::Value> = list
        .iter()
        .map(|b| {
            serde_json::json!({
                "label": b.label,
                "host": b.host,
                "port": b.port,
                "user": b.user,
                "key_path": b.key_path,
                "remote_path": b.remote_path,
            })
        })
        .collect();
    let json = serde_json::to_string_pretty(&arr).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())
}

/// True if `ssh` is on PATH.
pub fn ssh_available() -> bool {
    which("ssh").is_some()
}

pub fn openssh_install_hint() -> &'static str {
    "未找到 OpenSSH 客户端（ssh）。请在「设置 → 应用 → 可选功能」安装「OpenSSH 客户端」，或启用 Windows 功能 OpenSSH Client。安装后重启 YaziGPUI。"
}

fn which(cmd: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let cand = dir.join(cmd);
        if cand.is_file() {
            return Some(cand);
        }
        let cand_exe = dir.join(format!("{cmd}.exe"));
        if cand_exe.is_file() {
            return Some(cand_exe);
        }
    }
    None
}

fn askpass_script(password: &str) -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("yazigpui-remote");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Escape for cmd echo: no & | < > etc ideally — still write raw; user responsibility.
    let safe = password.replace('\r', "").replace('\n', "");
    #[cfg(windows)]
    {
        let script = dir.join("askpass.cmd");
        let body = format!("@echo off\r\necho {safe}\r\n");
        std::fs::write(&script, body).map_err(|e| e.to_string())?;
        Ok(script)
    }
    #[cfg(not(windows))]
    {
        let script = dir.join("askpass.sh");
        let body = format!("#!/bin/sh\nprintf '%s\\n' '{safe}'\n");
        std::fs::write(&script, body).map_err(|e| e.to_string())?;
        let _ = Command::new("chmod").arg("+x").arg(&script).status();
        Ok(script)
    }
}

fn apply_auth(cmd: &mut Command, session: &RemoteSession) -> Result<Option<PathBuf>, String> {
    cmd.arg("-o").arg("StrictHostKeyChecking=accept-new");
    cmd.arg("-o").arg("ConnectTimeout=12");
    cmd.arg("-p").arg(session.port.to_string());
    if !session.key_path.trim().is_empty() {
        cmd.arg("-i").arg(session.key_path.trim());
        cmd.arg("-o").arg("BatchMode=yes");
        cmd.arg("-o").arg("IdentitiesOnly=yes");
        return Ok(None);
    }
    if !session.password.is_empty() {
        let script = askpass_script(&session.password)?;
        cmd.env("SSH_ASKPASS", &script);
        cmd.env("SSH_ASKPASS_REQUIRE", "force");
        // DISPLAY must be set for some OpenSSH builds to honor ASKPASS
        if std::env::var_os("DISPLAY").is_none() {
            cmd.env("DISPLAY", "1");
        }
        return Ok(Some(script));
    }
    // Fall back to agent / default keys
    cmd.arg("-o").arg("BatchMode=yes");
    Ok(None)
}

fn run_ssh(session: &RemoteSession, remote_cmd: &str) -> Result<String, String> {
    if !ssh_available() {
        return Err(openssh_install_hint().into());
    }
    let mut cmd = Command::new("ssh");
    let ask = apply_auth(&mut cmd, session)?;
    cmd.arg(session.target()).arg(remote_cmd);
    cmd.stdin(Stdio::null());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    let output = cmd
        .output()
        .map_err(|e| format!("无法启动 ssh: {e}"))?;
    if let Some(p) = ask {
        let _ = std::fs::remove_file(p);
    }
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        let out = String::from_utf8_lossy(&output.stdout);
        return Err(format!(
            "ssh 失败 ({}): {}",
            output.status,
            if err.trim().is_empty() {
                out.trim()
            } else {
                err.trim()
            }
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// List remote directory via `ssh … ls -la -- …`.
pub fn list_remote(session: &RemoteSession) -> Result<Vec<RemoteEntry>, String> {
    let cwd = if session.cwd.trim().is_empty() {
        "."
    } else {
        session.cwd.trim()
    };
    // Quote path for remote shell
    let quoted = shell_single_quote(cwd);
    let out = run_ssh(session, &format!("ls -la -- {quoted}"))?;
    Ok(parse_ls_la(&out, cwd))
}

fn shell_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn parse_ls_la(text: &str, cwd: &str) -> Vec<RemoteEntry> {
    let mut entries = Vec::new();
    for line in text.lines() {
        let line = line.trim_end();
        if line.is_empty() || line.starts_with("total ") {
            continue;
        }
        // classic: perms links owner group size month day time/year name
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 9 {
            continue;
        }
        let perms = parts[0];
        if !perms.starts_with('-') && !perms.starts_with('d') && !perms.starts_with('l') {
            continue;
        }
        let is_dir = perms.starts_with('d');
        let size: u64 = parts[4].parse().unwrap_or(0);
        let mtime = format!("{} {} {}", parts[5], parts[6], parts[7]);
        let name = parts[8..].join(" ");
        let name = name.trim_end_matches('/').to_string();
        if name == "." || name == ".." {
            continue;
        }
        // symlink target "name -> target"
        let name = name
            .split_once(" -> ")
            .map(|(n, _)| n.to_string())
            .unwrap_or(name);
        let path = join_remote(cwd, &name);
        entries.push(RemoteEntry {
            name,
            path,
            is_dir,
            size,
            mtime,
        });
    }
    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
    entries
}

pub fn join_remote(cwd: &str, name: &str) -> String {
    let cwd = cwd.trim_end_matches('/');
    if cwd.is_empty() || cwd == "." {
        name.to_string()
    } else if name.starts_with('/') {
        name.to_string()
    } else {
        format!("{cwd}/{name}")
    }
}

pub fn parent_remote(cwd: &str) -> String {
    let cwd = cwd.trim_end_matches('/');
    if cwd.is_empty() || cwd == "." || cwd == "/" {
        return "/".into();
    }
    match cwd.rsplit_once('/') {
        Some(("", _)) => "/".into(),
        Some((p, _)) if !p.is_empty() => p.to_string(),
        _ => ".".into(),
    }
}

pub fn download_file(session: &RemoteSession, remote_file: &str, local_dir: &Path) -> Result<PathBuf, String> {
    if which("scp").is_none() && !ssh_available() {
        return Err(openssh_install_hint().into());
    }
    let name = Path::new(remote_file)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "download.bin".into());
    let dest = unique_local(local_dir, &name);
    let remote_spec = format!("{}:{}", session.target(), remote_file);
    let mut cmd = Command::new("scp");
    let ask = apply_auth_scp(&mut cmd, session)?;
    cmd.arg("-P").arg(session.port.to_string());
    cmd.arg(&remote_spec).arg(&dest);
    cmd.stdin(Stdio::null());
    let output = cmd.output().map_err(|e| format!("无法启动 scp: {e}"))?;
    if let Some(p) = ask {
        let _ = std::fs::remove_file(p);
    }
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!("下载失败: {}", err.trim()));
    }
    Ok(dest)
}

pub fn upload_file(session: &RemoteSession, local_file: &Path, remote_cwd: &str) -> Result<String, String> {
    if which("scp").is_none() && !ssh_available() {
        return Err(openssh_install_hint().into());
    }
    let name = local_file
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "upload.bin".into());
    let remote_path = join_remote(remote_cwd, &name);
    let remote_spec = format!("{}:{}", session.target(), remote_path);
    let mut cmd = Command::new("scp");
    let ask = apply_auth_scp(&mut cmd, session)?;
    cmd.arg("-P").arg(session.port.to_string());
    cmd.arg(local_file).arg(&remote_spec);
    cmd.stdin(Stdio::null());
    let output = cmd.output().map_err(|e| format!("无法启动 scp: {e}"))?;
    if let Some(p) = ask {
        let _ = std::fs::remove_file(p);
    }
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!("上传失败: {}", err.trim()));
    }
    Ok(remote_path)
}

fn apply_auth_scp(cmd: &mut Command, session: &RemoteSession) -> Result<Option<PathBuf>, String> {
    cmd.arg("-o").arg("StrictHostKeyChecking=accept-new");
    cmd.arg("-o").arg("ConnectTimeout=12");
    if !session.key_path.trim().is_empty() {
        cmd.arg("-i").arg(session.key_path.trim());
        cmd.arg("-o").arg("BatchMode=yes");
        cmd.arg("-o").arg("IdentitiesOnly=yes");
        return Ok(None);
    }
    if !session.password.is_empty() {
        let script = askpass_script(&session.password)?;
        cmd.env("SSH_ASKPASS", &script);
        cmd.env("SSH_ASKPASS_REQUIRE", "force");
        if std::env::var_os("DISPLAY").is_none() {
            cmd.env("DISPLAY", "1");
        }
        return Ok(Some(script));
    }
    cmd.arg("-o").arg("BatchMode=yes");
    Ok(None)
}

fn unique_local(dir: &Path, name: &str) -> PathBuf {
    let mut dest = dir.join(name);
    if !dest.exists() {
        return dest;
    }
    let stem = Path::new(name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".into());
    let ext = Path::new(name)
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    for i in 1..10_000 {
        dest = dir.join(format!("{stem} ({i}){ext}"));
        if !dest.exists() {
            return dest;
        }
    }
    dest
}

/// Quick connectivity check (list cwd).
pub fn test_connect(session: &RemoteSession) -> Result<(), String> {
    let _ = list_remote(session)?;
    Ok(())
}

/// Format bytes for remote list.
pub fn format_size(n: u64, is_dir: bool) -> String {
    if is_dir {
        return String::new();
    }
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    let b = n as f64;
    if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.0} KB", b / KB)
    } else {
        format!("{n} B")
    }
}

pub fn default_session() -> RemoteSession {
    RemoteSession {
        host: String::new(),
        port: 22,
        user: std::env::var("USERNAME")
            .or_else(|_| std::env::var("USER"))
            .unwrap_or_else(|_| "user".into()),
        password: String::new(),
        key_path: String::new(),
        cwd: ".".into(),
    }
}

/// Soft timeout wrapper for blocking ssh (caller may spawn thread).
pub fn list_remote_with_timeout(
    session: &RemoteSession,
    timeout: Duration,
) -> Result<Vec<RemoteEntry>, String> {
    let session = session.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(list_remote(&session));
    });
    rx.recv_timeout(timeout)
        .map_err(|_| "远程列目录超时".to_string())?
}


/// Run sftp batch commands: lines like `mkdir path`, `-rm path`, `rename a b`.
pub fn sftp_batch(session: &RemoteSession, commands: &[String]) -> Result<String, String> {
    if which("sftp").is_none() && !ssh_available() {
        return Err(openssh_install_hint().into());
    }
    let dir = std::env::temp_dir().join("yazigpui-remote");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let batch = dir.join(format!("batch-{}.txt", std::process::id()));
    let body = commands.join("\n") + "\n";
    std::fs::write(&batch, body).map_err(|e| e.to_string())?;
    let mut cmd = Command::new("sftp");
    let ask = apply_auth_sftp(&mut cmd, session)?;
    cmd.arg("-b").arg(&batch);
    cmd.arg("-P").arg(session.port.to_string());
    cmd.arg(session.target());
    cmd.stdin(Stdio::null());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    let output = cmd.output().map_err(|e| format!("无法启动 sftp: {e}"))?;
    let _ = std::fs::remove_file(&batch);
    if let Some(p) = ask {
        let _ = std::fs::remove_file(p);
    }
    let err = String::from_utf8_lossy(&output.stderr);
    let out = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() {
        return Err(format!(
            "sftp 失败: {}",
            if err.trim().is_empty() { out.trim() } else { err.trim() }
        ));
    }
    Ok(out.into_owned())
}

fn apply_auth_sftp(cmd: &mut Command, session: &RemoteSession) -> Result<Option<PathBuf>, String> {
    cmd.arg("-o").arg("StrictHostKeyChecking=accept-new");
    cmd.arg("-o").arg("ConnectTimeout=12");
    if !session.key_path.trim().is_empty() {
        cmd.arg("-i").arg(session.key_path.trim());
        cmd.arg("-o").arg("BatchMode=yes");
        cmd.arg("-o").arg("IdentitiesOnly=yes");
        return Ok(None);
    }
    if !session.password.is_empty() {
        let script = askpass_script(&session.password)?;
        cmd.env("SSH_ASKPASS", &script);
        cmd.env("SSH_ASKPASS_REQUIRE", "force");
        if std::env::var_os("DISPLAY").is_none() {
            cmd.env("DISPLAY", "1");
        }
        return Ok(Some(script));
    }
    cmd.arg("-o").arg("BatchMode=yes");
    Ok(None)
}

pub fn remote_mkdir(session: &RemoteSession, name: &str) -> Result<(), String> {
    let path = join_remote(&session.cwd, name);
    // Prefer ssh mkdir -p for reliability
    let quoted = shell_single_quote(&path);
    let _ = run_ssh(session, &format!("mkdir -p -- {quoted}"))?;
    Ok(())
}

pub fn remote_rm_file(session: &RemoteSession, remote_path: &str) -> Result<(), String> {
    let quoted = shell_single_quote(remote_path);
    let _ = run_ssh(session, &format!("rm -f -- {quoted}"))?;
    Ok(())
}

pub fn remote_rm_dir(session: &RemoteSession, remote_path: &str) -> Result<(), String> {
    let quoted = shell_single_quote(remote_path);
    let _ = run_ssh(session, &format!("rmdir -- {quoted} 2>/dev/null || rm -rf -- {quoted}"))?;
    Ok(())
}

pub fn remote_rename(session: &RemoteSession, from: &str, to_name: &str) -> Result<(), String> {
    let parent = parent_remote(from);
    let to = if to_name.contains('/') {
        to_name.to_string()
    } else {
        join_remote(&parent, to_name)
    };
    let a = shell_single_quote(from);
    let b = shell_single_quote(&to);
    let _ = run_ssh(session, &format!("mv -- {a} {b}"))?;
    Ok(())
}

/// Last connection (no password). Stored under YaziGPUI config.
#[derive(Clone, Debug, Default)]
pub struct LastRemoteConn {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub key_path: String,
    pub cwd: String,
}

pub fn last_conn_path() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("YaziGPUI").join("last-remote.json");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home)
            .join(".config")
            .join("YaziGPUI")
            .join("last-remote.json");
    }
    PathBuf::from("YaziGPUI-last-remote.json")
}

pub fn load_last_connection() -> Option<LastRemoteConn> {
    let text = std::fs::read_to_string(last_conn_path()).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    Some(LastRemoteConn {
        host: v.get("host")?.as_str()?.to_string(),
        port: v.get("port").and_then(|p| p.as_u64()).unwrap_or(22) as u16,
        user: v.get("user")?.as_str()?.to_string(),
        key_path: v.get("key_path").and_then(|p| p.as_str()).unwrap_or("").to_string(),
        cwd: v.get("cwd").and_then(|p| p.as_str()).unwrap_or(".").to_string(),
    })
}

pub fn save_last_connection(session: &RemoteSession) -> Result<(), String> {
    let path = last_conn_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    // Never persist password.
    let v = serde_json::json!({
        "host": session.host,
        "port": session.port,
        "user": session.user,
        "key_path": session.key_path,
        "cwd": session.cwd,
    });
    std::fs::write(&path, serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

pub fn apply_last_to_session(session: &mut RemoteSession) {
    if let Some(last) = load_last_connection() {
        if !last.host.is_empty() {
            session.host = last.host;
            session.port = last.port;
            session.user = last.user;
            session.key_path = last.key_path;
            session.cwd = last.cwd;
            // password stays session-only (empty)
        }
    }
}

pub fn delete_bookmark(list: &mut Vec<RemoteBookmark>, ix: usize) -> Result<(), String> {
    if ix < list.len() {
        list.remove(ix);
        save_bookmarks(list)?;
    }
    Ok(())
}

pub fn update_bookmark(list: &mut Vec<RemoteBookmark>, ix: usize, bm: RemoteBookmark) -> Result<(), String> {
    if ix < list.len() {
        list[ix] = bm;
        save_bookmarks(list)?;
    }
    Ok(())
}

/// Breadcrumb segments for remote cwd.
pub fn remote_breadcrumb(cwd: &str) -> Vec<(String, String)> {
    let cwd = if cwd.trim().is_empty() { "/" } else { cwd.trim() };
    let mut out = Vec::new();
    if cwd == "/" || cwd == "." {
        out.push(("/".into(), "/".into()));
        return out;
    }
    let parts: Vec<&str> = cwd.trim_start_matches('/').split('/').filter(|s| !s.is_empty()).collect();
    let mut acc = String::new();
    out.push(("/".into(), "/".into()));
    for p in parts {
        acc.push('/');
        acc.push_str(p);
        out.push((p.to_string(), acc.clone()));
    }
    out
}
