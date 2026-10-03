Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WI {
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$p = Get-Process OwlCommander | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Output "NO WINDOW"; exit 1 }
$h = $p.MainWindowHandle
$r = New-Object WI+RECT
[WI]::GetWindowRect($h, [ref]$r) | Out-Null
Write-Output "hwnd=$h rect=($($r.Left),$($r.Top))-($($r.Right),$($r.Bottom)) size=$($r.Right-$r.Left)x$($r.Bottom-$r.Top)"
Write-Output "visible=$([WI]::IsWindowVisible($h)) minimized=$([WI]::IsIconic($h)) foreground_eq=$([WI]::GetForegroundWindow() -eq $h)"
$vdis = New-Object System.Drawing.Rectangle 0,0,0,0
Add-Type -AssemblyName System.Windows.Forms
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
Write-Output "virtual screen: $($vs.X),$($vs.Y) $($vs.Width)x$($vs.Height)"
