Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public class WE {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    public static List<string> Result = new List<string>();
}
"@
$null = [WE]::EnumWindows({ param($h,$l)
    $procid = 0
    [WE]::GetWindowThreadProcessId($h, [ref]$procid) | Out-Null
    $pn = (Get-Process -Id $procid -ErrorAction SilentlyContinue).ProcessName
    if ($pn -eq 'OwlCommander') {
        $sb = New-Object System.Text.StringBuilder 256
        [WE]::GetWindowText($h, $sb, 256) | Out-Null
        [WE]::Result.Add("hwnd=$h pid=$procid visible=$([WE]::IsWindowVisible($h)) title='$($sb.ToString())'")
    }
    $true
}, [IntPtr]::Zero)
[WE]::Result | ForEach-Object { Write-Output $_ }
