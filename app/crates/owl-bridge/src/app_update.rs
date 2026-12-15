//! Real self-update support via `https://owlcommander.pages.dev/dl/latest.json`
//! distinguishing Installer (`OwlCommander-setup.exe`) vs Portable ZIP
//! (`OwlCommander-portable.zip`) deployments on Windows.

use anyhow::{Context as _, Result, bail};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub const APP_DISPLAY_VERSION: &str = "0.2.05";
pub const SITE_MANIFEST_URL: &str = "https://owlcommander.pages.dev/dl/latest.json";
pub const SITE_ORIGIN: &str = "https://owlcommander.pages.dev";
pub const UPDATE_API_URL_ENV: &str = "OWL_UPDATE_API_URL";

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DETACHED_PROCESS: u32 = 0x0000_0008;
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InstallMode {
    Installer,
    Portable,
}

impl InstallMode {
    pub fn as_str(self) -> &'static str {
        match self {
            InstallMode::Installer => "installer",
            InstallMode::Portable => "portable",
        }
    }
}

#[derive(Clone, Debug, serde::Deserialize)]
pub struct SiteManifest {
    pub version: String,
    #[serde(default)]
    pub exe_url: Option<String>,
    #[serde(default)]
    pub exe_size: u64,
    #[serde(default)]
    pub sha256_url: Option<String>,
    #[serde(default)]
    pub zip_url: Option<String>,
    #[serde(default)]
    pub zip_size: u64,
    #[serde(default)]
    pub zip_sha256_url: Option<String>,
    #[serde(default)]
    pub readme_url: Option<String>,
    #[serde(default)]
    pub readme_sha256: Option<String>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub install_mode: String,
    pub asset_kind: String,
    pub asset_url: String,
    pub asset_size: u64,
    pub sha256_url: Option<String>,
    pub installer_url: Option<String>,
    pub portable_zip_url: Option<String>,
    pub readme_url: Option<String>,
    pub readme_sha256: Option<String>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateApplyResult {
    pub started: bool,
    pub restart_required: bool,
    pub install_mode: String,
    pub version: String,
    pub asset_path: String,
}

/// Resolve an absolute or site-relative URL against `SITE_ORIGIN`.
pub fn site_url(url: &str) -> String {
    let trimmed = url.trim();
    if trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("file://")
    {
        trimmed.to_string()
    } else {
        format!("{}/{}", SITE_ORIGIN, trimmed.trim_start_matches('/'))
    }
}

/// Numeric component comparison (`"0.2.01"` > `"0.2.00"`, `"v0.2.1"` > `"0.2.00"`).
pub fn version_newer(latest: &str, current: &str) -> bool {
    fn parts(s: &str) -> Vec<u64> {
        s.trim()
            .trim_start_matches(['v', 'V'])
            .split(['.', '-', '+'])
            .filter_map(|p| p.parse::<u64>().ok())
            .collect()
    }
    let a = parts(latest);
    let b = parts(current);
    for i in 0..a.len().max(b.len()) {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        if x != y {
            return x > y;
        }
    }
    false
}

/// Detect whether `app_dir` is an Inno Setup install (`unins000.exe` beside exe)
/// or a portable/green folder.
pub fn detect_install_mode_in(app_dir: &Path) -> InstallMode {
    if app_dir.join("unins000.exe").is_file() {
        InstallMode::Installer
    } else {
        InstallMode::Portable
    }
}

pub fn detect_app_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
}

pub fn detect_install_mode() -> InstallMode {
    detect_install_mode_in(&detect_app_dir())
}

pub fn manifest_url() -> String {
    std::env::var(UPDATE_API_URL_ENV)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| SITE_MANIFEST_URL.to_string())
}

