'use strict';
// What the bridge's background shell runs (see shellAsk): it answers each line it is sent, either
// who is at the computer (an empty line) or a small copy of a picture (thumb, source, target, size,
// least short side; the paths as base64, so any letter in a file name survives the pipe), answered
// with "ok" or "error <why>".
const SHELL_PS = `
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class CwScreen {
  [StructLayout(LayoutKind.Sequential)] public struct LII { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LII p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
'@
Add-Type -AssemblyName System.Drawing
function Text64($t) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($t)) }
$script:wic = $false
# The picture in file $src as a GDI+ image, and its EXIF orientation (1 when it has none). What GDI+
# can't open (WebP) goes through WIC, Windows' imaging component, which has the codecs Windows has.
function Open-Picture($src) {
  $bytes = [IO.File]::ReadAllBytes($src)
  try {
    $i = [System.Drawing.Image]::FromStream((New-Object IO.MemoryStream(, $bytes)), $true, $true)
    $o = 1
    if ($i.PropertyIdList -contains 0x0112) { $o = [int][BitConverter]::ToUInt16($i.GetPropertyItem(0x0112).Value, 0) }
    return @($i, $o)
  } catch {}
  if (-not $script:wic) { Add-Type -AssemblyName PresentationCore, WindowsBase; $script:wic = $true }
  $d = [System.Windows.Media.Imaging.BitmapDecoder]::Create((New-Object IO.MemoryStream(, $bytes)), [System.Windows.Media.Imaging.BitmapCreateOptions]::IgnoreColorProfile, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
  $f = $d.Frames[0]
  $o = 1
  foreach ($q in @('System.Photo.Orientation', '/ifd/{ushort=274}', '/app1/ifd/{ushort=274}')) {
    try { $v = $f.Metadata.GetQuery($q); if ($v) { $o = [int]$v; break } } catch {}
  }
  $e = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  $e.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($f))
  $png = New-Object IO.MemoryStream
  $e.Save($png); $png.Position = 0
  return @([System.Drawing.Image]::FromStream($png), $o)
}
function Thumb($src, $out, $px, $min) {
  $p = Open-Picture $src; $i = $p[0]; $o = $p[1]
  try {
    # Turned the way the camera says is up.
    $turn = @{ 2 = 'RotateNoneFlipX'; 3 = 'Rotate180FlipNone'; 4 = 'Rotate180FlipX'; 5 = 'Rotate90FlipX'; 6 = 'Rotate90FlipNone'; 7 = 'Rotate270FlipX'; 8 = 'Rotate270FlipNone' }[$o]
    if ($turn) { $i.RotateFlip([System.Drawing.RotateFlipType]$turn) }
    $W = [double]$i.Width; $H = [double]$i.Height
    # 1.0, not 1: with an integer first, PowerShell picks Math.Min(int, int) and the scale rounds to 0 (a 1x1 picture).
    $s = [Math]::Min(1.0, $px / [Math]::Max($W, $H))
    # A long thin picture keeps a short side of $min pixels at least; its long side is then cut to $px, about its middle.
    if ([Math]::Min($W, $H) * $s -lt $min) { $s = $min / [Math]::Min($W, $H) }
    $cw = [Math]::Min($W, $px / $s); $ch = [Math]::Min($H, $px / $s)
    # (Names of their own: PowerShell's are case-blind, so $w and $h would be $W and $H, and the cut then starts outside the picture.)
    $tw = [Math]::Max(1, [int][Math]::Round($cw * $s)); $th = [Math]::Max(1, [int][Math]::Round($ch * $s))
    $b = New-Object System.Drawing.Bitmap($tw, $th, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($b)
    $ia = New-Object System.Drawing.Imaging.ImageAttributes
    try {
      # White under what is see-through: a dark drawing on a clear background stays readable.
      $g.Clear([System.Drawing.Color]::White)
      $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'; $g.CompositingQuality = 'HighQuality'
      # The edges are blended with the picture's own pixels, not with the black beyond them.
      $ia.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
      $g.DrawImage($i, (New-Object System.Drawing.Rectangle(0, 0, $tw, $th)), [single](($W - $cw) / 2), [single](($H - $ch) / 2), [single]$cw, [single]$ch, [System.Drawing.GraphicsUnit]::Pixel, $ia)
      $jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
      $q = New-Object System.Drawing.Imaging.EncoderParameters(1)
      $q.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]85)
      $b.Save($out, $jpeg, $q)
    } finally { $ia.Dispose(); $g.Dispose(); $b.Dispose() }
  } finally { $i.Dispose() }
}
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $a = $line.Split([char]9)
  if ($a[0] -eq 'thumb') {
    try { Thumb (Text64 $a[1]) (Text64 $a[2]) ([double]$a[3]) ([double]$a[4]); $r = 'ok' } catch { $r = 'error ' + ($_.Exception.Message -replace '\\s+', ' ') }
  } else {
    $l = New-Object CwScreen+LII; $l.cbSize = 8; [void][CwScreen]::GetLastInputInfo([ref]$l)
    $idle = [uint32]([Environment]::TickCount -band 0xFFFFFFFF) - $l.dwTime
    $fgPid = 0; [void][CwScreen]::GetWindowThreadProcessId([CwScreen]::GetForegroundWindow(), [ref]$fgPid)
    $name = ''; try { $name = (Get-Process -Id $fgPid).ProcessName } catch {}
    $r = "$idle|$name"
  }
  [Console]::Out.WriteLine($r); [Console]::Out.Flush()
}
`;

module.exports = { SHELL_PS };
