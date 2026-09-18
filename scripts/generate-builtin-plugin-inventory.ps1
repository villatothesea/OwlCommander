[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$plugins = Join-Path $root "vendor\\yazi\\yazi-plugin\\preset\\plugins"
$output = Join-Path $root "docs\\compatibility\\builtin-plugin-inventory.md"
if (!(Test-Path -LiteralPath $plugins)) { throw "Frozen Yazi plugins are missing: $plugins" }

$rows = Get-ChildItem -LiteralPath $plugins -Filter *.lua | Sort-Object Name | ForEach-Object {
	$name = $_.BaseName
	$body = Get-Content -Raw -LiteralPath $_.FullName
	$class = if ($body -match 'ya\.render|ui\.') { 'tui-fallback review' } else { 'functional review' }
	"| ``$name`` | ``$class`` | pending Lua contract | pending Windows review |"
}

@(
	"# Built-in frozen plugin inventory"
	""
	"Generated from ``vendor/yazi/yazi-plugin/preset/plugins`` at the locked commit."
	"Classification is intentionally conservative: every row remains pending until runtime contract tests complete."
	""
	"| Plugin | Provisional class | Automated test | Manual test |"
	"|---|---|---|---|"
	$rows
) | Set-Content -Encoding utf8 $output
Write-Host "Generated $output"
