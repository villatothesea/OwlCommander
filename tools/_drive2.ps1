param(
    [string]$Out = "D:\MyWords\VibeCoding\DuckCommander\tools\_shot2.png"
)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W32b {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int s);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
    public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$p = Get-Process OwlCommander | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Output "NO WINDOW"; exit 1 }
$h = $p.MainWindowHandle
[W32b]::ShowWindow($h, 9) | Out-Null
[W32b]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 500
$r = New-Object W32b+RECT
[W32b]::GetWindowRect($h, [ref]$r) | Out-Null
# click into the left file pane (middle-left area)
$cx = $r.Left + 400; $cy = $r.Top + 300
[W32b]::SetCursorPos($cx, $cy) | Out-Null
[W32b]::mouse_event(0x02, 0, 0, 0, [IntPtr]::Zero)  # LEFTDOWN
[W32b]::mouse_event(0x04, 0, 0, 0, [IntPtr]::Zero)  # LEFTUP
Start-Sleep -Milliseconds 400
# j - should move selection down if keys work
[System.Windows.Forms.SendKeys]::SendWait("j")
Start-Sleep -Milliseconds 300
# ctrl+f
[System.Windows.Forms.SendKeys]::SendWait("^f")
Start-Sleep -Milliseconds 1200
# type a query
[System.Windows.Forms.SendKeys]::SendWait("desktop")
Start-Sleep -Milliseconds 2000
$w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
$bmp = New-Object System.Drawing.Bitmap $w, $ht
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $ht))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "done"
