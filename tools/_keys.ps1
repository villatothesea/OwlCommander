$w = New-Object -ComObject WScript.Shell
$w.SendKeys("{ENTER}")
Start-Sleep -Milliseconds 400
$w.SendKeys("{DOWN}")
Start-Sleep -Milliseconds 200
$w.SendKeys("{UP}")
Start-Sleep -Milliseconds 300
$w.SendKeys("^f")
Start-Sleep -Milliseconds 500
$w.SendKeys("ab")
Start-Sleep -Milliseconds 400
$w.SendKeys("{BACKSPACE}{BACKSPACE}")
Start-Sleep -Milliseconds 400
Get-Content "$env:TEMP\owl-keys.log" | Select-Object -Last 44
