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

$readme = @"
OwlCommander $version — Windows x64 便携版

内容
  OwlCommander.exe   主程序（Geist Mono 已内嵌）

搜索
  fd / rg 已内嵌在 exe 中；首次搜索时会解压到
  %APPDATA%\OwlCommander\runtime\search-tools\（无需手动放置 tools\）。

配置（portable.flag 已包含，数据在安装目录内）
  Data\app-settings.json、Data\session.json 等
  删除整个文件夹即可清除配置；勿只删 exe。

若单独运行无 portable.flag 的 exe，仍使用
  %APPDATA%\OwlCommander\（仅删 exe 不会自动清理，需手动删该文件夹）。

更新检查
  设置 → 关于 → 检查更新
  测试本地 mock：先运行 scripts\serve-update-mock.ps1，再设置环境变量
  OWL_UPDATE_API_URL=http://127.0.0.1:8765/repos/owl/OwlCommander/releases/latest
"@
Set-Content -LiteralPath (Join-Path $stage "README.txt") -Value $readme -Encoding UTF8

if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Compress-Archive -LiteralPath (Join-Path $stage "*") -DestinationPath $zip -Force

Write-Host "Portable folder: $stage"
Write-Host "Zip: $zip"