pub fn select_update_from_manifest(
    manifest: &SiteManifest,
    current_version: &str,
    mode: InstallMode,
) -> Result<UpdateCheckResult> {
    let installer_url = manifest
        .exe_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(site_url);
    let portable_zip_url = manifest
        .zip_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(site_url);
    let installer_sha = manifest
        .sha256_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(site_url);
    let portable_sha = manifest
        .zip_sha256_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(site_url);

    let (asset_kind, asset_url, asset_size, sha256_url) = match mode {
        InstallMode::Portable => {
            if let Some(url) = portable_zip_url.clone() {
                ("portable-zip", url, manifest.zip_size, portable_sha)
            } else if let Some(url) = installer_url.clone() {
                ("installer-exe", url, manifest.exe_size, installer_sha)
            } else {
                bail!("Update manifest does not provide a portable zip_url or installer exe_url");
            }
        }
        InstallMode::Installer => {
            if let Some(url) = installer_url.clone() {
                ("installer-exe", url, manifest.exe_size, installer_sha)
            } else if let Some(url) = portable_zip_url.clone() {
                ("portable-zip", url, manifest.zip_size, portable_sha)
            } else {
                bail!("Update manifest does not provide an installer exe_url or portable zip_url");
            }
        }
    };

    let latest_version = manifest.version.trim().to_string();
    let update_available = version_newer(&latest_version, current_version);

    let readme_url = manifest
        .readme_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(site_url);
    let readme_sha256 = manifest
        .readme_sha256
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);

    Ok(UpdateCheckResult {
        current_version: current_version.to_string(),
        latest_version,
        update_available,
        install_mode: mode.as_str().to_string(),
        asset_kind: asset_kind.to_string(),
        asset_url,
        asset_size,
        sha256_url,
        installer_url,
        portable_zip_url,
        readme_url,
        readme_sha256,
    })
}

