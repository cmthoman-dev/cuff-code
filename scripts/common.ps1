# Shared by install.ps1, uninstall.ps1 and doctor.ps1 (dot-sourced; this file only defines functions).
# Plain ASCII on purpose: Windows PowerShell 5.1 reads a script without a byte-order mark in the
# computer's old code page. Works in Windows PowerShell 5.1 and PowerShell 7.

$script:CW = @{ Yes = $false; WhatIf = $false; Changed = 0; Would = 0; Skipped = New-Object System.Collections.ArrayList; ForYou = New-Object System.Collections.ArrayList }

# ---- links to the publishers' own download pages (a missing prerequisite is never installed for you) ----
$script:Links = @{
    Node   = 'https://nodejs.org/en/download'
    Claude = 'https://claude.com/claude-code'
    Git    = 'https://git-scm.com/downloads'
    Python = 'https://www.python.org/downloads/'
    Wsl    = 'https://learn.microsoft.com/windows/wsl/install'
    Dictation = 'https://github.com/cmthoman-dev/cuff-code/blob/main/docs/SETUP.md#6-optional-dictation-on-your-computer'
    Tontaube  = 'https://github.com/craitech/tontaube'
    Mcp       = 'https://github.com/cmthoman-dev/cuff-code/blob/main/docs/MCP.md'
}

# ---- asking before each step ------------------------------------------------------------------------

function Initialize-Steps {
    param([bool]$Yes, [bool]$WhatIf)
    $script:CW.Yes = $Yes
    $script:CW.WhatIf = $WhatIf
    $script:CW.Changed = 0
    $script:CW.Would = 0
    $script:CW.Skipped.Clear()
    $script:CW.ForYou.Clear()
}

function Write-Done([string]$Text) { Write-Host ('[ok]   ' + $Text) }
function Write-Problem([string]$Text) { Write-Host ('[!!]   ' + $Text) -ForegroundColor Yellow }

# Says what a step does, in plain words, and asks. Returns $true when the step should run.
# -WhatIf: says what it would do and returns $false. -Yes: no question. No console to ask on: no.
function Confirm-Step {
    param([Parameter(Mandatory)][string]$Title, [Parameter(Mandatory)][string]$Why, [string]$Command = '')
    Write-Host ''
    Write-Host ('== ' + $Title)
    foreach ($line in ($Why -split "`n")) { Write-Host ('   ' + $line.TrimEnd()) }
    if ($Command) { Write-Host ('   Command: ' + $Command) }
    if ($script:CW.WhatIf) {
        Write-Host '   [WhatIf] This is what would happen; nothing was changed.'
        $script:CW.Would++
        return $false
    }
    if ($script:CW.Yes) { return $true }
    try { $answer = Read-Host '   Do this? [y/N]' } catch { $answer = '' }
    if ($answer -match '^\s*(y|yes)\s*$') { return $true }
    Write-Host '   Skipped.'
    [void]$script:CW.Skipped.Add($Title)
    return $false
}

function Complete-Step { $script:CW.Changed++ }

# ---- install.ps1: questions first, then a plan, then all of it ------------------------------------------------

function Write-Section([string]$Text) { Write-Host ''; Write-Host $Text }
function Write-Note([string]$Text) { Write-Host ('[--]   ' + $Text) }

# Prints [Text] wrapped at words, every line indented by [Indent]. A line that starts with "> " is a command:
# printed whole, on one line, so it can be copied.
function Write-Wrapped {
    param([string]$Text, [int]$Indent = 2)
    $pad = ' ' * $Indent
    if ($Text.StartsWith('> ')) { Write-Host ($pad + $Text.Substring(2)); return }
    $width = 100
    try { if ($Host.UI.RawUI.WindowSize.Width -gt 40) { $width = [Math]::Min(110, $Host.UI.RawUI.WindowSize.Width - 1) } } catch { }
    $line = ''
    foreach ($word in ($Text -split ' ')) {
        if ($line -and ($Indent + $line.Length + 1 + $word.Length) -gt $width) { Write-Host ($pad + $line); $line = $word }
        elseif ($line) { $line += ' ' + $word } else { $line = $word }
    }
    if ($line) { Write-Host ($pad + $line) }
}

# A yes/no question. Enter takes the default; so does a window that cannot be asked (no console).
function Read-YesNo {
    param([Parameter(Mandatory)][string]$Question, [bool]$Default = $false, [switch]$Plain)
    $hint = if ($Default) { '[Y/n]' } else { '[y/N]' }
    if (-not $Plain) { Write-Host '' }
    Write-Wrapped -Text $Question -Indent 2
    while ($true) {
        try { $answer = Read-Host ('  ' + $hint) } catch { return $Default }
        if ($null -eq $answer -or $answer.Trim() -eq '') { return $Default }
        if ($answer -match '^\s*(y|yes)\s*$') { return $true }
        if ($answer -match '^\s*(n|no)\s*$') { return $false }
        Write-Host '  Please answer y or n.'
    }
}

# A numbered choice. Returns the number chosen (1-based). Enter takes [Default]. A window that cannot be asked takes
# [Unasked] (the safe choice, which need not be the recommended one), or [Default] when none is given.
function Read-Choice {
    param([Parameter(Mandatory)][string]$Question, [Parameter(Mandatory)][string[]]$Options, [int]$Default = 1, [int]$Unasked = 0)
    Write-Host ''
    Write-Wrapped -Text $Question -Indent 2
    for ($i = 0; $i -lt $Options.Count; $i++) { Write-Wrapped -Text ('' + ($i + 1) + '. ' + $Options[$i]) -Indent 4 }
    while ($true) {
        try { $answer = Read-Host ('  Choice [' + $Default + ']') } catch { if ($Unasked -gt 0) { return $Unasked }; return $Default }
        if ($null -eq $answer -or $answer.Trim() -eq '') { return $Default }
        $n = 0
        if ([int]::TryParse($answer.Trim(), [ref]$n) -and $n -ge 1 -and $n -le $Options.Count) { return $n }
        Write-Host ('  Please answer with a number from 1 to ' + $Options.Count + '.')
    }
}

# ---- what is missing, and installing it (only when asked, only the pinned versions) ---------------------------

# scripts\prerequisites.json as a table: key -> { name; id; version }. Empty when the file is not there or not sound.
function Get-Prerequisites {
    param([Parameter(Mandatory)][string]$Root)
    $pins = @{}
    $file = Join-Path $Root 'scripts\prerequisites.json'
    if (-not (Test-Path -LiteralPath $file)) { return $pins }
    try { $data = [IO.File]::ReadAllText($file) | ConvertFrom-Json } catch { return $pins }
    foreach ($p in $data.PSObject.Properties) {
        $v = $p.Value
        if ($v -is [string]) { continue }
        # An id and a version of the catalogue's own shapes, and nothing else: these go on a command line.
        if ([string]$v.id -match '^[A-Za-z0-9][A-Za-z0-9.-]{2,80}$' -and [string]$v.version -match '^\d+(\.\d+){1,3}$' -and [string]$v.name) {
            $pins[$p.Name] = [pscustomobject]@{ Name = [string]$v.name; Id = [string]$v.id; Version = [string]$v.version }
        }
    }
    return $pins
}

# winget, when this computer has it (it comes with Windows 10 1809 and later through App Installer), else $null.
function Get-WingetCommand {
    $w = Get-Command winget -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($w) { return $w.Source }
    return $null
}

# The arguments that install exactly [Pin]: that package id and no near match, that version and no newer one, from
# the winget catalogue and no other source. winget refuses a download whose hash is not the catalogue's.
function Get-WingetArguments {
    param([Parameter(Mandatory)]$Pin, [string]$Location = '')
    $a = @('install', '--id', $Pin.Id, '--exact', '--version', $Pin.Version, '--source', 'winget', '--silent', '--disable-interactivity', '--accept-source-agreements', '--accept-package-agreements')
    if ($Location) { $a += @('--location', $Location) }
    return $a
}

