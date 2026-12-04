<#
.SYNOPSIS
    Removes what install.ps1 (and docs\SETUP.md) set up for Cuff Code. It asks before each step;
    -WhatIf shows every step and changes nothing.

.DESCRIPTION
    In this order, each its own question:
      1. stops the bridge (its own stop: only the process named in the bridge folder's bridge.pid), and the
         speech server it started, when that is this repository's;
      2. removes the firewall rule "Cuff Code bridge (LAN)" (by that exact name; needs an administrator:
         when this is not one, the command to run elevated is printed instead);
      3. removes the scheduled task "Cuff Code bridge", if you made one from the docs (that exact name);
      4. deletes data, only when asked for with its own switch (with -Yes nothing is deleted unless its
         switch is given; without -Yes you are asked for each, switch or not):
           -RemoveState   the bridge folder: token, voiceprint, logs, setup key, saved logins
           -RemoveSpeech  the speech server's Python environment, the downloaded speaker model and the
                          Hugging Face models listed in bridge\stt\models.json (other programs may use those)
           -RemoveDistro  the WSL distro of the computer voice, and everything in it
      5. tells you how to uninstall the two apps and the plugin.

    It deletes only the exact folders it expects (full real paths are compared; no wildcards; never a drive
    root, your profile or a system folder; a link on the way is refused; links inside a folder are removed
    as links, never followed, so your Claude projects folder, which saved logins link to, is not touched).
    It never touches the Claude Code login in %USERPROFILE%\.claude.

.PARAMETER Yes
    Answer yes to the steps that do not delete data, and to a deletion whose switch is given.
.PARAMETER KeepFirewallRule
    Leave the firewall rule alone (step 2).
.PARAMETER KeepTask
    Leave the scheduled task alone (step 3).
.PARAMETER StateDir
    The bridge's folder (default: CUFF_STATE_DIR, else %USERPROFILE%\.cuffcode).
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$Yes,
    [switch]$RemoveState,
    [switch]$RemoveSpeech,
    [switch]$RemoveDistro,
    [switch]$KeepFirewallRule,
    [switch]$KeepTask,
    [string]$StateDir = '',
    [string]$NodePath = '',
    [string]$DistroName = ''
)

$ErrorActionPreference = 'Stop'
if (-not $PSCommandPath) { throw 'Run uninstall.ps1 as a file from the repository folder (not piped or pasted into PowerShell).' }
if ($PSVersionTable.PSVersion.Major -ge 6 -and -not $IsWindows) { throw 'uninstall.ps1 is for Windows.' }
$root = $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $root 'bridge\bridge.js'))) { throw 'bridge\bridge.js is not next to uninstall.ps1: run it from the repository folder.' }
. (Join-Path $root 'scripts\common.ps1')
Initialize-Steps -Yes ([bool]$Yes) -WhatIf ([bool]$WhatIfPreference)

$state = Get-StateDir -Override $StateDir
if ($StateDir) { $env:CUFF_STATE_DIR = $state }
# An install from before the rename (Claude Watch) not yet moved: its folder is the bridge's, so that is
# the one to stop the bridge by and to delete. The migration (bridge\migrate-from-claude-watch.js) is for
# keeping it; this is for removing it.
$legacy = Get-LegacyState
if (-not $StateDir -and -not $env:CUFF_STATE_DIR -and $legacy.Status -eq 'pending') {
    $state = $legacy.Old
    Write-Host ('Found the folder from before the rename (Claude Watch): ' + $state + '. That is the one this removes.')
}
$sttDir = Join-Path $root 'bridge\stt'
$config = Read-ConfigFile -StateDir $state
$cfgGet = {
    param($k)
    $names = @($k)
    if ($legacy.Status -eq 'pending') { $names += ($k -replace '^CUFF_', 'CLAUDE_WATCH_') }  # a config.json not yet migrated
    foreach ($n in $names) { if ($config.Valid -and ($config.Data.PSObject.Properties.Name -contains $n)) { return [string]$config.Data.$n } }
    return ''
}
$port = 8477
if (& $cfgGet 'CUFF_PORT') { $port = [int](& $cfgGet 'CUFF_PORT') }
if ($env:CUFF_PORT) { $port = [int]$env:CUFF_PORT }
$sttPort = 8791
if (& $cfgGet 'CUFF_STT_PORT') { $sttPort = [int](& $cfgGet 'CUFF_STT_PORT') }
if ($env:CUFF_STT_PORT) { $sttPort = [int]$env:CUFF_STT_PORT }
if (-not $DistroName) { $DistroName = if ($env:CUFF_TTS_DISTRO) { $env:CUFF_TTS_DISTRO } elseif (& $cfgGet 'CUFF_TTS_DISTRO') { & $cfgGet 'CUFF_TTS_DISTRO' } else { 'tontaube' } }

