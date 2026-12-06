<#
.SYNOPSIS
    Sets up the Cuff Code bridge on this Windows computer. Run it from a clone of the repository or an
    unpacked release; never pipe it from the web.

.DESCRIPTION
    What it does, in order. Before every step that changes the computer it says what and why, and asks
    (-Yes answers for you). A step that is already done is skipped, so a second run changes nothing.

      1. Checks what you need is installed (Node.js 18+, Claude Code, git; Python 3.12 with -Dictation;
         WSL with -Tts). Anything missing: it prints the publisher's download page and stops. It installs
         no prerequisite for you.
      2. Makes the bridge's folder (default %USERPROFILE%\.cuffcode) readable only by your account.
      3. Writes settings into config.json only where they are missing. A setting you made, and the token,
         are never changed.
      4. -Lan: the bridge listens on the home network instead of this computer only, and a firewall rule
         lets in only the Private profile, this Node.js program, TCP on the bridge port, from the local
         subnet. Creating the rule needs an administrator; when this is not one, the exact command to run
         in an elevated PowerShell is printed and nothing else is done.
      5. -Dictation: a Python environment for the speech server, from the pinned package list, from
         pypi.org only.
      6. -Tts: the computer voice in its own WSL distro (bridge\tts\setup.sh).
      7. Starts the bridge, runs the doctor, and opens the setup page (the link holds a one-time key).

    Nothing here needs administrator rights except the firewall rule of -Lan.

.PARAMETER Yes
    Do not ask: answer yes to every step that was asked for. For unattended runs.
.PARAMETER WhatIf
    Show each step and what it would do; change nothing.
.PARAMETER Lan
    Let your phone reach the bridge over your home network (https, with the bridge's own certificate, which the pairing code pins).
.PARAMETER Dictation
    Also set up dictation on this computer (Python 3.12 environment; several GB).
.PARAMETER Tts
    Also set up the natural computer voice in WSL (several GB). Its model weights have their own licence: docs\MODELS.md.
.PARAMETER Port
    The bridge's port, saved in config.json if it has none yet (default 8477).
.PARAMETER StateDir
    The bridge's folder, for this run only (default %USERPROFILE%\.cuffcode). For trying the installer without touching your real one.
.PARAMETER NodePath
    Use this node.exe (and remember it in config.json when it is not on PATH).
.PARAMETER NoStart
    Do not start the bridge.
.PARAMETER NoBrowser
    Do not open the setup page.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -WhatIf
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Lan -Dictation
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$Yes,
    [switch]$Lan,
    [switch]$Dictation,
    [switch]$Tts,
    [int]$Port = 0,
    [string]$StateDir = '',
    [string]$NodePath = '',
    [string]$DistroName = 'tontaube',
    [string]$WslLocation = '',
    [switch]$NoStart,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'

if (-not $PSCommandPath) {
    throw 'Run install.ps1 as a file from a clone or an unpacked release (not piped or pasted into PowerShell): it changes your computer and you should be able to read it first.'
}
if ($PSVersionTable.PSVersion.Major -ge 6 -and -not $IsWindows) {
    throw 'install.ps1 is for Windows. On macOS or Linux use ./install.sh.'
}
$root = $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $root 'bridge\bridge.js'))) {
    throw ('bridge\bridge.js is not next to install.ps1 (' + $root + '). Run it from the repository folder or an unpacked release.')
}
. (Join-Path $root 'scripts\common.ps1')
Initialize-Steps -Yes ([bool]$Yes) -WhatIf ([bool]$WhatIfPreference)
$sttDir = Join-Path $root 'bridge\stt'
# The speech server's environment goes in the speech home: bridge\stt in a clone; beside the versions
# (<install folder>\stt) in a release install, so an update keeps it (Get-SpeechHome).
$speechHome = Get-SpeechHome -Root $root

