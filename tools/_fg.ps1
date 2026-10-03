param([int]$Pid2)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class FG {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$p = Get-Process -Id $Pid2 -ErrorAction SilentlyContinue
if (-not $p -or $p.MainWindowHandle -eq 0) { Write-Output "NO WINDOW"; exit 1 }
$h = $p.MainWindowHandle
if ([FG]::IsIconic($h)) { [FG]::ShowWindow($h, 9) | Out-Null; Start-Sleep -Milliseconds 300 }
$fgHwnd = [FG]::GetForegroundWindow()
$fgTid = 0; [FG]::GetWindowThreadProcessId($fgHwnd, [ref]$fgTid) | Out-Null
$myTid = [FG]::GetCurrentThreadId()
$tgtTid = 0; [FG]::GetWindowThreadProcessId($h, [ref]$tgtTid) | Out-Null
[FG]::AttachThreadInput($myTid, $fgTid, $true) | Out-Null
[FG]::AttachThreadInput($myTid, $tgtTid, $true) | Out-Null
[FG]::BringWindowToTop($h) | Out-Null
[FG]::SetForegroundWindow($h) | Out-Null
[FG]::AttachThreadInput($myTid, $fgTid, $false) | Out-Null
[FG]::AttachThreadInput($myTid, $tgtTid, $false) | Out-Null
Start-Sleep -Milliseconds 300
$r = New-Object FG+RECT
[FG]::GetWindowRect($h, [ref]$r) | Out-Null
$now = [FG]::GetForegroundWindow()
Write-Output ("hwnd={0} fg={1} rect={2},{3}-{4},{5} title={6}" -f $h, $now, $r.Left, $r.Top, $r.Right, $r.Bottom, $p.MainWindowTitle)
