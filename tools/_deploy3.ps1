$src = 'D:\MyWords\VibeCoding\DuckCommander\vendor\gpui-component\target\release\OwlCommander.exe'
$dst = 'D:\MyWords\VibeCoding\DuckCommander\dist\search-index-preview\OwlCommander.exe'
Get-Process OwlCommander -ErrorAction SilentlyContinue | ForEach-Object {
    try { $_.Kill(); Write-Output "killed $($_.Id)" } catch { Write-Output "kill failed $($_.Id): $($_.Exception.Message)" }
}
Start-Sleep -Seconds 2
try {
    Copy-Item $src $dst -Force -ErrorAction Stop
    $h1 = (Get-FileHash $src).Hash
    $h2 = (Get-FileHash $dst).Hash
    Write-Output "match=$($h1 -eq $h2)"
} catch {
    Write-Output "copy failed: $($_.Exception.Message)"
}
