[CmdletBinding()]
param(
	[switch]$Run,
	[string]$Profile = "release"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$gpuiRoot = Join-Path $root "vendor\gpui-component"
$cargoConfig = Join-Path $root ".cargo\config.toml"
$configBackup = Join-Path $root ".cargo\config.toml.owlcommander-build.bak"
$toolchain = "+1.98.0"

if (!(Test-Path -LiteralPath $gpuiRoot)) {
	throw "Missing vendor/gpui-component at $gpuiRoot"
}

function Restore-RootCargoConfig {
	if (Test-Path -LiteralPath $configBackup) {
		Copy-Item -LiteralPath $configBackup -Destination $cargoConfig -Force
		Remove-Item -LiteralPath $configBackup -Force
	}
}

$configWasDisabled = $false
if (Test-Path -LiteralPath $cargoConfig) {
	Copy-Item -LiteralPath $cargoConfig -Destination $configBackup -Force
	Remove-Item -LiteralPath $cargoConfig -Force
	$configWasDisabled = $true
}

try {
	Push-Location $gpuiRoot
	$cargoArgs = @("+1.98.0", "build", "-p", "example-dock", "--bin", "OwlCommander", "--locked")
	if ($Profile -eq "release") {
		$cargoArgs += "--release"
	}
	& cargo @cargoArgs
	if ($LASTEXITCODE -ne 0) { throw "cargo build failed (exit $LASTEXITCODE)" }
}
finally {
	Pop-Location
	if ($configWasDisabled) {
		Restore-RootCargoConfig
	}
}

$exeName = if ($Profile -eq "release") { "OwlCommander.exe" } else { "OwlCommander.exe" }
$exe = Join-Path $gpuiRoot "target\$Profile\$exeName"
if (!(Test-Path -LiteralPath $exe)) {
	throw "Expected binary not found: $exe"
}

Write-Host "Built: $exe"

if ($Run) {
	& (Join-Path $root "scripts\run-owlcommander.ps1") -ExePath $exe
}