Write-Host 'Cuff Code setup'
Write-Host 'This script asks before each step that changes this computer, and needs administrator rights only for the firewall rule of -Lan.'
if ($WhatIfPreference) { Write-Host '(-WhatIf: showing what would happen; nothing will be changed.)' }

# ---- where things go ------------------------------------------------------------------------------------
$state = Get-StateDir -Override $StateDir
if ($StateDir) { $env:CUFF_STATE_DIR = $state }
$config = Read-ConfigFile -StateDir $state
if (-not $config.Valid) {
    Write-Problem ($config.File + ' is not valid JSON, so the bridge ignores it and this script will not touch it. Fix or delete it, then run this again.')
    exit 1
}
$havePort = $config.Data.PSObject.Properties.Name -contains 'CUFF_PORT'
$effectivePort = 8477
if ($havePort) { $effectivePort = [int]$config.Data.CUFF_PORT } elseif ($Port -gt 0) { $effectivePort = $Port }
if ($env:CUFF_PORT) { $effectivePort = [int]$env:CUFF_PORT }

# ---- 1. prerequisites (never installed for you) -----------------------------------------------------------
Write-Host ''
Write-Host '== Checking what you need'
$lacking = New-Object System.Collections.ArrayList
$node = Find-Node -Hint $NodePath -Config $config
if (-not $node) { [void]$lacking.Add(@('Node.js 18 or later', $script:Links.Node)) }
elseif ($node.Major -lt 18) { [void]$lacking.Add(@(('Node.js 18 or later (found ' + $node.Version + ')'), $script:Links.Node)) }
else { Write-Done ('Node.js ' + $node.Version + ' (' + $node.Path + ')') }

$claudeBin = if ($env:CUFF_CLAUDE_BIN) { $env:CUFF_CLAUDE_BIN } elseif ($config.Data.PSObject.Properties.Name -contains 'CUFF_CLAUDE_BIN') { [string]$config.Data.CUFF_CLAUDE_BIN } else { 'claude' }
$claude = Get-Command $claudeBin -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $claude) { [void]$lacking.Add(@('Claude Code (then sign in with: claude auth login)', $script:Links.Claude)) }
else { Write-Done ('Claude Code ' + ((& $claude.Source --version 2>$null) -join ' ').Trim()) }

$git = Get-Command git -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $git) { [void]$lacking.Add(@('git', $script:Links.Git)) } else { Write-Done ((& $git.Source --version 2>$null) -join ' ').Trim() }

$python = $null
if ($Dictation) {
    $py = Get-Command py -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($py) {
        $found = (& $py.Source -3.12 -c 'import sys; print(sys.executable)' 2>$null) -join ''
        if ($LASTEXITCODE -eq 0 -and $found -and (Test-Path -LiteralPath $found)) { $python = $found }
    }
    if (-not $python) {
        $pc = Get-Command python -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($pc -and (((& $pc.Source --version 2>$null) -join '') -match '^Python 3\.12\.')) { $python = $pc.Source }
    }
    if (-not $python) { [void]$lacking.Add(@('Python 3.12 (for -Dictation)', $script:Links.Python)) } else { Write-Done ('Python 3.12 (' + $python + ')') }
}
if ($Tts) {
    $wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    $wslOk = $false
    if ($wsl) { & $wsl.Source --status *> $null; $wslOk = ($LASTEXITCODE -eq 0) }
    if (-not $wslOk) { [void]$lacking.Add(@('WSL 2 (for -Tts)', $script:Links.Wsl)) } else { Write-Done 'WSL is installed' }
    if (-not (Test-DistroName $DistroName)) { Write-Problem ('The WSL distro name "' + $DistroName + '" may only hold letters, digits, . _ and -.'); exit 1 }
}
if ($lacking.Count -gt 0) {
    Write-Host ''
    Write-Problem 'Missing, and not installed for you. Get each from its publisher, then run this again:'
    foreach ($m in $lacking) { Write-Host ('       ' + $m[0] + ': ' + $m[1]) }
    exit 1
}

