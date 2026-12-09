<#
.SYNOPSIS
    Sets up the Cuff Code bridge on this Windows computer. Run it from an installed release or a clone of the
    repository; never pipe it from the web.

.DESCRIPTION
    Run with no options, it checks this computer, asks every question once at the start, shows what it is
    going to do, and then does it without stopping:

      1. Checks what is installed (Node.js 18+, Claude Code, git; Python 3.12 and WSL only matter for the
         two speech options). Something missing: it offers to install it with the Windows Package Manager
         (winget), at the exact version pinned in scripts\prerequisites.json and no other; say no, or have no
         winget, and it gives the publisher's download page and stops. Nothing is installed unasked.
      2. Asks: who may reach the bridge (this computer only, or your home network), whether to add the
         Claude Code plugin, whether to start the bridge when you sign in, and whether to set up dictation
         and the natural computer voice.
      3. Shows the plan and asks once whether to go ahead.
      4. Does it: keeps the bridge folder private to your account, saves settings in config.json only where
         they are missing, adds the firewall rule, sets up what you chose, starts the bridge, checks it, and
         opens the pairing page.

    Nothing needs administrator rights except the firewall rule for the home network. For that one command
    Windows asks for approval once; if you decline, the command is printed for you to run later.

    Give options and it asks nothing but the final go-ahead: it does what the options say. -Yes skips the
    go-ahead too, and never asks Windows for administrator rights (the firewall command is printed). A step
    that is already done is left alone, so a second run changes nothing.

.PARAMETER Yes
    Unattended: no questions at all. Does what the other options say.
.PARAMETER WhatIf
    Show the plan and change nothing.
.PARAMETER Lan
    Let your phone reach the bridge over your home network (https, with the bridge's own certificate, which the
    pairing code pins). Without it: this computer only.
.PARAMETER Plugin
    Add the Claude Code plugin: it starts the bridge with every Claude session and sends permission prompts to the watch.
.PARAMETER StartAtSignIn
    Add a logon task that starts the bridge when you sign in to Windows.
.PARAMETER Dictation
    Set up dictation on this computer (Python 3.12 environment; several GB).
.PARAMETER Tts
    Set up the natural computer voice in WSL (several GB). Its model weights have their own licence: docs\MODELS.md.
.PARAMETER InstallMissing
    Install what is missing (Node.js, Claude Code, git; Python 3.12 with -Dictation) with winget, at the pinned
    versions, without asking. By using it you accept each package's own licence.
.PARAMETER Port
    The bridge's port, saved in config.json if it has none yet (default 8477).
.PARAMETER StateDir
    The bridge's folder, for this run only (default %USERPROFILE%\.cuffcode). For trying the installer without touching your real one.
.PARAMETER NodePath
    Use this node.exe (and remember it in config.json when it is not on PATH).
.PARAMETER NoStart
    Do not start the bridge.
.PARAMETER NoBrowser
    Do not open the pairing page.
.PARAMETER NoElevate
    Never ask Windows for administrator rights: print the firewall command instead.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -WhatIf
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Yes -Lan -Plugin -Dictation
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$Yes,
    [switch]$Lan,
    [switch]$Plugin,
    [switch]$StartAtSignIn,
    [switch]$Dictation,
    [switch]$Tts,
    [switch]$InstallMissing,
    [int]$Port = 0,
    [string]$StateDir = '',
    [string]$NodePath = '',
    [string]$DistroName = 'tontaube',
    [string]$WslLocation = '',
    [switch]$NoStart,
    [switch]$NoBrowser,
    [switch]$NoElevate
)

$ErrorActionPreference = 'Stop'

