param(
    [int]$Build = 0,
    [string]$AppVersion = "",
    [string]$NotesFile = "",
    [string]$ApkUrl = "https://owlcommander.pages.dev/dl/android/OwlCommander.apk",
    [string]$BaseUrl = "https://owlcommander.pages.dev/dl/android",
    [string]$OutDir = "",
    [string]$StageDir = "",
    [string]$KeyDir = "",
    [switch]$KeepStage
)

$ErrorActionPreference = "Stop"

$AppDir = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent $AppDir
$ManifestJson = Get-Content (Join-Path $AppDir "nsh.json") -Raw | ConvertFrom-Json
$Utf8 = New-Object System.Text.UTF8Encoding($false)

if (-not $AppVersion) {
    $AppVersion = [string]$ManifestJson.version
}
if ($Build -le 0) {
    $Build = ([int]$ManifestJson.build) + 1
}
if (-not $OutDir) {
    $OutDir = Join-Path $AppDir ".nsh\ota-dist"
}
if (-not $StageDir) {
    $StageDir = Join-Path $env:TEMP "owlcommander-ota-stage"
}
$FullStage = [IO.Path]::GetFullPath($StageDir)
if ($FullStage.StartsWith([IO.Path]::GetFullPath($RepoRoot), [StringComparison]::OrdinalIgnoreCase)) {
    throw "StageDir must be outside the repository (root .cargo/config.toml offline vendor breaks nsh builds): $FullStage"
}
if (-not $KeyDir) {
    $KeyDir = Join-Path $env:USERPROFILE ".owlcommander-keys\android-ota"
}

$RootSecret = Join-Path $KeyDir "root.secret"
$RootPub = Join-Path $KeyDir "root.pub"
$ReleaseSecret = Join-Path $KeyDir "release.secret"
$ReleaseCert = Join-Path $KeyDir "release.cert"

foreach ($required in @($RootSecret, $RootPub, $ReleaseSecret, $ReleaseCert)) {
    if (-not (Test-Path $required)) {
        throw "Missing signing material outside repo: $required"
    }
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$AppId = [string]$ManifestJson.id
$PkgName = "$AppId-$Build.nshpkg"
$PkgPath = Join-Path $OutDir $PkgName

# Stage app-android + owl-android-native outside the repository and wire the
# static owl-android-native binding identically to build-apk.ps1 so OTA packages
# always bind globalThis.__owlAndroidNative at runtime.
Write-Host "[1/4] Staging app-android + owl-android-native into $FullStage..."
if (Test-Path -LiteralPath $FullStage) {
    Remove-Item -LiteralPath $FullStage -Recurse -Force
}
$StageApp = Join-Path $FullStage "app"
New-Item -ItemType Directory -Force -Path $StageApp | Out-Null
& robocopy $AppDir $StageApp /E /XD .nsh node_modules target .git /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy app-android failed (exit $LASTEXITCODE)" }
$global:LASTEXITCODE = 0

$StageNshJson = Join-Path $StageApp "nsh.json"
$Cfg = [IO.File]::ReadAllText($StageNshJson) | ConvertFrom-Json
if (-not $Cfg.PSObject.Properties["dependencies"]) {
    $Cfg | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{})
}
$NativeDep = [pscustomobject]@{ path = "native/owl-android-native" }
if ($Cfg.dependencies.PSObject.Properties["owl-android-native"]) {
    $Cfg.dependencies."owl-android-native" = $NativeDep
} else {
    $Cfg.dependencies | Add-Member -NotePropertyName "owl-android-native" -NotePropertyValue $NativeDep
}
[IO.File]::WriteAllText($StageNshJson, ($Cfg | ConvertTo-Json -Depth 32), $Utf8)

$StageAppTsx = Join-Path $StageApp "App.tsx"
$AppSrc = [IO.File]::ReadAllText($StageAppTsx)
if ($AppSrc -notmatch 'from\s+"owl-android-native"') {
    $Wiring = @'
import * as __owlAndroidNativeMod from "owl-android-native";
(globalThis as any).__owlAndroidNative =
  (__owlAndroidNativeMod as any)?.OwlAndroidNative ??
  (__owlAndroidNativeMod as any)?.default ??
  __owlAndroidNativeMod;

'@
    [IO.File]::WriteAllText($StageAppTsx, $Wiring.Replace("`r`n", "`n") + $AppSrc, $Utf8)
}

