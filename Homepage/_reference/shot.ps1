param([string]$Out="C:\Users\tx_vi\AppData\Local\Temp\owl-shot.png",[string]$Proc="OwlCommander")
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$p = Get-Process $Proc -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowHandle -ne 0} | Select-Object -First 1
if(-not $p){ Write-Output "NO_PROC"; exit 1 }
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int c);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int t,bool repaint);
  public struct RECT{public int Left,Top,Right,Bottom;}
}
"@
$h = $p.MainWindowHandle
[W]::ShowWindow($h,9) | Out-Null
[W]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 900
$r = New-Object W+RECT
[W]::GetWindowRect($h,[ref]$r) | Out-Null
$w = $r.Right-$r.Left; $ht = $r.Bottom-$r.Top
Write-Output "RECT $($r.Left),$($r.Top) ${w}x${ht}"
$bmp = New-Object System.Drawing.Bitmap($w,$ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left,$r.Top,0,0,$bmp.Size)
$bmp.Save($Out,[System.Drawing.Imaging.ImageFormat]::Png)
Write-Output "SAVED $Out"
