$ErrorActionPreference = 'SilentlyContinue'
$wshell = New-Object -ComObject WScript.Shell
$p = Get-Process OwlCommander | Select-Object -First 1
if (-not $p) { Write-Output "NO PROC"; exit 1 }

$null = $wshell.AppActivate($p.Id)
Start-Sleep -Milliseconds 500

# Enter should blur the INPUT back onto the pane root (not kill focus)
$wshell.SendKeys("{ENTER}")
Start-Sleep -Milliseconds 500

# arrows should now resolve as row navigation again
$wshell.SendKeys("{DOWN}")
Start-Sleep -Milliseconds 300
$wshell.SendKeys("{UP}")
Start-Sleep -Milliseconds 300

# Ctrl+F again -> reuse pane, fresh empty query, input refocused
$wshell.SendKeys("^f")
Start-Sleep -Milliseconds 600

# type then delete to empty (incl. last char — the old bug)
$wshell.SendKeys("ab")
Start-Sleep -Milliseconds 500
$wshell.SendKeys("{BACKSPACE}{BACKSPACE}")
Start-Sleep -Milliseconds 500

# screenshot the app window itself (use PrintWindow-safe approach: foreground capture)
$null = $wshell.AppActivate($p.Id)
Start-Sleep -Milliseconds 400
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
$b = New-Object System.Drawing.Bitmap([System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width, [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($b)
$g.CopyFromScreen(0, 0, 0, 0, $b.Size)
$b.Save("D:\MyWords\VibeCoding\DuckCommander\tools\_shot8.png")
$g.Dispose(); $b.Dispose()

Write-Output "=== log tail ==="
Get-Content "$env:TEMP\owl-keys.log" | Select-Object -Last 40