if (-not $PSCommandPath) {
    throw 'Run install.ps1 as a file from an installed release or a clone (not piped or pasted into PowerShell): it changes your computer and you should be able to read it first.'
}
if ($PSVersionTable.PSVersion.Major -ge 6 -and -not $IsWindows) {
    throw 'install.ps1 is for Windows. On macOS or Linux use ./install.sh.'
}
# The long name, as other programs report it (the speech server's command line): the script may have been started
# through a short one (C:\PROGRA~1\...).
$root = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
if (-not (Test-Path -LiteralPath (Join-Path $root 'bridge\bridge.js'))) {
    throw ('bridge\bridge.js is not next to install.ps1 (' + $root + '). Run it from an installed release or the repository folder.')
}
. (Join-Path $root 'scripts\common.ps1')
$whatIf = [bool]$WhatIfPreference
# This script stops before it changes anything in a -WhatIf run, so the preference itself is not needed, and left on
# it makes every module PowerShell loads on the way announce its aliases.
$WhatIfPreference = $false
$began = Get-Date
$sttDir = Join-Path $root 'bridge\stt'
# The speech server's environment goes in the speech home: bridge\stt in a clone; beside the versions
# (<install folder>\stt) in a release install, so an update keeps it (Get-SpeechHome).
$speechHome = Get-SpeechHome -Root $root
$startJs = Join-Path $root 'bridge\start.js'

# Guided: no option says what to set up, so the questions are asked. Any option that makes a choice (or -Yes)
# means the caller has decided: nothing is asked but the go-ahead.
$guided = -not ($Yes -or $Lan -or $Plugin -or $StartAtSignIn -or $Dictation -or $Tts)

$version = Get-ProductVersion -Root $root
Write-Host ''
Write-Host ('Cuff Code setup' + $(if ($version) { '  (version ' + $version + ')' } else { '' }))
if ($whatIf) { Write-Host '-WhatIf: this run shows the plan and changes nothing.' }

# ---- where things go ------------------------------------------------------------------------------------
$state = Get-StateDir -Override $StateDir
if ($StateDir) { $env:CUFF_STATE_DIR = $state }
$config = Read-ConfigFile -StateDir $state
if (-not $config.Valid) {
    Write-Problem ($config.File + ' is not valid JSON, so the bridge ignores it and setup will not touch it. Fix or delete it, then run setup again.')
    exit 1
}
$has = { param($k) $config.Data.PSObject.Properties.Name -contains $k }
$effectivePort = 8477
if (& $has 'CUFF_PORT') { $effectivePort = [int]$config.Data.CUFF_PORT } elseif ($Port -gt 0) { $effectivePort = $Port }
if ($env:CUFF_PORT) { $effectivePort = [int]$env:CUFF_PORT }

# ---- 1. what is installed ----------------------------------------------------------------------------------
$pins = Get-Prerequisites -Root $root
$winget = Get-WingetCommand
$claudeBin = if ($env:CUFF_CLAUDE_BIN) { $env:CUFF_CLAUDE_BIN } elseif (& $has 'CUFF_CLAUDE_BIN') { [string]$config.Data.CUFF_CLAUDE_BIN } else { 'claude' }
$node = $null; $claude = $null; $git = $null; $python = $null
# Looks for each of them and returns the keys of what is missing ('node', 'claude', 'git').
function Find-Required {
    $missing = New-Object System.Collections.ArrayList
    $script:node = Find-Node -Hint $NodePath -Config $config
    if (-not $script:node -or $script:node.Major -lt 18) { [void]$missing.Add('node') }
    $script:claude = Get-Command $claudeBin -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $script:claude) { [void]$missing.Add('claude') }
    $script:git = Get-Command git -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $script:git) { [void]$missing.Add('git') }
    return $missing
}
$need = @{
    node   = @('Node.js 18 or later', $script:Links.Node)
    claude = @('Claude Code (then sign in with: claude auth login)', $script:Links.Claude)
    git    = @('git', $script:Links.Git)
    python = @('Python 3.12 (for dictation)', $script:Links.Python)
}
function Write-Lacking([string[]]$Keys) {
    Write-Host ''
    Write-Problem 'Missing, and not installed for you. Get each from its publisher, then run setup again:'
    foreach ($k in $Keys) { Write-Host ('       ' + $need[$k][0] + ': ' + $need[$k][1]) }
}
# What winget can install of [Keys]: all of them, or nothing (half a set of prerequisites helps nobody).
function Get-Installable([string[]]$Keys) {
    if (-not $winget) { return @() }
    foreach ($k in $Keys) { if (-not $pins.ContainsKey($k)) { return @() } }
    return @($Keys)
}
function Format-Pins([string[]]$Keys) { return (($Keys | ForEach-Object { $pins[$_].Name + ' ' + $pins[$_].Version }) -join ', ') }

