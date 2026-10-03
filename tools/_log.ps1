$p = Join-Path $env:TEMP 'owl-keys.log'
if (Test-Path $p) { Get-Content $p -Tail 60 } else { Write-Output "no log at $p" }