pub fn compute_file_sha256(path: &Path) -> Result<String> {
    let mut file = File::open(path)
        .with_context(|| format!("Failed to open {} for SHA-256", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

pub fn parse_sha256_sidecar(text: &str) -> Result<String> {
    let token = text
        .split_whitespace()
        .next()
        .ok_or_else(|| anyhow::anyhow!("SHA-256 sidecar is empty"))?
        .trim()
        .to_ascii_lowercase();
    if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        bail!("Invalid SHA-256 checksum format in sidecar");
    }
    Ok(token)
}

pub fn verify_file_sha256_against_text(path: &Path, sidecar_text: &str) -> Result<()> {
    let expected = parse_sha256_sidecar(sidecar_text)?;
    let actual = compute_file_sha256(path)?;
    if actual != expected {
        bail!("SHA-256 mismatch: expected {expected}, got {actual}");
    }
    Ok(())
}

fn file_url_to_path(url: &str) -> Option<PathBuf> {
    let rest = url.strip_prefix("file://")?;
    let cleaned = rest.strip_prefix('/').unwrap_or(rest);
    Some(PathBuf::from(cleaned.replace('/', "\\")))
}

fn fetch_bytes(url: &str) -> Result<Vec<u8>> {
    if let Some(local) = file_url_to_path(url) {
        return fs::read(&local)
            .with_context(|| format!("Failed to read local update URL {}", local.display()));
    }
    let ua = format!("User-Agent: OwlCommander/{APP_DISPLAY_VERSION}");
    let out = Command::new("curl.exe")
        .args([
            "-sSLf",
            "--connect-timeout",
            "10",
            "--max-time",
            "60",
            "-H",
            &ua,
            url,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .context("Failed to execute Windows curl.exe for update check")?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        bail!(
            "Update request failed (code {}): {}",
            out.status.code().unwrap_or(-1),
            if stderr.is_empty() { url } else { &stderr }
        );
    }
    Ok(out.stdout)
}

fn download_file(url: &str, dest: &Path) -> Result<()> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    if let Some(local) = file_url_to_path(url) {
        fs::copy(&local, dest).with_context(|| {
            format!(
                "Failed to copy local update asset {} -> {}",
                local.display(),
                dest.display()
            )
        })?;
        return Ok(());
    }
    let ua = format!("User-Agent: OwlCommander/{APP_DISPLAY_VERSION}");
    let dest_s = dest.to_string_lossy().to_string();
    let out = Command::new("curl.exe")
        .args([
            "-sSLf",
            "--connect-timeout",
            "15",
            "--max-time",
            "300",
            "-H",
            &ua,
            "-o",
            &dest_s,
            url,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .context("Failed to execute Windows curl.exe for update download")?;
    if !out.status.success() {
        let _ = fs::remove_file(dest);
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        bail!(
            "Update download failed (code {}): {}",
            out.status.code().unwrap_or(-1),
            if stderr.is_empty() { url } else { &stderr }
        );
    }
    Ok(())
}

pub fn check_for_update() -> Result<UpdateCheckResult> {
    let url = manifest_url();
    let body = fetch_bytes(&url)?;
    let manifest: SiteManifest = serde_json::from_slice(&body)
        .with_context(|| format!("Failed to parse update manifest from {url}"))?;
    select_update_from_manifest(&manifest, APP_DISPLAY_VERSION, detect_install_mode())
}

fn find_extracted_app_root(extract_dir: &Path) -> PathBuf {
    if extract_dir.join("OwlCommander.exe").is_file() {
        return extract_dir.to_path_buf();
    }
    if let Ok(entries) = fs::read_dir(extract_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() && p.join("OwlCommander.exe").is_file() {
                return p;
            }
        }
    }
    extract_dir.to_path_buf()
}

fn ps_single_quote(s: &str) -> String {
    s.replace('\'', "''")
}

/// Remove stale `*.owl-old` backup artifacts left by a prior atomic portable update.
pub fn cleanup_stale_update_artifacts(app_dir: &Path) {
    let Ok(entries) = fs::read_dir(app_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.ends_with(".owl-old") {
            let p = entry.path();
            if p.is_dir() {
                let _ = fs::remove_dir_all(&p);
            } else {
                let _ = fs::remove_file(&p);
            }
        }
    }
}

/// Build the detached PowerShell 5.1 script that waits for the running
/// OwlCommander / owl-bridge process to exit, atomically swaps every payload
/// file/directory (with retry & rollback) while preserving `Data/` and `tools/`,
/// removes `.owl-update`, logs every step, and optionally relaunches the exe.
pub fn build_portable_update_script(
    app_dir: &Path,
    payload_root: &Path,
    staging_dir: &Path,
    target_exe: &Path,
    log_path: &Path,
    wait_pid: u32,
    relaunch: bool,
) -> String {
    let app_dir_q = ps_single_quote(&app_dir.to_string_lossy());
    let payload_q = ps_single_quote(&payload_root.to_string_lossy());
    let staging_q = ps_single_quote(&staging_dir.to_string_lossy());
    let target_exe_q = ps_single_quote(&target_exe.to_string_lossy());
    let log_q = ps_single_quote(&log_path.to_string_lossy());
    let relaunch_flag = if relaunch { "$true" } else { "$false" };

    format!(
        r#"$ErrorActionPreference = 'Stop'
$appDir = [IO.Path]::GetFullPath('{app_dir_q}')
$payload = [IO.Path]::GetFullPath('{payload_q}')
$staging = [IO.Path]::GetFullPath('{staging_q}')
$targetExe = [IO.Path]::GetFullPath('{target_exe_q}')
$logFile = '{log_q}'
$relaunch = {relaunch_flag}
$waitPid = {wait_pid}

function Write-Log([string]$msg) {{
  try {{
    $dir = Split-Path -Parent $logFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {{
      New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }}
    $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff')
    Add-Content -LiteralPath $logFile -Value "[$ts] $msg" -Encoding UTF8
  }} catch {{}}
}}

function Invoke-WithRetry([string]$label, [scriptblock]$action, [int]$attempts = 20, [int]$delayMs = 300) {{
  for ($a = 1; $a -le $attempts; $a++) {{
    try {{
      & $action
      return
    }} catch {{
      if ($a -eq $attempts) {{
        Write-Log "FAILED $label after $attempts attempts: $($_.Exception.Message)"
        throw
      }}
      Start-Sleep -Milliseconds $delayMs
    }}
  }}
}}

Write-Log "Starting portable update: appDir=$appDir payload=$payload waitPid=$waitPid"

# 1. Wait for the launching process and any OwlCommander instance in this folder to exit.
for ($i = 0; $i -lt 120; $i++) {{
  $pidAlive = $null
  if ($waitPid -gt 0) {{
    $pidAlive = Get-Process -Id $waitPid -ErrorAction SilentlyContinue
  }}
  $exeAlive = Get-Process -ErrorAction SilentlyContinue | Where-Object {{
    try {{
      $_.Path -and ([IO.Path]::GetFullPath($_.Path) -ieq $targetExe)
    }} catch {{ $false }}
  }}
  if (-not $pidAlive -and -not $exeAlive) {{ break }}
  Start-Sleep -Milliseconds 500
}}
Start-Sleep -Milliseconds 400

# 2. Swap every runtime file & directory from $payload while preserving Data/, tools/, and .owl-update/.
$preserve = @('data', 'tools', '.owl-update')
$swapOk = $true
try {{
  $items = Get-ChildItem -LiteralPath $payload -Force
  foreach ($item in $items) {{
    $name = $item.Name
    if ($preserve -contains $name.ToLowerInvariant()) {{ continue }}
    $src = $item.FullName
    $dst = Join-Path $appDir $name
    $backup = "$dst.owl-old"
    if ($item.PSIsContainer) {{
      $stageNew = "$dst.owl-new"
      Invoke-WithRetry "stage dir $name" {{
        if (Test-Path -LiteralPath $stageNew) {{ Remove-Item -LiteralPath $stageNew -Recurse -Force }}
        Copy-Item -LiteralPath $src -Destination $stageNew -Recurse -Force
      }}
      Invoke-WithRetry "swap dir $name" {{
        if (Test-Path -LiteralPath $backup) {{ Remove-Item -LiteralPath $backup -Recurse -Force }}
        $hadOld = Test-Path -LiteralPath $dst
        if ($hadOld) {{ Move-Item -LiteralPath $dst -Destination $backup -Force }}
        try {{
          Move-Item -LiteralPath $stageNew -Destination $dst -Force
        }} catch {{
          if ($hadOld -and (Test-Path -LiteralPath $backup) -and -not (Test-Path -LiteralPath $dst)) {{
            Move-Item -LiteralPath $backup -Destination $dst -Force
          }}
          throw
        }}
      }}
      if (Test-Path -LiteralPath $backup) {{
        try {{ Remove-Item -LiteralPath $backup -Recurse -Force }} catch {{}}
      }}
      Write-Log "Replaced directory: $name"
    }} else {{
      Invoke-WithRetry "swap file $name" {{
        if (Test-Path -LiteralPath $backup) {{
          try {{ Remove-Item -LiteralPath $backup -Force }} catch {{}}
        }}
        $hadOld = Test-Path -LiteralPath $dst
        if ($hadOld) {{ Move-Item -LiteralPath $dst -Destination $backup -Force }}
        try {{
          Copy-Item -LiteralPath $src -Destination $dst -Force
        }} catch {{
          if ($hadOld -and (Test-Path -LiteralPath $backup) -and -not (Test-Path -LiteralPath $dst)) {{
            Move-Item -LiteralPath $backup -Destination $dst -Force
          }}
          throw
        }}
      }}
      if (Test-Path -LiteralPath $backup) {{
        try {{ Remove-Item -LiteralPath $backup -Force }} catch {{}}
      }}
      Write-Log "Replaced file: $name"
    }}
  }}
}} catch {{
  $swapOk = $false
  Write-Log "Portable update swap failed: $($_.Exception.Message)"
}}

if ($swapOk) {{
  try {{
    if (Test-Path -LiteralPath $staging) {{
      Remove-Item -LiteralPath $staging -Recurse -Force
    }}
    Write-Log "Cleaned staging directory: $staging"
  }} catch {{
    Write-Log "Warning: could not remove staging directory: $($_.Exception.Message)"
  }}
}}

if ($relaunch -and (Test-Path -LiteralPath $targetExe)) {{
  Write-Log "Relaunching $targetExe"
  try {{
    Start-Process -FilePath $targetExe -WorkingDirectory $appDir
  }} catch {{
    Write-Log "Failed to relaunch ${{targetExe}}: $($_.Exception.Message)"
  }}
}}

# Self-delete this temporary helper script outside $staging.
try {{
  if ($PSCommandPath -and (Test-Path -LiteralPath $PSCommandPath)) {{
    Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
  }}
}} catch {{}}
"#
    )
}

fn spawn_detached_powershell_script(script_path: &Path) -> Result<()> {
    let args = [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        &script_path.to_string_lossy(),
    ];
    let temp_dir = std::env::temp_dir();
    // Try with CREATE_BREAKAWAY_FROM_JOB first so exiting OwlCommander.exe
    // never terminates the updater when launched under a parent Job Object.
    let with_breakaway = Command::new("powershell.exe")
        .args(args)
        .current_dir(&temp_dir)
        .creation_flags(
            CREATE_NO_WINDOW
                | DETACHED_PROCESS
                | CREATE_NEW_PROCESS_GROUP
                | CREATE_BREAKAWAY_FROM_JOB,
        )
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    if with_breakaway.is_ok() {
        return Ok(());
    }
    Command::new("powershell.exe")
        .args(args)
        .current_dir(&temp_dir)
        .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .context("Failed to launch detached portable update helper")?;
    Ok(())
}

pub fn apply_update() -> Result<UpdateApplyResult> {
    let info = check_for_update()?;
    if !info.update_available {
        bail!(
            "OwlCommander {} is already up to date (latest: {})",
            info.current_version,
            info.latest_version
        );
    }

    let app_dir = detect_app_dir();
    let staging = app_dir.join(".owl-update");
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging)?;

    let file_name = if info.asset_kind == "portable-zip" {
        "OwlCommander-portable.zip"
    } else {
        "OwlCommander-setup.exe"
    };
    let downloaded = staging.join(file_name);
    download_file(&info.asset_url, &downloaded)?;

    if let Some(ref sha_url) = info.sha256_url {
        let sha_bytes = fetch_bytes(sha_url)?;
        let sha_text = String::from_utf8_lossy(&sha_bytes);
        if let Err(err) = verify_file_sha256_against_text(&downloaded, &sha_text) {
            let _ = fs::remove_file(&downloaded);
            return Err(err);
        }
    }

    if info.asset_kind == "portable-zip" {
        let extract_dir = staging.join("extract");
        fs::create_dir_all(&extract_dir)?;
        // Extract in-process via native Rust ZIP extractor first; fall back to
        // .NET ZipFile if an archive uses an unsupported ZIP feature.
        if crate::archive::extract_zip(&downloaded, &extract_dir).is_err() {
            let _ = fs::remove_dir_all(&extract_dir);
            fs::create_dir_all(&extract_dir)?;
            let ps_expand = format!(
                "Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('{}', '{}')",
                ps_single_quote(&downloaded.to_string_lossy()),
                ps_single_quote(&extract_dir.to_string_lossy())
            );
            let out = Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-WindowStyle",
                    "Hidden",
                    "-Command",
                    &ps_expand,
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .output()
                .context("Failed to extract portable update archive")?;
            if !out.status.success() {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                bail!("Failed to extract portable update archive: {stderr}");
            }
        }

        let payload_root = find_extracted_app_root(&extract_dir);
        if !payload_root.join("OwlCommander.exe").is_file() {
            bail!("Portable update archive does not contain OwlCommander.exe");
        }

        let bridge_pid = std::process::id();
        // Place the helper script in %TEMP% (outside `.owl-update`) so the
        // staging directory has zero open handles when deleted after swap.
        let script_path =
            std::env::temp_dir().join(format!("owl-portable-update-{bridge_pid}.ps1"));
        let target_exe = app_dir.join("OwlCommander.exe");
        let log_path = if app_dir.join("Data").is_dir() {
            app_dir.join("Data").join("logs").join("update.log")
        } else {
            std::env::temp_dir().join("owl-portable-update.log")
        };

        let script = build_portable_update_script(
            &app_dir,
            &payload_root,
            &staging,
            &target_exe,
            &log_path,
            bridge_pid,
            true,
        );
        fs::write(&script_path, script)
            .with_context(|| format!("Failed to write update helper {}", script_path.display()))?;

        spawn_detached_powershell_script(&script_path)?;
    } else {
        crate::shell_win::shell_open(&downloaded.to_string_lossy())
            .context("Failed to launch OwlCommander installer")?;
    }

    Ok(UpdateApplyResult {
        started: true,
        restart_required: true,
        install_mode: info.install_mode,
        version: info.latest_version,
        asset_path: downloaded.to_string_lossy().to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_newer_handles_padded_and_v_prefixed_versions() {
        assert!(!version_newer("0.2.00", "0.2.00"));
        assert!(!version_newer("0.2.0", "0.2.00"));
        assert!(!version_newer("0.1.19", "0.2.00"));
        assert!(version_newer("0.2.01", "0.2.00"));
        assert!(version_newer("v0.2.1", "0.2.00"));
        assert!(version_newer("0.3.00", "0.2.09"));
        assert!(version_newer("1.0.0", "0.9.99"));
    }

    #[test]
    fn display_version_is_v0_2_05_and_same_release_manifest_is_not_an_update() {
        assert_eq!(APP_DISPLAY_VERSION, "0.2.05");
        for latest in ["0.2.05", "0.2.5", "v0.2.05"] {
            let json = format!(
                r#"{{"version": "{latest}", "exe_url": "dl/OwlCommander-setup.exe", "zip_url": "dl/OwlCommander-portable.zip"}}"#
            );
            let m: SiteManifest = serde_json::from_str(&json).expect("manifest parses");
            for mode in [InstallMode::Portable, InstallMode::Installer] {
                let r =
                    select_update_from_manifest(&m, APP_DISPLAY_VERSION, mode).expect("selects");
                assert!(
                    !r.update_available,
                    "{latest} vs {APP_DISPLAY_VERSION} ({mode:?})"
                );
                assert_eq!(r.current_version, "0.2.05");
            }
        }
        let older: SiteManifest = serde_json::from_str(
            r#"{"version": "0.2.04", "exe_url": "dl/OwlCommander-setup.exe"}"#,
        )
        .expect("manifest parses");
        assert!(
            !select_update_from_manifest(&older, APP_DISPLAY_VERSION, InstallMode::Installer)
                .expect("selects")
                .update_available
        );
    }

    #[test]
    fn site_url_resolves_relative_and_preserves_absolute_urls() {
        assert_eq!(
            site_url("dl/OwlCommander-portable.zip"),
            "https://owlcommander.pages.dev/dl/OwlCommander-portable.zip"
        );
        assert_eq!(
            site_url("/dl/OwlCommander-setup.exe"),
            "https://owlcommander.pages.dev/dl/OwlCommander-setup.exe"
        );
        assert_eq!(
            site_url("https://cdn.example.com/OwlCommander.zip"),
            "https://cdn.example.com/OwlCommander.zip"
        );
    }

    #[test]
    fn manifest_selection_distinguishes_portable_zip_and_installer_exe() {
        let json = r#"{
            "version": "0.2.02",
            "exe_url": "dl/OwlCommander-setup.exe",
            "exe_size": 12345678,
            "sha256_url": "dl/OwlCommander-setup.exe.sha256",
            "zip_url": "dl/OwlCommander-portable.zip",
            "zip_size": 11223344,
            "zip_sha256_url": "dl/OwlCommander-portable.zip.sha256",
            "readme_url": "dl/README.txt",
            "readme_sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        }"#;
        let m: SiteManifest = serde_json::from_str(json).expect("manifest parses");

        let portable =
            select_update_from_manifest(&m, "0.2.00", InstallMode::Portable).expect("portable");
        assert!(portable.update_available);
        assert_eq!(portable.install_mode, "portable");
        assert_eq!(portable.asset_kind, "portable-zip");
        assert_eq!(
            portable.asset_url,
            "https://owlcommander.pages.dev/dl/OwlCommander-portable.zip"
        );
        assert_eq!(portable.asset_size, 11223344);
        assert_eq!(
            portable.sha256_url.as_deref(),
            Some("https://owlcommander.pages.dev/dl/OwlCommander-portable.zip.sha256")
        );
        assert_eq!(
            portable.installer_url.as_deref(),
            Some("https://owlcommander.pages.dev/dl/OwlCommander-setup.exe")
        );
        assert_eq!(
            portable.portable_zip_url.as_deref(),
            Some("https://owlcommander.pages.dev/dl/OwlCommander-portable.zip")
        );

        let installer =
            select_update_from_manifest(&m, "0.2.00", InstallMode::Installer).expect("installer");
        assert!(installer.update_available);
        assert_eq!(installer.install_mode, "installer");
        assert_eq!(installer.asset_kind, "installer-exe");
        assert_eq!(
            installer.asset_url,
            "https://owlcommander.pages.dev/dl/OwlCommander-setup.exe"
        );
        assert_eq!(installer.asset_size, 12345678);
        assert_eq!(
            installer.sha256_url.as_deref(),
            Some("https://owlcommander.pages.dev/dl/OwlCommander-setup.exe.sha256")
        );
    }

    #[test]
    fn install_mode_detects_inno_uninstaller_vs_portable_dir() {
        let base =
            std::env::temp_dir().join(format!("owl-update-mode-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        assert_eq!(detect_install_mode_in(&base), InstallMode::Portable);

        fs::write(base.join("unins000.exe"), b"stub").unwrap();
        assert_eq!(detect_install_mode_in(&base), InstallMode::Installer);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn sha256_verification_succeeds_on_match_and_fails_closed_on_mismatch() {
        let tmp =
            std::env::temp_dir().join(format!("owl-update-sha-test-{}.bin", std::process::id()));
        fs::write(&tmp, b"owlcommander-update-payload").unwrap();
        let actual = compute_file_sha256(&tmp).unwrap();
        let sidecar = format!("{actual}  OwlCommander-portable.zip\n");
        verify_file_sha256_against_text(&tmp, &sidecar).expect("matching sha256 passes");

        let bad_sidecar =
            "0000000000000000000000000000000000000000000000000000000000000000  bad.zip\n";
        assert!(verify_file_sha256_against_text(&tmp, bad_sidecar).is_err());
        assert!(parse_sha256_sidecar("not-a-hash").is_err());
        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn portable_update_script_replaces_payload_preserves_data_and_cleans_staging() {
        let base =
            std::env::temp_dir().join(format!("owl-portable-swap-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let app_dir = base.join("app");
        let staging = app_dir.join(".owl-update");
        let payload = staging.join("extract").join("OwlCommander");
        fs::create_dir_all(app_dir.join("nsh")).unwrap();
        fs::create_dir_all(app_dir.join("Data")).unwrap();
        fs::create_dir_all(app_dir.join("tools")).unwrap();
        fs::create_dir_all(payload.join("nsh")).unwrap();

        // Existing v0.2.05 portable layout
        fs::write(app_dir.join("OwlCommander.exe"), b"old-exe-v0205").unwrap();
        fs::write(app_dir.join("nsh").join("app.bundle"), b"old-bundle").unwrap();
        fs::write(
            app_dir.join("Data").join("settings.json"),
            b"{\"keep\":true}",
        )
        .unwrap();
        fs::write(app_dir.join("tools").join("custom.txt"), b"keep-tool").unwrap();

        // New v0.2.06 extracted payload
        fs::write(payload.join("OwlCommander.exe"), b"new-exe-v0206").unwrap();
        fs::write(payload.join("portable.flag"), b"portable").unwrap();
        fs::write(payload.join("nsh").join("app.bundle"), b"new-bundle-v0206").unwrap();
        fs::write(payload.join("extra-runtime.dll"), b"dll-v0206").unwrap();

        let script_path = base.join("run-update.ps1");
        let log_path = app_dir.join("Data").join("logs").join("update.log");
        let script = build_portable_update_script(
            &app_dir,
            &payload,
            &staging,
            &app_dir.join("OwlCommander.exe"),
            &log_path,
            0,     // wait_pid = 0: do not wait on test runner PID
            false, // headless test: never launch dummy exe
        );
        fs::write(&script_path, script).unwrap();

        let out = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                &script_path.to_string_lossy(),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .expect("run portable update script");
        assert!(
            out.status.success(),
            "script failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );

        assert_eq!(
            fs::read(app_dir.join("OwlCommander.exe")).unwrap(),
            b"new-exe-v0206"
        );
        assert_eq!(
            fs::read(app_dir.join("nsh").join("app.bundle")).unwrap(),
            b"new-bundle-v0206"
        );
        assert_eq!(
            fs::read(app_dir.join("portable.flag")).unwrap(),
            b"portable"
        );
        assert_eq!(
            fs::read(app_dir.join("extra-runtime.dll")).unwrap(),
            b"dll-v0206"
        );
        // User data & tools preserved
        assert_eq!(
            fs::read(app_dir.join("Data").join("settings.json")).unwrap(),
            b"{\"keep\":true}"
        );
        assert_eq!(
            fs::read(app_dir.join("tools").join("custom.txt")).unwrap(),
            b"keep-tool"
        );
        // Staging cleaned up and update log written
        assert!(!staging.exists(), ".owl-update staging must be cleaned up");
        assert!(log_path.is_file(), "update.log must be written");
        assert!(
            !script_path.exists(),
            "temp updater script should self-delete"
        );

        let _ = fs::remove_dir_all(&base);
    }
}
