<#
.SYNOPSIS
    Removes what install.ps1 (and docs\SETUP.md) set up for Cuff Code. It asks before each step;
    -WhatIf shows every step and changes nothing.

.DESCRIPTION
    In this order, each its own question:
      1. stops the bridge (its own stop: only the process named in the bridge folder's bridge.pid), the MCP server
         if you turned it on (only the process named in mcp.pid), and the speech server it started, when that is
         this repository's;
      2. removes the firewall rule "Cuff Code bridge (LAN)" (by that exact name; needs an administrator:
         when this is not one, the command to run elevated is printed instead);
      3. removes the scheduled task "Cuff Code bridge", if you made one from the docs (that exact name);
      4. deletes data, only when asked for with its own switch (with -Yes nothing is deleted unless its
         switch is given; without -Yes you are asked for each, switch or not):
           -RemoveMcp     the MCP server's sign-ins (the mcp folder in the bridge folder: approved clients, their
                          tokens, its certificate); every client must be approved again. -RemoveState includes it
           -RemoveState   the bridge folder: token, voiceprint, logs, setup key, saved logins
           -RemoveSpeech  the speech server's Python environment, the downloaded speaker model and the
                          Hugging Face models listed in bridge\stt\models.json (other programs may use those)
           -RemoveDistro  the WSL distro of the computer voice, and everything in it
      5. tells you how to uninstall the two apps and the plugin, and what of the MCP server is yours to remove
         (the public route to it, the connector in Claude).

    It deletes only the exact folders it expects (full real paths are compared; no wildcards; never a drive
    root, your profile or a system folder; a link on the way is refused; links inside a folder are removed
    as links, never followed, so your Claude projects folder, which saved logins link to, is not touched).
    It never touches the Claude Code login in %USERPROFILE%\.claude.

    Each deletion is done on its own: one that fails is reported and the ones after it still run, and the script
    then ends with exit code 1. A folder whose files were all deleted but which another program still has open
    (so Windows does not let the empty folder itself be removed) is left with a warning that says so; it is safe
    to delete later.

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
    [switch]$RemoveMcp,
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
# The long name, as other programs report it (the speech server's command line): the script may have been started
# through a short one (C:\PROGRA~1\...).
$root = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
if (-not (Test-Path -LiteralPath (Join-Path $root 'bridge\bridge.js'))) { throw 'bridge\bridge.js is not next to uninstall.ps1: run it from the repository folder.' }
. (Join-Path $root 'scripts\common.ps1')
Initialize-Steps -Yes ([bool]$Yes) -WhatIf ([bool]$WhatIfPreference)

$state = Get-StateDir -Override $StateDir
if ($StateDir) { $env:CUFF_STATE_DIR = $state }
$sttDir = Join-Path $root 'bridge\stt'
# The speech environment and the speaker model are in the speech home (bridge\stt in a clone, <install folder>\stt
# in a release install, or where config.json says); the code (server.py, models.json) is in this copy.
$config = Read-ConfigFile -StateDir $state
$speechHome = Get-SpeechHome -Root $root -Config $config
$cfgGet = {
    param($k)
    if ($config.Valid -and ($config.Data.PSObject.Properties.Name -contains $k)) { return [string]$config.Data.$k }
    return ''
}
$port = 8477
if (& $cfgGet 'CUFF_PORT') { $port = [int](& $cfgGet 'CUFF_PORT') }
if ($env:CUFF_PORT) { $port = [int]$env:CUFF_PORT }
$sttPort = 8791
if (& $cfgGet 'CUFF_STT_PORT') { $sttPort = [int](& $cfgGet 'CUFF_STT_PORT') }
if ($env:CUFF_STT_PORT) { $sttPort = [int]$env:CUFF_STT_PORT }
# The MCP server (docs\MCP.md): optional, on only when config.json sets CUFF_MCP_URL.
$mcpUrl = & $cfgGet 'CUFF_MCP_URL'
$mcpPort = 8479
if (& $cfgGet 'CUFF_MCP_PORT') { $mcpPort = [int](& $cfgGet 'CUFF_MCP_PORT') }
if ($env:CUFF_MCP_PORT) { $mcpPort = [int]$env:CUFF_MCP_PORT }
$mcpDir = Join-Path $state 'mcp'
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

