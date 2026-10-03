param(
    [string]$Out = "D:\MyWords\VibeCoding\DuckCommander\tools\_shot3.png"
)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W32c {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int s);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr ins, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$p = Get-Process OwlCommander | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Output "NO WINDOW"; exit 1 }
$h = $p.MainWindowHandle
[W32c]::ShowWindow($h, 9) | Out-Null
# force foreground via AttachThreadInput (SetForegroundWindow can be denied)
$tid = 0; [W32c]::GetWindowThreadProcessId([W32c]::GetForegroundWindow(), [ref]$tid) | Out-Null
$my = [W32c]::GetCurrentThreadId()
[W32c]::AttachThreadInput($my, $tid, $true) | Out-Null
[W32c]::SetWindowPos($h, [IntPtr]::Zero, 0,0,0,0, 0x0013) | Out-Null   # NOMOVE|NOSIZE|NOACTIVATE + topmost-bringup
[W32c]::SetForegroundWindow($h) | Out-Null
[W32c]::AttachThreadInput($my, $tid, $false) | Out-Null
Start-Sleep -Milliseconds 600
$fg = [W32c]::GetForegroundWindow()
Write-Output "foreground==target: $($fg -eq $h)"
$r = New-Object W32c+RECT
[W32c]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
$bmp = New-Object System.Drawing.Bitmap $w, $ht
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $ht))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "shot -> $Out"
