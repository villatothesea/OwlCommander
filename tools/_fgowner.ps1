Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Fgw {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
    [DllImport("user32.dll")] public static extern int GetWindowTextW(IntPtr h, System.Text.StringBuilder s, int n);
}
"@
$h = [Fgw]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 512
[Fgw]::GetWindowTextW($h, $sb, 512) | Out-Null
$procId = 0
[Fgw]::GetWindowThreadProcessId($h, [ref]$procId) | Out-Null
try {
    $pr = Get-Process -Id $procId -ErrorAction Stop
    Write-Output "foreground hwnd=$h pid=$procId name=$($pr.ProcessName) title=$($sb.ToString())"
} catch {
    Write-Output "foreground hwnd=$h pid=$procId (process gone) title=$($sb.ToString())"
}
