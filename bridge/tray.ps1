# The Cuff Code bridge's icon in the Windows notification area. The bridge starts it (one per
# bridge process) and it closes itself when that process ends, so the icon shows the bridge is
# running. Double-click opens the setup page; the menu also restarts or stops the bridge.

param([int]$BridgePid, [int]$Port = 8477, [string]$StateDir = '')

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# The setup page opens from a link with a one-time key that the bridge keeps in a file in its own
# folder (only you can read it): a program that merely runs on this computer is not let in.
if (-not $StateDir) { $StateDir = Join-Path $HOME '.cuffcode' }
function Open-Setup {
    $keyFile = Join-Path $StateDir 'setup-key'
    $key = if (Test-Path $keyFile) { (Get-Content $keyFile -Raw).Trim() } else { '' }
    if ($key -notmatch '^[0-9a-f]{20,}$') { $tray.ShowBalloonTip(4000, 'Cuff Code', 'The setup key is missing: restart the bridge.', 'Warning'); return }
    Start-Process "http://localhost:$Port/setup?key=$key"
}
$start = Join-Path $PSScriptRoot 'start.ps1'

# A small round icon in clay orange, with a white watch face.
$bmp = New-Object System.Drawing.Bitmap 32, 32
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(217, 119, 87))), 1, 1, 30, 30)
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 3
$g.DrawEllipse($pen, 8, 8, 16, 16)
$g.DrawLine($pen, 16, 16, 16, 11)
$g.DrawLine($pen, 16, 16, 20, 16)
$g.Dispose()
$icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = $icon
$tray.Text = "Cuff Code bridge - running on port $Port"
$tray.Visible = $true

function Invoke-Start([string]$flag) {
    Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$start`"", $flag -WindowStyle Hidden
}

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('Open settings')
$open.Font = New-Object System.Drawing.Font $open.Font, ([System.Drawing.FontStyle]::Bold)
$open.add_Click({ Open-Setup })
$menu.Items.Add('Open log').add_Click({ Start-Process (Join-Path $StateDir 'bridge.log') }) | Out-Null
$menu.Items.Add('-') | Out-Null
$menu.Items.Add('Restart bridge').add_Click({ Invoke-Start '-Restart' }) | Out-Null
$menu.Items.Add('Stop bridge').add_Click({ Invoke-Start '-Stop' }) | Out-Null
$tray.ContextMenuStrip = $menu
$tray.add_DoubleClick({ Open-Setup })

# Close with the bridge.
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 3000
$timer.add_Tick({
    if (-not (Get-Process -Id $BridgePid -ErrorAction SilentlyContinue)) {
        $timer.Stop()
        $tray.Visible = $false
        $tray.Dispose()
        [System.Windows.Forms.Application]::Exit()
    }
})
$timer.Start()

[System.Windows.Forms.Application]::Run()
