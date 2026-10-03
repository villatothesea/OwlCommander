param([int]$TargetPid)
# PostMessage keystrokes straight into the window queue — no foreground needed.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class PK {
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint map);
}
"@
$p = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue
if (-not $p) { Write-Output "NO PROC"; exit 1 }
$h = $p.MainWindowHandle
$WM_KEYDOWN = 0x0100; $WM_KEYUP = 0x0101; $WM_SYSKEYDOWN = 0x0104
$VK_CONTROL = 0x11; $VK_F = 0x46

function PostKey($vk) {
    $sc = [PK]::MapVirtualKey($vk, 0)
    $lpDown = [IntPtr](1 -bor ($sc -shl 16))
    $lpUp   = [IntPtr](1 -bor ($sc -shl 16) -bor 0x40000000 -bor 0x80000000)
    [PK]::PostMessage($h, $WM_KEYDOWN, [IntPtr]$vk, $lpDown) | Out-Null
    [PK]::PostMessage($h, $WM_KEYUP, [IntPtr]$vk, $lpUp) | Out-Null
}

# Ctrl+F: ctrl down, f down, f up, ctrl up
$scC = [PK]::MapVirtualKey($VK_CONTROL, 0)
[PK]::PostMessage($h, $WM_KEYDOWN, [IntPtr]$VK_CONTROL, [IntPtr](1 -bor ($scC -shl 16))) | Out-Null
Start-Sleep -Milliseconds 60
PostKey $VK_F
Start-Sleep -Milliseconds 60
[PK]::PostMessage($h, $WM_KEYUP, [IntPtr]$VK_CONTROL, [IntPtr](1 -bor ($scC -shl 16) -bor 0x40000000 -bor 0x80000000)) | Out-Null
Start-Sleep -Milliseconds 800

# type "t" to see if input accepted
PostKey 0x54
Start-Sleep -Milliseconds 500
Write-Output "posted"