# ---- 2. the folder, private to you ----------------------------------------------------------------------------
if ((Test-Path -LiteralPath $state) -and (Test-OwnerOnlyAcl -Path $state)) {
    Write-Done ('The bridge folder ' + $state + ' is already limited to your account.')
} else {
    $exists = Test-Path -LiteralPath $state
    $title = if ($exists) { 'Make the bridge folder private to your account' } else { 'Create the bridge folder, private to your account' }
    $why = "The bridge keeps its access token, your voiceprint and its logs in $state.`nThis limits that folder to your account and the system (icacls), so other accounts on this computer cannot read the token.`nThe bridge runs as you, so it keeps working; the script checks that before it finishes."
    if (Confirm-Step -Title $title -Why $why -Command ('icacls "' + $state + '" /inheritance:r /grant:r <your account>:(OI)(CI)F /grant:r SYSTEM:(OI)(CI)F')) {
        if (-not $exists) { New-Item -ItemType Directory -Path $state | Out-Null }
        Set-OwnerOnlyAcl -Path $state
        $token = Join-Path $state 'token'
        if ((Test-Path -LiteralPath $token) -and @(Get-AclOthers -Path $token).Count -gt 0) { Set-OwnerOnlyAcl -Path $token }
        Write-Done 'Done: only your account and the system can open it.'
        Complete-Step
    }
}

# ---- 3. settings, only where missing ----------------------------------------------------------------------------
$wanted = [ordered]@{}
if (-not $node.OnPath) { $wanted['node'] = $node.Path }
if ($Port -gt 0 -and $Port -ne 8477) { $wanted['CUFF_PORT'] = $Port }
if ($Lan) { $wanted['CUFF_HOST'] = '0.0.0.0' }
$config = Read-ConfigFile -StateDir $state
# -Lan with no host set yet: when this computer has exactly one home-network address, offer that instead of
# every interface (the bridge then also listens on 127.0.0.1 for this computer's own setup page and hook).
# -Yes keeps 0.0.0.0, as before: an address that changes later would stop the bridge starting, so that is
# a choice to make with the question in front of you.
if ($Lan -and -not ($config.Data.PSObject.Properties.Name -contains 'CUFF_HOST')) {
    $lanAddress = Select-LanAddress -Candidates @(Get-LanCandidates)
    if ($lanAddress) {
        if ($script:CW.Yes) {
            Write-Host ('[ok]   This computer has one home-network address (' + $lanAddress + '). -Yes keeps the bridge on every interface (0.0.0.0); to listen on that address only, set CUFF_HOST to it in config.json, or run this without -Yes.')
        } else {
            $why = "Your network adapter has one home-network address, $lanAddress (on a network Windows calls Private).`nInstead of every network interface (0.0.0.0), the bridge can listen only on that address, and on 127.0.0.1 for this computer's own setup page and permission hook.`nIf your router later gives this computer another address, the bridge will not start until CUFF_HOST in config.json is changed (the doctor says so): reserving the address in your router avoids that.`nSay no to keep 0.0.0.0."
            if (Confirm-Step -Title ('Listen on ' + $lanAddress + ' only') -Why $why) { $wanted['CUFF_HOST'] = $lanAddress }
        }
    }
}
$missing = Get-MissingSettings -Config $config -Wanted $wanted
$configChanged = $false
foreach ($k in $wanted.Keys) {
    if ($missing.Keys -notcontains $k) {
        $have = [string]$config.Data.$k
        if ($have -ne [string]$wanted[$k]) { Write-Host ('[ok]   config.json already sets ' + $k + ' to "' + $have + '": left as you have it (this run would have used "' + $wanted[$k] + '").') }
    }
}
if ($Lan -and ($config.Data.PSObject.Properties.Name -contains 'CUFF_HOST') -and [string]$config.Data.CUFF_HOST -match '^(127\.|localhost$|::1$)') {
    Write-Problem ('config.json sets CUFF_HOST to ' + $config.Data.CUFF_HOST + ', so your phone cannot reach the bridge. It is left as you set it; change it to 0.0.0.0 yourself if you want the phone in.')
}
if ($missing.Count -eq 0) {
    Write-Done 'config.json already has every setting this run needs.'
} else {
    $lines = ($missing.Keys | ForEach-Object { '  ' + $_ + ' = ' + $missing[$_] }) -join "`n"
    $why = "Adds these to $($config.File) (created if it does not exist); nothing already in it is changed:`n$lines"
    if ($missing.Contains('CUFF_HOST')) { $why += "`nThe bridge then listens on your home network. It answers it over https only (its own certificate; the pairing code tells the phone and watch its key), and anyone there with the token can run Claude here, so keep the token private." }
    if (Confirm-Step -Title 'Save settings in config.json' -Why $why) {
        Add-MissingSettings -Config $config -Missing $missing
        Write-Done 'Saved.'
        $configChanged = $true
        Complete-Step
    }
}

