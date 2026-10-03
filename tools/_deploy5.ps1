$src = 'D:\MyWords\VibeCoding\DuckCommander\vendor\gpui-component\target\release\OwlCommander.exe'
$dst = 'D:\MyWords\VibeCoding\DuckCommander\dist\search-index-preview\OwlCommander.exe'
Get-Process OwlCommander -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
    try { $_.Kill(); Write-Output "killed gui $($_.Id)" } catch {}
}
Start-Sleep -Seconds 2
try {
    Copy-Item $src $dst -Force -ErrorAction Stop
    Write-Output "match=$((Get-FileHash $src).Hash -eq (Get-FileHash $dst).Hash)"
    Start-Process $dst
    Start-Sleep -Seconds 3
    Get-Process OwlCommander* -ErrorAction SilentlyContinue | Select-Object Id, ProcessName, MainWindowHandle
} catch {
    Write-Output "copy failed: $($_.Exception.Message)"
}