# Each deletion runs on its own: one that fails is told and remembered, the ones after it still run, and the script
# ends with exit code 1. A folder emptied of everything but left because another program has it open is a warning.
$failedDeletions = New-Object System.Collections.ArrayList
$emptyLeft = New-Object System.Collections.ArrayList
function Invoke-Deletion {
    param([Parameter(Mandatory)][string]$What, [Parameter(Mandatory)][scriptblock]$Do)
    try { & $Do }
    catch {
        Write-Problem ($What + ': not done. ' + $_.Exception.Message)
        [void]$failedDeletions.Add($What + ': ' + $_.Exception.Message)
    }
}
function Write-Removed($Result) {
    foreach ($m in $Result.Said) { Write-Host ('   ' + $m) }
    if ($Result.EmptyLeft) {
        Write-Problem $Result.Note
        [void]$emptyLeft.Add($Result.Path)
    } else { Write-Done 'Deleted.' }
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

# The MCP server stops with the bridge; this is for one still running without it (started by hand, or the bridge
# was already gone). Only the process start.js noted in mcp.pid, and only while it holds the port.
if ($mcpUrl -and (Test-Port -Port $mcpPort)) {
    if (-not $node) {
        Write-Problem ('The MCP server is running on port ' + $mcpPort + ' but Node.js was not found to stop it with. Stop it yourself (node bridge\start.js --mcp-stop), then run this again.')
    } elseif (Confirm-Step -Title 'Stop the MCP server' -Why ('Ends the MCP server on port ' + $mcpPort + ' (node bridge\start.js --mcp-stop): only the process named in ' + (Join-Path $state 'mcp.pid') + '. Claude on other accounts can no longer reach your chats through it.') -Command 'node bridge\start.js --mcp-stop') {
        & $node.Path $startJs --mcp-stop
        Complete-Step
    }
} elseif ($mcpUrl) {
    Write-Done ('The MCP server is not running (nothing on port ' + $mcpPort + ').')
}

$sttPid = 0
if (Test-Port -Port $sttPort) {
    $conn = Get-NetTCPConnection -LocalPort $sttPort -State Listen -LocalAddress 127.0.0.1 -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) {
        $cim = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + [int]$conn.OwningProcess) -ErrorAction SilentlyContinue
        # This copy's server.py, or (after an update) another version's run by the shared environment in the speech home.
        if ($cim -and $cim.CommandLine -and ($cim.CommandLine.IndexOf((Join-Path $sttDir 'server.py'), [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
                ($cim.CommandLine.IndexOf((Join-Path $speechHome '.venv\'), [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $cim.CommandLine -match 'server\.py'))) { $sttPid = [int]$conn.OwningProcess }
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
$ruleNames = @($script:FirewallRuleName)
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
if ($KeepTask) {
    Write-Done 'Leaving the scheduled task alone (-KeepTask).'
} else {
    foreach ($taskName in @($script:TaskName)) {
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
# The MCP server's sign-ins, on their own (the bridge folder, if it is deleted below, takes them with it anyway)
if (Test-Path -LiteralPath $mcpDir) {
    $check = Test-SafeDeletePath -Path $mcpDir -Expected (Join-Path $state 'mcp')
    if (-not $check.Ok) { Write-Problem ('The MCP server''s sign-ins are not deleted: ' + $check.Reason) }
    elseif (Confirm-Deletion -Title 'Delete the MCP server''s sign-ins' -Why ("Deletes $mcpDir`: the clients you approved, their tokens and the MCP server's own certificate. Every Claude that connects must be approved again.`nThis cannot be undone.") -Switch ([bool]($RemoveMcp -or $RemoveState)) -SwitchName '-RemoveMcp') {
        Invoke-Deletion 'Delete the MCP server''s sign-ins' {
            Write-Removed (Remove-OwnedFolder -Path $mcpDir -Expected (Join-Path $state 'mcp'))
            Complete-Step
        }
    }
}

# The bridge folder
$stateCheck = Test-SafeDeletePath -Path $state -Expected $state
$hasMarker = (Test-Path -LiteralPath (Join-Path $state 'token')) -or (Test-Path -LiteralPath (Join-Path $state 'config.json')) -or (Test-Path -LiteralPath (Join-Path $state 'setup-key')) -or (Test-Path -LiteralPath (Join-Path $state 'bridge.pid'))
if (-not (Test-Path -LiteralPath $state)) {
    Write-Done 'There is no bridge folder.'
} elseif (-not $stateCheck.Ok) {
    Write-Problem ('The bridge folder is not deleted: ' + $stateCheck.Reason)
} elseif ((Split-Path $state -Leaf) -ne '.cuffcode' -and -not $hasMarker) {
    Write-Problem ('The bridge folder is not deleted: ' + $state + ' has no token, config.json or setup-key in it and is not named .cuffcode, so it does not look like the bridge''s.')
} else {
    $links = @(Find-Links -Path $state)
    $why = "Deletes $state and everything in it: the access token (the phone and watch must be paired again after a new install), your voiceprint, the logs, the setup key, saved logins of further accounts.`nThis cannot be undone."
    if ($links.Count -gt 0) { $why += "`nLinks inside it are removed as links; what they point to (your Claude projects) is not touched:`n  " + ($links -join "`n  ") }
    if (Confirm-Deletion -Title 'Delete the bridge folder (token, voiceprint, logs, logins)' -Why $why -Switch ([bool]$RemoveState) -SwitchName '-RemoveState') {
        Invoke-Deletion 'Delete the bridge folder' {
            Write-Removed (Remove-OwnedFolder -Path $state -Expected $state)
            Complete-Step
        }
    }
}

# The speech server's environment, the speaker model, the Hugging Face models
$venv = Join-Path $speechHome '.venv'
if (-not (Test-Path -LiteralPath $venv)) {
    Write-Done ('There is no speech environment (' + $venv + ').')
} else {
    $check = Test-SafeDeletePath -Path $venv -Expected (Join-Path $speechHome '.venv') -MustContain 'pyvenv.cfg'
    if (-not $check.Ok) { Write-Problem ('The speech environment is not deleted: ' + $check.Reason) }
    elseif (Confirm-Deletion -Title 'Delete the speech server''s Python environment' -Why ('Deletes ' + $venv + ' (several GB). Dictation stops working until install.ps1 -Dictation is run again.') -Switch ([bool]$RemoveSpeech) -SwitchName '-RemoveSpeech') {
        Invoke-Deletion 'Delete the speech server''s Python environment' {
            Write-Removed (Remove-OwnedFolder -Path $venv -Expected (Join-Path $speechHome '.venv') -MustContain 'pyvenv.cfg')
            Complete-Step
        }
    }
}

$pins = $null
try { $pins = [IO.File]::ReadAllText((Join-Path $sttDir 'models.json')) | ConvertFrom-Json } catch { }
$speaker = $null
if ($pins) { $speaker = Join-Path $speechHome ($pins.speaker.file -replace '/', '\') }
if ($speaker -and (Test-Path -LiteralPath $speaker -PathType Leaf)) {
    if (Confirm-Deletion -Title 'Delete the voice-match speaker model' -Why ('Deletes the one file ' + $speaker + ' (29 MB). It downloads again, and is checked against its SHA-256, when Voice match is set up.') -Switch ([bool]$RemoveSpeech) -SwitchName '-RemoveSpeech') {
        Invoke-Deletion 'Delete the voice-match speaker model' {
            if ((Split-Path $speaker -Parent) -ine (Join-Path $speechHome 'models')) { throw 'unexpected model path' }
            Remove-Item -LiteralPath $speaker -Force -Confirm:$false
            $dir = Split-Path $speaker -Parent
            if ((Test-Path -LiteralPath $dir) -and -not (Get-ChildItem -LiteralPath $dir -Force)) { try { Remove-Item -LiteralPath $dir -Force -Confirm:$false } catch { } }
            Write-Done 'Deleted.'
            Complete-Step
        }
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
        foreach ($f in $hfFolders) {
            Invoke-Deletion ('Delete ' + $f) { Write-Removed (Remove-OwnedFolder -Path $f -Expected $f -MustContain 'snapshots') }
        }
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
            Invoke-Deletion ('Delete the WSL distro "' + $DistroName + '"') {
                & wsl.exe --unregister $DistroName
                if ($LASTEXITCODE -ne 0) { throw 'wsl --unregister failed (see above).' }
                Write-Done 'Deleted.'
                Complete-Step
            }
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
Write-Host '  - the Codex plugin:  codex plugin remove cuff-code@cuff-code-local  then  codex plugin marketplace remove cuff-code-local'
Write-Host '  - the Claude Code plugin:  claude plugin uninstall cuff-code@cuff-code   (cuff-code-pre@cuff-code if you installed the pre-release one)'
Write-Host '  - Windows'' own firewall rules for node.exe, if Windows asked you and you allowed it (Windows Defender Firewall > Inbound rules); this script does not touch rules it did not make'
if ($mcpUrl) {
    Write-Host ('  - the public route to the MCP server (' + $mcpUrl + '): the tunnel, reverse proxy or DNS name you set up for it')
    Write-Host '  - the Cuff Code connector in Claude on the accounts you connected (Settings > Connectors)'
}
Write-Host 'Your Claude Code login (%USERPROFILE%\.claude) is not touched.'
if ($emptyLeft.Count -gt 0) {
    Write-Host ''
    Write-Host 'Left behind, empty: safe to delete yourself later, once the program that has it open has ended:'
    foreach ($e in $emptyLeft) { Write-Host ('  ' + $e) }
}
if ($failedDeletions.Count -gt 0) {
    Write-Host ''
    Write-Problem 'Not everything asked for was deleted:'
    foreach ($e in $failedDeletions) { Write-Wrapped -Text ('- ' + $e) -Indent 2 }
    Write-Host 'Close what uses it and run this again: what is already gone is skipped.'
    exit 1
}
