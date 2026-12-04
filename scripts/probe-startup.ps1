<#
.SYNOPSIS
  Probes OwlCommander's startup window sequence for a visible unmaximized flash.

.DESCRIPTION
  Launches the packaged exe, polls its top-level `NshWindow`s every -PollMs and
  logs every change of visibility / WS_MAXIMIZE / rect / DWMWA_CLOAKED /
  GWL_STYLE with the time since launch. It then checks:

    * one OwlCommander process and no `owl-bridge.exe` child (in-process bridge);
    * the main window keeps WS_CAPTION, WS_MINIMIZEBOX, WS_MAXIMIZEBOX,
      WS_THICKFRAME (DWM snap / animations);
    * strict no-flash: the FIRST visible, uncloaked NshWindow already has
      WS_MAXIMIZE (PASS_FIRST_VISIBLE_MAXIMIZED).

  It also reports PASS_FIRST_VISIBLE_COVERS_WORKAREA (informational): whether
  that first frame already covers the primary work area, which is what the app
  does to hide NSH 0.8.0's late maximize (see decision 0060).

  Only a stale instance of the SAME exe path is ever stopped, and only with
  -StopExisting. Nothing else is touched. Exits non-zero on any failure.

.EXAMPLE
  .\scripts\probe-startup.ps1 -OutDir .\target\probe -StopExisting
#>
[CmdletBinding()]
param(
    [string]$ExePath = "D:\Programs\OwlCommander\OwlCommander.exe",
    [int]$PollMs = 15,
    [int]$TimeoutMs = 6000,
    [string]$OutDir = "",
    [switch]$KeepRunning,
    [switch]$StopExisting
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = "Stop"

if (-not ("OwlProbe.Native" -as [type])) {
    Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

namespace OwlProbe {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    public static class Native {
        delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder sb, int max);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr hwnd, int index);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMonitorInfoW(IntPtr mon, ref MONITORINFO info);

        [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
        [StructLayout(LayoutKind.Sequential)]
        struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }

        public static List<IntPtr> NshWindows(uint pid) {
            var found = new List<IntPtr>();
            EnumWindows((h, l) => {
                uint owner;
                GetWindowThreadProcessId(h, out owner);
                if (owner != pid) return true;
                var sb = new StringBuilder(256);
                GetClassNameW(h, sb, sb.Capacity);
                if (sb.ToString() == "NshWindow") found.Add(h);
                return true;
            }, IntPtr.Zero);
            return found;
        }

        public static int Cloaked(IntPtr hwnd) {
            int v;
            // DWMWA_CLOAKED = 14
            return DwmGetWindowAttribute(hwnd, 14, out v, 4) == 0 ? v : -1;
        }

        public static RECT PrimaryWorkArea() {
            var p = new POINT();
            // MONITOR_DEFAULTTOPRIMARY = 1
            var mon = MonitorFromPoint(p, 1);
            var info = new MONITORINFO();
            info.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            GetMonitorInfoW(mon, ref info);
            return info.rcWork;
        }

        public static bool Capture(IntPtr hwnd, string path) {
            RECT r;
            if (!GetWindowRect(hwnd, out r)) return false;
            int w = r.Right - r.Left, h = r.Bottom - r.Top;
            if (w <= 0 || h <= 0) return false;
            using (var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb))
            using (var g = Graphics.FromImage(bmp)) {
                IntPtr hdc = g.GetHdc();
                // PW_RENDERFULLCONTENT = 2
                bool ok = PrintWindow(hwnd, hdc, 2);
                g.ReleaseHdc(hdc);
                if (!ok) return false;
                bmp.Save(path, ImageFormat.Png);
            }
            return true;
        }
    }
}
'@
}

$WS_MAXIMIZE = 0x01000000
$WS_CAPTION = 0x00C00000
$WS_THICKFRAME = 0x00040000
$WS_MINIMIZEBOX = 0x00020000
$WS_MAXIMIZEBOX = 0x00010000
$GWL_STYLE = -16

[void][OwlProbe.Native]::SetProcessDPIAware()

$failures = New-Object System.Collections.Generic.List[string]
function Add-Failure([string]$Message) {
    $failures.Add($Message)
    Write-Host "FAIL: $Message"
}

if (-not (Test-Path -LiteralPath $ExePath -PathType Leaf)) {
    Write-Host "FAIL: exe not found: $ExePath"
    exit 2
}
$exeFull = (Resolve-Path -LiteralPath $ExePath).Path
$exeName = [System.IO.Path]::GetFileNameWithoutExtension($exeFull)

# Only instances of exactly this exe are considered; nothing else is touched.
$stale = @(Get-Process -Name $exeName -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and ($_.Path -ieq $exeFull) })
if ($stale.Count -gt 0) {
    if (-not $StopExisting) {
        Write-Host "FAIL: $($stale.Count) instance(s) of $exeFull already running; rerun with -StopExisting"
        exit 3
    }
    foreach ($p in $stale) {
        Write-Host "stopping stale instance pid=$($p.Id)"
        Stop-Process -Id $p.Id -Force
        $p.WaitForExit(5000) | Out-Null
    }
}

if ($OutDir) { New-Item -ItemType Directory -Force -Path $OutDir | Out-Null }

$work = [OwlProbe.Native]::PrimaryWorkArea()
Write-Host ("primary work area {0}x{1}@{2},{3}" -f ($work.Right - $work.Left), ($work.Bottom - $work.Top), $work.Left, $work.Top)

