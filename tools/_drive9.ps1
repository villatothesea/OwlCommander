param([int]$TargetPid)
# Force foreground AND send keys in one process — no gap for focus theft.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class FG2 {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
}
"@
$p = Get-Process -Id $TargetPid
$h = $p.MainWindowHandle
if ([FG2]::IsIconic($h)) { [FG2]::ShowWindow($h, 9) | Out-Null }
$fgTid = 0; [FG2]::GetWindowThreadProcessId([FG2]::GetForegroundWindow(), [ref]$fgTid) | Out-Null
$myTid = [FG2]::GetCurrentThreadId()
$tgtTid = 0; [FG2]::GetWindowThreadProcessId($h, [ref]$tgtTid) | Out-Null
[FG2]::AttachThreadInput($myTid, $fgTid, $true) | Out-Null
[FG2]::AttachThreadInput($myTid, $tgtTid, $true) | Out-Null
[FG2]::BringWindowToTop($h) | Out-Null
[FG2]::SetForegroundWindow($h) | Out-Null
[FG2]::AttachThreadInput($myTid, $fgTid, $false) | Out-Null
[FG2]::AttachThreadInput($myTid, $tgtTid, $false) | Out-Null
Write-Output ("fg_now=" + [FG2]::GetForegroundWindow())

# Immediately send keys while attached threads make us "foreground-eligible"
$w = New-Object -ComObject WScript.Shell
$w.SendKeys("^f")
Start-Sleep -Milliseconds 800
Write-Output ("fg_after_f=" + [FG2]::GetForegroundWindow())
$w.SendKeys("music")
Start-Sleep -Milliseconds 1200
Write-Output ("fg_end=" + [FG2]::GetForegroundWindow())
