param([int]$TargetPid)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class PW {
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
Add-Type -AssemblyName System.Drawing
$p = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue
$h = $p.MainWindowHandle
$r = New-Object PW+RECT
[PW]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
Write-Output "rect=$w x $ht"
$b = New-Object System.Drawing.Bitmap($w, $ht)
$g = [System.Drawing.Graphics]::FromImage($b)
$dc = $g.GetHdc()
# flag 2 = PW_RENDERFULLCONTENT (captures DWM-composited window incl. non-foreground)
$ok = [PW]::PrintWindow($h, $dc, 2)
$g.ReleaseHdc($dc)
$b.Save("D:\MyWords\VibeCoding\DuckCommander\tools\_shot11.png")
$g.Dispose(); $b.Dispose()
Write-Output "printwindow=$ok"