Write-Section 'Checking this computer'
$lacking = @(Find-Required)
if ($node -and $node.Major -ge 18) { Write-Done ('Node.js ' + $node.Version) } elseif ($node) { Write-Note ('Node.js ' + $node.Version + ' is too old: 18 or later is needed.') } else { Write-Note 'Node.js: not found.' }
if ($claude) { Write-Done ('Claude Code ' + (((Invoke-Program -FilePath $claude.Source -Arguments @('--version')) -join ' ').Trim() -replace '\s*\(Claude Code\)$', '')) } else { Write-Note 'Claude Code: not found.' }
if ($git) { Write-Done ('Git ' + (((Invoke-Program -FilePath $git.Source -Arguments @('--version')) -join ' ').Trim() -replace '^git version\s*', '')) } else { Write-Note 'Git: not found.' }

# The two speech options: looked for always in a guided run (the question says when one is unavailable),
# and required when the option was given.
$pythonInstallable = $false
if ($guided -or $Dictation) {
    $python = Find-Python312
    $pythonInstallable = (-not $python) -and (@(Get-Installable @('python')).Count -eq 1)
    if ($python) { Write-Done 'Python 3.12 (for dictation)' }
    elseif ($Dictation) { $lacking += 'python' }
    elseif ($pythonInstallable) { Write-Note ('Python 3.12 not found: setup can install ' + $pins['python'].Version + ' if you choose dictation.') }
    else { Write-Note ('Python 3.12 not found: dictation cannot be set up until it is installed (' + $script:Links.Python + ').') }
}
$wslOk = $false
if ($guided -or $Tts) {
    $wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($wsl) { $null = Invoke-Program -FilePath $wsl.Source -Arguments @('--status'); $wslOk = ($LASTEXITCODE -eq 0) }
    if ($wslOk) { Write-Done 'WSL 2 (for the computer voice)' }
    elseif ($Tts) {
        Write-Host ''
        Write-Problem ('WSL 2 is needed for -Tts and is not installed. It is a Windows feature (it needs an administrator and a restart), so setup does not install it: ' + $script:Links.Wsl)
        exit 1
    }
    else { Write-Note ('WSL 2 not found: the computer voice cannot be set up until it is installed (' + $script:Links.Wsl + ').') }
    if (-not (Test-DistroName $DistroName)) { Write-Problem ('The WSL distro name "' + $DistroName + '" may only hold letters, digits, . _ and -.'); exit 1 }
}

# What is missing and must be there: installed only when asked for (the question below, or -InstallMissing).
$toInstall = @()
if ($lacking.Count -gt 0) {
    $can = @(Get-Installable $lacking)
    if ($can.Count -eq 0 -or $whatIf -or ($Yes -and -not $InstallMissing) -or (-not $guided -and -not $InstallMissing)) {
        Write-Lacking $lacking
        if ($can.Count -gt 0) { Write-Host ('       Or let setup install them (' + (Format-Pins $can) + ', with winget): run it with no options and say yes, or add -InstallMissing.') }
        exit 1
    }
    if ($InstallMissing) { $toInstall = $can }
}

$notes = New-Object System.Collections.ArrayList

# ---- 2. the questions, all of them, before anything changes ---------------------------------------------------
$hostSet = if (& $has 'CUFF_HOST') { [string]$config.Data.CUFF_HOST } else { '' }
$hostIsLocal = $hostSet -match '^(127\.|localhost$|::1$)'
$wantHost = ''          # what to save as CUFF_HOST when config.json has none
$lanChosen = [bool]$Lan
$pluginName = Get-PluginName -Root $root
$pluginHave = if (($guided -or $Plugin) -and $claude) { Get-InstalledPlugin -Claude $claude.Source } else { '' }
$taskHave = [bool](Get-ScheduledTask -TaskName 'Cuff Code bridge' -ErrorAction SilentlyContinue)
$doPlugin = [bool]$Plugin
$doTask = [bool]$StartAtSignIn
$doDictation = [bool]$Dictation
$doTts = [bool]$Tts

