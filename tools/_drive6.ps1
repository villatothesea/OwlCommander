param(
    [string]$Keys = "^p",
    [int]$Wait = 1000,
    [string]$Out = "D:\MyWords\VibeCoding\DuckCommander\tools\_shot6.png"
)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W32f {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int s);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$p = Get-Process OwlCommander | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Output "NO WINDOW"; exit 1 }
$h = $p.MainWindowHandle
[W32f]::ShowWindow($h, 9) | Out-Null
[W32f]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 700
$ok = [W32f]::GetForegroundWindow() -eq $h
Write-Output "foreground==target: $ok"
[System.Windows.Forms.SendKeys]::SendWait($Keys)
Start-Sleep -Milliseconds $Wait
$r = New-Object W32f+RECT
[W32f]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
$bmp = New-Object System.Drawing.Bitmap $w, $ht
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $ht))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "shot -> $Out"