# Where [Key] goes under the folder chosen for prerequisites, or '' for its publisher's own place. Claude Code is not in
# it: it installs and updates itself in your profile, wherever it is told to go.
function Get-ToolLocation {
    param([Parameter(Mandatory)][string]$Key, [string]$ToolsDir = '')
    $names = @{ node = 'nodejs'; git = 'git'; python = 'python312' }
    if (-not $ToolsDir -or -not $names.ContainsKey($Key)) { return '' }
    return (Join-Path $ToolsDir $names[$Key])
}

# PATH as a new window would have it: what an installer just added is in the registry, not in this process.
function Update-ProcessPath {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $seen = @{}
    $parts = New-Object System.Collections.ArrayList
    foreach ($p in (($env:PATH, $machine, $user) -join ';') -split ';') {
        $t = $p.Trim()
        if ($t -and -not $seen.ContainsKey($t.ToLowerInvariant())) { $seen[$t.ToLowerInvariant()] = $true; [void]$parts.Add($t) }
    }
    $env:PATH = $parts -join ';'
}

# Python 3.12's python.exe (the py launcher's 3.12, else a python on PATH that is 3.12), or $null.
function Find-Python312 {
    $py = Get-Command py -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($py) {
        $found = (Invoke-Program -FilePath $py.Source -Arguments @('-3.12', '-c', 'import sys; print(sys.executable)')) -join ''
        if ($LASTEXITCODE -eq 0 -and $found -and (Test-Path -LiteralPath $found)) { return $found }
    }
    $pc = Get-Command python -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($pc -and (((Invoke-Program -FilePath $pc.Source -Arguments @('--version')) -join '') -match '^Python 3\.12\.')) { return $pc.Source }
    return $null
}

# "2.1.0", or "2.1.0-rc.3" for a release candidate's copy; '' when [Root] has no VERSION file.
function Get-ProductVersion {
    param([Parameter(Mandatory)][string]$Root)
    $read = { param($name) $f = Join-Path $Root $name; if (Test-Path -LiteralPath $f) { ([IO.File]::ReadAllText($f)).Trim() } else { '' } }
    $v = & $read 'VERSION'
    if ($v -notmatch '^\d+\.\d+\.\d+$') { return '' }
    $c = & $read 'CANDIDATE'
    if ($c -match '^rc\.\d+$') { return $v + '-' + $c }
    return $v
}

# The plugin that goes with this copy: a release candidate's is cuff-code-pre (the prerelease branch).
function Get-PluginName {
    param([Parameter(Mandatory)][string]$Root)
    if ((Get-ProductVersion -Root $Root) -match '-rc\.') { return 'cuff-code-pre' }
    return 'cuff-code'
}

# The Cuff Code plugin Claude Code has installed ("cuff-code@cuff-code", "cuff-code-pre@cuff-code"), or ''.
function Get-InstalledPlugin {
    param([Parameter(Mandatory)][string]$Claude)
    try { $list = (Invoke-Program -FilePath $Claude -Arguments @('plugin', 'list')) -join [char]10 } catch { return '' }
    return (Find-InstalledPlugin -Listing $list)
}
function Find-InstalledPlugin {
    param([string]$Listing)
    $m = [regex]::Match([string]$Listing, '(?m)\bcuff-code(-pre)?@[A-Za-z0-9._-]+')
    if ($m.Success) { return $m.Value }
    return ''
}

