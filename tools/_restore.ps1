robocopy "E:\Music\node_modules" "D:\MyWords\VibeCoding\mimi-arena\node_modules" /MOVE /E /NFL /NDL /NJH /R:2 /W:1
Write-Output "exit=$LASTEXITCODE"
Write-Output "=== after ==="
Test-Path 'E:\Music\node_modules'
$rest = Get-ChildItem 'E:\Music\node_modules' -Recurse -Force -ErrorAction SilentlyContinue
Write-Output "remaining at E: $($rest.Count) items"
Write-Output "src .bin exists: $(Test-Path 'D:\MyWords\VibeCoding\mimi-arena\node_modules\.bin')"
Write-Output "src .package-lock.json exists: $(Test-Path 'D:\MyWords\VibeCoding\mimi-arena\node_modules\.package-lock.json')"
