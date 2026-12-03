//! Real SFTP remote provider via Windows OpenSSH (`ssh` / `sftp` / `scp`)
//! with `CREATE_NO_WINDOW` and batch mode.

use crate::fs_provider::{classify_extension, format_bytes};
use crate::protocol::{FsEntryDto, ListDirResult};
use anyhow::{Context as _, Result, bail};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Debug)]
pub struct SftpTarget {
    pub user: String,
    pub host: String,
    pub port: u16,
    pub path: String,
    pub key_path: Option<String>,
}

pub fn parse_sftp_url(raw: &str) -> Result<SftpTarget> {
    let rest = raw
        .trim()
        .strip_prefix("sftp://")
        .or_else(|| raw.trim().strip_prefix("ssh://"))
        .with_context(|| format!("Not an SFTP URL: {raw}"))?;

    let (authority, path_part) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    let (user, host_port) = match authority.split_once('@') {
        Some((u, hp)) => (u.to_string(), hp),
        None => (
            std::env::var("USERNAME").unwrap_or_else(|_| "root".into()),
            authority,
        ),
    };
    let (host, port) = match host_port.rsplit_once(':') {
        Some((h, p)) => (h.to_string(), p.parse::<u16>().unwrap_or(22)),
        None => (host_port.to_string(), 22),
    };
    if host.is_empty() {
        bail!("SFTP host cannot be empty");
    }
    let clean_path = if path_part.is_empty() {
        "/".to_string()
    } else {
        path_part.to_string()
    };
    Ok(SftpTarget {
        user,
        host,
        port,
        path: clean_path,
        key_path: None,
    })
}

pub fn format_sftp_url(t: &SftpTarget) -> String {
    let port_part = if t.port == 22 {
        String::new()
    } else {
        format!(":{}", t.port)
    };
    let p = if t.path.starts_with('/') {
        t.path.clone()
    } else {
        format!("/{}", t.path)
    };
    format!("sftp://{}@{}{}{}", t.user, t.host, port_part, p)
}

fn sftp_base_args(t: &SftpTarget) -> Vec<String> {
    let mut args = vec![
        "-o".into(),
        "BatchMode=yes".into(),
        "-o".into(),
        "ConnectTimeout=6".into(),
        "-o".into(),
        "StrictHostKeyChecking=accept-new".into(),
        "-P".into(),
        t.port.to_string(),
    ];
    if let Some(key) = &t.key_path
        && !key.trim().is_empty()
    {
        args.push("-i".into());
        args.push(key.clone());
    }
    args.push(format!("{}@{}", t.user, t.host));
    args
}

pub fn test_connection(target: &SftpTarget) -> Result<String> {
    let mut cmd = Command::new("sftp");
    cmd.args(sftp_base_args(target))
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .context("Failed to spawn OpenSSH 'sftp'. Ensure Windows OpenSSH Client is installed.")?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = writeln!(stdin, "pwd");
        let _ = writeln!(stdin, "bye");
    }
    let out = child.wait_with_output()?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        bail!("SFTP connection failed: {err}");
    }
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok(if stdout.is_empty() {
        format!("Connected to {}@{}", target.user, target.host)
    } else {
        stdout
    })
}

fn shell_quote_sftp(path: &str) -> String {
    format!("\"{}\"", path.replace('"', "\\\""))
}

