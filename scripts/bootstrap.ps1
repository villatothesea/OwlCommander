[CmdletBinding()]
param(
	[switch]$VerifyOnly
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Assert-Lock([string]$path, [string]$commit) {
	if (!(Test-Path -LiteralPath $path)) { throw "Missing locked source: $path" }
	$actual = (git -C $path rev-parse HEAD).Trim()
	if ($actual -ne $commit) { throw "Locked source mismatch for $path. Expected $commit, got $actual" }
	if (git -C $path status --porcelain) { throw "Locked source is dirty: $path" }
}

function Invoke-Cargo([string[]]$arguments) {
	& cargo +1.98.0 @arguments
	if ($LASTEXITCODE -ne 0) { throw "cargo failed: $($arguments -join ' ')" }
}

Assert-Lock "$root/vendor/yazi" "a228e69df26b9b9a68de6805099c471af5a86719"
Assert-Lock "$root/vendor/gpui-component" "27ab8e76bba409d969accdb9dc1cf9875ccda81f"
Assert-Lock "$root/vendor/zed" "68ec865bfd13752328b781c376429e6c4ef29fa5"

if ($VerifyOnly) {
	# metadata is used as a resolver check only; never print its multi-megabyte
	# package graph in normal verification output.
	& cargo +1.98.0 metadata --locked --offline --format-version 1 | Out-Null
	if ($LASTEXITCODE -ne 0) { throw "cargo metadata verification failed" }
	Invoke-Cargo @("build", "--locked", "--offline", "-p", "yazi-gui-poc")
	return
}

# The only networked bootstrap step. Review the resulting Cargo.lock before
# committing it; subsequent CI and developer builds use --locked --offline.
# A prior interrupted bootstrap may leave source replacement pointed at an
# empty/incomplete vendor directory. Remove only bootstrap-owned files before
# resolving from crates.io again.
Remove-Item -LiteralPath "$root/.cargo/config.toml" -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath "$root/.cargo/vendor" -Recurse -Force -ErrorAction SilentlyContinue
Invoke-Cargo @("generate-lockfile")
New-Item -ItemType Directory -Force -Path "$root/.cargo/vendor" | Out-Null
& cargo +1.98.0 vendor "$root/.cargo/vendor" | Set-Content -Encoding utf8 "$root/.cargo/vendor-config.toml"
if ($LASTEXITCODE -ne 0) { throw "cargo vendor failed" }

@'
[source.crates-io]
replace-with = "vendored-sources"

[source.vendored-sources]
directory = ".cargo/vendor"
'@ | Set-Content -Encoding utf8 "$root/.cargo/config.toml"

& cargo +1.98.0 metadata --locked --offline --format-version 1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "cargo metadata verification failed" }
Invoke-Cargo @("build", "--locked", "--offline", "-p", "yazi-gui-poc")

$lockHash = (Get-FileHash "$root/Cargo.lock" -Algorithm SHA256).Hash.ToLowerInvariant()
$vendorManifest = Get-ChildItem "$root/.cargo/vendor" -Recurse -File |
	Sort-Object FullName |
	ForEach-Object { "$(($_.FullName.Substring($root.Length)).Replace('\', '/')) $((Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())" }
$vendorHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes(($vendorManifest -join "`n")))).ToLowerInvariant()
$lock = Get-Content "$root/UPSTREAM_LOCK.json" -Raw | ConvertFrom-Json
$lock.integrity.cargo_lock_sha256 = $lockHash
$lock.integrity.cargo_vendor_manifest_sha256 = $vendorHash
$lock | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8 "$root/UPSTREAM_LOCK.json"

Write-Host "Bootstrap complete. Commit Cargo.lock, .cargo/vendor, .cargo/config.toml and UPSTREAM_LOCK.json together."
