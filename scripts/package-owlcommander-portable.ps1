[CmdletBinding()]
param(
	[string]$Profile = "release"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
& (Join-Path $root "scripts\build-owlcommander.ps1") -Profile $Profile

$gpuiRoot = Join-Path $root "vendor\gpui-component"
$cargoToml = Join-Path $gpuiRoot "examples\dock\Cargo.toml"
$version = "0.0.0"
if (Test-Path -LiteralPath $cargoToml) {
	$m = Select-String -Path $cargoToml -Pattern '^\s*version\s*=\s*"([^"]+)"' | Select-Object -First 1
	if ($m) { $version = $m.Matches.Groups[1].Value }
}

$exeSrc = Join-Path $gpuiRoot "target\$Profile\OwlCommander.exe"
$dist = Join-Path $root "dist"
$stage = Join-Path $dist "OwlCommander-$version-portable"
$zip = Join-Path $dist "OwlCommander-$version-windows-x64-portable.zip"

if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
Copy-Item -LiteralPath $exeSrc -Destination (Join-Path $stage "OwlCommander.exe")
New-Item -ItemType File -Path (Join-Path $stage "portable.flag") -Force | Out-Null
# Ship the single-file user guide so F1 works offline; regenerate with
# `node Homepage/scripts/help.mjs` when docs/guide changes.
$helpSrc = Join-Path $root "Homepage\help.html"
if (Test-Path -LiteralPath $helpSrc) {
	Copy-Item -LiteralPath $helpSrc -Destination (Join-Path $stage "help.html")
}

$readme = @"
OwlCommander $version - Windows x64 portable

Contents
  OwlCommander.exe   main program (Geist Mono embedded)

Search
  fd / rg are embedded in the exe; on first search they extract to
  %APPDATA%\OwlCommander\runtime\search-tools\ (no manual tools\ needed).

Config (portable.flag included, data stays inside the install folder)
  Data\app-settings.json, Data\session.json etc.
  Delete the whole folder to wipe config; do not delete only the exe.

Running an exe without portable.flag still uses
  %APPDATA%\OwlCommander\ (deleting only the exe leaves that folder behind).

Update check
  Settings -> About -> Check for updates
  Local mock test: run scripts\serve-update-mock.ps1 first, then set env var
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest
"@
Set-Content -LiteralPath (Join-Path $stage "README.txt") -Value $readme -Encoding UTF8

if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
# -Path (not -LiteralPath): the trailing * must expand to the stage contents.
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip -Force
if (!(Test-Path -LiteralPath $zip)) { throw "zip not produced: $zip" }

Write-Host "Portable folder: $stage"
Write-Host "Zip: $zip"
