$src = 'D:\MyWords\VibeCoding\DuckCommander\vendor\gpui-component\target\release\OwlCommander.exe'
$dst = 'D:\MyWords\VibeCoding\DuckCommander\dist\search-index-preview\OwlCommander.exe'
Copy-Item $src $dst -Force -ErrorAction Stop
$h1 = (Get-FileHash $src).Hash
$h2 = (Get-FileHash $dst).Hash
Write-Output "match=$($h1 -eq $h2)"
Start-Process $dst
Start-Sleep -Seconds 3
Get-Process OwlCommander | Where-Object { $_.Path -eq $dst } | Select-Object Id, Path
