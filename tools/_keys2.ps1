$w = New-Object -ComObject WScript.Shell
$w.SendKeys("^f")
Start-Sleep -Milliseconds 800
$w.SendKeys("music")
Start-Sleep -Milliseconds 900
& "D:\MyWords\VibeCoding\DuckCommander\tools\_pw.ps1" -TargetPid 90620
Write-Output "=== log tail ==="
Get-Content "$env:TEMP\owl-keys.log" | Select-Object -Last 22
