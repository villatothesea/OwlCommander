[CmdletBinding()]
param(
	[string]$ExePath,
	[string]$Profile = "release"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

if (-not $ExePath) {
	$ExePath = Join-Path $root "vendor\gpui-component\target\$Profile\OwlCommander.exe"
}

if (!(Test-Path -LiteralPath $ExePath)) {
	throw "OwlCommander not built. Run: .\scripts\build-owlcommander.ps1 -Run"
}

foreach ($name in @("OwlCommander", "example-dock", "DuckCommander")) {
	Get-Process -Name $name -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}

$tools = Join-Path $root "tools"
$workDir = Split-Path -Parent $ExePath
Write-Host "Starting: $ExePath"
Start-Process -FilePath $ExePath -WorkingDirectory $workDir

if (Test-Path -LiteralPath $tools) {
	Write-Host "Tip: copy or symlink tools\ next to OwlCommander.exe for fd/rg search."
}
