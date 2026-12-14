# Starts the Cuff Code bridge in the background if it isn't already running.
# Safe to run any number of times: the Claude plugin in this repository runs it whenever a Claude
# session starts, and you can run it yourself or from a logon task.
#
# Settings come from %USERPROFILE%\.cuffcode\config.json (see docs/BRIDGE.md), for example
#   { "CUFF_HOST": "0.0.0.0", "node": "C:\\path\\to\\node.exe" }
# Output goes to %USERPROFILE%\.cuffcode\bridge.log (the access token is not written there).
#
#   -Stop     stops the running bridge instead. Like start.js --stop it ends only the process the bridge
#             noted in bridge.pid, and only while that process is what listens on the port: another
#             program on the port is left alone and the script says so
#   -Restart  stops it, then starts it again (after an update); it does not start a second one when the
#             stop was refused
#   -Setup    opens the setup page in your browser (the link holds a one-time key the bridge keeps in
#             %USERPROFILE%\.cuffcode\setup-key; the tray icon opens the page the same way)
#   -Update   an alias of node bridge\bridge.js --update: downloads the newest release's bridge bundle, checks
#             the signature of its SHA256SUMS and the bundle's SHA-256, unpacks it next to the older ones,
#             switches to it and restarts the bridge. With it, -Check only
#             says what is installed and what is newest, -Version 2.1.0 picks a release, and -Rollback goes
#             back to the version before the last update. -Rollback and -Check also work alone.
#             -Update -Pre takes the newest pre-release (a release candidate) too.
#             A git checkout is updated with git instead, and this says so; -SwitchToReleases moves it
#             over to releases (bridge.js --update --switch-to-releases; docs/BRIDGE.md).
#   -Here     start this copy even from a git worktree (CUFF_HERE=1 does the same). Run from a
#             linked worktree (.claude\worktrees\<name>), the bridge starts from the main checkout
#             instead, because the speech servers' setup folders only exist there.

param([switch]$Stop, [switch]$Restart, [switch]$Setup, [switch]$Here, [switch]$Update, [switch]$Rollback, [switch]$Check, [switch]$SwitchToReleases, [switch]$Pre, [string]$Version = '')

# CUFF_STATE_DIR moves the bridge's folder (as it does for the bridge itself and start.js).
$state = if ($env:CUFF_STATE_DIR) { $env:CUFF_STATE_DIR } else { Join-Path $HOME '.cuffcode' }
New-Item -ItemType Directory -Force $state | Out-Null
$log = Join-Path $state 'bridge.log'

$config = $null
$configFile = Join-Path $state 'config.json'
if (Test-Path $configFile) {
    try { $config = Get-Content $configFile -Raw | ConvertFrom-Json } catch { "$(Get-Date -Format s) config.json is not valid JSON: $_" | Add-Content $log }
}
$port = 8477
if ($config -and $config.CUFF_PORT) { $port = [int]$config.CUFF_PORT }
if ($env:CUFF_PORT) { $port = [int]$env:CUFF_PORT }

function Get-BridgeProcessId {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { $conn.OwningProcess } else { $null }
}

if ($Update -or $Rollback -or $Check -or $SwitchToReleases) {
    # The updater is node's (update.js, next to this script): the same command on every system.
    $updateNode = $null
    if ($config -and $config.node) { $updateNode = $config.node }
    if (-not $updateNode) { $found = Get-Command node -ErrorAction SilentlyContinue; if ($found) { $updateNode = $found.Source } }
    if (-not $updateNode -or -not (Test-Path $updateNode)) { "Node.js not found. Install it, or set ""node"" in $configFile."; exit 1 }
    $updateArgs = @()
    if ($Rollback) { $updateArgs += '--rollback' }
    if ($Check) { $updateArgs += '--check' }
    if ($SwitchToReleases) { $updateArgs += '--switch-to-releases' }
    if ($Pre) { $updateArgs += '--pre' }
    if ($Version) { $updateArgs += '--version'; $updateArgs += $Version }
    & $updateNode (Join-Path $PSScriptRoot 'update.js') @updateArgs
    exit $LASTEXITCODE
}

if ($Setup) {
    $keyFile = Join-Path $state 'setup-key'
    $key = if (Test-Path $keyFile) { (Get-Content $keyFile -Raw).Trim() } else { '' }
    if ($key -notmatch '^[0-9a-f]{20,}$') { "No setup key in ${state}: is the bridge running? Start it first (.\bridge\start.ps1)."; exit 0 }
    Start-Process "http://localhost:$port/setup?key=$key"
    "Opening the setup page in your browser."
    exit 0
}

# The same rule as start.js --stop: end only the process the bridge itself noted in bridge.pid, and only
# while that process is what listens on the port. Another program on the port (or a number left behind
# by a bridge that crashed and whose number another program has since been given) is never ended.
function Stop-Bridge([int]$listener) {
    $pidFile = Join-Path $state 'bridge.pid'
    $noted = 0
    if (Test-Path -LiteralPath $pidFile) { [void][int]::TryParse(((Get-Content -LiteralPath $pidFile -TotalCount 1) -join '').Trim(), [ref]$noted) }
    if ($noted -le 0) {
        Write-Host "Something is listening on port $port (process $listener), but the bridge did not leave its process number ($pidFile): stop it yourself."
        return $false
    }
    if ($noted -ne $listener) {
        Write-Host "Port $port is held by process $listener, but $pidFile names process ${noted}: that is not the bridge, so it is left alone. Stop it yourself."
        return $false
    }
    Stop-Process -Id $listener -Force -Confirm:$false -ErrorAction SilentlyContinue
    for ($i = 0; $i -lt 32 -and (Get-BridgeProcessId); $i++) { Start-Sleep -Milliseconds 250 }
    if (Get-BridgeProcessId) {
        Write-Host "Process $listener is still listening on port $port."
        return $false
    }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    Write-Host "Stopped the bridge (process $listener)."
    return $true
}