# What a logon task starts: the install folder's start.ps1 for a release install (it starts whichever version is in
# use, so an update needs no change to the task), bridge\start.ps1 of a clone.
function Get-StartScript {
    param([Parameter(Mandatory)][string]$Root)
    $full = [IO.Path]::GetFullPath($Root).TrimEnd('\')
    $versions = Split-Path $full -Parent
    if ($versions -and (Split-Path $versions -Leaf) -eq 'versions') {
        $shared = Join-Path (Split-Path $versions -Parent) 'start.ps1'
        if (Test-Path -LiteralPath $shared) { return $shared }
    }
    return (Join-Path $full 'bridge\start.ps1')
}

# The doctor's lines, counted: { Ok; Warn; Fail; Problems } where Problems are the WARN and FAIL lines with the
# advice under each. The lines that are fine are not repeated.
function Get-DoctorSummary {
    param([string[]]$Lines)
    $r = [pscustomobject]@{ Ok = 0; Warn = 0; Fail = 0; Problems = (New-Object System.Collections.ArrayList) }
    $keep = $false
    foreach ($line in $Lines) {
        $text = [string]$line
        if ($text -match '^OK\s') { $r.Ok++; $keep = $false }
        elseif ($text -match '^WARN\s') { $r.Warn++; $keep = $true; [void]$r.Problems.Add($text) }
        elseif ($text -match '^FAIL\s') { $r.Fail++; $keep = $true; [void]$r.Problems.Add($text) }
        elseif ($keep -and $text -match '^\s+->') { [void]$r.Problems.Add($text) }
        else { $keep = $false }
    }
    return $r
}

# ---- where things are -------------------------------------------------------------------------------

function Get-StateDir {
    param([string]$Override = '')
    if ($Override) { return [IO.Path]::GetFullPath($Override) }
    if ($env:CUFF_STATE_DIR) { return [IO.Path]::GetFullPath($env:CUFF_STATE_DIR) }
    return [IO.Path]::GetFullPath((Join-Path $HOME '.cuffcode'))
}

function Test-IsAdmin {
    try {
        $p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
        return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch { return $false }
}

function Get-CurrentSid { return [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }

# ---- the settings file ------------------------------------------------------------------------------

# { Exists; Valid; Data } for config.json in [StateDir]. A file that is not valid JSON is Valid = $false and is never written to.
function Read-ConfigFile {
    param([Parameter(Mandatory)][string]$StateDir)
    $file = Join-Path $StateDir 'config.json'
    if (-not (Test-Path -LiteralPath $file)) { return [pscustomobject]@{ Exists = $false; Valid = $true; Data = (New-Object psobject); File = $file } }
    try {
        $raw = [IO.File]::ReadAllText($file).TrimStart([char]0xFEFF)
        $data = if ($raw.Trim()) { $raw | ConvertFrom-Json } else { New-Object psobject }
        if ($null -eq $data -or $data -isnot [psobject]) { throw 'not a JSON object' }
        return [pscustomobject]@{ Exists = $true; Valid = $true; Data = $data; File = $file }
    } catch {
        return [pscustomobject]@{ Exists = $true; Valid = $false; Data = $null; File = $file }
    }
}

# The keys of [Wanted] that config.json does not have yet. Nothing that is there is looked at or changed.
function Get-MissingSettings {
    param([Parameter(Mandatory)]$Config, [Parameter(Mandatory)][hashtable]$Wanted)
    $missing = [ordered]@{}
    foreach ($k in $Wanted.Keys) {
        if ($Config.Data.PSObject.Properties.Name -notcontains $k) { $missing[$k] = $Wanted[$k] }
    }
    return $missing
}

# Adds [Missing] to config.json (created if absent), keeping every existing key and value as it is.
function Add-MissingSettings {
    param([Parameter(Mandatory)]$Config, [Parameter(Mandatory)]$Missing)
    if (-not $Config.Valid) { throw ($Config.File + ' is not valid JSON; fix it first. Nothing was written.') }
    $data = $Config.Data
    foreach ($k in $Missing.Keys) { Add-Member -InputObject $data -NotePropertyName $k -NotePropertyValue $Missing[$k] }
    $json = ($data | ConvertTo-Json -Depth 6) + "`n"
    $tmp = $Config.File + '.tmp'
    [IO.File]::WriteAllText($tmp, $json, (New-Object Text.UTF8Encoding $false))
    Move-Item -LiteralPath $tmp -Destination $Config.File -Force
}

# ---- Claude Code and the Claude desktop app: found, never installed ---------------------------------------------

# Whether [Path] is Claude Code: { Ok; Path; Version; Reason }. A claude.exe, the folder it is in, or npm's launcher (the
# program behind it is taken: the bridge starts programs, not scripts). It is run once, with --version.
function Test-ClaudeProgram {
    param([string]$Path = '')
    $no = { param($why) [pscustomobject]@{ Ok = $false; Path = ''; Version = ''; Reason = $why } }
    $text = ([string]$Path).Trim().Trim('"').Trim()
    if ($text -notmatch '^[A-Za-z]:[\\/]') { return (& $no 'Enter the full path of claude.exe, or of the folder it is in') }
    try { $full = [IO.Path]::GetFullPath($text) } catch { return (& $no 'That path is not valid') }
    if ($full -match '\\WindowsApps\\') { return (& $no 'That is the Claude desktop app, not Claude Code') }
    if ([IO.Directory]::Exists($full)) {
        $full = @('claude.exe', 'bin\claude.exe', 'node_modules\@anthropic-ai\claude-code\bin\claude.exe' | ForEach-Object { Join-Path $full $_ } | Where-Object { [IO.File]::Exists($_) }) | Select-Object -First 1
        if (-not $full) { return (& $no 'There is no claude.exe in that folder') }
    } elseif ($full -match '\.(cmd|ps1)$') {
        $full = Join-Path (Split-Path $full -Parent) 'node_modules\@anthropic-ai\claude-code\bin\claude.exe'
    }
    if (-not [IO.File]::Exists($full)) { return (& $no 'There is no claude.exe there') }
    if ($full -notmatch '\.exe$') { return (& $no 'That is not claude.exe') }
    $said = ''
    try { $said = ((Invoke-Program -FilePath $full -Arguments @('--version')) -join ' ').Trim() } catch { }
    if ($LASTEXITCODE -ne 0 -or $said -notmatch 'Claude Code') { return (& $no 'That program is not Claude Code') }
    return [pscustomobject]@{ Ok = $true; Path = $full; Version = ($said -replace '\s*\(Claude Code\)', ''); Reason = '' }
}

# The places Claude Code's own installers put it, for a window whose PATH does not have it.
function Get-ClaudeProgramCandidates {
    $list = @()
    foreach ($c in @(Get-Command claude -All -CommandType Application -ErrorAction SilentlyContinue)) { $list += $c.Source }
    $list += (Join-Path $HOME '.local\bin\claude.exe'), (Join-Path $HOME '.claude\local\claude.exe'), (Join-Path $HOME '.bun\bin\claude.exe')
    if ($env:LOCALAPPDATA) { $list += (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\claude.exe'), (Join-Path $env:LOCALAPPDATA 'Programs\claude\claude.exe') }
    if ($env:APPDATA) { $list += (Join-Path $env:APPDATA 'npm\claude.cmd') }
    return $list
}

# Claude Code on this computer: { Ok; Path; Version; Reason }. What was set by hand (the environment, config.json) comes first.
function Find-ClaudeProgram {
    param($Config = $null)
    $list = @()
    if ($env:CUFF_CLAUDE_BIN) { $list += $env:CUFF_CLAUDE_BIN }
    $list += Get-ConfigFolder -Config $Config -Name 'CUFF_CLAUDE_BIN'
    $list += Get-ClaudeProgramCandidates
    $seen = @{}
    foreach ($c in $list) {
        if (-not $c -or $seen.ContainsKey($c.ToLowerInvariant())) { continue }
        $seen[$c.ToLowerInvariant()] = $true
        $r = Test-ClaudeProgram -Path $c
        if ($r.Ok) { return $r }
    }
    return [pscustomobject]@{ Ok = $false; Path = ''; Version = ''; Reason = 'not found' }
}

# Whether [Path] is a folder of Claude's: { Ok; Path; Reason }. [Kind] 'config': Claude Code's own (login, settings,
# chats); 'desktop': the Claude desktop app's data.
function Test-ClaudeFolder {
    param([string]$Path = '', [Parameter(Mandatory)][ValidateSet('config', 'desktop')][string]$Kind)
    $no = { param($why) [pscustomobject]@{ Ok = $false; Path = ''; Reason = $why } }
    $text = ([string]$Path).Trim().Trim('"').Trim()
    if ($text -notmatch '^[A-Za-z]:[\\/]') { return (& $no 'Enter the full path of the folder') }
    try { $full = [IO.Path]::GetFullPath($text).TrimEnd('\') } catch { return (& $no 'That path is not valid') }
    if (-not [IO.Directory]::Exists($full)) { return (& $no 'There is no such folder') }
    $marks = if ($Kind -eq 'config') { '.credentials.json', '.claude.json', 'settings.json', 'projects', 'sessions', 'history.jsonl' } else { 'claude-code-sessions', 'config.json', 'claude_desktop_config.json' }
    foreach ($m in $marks) { if (Test-Path -LiteralPath (Join-Path $full $m)) { return [pscustomobject]@{ Ok = $true; Path = $full; Reason = '' } } }
    $why = if ($Kind -eq 'config') { 'That is not a Claude Code folder. Start Claude Code once and sign in (claude auth login) to create it' } else { 'That folder has no Claude desktop app data in it' }
    return (& $no $why)
}

# Claude Code's own folder, or ''.
function Find-ClaudeConfigDir {
    param($Config = $null)
    foreach ($c in @($env:CUFF_CLAUDE_CONFIG_DIR, (Get-ConfigFolder -Config $Config -Name 'CUFF_CLAUDE_CONFIG_DIR'), $env:CLAUDE_CONFIG_DIR, (Join-Path $HOME '.claude'))) {
        if ($c) { $r = Test-ClaudeFolder -Path $c -Kind config; if ($r.Ok) { return $r.Path } }
    }
    return ''
}

# The Claude desktop app's data folder, or '' (the same rule as bridge\claude-paths.js, which the bridge uses each time it
# starts; -Auto leaves out what was set by hand).
function Find-ClaudeDesktopDir {
    param($Config = $null, [switch]$Auto)
    if (-not $Auto) {
        foreach ($c in @($env:CUFF_DESKTOP_DIR, (Get-ConfigFolder -Config $Config -Name 'CUFF_DESKTOP_DIR'))) {
            if ($c) { $r = Test-ClaudeFolder -Path $c -Kind desktop; if ($r.Ok) { return $r.Path } }
        }
    }
    $list = @((Join-Path $env:APPDATA 'Claude'))
    $packages = Join-Path $env:LOCALAPPDATA 'Packages'
    if ([IO.Directory]::Exists($packages)) {
        foreach ($d in @([IO.Directory]::GetDirectories($packages) | Sort-Object)) {
            if ((Split-Path $d -Leaf) -match '^(Anthropic\.?)?Claude_') { $list += (Join-Path $d 'LocalCache\Roaming\Claude') }
        }
    }
    $list += (Join-Path $env:LOCALAPPDATA 'Claude-3p')
    $best = ''; $bestSessions = -1; $bestUsed = [datetime]::MinValue
    foreach ($d in $list) {
        if (-not (Test-ClaudeFolder -Path $d -Kind desktop).Ok) { continue }
        $sessions = [int](Test-Path -LiteralPath (Join-Path $d 'claude-code-sessions'))
        $used = [datetime]::MinValue
        foreach ($f in 'config.json', 'claude_desktop_config.json') {
            $p = Join-Path $d $f
            if ([IO.File]::Exists($p)) { $w = [IO.File]::GetLastWriteTimeUtc($p); if ($w -gt $used) { $used = $w } }
        }
        if ($sessions -gt $bestSessions -or ($sessions -eq $bestSessions -and $used -gt $bestUsed)) { $best = $d; $bestSessions = $sessions; $bestUsed = $used }
    }
    return $best
}

# The places named in a file given to install.ps1 -ConfigFile, as a table. Throws, in plain words, on anything it does not know.
function Read-InstallFile {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw ('there is no file ' + $Path) }
    try { $data = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $Path).ProviderPath).TrimStart([char]0xFEFF) | ConvertFrom-Json } catch { throw ($Path + ' is not valid JSON (write each \ in a path as \\)') }
    if ($null -eq $data -or $data -isnot [Management.Automation.PSCustomObject]) { throw ($Path + ' does not hold a JSON object') }
    $known = 'claudePath', 'claudeConfigDir', 'claudeDesktopDir', 'installDir', 'dataDir', 'toolsDir'
    $out = @{}
    foreach ($p in $data.PSObject.Properties) {
        if ($known -notcontains $p.Name) { throw ($Path + ' has a setting this installer does not know: ' + $p.Name + '. It knows: ' + ($known -join ', ')) }
        if ($p.Value -isnot [string]) { throw ($Path + ': ' + $p.Name + ' must be a path in quotes') }
        $out[$p.Name] = $p.Value
    }
    return $out
}

# Asks for a path until [Test] accepts it. Enter (or a window that cannot be asked) keeps what it was: returns ''.
function Read-CheckedPath {
    param([Parameter(Mandatory)][string]$Question, [string]$Current = '', [Parameter(Mandatory)][scriptblock]$Test)
    Write-Host ''
    Write-Wrapped -Text $Question -Indent 2
    $hint = if ($Current) { $Current } else { 'Enter to skip' }
    while ($true) {
        try { $answer = Read-Host ('  Path [' + $hint + ']') } catch { return '' }
        if ($null -eq $answer -or $answer.Trim() -eq '') { return '' }
        $r = & $Test $answer
        if ($r.Ok) { return $r.Path }
        Write-Host ('  ' + $r.Reason + '.')
    }
}

# Sets each of [Changes] in config.json ('' takes the key out), keeping every other key as it is.
function Set-ConfigSettings {
    param([Parameter(Mandatory)]$Config, [Parameter(Mandatory)]$Changes)
    foreach ($k in @($Changes.Keys)) { if ($Config.Valid -and $Config.Data.PSObject.Properties.Name -contains $k) { $Config.Data.PSObject.Properties.Remove($k) } }
    $set = [ordered]@{}
    foreach ($k in @($Changes.Keys)) { if ($Changes[$k]) { $set[$k] = $Changes[$k] } }
    Add-MissingSettings -Config $Config -Missing $set
}

# ---- the folders things are installed in ------------------------------------------------------------------

# The folder [Name] in config.json names, as a full path, or ''.
function Get-ConfigFolder {
    param($Config, [Parameter(Mandatory)][string]$Name)
    if (-not $Config -or -not $Config.Valid -or $Config.Data.PSObject.Properties.Name -notcontains $Name) { return '' }
    $v = [string]$Config.Data.$Name
    if ($v -notmatch '^[A-Za-z]:[\\/]') { return '' }
    return [IO.Path]::GetFullPath($v).TrimEnd('\')
}

# The folder of release installs (the same rule as installRoot in bridge\releases.js).
function Get-InstallRoot {
    param($Config = $null)
    if ($env:CUFF_INSTALL_DIR) { return [IO.Path]::GetFullPath($env:CUFF_INSTALL_DIR).TrimEnd('\') }
    $saved = Get-ConfigFolder -Config $Config -Name 'CUFF_INSTALL_DIR'
    if ($saved) { return $saved }
    return (Join-Path $env:LOCALAPPDATA 'cuff-code')
}

# The install folder [Root] is a version of (<folder>\versions\<x.y.z>), or ''.
function Get-ReleaseRoot {
    param([Parameter(Mandatory)][string]$Root)
    $full = [IO.Path]::GetFullPath($Root).TrimEnd('\')
    $versions = Split-Path $full -Parent
    if ((Split-Path $full -Leaf) -match '^\d+\.\d+\.\d+(-rc\.\d+)?$' -and $versions -and (Split-Path $versions -Leaf) -eq 'versions') { return (Split-Path $versions -Parent) }
    return ''
}

# Whether things may be installed in [Path]: { Ok; Path; Reason }. It must be a folder of its own on a local drive: new,
# empty, or one of [Ours]. Only looks; nothing is made.
function Test-InstallFolder {
    param([string]$Path = '', [string[]]$Ours = @())
    $no = { param($why) [pscustomobject]@{ Ok = $false; Path = ''; Reason = $why } }
    $text = ([string]$Path).Trim().Trim('"').Trim()
    if ($text -notmatch '^[A-Za-z]:[\\/]') { return (& $no 'Enter a full path that starts with a drive letter, like D:\cuff-code') }
    if ($text.Substring(2) -match '[\*\?"<>|:%;]') { return (& $no 'A path cannot contain any of these characters: * ? " < > | : % ;') }
    try { $full = [IO.Path]::GetFullPath($text).TrimEnd('\') } catch { return (& $no 'That path is not valid') }
    $drive = [IO.Path]::GetPathRoot($full + '\')
    if ($full.Length -le 2) { return (& $no 'That is a whole drive. Choose a folder on it') }
    if (-not [IO.Directory]::Exists($drive)) { return (& $no ('There is no drive ' + $drive)) }
    if (([IO.DriveInfo]$drive).DriveType -eq 'Network') { return (& $no 'Network drives are not supported. Choose a folder on this PC') }
    foreach ($p in (Get-ProtectedFolders)) { if ($full -ieq $p) { return (& $no ('That is a system or personal folder. Choose a new folder in it, like ' + $full + '\cuff-code')) } }
    foreach ($p in @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if ($p -and ($full + '\').StartsWith($p.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return (& $no 'That folder requires administrator rights. Choose a different folder') }
    }
    if ([IO.File]::Exists($full)) { return (& $no 'That is a file. Choose a folder') }
    $mine = @($Ours | Where-Object { $_ -and ([IO.Path]::GetFullPath($_).TrimEnd('\') -ieq $full) }).Count -gt 0
    if (-not $mine -and [IO.Directory]::Exists($full)) {
        try { $any = @([IO.Directory]::GetFileSystemEntries($full)).Count -gt 0 } catch { return (& $no ('That folder cannot be opened: ' + $_.Exception.Message.TrimEnd('.'))) }
        if ($any) { return (& $no ('That folder already has other files in it. Choose a new or empty folder, like ' + $full + '\cuff-code')) }
    }
    return [pscustomobject]@{ Ok = $true; Path = $full; Reason = '' }
}

# Asks for a folder. Enter (or a window that cannot be asked) takes the default, returned as ''.
function Read-Folder {
    param([Parameter(Mandatory)][string]$Question, [Parameter(Mandatory)][string]$Default, [string[]]$Ours = @())
    Write-Host ''
    Write-Wrapped -Text $Question -Indent 2
    while ($true) {
        try { $answer = Read-Host ('  Folder [' + $Default + ']') } catch { return '' }
        if ($null -eq $answer -or $answer.Trim() -eq '' -or $answer.Trim().TrimEnd('\') -ieq $Default) { return '' }
        $check = Test-InstallFolder -Path $answer -Ours $Ours
        if ($check.Ok) { return $check.Path }
        Write-Host ('  ' + $check.Reason + '.')
    }
}

# The MCP server's public address as config.json keeps it: https and a host name (and a port), no path, no slash at
# the end (it is the OAuth issuer, and the only name the server answers). '' when it is not one.
function ConvertTo-McpUrl {
    param([string]$Text = '')
    $url = $Text.Trim().TrimEnd('/')
    if ($url -match '^https://[A-Za-z0-9.-]+(:\d+)?$') { return $url }
    return ''
}

# Asks for the MCP server's public address. Enter (or a window that cannot be asked) leaves it out, returned as ''.
function Read-McpUrl {
    param([Parameter(Mandatory)][string]$Question)
    Write-Host ''
    Write-Wrapped -Text $Question -Indent 2
    while ($true) {
        try { $answer = Read-Host '  Address (Enter for none)' } catch { return '' }
        if ($null -eq $answer -or $answer.Trim() -eq '') { return '' }
        $url = ConvertTo-McpUrl $answer
        if ($url) { return $url }
        Write-Host '  Give it as https://<name> (no path), e.g. https://mcp.example.com, or press Enter for none.'
    }
}

# Makes a folder things are installed in. A new folder outside your profile is limited to you, the system and
# administrators: on most drives any account of this computer could otherwise change programs that run as you.
function New-InstallFolder {
    param([Parameter(Mandatory)][string]$Path)
    if (([IO.Directory]::Exists($Path)) -and @([IO.Directory]::GetFileSystemEntries($Path)).Count -gt 0) { return }
    New-Item -ItemType Directory -Force -Path $Path | Out-Null
    if (($Path + '\').StartsWith($HOME.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return }
    Set-OwnerOnlyAcl -Path $Path
    $out = Invoke-Program -FilePath 'icacls.exe' -Arguments @($Path, '/grant', '*S-1-5-32-544:(OI)(CI)F') -MergeErrors
    if ($LASTEXITCODE -ne 0) { throw ('icacls failed: ' + ($out -join ' ')) }
}

# ---- who can open a folder (by SID, so it works in any language) -----------------------------------------

function Get-AclOthers {
    param([Parameter(Mandatory)][string]$Path)
    $me = Get-CurrentSid
    $allowed = @($me, 'S-1-5-18', 'S-1-5-32-544', 'S-1-3-0')
    $names = @{ 'S-1-1-0' = 'Everyone'; 'S-1-5-11' = 'Authenticated Users'; 'S-1-5-32-545' = 'Users'; 'S-1-5-4' = 'Interactive' }
    $others = New-Object System.Collections.ArrayList
    foreach ($rule in (Get-Acl -LiteralPath $Path).Access) {
        if ($rule.AccessControlType -ne 'Allow') { continue }
        try { $sid = $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } catch { $sid = [string]$rule.IdentityReference }
        if ($allowed -contains $sid) { continue }
        $label = if ($names.ContainsKey($sid)) { $names[$sid] } else { $sid }
        if (-not $others.Contains($label)) { [void]$others.Add($label) }
    }
    return $others.ToArray()
}

# True when the folder does not take its access from its parent and nobody but you and the system is let in.
function Test-OwnerOnlyAcl {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return $false }
    $acl = Get-Acl -LiteralPath $Path
    if (-not $acl.AreAccessRulesProtected) { return $false }
    return (@(Get-AclOthers -Path $Path).Count -eq 0)
}

# The icacls command line (as text) that limits [Path] to the current user and the system, passed on to files made in it later.
function Get-OwnerOnlyAclArguments {
    param([Parameter(Mandatory)][string]$Path)
    $sid = Get-CurrentSid
    return @($Path, '/inheritance:r', '/grant:r', ('*' + $sid + ':(OI)(CI)F'), '/grant:r', '*S-1-5-18:(OI)(CI)F')
}

# Limits [Path] to you and the system, then proves this account can still use the folder (the bridge runs as you).
# If it cannot, the access is put back to what the parent gives and an error is thrown.
function Set-OwnerOnlyAcl {
    param([Parameter(Mandatory)][string]$Path)
    # First back to what the parent gives (this drops entries someone added to the folder itself), then cut the tie to the
    # parent and grant only you and the system. Files made in the folder later follow the folder's access.
    $out = Invoke-Program -FilePath 'icacls.exe' -Arguments @($Path, '/reset') -MergeErrors
    if ($LASTEXITCODE -ne 0) { throw ('icacls failed: ' + ($out -join ' ')) }
    $args1 = Get-OwnerOnlyAclArguments -Path $Path
    $out = Invoke-Program -FilePath 'icacls.exe' -Arguments $args1 -MergeErrors
    if ($LASTEXITCODE -ne 0) { & icacls.exe $Path /reset | Out-Null; throw ('icacls failed: ' + ($out -join ' ')) }
    try {
        if (Test-Path -LiteralPath $Path -PathType Container) {
            $probe = Join-Path $Path ('.access-test-' + [guid]::NewGuid().ToString('N'))
            [IO.File]::WriteAllText($probe, 'x')
            [void][IO.File]::ReadAllText($probe)
            Remove-Item -LiteralPath $probe -Force
            $token = Join-Path $Path 'token'
            if (Test-Path -LiteralPath $token) { [void][IO.File]::ReadAllText($token) }  # read, never shown
        } else {
            [void][IO.File]::ReadAllText($Path)
        }
    } catch {
        & icacls.exe $Path /reset | Out-Null
        throw ('After limiting the folder this account could not use it (' + $_.Exception.Message + '); the access was put back as it was inherited.')
    }
}

# ---- the firewall rule (only for -Lan) ------------------------------------------------------------------

$script:FirewallRuleName = 'Cuff Code bridge (LAN)'
$script:TaskName = 'Cuff Code bridge'

function Get-FirewallSpec {
    param([Parameter(Mandatory)][int]$Port, [Parameter(Mandatory)][string]$Node)
    return [ordered]@{
        DisplayName   = $script:FirewallRuleName
        Direction     = 'Inbound'
        Action        = 'Allow'
        Profile       = 'Private'
        Protocol      = 'TCP'
        LocalPort     = $Port
        Program       = $Node
        RemoteAddress = 'LocalSubnet'
    }
}

# The same command as text, for the person to run themselves (in an elevated PowerShell) when this one is not.
function Format-FirewallCommand {
    param([Parameter(Mandatory)]$Spec)
    $parts = foreach ($k in $Spec.Keys) {
        $v = [string]$Spec[$k]
        if ($v -match '^[A-Za-z0-9]+$') { '-' + $k + ' ' + $v } else { '-' + $k + ' ''' + $v.Replace('''', '''''') + '''' }
    }
    return 'New-NetFirewallRule ' + ($parts -join ' ')
}

# The existing rule(s) of this name, as { Rule; Program; Protocol; LocalPort; RemoteAddress }, or nothing.
function Get-ExistingFirewallRules {
    param([string]$Name = $script:FirewallRuleName)
    $found = @(Get-NetFirewallRule -DisplayName $Name -ErrorAction SilentlyContinue)
    foreach ($r in $found) {
        $app = $r | Get-NetFirewallApplicationFilter
        $port = $r | Get-NetFirewallPortFilter
        $addr = $r | Get-NetFirewallAddressFilter
        [pscustomobject]@{ Rule = $r; Program = [string]$app.Program; Protocol = [string]$port.Protocol; LocalPort = (@($port.LocalPort) -join ','); RemoteAddress = (@($addr.RemoteAddress) -join ',') }
    }
}

# Whether one existing rule is exactly [Spec]: enabled, Private only, that program, that port, LocalSubnet only.
function Test-FirewallRuleMatches {
    param([Parameter(Mandatory)]$Existing, [Parameter(Mandatory)]$Spec)
    $r = $Existing.Rule
    return ([string]$r.Enabled -eq 'True' -and [string]$r.Direction -eq 'Inbound' -and [string]$r.Action -eq 'Allow' -and [string]$r.Profile -eq 'Private' `
        -and $Existing.Protocol -eq 'TCP' -and $Existing.LocalPort -eq [string]$Spec.LocalPort -and $Existing.RemoteAddress -eq 'LocalSubnet' `
        -and $Existing.Program -ieq [string]$Spec.Program)
}

# ---- this computer's home-network address (-Lan) -----------------------------------------------------------

# Whether [Address] is a private IPv4 address (10/8, 172.16/12, 192.168/16).
function Test-PrivateIPv4 {
    param([string]$Address)
    $m = [regex]::Match([string]$Address, '^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$')
    if (-not $m.Success) { return $false }
    $o = 1..4 | ForEach-Object { [int]$m.Groups[$_].Value }
    if (($o | Where-Object { $_ -gt 255 }).Count -gt 0) { return $false }
    return ($o[0] -eq 10) -or ($o[0] -eq 172 -and $o[1] -ge 16 -and $o[1] -le 31) -or ($o[0] -eq 192 -and $o[1] -eq 168)
}

# The one address the bridge could listen on instead of every interface, or $null when there is not exactly
# one. [Candidates]: { Address; Category; HasGateway } for each IPv4 address of this computer. Exactly one
# distinct private IPv4 address must be on an adapter whose network Windows calls Private and which has a
# default gateway (that leaves out WSL's and Hyper-V's virtual switches, which have none). Two connected
# networks (Wi-Fi and a cable), or none, mean no choice is made for you.
function Select-LanAddress {
    param($Candidates)
    $good = @($Candidates | Where-Object { $_ -and (Test-PrivateIPv4 $_.Address) -and [string]$_.Category -eq 'Private' -and $_.HasGateway })
    $addresses = @($good | ForEach-Object { [string]$_.Address } | Sort-Object -Unique)
    if ($addresses.Count -eq 1) { return $addresses[0] }
    return $null
}

# What this computer's adapters say (read only): { Address; Alias; Category; HasGateway } per IPv4 address.
function Get-LanCandidates {
    try {
        $profiles = @{}; $networks = @{}
        foreach ($p in @(Get-NetConnectionProfile -ErrorAction Stop)) { $profiles[[int]$p.InterfaceIndex] = [string]$p.NetworkCategory; $networks[[int]$p.InterfaceIndex] = [string]$p.Name }
        $gateways = @{}
        foreach ($c in @(Get-NetIPConfiguration -ErrorAction Stop)) { if ($c.IPv4DefaultGateway) { $gateways[[int]$c.InterfaceIndex] = $true } }
        foreach ($a in @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop)) {
            if ([string]$a.AddressState -ne 'Preferred' -or [string]$a.IPAddress -like '127.*') { continue }
            [pscustomobject]@{ Address = [string]$a.IPAddress; Alias = [string]$a.InterfaceAlias; Network = [string]$networks[[int]$a.InterfaceIndex]; Category = [string]$profiles[[int]$a.InterfaceIndex]; HasGateway = [bool]$gateways[[int]$a.InterfaceIndex] }
        }
    } catch { }
}

# The networks of [Candidates], for a person: each one's name (the adapter's, where Windows has none) and this PC's address on it.
function Format-Networks {
    param($Candidates)
    return (@($Candidates | ForEach-Object { $(if ($_.Network) { $_.Network } else { $_.Alias }) + ' (' + $_.Address + ')' }) -join ', ')
}

# ---- deleting only what is ours --------------------------------------------------------------------------

function Get-ProtectedFolders {
    $list = @($HOME, $env:USERPROFILE, $env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:APPDATA, $env:LOCALAPPDATA, $env:ProgramData, $env:SystemDrive, $env:TEMP, (Split-Path $HOME -Parent))
    return @($list | Where-Object { $_ } | ForEach-Object { [IO.Path]::GetFullPath($_).TrimEnd('\') })
}

# Links (junctions, symbolic links) at or under [Path], not followed into. Account folders hold a junction to
# your Claude projects folder, which must never be deleted through.
function Find-Links {
    param([Parameter(Mandatory)][string]$Path)
    $links = New-Object System.Collections.ArrayList
    $stack = New-Object System.Collections.Stack
    $stack.Push($Path)
    while ($stack.Count -gt 0) {
        $dir = [string]$stack.Pop()
        foreach ($d in [IO.Directory]::GetDirectories($dir)) {
            if ([IO.File]::GetAttributes($d) -band [IO.FileAttributes]::ReparsePoint) { [void]$links.Add($d) } else { $stack.Push($d) }
        }
        foreach ($f in [IO.Directory]::GetFiles($dir)) {
            if ([IO.File]::GetAttributes($f) -band [IO.FileAttributes]::ReparsePoint) { [void]$links.Add($f) }
        }
    }
    return $links.ToArray()
}

# Decides whether [Path] may be deleted as the folder we expect: { Ok; Reason }. [Expected] is where it must be.
# Real paths are compared (full path, no .. , no link anywhere on the way down to it), never patterns.
function Test-SafeDeletePath {
    param([string]$Path = '', [string]$Expected = '', [string]$MustContain = '')
    $no = { param($why) [pscustomobject]@{ Ok = $false; Reason = $why } }
    if ([string]::IsNullOrWhiteSpace($Path) -or [string]::IsNullOrWhiteSpace($Expected)) { return (& $no 'no path') }
    if ($Path -match '[\*\?]' -or $Expected -match '[\*\?]') { return (& $no 'a path with wildcards') }
    try { $full = [IO.Path]::GetFullPath($Path).TrimEnd('\'); $exp = [IO.Path]::GetFullPath($Expected).TrimEnd('\') } catch { return (& $no 'not a valid path') }
    if ($full -ine $exp) { return (& $no ('"' + $full + '" is not the expected folder "' + $exp + '"')) }
    $root = [IO.Path]::GetPathRoot($full).TrimEnd('\')
    if ($full -ieq $root) { return (& $no 'a drive root') }
    foreach ($p in (Get-ProtectedFolders)) { if ($full -ieq $p) { return (& $no ('"' + $full + '" is a system or personal folder, not ours')) } }
    # Every step of the way down from the drive root must be a real folder, not a link to somewhere else.
    $walk = $root
    foreach ($part in ($full.Substring($root.Length).Trim('\') -split '\\')) {
        if (-not $part) { continue }
        $walk = Join-Path $walk $part
        if (Test-Path -LiteralPath $walk) {
            if ([IO.File]::GetAttributes($walk) -band [IO.FileAttributes]::ReparsePoint) { return (& $no ('"' + $walk + '" is a link, not a real folder: delete it yourself if you mean to')) }
        }
    }
    if (-not (Test-Path -LiteralPath $full)) { return [pscustomobject]@{ Ok = $true; Reason = 'does not exist' } }
    if (-not [IO.Directory]::Exists($full)) { return (& $no 'not a folder') }
    if ($MustContain -and -not (Test-Path -LiteralPath (Join-Path $full $MustContain))) { return (& $no ('it has no "' + $MustContain + '" in it, so it does not look like ours')) }
    return [pscustomobject]@{ Ok = $true; Reason = 'ok' }
}

# Deletes the folder [Path] after Test-SafeDeletePath said yes. Links inside are removed as links (what they
# point to is never touched), then the rest. Returns { Path; Said; EmptyLeft; Note }: Said, the links removed, as text lines;
# EmptyLeft, $true when every file in it was deleted but the (now empty) folder itself could not be removed because
# another program has it open, and Note says so in plain words. Throws when a file is left in it.
function Remove-OwnedFolder {
    param([Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][string]$Expected, [string]$MustContain = '')
    $check = Test-SafeDeletePath -Path $Path -Expected $Expected -MustContain $MustContain
    if (-not $check.Ok) { throw ('Refusing to delete: ' + $check.Reason) }
    $said = New-Object System.Collections.ArrayList
    if (-not (Test-Path -LiteralPath $Path)) { return [pscustomobject]@{ Path = $Path; Said = @(); EmptyLeft = $false; Note = '' } }
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    foreach ($l in (Find-Links -Path $full)) {
        if ([IO.Directory]::Exists($l)) { [IO.Directory]::Delete($l) } else { [IO.File]::Delete($l) }
        [void]$said.Add('removed the link ' + $l + ' (what it points to was not touched)')
    }
    try {
        Remove-Item -LiteralPath $full -Recurse -Force -Confirm:$false -ErrorAction Stop
    } catch {
        $why = $_.Exception.Message
        # Something may hold the folder only for a moment (a program that just ended, a virus scan): try a few times.
        for ($i = 0; $i -lt 5 -and [IO.Directory]::Exists($full); $i++) {
            if (@([IO.Directory]::GetFiles($full, '*', [IO.SearchOption]::AllDirectories)).Count -gt 0) { break }
            Start-Sleep -Milliseconds 400
            try { Remove-Item -LiteralPath $full -Recurse -Force -Confirm:$false -ErrorAction Stop } catch { $why = $_.Exception.Message }
        }
        if ([IO.Directory]::Exists($full)) {
            $files = @([IO.Directory]::GetFiles($full, '*', [IO.SearchOption]::AllDirectories))
            if ($files.Count -gt 0) {
                throw ('Not everything in ' + $full + ' could be deleted: ' + $files.Count + ' file(s) are left in it (' + $why + '). Close what uses them and run this again.')
            }
            $note = ('Every file in it was deleted, but the empty folder ' + $full + ' is left: another program still has it open, so Windows does not let it be removed (' + $why + '). Nothing is in it any more; it is safe to delete it later, once that program has ended (after a restart at the latest).')
            return [pscustomobject]@{ Path = $full; Said = $said.ToArray(); EmptyLeft = $true; Note = $note }
        }
    }
    return [pscustomobject]@{ Path = $full; Said = $said.ToArray(); EmptyLeft = $false; Note = '' }
}

# ---- Python packages ---------------------------------------------------------------------------------------

# name == version lines of a requirements file.
function Get-PinnedPackages {
    param([Parameter(Mandatory)][string]$File)
    $pins = [ordered]@{}
    foreach ($line in [IO.File]::ReadAllLines($File)) {
        if ($line -match '^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*==\s*([^\s;#\\]+)') { $pins[$Matches[1]] = $Matches[2] }
    }
    return $pins
}

# Whether every pinned package is installed at that version in the environment of [Python]. Isolated (-I): nothing of the current folder or PYTHON* settings is used.
function Test-PinnedPackages {
    param([Parameter(Mandatory)][string]$Python, [Parameter(Mandatory)][string]$File)
    if (-not (Test-Path -LiteralPath $Python)) { return $false }
    $pins = Get-PinnedPackages -File $File
    if ($pins.Count -eq 0) { return $false }
    $code = "import sys, importlib.metadata as m`nfor n in sys.argv[1:]:`n    try: print(n + '==' + m.version(n))`n    except Exception: print(n + '==missing')"
    $got = Invoke-Program -FilePath $Python -Arguments (@('-I', '-c', $code) + @($pins.Keys))
    if ($LASTEXITCODE -ne 0) { return $false }
    $have = @{}
    foreach ($l in $got) { if ($l -match '^(.+)==(.+)$') { $have[$Matches[1].ToLower().Replace('_', '-')] = $Matches[2] } }
    foreach ($k in $pins.Keys) {
        $key = $k.ToLower().Replace('_', '-')
        if (-not $have.ContainsKey($key) -or $have[$key] -ne $pins[$k]) { return $false }
    }
    return $true
}

# Where the dictation setup (the speech server's .venv and its downloaded models\) lives for the copy in $Root, the
# same rule as speechHome in bridge\releases.js: $env:CUFF_STT_HOME when set (or CUFF_STT_HOME in [Config]); for a release install
# (<install folder>\versions\<x.y.z>) <install folder>\stt, beside the versions, so every update finds it and pruning
# an old version never deletes it; for a git checkout or any other copy, its own bridge\stt.
function Get-SpeechHome {
    param([Parameter(Mandatory)][string]$Root, $Config = $null)
    if ($env:CUFF_STT_HOME) { return [IO.Path]::GetFullPath($env:CUFF_STT_HOME) }
    $saved = Get-ConfigFolder -Config $Config -Name 'CUFF_STT_HOME'
    if ($saved) { return $saved }
    $full = [IO.Path]::GetFullPath($Root).TrimEnd('\', '/')
    $versions = Split-Path $full -Parent
    # A release candidate's folder is named for it (2.1.0-rc.3): a version folder like any other.
    if ((Split-Path $full -Leaf) -match '^\d+\.\d+\.\d+(-rc\.\d+)?$' -and (Split-Path $versions -Leaf) -eq 'versions') {
        return (Join-Path (Split-Path $versions -Parent) 'stt')
    }
    return (Join-Path $full 'bridge\stt')
}

# The requirements file to install from: a hash-locked one if the repository has one, otherwise requirements.txt.
# { File; Hashes }
function Get-RequirementsFile {
    param([Parameter(Mandatory)][string]$SttDir)
    $locked = @(Get-ChildItem -LiteralPath $SttDir -Filter 'requirements*.txt' -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -ne 'requirements.txt' } |
        Where-Object { (Select-String -LiteralPath $_.FullName -Pattern '--hash=' -Quiet) } | Sort-Object Name)
    if ($locked.Count -gt 0) { return [pscustomobject]@{ File = $locked[0].FullName; Hashes = $true } }
    $plain = Join-Path $SttDir 'requirements.txt'
    if (Select-String -LiteralPath $plain -Pattern '--hash=' -Quiet) { return [pscustomobject]@{ File = $plain; Hashes = $true } }
    return [pscustomobject]@{ File = $plain; Hashes = $false }
}

# pip's arguments: PyPI only (no extra index, no find-links, nothing from the person's pip settings or environment), binary packages only
# (so no package's build script runs), and every hash checked when the file has them.
function Get-PipArguments {
    param([Parameter(Mandatory)][string]$File, [bool]$Hashes)
    $a = @('-I', '-m', 'pip', 'install', '--isolated', '--no-input', '--disable-pip-version-check', '--only-binary=:all:', '--index-url', 'https://pypi.org/simple')
    if ($Hashes) { $a += '--require-hashes' }
    $a += @('-r', $File)
    return $a
}

# ---- WSL -----------------------------------------------------------------------------------------------------

# Names of the installed WSL distros (wsl.exe writes UTF-16, so the console encoding is switched for the call).
function Get-WslDistros {
    $old = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = [Text.Encoding]::Unicode
        $out = Invoke-Program -FilePath 'wsl.exe' -Arguments @('--list', '--quiet')
        if ($LASTEXITCODE -ne 0) { return @() }
        return @($out | ForEach-Object { ([string]$_).Replace([string][char]0, '').Trim() } | Where-Object { $_ })
    } catch { return @() } finally { [Console]::OutputEncoding = $old }
}

function Test-DistroName { param([string]$Name) return ($Name -match '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') }

# One argument as a Windows command line gives it to a program (quoted when it has a space or a quote in it).
function ConvertTo-ProcessArgument {
    param([string]$Value)
    if ($Value -and $Value -notmatch '[\s"]') { return $Value }
    $quoted = [regex]::Replace($Value, '(\\*)"', { param($m) $m.Groups[1].Value + $m.Groups[1].Value + '\"' })
    $quoted = [regex]::Replace($quoted, '(\\+)$', { param($m) $m.Groups[1].Value + $m.Groups[1].Value })
    return '"' + $quoted + '"'
}

# Starts [FilePath] with [Arguments] and gives it [Text] on its standard input, exactly: line ends LF only, UTF-8 without a
# byte-order mark, and nothing after the text's last character. (A string piped to a program in PowerShell gets a CR LF
# added at the end, which "bash -s" reads as one more command, "\r", that fails; and on a UTF-8 console Windows
# PowerShell puts a byte-order mark in front.) [FilePath] is looked up on PATH the way PowerShell does. With
# [Capture] its output and its error output are redirected for the caller to read; otherwise they go where this
# script's output goes. Returns the started process.
function Start-WithInput {
    param([string]$FilePath, [string[]]$Arguments, [string]$Text, [bool]$Capture)
    $found = Get-Command -Name $FilePath -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $FilePath = $found.Source }
    $bytes = (New-Object Text.UTF8Encoding $false).GetBytes($Text.Replace("`r", ''))
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $psi.Arguments = (@($Arguments | ForEach-Object { ConvertTo-ProcessArgument $_ }) -join ' ')
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    if ($Capture) { $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true }
    # Windows PowerShell's .NET writes the console's input encoding's byte-order mark to the program's input as it starts
    # it (on a UTF-8 console): for the start, that encoding is one without.
    $oldIn = $null
    try { if ([Console]::InputEncoding.GetPreamble().Length -gt 0) { $oldIn = [Console]::InputEncoding; [Console]::InputEncoding = New-Object Text.UTF8Encoding $false } } catch { $oldIn = $null }
    try { $p = [Diagnostics.Process]::Start($psi) }
    finally { if ($oldIn) { try { [Console]::InputEncoding = $oldIn } catch { } } }
    try {
        $in = $p.StandardInput.BaseStream
        $in.Write($bytes, 0, $bytes.Length)
        $in.Flush()
    } catch [IO.IOException] {
        # The program ended before it read all of it: its exit code says how it went.
    } finally { try { $p.StandardInput.Close() } catch { } }
    return $p
}

# Runs [FilePath] with [Text] on its standard input (see Start-WithInput); what it prints goes where this script's
# output goes. Returns the program's exit code.
function Invoke-WithInput {
    param([Parameter(Mandatory)][string]$FilePath, [string[]]$Arguments = @(), [Parameter(Mandatory)][AllowEmptyString()][string]$Text)
    $p = Start-WithInput -FilePath $FilePath -Arguments $Arguments -Text $Text -Capture $false
    $p.WaitForExit()
    return $p.ExitCode
}

# The same for a short script whose answer is wanted: { Code; Output }. Its error output is read and dropped, so
# nothing it says there can end this script. [Text] must fit in the pipe (a few KB): it is written before the output
# is read.
function Invoke-WithInputForOutput {
    param([Parameter(Mandatory)][string]$FilePath, [string[]]$Arguments = @(), [Parameter(Mandatory)][AllowEmptyString()][string]$Text)
    $p = Start-WithInput -FilePath $FilePath -Arguments $Arguments -Text $Text -Capture $true
    $errors = $p.StandardError.ReadToEndAsync()
    $out = $p.StandardOutput.ReadToEnd()
    $p.WaitForExit()
    try { [void]$errors.Wait(5000) } catch { }
    return [pscustomobject]@{ Code = $p.ExitCode; Output = $out }
}

# Runs a program and returns the lines it printed. Its error output is dropped, or with -MergeErrors kept as lines among
# the output. Use this, not "2>$null" or "2>&1": under $ErrorActionPreference = 'Stop', Windows PowerShell 5.1 turns the
# first line a program writes to its error output into an error that ends the script when that output is redirected.
# $LASTEXITCODE is the program's exit code afterwards, as usual.
function Invoke-Program {
    param([Parameter(Mandatory)][string]$FilePath, [string[]]$Arguments = @(), [switch]$MergeErrors)
    $ErrorActionPreference = 'Continue'
    if ($MergeErrors) { $out = & $FilePath @Arguments 2>&1 }
    else { $out = & $FilePath @Arguments 2>$null }
    return @($out | ForEach-Object { [string]$_ })
}

# ---- the computer voice in WSL -------------------------------------------------------------------------------------

# What install.ps1 asks the distro, as root, to see whether the voice server is installed. It prints the owner of
# /opt/tontaube and the commit its checkout is at, or nothing when the install is not complete (no environment, no
# tontaube user). git runs as the user that owns the checkout (tontaube once setup.sh has run; root for an install an
# older setup.sh made): git refuses a checkout someone else owns ("dubious ownership"), and root should not run a
# repository's settings that another user can change. Every error goes to /dev/null inside bash.
$script:VoiceProbe = (@(
    'exec 2>/dev/null'
    'd=/opt/tontaube'
    'test -x "$d/.venv/bin/python" || exit 0'
    'id tontaube >/dev/null || exit 0'
    'owner=$(stat -c %U "$d") || exit 0'
    'home=$(getent passwd "$owner" | cut -d: -f6)'
    'commit=$(runuser -u "$owner" -- env "HOME=${home:-/}" git -C "$d" rev-parse HEAD) || exit 0'
    'echo "owner=$owner commit=$commit"'
) -join "`n") + "`n"

# Reads the probe's answer: { Owner; Commit }, or $null when it gave none.
function Read-VoiceProbe {
    param([string]$Output)
    $m = [regex]::Match([string]$Output, '(?m)^owner=([a-z_][a-z0-9_-]*) commit=([0-9a-f]{40})\s*$')
    if (-not $m.Success) { return $null }
    return [pscustomobject]@{ Owner = $m.Groups[1].Value; Commit = $m.Groups[2].Value }
}

# Asks the WSL distro [Distro] (through [Wsl]: wsl.exe, or a stand-in in the tests) how the voice server is installed:
# { Owner; Commit }, or $null when it is not (or the distro could not be asked). Nothing the distro writes to its error
# output, and no exit code, ends this script.
function Get-VoiceServerInstall {
    param([Parameter(Mandatory)][string]$Distro, [string]$Wsl = 'wsl.exe')
    try {
        $r = Invoke-WithInputForOutput -FilePath $Wsl -Arguments @('-d', $Distro, '-u', 'root', '--', 'bash', '-s') -Text $script:VoiceProbe
    } catch { return $null }
    if ($r.Code -ne 0) { return $null }
    return (Read-VoiceProbe -Output $r.Output)
}

# Whether that install is the one setup.sh leaves at [Commit]: the checkout at that commit, owned by the tontaube user.
# One an older setup.sh made (owned by root) is not: setup.sh runs again and hands it to the user.
function Test-VoiceServerReady {
    param($Install, [string]$Commit)
    return [bool]($Install -and $Commit -and $Install.Commit -eq $Commit -and $Install.Owner -eq 'tontaube')
}

# ---- the node program -----------------------------------------------------------------------------------------

# Finds node.exe: the one asked for, the one in config.json ("node"), or the one on PATH. Returns { Path; Version; OnPath } or $null.
function Find-Node {
    param([string]$Hint = '', $Config = $null)
    $candidates = New-Object System.Collections.ArrayList
    if ($Hint) { [void]$candidates.Add($Hint) }
    if ($Config -and $Config.Valid -and $Config.Data.PSObject.Properties.Name -contains 'node') { [void]$candidates.Add([string]$Config.Data.node) }
    $onPath = Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($onPath) { [void]$candidates.Add($onPath.Source) }
    foreach ($c in $candidates) {
        if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) {
            $v = (Invoke-Program -FilePath $c -Arguments @('--version')) -join ''
            if ($v -match '^v(\d+)\.') {
                # Long names on both sides: one may be given in its short form (C:\PROGRA~1\nodejs\node.exe).
                $full = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $c).Path)
                $same = $onPath -and ([IO.Path]::GetFullPath($onPath.Source) -ieq $full)
                return [pscustomobject]@{ Path = $full; Version = $v; Major = [int]$Matches[1]; OnPath = [bool]$same }
            }
        }
    }
    return $null
}

# Waits for something to listen on 127.0.0.1:[Port] (or to stop, with -Gone).
function Wait-Port {
    param([int]$Port, [int]$Seconds = 15, [switch]$Gone)
    $end = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $end) {
        $up = Test-Port -Port $Port
        if ($up -ne [bool]$Gone) { return $true }
        Start-Sleep -Milliseconds 300
    }
    return $false
}

function Test-Port {
    param([int]$Port)
    $c = New-Object Net.Sockets.TcpClient
    try {
        $iar = $c.BeginConnect('127.0.0.1', $Port, $null, $null)
        if ($iar.AsyncWaitHandle.WaitOne(1000) -and $c.Connected) { return $true }
        return $false
    } catch { return $false } finally { $c.Close() }
}
