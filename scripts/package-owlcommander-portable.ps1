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

# Display form keeps a two-digit patch ("0.1.01") — semver forbids a
# leading zero in the manifest, so the pad happens at packaging time.
$parts = $version.Split('.')
$dispVersion = if ($parts.Count -ge 3) { "{0}.{1}.{2}" -f $parts[0], $parts[1], $parts[2].PadLeft(2, '0') } else { $version }

$exeSrc = Join-Path $gpuiRoot "target\$Profile\OwlCommander.exe"
$dist = Join-Path $root "dist"
$stage = Join-Path $dist "OwlCommander-$dispVersion-portable"
$zip = Join-Path $dist "OwlCommander-$dispVersion-windows-x64-portable.zip"

if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
Copy-Item -LiteralPath $exeSrc -Destination (Join-Path $stage "OwlCommander.exe")
# No portable.flag — the exe is always self-contained: state lives in
# <exe>/Data, so a bare exe dropped anywhere just works.

# Multilingual README, one section per UI language in Lang::ALL order.
$readmeTemplate = Join-Path $PSScriptRoot "portable-README.txt"
$readme = (Get-Content -LiteralPath $readmeTemplate -Raw -Encoding UTF8).Replace('@VERSION@', $dispVersion)
Set-Content -LiteralPath (Join-Path $stage "README.txt") -Value $readme -Encoding UTF8

if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
# -Path (not -LiteralPath): the trailing * must expand to the stage contents.
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip -Force
if (!(Test-Path -LiteralPath $zip)) { throw "zip not produced: $zip" }

Write-Host "Portable folder: $stage"
Write-Host "Zip: $zip"