$node = $null
if ($config -and $config.node) { $node = $config.node }
if (-not $node) {
    $found = Get-Command node -ErrorAction SilentlyContinue
    if ($found) { $node = $found.Source }
}
$haveNode = $node -and (Test-Path $node)
# The optional MCP server (docs/MCP.md): started and stopped with the bridge, by start.js, only when config.json sets
# CUFF_MCP_URL (start.js does nothing otherwise).
$mcpWanted = $haveNode -and (($config -and $config.CUFF_MCP_URL) -or $env:CUFF_MCP_URL)

$running = Get-BridgeProcessId
if ($Stop -or $Restart) {
    if ($mcpWanted) { & $node (Join-Path $PSScriptRoot 'start.js') --mcp-stop }
    if ($running) {
        $stopped = Stop-Bridge $running
        if (-not $stopped) { exit 0 }
    } else {
        "The bridge was not running."
    }
    if ($Stop) { exit 0 }
    $running = $null
}
if ($running -and -not $mcpWanted) { exit 0 }

if (-not $haveNode) {
    "$(Get-Date -Format s) Node.js not found: install it, or set ""node"" in $configFile" | Add-Content $log
    "Node.js not found. Install it, or set ""node"" in $configFile."
    exit 0
}

$bridge = Join-Path $PSScriptRoot 'bridge.js'
# A linked git worktree has a ".git" file ("gitdir: <main>/.git/worktrees/<name>") instead of a folder;
# that folder's "commondir" file points back to the main ".git" (same logic as main-checkout.js).
if (-not $Here -and $env:CUFF_HERE -notmatch '^(1|true|yes)$') {
    try {
        $root = Split-Path $PSScriptRoot -Parent
        $dotGit = Join-Path $root '.git'
        if (Test-Path -LiteralPath $dotGit -PathType Leaf) {
            $line = Get-Content -LiteralPath $dotGit | Where-Object { $_ -match '^gitdir:\s*(.+?)\s*$' } | Select-Object -First 1
            if ($line -match '^gitdir:\s*(.+?)\s*$') {
                $gitDir = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $Matches[1]))
                $common = [IO.Path]::GetFullPath([IO.Path]::Combine($gitDir, (Get-Content -LiteralPath (Join-Path $gitDir 'commondir') -TotalCount 1).Trim()))
                $main = Split-Path $common -Parent
                $candidate = Join-Path $main 'bridge\bridge.js'
                if ((Split-Path $common -Leaf) -eq '.git' -and (Test-Path -LiteralPath $candidate)) {
                    $bridge = $candidate
                    "Run from a git worktree: starting the bridge from the main checkout ($main) so speech to text and text to speech work. -Here starts this copy instead."
                }
            }
        }
    } catch { }
}
# A copy that is not a git checkout (a release's bridge bundle, the plugin's copy) starts the release in use
# instead, when update.js installed one (the same rule as start.js and releases.js). -Here skips it.
if (-not $Here -and $env:CUFF_HERE -notmatch '^(1|true|yes)$' -and $bridge -eq (Join-Path $PSScriptRoot 'bridge.js')) {
    try {
        $installRoot = if ($env:CUFF_INSTALL_DIR) { $env:CUFF_INSTALL_DIR } elseif ($config -and $config.CUFF_INSTALL_DIR) { [string]$config.CUFF_INSTALL_DIR } else { Join-Path $(if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $HOME 'AppData\Local' }) 'cuff-code' }
        $checkout = Split-Path $PSScriptRoot -Parent
        # A git checkout runs itself, unless it was switched over to releases (bridge.js --update --switch-to-releases).
        $switched = $false
        $switchedFile = Join-Path $installRoot 'switched-from'
        if (Test-Path -LiteralPath $switchedFile) {
            foreach ($line in (Get-Content -LiteralPath $switchedFile)) {
                if ($line.Trim() -and [string]::Equals(($line.Trim().TrimEnd('\', '/')), $checkout.TrimEnd('\', '/'), [StringComparison]::OrdinalIgnoreCase)) { $switched = $true }
            }
        }
        if ($switched -or -not (Test-Path -LiteralPath (Join-Path $checkout '.git'))) {
            $currentFile = Join-Path $installRoot 'current'
            if (Test-Path -LiteralPath $currentFile) {
                $current = ((Get-Content -LiteralPath $currentFile -TotalCount 1) -join '').Trim()
                $candidate = Join-Path $installRoot "versions\$current\bridge\bridge.js"
                if ($current -match '^\d+\.\d+\.\d+(-rc\.\d+)?$' -and (Test-Path -LiteralPath $candidate) -and ((Resolve-Path -LiteralPath $candidate).Path -ne (Resolve-Path -LiteralPath $bridge).Path)) {
                    $bridge = $candidate
                    "Starting the installed release $current ($installRoot). -Here starts this copy instead."
                }
            }
        }
    } catch { }
}
if (-not $running) {
    Start-Process -FilePath $node -ArgumentList "`"$bridge`"" -WorkingDirectory $state -WindowStyle Hidden `
        -RedirectStandardOutput $log -RedirectStandardError (Join-Path $state 'bridge.err.log')
    "Started the bridge on port $port. Log: $log"
}
if ($mcpWanted) { & $node (Join-Path $PSScriptRoot 'start.js') --mcp-start $bridge }
