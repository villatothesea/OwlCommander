[CmdletBinding()]
param(
	[string]$Profile = "release"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
& (Join-Path $root "scripts\build-owlcommander.ps1") -Profile $Profile

$iss = Join-Path $root "installer\OwlCommander.iss"
if (!(Test-Path -LiteralPath $iss)) {
	throw "Missing $iss"
}

$iscc = @(
	"${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
	"${env:ProgramFiles}\Inno Setup 6\ISCC.exe",
	"iscc"
) | Where-Object { $_ -eq "iscc" -or (Test-Path -LiteralPath $_) } | Select-Object -First 1

if (-not $iscc) {
	Write-Host "Inno Setup (ISCC) not found. Install from https://jrsoftware.org/isinfo.php"
	Write-Host "Or run: .\scripts\install-owlcommander.ps1 for a per-user install without Inno."
	exit 1
}

& $iscc $iss
Write-Host "Installer output: $(Join-Path $root 'dist')"
