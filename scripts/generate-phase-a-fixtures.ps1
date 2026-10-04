[CmdletBinding()]
param(
	[string]$OutputRoot = (Join-Path (Split-Path -Parent $PSScriptRoot) "artifacts\\phase-a-fixtures"),
	[int]$FlatFiles = 100000,
	[int]$FlatDirectories = 5000,
	[int]$ImageFixtures = 5000,
	[int]$Seed = 20260918
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
$resolvedOutput = [IO.Path]::GetFullPath($OutputRoot)
$allowedRoot = [IO.Path]::GetFullPath((Join-Path $root "artifacts"))
if (!$resolvedOutput.StartsWith($allowedRoot, [StringComparison]::OrdinalIgnoreCase)) {
	throw "OutputRoot must stay beneath $allowedRoot"
}
if (Test-Path -LiteralPath $resolvedOutput) {
	throw "Refusing to overwrite an existing fixture root: $resolvedOutput"
}

$random = [Random]::new($Seed)
New-Item -ItemType Directory -Force -Path $resolvedOutput | Out-Null
$flat = Join-Path $resolvedOutput "flat-100k"
$images = Join-Path $resolvedOutput "images-5k"
New-Item -ItemType Directory -Force -Path $flat, $images | Out-Null

for ($i = 0; $i -lt $FlatFiles; $i++) {
	$name = "file-{0:D6}-{1:X8}.txt" -f $i, $random.Next()
	[IO.File]::WriteAllBytes((Join-Path $flat $name), [byte[]]::new(0))
}
for ($i = 0; $i -lt $FlatDirectories; $i++) {
	New-Item -ItemType Directory -Path (Join-Path $flat ("folder-{0:D5}" -f $i)) | Out-Null
}

# These fixtures are deliberately valid 1x1 PNGs with deterministic names.
# They exercise grid enumeration/cache cancellation without downloading media.
$png = [Convert]::FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
for ($i = 0; $i -lt $ImageFixtures; $i++) {
	[IO.File]::WriteAllBytes((Join-Path $images ("image-{0:D5}.png" -f $i)), $png)
}

$manifestFiles = Get-ChildItem -LiteralPath $resolvedOutput -Recurse -File | Sort-Object FullName
$manifest = [ordered]@{
	seed = $Seed
	created_utc = [DateTime]::UtcNow.ToString("o")
	flat_files = $FlatFiles
	flat_directories = $FlatDirectories
	image_fixtures = $ImageFixtures
	file_count = $manifestFiles.Count
	bytes = ($manifestFiles | Measure-Object Length -Sum).Sum
	sha256 = @($manifestFiles | ForEach-Object {
		[ordered]@{ path = $_.FullName.Substring($resolvedOutput.Length + 1).Replace('\', '/'); sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
	})
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $resolvedOutput "manifest.json")
Write-Host "Created deterministic phase-A fixtures at $resolvedOutput"