if ($guided) {
    Write-Section 'A few questions. Nothing changes until you have seen the plan.'
    if ($lacking.Count -gt 0) {
        $can = @(Get-Installable $lacking)
        $ask = 'Not installed: ' + (($lacking | ForEach-Object { $pins[$_].Name }) -join ', ') + '. Install ' + (Format-Pins $can) + ' now? They come from the Windows Package Manager catalogue (winget), those exact versions, each download checked against the catalogue. Windows may ask for administrator approval for some. By saying yes you accept each one''s own licence.'
        if (Read-YesNo -Question $ask -Default $true) { $toInstall = $can }
        else { Write-Lacking $lacking; exit 1 }
    }
    if ($hostSet) {
        $lanChosen = -not $hostIsLocal
        Write-Host ('  Network: config.json already sets where the bridge listens (' + $hostSet + '). Left as you have it.')
    } else {
        $address = Select-LanAddress -Candidates @(Get-LanCandidates)
        $options = New-Object System.Collections.ArrayList
        [void]$options.Add(@{ Text = 'This computer only. A phone cannot pair until you change this.'; Host = '' })
        if ($address) { [void]$options.Add(@{ Text = ('My home network, on this computer''s address ' + $address + '  (recommended)'); Host = $address }) }
        [void]$options.Add(@{ Text = 'My home network, on every network adapter of this computer'; Host = '0.0.0.0' })
        $default = if ($address) { 2 } else { 1 }
        $pick = Read-Choice -Question 'Who may reach the bridge? The phone and watch use https, pinned to the bridge''s own key.' -Options @($options | ForEach-Object { $_.Text }) -Default $default -Unasked 1
        $wantHost = $options[$pick - 1].Host
        $lanChosen = [bool]$wantHost
    }
    if ($pluginHave) { Write-Host ('  Plugin: ' + $pluginHave + ' is already installed in Claude Code.') }
    else { $doPlugin = Read-YesNo -Question 'Add the Claude Code plugin? It starts the bridge with every Claude session and sends permission prompts to the watch.' -Default $true }
    if ($taskHave) { Write-Host '  Sign-in: the logon task "Cuff Code bridge" already exists.' }
    else { $doTask = Read-YesNo -Question 'Start the bridge when you sign in to Windows, whether or not Claude is open?' -Default $false }
    if ($python) { $doDictation = Read-YesNo -Question 'Set up dictation on this computer? About 4 GB and several minutes; it runs on the processor.' -Default $false }
    elseif ($pythonInstallable) {
        $doDictation = Read-YesNo -Question ('Set up dictation on this computer? About 4 GB and several minutes; it runs on the processor. It needs Python 3.12, which is not installed: saying yes also installs Python ' + $pins['python'].Version + ' (winget, that exact version; you accept its licence).') -Default $false
        if ($doDictation) { $toInstall += 'python' }
    }
    if ($wslOk) { $doTts = Read-YesNo -Question 'Set up the natural computer voice (in WSL)? About 20 GB. Its model licence allows research and noncommercial use, and commercial use under a revenue limit: docs\MODELS.md.' -Default $false }
} else {
    if ($Lan) { if (-not $hostSet) { $wantHost = '0.0.0.0' } }
    elseif ($hostSet) { $lanChosen = -not $hostIsLocal }
}

# ---- the missing ones, now that every question is answered ---------------------------------------------------
if ($toInstall.Count -gt 0) {
    Write-Section 'Installing what is missing'
    foreach ($k in $toInstall) {
        $pin = $pins[$k]
        Write-Host ('  ' + $pin.Name + ' ' + $pin.Version + ' ...')
        $wingetArgs = Get-WingetArguments -Pin $pin
        & $winget @wingetArgs | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Problem ($pin.Name + ' could not be installed (winget ended with ' + $LASTEXITCODE + '). Nothing else was changed. Install it from ' + $need[$k][1] + ', or run: winget ' + ($wingetArgs -join ' '))
            exit 1
        }
        Write-Host '        installed'
    }
    Update-ProcessPath
    $still = @(Find-Required)
    if ($toInstall -contains 'python') { $python = Find-Python312; if (-not $python) { $still += 'python' } }
    if ($still.Count -gt 0) {
        Write-Host ''
        Write-Problem ('Installed, but this window does not see it yet: ' + (($still | ForEach-Object { $need[$_][0] }) -join '; ') + '. Open a new PowerShell window and run setup again; it carries on from here.')
        exit 1
    }
    if ($toInstall -contains 'claude') { [void]$notes.Add('Claude Code was just installed: sign in with  claude auth login  before you pair, or the watch will have nothing to talk to.') }
}