$clock = [System.Diagnostics.Stopwatch]::StartNew()
$proc = Start-Process -FilePath $exeFull -WorkingDirectory (Split-Path -Parent $exeFull) -PassThru
$procId = [uint32]$proc.Id
Write-Host "launched pid=$procId"

$last = @{}
$firstVisible = $null
$mainHwnd = [IntPtr]::Zero
$settleMs = 1500

while ($clock.ElapsedMilliseconds -lt $TimeoutMs) {
    if ($proc.HasExited) { Add-Failure "process exited early (code $($proc.ExitCode))"; break }
    foreach ($h in [OwlProbe.Native]::NshWindows($procId)) {
        $vis = [OwlProbe.Native]::IsWindowVisible($h)
        $style = [OwlProbe.Native]::GetWindowLongW($h, $GWL_STYLE)
        $max = ($style -band $WS_MAXIMIZE) -ne 0
        $cloak = [OwlProbe.Native]::Cloaked($h)
        $r = New-Object OwlProbe.RECT
        [void][OwlProbe.Native]::GetWindowRect($h, [ref]$r)
        $w = $r.Right - $r.Left; $hh = $r.Bottom - $r.Top
        $state = "vis={0} max={1} cloaked={2} rect={3}x{4}@{5},{6} style=0x{7:X8}" -f `
            [int]$vis, [int]$max, $cloak, $w, $hh, $r.Left, $r.Top, $style
        $key = $h.ToInt64()
        if (-not $last.ContainsKey($key) -or $last[$key] -ne $state) {
            $last[$key] = $state
            Write-Host ("t={0}ms hwnd=0x{1:X} {2}" -f $clock.ElapsedMilliseconds, $key, $state)
        }
        if ($null -eq $firstVisible -and $vis -and $cloak -eq 0) {
            $covers = $r.Left -le $work.Left -and $r.Top -le $work.Top -and `
                $r.Right -ge $work.Right -and $r.Bottom -ge $work.Bottom
            $firstVisible = [pscustomobject]@{
                T = $clock.ElapsedMilliseconds; Hwnd = $h; Maximized = $max; Covers = $covers; State = $state
            }
            $mainHwnd = $h
        }
    }
    if ($null -ne $firstVisible -and $clock.ElapsedMilliseconds -ge $firstVisible.T + $settleMs) { break }
    Start-Sleep -Milliseconds $PollMs
}

if ($null -eq $firstVisible) {
    Add-Failure "no visible uncloaked NshWindow within ${TimeoutMs}ms"
    Write-Host "PASS_FIRST_VISIBLE_MAXIMIZED=False"
} else {
    Write-Host ("first visible frame at t={0}ms: {1}" -f $firstVisible.T, $firstVisible.State)
    Write-Host "PASS_FIRST_VISIBLE_MAXIMIZED=$($firstVisible.Maximized)"
    Write-Host "PASS_FIRST_VISIBLE_COVERS_WORKAREA=$($firstVisible.Covers)"
    if (-not $firstVisible.Maximized) { Add-Failure "first visible frame lacks WS_MAXIMIZE" }

    $style = [OwlProbe.Native]::GetWindowLongW($mainHwnd, $GWL_STYLE)
    $required = [ordered]@{
        WS_CAPTION = $WS_CAPTION; WS_MINIMIZEBOX = $WS_MINIMIZEBOX
        WS_MAXIMIZEBOX = $WS_MAXIMIZEBOX; WS_THICKFRAME = $WS_THICKFRAME
    }
    foreach ($name in $required.Keys) {
        $ok = ($style -band $required[$name]) -eq $required[$name]
        Write-Host "STYLE_$name=$ok"
        if (-not $ok) { Add-Failure "main window lacks $name (style=0x$('{0:X8}' -f $style))" }
    }
    if (($style -band $WS_MAXIMIZE) -eq 0) { Add-Failure "main window is not maximized after settling" }

    if ($OutDir -and -not $proc.HasExited) {
        $png = Join-Path $OutDir ("startup-{0:yyyyMMdd-HHmmss}.png" -f (Get-Date))
        if ([OwlProbe.Native]::Capture($mainHwnd, $png)) { Write-Host "captured $png" }
        else { Add-Failure "PrintWindow capture failed" }
    }
}

# Process shape: exactly one instance of this exe, and no owl-bridge.exe child.
$instances = @(Get-Process -Name $exeName -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and ($_.Path -ieq $exeFull) })
Write-Host "PROCESS_COUNT=$($instances.Count)"
if ($instances.Count -ne 1) { Add-Failure "expected 1 $exeName process, found $($instances.Count)" }
$children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$procId")
$bridges = @($children | Where-Object { $_.Name -ieq "owl-bridge.exe" })
Write-Host "CHILD_PROCESSES=$(@($children | ForEach-Object { $_.Name }) -join ',')"
Write-Host "BRIDGE_CHILD_COUNT=$($bridges.Count)"
if ($bridges.Count -ne 0) { Add-Failure "owl-bridge.exe child process present" }

if (-not $KeepRunning -and -not $proc.HasExited) {
    Stop-Process -Id $procId -Force
    $proc.WaitForExit(5000) | Out-Null
}

if ($failures.Count -gt 0) {
    Write-Host "RESULT=FAIL ($($failures.Count) failure(s))"
    exit 1
}
Write-Host "RESULT=PASS"
exit 0