# ---- 4. -Lan: the firewall rule --------------------------------------------------------------------------------
if ($Lan) {
    $spec = Get-FirewallSpec -Port $effectivePort -Node $node.Path
    $existing = @(Get-ExistingFirewallRules)
    $okRule = $existing.Count -eq 1 -and (Test-FirewallRuleMatches -Existing $existing[0] -Spec $spec)
    if ($okRule) {
        Write-Done ('The firewall rule "' + $spec.DisplayName + '" is already there and as narrow as intended.')
    } else {
        $cmd = Format-FirewallCommand -Spec $spec
        $admin = Test-IsAdmin
        $verb = if ($existing.Count -gt 0) { 'Replace' } else { 'Add' }
        $why = "$verb a Windows Firewall rule so your phone can reach the bridge, and nobody else can: inbound, TCP port $effectivePort, only on networks Windows calls Private, only from your own subnet (LocalSubnet), only for this program: $($node.Path)`nThis is the one step that needs administrator rights."
        if (-not $admin) {
            Write-Host ''
            Write-Host ('== ' + $verb + ' the firewall rule for your phone')
            Write-Host '   This step needs administrator rights, and this window does not have them (it does not raise itself).'
            Write-Host '   Open PowerShell as administrator and run:'
            if ($existing.Count -gt 0) { Write-Host ('   Remove-NetFirewallRule -DisplayName ''' + $spec.DisplayName + '''') }
            Write-Host ('   ' + $cmd)
            [void]$script:CW.ForYou.Add($cmd)
            if ($WhatIfPreference) { $script:CW.Would++ }
        } elseif (Confirm-Step -Title ($verb + ' the firewall rule for your phone') -Why $why -Command $cmd) {
            foreach ($e in $existing) { Remove-NetFirewallRule -Name $e.Rule.Name }
            $splat = @{}
            foreach ($k in $spec.Keys) { $splat[$k] = $spec[$k] }
            New-NetFirewallRule @splat | Out-Null
            Write-Done 'The rule is in place.'
            Complete-Step
        }
    }
}

# ---- 5. -Dictation ---------------------------------------------------------------------------------------------
if ($Dictation) {
    $venvPy = Join-Path $speechHome '.venv\Scripts\python.exe'
    $req = Get-RequirementsFile -SttDir $sttDir
    if ((Test-Path -LiteralPath $venvPy) -and (Test-PinnedPackages -Python $venvPy -File $req.File)) {
        Write-Done 'The speech server''s Python environment is already installed with the pinned packages.'
    } else {
        $how = if ($req.Hashes) { 'every package is checked against its hash' } else { 'versions are pinned in ' + (Split-Path $req.File -Leaf) }
        $why = "Creates a Python 3.12 environment in $speechHome\.venv and installs the speech server's packages into it ($how).`nPackages come from pypi.org only (no other index, none of your pip settings), as ready-built wheels, so no package runs a build script.`nIt downloads several GB. Dictation runs on the processor; an NVIDIA graphics card is used when present, never required.`nThe speech models download the first time you dictate (about 500 MB) and are checked by the doctor (bridge\stt\models.json); their licences: docs\MODELS.md."
        $pipArgs = Get-PipArguments -File $req.File -Hashes $req.Hashes
        if (Confirm-Step -Title 'Install dictation (Python environment and packages)' -Why $why -Command ('python ' + ($pipArgs -join ' '))) {
            if (-not (Test-Path -LiteralPath $venvPy)) {
                New-Item -ItemType Directory -Force $speechHome | Out-Null
                & $python -m venv (Join-Path $speechHome '.venv')
                if ($LASTEXITCODE -ne 0) { throw 'Could not create the Python environment.' }
            }
            & $venvPy @pipArgs
            if ($LASTEXITCODE -ne 0) { throw 'pip could not install the packages (see its output above). Nothing else was changed; run this again to retry.' }
            Write-Done 'Dictation is installed.'
            Complete-Step
        }
    }
}

# ---- 6. -Tts -----------------------------------------------------------------------------------------------------
if ($Tts) {
    $setupSh = Join-Path $root 'bridge\tts\setup.sh'
    $commit = [regex]::Match([IO.File]::ReadAllText($setupSh), '(?m)^COMMIT=([0-9a-f]{40})').Groups[1].Value
    $distros = @(Get-WslDistros)
    $has = $distros -contains $DistroName
    $ready = $false
    if ($has -and -not $WhatIfPreference) {
        $head = (& wsl.exe -d $DistroName -u root -- bash -c 'if test -x /opt/tontaube/.venv/bin/python && id tontaube >/dev/null 2>&1; then git -C /opt/tontaube rev-parse HEAD; fi' 2>$null) -join ''
        $ready = ($commit -and $head.Trim() -eq $commit)
    }
    if ($ready) {
        Write-Done ('The computer voice is already installed in the WSL distro "' + $DistroName + '".')
    } else {
        $location = if ($WslLocation) { $WslLocation } else { Join-Path $env:LOCALAPPDATA ('cuff-code\wsl\' + $DistroName) }
        $make = if ($has) { "The WSL distro `"$DistroName`" exists and is used as it is." } else { "Creates a WSL distro `"$DistroName`" (Ubuntu 24.04, in $location)." }
        $why = "Sets up the Tontaube speech server, so the watch can speak in a natural voice. All of it stays on this computer.`n$make`nThen runs bridge\tts\setup.sh in it as root. That script installs Ubuntu's audio packages, the uv installer (pinned version) and the server (pinned commit) with its Python packages,`nand makes an unprivileged user ""tontaube"" that owns the install. It downloads several GB; the voice models download when the voice is first used.`nA graphics card makes it faster and is used when present, never required.`nThe model weights have their own licence (Tontaube Community Model License, personal and non-commercial use): read docs\MODELS.md before you go on."
        if (Confirm-Step -Title 'Install the computer voice (WSL)' -Why $why -Command ('wsl --install Ubuntu-24.04 --name ' + $DistroName + ' --location "' + $location + '" --no-launch ; then bridge\tts\setup.sh inside it')) {
            if (-not $has) {
                New-Item -ItemType Directory -Force -Path (Split-Path $location -Parent) | Out-Null
                & wsl.exe --install Ubuntu-24.04 --name $DistroName --location $location --no-launch
                if ($LASTEXITCODE -ne 0) { throw 'WSL could not create the distro (see above). Nothing else was done.' }
            }
            $script = ([IO.File]::ReadAllText($setupSh)).Replace("`r", '')
            $old = $OutputEncoding
            try {
                $OutputEncoding = New-Object Text.UTF8Encoding $false
                $script | & wsl.exe -d $DistroName -u root -- bash -s
            } finally { $OutputEncoding = $old }
            if ($LASTEXITCODE -ne 0) { throw 'The setup script in WSL failed (see above). It is safe to run this again.' }
            Write-Done 'The computer voice is installed. The bridge starts it when conversation mode is on.'
            Complete-Step
        }
    }
}

# ---- 7. start the bridge ------------------------------------------------------------------------------------------
$startJs = Join-Path $root 'bridge\start.js'
$started = $false
$running = Test-Port -Port $effectivePort
if ($NoStart) {
    Write-Host ''
    Write-Host 'Not starting the bridge (-NoStart).'
} elseif ($running -and -not $configChanged) {
    Write-Done ('The bridge is already running on port ' + $effectivePort + '.')
} elseif ($running -and $configChanged) {
    if (Confirm-Step -Title 'Restart the bridge' -Why 'A setting it reads at start was just saved. A restart does not cut off Claude chats it runs; they carry on.' -Command ('node bridge\start.js --restart')) {
        & $node.Path $startJs --restart
        $started = Wait-Port -Port $effectivePort -Seconds 20
        Complete-Step
    }
} else {
    $why = "Starts the bridge in the background (node bridge\start.js), on $(if ($Lan) { 'your home network' } else { 'this computer only (127.0.0.1)' }), port $effectivePort. It makes its token on the first start, in the private folder above.`nStop it any time with: node bridge\start.js --stop"
    if (Confirm-Step -Title 'Start the bridge' -Why $why -Command ('node bridge\start.js')) {
        & $node.Path $startJs
        $started = Wait-Port -Port $effectivePort -Seconds 20
        if (-not $started) { Write-Problem ('Nothing answers on port ' + $effectivePort + ' yet: see bridge.log and bridge.err.log in ' + $state) }
        Complete-Step
    }
}

# ---- 8. the doctor, then the setup page ------------------------------------------------------------------------------
$bridgeUp = (-not $WhatIfPreference) -and (Test-Port -Port $effectivePort)
if ($bridgeUp) {
    Write-Host ''
    Write-Host '== Checking the installation (node bridge\start.js --doctor)'
    & $node.Path $startJs --doctor --fast
}
if ($bridgeUp -and -not $NoBrowser -and ($started -or $script:CW.Changed -gt 0)) {
    if (Confirm-Step -Title 'Open the setup page in your browser' -Why 'The link holds a one-time key from a file only you can read; it works once. The page shows the pairing code for the phone app.' -Command 'node bridge\start.js --setup') {
        & $node.Path $startJs --setup | Out-Null
        Complete-Step
    }
}

# ---- what happened ------------------------------------------------------------------------------------------------------
Write-Host ''
if ($WhatIfPreference) {
    Write-Host ('WhatIf: ' + $script:CW.Would + ' step(s) would change something. Nothing was changed.')
} elseif ($script:CW.Changed -eq 0 -and $script:CW.Skipped.Count -eq 0 -and $script:CW.ForYou.Count -eq 0) {
    Write-Host 'Nothing needed changing: this computer is already set up.'
} else {
    Write-Host ('Done. Changed ' + $script:CW.Changed + ' thing(s).')
}
if ($script:CW.Skipped.Count -gt 0) { Write-Host ('Skipped (you said no): ' + (($script:CW.Skipped | ForEach-Object { $_ }) -join '; ')) }
if ($script:CW.ForYou.Count -gt 0) {
    Write-Host ''
    Write-Host 'One step is for you to run, in an administrator PowerShell (this window is not one):'
    foreach ($c in $script:CW.ForYou) { Write-Host ('  ' + $c) }
}
Write-Host ''
Write-Host 'Next: install the phone and watch apps (docs\SETUP.md, "Install and pair"), then open the setup page'
Write-Host '(node bridge\start.js --setup), press Show pairing code, and scan it with the Cuff Code phone app.'
if ($Lan) { Write-Host 'The bridge answers your network over https, with a certificate of its own that the pairing code pins. Check it any time with: node bridge\start.js --doctor' }
Write-Host 'Remove it all later with: uninstall.ps1 (it asks before each step; -WhatIf shows what it would do).'