Write-Host 'Cuff Code uninstall'
Write-Host ('Bridge folder: ' + $state)
if ($WhatIfPreference) { Write-Host '(-WhatIf: showing what would happen; nothing will be changed.)' }

# A deletion is asked for on its own. With -Yes, only when its switch was given.
function Confirm-Deletion {
    param([string]$Title, [string]$Why, [bool]$Switch, [string]$SwitchName)
    if ($script:CW.Yes -and -not $Switch -and -not $script:CW.WhatIf) {
        Write-Host ''
        Write-Host ('== ' + $Title)
        Write-Host ('   Not deleted: add ' + $SwitchName + ' to delete this without being asked.')
        return $false
    }
    return (Confirm-Step -Title $Title -Why $Why)
}

# ---- 1. stop the bridge and the speech server -------------------------------------------------------------------
$node = Find-Node -Hint $NodePath -Config $config
$startJs = Join-Path $root 'bridge\start.js'
$bridgeUp = Test-Port -Port $port
if (-not $bridgeUp) {
    Write-Done ('The bridge is not running (nothing on port ' + $port + ').')
} elseif (-not $node) {
    Write-Problem ('The bridge is running on port ' + $port + ' but Node.js was not found to stop it with. Stop it yourself (node bridge\start.js --stop), then run this again.')
} elseif (Confirm-Step -Title 'Stop the bridge' -Why ('Ends the bridge on port ' + $port + ' with its own stop (node bridge\start.js --stop): only the process named in ' + (Join-Path $state 'bridge.pid') + '. Claude chats it started carry on by themselves.') -Command 'node bridge\start.js --stop') {
    & $node.Path $startJs --stop
    Complete-Step
}

$sttPid = 0
if (Test-Port -Port $sttPort) {
    $conn = Get-NetTCPConnection -LocalPort $sttPort -State Listen -LocalAddress 127.0.0.1 -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) {
        $cim = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + [int]$conn.OwningProcess) -ErrorAction SilentlyContinue
        if ($cim -and $cim.CommandLine -and $cim.CommandLine.IndexOf((Join-Path $sttDir 'server.py'), [StringComparison]::OrdinalIgnoreCase) -ge 0) { $sttPid = [int]$conn.OwningProcess }
    }
}
if ($sttPid -gt 0) {
    if (Confirm-Step -Title 'Stop the speech server' -Why ('Ends process ' + $sttPid + ', the speech server of this repository (' + (Join-Path $sttDir 'server.py') + ') on port ' + $sttPort + '. It also holds files in its Python environment open.')) {
        Stop-Process -Id $sttPid -Force -Confirm:$false
        Complete-Step
    }
} else {
    Write-Done 'No speech server of this repository is running.'
}

