$ErrorActionPreference = 'SilentlyContinue'
$wshell = New-Object -ComObject WScript.Shell
$p = Get-Process OwlCommander | Select-Object -First 1
if (-not $p) { Write-Output "NO PROC"; exit 1 }
Write-Output "PID=$($p.Id) Title=$($p.MainWindowTitle)"

# Minimize all windows then restore ours so it is guaranteed foreground.
$shell = New-Object -ComObject Shell.Application
$shell.MinimizeAll()
Start-Sleep -Milliseconds 600
$ok = $wshell.AppActivate($p.Id)
Write-Output "activate=$ok"
Start-Sleep -Milliseconds 400

# j should move selection (resolves an action when dispatch works)
$wshell.SendKeys("j")
Start-Sleep -Milliseconds 400

# Ctrl+F should open the rightmost search pane and focus its input
$wshell.SendKeys("^f")
Start-Sleep -Milliseconds 700

# type a query — should live-filter in the pane
$wshell.SendKeys("desk")
Start-Sleep -Milliseconds 900

# screenshot
Add-Type -AssemblyName System.Drawing
$b = New-Object System.Drawing.Bitmap([System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width, [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($b)
$g.CopyFromScreen(0, 0, 0, 0, $b.Size)
$b.Save("D:\MyWords\VibeCoding\DuckCommander\tools\_shot7.png")
$g.Dispose(); $b.Dispose()

Write-Output "=== log ==="
Get-Content "$env:TEMP\owl-keys.log" -ErrorAction SilentlyContinue | Select-Object -Last 30