# ---- 3. the plan ---------------------------------------------------------------------------------------------
# Each step: Name (what the plan says), Detail (more, shown under it), Do (runs it; returns a short result).
$plan = New-Object System.Collections.ArrayList
$already = New-Object System.Collections.ArrayList
$forYou = New-Object System.Collections.ArrayList
function Add-Step([string]$Name, [string]$Detail, [scriptblock]$Do) { [void]$plan.Add([pscustomobject]@{ Name = $Name; Detail = $Detail; Do = $Do }) }

# The bridge folder, private to you.
$stateExists = Test-Path -LiteralPath $state
if ($stateExists -and (Test-OwnerOnlyAcl -Path $state)) {
    [void]$already.Add('The bridge folder is private to your account')
} else {
    $title = if ($stateExists) { 'Make the bridge folder private to your account' } else { 'Create the bridge folder, private to your account' }
    Add-Step $title ($state + ': the access token, your voiceprint and the logs. Only your account and the system can open it.') {
        if (-not (Test-Path -LiteralPath $state)) { New-Item -ItemType Directory -Path $state | Out-Null }
        Set-OwnerOnlyAcl -Path $state
        $token = Join-Path $state 'token'
        if ((Test-Path -LiteralPath $token) -and @(Get-AclOthers -Path $token).Count -gt 0) { Set-OwnerOnlyAcl -Path $token }
        'done'
    }
}

# Settings, only where missing.
$wanted = [ordered]@{}
if (-not $node.OnPath) { $wanted['node'] = $node.Path }
if ($Port -gt 0 -and $Port -ne 8477) { $wanted['CUFF_PORT'] = $Port }
if ($wantHost) { $wanted['CUFF_HOST'] = $wantHost }
$missing = Get-MissingSettings -Config $config -Wanted $wanted
foreach ($k in $wanted.Keys) {
    if ($missing.Keys -notcontains $k -and [string]$config.Data.$k -ne [string]$wanted[$k]) {
        [void]$notes.Add('config.json already sets ' + $k + ' to "' + [string]$config.Data.$k + '": left as you have it.')
    }
}
if ($Lan -and $hostSet) {
    if ($hostIsLocal) { [void]$notes.Add('CUFF_HOST is left as you set it (' + $hostSet + ' in config.json): your phone cannot reach the bridge until you change it yourself.') }
    elseif ($hostSet -ne '0.0.0.0') { [void]$notes.Add('config.json already sets CUFF_HOST to "' + $hostSet + '": left as you have it.') }
}
if ($missing.Count -gt 0) {
    $lines = ($missing.Keys | ForEach-Object { $_ + ' = ' + $missing[$_] }) -join ', '
    $detail = $lines + $(if ($whatIf) { ' (' + $config.File + ')' } else { '' }) + '. Nothing already in config.json is changed.'
    if ($missing.Contains('CUFF_HOST')) { $detail += ' The bridge then answers your home network over https only; anyone there with the token could use it, so keep the token private.' }
    Add-Step 'Save settings in config.json' $detail {
        Add-MissingSettings -Config (Read-ConfigFile -StateDir $state) -Missing $missing
        'saved'
    }
}

