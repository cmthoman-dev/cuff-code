# An optional shortcut for when the phone and watch are already on adb: installs the two apps and
# points the watch at the bridge, so the address and token are never typed. Pairing does not need
# adb: scan the pairing code on the bridge's setup page with the phone app instead (docs/SETUP.md).
# Run it after building (gradlew assembleRelease) with the phone and watch connected to adb
# (USB or wireless debugging; `adb devices` must list them).
#
#   .\bridge\pair.ps1                      installs both apps and pairs the watch
#   .\bridge\pair.ps1 -Url https://10.0.0.5:8477  uses this bridge address instead of the guessed one
#                                          (https only; any route that passes https through to the bridge)
#   .\bridge\pair.ps1 -PairOnly            only sends the pairing link to the watch
#
# The watch gets the same pairing link the setup page shows (cuffcode://pair?url=...&token=...&pin=...),
# which it parses as the phone app does: nothing else sets its bridge. The token is read from
# %USERPROFILE%\.cuffcode\token (the bridge writes it on its first start; the
# folder and the port follow CUFF_STATE_DIR and CUFF_PORT, as for the bridge), and the pin of the
# bridge's https key from tls-cert.pem there (by bridge\tls-cert.js, with Node)
# and is not printed or logged here. It is in an argument of the last adb command, though, so a program
# that lists processes can read it while that runs, and a PowerShell transcript or command log
# (if you have one on) would record it: see docs/SETUP.md, "Pair with adb instead".

param([string]$Url = '', [string]$Watch = '', [string]$Phone = '', [switch]$PairOnly)
$ErrorActionPreference = 'Stop'

$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and $env:ANDROID_HOME) { $adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe' }
if (-not $adb -or -not (Test-Path $adb)) { throw 'adb not found: add the Android platform-tools folder to PATH or set ANDROID_HOME.' }

# The bridge's folder and port, as the bridge itself finds them: CUFF_STATE_DIR, then CUFF_PORT
# in the environment or in config.json there (default 8477).
$state = if ($env:CUFF_STATE_DIR) { $env:CUFF_STATE_DIR } else { Join-Path $HOME '.cuffcode' }
$port = 8477
$configFile = Join-Path $state 'config.json'
if (Test-Path $configFile) {
    try { $config = Get-Content $configFile -Raw | ConvertFrom-Json; if ($config.CUFF_PORT) { $port = [int]$config.CUFF_PORT } } catch { }
}
if ($env:CUFF_PORT) { $port = [int]$env:CUFF_PORT }
$tokenFile = Join-Path $state 'token'
if (-not (Test-Path $tokenFile)) { throw "No token yet: start the bridge once first (.\bridge\start.ps1)." }
$token = (Get-Content $tokenFile -Raw).Trim()

# Which device is which: the watch reports the "watch" characteristic.
$devices = & $adb devices | Select-Object -Skip 1 | Where-Object { $_ -match '\tdevice$' } | ForEach-Object { ($_ -split "\t")[0] }
foreach ($d in $devices) {
    $kind = (& $adb -s $d shell getprop ro.build.characteristics) -join ''
    if ($kind -match 'watch') { if (-not $Watch) { $Watch = $d } } elseif (-not $Phone) { $Phone = $d }
}
if ($Url -and $Url -notmatch '^https://[^\s/?#]+/?$') { throw "The watch reaches the bridge over https only: pass -Url https://<address>:$port" }
if (-not $Watch) { throw 'No watch found in "adb devices". On the watch: Developer options > Wireless debugging, then adb pair / adb connect.' }

if (-not $Url) {
    # The address of this computer on the home network: the adapter that has the default route.
    $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1
    $ip = if ($route) { (Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 | Select-Object -First 1).IPAddress } else { $null }
    if (-not $ip) { throw "Could not tell this computer's address: pass -Url https://<address>:$port" }
    $Url = "https://${ip}:$port"
}

# The pin of the bridge's https key, whatever the address: the watch accepts that key and no other.
# Node works it out, as the bridge does.
$pin = ''
$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
$nodeNoted = Join-Path $state 'node-path'
if (-not $nodeExe -and (Test-Path $nodeNoted)) { $nodeExe = (Get-Content $nodeNoted -Raw).Trim() }
if ($nodeExe) { $pin = ((& $nodeExe (Join-Path $PSScriptRoot 'tls-cert.js') --pin $state) -join '').Trim() }
if (-not $pin) { throw "No pin for the bridge's https key: start the bridge once (it makes the key), and make sure Node is installed." }

$root = Split-Path $PSScriptRoot -Parent
if (-not $PairOnly) {
    $watchApk = Join-Path $root 'app\build\outputs\apk\release\app-release.apk'
    $phoneApk = Join-Path $root 'mobile\build\outputs\apk\release\mobile-release.apk'
    if (-not (Test-Path $watchApk)) { throw "Build first: .\gradlew.bat assembleRelease ($watchApk is missing)." }
    if ($Phone) {
        "Installing the relay on the phone ($Phone)..."
        & $adb -s $Phone install -r $phoneApk
        & $adb -s $Phone shell am start -n dev.cuffcode/.PhoneActivity | Out-Null
    } else {
        'No phone found in "adb devices": skipping the relay app. Install mobile-release.apk on the phone yourself.'
    }
    "Installing the app on the watch ($Watch)..."
    & $adb -s $Watch install -r $watchApk
    & $adb -s $Watch shell cmd package compile -m speed -f dev.cuffcode | Out-Null
}
# The pairing link, as the setup page makes it. adb hands the command to the watch's shell, so the
# link is in single quotes there (it has & in it).
$link = 'cuffcode://pair?url=' + [Uri]::EscapeDataString($Url.TrimEnd('/')) + '&token=' + [Uri]::EscapeDataString($token) + '&pin=' + [Uri]::EscapeDataString($pin)
& $adb -s $Watch shell am start -n dev.cuffcode/.MainActivity --es link "'$link'" | Out-Null
"Look at the watch: it asks to pair with $Url and shows the start of the key's pin ($($pin.Substring(0, 12))...). Tap Pair if that is your bridge."