Write-Host "[2/4] Building & signing OTA package $PkgName (v$AppVersion, build $Build)..."
$PrevToolchain = $env:RUSTUP_TOOLCHAIN
$env:RUSTUP_TOOLCHAIN = "stable"
Push-Location $StageApp
try {
    & nsh publish $StageApp `
        --key $ReleaseSecret `
        --cert $ReleaseCert `
        --app-version $AppVersion `
        --build $Build `
        -o $PkgPath
    if ($LASTEXITCODE -ne 0) { throw "nsh publish failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
    if ($PrevToolchain) {
        $env:RUSTUP_TOOLCHAIN = $PrevToolchain
    } else {
        Remove-Item Env:RUSTUP_TOOLCHAIN -ErrorAction SilentlyContinue
    }
}

Write-Host "[3/4] Verifying signed package against trusted root.pub..."
& nsh verify --root $RootPub $PkgPath
if ($LASTEXITCODE -ne 0) { throw "nsh verify failed with exit code $LASTEXITCODE" }

Write-Host "[4/4] Generating signed manifests for Cloudflare Pages + GitHub multi-mirror failover..."
$MirrorDefs = @(
    @{ Id = "cfpages"; File = "packages.json"; Base = $BaseUrl; Apk = $ApkUrl; Primary = $true },
    @{ Id = "ghfast"; File = "packages-ghfast.json"; Base = "https://ghfast.top/https://github.com/villatothesea/OwlCommander/releases/download/android-ota"; Apk = "https://ghfast.top/https://github.com/villatothesea/OwlCommander/releases/download/android-ota/OwlCommander.apk"; Primary = $false },
    @{ Id = "ghproxy"; File = "packages-ghproxy.json"; Base = "https://gh-proxy.com/https://github.com/villatothesea/OwlCommander/releases/download/android-ota"; Apk = "https://gh-proxy.com/https://github.com/villatothesea/OwlCommander/releases/download/android-ota/OwlCommander.apk"; Primary = $false },
    @{ Id = "github"; File = "packages-github.json"; Base = "https://github.com/villatothesea/OwlCommander/releases/download/android-ota"; Apk = "https://github.com/villatothesea/OwlCommander/releases/download/android-ota/OwlCommander.apk"; Primary = $false }
)

foreach ($M in $MirrorDefs) {
    $TargetDir = if ($M.Primary) { $OutDir } else { Join-Path $FullStage ("manifest-" + $M.Id) }
    New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
    $UmArgs = @(
        "update-manifest",
        "--entry", $StageApp,
        "--key", $RootSecret,
        "--package", $PkgPath,
        "--link", ("android=" + $M.Apk),
        "--base-url", $M.Base,
        "-o", $TargetDir
    )
    if ($NotesFile -and (Test-Path $NotesFile)) {
        $UmArgs += @("--notes", $NotesFile)
    }
    & nsh @UmArgs
    if ($LASTEXITCODE -ne 0) { throw "nsh update-manifest ($($M.Id)) failed with exit code $LASTEXITCODE" }

    $GenJson = Join-Path $TargetDir "latest.json"
    $GenSig = Join-Path $TargetDir "latest.json.sig"
    $DestJson = Join-Path $OutDir $M.File
    $DestSig = Join-Path $OutDir ($M.File + ".sig")
    if (Test-Path $GenJson) { Copy-Item $GenJson $DestJson -Force }
    if (Test-Path $GenSig) { Copy-Item $GenSig $DestSig -Force }
}

if (-not $KeepStage) {
    Remove-Item -LiteralPath $FullStage -Recurse -Force -ErrorAction SilentlyContinue
}

$PackagesJsonPath = Join-Path $OutDir "packages.json"

Write-Host ""
Write-Host "=== OTA Release Artifacts Ready for Cloudflare Pages + GitHub android-ota ==="
Get-ChildItem $OutDir | Select-Object Name, Length
Write-Host ""
Write-Host "=== packages.json preview ==="
Get-Content $PackagesJsonPath -Raw