# The firewall rule, when the home network may reach the bridge.
if ($lanChosen -and -not ($Lan -and $hostIsLocal)) {
    $spec = Get-FirewallSpec -Port $effectivePort -Node $node.Path
    $existing = @(Get-ExistingFirewallRules)
    if ($existing.Count -eq 1 -and (Test-FirewallRuleMatches -Existing $existing[0] -Spec $spec)) {
        [void]$already.Add('The firewall rule "' + $spec.DisplayName + '" is in place')
    } else {
        $cmd = Format-FirewallCommand -Spec $spec
        $full = $(if ($existing.Count -gt 0) { 'Remove-NetFirewallRule -DisplayName ''' + $spec.DisplayName + '''; ' } else { '' }) + $cmd
        $elevate = -not ($Yes -or $NoElevate)
        $how = if (Test-IsAdmin) { '' } elseif ($elevate) { ' Windows will ask for administrator approval once, for this command only.' } else { ' It needs an administrator PowerShell: the command is printed at the end for you to run.' }
        Add-Step 'Add the firewall rule for your phone' ('Inbound, TCP port ' + $effectivePort + ', Private networks only, from your own subnet only, for this Node.js only.' + $how + $(if ($whatIf) { "`n> " + $cmd } else { '' })) {
            if (Test-IsAdmin) {
                foreach ($e in $existing) { Remove-NetFirewallRule -Name $e.Rule.Name }
                $splat = @{}
                foreach ($k in $spec.Keys) { $splat[$k] = $spec[$k] }
                New-NetFirewallRule @splat | Out-Null
                return 'added'
            }
            if ($elevate) {
                try {
                    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($full))
                    Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded)
                } catch { }
                $now = @(Get-ExistingFirewallRules)
                if ($now.Count -eq 1 -and (Test-FirewallRuleMatches -Existing $now[0] -Spec $spec)) { return 'added' }
            }
            [void]$forYou.Add($full)
            'not added: it needs an administrator (the command is below)'
        }
    }
}

# Dictation.
if ($doDictation) {
    $venvPy = Join-Path $speechHome '.venv\Scripts\python.exe'
    $req = Get-RequirementsFile -SttDir $sttDir
    if ((Test-Path -LiteralPath $venvPy) -and (Test-PinnedPackages -Python $venvPy -File $req.File)) {
        [void]$already.Add('Dictation is installed')
    } else {
        $how = if ($req.Hashes) { 'every package checked against its hash' } else { 'versions pinned in ' + (Split-Path $req.File -Leaf) }
        Add-Step 'Install dictation' ('A Python 3.12 environment in ' + $speechHome + '\.venv with the speech server''s packages, from pypi.org only (' + $how + '; ready-built packages, no build scripts). Several GB. The speech models (about 500 MB) download the first time you dictate; their licences: docs\MODELS.md.') {
            if (-not (Test-Path -LiteralPath $venvPy)) {
                New-Item -ItemType Directory -Force $speechHome | Out-Null
                & $python -m venv (Join-Path $speechHome '.venv')
                if ($LASTEXITCODE -ne 0) { throw 'Could not create the Python environment.' }
            }
            $pipArgs = Get-PipArguments -File $req.File -Hashes $req.Hashes
            & $venvPy @pipArgs | ForEach-Object { Write-Host ('      ' + $_) }
            if ($LASTEXITCODE -ne 0) { throw 'pip could not install the packages (see its output above). Run setup again to retry.' }
            'installed'
        }
    }
}

# The computer voice.
if ($doTts) {
    $setupSh = Join-Path $root 'bridge\tts\setup.sh'
    $commit = [regex]::Match([IO.File]::ReadAllText($setupSh), '(?m)^COMMIT=([0-9a-f]{40})').Groups[1].Value
    $hasDistro = @(Get-WslDistros) -contains $DistroName
    $ready = $false
    if ($hasDistro) {
        # git runs as the checkout's owner, its errors stay in the distro, and no answer means "not installed".
        $ready = Test-VoiceServerReady -Install (Get-VoiceServerInstall -Distro $DistroName) -Commit $commit
    }
    if ($ready) {
        [void]$already.Add('The computer voice is installed in the WSL distro "' + $DistroName + '"')
    } else {
        $location = if ($WslLocation) { $WslLocation } else { Join-Path $env:LOCALAPPDATA ('cuff-code\wsl\' + $DistroName) }
        $make = if ($hasDistro) { 'The WSL distro "' + $DistroName + '" exists and is used as it is.' } else { 'A new WSL distro "' + $DistroName + '" (Ubuntu 24.04) in ' + $location + '.' }
        Add-Step 'Install the computer voice' ($make + ' bridge\tts\setup.sh runs in it as root: Ubuntu''s audio packages, the uv installer and the Tontaube server (both pinned), owned by an unprivileged user. Several GB; the voice models download on first use. Model licence: docs\MODELS.md.') {
            if (-not $hasDistro) {
                New-Item -ItemType Directory -Force -Path (Split-Path $location -Parent) | Out-Null
                & wsl.exe --install Ubuntu-24.04 --name $DistroName --location $location --no-launch
                if ($LASTEXITCODE -ne 0) { throw 'WSL could not create the distro (see above).' }
            }
            # Given to bash on its standard input byte for byte (Invoke-WithInput), not piped: PowerShell adds a CR LF to
            # what it pipes, and bash would run that lone CR as one more command and fail after everything else worked.
            $code = Invoke-WithInput -FilePath 'wsl.exe' -Arguments @('-d', $DistroName, '-u', 'root', '--', 'bash', '-s') -Text ([IO.File]::ReadAllText($setupSh))
            if ($code -ne 0) { throw ('The setup script in WSL failed (exit code ' + $code + ', see above). It is safe to run setup again.') }
            'installed'
        }
    }
}

# The plugin.
if ($doPlugin) {
    if (-not $pluginHave) { $pluginHave = Get-InstalledPlugin -Claude $claude.Source }
    if ($pluginHave) {
        [void]$already.Add('The Claude Code plugin (' + $pluginHave + ') is installed')
    } else {
        Add-Step 'Add the Claude Code plugin' ($pluginName + ', from this project''s marketplace on GitHub. Sessions that are already open pick it up when they start again.') {
            $listed = ((Invoke-Program -FilePath $claude.Source -Arguments @('plugin', 'marketplace', 'list')) -join "`n") -match '(?m)^\s*\W*\s*cuff-code\s*$'
            if (-not $listed) {
                $out = Invoke-Program -FilePath $claude.Source -Arguments @('plugin', 'marketplace', 'add', 'cmthoman-dev/cuff-code') -MergeErrors
                if ($LASTEXITCODE -ne 0) { throw ('Claude Code could not add the marketplace: ' + (($out | Select-Object -Last 2) -join ' ')) }
            }
            $out = Invoke-Program -FilePath $claude.Source -Arguments @('plugin', 'install', ($pluginName + '@cuff-code')) -MergeErrors
            if ($LASTEXITCODE -ne 0) { throw ('Claude Code could not install the plugin: ' + (($out | Select-Object -Last 2) -join ' ')) }
            'installed (' + $pluginName + ')'
        }
    }
}

# The logon task.
if ($doTask) {
    if ($taskHave) {
        [void]$already.Add('The logon task "Cuff Code bridge" exists')
    } else {
        $startPs1 = Get-StartScript -Root $root
        Add-Step 'Start the bridge when you sign in' ('A scheduled task "Cuff Code bridge" for your account, with no window: ' + $startPs1) {
            $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $startPs1 + '"')
            $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
            $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
            Register-ScheduledTask -TaskName 'Cuff Code bridge' -Action $action -Trigger $trigger -Settings $settings | Out-Null
            'added'
        }
    }
}

# Start or restart the bridge.
$running = Test-Port -Port $effectivePort
$settingsWillChange = $missing.Count -gt 0
if ($NoStart) {
    [void]$notes.Add('The bridge is not started (-NoStart).')
} elseif ($running -and -not $settingsWillChange) {
    [void]$already.Add('The bridge is running on port ' + $effectivePort)
} elseif ($running) {
    Add-Step 'Restart the bridge' 'It reads its settings when it starts. Claude chats it runs carry on.' {
        & $node.Path $startJs --restart | Out-Null
        if (Wait-Port -Port $effectivePort -Seconds 20) { 'running' } else { throw ('Nothing answers on port ' + $effectivePort + ': see bridge.log and bridge.err.log in ' + $state) }
    }
} else {
    Add-Step 'Start the bridge' ('In the background, on ' + $(if ($lanChosen) { 'your home network' } else { 'this computer only (127.0.0.1)' }) + ', port ' + $effectivePort + '. It makes its access token on the first start.') {
        & $node.Path $startJs | Out-Null
        if (Wait-Port -Port $effectivePort -Seconds 20) { 'running' } else { throw ('Nothing answers on port ' + $effectivePort + ': see bridge.log and bridge.err.log in ' + $state) }
    }
}

Write-Section 'The plan'
if ($plan.Count -eq 0) {
    Write-Host '  Nothing needed changing: this computer is already set up.'
} else {
    $n = 0
    foreach ($s in $plan) {
        $n++
        Write-Host ('  ' + $n + '. ' + $s.Name)
        foreach ($line in ($s.Detail -split "`n")) { Write-Wrapped -Text $line -Indent 5 }
    }
}
if ($already.Count -gt 0) {
    Write-Host ''
    Write-Host '  Already in place:'
    foreach ($a in $already) { Write-Host ('    - ' + $a) }
}
foreach ($note in $notes) { Write-Host ''; Write-Wrapped -Text ('Note: ' + $note) -Indent 2 }

if ($whatIf) {
    Write-Host ''
    Write-Host ('-WhatIf: ' + $plan.Count + ' step(s) would change something. Nothing was changed.')
    exit 0
}

# ---- 4. the go-ahead, then all of it without stopping ---------------------------------------------------------
if ($plan.Count -gt 0 -and -not $Yes) {
    Write-Host ''
    if (-not (Read-YesNo -Question 'Go ahead?' -Default $true -Plain)) {
        Write-Host 'Nothing was changed.'
        exit 0
    }
}

$failed = $null
if ($plan.Count -gt 0) {
    Write-Section 'Setting up'
    $n = 0
    foreach ($s in $plan) {
        $n++
        Write-Host ('  [' + $n + '/' + $plan.Count + '] ' + $s.Name + ' ...')
        try {
            $result = (& $s.Do | Select-Object -Last 1)
            Write-Host ('        ' + $result)
        } catch {
            $failed = $s.Name + ': ' + $_.Exception.Message
            Write-Problem $failed
            break
        }
    }
}
if ($failed) {
    Write-Host ''
    Write-Problem 'Setup stopped at that step. What was done before it stays done; run setup again once it is sorted out: finished steps are skipped.'
    exit 1
}

# ---- 5. the check, and the pairing page ------------------------------------------------------------------------
$bridgeUp = Test-Port -Port $effectivePort
$health = $null
if ($bridgeUp) {
    Write-Section 'Checking the installation'
    $health = Get-DoctorSummary -Lines @(Invoke-Program -FilePath $node.Path -Arguments @($startJs, '--doctor', '--fast') -MergeErrors)
    foreach ($line in $health.Problems) { Write-Host ('  ' + $line) }
    Write-Host ('  Health check: ' + $health.Ok + ' passed, ' + $health.Warn + ' warning(s), ' + $health.Fail + ' failed.' + $(if ($health.Warn + $health.Fail -gt 0) { ' The full list: node "' + $startJs + '" --doctor' } else { '' }))
}
$opened = $false
if ($bridgeUp -and -not $NoBrowser -and $plan.Count -gt 0) {
    & $node.Path $startJs --setup | Out-Null
    $opened = $true
}

# ---- what happened ------------------------------------------------------------------------------------------------
$took = (Get-Date) - $began
Write-Host ''
if ($plan.Count -eq 0) { Write-Host 'Nothing needed changing: this computer is already set up.' }
else { Write-Host ('Setup finished in ' + $(if ($took.TotalMinutes -ge 1) { ([int][Math]::Floor($took.TotalMinutes)).ToString() + ' min ' } else { '' }) + $took.Seconds + ' s. ' + $plan.Count + ' step(s) done.') }
if ($forYou.Count -gt 0) {
    Write-Host ''
    Write-Host 'One step is left for you. Open PowerShell as administrator and run:'
    foreach ($c in $forYou) { Write-Host ('  ' + $c) }
    Write-Host 'Until then the phone cannot reach the bridge.'
}
Write-Host ''
Write-Host 'Next'
Write-Host '  1. Install the phone and watch apps: docs\SETUP.md, "Install and pair".'
if ($opened) { Write-Host '  2. The pairing page is open in your browser: press Show pairing code and scan it with the Cuff Code phone app.' }
else { Write-Host '  2. Open the pairing page, press Show pairing code and scan it with the Cuff Code phone app:' }
Write-Host ('     node "' + $startJs + '" --setup')
Write-Host ''
Write-Host ('Check it any time:  node "' + $startJs + '" --doctor')
Write-Host ('Remove it:          ' + (Join-Path $root 'uninstall.ps1') + '  (-WhatIf shows what it would do)')
