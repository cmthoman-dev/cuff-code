<#
.SYNOPSIS
    Sets up the Cuff Code bridge on this Windows computer. Run it from an installed release or a clone of the
    repository; never pipe it from the web.

.DESCRIPTION
    Run with no options, it checks this computer, asks every question once at the start, shows what it is
    going to do, and then does it without stopping:

      1. Checks the CLIs you selected. Install them and sign in before running setup.
         Setup can install missing tools such as Node.js and git with winget if you agree.
      2. Lets you choose network access, startup plugins, Windows sign-in and speech options.
      3. Shows the plan and asks once whether to go ahead.
      4. Does it: keeps the bridge folder private to your account, saves your provider choices and missing settings
         in config.json, adds the firewall rule, sets up what you chose, starts the bridge, checks it, and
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
.PARAMETER Provider
    Claude, Codex or Both. Selecting Codex or Both makes local Codex history visible to paired watches and approved MCP readers.
.PARAMETER CodexPlugin
    Install a Codex SessionStart hook. Review it with /hooks in Codex.
.PARAMETER Plugin
    Add the Claude Code plugin: it starts the bridge with every Claude session and sends permission prompts to the watch.
.PARAMETER StartAtSignIn
    Add a logon task that starts the bridge when you sign in to Windows.
.PARAMETER Dictation
    Set up dictation on this computer (Python 3.12 environment; several GB).
.PARAMETER Tts
    Set up the natural computer voice in WSL (several GB). Its model weights have their own licence: docs\MODELS.md.