pub fn list_remote_dir(raw_url: &str, key_path: Option<String>) -> Result<ListDirResult> {
    let mut target = parse_sftp_url(raw_url)?;
    target.key_path = key_path;

    let mut cmd = Command::new("sftp");
    cmd.args(sftp_base_args(&target))
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().context("Failed to spawn OpenSSH 'sftp'")?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = writeln!(stdin, "ls -la {}", shell_quote_sftp(&target.path));
        let _ = writeln!(stdin, "bye");
    }
    let out = child.wait_with_output()?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        bail!("SFTP list failed: {err}");
    }

    let stdout = String::from_utf8_lossy(&out.stdout);
    let mut entries = Vec::new();
    let base_trimmed = target.path.trim_end_matches('/');

    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("sftp>")
            || trimmed.starts_with("total ")
            || trimmed.len() < 12
        {
            continue;
        }
        let first = trimmed.as_bytes()[0];
        if first != b'-' && first != b'd' && first != b'l' {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() < 9 {
            continue;
        }
        let perms = parts[0];
        let is_dir = perms.starts_with('d');
        let is_symlink = perms.starts_with('l');
        let size_bytes = parts[4].parse::<u64>().unwrap_or(0);
        let modified = format!("{} {} {}", parts[5], parts[6], parts[7]);
        let name_joined = parts[8..].join(" ");
        let name = if is_symlink {
            name_joined
                .split(" -> ")
                .next()
                .unwrap_or(&name_joined)
                .to_string()
        } else {
            name_joined
        };
        if name == "." || name == ".." || name.is_empty() {
            continue;
        }
        let child_remote = format!("{base_trimmed}/{name}");
        let mut child_target = target.clone();
        child_target.path = child_remote;
        let child_url = format_sftp_url(&child_target);

        let (ext, type_label, ext_category, tag) = classify_extension(&name, is_dir);
        entries.push(FsEntryDto {
            id: child_url.clone(),
            name: name.clone(),
            kind: if is_dir {
                "folder".into()
            } else {
                "file".into()
            },
            size_bytes,
            size_label: if is_dir {
                "—".into()
            } else {
                format_bytes(size_bytes)
            },
            modified,
            modified_order: 0,
            created: "—".into(),
            created_order: 0,
            ext,
            attributes: if is_dir {
                "D----".into()
            } else {
                "-----".into()
            },
            type_label,
            ext_category,
            tag,
            hidden: name.starts_with('.'),
            target_path: if is_dir { Some(child_url) } else { None },
            original_path: None,
            deleted_at: None,
            bin_path: None,
            permissions: Some(perms.to_string()),
            snippet: None,
            dims: None,
            is_symlink,
        });
    }

    entries.sort_by(|a, b| {
        let ad = a.kind == "folder";
        let bd = b.kind == "folder";
        bd.cmp(&ad).then_with(|| {
            a.name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase())
        })
    });

    Ok(ListDirResult {
        path: format_sftp_url(&target),
        provider: "sftp".into(),
        entries,
        delete_capability: "permanent".into(),
        delete_reason: Some(
            "Remote SFTP servers do not have a Recycle Bin. Deleted files are permanently removed."
                .into(),
        ),
    })
}

pub fn download_file(raw_url: &str, local_dest: &Path, key_path: Option<String>) -> Result<()> {
    let mut target = parse_sftp_url(raw_url)?;
    target.key_path = key_path;

    let mut args = vec![
        "-o".into(),
        "BatchMode=yes".into(),
        "-o".into(),
        "ConnectTimeout=6".into(),
        "-P".into(),
        target.port.to_string(),
    ];
    if let Some(key) = &target.key_path
        && !key.trim().is_empty()
    {
        args.push("-i".into());
        args.push(key.clone());
    }
    args.push(format!("{}@{}:{}", target.user, target.host, target.path));
    args.push(local_dest.to_string_lossy().into_owned());

    let out = Command::new("scp")
        .args(&args)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .output()
        .context("Failed to spawn OpenSSH 'scp'")?;
    if !out.status.success() {
        bail!(
            "SFTP download failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(())
}

pub fn delete_remote(raw_url: &str, key_path: Option<String>) -> Result<()> {
    let mut target = parse_sftp_url(raw_url)?;
    target.key_path = key_path;

    let mut cmd = Command::new("sftp");
    cmd.args(sftp_base_args(&target))
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().context("Failed to spawn OpenSSH 'sftp'")?;
    if let Some(mut stdin) = child.stdin.take() {
        let q = shell_quote_sftp(&target.path);
        let _ = writeln!(stdin, "-rm {q}");
        let _ = writeln!(stdin, "-rmdir {q}");
        let _ = writeln!(stdin, "bye");
    }
    let out = child.wait_with_output()?;
    if !out.status.success() {
        bail!(
            "SFTP delete failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(())
}

pub fn rename_remote(src_url: &str, dst_url: &str, key_path: Option<String>) -> Result<()> {
    let mut src = parse_sftp_url(src_url)?;
    let dst = parse_sftp_url(dst_url)?;
    src.key_path = key_path;

    let mut cmd = Command::new("sftp");
    cmd.args(sftp_base_args(&src))
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().context("Failed to spawn OpenSSH 'sftp'")?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = writeln!(
            stdin,
            "rename {} {}",
            shell_quote_sftp(&src.path),
            shell_quote_sftp(&dst.path)
        );
        let _ = writeln!(stdin, "bye");
    }
    let out = child.wait_with_output()?;
    if !out.status.success() {
        bail!(
            "SFTP rename failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(())
}
