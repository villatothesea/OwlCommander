param(
    [string]$Keys = "^f",
    [string]$Type = "",
    [int]$Wait1 = 1500,
    [int]$Wait2 = 2000,
    [string]$Out = "D:\MyWords\VibeCoding\DuckCommander\tools\_shot5.png"
)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W32e {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int s);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern bool SetActiveWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$p = Get-Process OwlCommander | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Output "NO WINDOW"; exit 1 }
$h = $p.MainWindowHandle
# Press+release ALT once: this process then owns foreground rights briefly.
[W32e]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero) | Out-Null
[W32e]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero) | Out-Null
[W32e]::ShowWindow($h, 9) | Out-Null
[W32e]::BringWindowToTop($h) | Out-Null
[W32e]::SetActiveWindow($h) | Out-Null
[W32e]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 800
$fg = [W32e]::GetForegroundWindow()
Write-Output "foreground==target: $($fg -eq $h)  fg=$fg h=$h"
if ($Keys -ne "") { [System.Windows.Forms.SendKeys]::SendWait($Keys) }
Start-Sleep -Milliseconds $Wait1
if ($Type -ne "") {
    [System.Windows.Forms.SendKeys]::SendWait($Type)
    Start-Sleep -Milliseconds $Wait2
}
$r = New-Object W32e+RECT
[W32e]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
if ($w -gt 0 -and $ht -gt 0) {
    $bmp = New-Object System.Drawing.Bitmap $w, $ht
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $ht))
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Output "shot -> $Out"
} else { Write-Output "bad rect $w x $ht (minimized?)" }