.PARAMETER McpUrl
    Optional, and off without it: also run the MCP server (docs\MCP.md), which lets a Claude on another account read
    your chats, at this public address (https://<name>). It is started with the bridge, listens on this computer only,
    and is reached from the internet only through a route you set up yourself (docs\MCP.md); every client needs your
    approval on this computer. Saved as CUFF_MCP_URL in config.json.
.PARAMETER InstallMissing
    Install what is missing (Node.js, git; Python 3.12 with -Dictation; never Claude Code) with winget, at the pinned
    versions, without asking (and accepts their licences for you).
.PARAMETER Port
    The bridge's port, saved in config.json if it has none yet (default 8477).
.PARAMETER StateDir
    The bridge's folder, for this run only (default %USERPROFILE%\.cuffcode). For trying the installer without touching your real one.
.PARAMETER ClaudePath
    Claude Code's program, claude.exe, or the folder it is in (default: found automatically).
.PARAMETER ClaudeConfigDir
    Claude Code's own folder, with its login, settings and chats (default: found automatically).
.PARAMETER ClaudeDesktopDir
    The Claude desktop app's data folder (default: found automatically; the app is optional).
.PARAMETER ConfigFile
    A JSON file with any of claudePath, claudeConfigDir, claudeDesktopDir, installDir, dataDir and toolsDir. An
    option given as well wins.
.PARAMETER InstallDir
    The folder to install Cuff Code in, when run from an unpacked release bundle (default %LOCALAPPDATA%\cuff-code).
.PARAMETER DataDir
    The folder for the dictation setup and the computer voice (default: the Cuff Code folder).
.PARAMETER ToolsDir
    The folder for Node.js, git and Python when setup installs them (default: each one's usual place).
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
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Plugin -McpUrl https://mcp.example.com
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$Yes,
    [switch]$Lan,
    [switch]$Plugin,
    [ValidateSet('Claude','Codex','Both')][string]$Provider,
    [switch]$CodexPlugin,
    [switch]$StartAtSignIn,
    [switch]$Dictation,
    [switch]$Tts,
    [string]$McpUrl = '',
    [switch]$InstallMissing,
    [int]$Port = 0,
    [string]$StateDir = '',
    [string]$ClaudePath = '',
    [string]$ClaudeConfigDir = '',
    [string]$ClaudeDesktopDir = '',
    [string]$ConfigFile = '',
    [string]$InstallDir = '',
    [string]$DataDir = '',
    [string]$ToolsDir = '',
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
$startJs = Join-Path $root 'bridge\start.js'

# Guided: no option says what to set up, so the questions are asked. Any option that makes a choice (or -Yes)
# means the caller has decided: nothing is asked but the go-ahead.
$guided = -not ($Yes -or $Lan -or $CodexPlugin -or $Plugin -or $StartAtSignIn -or $Dictation -or $Tts -or $McpUrl)
# The MCP server's public address: https and a host name, nothing more (it is the OAuth issuer, and the only name it answers).
if ($McpUrl -and -not (ConvertTo-McpUrl $McpUrl)) {
    Write-Host ''
    Write-Host ('  -McpUrl ' + $McpUrl.Trim() + ': give the public address as https://<name> (no path), e.g. https://mcp.example.com.')
    exit 1
}
$McpUrl = ConvertTo-McpUrl $McpUrl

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
# The speech server's environment goes in the speech home: bridge\stt in a clone; beside the versions
# (<install folder>\stt) in a release install, so an update keeps it; or where config.json says (Get-SpeechHome).
$speechHome = Get-SpeechHome -Root $root -Config $config

# The places a file names, where no option does.
if ($ConfigFile) {
    try { $named = Read-InstallFile -Path $ConfigFile } catch { Write-Problem ('-ConfigFile: ' + $_.Exception.Message + '.'); exit 1 }
    foreach ($k in @($named.Keys)) { if (-not (Get-Variable -Name $k -ValueOnly)) { Set-Variable -Name $k -Value $named[$k] } }
}

# What this copy is: a version of a release install, a git clone (the developer setup, which runs where it is), or a
# release's bundle unpacked somewhere, which setup installs, unless a release is installed already.
$releaseRoot = Get-ReleaseRoot -Root $root
$isClone = Test-Path -LiteralPath (Join-Path $root '.git')
$installRoot = if ($releaseRoot) { $releaseRoot } else { Get-InstallRoot -Config $config }
$installed = [bool]$releaseRoot -or ((-not $isClone) -and (Test-Path -LiteralPath (Join-Path $installRoot 'current')))
$doInstall = -not $isClone -and -not $installed
foreach ($p in 'InstallDir', 'DataDir', 'ToolsDir') {
    $given = (Get-Variable -Name $p -ValueOnly).Trim()
    if (-not $given) { continue }
    $ours = @($installRoot, $InstallDir) | Where-Object { $_ -match '^[A-Za-z]:[\\/]' }
    $sttSaved = Get-ConfigFolder -Config $config -Name 'CUFF_STT_HOME'
    if ($p -eq 'DataDir' -and $sttSaved) { $ours = @($ours) + (Split-Path $sttSaved -Parent) }
    $check = Test-InstallFolder -Path $given -Ours $(if ($p -eq 'InstallDir') { @($installRoot) } else { @($ours) })
    if (-not $check.Ok) { Write-Problem ('-' + $p + ' ' + $given + ': ' + $check.Reason + '.'); exit 1 }
    Set-Variable -Name $p -Value $check.Path
}
if ($InstallDir -and -not $doInstall -and $InstallDir -ine $installRoot) {
    if ($isClone) { Write-Problem ('-InstallDir is for a release. This is a git clone, which runs where it is (' + $root + '): clone it where you want it.') }
    else { Write-Problem ('Cuff Code is already installed in ' + $installRoot + ', and setup does not move it. Run setup without -InstallDir.') }
    exit 1
}
if ($doInstall -and $InstallDir) { $installRoot = $InstallDir }
$has = { param($k) $config.Data.PSObject.Properties.Name -contains $k }
$effectivePort = 8477
if (& $has 'CUFF_PORT') { $effectivePort = [int]$config.Data.CUFF_PORT } elseif ($Port -gt 0) { $effectivePort = $Port }
if ($env:CUFF_PORT) { $effectivePort = [int]$env:CUFF_PORT }

# ---- 1. Choose providers ----
$priorCodex = (& $has 'CUFF_CODEX') -and [string]$config.Data.CUFF_CODEX -eq '1'
$priorClaude = -not ((& $has 'CUFF_CLAUDE') -and [string]$config.Data.CUFF_CLAUDE -eq '0')
$codexBin = if ($env:CUFF_CODEX_BIN) { $env:CUFF_CODEX_BIN } elseif ((& $has 'CUFF_CODEX_BIN') -and $config.Data.CUFF_CODEX_BIN) { $config.Data.CUFF_CODEX_BIN } else { 'codex.exe' }
$codexCommand = Get-Command -Name $codexBin -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$providerChanges = [ordered]@{}
if (-not $Provider -and $guided -and $codexCommand -and -not ($ClaudePath -or $ClaudeConfigDir -or $ConfigFile)) {
    $defaultProvider = if (-not $priorClaude) { 2 } elseif ($priorCodex) { 3 } else { 1 }
    Write-Wrapped -Text 'Enabling Codex lets paired watches and approved MCP readers see your local Codex chats. It does not enable MCP or watch command approvals.'
    $Provider = @('Claude','Codex','Both')[(Read-Choice -Question 'Which chats should Cuff Code show?' -Options @('Claude only','Codex only','Claude and Codex') -Default $defaultProvider) - 1]
}
$useClaude = if ($Provider) { $Provider -ne 'Codex' } else { $priorClaude }
$useCodex = if ($Provider) { $Provider -ne 'Claude' } else { $priorCodex }
if (-not ($useClaude -or $useCodex)) { throw 'Select -Provider Claude, Codex or Both.' }
if ($useCodex -ne $priorCodex) { $providerChanges['CUFF_CODEX'] = [string][int]$useCodex }
if ($useClaude -ne $priorClaude) { $providerChanges['CUFF_CLAUDE'] = [string][int]$useClaude }
if ($Plugin -and -not $useClaude) { throw 'Use -CodexPlugin for Codex. -Plugin installs the Claude plugin.' }
if ($CodexPlugin -and -not $useCodex) { throw 'Select -Provider Codex or -Provider Both to use -CodexPlugin.' }
if ($useCodex) {
    Write-Section 'Codex'
    if (-not $codexCommand -or $codexCommand.Source -notlike '*.exe') { throw 'Install the Codex CLI and sign in first. If codex.exe is outside PATH, set CUFF_CODEX_BIN to its full path.' }
    $codexBin = $codexCommand.Source
    $codexVersion = & $codexBin --version
    if ($LASTEXITCODE -ne 0) { throw 'Could not run Codex. Check codex.exe --version.' }
    Write-Done "$codexVersion ($codexBin)"
    Write-Wrapped -Text 'Your paired watches and approved MCP readers can read Codex chats. Sign in with codex login if needed.'
    if ($env:CUFF_CODEX_BIN -and -not (& $has 'CUFF_CODEX_BIN')) { $providerChanges['CUFF_CODEX_BIN'] = $codexBin }
}
$claudeSettings = [ordered]@{}
if ($useClaude) {
Write-Section 'Looking for Claude Code'
Write-Wrapped -Text 'Use an existing Claude Code installation and login.'
$claudeHelp = 'Install Claude Code from ' + $script:Links.Claude + ', sign in (claude auth login), then run setup again. For Codex alone, use -Provider Codex.'
$claude = $null; $claudeDir = ''; $desktopDir = ''; $desktopPicked = $false; $claudePicked = $false
# Named with an option or in the file: that place and no other.
if ($ClaudePath) {
    $claude = Test-ClaudeProgram -Path $ClaudePath; $claudePicked = $true
    if (-not $claude.Ok) { Write-Problem ('Claude Code (' + $ClaudePath + '): ' + $claude.Reason + '.'); exit 1 }
}
if ($ClaudeConfigDir) {
    $check = Test-ClaudeFolder -Path $ClaudeConfigDir -Kind config
    if (-not $check.Ok) { Write-Problem ('Claude Code''s folder (' + $ClaudeConfigDir + '): ' + $check.Reason + '.'); exit 1 }
    $claudeDir = $check.Path
}
if ($ClaudeDesktopDir) {
    $check = Test-ClaudeFolder -Path $ClaudeDesktopDir -Kind desktop
    if (-not $check.Ok) { Write-Problem ('The Claude desktop app''s folder (' + $ClaudeDesktopDir + '): ' + $check.Reason + '.'); exit 1 }
    $desktopDir = $check.Path; $desktopPicked = $true
}
function Find-Claude {
    if (-not $script:claude -or -not $script:claude.Ok) { $script:claude = Find-ClaudeProgram -Config $config }
    if (-not $script:claudeDir) { $script:claudeDir = Find-ClaudeConfigDir -Config $config }
    if (-not $script:desktopDir) { $script:desktopDir = Find-ClaudeDesktopDir -Config $config }
}
# What is wrong, when setup cannot go on: no Claude Code, or one that was never started.
function Get-ClaudeLack {
    if ($script:claude.Ok) { return @('Claude Code is installed, but its login and settings folder was not found', ('Start Claude Code once and sign in (claude auth login), then run setup again.')) }
    return @('Claude Code was not found', $claudeHelp)
}
function Write-Claude {
    Write-Host ''
    if ($script:claude.Ok) { Write-Done ('Claude Code ' + $script:claude.Version + ': ' + $script:claude.Path) } else { Write-Problem 'Claude Code: not found.' }
    if ($script:claudeDir) { Write-Done ('Its login and settings: ' + $script:claudeDir) } else { Write-Problem 'Its login and settings: not found (they are made when you start Claude Code and sign in).' }
    if ($script:desktopDir) { Write-Done ('Claude desktop app (optional): ' + $script:desktopDir) } else { Write-Note 'Claude desktop app (optional): not found. Its own sessions and Projects will not show on the watch.' }
}
Find-Claude
Write-Claude
if ($guided) {
    $confirmed = $false
    # (A bound only for answers that come from a file, which could otherwise run out and repeat for ever.)
    for ($round = 0; -not $confirmed -and ($round -lt 10 -or -not [Console]::IsInputRedirected); $round++) {
        if ($claude.Ok -and $claudeDir) {
            $do = @('use', 'pick', 'cancel')[(Read-Choice -Question 'Are these right?' -Options @('Yes, use these', 'Choose other locations', 'Exit setup') -Default 1 -Unasked 1) - 1]
        } else {
            Write-Host ''
            $lack = Get-ClaudeLack
            Write-Wrapped -Text $lack[1]
            $do = @('pick', 'again', 'cancel')[(Read-Choice -Question ($lack[0] + '. What now?') -Options @('Choose a location', 'Retry auto-detection', 'Exit setup') -Default 1 -Unasked 3) - 1]
        }
        if ($do -eq 'cancel') { break }
        if ($do -eq 'use') { $confirmed = $true; break }
        if ($do -eq 'pick') {
            $p = Read-CheckedPath -Question 'Claude Code''s program: claude.exe, or the folder it is in.' -Current $claude.Path -Test { param($x) Test-ClaudeProgram -Path $x }
            if ($p) { $claude = Test-ClaudeProgram -Path $p; $claudePicked = $true }
            $p = Read-CheckedPath -Question 'Claude Code''s own folder, with its login and settings (usually .claude in your profile).' -Current $claudeDir -Test { param($x) Test-ClaudeFolder -Path $x -Kind config }
            if ($p) { $claudeDir = $p }
            $p = Read-CheckedPath -Question 'The Claude desktop app''s data folder (optional).' -Current $desktopDir -Test { param($x) Test-ClaudeFolder -Path $x -Kind desktop }
            if ($p) { $desktopDir = $p; $desktopPicked = $true }
        } else { Update-ProcessPath }
        Find-Claude
        Write-Claude
    }
    if (-not $confirmed) {
        Write-Host ''
        Write-Host 'Setup was cancelled. Nothing was changed.'
        if (-not ($claude.Ok -and $claudeDir)) { Write-Wrapped -Text (Get-ClaudeLack)[1] }
        exit 1
    }
} elseif (-not $claude.Ok -or -not $claudeDir) {
    Write-Host ''
    $lack = Get-ClaudeLack
    Write-Problem ($lack[0] + ', so setup stops here. Nothing was changed.')
    Write-Wrapped -Text ($lack[1] + ' If it is installed somewhere unusual, say where with -ClaudePath and -ClaudeConfigDir, or in a file with -ConfigFile.')
    exit 1
}
# What config.json has to say so that the bridge finds the same: nothing where it would anyway ('' takes a key out).
if ($claudePicked -or -not $env:CUFF_CLAUDE_BIN) {
    $onPath = Get-Command claude.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $claudeSettings['CUFF_CLAUDE_BIN'] = if ($onPath -and $onPath.Source -ieq $claude.Path) { '' } else { $claude.Path }
}
$usualDir = Join-Path $HOME '.claude'
$claudeSettings['CUFF_CLAUDE_CONFIG_DIR'] = if ($claudeDir -ieq $usualDir -and -not $env:CLAUDE_CONFIG_DIR) { '' } else { $claudeDir }
if ($desktopPicked) { $claudeSettings['CUFF_DESKTOP_DIR'] = if ($desktopDir -ieq (Find-ClaudeDesktopDir -Auto)) { '' } else { $desktopDir } }
foreach ($k in @($claudeSettings.Keys)) {
    $now = if (& $has $k) { [string]$config.Data.$k } else { '' }
    $chosen = switch ($k) { 'CUFF_CLAUDE_BIN' { $claude.Path } 'CUFF_CLAUDE_CONFIG_DIR' { $claudeDir } default { $desktopDir } }
    if ($now -ieq $claudeSettings[$k] -or ($now -and $now -ieq $chosen)) { $claudeSettings.Remove($k) }
}
if ($claudePicked) { $env:CUFF_CLAUDE_BIN = $claude.Path }
# The commands this run gives Claude Code (the plugin) go to that login.
if ($claudeDir -ieq $usualDir) { Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue } else { $env:CLAUDE_CONFIG_DIR = $claudeDir }

}

# ---- 1b. what else is installed ----------------------------------------------------------------------------------
$pins = Get-Prerequisites -Root $root
$winget = Get-WingetCommand
$node = $null; $git = $null; $python = $null
# Looks for each of them and returns the keys of what is missing ('node', 'git').
function Find-Required {
    $missing = New-Object System.Collections.ArrayList
    $script:node = Find-Node -Hint $NodePath -Config $config
    if (-not $script:node -or $script:node.Major -lt 18) { [void]$missing.Add('node') }
    $script:git = Get-Command git -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $script:git) { [void]$missing.Add('git') }
    return $missing
}
$need = @{
    node   = @('Node.js 18 or later', $script:Links.Node)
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
function Format-Names([string[]]$Keys) { return (($Keys | ForEach-Object { $pins[$_].Name }) -join ' and ') }
function Format-Pins([string[]]$Keys) { return (($Keys | ForEach-Object { $pins[$_].Name + ' ' + $pins[$_].Version }) -join ', ') }

Write-Section 'Checking this computer'
$lacking = @(Find-Required)
if ($node -and $node.Major -ge 18) { Write-Done ('Node.js ' + $node.Version) } elseif ($node) { Write-Note ('Node.js ' + $node.Version + ' is too old: 18 or later is needed.') } else { Write-Note 'Node.js: not found.' }
if ($git) { Write-Done ('Git ' + (((Invoke-Program -FilePath $git.Source -Arguments @('--version')) -join ' ').Trim() -replace '^git version\s*', '')) } else { Write-Note 'Git: not found.' }

# The two speech options: looked for always in a guided run (the question says when one is unavailable),
# and required when the option was given.
$pythonInstallable = $false
if ($guided -or $Dictation) {
    $python = Find-Python312
    $pythonInstallable = (-not $python) -and (@(Get-Installable @('python')).Count -eq 1)
    if ($python) { Write-Done 'Python 3.12 (for dictation)' }
    elseif ($Dictation) { $lacking += 'python' }
    elseif ($pythonInstallable) { Write-Note 'Python 3.12: not found. Setup can install it if you choose dictation.' }
    else { Write-Note ('Cuff Code''s optional native dictation, voice match and automatic punctuation cannot be set up without Python 3.12. You can still use Cuff Code with your watch''s native dictation. See the setup guide for dictation at: ' + $script:Links.Dictation) }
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
$pluginHave = if ($useClaude -and ($guided -or $Plugin)) { Get-InstalledPlugin -Claude $claude.Path } else { '' }
$taskHave = [bool](Get-ScheduledTask -TaskName 'Cuff Code bridge' -ErrorAction SilentlyContinue)
$doPlugin = [bool]$Plugin
$doTask = [bool]$StartAtSignIn
$doDictation = [bool]$Dictation
$doTts = [bool]$Tts
if (-not $isClone -and $installed) { Write-Done ('Cuff Code is installed in ' + $installRoot) }

if ($guided) {
    Write-Section 'A few questions. Nothing changes until you have seen the plan.'
    if ($lacking.Count -gt 0) {
        $can = @(Get-Installable $lacking)
        $ask = 'Automatically install ' + (Format-Names $can) + ' from the Windows Package Manager catalogue (winget)? Windows may ask for administrator approval.'
        if (Read-YesNo -Question $ask -Default $true) { $toInstall = $can }
        else { Write-Lacking $lacking; exit 1 }
    }
    if ($doInstall -and -not $InstallDir) {
        $picked = Read-Folder -Question 'Where should Cuff Code be installed?' -Default $installRoot
        if ($picked) { $installRoot = $picked }
    }
    if ($hostSet) {
        $lanChosen = -not $hostIsLocal
        Write-Host ('  Network: config.json already sets where the bridge listens (' + $hostSet + '). Left as you have it.')
    } else {
        $networks = @(Get-LanCandidates)
        $address = Select-LanAddress -Candidates $networks
        $options = New-Object System.Collections.ArrayList
        [void]$options.Add(@{ Text = 'None - You will handle adding access manually after installation'; Host = '' })
        if ($address) { [void]$options.Add(@{ Text = ('My home network to the bridge on this PC: ' + (Format-Networks @($networks | Where-Object { $_.Address -eq $address } | Select-Object -First 1))); Host = $address }) }
        [void]$options.Add(@{ Text = ('My home network to the bridge on all network adapters to this PC' + $(if ($networks.Count -gt 0) { ': ' + (Format-Networks $networks) })); Host = '0.0.0.0' })
        $default = if ($address) { 2 } else { 1 }
        $pick = Read-Choice -Question 'What access would you like to configure in Windows for the bridge?' -Options @($options | ForEach-Object { $_.Text }) -Default $default -Unasked 1
        $wantHost = $options[$pick - 1].Host
        $lanChosen = [bool]$wantHost
    }
    if ($useCodex -and -not $CodexPlugin) { $CodexPlugin = Read-YesNo -Question 'Install the Codex plugin to start the bridge when a chat starts or resumes? Review it with /hooks in Codex.' -Default $false }
    if ($useClaude -and $pluginHave) { Write-Host ('  Plugin: ' + $pluginHave + ' is already installed in Claude Code.') }
    elseif ($useClaude) { $doPlugin = Read-YesNo -Question 'Add the Claude Code plugin? It starts the bridge with every Claude session and sends permission prompts to the watch.' -Default $true }
    if ($taskHave) { Write-Host '  Sign-in: the logon task "Cuff Code bridge" already exists.' }
    else { $doTask = Read-YesNo -Question 'Start the bridge when you sign in to Windows?' -Default $false }
    if ($python) { $doDictation = Read-YesNo -Question 'Set up dictation on this computer? It needs about 4 GB and takes several minutes.' -Default $false }
    elseif ($pythonInstallable) {
        $doDictation = Read-YesNo -Question 'Set up dictation on this computer? It needs about 4 GB and takes several minutes. This also installs Python 3.12 from the Windows Package Manager catalogue (winget). Windows may ask for administrator approval.' -Default $false
        if ($doDictation) { $toInstall += 'python' }
    }
    if ($wslOk) { $doTts = Read-YesNo -Question ('Set up Tontaube, the natural computer voice, in WSL? It needs about 20 GB. Learn more at: ' + $script:Links.Tontaube) -Default $false }
    if (& $has 'CUFF_MCP_URL') { Write-Host ('  MCP server: config.json already sets its address (' + [string]$config.Data.CUFF_MCP_URL + '). Left as you have it.') }
    elseif (Read-YesNo -Question ('Also run the MCP server? Approved clients can read your chats through a public HTTPS address you provide. Leave this off unless you have a tunnel or reverse proxy ready. Learn more at: ' + $script:Links.Mcp) -Default $false) {
        $McpUrl = Read-McpUrl -Question 'Its public address, as clients will reach it (https://<name>, no path):'
        if (-not $McpUrl) { Write-Host '  No address given: the MCP server is left off. install.ps1 -McpUrl <address> turns it on later.' }
    }
    if ($toInstall.Count -gt 0 -and -not $ToolsDir -and @($toInstall | Where-Object { Get-ToolLocation -Key $_ -ToolsDir 'C:\x' }).Count -gt 0) {
        $movable = Format-Names @($toInstall | Where-Object { Get-ToolLocation -Key $_ -ToolsDir 'C:\x' })
        $ToolsDir = Read-Folder -Question ('Where should ' + $movable + ' be installed?') -Default 'Windows default'
    }
} else {
    if ($Lan) { if (-not $hostSet) { $wantHost = '0.0.0.0' } }
    elseif ($hostSet) { $lanChosen = -not $hostIsLocal }
}

# Where dictation and the computer voice go: beside Cuff Code's versions, unless another folder is chosen. What is
# already set up stays where it is.
if ($doInstall) { $speechHome = Get-SpeechHome -Root (Join-Path $installRoot 'versions\0.0.0') -Config $config }
$dataDefault = if ($isClone) { Join-Path $env:LOCALAPPDATA 'cuff-code' } else { $installRoot }
$sttSettled = [bool]$env:CUFF_STT_HOME -or (& $has 'CUFF_STT_HOME') -or (Test-Path -LiteralPath (Join-Path $speechHome '.venv'))
$sttAsk = $doDictation -and -not $sttSettled
$wslAsk = $doTts -and -not $WslLocation -and -not (@(Get-WslDistros) -contains $DistroName)
if ($guided -and -not $DataDir -and ($sttAsk -or $wslAsk)) {
    $what = @($(if ($sttAsk) { 'dictation' }), $(if ($wslAsk) { 'the computer voice' }) | Where-Object { $_ }) -join ' and '
    $usual = if ($isClone -and $sttAsk) { 'this clone' } else { $dataDefault }
    $ours = @($installRoot)
    if (& $has 'CUFF_STT_HOME') { $ours += (Split-Path $speechHome -Parent) }
    $DataDir = Read-Folder -Question ('Where should ' + $what + ' be installed?') -Default $usual -Ours $ours
}
$sttMoved = $false
if ($DataDir -and $sttAsk -and (Join-Path $DataDir 'stt') -ine $speechHome) { $speechHome = Join-Path $DataDir 'stt'; $sttMoved = $true }
$wslBase = Join-Path $(if ($DataDir) { $DataDir } else { $dataDefault }) 'wsl'

# ---- the missing ones, now that every question is answered ---------------------------------------------------
if ($toInstall.Count -gt 0) {
    Write-Section 'Installing missing components'
    if ($ToolsDir) { New-InstallFolder -Path $ToolsDir }
    foreach ($k in $toInstall) {
        $pin = $pins[$k]
        Write-Host ('  ' + $pin.Name + ' ' + $pin.Version + ' ...')
        $toolAt = Get-ToolLocation -Key $k -ToolsDir $ToolsDir
        $wingetArgs = Get-WingetArguments -Pin $pin -Location $toolAt
        & $winget @wingetArgs | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Problem ($pin.Name + ' could not be installed (winget ended with ' + $LASTEXITCODE + '). Nothing else was changed. Install it from ' + $need[$k][1] + ', or run: winget ' + ($wingetArgs -join ' '))
            exit 1
        }
        # An installer may pay no attention to the folder it is given: say so rather than claim it.
        if ($toolAt -and -not (Test-Path -LiteralPath $toolAt)) { Write-Note ($pin.Name + ' was installed, but its installer did not use ' + $toolAt + '.') }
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
if ($doInstall -and $installRoot -ine (Join-Path $env:LOCALAPPDATA 'cuff-code')) { $wanted['CUFF_INSTALL_DIR'] = $installRoot }
if ($sttMoved) { $wanted['CUFF_STT_HOME'] = $speechHome }
if ($McpUrl) { $wanted['CUFF_MCP_URL'] = $McpUrl }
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
    if ($missing.Contains('CUFF_MCP_URL')) { $detail += ' The MCP server then starts with the bridge, on this computer only (127.0.0.1:8479): nothing reaches it from the internet until you set up a route to it (docs\MCP.md), and no client gets in without your approval here.' }
    Add-Step 'Save settings in config.json' $detail {
        Add-MissingSettings -Config (Read-ConfigFile -StateDir $state) -Missing $missing
        'saved'
    }
}

if ($providerChanges.Count -gt 0) {
    Add-Step 'Save chat providers' ("Claude enabled = $useClaude, Codex enabled = $useCodex") {
        Set-ConfigSettings -Config (Read-ConfigFile -StateDir $state) -Changes $providerChanges
        'saved'
    }
}
if ($claudeSettings.Count -gt 0) {
    $lines = @($claudeSettings.Keys | ForEach-Object { $_ + $(if ($claudeSettings[$_]) { ' = ' + $claudeSettings[$_] } else { ': taken out' }) }) -join ', '
    Add-Step 'Save where Claude is, in config.json' ($lines + '.') {
        Set-ConfigSettings -Config (Read-ConfigFile -StateDir $state) -Changes $claudeSettings
        'saved'
    }
}

# Cuff Code itself, from an unpacked bundle: this version's release, by the updater (which checks its signatures).
if ($doInstall) {
    $startJs = Join-Path $installRoot 'start.js'
    Add-Step 'Install Cuff Code' ('In ' + $installRoot + ': ' + $(if ($version) { 'version ' + $version } else { 'the newest release' }) + ', downloaded from this project''s releases on GitHub, its signatures checked with the key in this copy.') {
        New-InstallFolder -Path $installRoot
        $savedDir = $env:CUFF_INSTALL_DIR
        $updateArgs = @((Join-Path $root 'bridge\bridge.js'), '--update', '--no-restart')
        if ($version) { $updateArgs += @('--version', $version) }
        try {
            $env:CUFF_INSTALL_DIR = $installRoot
            & $node.Path @updateArgs | ForEach-Object { Write-Host ('      ' + $_) }
            if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $installRoot 'current'))) { throw 'Cuff Code could not be installed (see above).' }
        } finally { $env:CUFF_INSTALL_DIR = $savedDir }
        'installed'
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
            'not added'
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
                if ($DataDir) { New-InstallFolder -Path $DataDir }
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
        $location = if ($WslLocation) { $WslLocation } else { Join-Path $wslBase $DistroName }
        $make = if ($hasDistro) { 'The WSL distro "' + $DistroName + '" exists and is used as it is.' } else { 'A new WSL distro "' + $DistroName + '" (Ubuntu 24.04) in ' + $location + '.' }
        Add-Step 'Install the computer voice' ($make + ' bridge\tts\setup.sh runs in it as root: Ubuntu''s audio packages, the uv installer and the Tontaube server (both pinned), owned by an unprivileged user. Several GB; the voice models download on first use. Model licence: docs\MODELS.md.') {
            if (-not $hasDistro) {
                if ($DataDir -and -not $WslLocation) { New-InstallFolder -Path $DataDir }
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
if ($CodexPlugin) {
    Add-Step 'Install the Codex plugin' 'Start the bridge for local Codex chats. Review and trust the hook with /hooks before first use.' {
        & $node.Path (Join-Path $root 'bridge\codex-plugin.js') $codexBin $state $startJs
        if ($LASTEXITCODE -ne 0) { throw 'Codex plugin installation failed. Check codex plugin --help.' }
        'installed'
    }
}
if ($doPlugin) {
    if (-not $pluginHave) { $pluginHave = Get-InstalledPlugin -Claude $claude.Path }
    if ($pluginHave) {
        [void]$already.Add('The Claude Code plugin (' + $pluginHave + ') is installed')
    } else {
        Add-Step 'Add the Claude Code plugin' ($pluginName + ', from this project''s marketplace on GitHub. Sessions that are already open pick it up when they start again.') {
            $listed = ((Invoke-Program -FilePath $claude.Path -Arguments @('plugin', 'marketplace', 'list')) -join "`n") -match '(?m)^\s*\W*\s*cuff-code\s*$'
            if (-not $listed) {
                $out = Invoke-Program -FilePath $claude.Path -Arguments @('plugin', 'marketplace', 'add', 'cmthoman-dev/cuff-code') -MergeErrors
                if ($LASTEXITCODE -ne 0) { throw ('Claude Code could not add the marketplace: ' + (($out | Select-Object -Last 2) -join ' ')) }
            }
            $out = Invoke-Program -FilePath $claude.Path -Arguments @('plugin', 'install', ($pluginName + '@cuff-code')) -MergeErrors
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
        $startPs1 = if ($doInstall) { Join-Path $installRoot 'start.ps1' } else { Get-StartScript -Root $root }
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
$settingsWillChange = $providerChanges.Count -gt 0 -or $missing.Count -gt 0 -or $claudeSettings.Count -gt 0 -or $doInstall
if ($NoStart) {
    [void]$notes.Add('The bridge is not started (-NoStart).')
} elseif ($running -and -not $settingsWillChange) {
    [void]$already.Add('The bridge is running on port ' + $effectivePort)
} elseif ($running) {
    Add-Step 'Restart the bridge' 'It reads its settings when it starts. Finish active turns before restarting.' {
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
    Write-Host 'Firewall rules were not added by this installation. You can add them manually with the following command in an elevated PowerShell prompt:'
    Write-Host ''
    foreach ($c in $forYou) { Write-Host $c }
    Write-Host ''
    Write-Host 'Until then Cuff Code apps cannot reach the bridge.'
}
Write-Host ''
Write-Host 'Next'
Write-Host '  1. Install the phone and watch apps: docs\SETUP.md, "Install and pair".'
if ($opened) { Write-Host '  2. The pairing page is open in your browser: press Show pairing code and scan it with the Cuff Code phone app.' }
else { Write-Host '  2. Open the pairing page, press Show pairing code and scan it with the Cuff Code phone app:' }
Write-Host ('     node "' + $startJs + '" --setup')
Write-Host ''
Write-Host ('Check it any time:  node "' + $startJs + '" --doctor')
Write-Host ('Remove it:          ' + (Join-Path $(if ($doInstall -and $version) { Join-Path $installRoot ('versions\' + $version) } else { $root }) 'uninstall.ps1') + '  (-WhatIf shows what it would do)')