# ---- 2. the firewall rule -----------------------------------------------------------------------------------------------
# The rule under its name now, and under the one before the rename (Claude Watch).
$ruleNames = @($script:FirewallRuleName, $script:OldFirewallRuleName)
if ($KeepFirewallRule) {
    Write-Done 'Leaving the firewall rule alone (-KeepFirewallRule).'
} else {
    foreach ($ruleName in $ruleNames) {
        $rules = @(Get-ExistingFirewallRules -Name $ruleName)
        if ($rules.Count -eq 0) {
            Write-Done ('No firewall rule named "' + $ruleName + '".')
            continue
        }
        $cmd = 'Remove-NetFirewallRule -DisplayName ''' + $ruleName + ''''
        if (-not (Test-IsAdmin)) {
            Write-Host ''
            Write-Host ('== Remove the firewall rule "' + $ruleName + '"')
            Write-Host '   This needs administrator rights, and this window does not have them (it does not raise itself).'
            Write-Host '   Open PowerShell as administrator and run:'
            Write-Host ('   ' + $cmd)
            [void]$script:CW.ForYou.Add($cmd)
        } elseif (Confirm-Step -Title ('Remove the firewall rule "' + $ruleName + '"') -Why 'Closes the hole for your phone: only the rule with exactly this name is removed, no other rule.' -Command $cmd) {
            foreach ($r in $rules) { Remove-NetFirewallRule -Name $r.Rule.Name }
            Complete-Step
        }
    }
}

# ---- 3. the logon task from the docs ------------------------------------------------------------------------------
# The task under its name now, and under the one before the rename (Claude Watch).
if ($KeepTask) {
    Write-Done 'Leaving the scheduled task alone (-KeepTask).'
} else {
    foreach ($taskName in @($script:TaskName, $script:OldTaskName)) {
        $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -eq $taskName } | Select-Object -First 1
        if (-not $task) {
            Write-Done ('No scheduled task named "' + $taskName + '".')
            continue
        }
        $action = (($task.Actions | ForEach-Object { $_.Execute + ' ' + $_.Arguments }) -join '; ')
        if (Confirm-Step -Title ('Remove the scheduled task "' + $taskName + '"') -Why ('The logon task from docs\SETUP.md. It runs: ' + $action) -Command ('Unregister-ScheduledTask -TaskName "' + $taskName + '"')) {
            Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
            Complete-Step
        }
    }
}

# ---- 4. data ---------------------------------------------------------------------------------------------------------------
# The bridge folder
$stateCheck = Test-SafeDeletePath -Path $state -Expected $state
$hasMarker = (Test-Path -LiteralPath (Join-Path $state 'token')) -or (Test-Path -LiteralPath (Join-Path $state 'config.json')) -or (Test-Path -LiteralPath (Join-Path $state 'setup-key')) -or (Test-Path -LiteralPath (Join-Path $state 'bridge.pid'))
if (-not (Test-Path -LiteralPath $state)) {
    Write-Done 'There is no bridge folder.'
} elseif (-not $stateCheck.Ok) {
    Write-Problem ('The bridge folder is not deleted: ' + $stateCheck.Reason)
} elseif ((Split-Path $state -Leaf) -notin @('.cuffcode', '.claude-watch') -and -not $hasMarker) {
    Write-Problem ('The bridge folder is not deleted: ' + $state + ' has no token, config.json or setup-key in it and is not named .cuffcode, so it does not look like the bridge''s.')
} else {
    $links = @(Find-Links -Path $state)
    $why = "Deletes $state and everything in it: the access token (the phone and watch must be paired again after a new install), your voiceprint, the logs, the setup key, saved logins of further accounts.`nThis cannot be undone."
    if ($links.Count -gt 0) { $why += "`nLinks inside it are removed as links; what they point to (your Claude projects) is not touched:`n  " + ($links -join "`n  ") }
    if (Confirm-Deletion -Title 'Delete the bridge folder (token, voiceprint, logs, logins)' -Why $why -Switch ([bool]$RemoveState) -SwitchName '-RemoveState') {
        foreach ($m in (Remove-OwnedFolder -Path $state -Expected $state)) { Write-Host ('   ' + $m) }
        Write-Done 'Deleted.'
        Complete-Step
        # The link the migration left at the old name now leads nowhere: remove the link itself.
        $leftOver = Get-Item -LiteralPath $legacy.Old -Force -ErrorAction SilentlyContinue
        if ($legacy.Status -eq 'linked' -and $leftOver -and ($leftOver.Attributes -band [IO.FileAttributes]::ReparsePoint) -and -not (Test-Path -LiteralPath $state)) {
            [IO.Directory]::Delete($legacy.Old)
            Write-Done ('Removed the link ' + $legacy.Old + ' (it led to the folder just deleted).')
        }
    }
}

# The speech server's environment, the speaker model, the Hugging Face models
$venv = Join-Path $sttDir '.venv'
if (-not (Test-Path -LiteralPath $venv)) {
    Write-Done 'There is no speech environment (bridge\stt\.venv).'
} else {
    $check = Test-SafeDeletePath -Path $venv -Expected (Join-Path $sttDir '.venv') -MustContain 'pyvenv.cfg'
    if (-not $check.Ok) { Write-Problem ('The speech environment is not deleted: ' + $check.Reason) }
    elseif (Confirm-Deletion -Title 'Delete the speech server''s Python environment' -Why ('Deletes ' + $venv + ' (several GB). Dictation stops working until install.ps1 -Dictation is run again.') -Switch ([bool]$RemoveSpeech) -SwitchName '-RemoveSpeech') {
        Remove-OwnedFolder -Path $venv -Expected (Join-Path $sttDir '.venv') -MustContain 'pyvenv.cfg' | Out-Null
        Write-Done 'Deleted.'
        Complete-Step
    }
}

$pins = $null
try { $pins = [IO.File]::ReadAllText((Join-Path $sttDir 'models.json')) | ConvertFrom-Json } catch { }
$speaker = $null
if ($pins) { $speaker = Join-Path $sttDir ($pins.speaker.file -replace '/', '\') }
if ($speaker -and (Test-Path -LiteralPath $speaker -PathType Leaf)) {
    if (Confirm-Deletion -Title 'Delete the voice-match speaker model' -Why ('Deletes the one file ' + $speaker + ' (29 MB). It downloads again, and is checked against its SHA-256, when Voice match is set up.') -Switch ([bool]$RemoveSpeech) -SwitchName '-RemoveSpeech') {
        if ((Split-Path $speaker -Parent) -ine (Join-Path $sttDir 'models')) { throw 'unexpected model path' }
        Remove-Item -LiteralPath $speaker -Force -Confirm:$false
        $dir = Split-Path $speaker -Parent
        if ((Test-Path -LiteralPath $dir) -and -not (Get-ChildItem -LiteralPath $dir -Force)) { Remove-Item -LiteralPath $dir -Force -Confirm:$false }
        Write-Done 'Deleted.'
        Complete-Step
    }
} else {
    Write-Done 'There is no downloaded speaker model.'
}

$hub = if ($env:HF_HUB_CACHE) { $env:HF_HUB_CACHE } elseif ($env:HF_HOME) { Join-Path $env:HF_HOME 'hub' } else { Join-Path $HOME '.cache\huggingface\hub' }
$hfFolders = @()
if ($pins) {
    foreach ($m in $pins.huggingface) {
        $f = Join-Path $hub ('models--' + ($m.repo -replace '/', '--'))
        if (Test-Path -LiteralPath $f) { $hfFolders += $f }
    }
}
if ($hfFolders.Count -eq 0) {
    Write-Done 'None of the speech models are in the Hugging Face cache.'
} else {
    $why = "Deletes these folders from the Hugging Face cache (the speech models Whisper and the punctuation model):`n  " + ($hfFolders -join "`n  ") + "`nOther programs on this computer may use the same cached models; they would download them again."
    if (Confirm-Deletion -Title 'Delete the downloaded speech models' -Why $why -Switch ([bool]$RemoveSpeech) -SwitchName '-RemoveSpeech') {
        foreach ($f in $hfFolders) { Remove-OwnedFolder -Path $f -Expected $f -MustContain 'snapshots' | Out-Null }
        Write-Done 'Deleted.'
        Complete-Step
    }
}

# The WSL distro
if (-not (Test-DistroName $DistroName)) {
    Write-Problem ('The WSL distro name "' + $DistroName + '" is not a valid name; nothing is done about it.')
} else {
    $distros = @(Get-WslDistros)
    if ($distros -notcontains $DistroName) {
        Write-Done ('There is no WSL distro named "' + $DistroName + '".')
    } else {
        $why = "Unregisters the WSL distro `"$DistroName`": the computer voice server, its models and EVERYTHING else stored in that distro are deleted. This cannot be undone.`nIf you put other things in it, copy them out first."
        $go = $false
        if ($script:CW.Yes -and -not $RemoveDistro -and -not $script:CW.WhatIf) {
            Write-Host ''
            Write-Host '== Delete the WSL distro'
            Write-Host '   Not deleted: add -RemoveDistro to delete it without being asked.'
        } elseif (Confirm-Step -Title ('Delete the WSL distro "' + $DistroName + '"') -Why $why -Command ('wsl --unregister ' + $DistroName)) {
            $go = $true
            if (-not $script:CW.Yes) {
                try { $typed = Read-Host ('   Type the distro name (' + $DistroName + ') to confirm') } catch { $typed = '' }
                $go = ($typed -eq $DistroName)
                if (-not $go) { Write-Host '   Skipped (the name did not match).' }
            }
        }
        if ($go) {
            & wsl.exe --unregister $DistroName
            if ($LASTEXITCODE -ne 0) { throw 'wsl --unregister failed (see above).' }
            Write-Done 'Deleted.'
            Complete-Step
        }
    }
}

# ---- what is left for you ----------------------------------------------------------------------------------------------------
Write-Host ''
if ($WhatIfPreference) { Write-Host ('WhatIf: ' + $script:CW.Would + ' step(s) would change something. Nothing was changed.') }
elseif ($script:CW.Changed -eq 0 -and $script:CW.ForYou.Count -eq 0) { Write-Host 'Nothing needed removing.' }
else { Write-Host ('Done. Changed ' + $script:CW.Changed + ' thing(s).') }
if ($script:CW.ForYou.Count -gt 0) {
    Write-Host ''
    Write-Host 'To run yourself, in an administrator PowerShell (this window is not one):'
    foreach ($c in $script:CW.ForYou) { Write-Host ('  ' + $c) }
}
Write-Host ''
Write-Host 'Still yours to remove, if you installed them:'
Write-Host '  - the Cuff Code app on the phone (Settings > Apps > Cuff Code > Uninstall) and on the watch (its Settings > Apps, or: adb uninstall dev.cuffcode)'
Write-Host '  - the Claude Code plugin:  claude plugin uninstall cuff-code'
Write-Host '  - Windows'' own firewall rules for node.exe, if Windows asked you and you allowed it (Windows Defender Firewall > Inbound rules); this script does not touch rules it did not make'
Write-Host 'Your Claude Code login (%USERPROFILE%\.claude) is not touched.'
