param([int]$TargetPid)
& "D:\MyWords\VibeCoding\DuckCommander\tools\_fg.ps1" -Pid2 $TargetPid
Start-Sleep -Milliseconds 500
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
$b = New-Object System.Drawing.Bitmap([System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width, [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($b)
$g.CopyFromScreen(0, 0, 0, 0, $b.Size)
$b.Save("D:\MyWords\VibeCoding\DuckCommander\tools\_shot10.png")
$g.Dispose(); $b.Dispose()
Write-Output "saved"
