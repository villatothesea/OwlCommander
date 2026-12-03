//! Windows System Recycle Bin (`trash://`) provider.
//!
//! Uses PowerShell `Shell.Application` NameSpace(0xA) with UTF-8 stdout for
//! listing, canonical locale-independent verbs (`undelete` / `delete`) for
//! restore and purge, and `SHEmptyRecycleBinW` on an STA COM thread for Empty.
#![allow(unsafe_code)]

use crate::fs_provider::{classify_extension, format_bytes};
use crate::protocol::{FsEntryDto, ListDirResult};
use anyhow::{Result, bail};
use base64::Engine as _;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn run_encoded_ps(script: &str) -> Result<String> {
    let full = format!("[Console]::OutputEncoding=[System.Text.Encoding]::UTF8\n{script}");
    let utf16_bytes: Vec<u8> = full.encode_utf16().flat_map(|w| w.to_le_bytes()).collect();
    let encoded = base64::engine::general_purpose::STANDARD.encode(utf16_bytes);

    let out = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-EncodedCommand", &encoded])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .output()?;

    if !out.status.success() {
        bail!(
            "powershell exited {}: {}",
            out.status,
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

pub fn list_recycle_bin() -> Result<ListDirResult> {
    let script = r#"
$sh = New-Object -ComObject Shell.Application
$bin = $sh.NameSpace(0xA)
$items = @()
foreach ($it in $bin.Items()) {
    $items += [pscustomobject]@{
        bin_path = [string]$it.Path
        name     = [string]$it.Name
        is_dir   = [bool]$it.IsFolder
        original = [string]$it.ExtendedProperty('System.Recycle.DeletedFrom')
        deleted  = [string]$it.ExtendedProperty('System.Recycle.DateDeleted')
        size     = [string]$it.ExtendedProperty('System.Size')
    }
}
$items | ConvertTo-Json -Compress
"#;
    let raw = run_encoded_ps(script)?;
    let mut entries = Vec::new();
    if !raw.is_empty() && raw != "null" {
        let normalized = if raw.starts_with('{') {
            format!("[{raw}]")
        } else {
            raw
        };
        let arr: serde_json::Value = serde_json::from_str(&normalized)?;
        for (idx, o) in arr.as_array().into_iter().flatten().enumerate() {
            let bin_path = o["bin_path"].as_str().unwrap_or("").to_string();
            let name = o["name"].as_str().unwrap_or("").to_string();
            if name.is_empty() {
                continue;
            }
            let is_dir = o["is_dir"].as_bool().unwrap_or(false);
            let original = o["original"].as_str().unwrap_or("").to_string();
            let deleted = o["deleted"].as_str().unwrap_or("").to_string();
            let size_bytes = o["size"]
                .as_str()
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0);
            let (ext, type_label, ext_category, tag) = classify_extension(&name, is_dir);
            let orig_full = if original.is_empty() {
                name.clone()
            } else {
                format!("{}\\{}", original.trim_end_matches('\\'), name)
            };

            entries.push(FsEntryDto {
                id: if bin_path.is_empty() {
                    format!("trash-{idx}-{name}")
                } else {
                    bin_path.clone()
                },
                name,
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
                modified: if deleted.is_empty() {
                    "Recycled".into()
                } else {
                    deleted.clone()
                },
                modified_order: -(idx as i64),
                created: deleted.clone(),
                created_order: -(idx as i64),
                ext,
                attributes: if is_dir {
                    "D----".into()
                } else {
                    "-----".into()
                },
                type_label,
                ext_category,
                tag,
                hidden: false,
                target_path: None,
                original_path: Some(orig_full),
                deleted_at: Some(deleted),
                bin_path: Some(bin_path),
                permissions: Some(if is_dir {
                    "drwxr-xr-x".into()
                } else {
                    "-rw-r--r--".into()
                }),
                snippet: None,
                dims: None,
                is_symlink: false,
            });
        }
    }

    Ok(ListDirResult {
        path: "trash://".into(),
        provider: "trash".into(),
        entries,
        delete_capability: "permanent".into(),
        delete_reason: Some(
            "Items deleted from the Recycle Bin are permanently removed and cannot be recovered."
                .into(),
        ),
    })
}

fn invoke_bin_verb(bin_path: &str, verb: &str) -> Result<()> {
    let script = r#"
$sh = New-Object -ComObject Shell.Application
$bin = $sh.NameSpace(0xA)
$target = $env:OWL_BIN_PATH
foreach ($it in $bin.Items()) {
    if ($it.Path -eq $target) {
        $it.InvokeVerb($env:OWL_VERB)
        exit 0
    }
}
exit 3
"#;
    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", "-"])
        .creation_flags(CREATE_NO_WINDOW)
        .env("OWL_BIN_PATH", bin_path)
        .env("OWL_VERB", verb)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(script.as_bytes())?;
    }
    let out = child.wait_with_output()?;
    match out.status.code() {
        Some(0) => Ok(()),
        Some(3) => bail!("Item not found in Recycle Bin: {bin_path}"),
        _ => bail!(
            "Recycle Bin verb '{verb}' failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ),
    }
}

pub fn restore_items(bin_paths: &[String]) -> Result<usize> {
    let mut restored = 0;
    for bp in bin_paths {
        if !bp.is_empty() {
            invoke_bin_verb(bp, "undelete")?;
            restored += 1;
        }
    }
    Ok(restored)
}

pub fn purge_items(bin_paths: &[String]) -> Result<usize> {
    let mut purged = 0;
    for bp in bin_paths {
        if !bp.is_empty() {
            invoke_bin_verb(bp, "delete")?;
            purged += 1;
        }
    }
    Ok(purged)
}

pub fn empty_recycle_bin() -> Result<()> {
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHEmptyRecycleBinW(
            hwnd: *mut core::ffi::c_void,
            psz_root_path: *const u16,
            dw_flags: u32,
        ) -> i32;
    }
    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoInitializeEx(pv: *mut core::ffi::c_void, dw: u32) -> i32;
        fn CoUninitialize();
    }

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const SHERB_NOCONFIRMATION: u32 = 0x1;
    const SHERB_NOPROGRESSUI: u32 = 0x2;
    const SHERB_NOSOUND: u32 = 0x4;

    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("owl-empty-recycle".into())
        .spawn(move || {
            let hr_init = unsafe { CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED) };
            let hr = unsafe {
                SHEmptyRecycleBinW(
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
                )
            };
            if hr_init >= 0 {
                unsafe { CoUninitialize() };
            }
            // S_OK (0) or E_UNEXPECTED when bin is already empty.
            let res = if hr == 0 || hr == -2147418113_i32 {
                Ok(())
            } else {
                Err(anyhow::anyhow!(
                    "SHEmptyRecycleBinW failed with HRESULT 0x{:08X}",
                    hr as u32
                ))
            };
            let _ = tx.send(res);
        })?;
    rx.recv()?
}
