[CmdletBinding()]
param(
	[string]$InstallDir = (Join-Path $env:LOCALAPPDATA "Programs\OwlCommander"),
	[string]$Profile = "release"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
& (Join-Path $root "scripts\build-owlcommander.ps1") -Profile $Profile

$src = Join-Path $root "vendor\gpui-component\target\$Profile\OwlCommander.exe"
if (!(Test-Path -LiteralPath $src)) {
	throw "Build missing: $src"
}

New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
Copy-Item -LiteralPath $src -Destination (Join-Path $InstallDir "OwlCommander.exe") -Force

$reg = & (Join-Path $InstallDir "OwlCommander.exe") --register-install
if ($LASTEXITCODE -ne 0) {
	throw "register-install failed (exit $LASTEXITCODE)"
}

Write-Host "Installed to: $InstallDir"
Write-Host "Uninstall from: Settings -> Apps -> Installed apps, or Settings -> About -> Uninstall"
