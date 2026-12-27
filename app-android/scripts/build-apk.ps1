param(
    [string]$OutDir = "",
    [string]$StageDir = "",
    [string]$Keystore = "",
    [string]$KeyAlias = "androiddebugkey",
    [string]$KeystorePassword = "android",
    [switch]$IncludeArm32,
    [switch]$NshVerbose,
    [switch]$KeepStage
)

$ErrorActionPreference = "Stop"

$AppDir = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent $AppDir
if (-not $OutDir) {
    $OutDir = Join-Path $AppDir ".nsh\out"
}
if (-not $StageDir) {
    $StageDir = Join-Path $env:TEMP "owlcommander-android-stage"
}
$FullStage = [IO.Path]::GetFullPath($StageDir)
if ($FullStage.StartsWith([IO.Path]::GetFullPath($RepoRoot), [StringComparison]::OrdinalIgnoreCase)) {
    throw "StageDir must be outside the repository (root .cargo/config.toml offline vendor breaks nsh crates.io builds): $FullStage"
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$Utf8 = New-Object System.Text.UTF8Encoding($false)

# Locate Android SDK (ANDROID_HOME or default %LOCALAPPDATA%\Android\Sdk)
$Sdk = if ($env:ANDROID_HOME -and (Test-Path $env:ANDROID_HOME)) {
    $env:ANDROID_HOME
} else {
    Join-Path $env:LOCALAPPDATA "Android\Sdk"
}
if (-not (Test-Path $Sdk)) {
    throw "Android SDK not found at $Sdk. Please install Android SDK build-tools and set ANDROID_HOME."
}
$env:ANDROID_HOME = $Sdk
$env:ANDROID_SDK_ROOT = $Sdk

# Locate Android NDK (ANDROID_NDK_HOME / ANDROID_NDK / newest under $Sdk\ndk\)
$NdkDir = $env:ANDROID_NDK_HOME
if (-not $NdkDir -or -not (Test-Path (Join-Path $NdkDir "toolchains"))) {
    $NdkRoot = Join-Path $Sdk "ndk"
    if (Test-Path $NdkRoot) {
        $NdkDir = (Get-ChildItem $NdkRoot -Directory | Where-Object { Test-Path (Join-Path $_.FullName "toolchains") } | Sort-Object Name -Descending | Select-Object -First 1).FullName
    }
}
if (-not $NdkDir -or -not (Test-Path (Join-Path $NdkDir "toolchains"))) {
    throw "Android NDK not found under $Sdk\ndk. Install with sdkmanager.bat 'ndk;27.2.12479018'."
}
$env:ANDROID_NDK_HOME = $NdkDir
$env:ANDROID_NDK = $NdkDir
$env:NDK_HOME = $NdkDir
Write-Host "Using Android NDK: $NdkDir"

# Locate libclang.dll for bindgen (quickjs-jit-sys on aarch64-linux-android)
if (-not $env:LIBCLANG_PATH -or -not (Test-Path (Join-Path $env:LIBCLANG_PATH "libclang.dll"))) {
    $LibclangCandidates = @(
        "C:\Program Files\LLVM\bin",
        (Join-Path $env:LOCALAPPDATA "Android\libclang-pkg\clang\native")
    )
    foreach ($Cand in $LibclangCandidates) {
        if (Test-Path (Join-Path $Cand "libclang.dll")) {
            $env:LIBCLANG_PATH = $Cand
            break
        }
    }
}
if ($env:LIBCLANG_PATH) {
    Write-Host "Using LIBCLANG_PATH: $env:LIBCLANG_PATH"
}

# Locate build-tools (pick newest installed version)
$BuildToolsRoot = Join-Path $Sdk "build-tools"
$BuildToolsDir = (Get-ChildItem $BuildToolsRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName
if (-not $BuildToolsDir) {
    throw "No build-tools found under $BuildToolsRoot"
}
$Aapt2 = Join-Path $BuildToolsDir "aapt2.exe"
$Zipalign = Join-Path $BuildToolsDir "zipalign.exe"
$Apksigner = Join-Path $BuildToolsDir "apksigner.bat"
$D8 = Join-Path $BuildToolsDir "d8.bat"

# Preflight: nsh 0.11.1 requires Android SDK platform android-36 (platforms\android-36\android.jar)
$PlatformsRoot = Join-Path $Sdk "platforms"
$Android36Jar = Join-Path $PlatformsRoot "android-36\android.jar"
if (-not (Test-Path -LiteralPath $Android36Jar)) {
    $SdkManager = Join-Path $Sdk "cmdline-tools\latest\bin\sdkmanager.bat"
    if (Test-Path -LiteralPath $SdkManager) {
        Write-Host "platforms;android-36 not found. Installing via sdkmanager.bat..."
        "y" | & $SdkManager "--sdk_root=$Sdk" "platforms;android-36"
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Android36Jar)) {
            throw "Failed to install platforms;android-36. Run: `"$SdkManager`" `"platforms;android-36`""
        }
    } else {
        throw "Missing required Android SDK platform android-36 ($Android36Jar) for nsh 0.11.1. Install via: sdkmanager.bat `"platforms;android-36`""
    }
}

# Locate android.jar for compiling native Java helpers (Camera2 QrScannerOverlay), preferring android-36
$AndroidJar = $Android36Jar
if (-not (Test-Path -LiteralPath $AndroidJar) -and (Test-Path $PlatformsRoot)) {
    $LatestPlatform = Get-ChildItem $PlatformsRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if ($LatestPlatform) {
        $CandJar = Join-Path $LatestPlatform.FullName "android.jar"
        if (Test-Path $CandJar) { $AndroidJar = $CandJar }
    }
}

# Locate JDK (JAVA_HOME or portable %LOCALAPPDATA%\Android\jdk-17)
$JavaHome = $env:JAVA_HOME
if (-not $JavaHome -or -not (Test-Path (Join-Path $JavaHome "bin\java.exe"))) {
    $PortableJdk = Join-Path $env:LOCALAPPDATA "Android\jdk-17"
    if (Test-Path $PortableJdk) {
        $JavaHome = (Get-ChildItem $PortableJdk -Directory | Select-Object -First 1).FullName
    }
}
if (-not $JavaHome -or -not (Test-Path (Join-Path $JavaHome "bin\java.exe"))) {
    throw "JDK not found. Set JAVA_HOME or install portable JDK under $env:LOCALAPPDATA\Android\jdk-17."
}
$env:JAVA_HOME = $JavaHome
$env:PATH = "$JavaHome\bin;$env:PATH"

# Ensure consistent Android debug keystore for seamless re-installs
if (-not $Keystore) {
    $AndroidDotDir = Join-Path $env:USERPROFILE ".android"
    New-Item -ItemType Directory -Force -Path $AndroidDotDir | Out-Null
    $Keystore = Join-Path $AndroidDotDir "debug.keystore"
    if (-not (Test-Path $Keystore)) {
        Write-Host "Generating debug keystore at $Keystore..."
        & (Join-Path $JavaHome "bin\keytool.exe") -genkey -v `
            -keystore $Keystore `
            -storepass $KeystorePassword `
            -alias $KeyAlias `
            -keypass $KeystorePassword `
            -keyalg RSA -keysize 2048 -validity 10000 `
            -dname "CN=OwlCommander Debug,O=OwlCommander,C=CN" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "keytool failed with exit code $LASTEXITCODE" }
    }
}

# Stage app-android + native/owl-android-native outside the repository so nsh can
# resolve crates.io and compile a trimmed custom Android libnsh.so with NDK.
Write-Host "[1/5] Staging app-android + owl-android-native into $FullStage..."
if (Test-Path -LiteralPath $FullStage) {
    Remove-Item -LiteralPath $FullStage -Recurse -Force
}
$StageApp = Join-Path $FullStage "app"
New-Item -ItemType Directory -Force -Path $StageApp | Out-Null
& robocopy $AppDir $StageApp /E /XD .nsh node_modules target .git /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy app-android failed (exit $LASTEXITCODE)" }
$global:LASTEXITCODE = 0

# Wire owl-android-native local nshm dependency into staged nsh.json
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

# Prepend owl-android-native static import + globalThis.__owlAndroidNative binding to staged App.tsx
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

Write-Host "[2/5] Packaging custom trimmed Android APK with NDK + owl-android-native..."
$StageOut = Join-Path $FullStage "out"
New-Item -ItemType Directory -Force -Path $StageOut | Out-Null
$NshArgs = @("package", $StageApp, "--target", "android", "-o", $StageOut)
if (-not $IncludeArm32) {
    $NshArgs += @("--abi", "arm64-v8a")
}
if ($NshVerbose) {
    $NshArgs += "-v"
}
$PrevToolchain = $env:RUSTUP_TOOLCHAIN
$env:RUSTUP_TOOLCHAIN = "stable"
Push-Location $StageApp
try {
    & nsh @NshArgs
    if ($LASTEXITCODE -ne 0) { throw "nsh package failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
    if ($PrevToolchain) {
        $env:RUSTUP_TOOLCHAIN = $PrevToolchain
    } else {
        Remove-Item Env:RUSTUP_TOOLCHAIN -ErrorAction SilentlyContinue
    }
}

$StagedApk = Join-Path $StageOut "OwlCommander.apk"
if (-not (Test-Path -LiteralPath $StagedApk)) {
    throw "nsh package did not produce $StagedApk"
}

$BaseApk = Join-Path $OutDir "OwlCommander.apk"
$PatchedApk = Join-Path $OutDir "OwlCommander.patched.apk"
$AlignedApk = Join-Path $OutDir "OwlCommander.aligned.apk"
$Injector = Join-Path $PSScriptRoot "inject_apk_permissions.py"

# Compile Java Camera2 QR scanner overlay helper into classes2.dex
$QrJavaSrc = Join-Path $AppDir "native\owl-android-native\java\com\owlcommander\mobile\QrScannerOverlay.java"
$ExtraDexPath = ""
if ((Test-Path -LiteralPath $QrJavaSrc) -and $AndroidJar -and (Test-Path -LiteralPath $D8)) {
    Write-Host "[2.5/5] Compiling QrScannerOverlay.java into multi-DEX classes2.dex..."
    $DexWork = Join-Path $FullStage "dex-work"
    $ClassesDir = Join-Path $DexWork "classes"
    $DexOutDir = Join-Path $DexWork "dex"
    New-Item -ItemType Directory -Force -Path $ClassesDir, $DexOutDir | Out-Null
    & (Join-Path $JavaHome "bin\javac.exe") --release 11 -encoding UTF-8 -classpath $AndroidJar -d $ClassesDir $QrJavaSrc
    if ($LASTEXITCODE -ne 0) { throw "javac QrScannerOverlay.java failed with exit code $LASTEXITCODE" }
    $ClassFiles = Get-ChildItem $ClassesDir -Recurse -Filter "*.class" | ForEach-Object { $_.FullName }
    & $D8 --min-api 24 --lib $AndroidJar --output $DexOutDir @ClassFiles
    if ($LASTEXITCODE -ne 0) { throw "d8 QrScannerOverlay failed with exit code $LASTEXITCODE" }
    $BuiltDex = Join-Path $DexOutDir "classes.dex"
    if (-not (Test-Path -LiteralPath $BuiltDex)) { throw "d8 did not produce $BuiltDex" }
    $ExtraDexPath = $BuiltDex
}

Write-Host "[3/5] Injecting Android permissions + Camera2 scanner DEX into APK..."
$InjectArgs = @($Injector, $StagedApk, $PatchedApk)
if (-not $IncludeArm32) {
    $InjectArgs += "--strip-arm32"
}
if ($ExtraDexPath) {
    $InjectArgs += @("--extra-dex", $ExtraDexPath)
}
& python @InjectArgs
if ($LASTEXITCODE -ne 0) { throw "inject_apk_permissions.py failed with exit code $LASTEXITCODE" }

Write-Host "[4/5] Running zipalign -f -p 4..."
& $Zipalign -f -p 4 $PatchedApk $AlignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign failed with exit code $LASTEXITCODE" }

Write-Host "[5/5] Signing APK with apksigner (v2 + v3)..."
& $Apksigner sign `
    --ks $Keystore `
    --ks-key-alias $KeyAlias `
    --ks-pass "pass:$KeystorePassword" `
    --key-pass "pass:$KeystorePassword" `
    --out $BaseApk `
    $AlignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed with exit code $LASTEXITCODE" }

Remove-Item $PatchedApk, $AlignedApk -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $OutDir "OwlCommander.apk.idsig") -Force -ErrorAction SilentlyContinue
if (-not $KeepStage) {
    Remove-Item -LiteralPath $FullStage -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ""
Write-Host "=== aapt2 dump permissions ==="
& $Aapt2 dump permissions $BaseApk
if ($LASTEXITCODE -ne 0) { throw "aapt2 dump permissions failed" }

Write-Host ""
Write-Host "=== apksigner verify --verbose ==="
& $Apksigner verify --verbose $BaseApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

$Info = Get-Item $BaseApk
$SizeMiB = [Math]::Round($Info.Length / 1MB, 2)
Write-Host ""
Write-Host "SUCCESS: $($Info.FullName) ($($Info.Length) bytes / $SizeMiB MiB)"
