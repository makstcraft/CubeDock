# Resize the CubeDock dev window (a process this test started) to exact outer size. Usage: winsize.ps1 W H
param([int]$W, [int]$H)
Add-Type @"
using System; using System.Runtime.InteropServices;
public class U { [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); }
"@
$p = Get-Process cubedock, CubeDock -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
[U]::ShowWindow($p.MainWindowHandle, 4) | Out-Null  # SW_SHOWNOACTIVATE: un-maximise without taking focus
Start-Sleep -Milliseconds 300
[U]::SetWindowPos($p.MainWindowHandle, [IntPtr]::Zero, 40, 20, $W, $H, 0x0014) | Out-Null  # NOZORDER|NOACTIVATE
