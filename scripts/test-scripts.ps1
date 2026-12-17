# Tests for install.ps1, uninstall.ps1, doctor.ps1 and scripts\common.ps1.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-scripts.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-scripts.ps1 -NodePath C:\path\to\node.exe
#
# Everything happens in a temporary folder: a bridge of its own on a free port, its own state folder, a
# junction to a decoy folder. Your real bridge folder, firewall, scheduled tasks and WSL are never changed
# (the firewall, task and WSL steps are only shown with -WhatIf; install.ps1 and uninstall.ps1 get stand-ins for wsl.exe
# and claude.exe, and Git Bash, when installed, stands in for bash in WSL). It refuses to run against port 8477.
# -Only 'Settings file','Packages' runs just those groups (the install.ps1 and uninstall.ps1 groups depend on each other).
# CUFF_TEST_PYTHON (optional): a python.exe whose packages the package check is tried against (read only).
param([string]$NodePath = '', [string[]]$Only = @())

$ErrorActionPreference = 'Stop'
$Only = @($Only | ForEach-Object { $_ -split ',' } | Where-Object { $_ })  # -File passes a list as one comma-separated text
$root = Split-Path $PSScriptRoot -Parent
. (Join-Path $PSScriptRoot 'common.ps1')

$script:pass = 0
$script:failed = New-Object System.Collections.ArrayList
$script:group = ''
function Start-Group([string]$Name) { $script:group = $Name; if ($Only.Count -eq 0 -or $Only -contains $Name) { Write-Host $Name } }
function Test-Case([string]$Name, [scriptblock]$Body) {
    if ($Only.Count -gt 0 -and $Only -notcontains $script:group) { return }
    try { & $Body; $script:pass++; Write-Host ('  ok   ' + $Name) }
    catch { [void]$script:failed.Add($Name); Write-Host ('  FAIL ' + $Name) -ForegroundColor Red; Write-Host ('       ' + $_.Exception.Message) }
}
function Assert-That($Condition, [string]$Message = 'assertion failed') { if (-not $Condition) { throw $Message } }
function Assert-Equal($Actual, $Expected, [string]$Message = '') { if ($Actual -ne $Expected) { throw ("expected '$Expected' but got '$Actual' " + $Message) } }

# The long name: TEMP may be given in its short form (C:\Users\RUNNER~1\...), and the scripts give paths in the long one.
$tmp = [IO.Path]::GetFullPath((Join-Path $env:TEMP ('cw-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))))
New-Item -ItemType Directory -Path $tmp | Out-Null
$node = Find-Node -Hint $NodePath
if (-not $node) { throw 'Node.js not found: pass -NodePath' }
$port = (& $node.Path -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})") -join ''
if ([int]$port -eq 8477 -or [int]$port -lt 1024) { throw 'refusing to use port ' + $port }

# Stand-ins for wsl.exe and claude.exe, first on PATH for install.ps1 and uninstall.ps1 here: no test needs WSL or Claude
# Code, and none can reach a real WSL distro. One small program, built here, that acts by its file name:
#   claude --version     a version line; claude plugin ...: nothing, exit code 0
#   wsl --status         exit code 0; wsl --list --quiet: "cw-test-distro" (in UTF-16, as wsl.exe writes it)
#   wsl ... bash ...     what CW_WSL_PROBE says: "dubious" (git's refusal on the error output, exit code 128, as a
#                        checkout another user owns gives), "answer:<text>" (a line on the error output, then <text>),
#                        otherwise nothing; anything else (--install, --unregister) is refused with exit code 1.
$standinBin = Join-Path $tmp 'standin-bin'
New-Item -ItemType Directory -Path $standinBin | Out-Null
$standinSource = @(
    'using System; using System.IO; using System.Text;'
    'class StandIn { static int Main(string[] a) {'
    '  string me = Path.GetFileNameWithoutExtension(System.Reflection.Assembly.GetEntryAssembly().Location).ToLowerInvariant();'
    '  string all = string.Join(" ", a);'
    '  if (me == "claude" || me == "codex") { if (all == "--version") { Console.WriteLine("2.1.999 (Claude Code)"); return 0; } return all.StartsWith("plugin") ? 0 : 1; }'
    '  if (all == "--status") return 0;'
    '  if (all == "--list --quiet") { byte[] b = Encoding.Unicode.GetBytes("cw-test-distro\r\n"); Stream o = Console.OpenStandardOutput(); o.Write(b, 0, b.Length); o.Flush(); return 0; }'
    '  if (Array.IndexOf(a, "bash") >= 0) {'
    '    if (a[a.Length - 1] == "-s") Console.In.ReadToEnd();'
    '    string mode = Environment.GetEnvironmentVariable("CW_WSL_PROBE") ?? "";'
    '    if (mode == "dubious") { Console.Error.WriteLine("fatal: detected dubious ownership in repository at ''/opt/tontaube''"); return 128; }'
    '    if (mode.StartsWith("answer:")) { Console.Error.WriteLine("a warning on the error output"); Console.WriteLine(mode.Substring(7)); }'
    '    return 0;'
    '  }'
    '  Console.Error.WriteLine("stand-in wsl.exe: not done in tests: " + all); return 1;'
    '} }'
) -join "`r`n"
Add-Type -TypeDefinition $standinSource -OutputAssembly (Join-Path $standinBin 'wsl.exe') -OutputType ConsoleApplication
Copy-Item (Join-Path $standinBin 'wsl.exe') (Join-Path $standinBin 'claude.exe')
# The folders of a Claude Code that has been signed in to, and of the desktop app.
New-Item -ItemType Directory (Join-Path $tmp 'claude\projects'), (Join-Path $tmp 'desktop') -Force | Out-Null

# A child PowerShell with the throwaway environment (never the real folder or port), the stand-ins first on PATH.
function Invoke-Script {
    param([string]$Script, [string[]]$Arguments, [string]$State)
    $env:CUFF_STATE_DIR = $State
    $env:CUFF_PORT = [string]$port
    $env:CUFF_TRAY = '0'
    $env:CLAUDE_CONFIG_DIR = Join-Path $tmp 'claude'
    $env:CUFF_DESKTOP_DIR = Join-Path $tmp 'desktop'
    $env:CUFF_HOST = '127.0.0.1'
    $savedPath = $env:PATH
    try {
        $env:PATH = $standinBin + ';' + $env:PATH
        $env:CUFF_CLAUDE_BIN = Join-Path $standinBin 'claude.exe'
        return Invoke-Child -File (Join-Path $root $Script) -Arguments $Arguments
    } finally { $env:PATH = $savedPath; Remove-Item Env:CUFF_CLAUDE_BIN -ErrorAction SilentlyContinue }
}

# Runs a script in a child PowerShell and collects its output through files (a bridge the script starts keeps running
# and holds a pipe open, so a pipe would never end). Returns { Code; Text }.
function Invoke-Child {
    param([string]$File, [string[]]$Arguments)
    $o = Join-Path $tmp ('out-' + [guid]::NewGuid().ToString('N') + '.txt')
    $quoted = @($Arguments | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } })
    $argList = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $File + '"')) + $quoted
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $p = Start-Process -FilePath $ps -ArgumentList $argList -NoNewWindow -PassThru -RedirectStandardOutput $o -RedirectStandardError ($o + '.err')
    $null = $p.Handle  # keeps the exit code readable
    $p.WaitForExit()
    $text = ''
    foreach ($f in $o, ($o + '.err')) {
        if (-not (Test-Path -LiteralPath $f)) { continue }
        # A bridge the script started still holds the file open for writing: read it without asking for exclusive access.
        $fs = New-Object IO.FileStream($f, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
        try { $text += (New-Object IO.StreamReader($fs)).ReadToEnd() } finally { $fs.Dispose() }
    }
    return [pscustomobject]@{ Code = $p.ExitCode; Text = $text }
}

Start-Group 'Scripts'
Test-Case 'every script parses and is plain ASCII' {
    foreach ($f in 'install.ps1', 'uninstall.ps1', 'doctor.ps1', 'scripts\common.ps1', 'scripts\test-scripts.ps1', 'bridge\start.ps1', 'bridge\pair.ps1') {
        $path = Join-Path $root $f
        $tokens = $null; $errors = $null
        [void][Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
        Assert-That ($errors.Count -eq 0) ($f + ': ' + ($errors | ForEach-Object { $_.Message }) -join '; ')
        Assert-That (-not ([IO.File]::ReadAllText($path) -match '[^\x00-\x7F]')) ($f + ' has a non-ASCII character')
    }
}

Start-Group 'Settings file'
Test-Case 'config: only missing keys are added, existing values and unknown keys stay as they are' {
    $dir = Join-Path $tmp 'cfg1'; New-Item -ItemType Directory $dir | Out-Null
    [IO.File]::WriteAllText((Join-Path $dir 'config.json'), '{ "CUFF_HOST": "127.0.0.1", "mine": { "a": [1, 2] }, "CUFF_TOKEN": "keep-this-token-0123456789" }')
    $c = Read-ConfigFile -StateDir $dir
    $m = Get-MissingSettings -Config $c -Wanted ([ordered]@{ CUFF_HOST = '0.0.0.0'; CUFF_PORT = 9000 })
    Assert-Equal ($m.Keys -join ',') 'CUFF_PORT'
    Add-MissingSettings -Config $c -Missing $m
    $after = Get-Content -Raw (Join-Path $dir 'config.json') | ConvertFrom-Json
    Assert-Equal $after.CUFF_HOST '127.0.0.1'
    Assert-Equal $after.CUFF_TOKEN 'keep-this-token-0123456789'
    Assert-Equal $after.CUFF_PORT 9000
    Assert-Equal $after.mine.a.Count 2
    Assert-That ((Get-MissingSettings -Config (Read-ConfigFile -StateDir $dir) -Wanted ([ordered]@{ CUFF_PORT = 1 })).Count -eq 0) 'a second pass still wants to change something'
}
Test-Case 'config: a file with a byte-order mark is read; one that is not JSON is never written to' {
    $dir = Join-Path $tmp 'cfg2'; New-Item -ItemType Directory $dir | Out-Null
    [IO.File]::WriteAllText((Join-Path $dir 'config.json'), '{ "a": 1 }', (New-Object Text.UTF8Encoding $true))
    Assert-That (Read-ConfigFile -StateDir $dir).Valid 'BOM file rejected'
    $bad = Join-Path $tmp 'cfg3'; New-Item -ItemType Directory $bad | Out-Null
    [IO.File]::WriteAllText((Join-Path $bad 'config.json'), '{ nope')
    $c = Read-ConfigFile -StateDir $bad
    Assert-That (-not $c.Valid) 'bad JSON accepted'
    $threw = $false
    try { Add-MissingSettings -Config $c -Missing ([ordered]@{ x = 1 }) } catch { $threw = $true }
    Assert-That $threw 'wrote into an invalid file'
    Assert-Equal ([IO.File]::ReadAllText((Join-Path $bad 'config.json'))) '{ nope'
}
Test-Case 'config: no file yet is created with just the new keys' {
    $dir = Join-Path $tmp 'cfg4'; New-Item -ItemType Directory $dir | Out-Null
    $c = Read-ConfigFile -StateDir $dir
    Add-MissingSettings -Config $c -Missing ([ordered]@{ node = 'C:\n\node.exe' })
    Assert-Equal ((Get-Content -Raw (Join-Path $dir 'config.json') | ConvertFrom-Json).node) 'C:\n\node.exe'
    Assert-That (-not (Test-Path (Join-Path $dir 'config.json.tmp'))) 'a temporary file was left'
}

Start-Group 'The firewall rule'
Test-Case 'the rule is Private only, TCP, the port, this program, LocalSubnet; the printed command says the same' {
    $spec = Get-FirewallSpec -Port 8477 -Node 'C:\Program Files\nodejs\node.exe'
    Assert-Equal $spec.Profile 'Private'; Assert-Equal $spec.RemoteAddress 'LocalSubnet'; Assert-Equal $spec.Protocol 'TCP'; Assert-Equal $spec.Direction 'Inbound'
    $cmd = Format-FirewallCommand -Spec $spec
    foreach ($want in "-Profile Private", "-Protocol TCP", "-LocalPort 8477", "-RemoteAddress LocalSubnet", "-Program 'C:\Program Files\nodejs\node.exe'", "-Direction Inbound") { Assert-That ($cmd.Contains($want)) ($want + ' missing from: ' + $cmd) }
    Assert-That (-not $cmd.Contains('Any')) 'mentions Any'
}
Test-Case 'a rule counts as already right only when every field matches' {
    $spec = Get-FirewallSpec -Port 8477 -Node 'C:\n\node.exe'
    $good = [pscustomobject]@{ Rule = [pscustomobject]@{ Enabled = 'True'; Direction = 'Inbound'; Action = 'Allow'; Profile = 'Private' }; Program = 'c:\n\NODE.exe'; Protocol = 'TCP'; LocalPort = '8477'; RemoteAddress = 'LocalSubnet' }
    Assert-That (Test-FirewallRuleMatches -Existing $good -Spec $spec) 'good rule rejected'
    foreach ($change in @(@{ Profile = 'Private, Public' }, @{ Profile = 'Any' })) { $r = $good.Rule.PSObject.Copy(); $r.Profile = $change.Profile; Assert-That (-not (Test-FirewallRuleMatches -Existing ([pscustomobject]@{ Rule = $r; Program = $good.Program; Protocol = 'TCP'; LocalPort = '8477'; RemoteAddress = 'LocalSubnet' }) -Spec $spec)) 'wide profile accepted' }
    foreach ($field in 'Program', 'Protocol', 'LocalPort', 'RemoteAddress') {
        $copy = $good.PSObject.Copy(); $copy.$field = 'other'
        Assert-That (-not (Test-FirewallRuleMatches -Existing $copy -Spec $spec)) ($field + ' change accepted')
    }
}

Start-Group 'The home-network address'
Test-Case 'private IPv4 addresses are told apart from public, link-local, carrier-grade and malformed ones' {
    foreach ($a in '10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.1.20') { Assert-That (Test-PrivateIPv4 $a) ($a + ' rejected') }
    foreach ($a in '8.8.4.4', '172.15.0.1', '172.32.0.1', '169.254.1.2', '100.64.0.1', '127.0.0.1', '192.169.1.1', '300.1.1.1', '192.168.1', '', 'fe80::1', '192.168.1.20.5') { Assert-That (-not (Test-PrivateIPv4 $a)) ($a + ' accepted') }
}
Test-Case 'one private address on a Private network with a gateway is chosen; anything unclear chooses nothing' {
    $lan = [pscustomobject]@{ Address = '192.168.1.20'; Alias = 'Wi-Fi'; Category = 'Private'; HasGateway = $true }
    Assert-Equal (Select-LanAddress -Candidates @($lan)) '192.168.1.20'
    # the virtual switches of WSL and Hyper-V next to it: no gateway, so they are not candidates
    $wsl = [pscustomobject]@{ Address = '172.30.208.1'; Alias = 'vEthernet (WSL)'; Category = 'Private'; HasGateway = $false }
    Assert-Equal (Select-LanAddress -Candidates @($wsl, $lan)) '192.168.1.20'
    # the same address listed twice is still one
    Assert-Equal (Select-LanAddress -Candidates @($lan, $lan)) '192.168.1.20'
    # two networks (Wi-Fi and a cable), a Public network, no gateway, a public address, a link-local one, nothing at all
    $cable = [pscustomobject]@{ Address = '192.168.1.21'; Alias = 'Ethernet'; Category = 'Private'; HasGateway = $true }
    Assert-That ($null -eq (Select-LanAddress -Candidates @($lan, $cable))) 'two networks gave an answer'
    foreach ($bad in @(
        [pscustomobject]@{ Address = '192.168.1.20'; Category = 'Public'; HasGateway = $true },
        [pscustomobject]@{ Address = '192.168.1.20'; Category = 'DomainAuthenticated'; HasGateway = $true },
        [pscustomobject]@{ Address = '192.168.1.20'; Category = 'Private'; HasGateway = $false },
        [pscustomobject]@{ Address = '8.8.4.4'; Category = 'Private'; HasGateway = $true },
        [pscustomobject]@{ Address = '169.254.9.9'; Category = 'Private'; HasGateway = $true })) {
        Assert-That ($null -eq (Select-LanAddress -Candidates @($bad))) ('chose ' + $bad.Address + ' / ' + $bad.Category)
    }
    Assert-That ($null -eq (Select-LanAddress -Candidates @())) 'an empty list gave an answer'
    Assert-That ($null -eq (Select-LanAddress -Candidates $null)) 'null gave an answer'
}
Test-Case 'reading this computer''s adapters changes nothing and gives addresses in the right shape' {
    foreach ($c in @(Get-LanCandidates)) { Assert-That ($c.Address -match '^\d+\.\d+\.\d+\.\d+$') ('odd address ' + $c.Address); Assert-That ($c.HasGateway -is [bool]) 'HasGateway is not a bool' }
}

Start-Group 'Deleting only what is ours'
Test-Case 'refuses a drive root, a profile folder, another folder than expected, wildcards, and nothing' {
    foreach ($bad in @('C:\', $HOME, $env:SystemRoot, $env:TEMP, (Split-Path $HOME -Parent), 'C:\*', '')) {
        $r = Test-SafeDeletePath -Path $bad -Expected $bad
        Assert-That (-not $r.Ok) ('accepted "' + $bad + '"')
    }
    $a = Join-Path $tmp 'a'; $b = Join-Path $tmp 'b'
    New-Item -ItemType Directory $a, $b | Out-Null
    Assert-That (-not (Test-SafeDeletePath -Path $a -Expected $b).Ok) 'accepted a different folder than expected'
    Assert-That (-not (Test-SafeDeletePath -Path (Join-Path $a '..\b') -Expected $a).Ok) 'accepted a .. path'
    Assert-That (Test-SafeDeletePath -Path $a -Expected $a).Ok 'refused the expected folder'
    Assert-That (-not (Test-SafeDeletePath -Path $a -Expected $a -MustContain 'pyvenv.cfg').Ok) 'accepted a folder without its marker'
}
Test-Case 'a link on the way down is refused; the folder behind it is untouched' {
    $real = Join-Path $tmp 'real'; New-Item -ItemType Directory (Join-Path $real 'inner') | Out-Null
    Set-Content (Join-Path $real 'inner\keep.txt') 'x'
    $link = Join-Path $tmp 'link'; New-Item -ItemType Junction -Path $link -Target $real | Out-Null
    $r = Test-SafeDeletePath -Path (Join-Path $link 'inner') -Expected (Join-Path $link 'inner')
    Assert-That (-not $r.Ok) 'went through a junction'
    Assert-That (-not (Test-SafeDeletePath -Path $link -Expected $link).Ok) 'accepted a junction as the folder'
    [IO.Directory]::Delete($link)
    Assert-That (Test-Path (Join-Path $real 'inner\keep.txt')) 'the target lost its file'
}
Test-Case 'a junction inside is removed as a link: what it points to survives' {
    $victim = Join-Path $tmp 'projects'; New-Item -ItemType Directory $victim | Out-Null
    Set-Content (Join-Path $victim 'chat.jsonl') 'precious'
    $mine = Join-Path $tmp 'mine'; New-Item -ItemType Directory (Join-Path $mine 'accounts\second') -Force | Out-Null
    Set-Content (Join-Path $mine 'token') 'x'
    New-Item -ItemType Junction -Path (Join-Path $mine 'accounts\second\projects') -Target $victim | Out-Null
    New-Item -ItemType Directory (Join-Path $mine 'accounts\third') -Force | Out-Null
    New-Item -ItemType Junction -Path (Join-Path $mine 'accounts\third\projects') -Target $victim | Out-Null
    Assert-Equal @(Find-Links -Path $mine).Count 2
    $none = Join-Path $tmp 'no-links'; New-Item -ItemType Directory $none | Out-Null
    Assert-Equal @(Find-Links -Path $none).Count 0
    $said = (Remove-OwnedFolder -Path $mine -Expected $mine).Said
    Assert-That (-not (Test-Path $mine)) 'the folder is still there'
    Assert-That ((Get-Content (Join-Path $victim 'chat.jsonl')) -eq 'precious') 'the junction target was deleted through'
    Assert-That (($said -join ' ') -match 'removed the link') 'no word about the link'
}
Test-Case 'a folder given by its short name (8.3, as TEMP often is) is the same folder as by its long one' {
    $long = Join-Path $tmp 'A Long Folder Name'; New-Item -ItemType Directory (Join-Path $long 'versions\2.1.0') -Force | Out-Null
    Set-Content (Join-Path $long 'start.ps1') '# launcher'
    $short = ((cmd.exe /c ('for %I in ("' + $long + '") do @echo %~sI')) -join '').Trim()
    if ($short -ieq $long) { Write-Host '       (this drive makes no short names: only the long one is tried)' }
    Assert-That (Test-SafeDeletePath -Path $short -Expected $long).Ok ('short and long refused as different: ' + $short)
    Assert-That (Test-SafeDeletePath -Path $long -Expected $short).Ok ('long and short refused as different: ' + $short)
    Assert-Equal (Get-StartScript -Root (Join-Path $short 'versions\2.1.0')) (Join-Path $long 'start.ps1')
    $saved = $env:CUFF_STT_HOME; $env:CUFF_STT_HOME = ''
    try { Assert-Equal (Get-SpeechHome -Root (Join-Path $short 'versions\2.1.0')) (Join-Path $long 'stt') } finally { $env:CUFF_STT_HOME = $saved }
    Assert-That (-not (Test-SafeDeletePath -Path $short -Expected (Join-Path $tmp 'another')).Ok) 'another folder accepted'
}
Test-Case 'Remove-OwnedFolder throws instead of deleting a folder that is not the expected one' {
    $x = Join-Path $tmp 'x'; $y = Join-Path $tmp 'y'; New-Item -ItemType Directory $x, $y | Out-Null
    $threw = $false
    try { Remove-OwnedFolder -Path $x -Expected $y } catch { $threw = $true }
    Assert-That $threw 'did not refuse'
    Assert-That (Test-Path $x) 'deleted it anyway'
}

# A stand-in for "another program has the folder open": a Node process whose working folder it is (Windows does not
# let a process's working folder be removed). Returns the process; stop it when done.
function Start-FolderHolder([string]$Dir) {
    $p = Start-Process -FilePath $node.Path -ArgumentList '-e "setInterval(function(){},1000)"' -WorkingDirectory $Dir -PassThru -WindowStyle Hidden
    Start-Sleep -Milliseconds 300
    return $p
}
Test-Case 'a folder emptied of every file but held open by another program is left with a note, not an error' {
    $held = Join-Path $tmp 'held'; New-Item -ItemType Directory (Join-Path $held 'logs') -Force | Out-Null
    Set-Content (Join-Path $held 'token') 'x'; Set-Content (Join-Path $held 'logs\bridge.log') 'y'
    $holder = Start-FolderHolder $held
    try {
        $r = Remove-OwnedFolder -Path $held -Expected $held
        Assert-That $r.EmptyLeft 'not marked as left behind'
        Assert-Equal @([IO.Directory]::GetFiles($held, '*', [IO.SearchOption]::AllDirectories)).Count 0 'files are left'
        Assert-That ($r.Note.Contains($held)) ('the note does not name the folder ' + $held + ': ' + $r.Note)
        Assert-That ($r.Note.Contains('another program') -and $r.Note.Contains('safe to delete')) ('the note does not say why, or that it is safe to delete: ' + $r.Note)
    } finally { Stop-Process -Id $holder.Id -Force -ErrorAction SilentlyContinue; $holder.WaitForExit() }
    Assert-That (-not (Remove-OwnedFolder -Path $held -Expected $held).EmptyLeft) 'still left once the program has ended'
    Assert-That (-not (Test-Path $held)) 'not removed once the program has ended'
}
Test-Case 'a file that cannot be deleted is an error, and the file is still there' {
    $busy = Join-Path $tmp 'busy'; New-Item -ItemType Directory $busy | Out-Null
    $file = Join-Path $busy 'token'; Set-Content $file 'x'
    $fs = New-Object IO.FileStream($file, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
    $threw = $false
    try { try { Remove-OwnedFolder -Path $busy -Expected $busy | Out-Null } catch { $threw = $_.Exception.Message } } finally { $fs.Dispose() }
    Assert-That $threw 'did not report the file that is left'
    Assert-That ($threw -match '1 file\(s\) are left') $threw
    Assert-That (Test-Path $file) 'the file went after all'
}

Start-Group 'Giving a script to bash'
# Git Bash stands in for bash in WSL (no WSL distro is created, started or changed). Without it these are skipped.
$gitBash = 'C:\Program Files\Git\bin\bash.exe'
$shells = @(Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe')
$pwsh = Get-Command pwsh -ErrorAction SilentlyContinue | Select-Object -First 1
if ($pwsh) { $shells += $pwsh.Source }
# Runs Invoke-WithInput in a child PowerShell (each of $shells), as install.ps1 runs bridge\tts\setup.sh. Returns { Code; Text }.
function Invoke-BashScript([string]$Shell, [string]$Script) {
    $sh = Join-Path $tmp ('bash-script-' + [guid]::NewGuid().ToString('N') + '.sh')
    [IO.File]::WriteAllText($sh, $Script)
    $runner = Join-Path $tmp 'run-bash-script.ps1'
    [IO.File]::WriteAllText($runner, ('param([string]$Bash, [string]$File)' + "`r`n" + '. ''' + (Join-Path $root 'scripts\common.ps1') + "'`r`n" + 'exit (Invoke-WithInput -FilePath $Bash -Arguments @(''-s'') -Text ([IO.File]::ReadAllText($File)))' + "`r`n"))
    $o = Join-Path $tmp ('out-' + [guid]::NewGuid().ToString('N') + '.txt')
    $p = Start-Process -FilePath $Shell -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $runner + '"'), ('"' + $gitBash + '"'), ('"' + $sh + '"')) -NoNewWindow -PassThru -RedirectStandardOutput $o -RedirectStandardError ($o + '.err')
    $null = $p.Handle
    $p.WaitForExit()
    return [pscustomobject]@{ Code = $p.ExitCode; Text = ((Get-Content -Raw $o) + (Get-Content -Raw ($o + '.err'))) }
}
# The last line reads whatever comes after the script on bash's input: there must be nothing (a CR LF that
# PowerShell adds when it pipes text is what made the real setup end with "$'\r': command not found").
$tail = 'extra=$(od -An -c); if [ -n "$extra" ]; then echo "input after the script:$extra" >&2; exit 9; fi; echo end'
if (Test-Path -LiteralPath $gitBash) {
    Test-Case 'a script whose last command succeeds ends with 0, and bash gets nothing but the script (CR LF lines too)' {
        foreach ($shell in $shells) {
            foreach ($nl in "`n", "`r`n") {
                $r = Invoke-BashScript -Shell $shell -Script ((@('echo start', 'set -euo pipefail', 'true', $tail) -join $nl) + $nl)
                Assert-Equal $r.Code 0 ($shell + ': ' + $r.Text)
                Assert-That ($r.Text.Contains('start') -and $r.Text.Contains('end')) ($shell + ': ' + $r.Text)
                Assert-That (-not ($r.Text -match 'command not found|\\r|\\357')) ($shell + ': ' + $r.Text)
            }
        }
    }
    Test-Case 'a script whose last command fails still fails' {
        foreach ($shell in $shells) {
            $r = Invoke-BashScript -Shell $shell -Script ("echo start`nset -euo pipefail`nfalse`n")
            Assert-That ($r.Code -ne 0) ($shell + ': ended with 0: ' + $r.Text)
            $r = Invoke-BashScript -Shell $shell -Script ("set -euo pipefail`necho start`nexit 7`n")
            Assert-Equal $r.Code 7 ($shell + ': ' + $r.Text)
        }
    }
} else {
    Write-Host '  skip the bash tests: Git Bash is not installed'
}
Test-Case 'install.ps1 gives setup.sh to bash with Invoke-WithInput, not through a PowerShell pipe' {
    $text = [IO.File]::ReadAllText((Join-Path $root 'install.ps1'))
    Assert-That ($text.Contains("Invoke-WithInput -FilePath 'wsl.exe'")) 'Invoke-WithInput is not used'
    Assert-That (-not ($text -match '\|\s*&\s*wsl\.exe[^\r\n]*bash -s')) 'setup.sh is still piped'
}
Test-Case 'arguments are quoted the way a program reads them' {
    Assert-Equal (ConvertTo-ProcessArgument 'plain') 'plain'
    Assert-Equal (ConvertTo-ProcessArgument 'a b') '"a b"'
    Assert-Equal (ConvertTo-ProcessArgument '') '""'
    Assert-Equal (ConvertTo-ProcessArgument 'q"t') '"q\"t"'
    Assert-Equal (ConvertTo-ProcessArgument 'C:\a b\') '"C:\a b\\"'
}

Start-Group 'Is the computer voice installed?'
$pinned = [regex]::Match([IO.File]::ReadAllText((Join-Path $root 'bridge\tts\setup.sh')), '(?m)^COMMIT=([0-9a-f]{40})').Groups[1].Value
$standinWsl = Join-Path $standinBin 'wsl.exe'
function Invoke-WithProbe([string]$Mode, [scriptblock]$Body) {
    $env:CW_WSL_PROBE = $Mode
    try { & $Body } finally { Remove-Item Env:CW_WSL_PROBE -ErrorAction SilentlyContinue }
}
Test-Case 'git refusing on the error output with a non-zero exit code means "not installed", and nothing stops' {
    $ErrorActionPreference = 'Stop'
    Invoke-WithProbe 'dubious' {
        $i = Get-VoiceServerInstall -Distro 'cw-test-distro' -Wsl $standinWsl
        Assert-That ($null -eq $i) ('gave an answer: ' + $i)
        Assert-That (-not (Test-VoiceServerReady -Install $i -Commit $pinned)) 'called it installed'
    }
}
Test-Case 'the pinned commit in a checkout the tontaube user owns is "installed", whatever is on the error output' {
    Invoke-WithProbe ('answer:owner=tontaube commit=' + $pinned) {
        $i = Get-VoiceServerInstall -Distro 'cw-test-distro' -Wsl $standinWsl
        Assert-Equal $i.Owner 'tontaube'; Assert-Equal $i.Commit $pinned
        Assert-That (Test-VoiceServerReady -Install $i -Commit $pinned) 'not called installed'
    }
}
Test-Case 'another commit, or a checkout root owns (an older setup), is set up again' {
    Invoke-WithProbe ('answer:owner=tontaube commit=' + ('0' * 40)) { Assert-That (-not (Test-VoiceServerReady -Install (Get-VoiceServerInstall -Distro 'd' -Wsl $standinWsl) -Commit $pinned)) 'another commit accepted' }
    Invoke-WithProbe ('answer:owner=root commit=' + $pinned) {
        $i = Get-VoiceServerInstall -Distro 'd' -Wsl $standinWsl
        Assert-Equal $i.Owner 'root'
        Assert-That (-not (Test-VoiceServerReady -Install $i -Commit $pinned)) 'a checkout root owns was accepted'
    }
    Invoke-WithProbe 'empty' { Assert-That ($null -eq (Get-VoiceServerInstall -Distro 'd' -Wsl $standinWsl)) 'no answer was taken for one' }
    Assert-That ($null -eq (Get-VoiceServerInstall -Distro 'd' -Wsl (Join-Path $tmp 'no-such-wsl.exe'))) 'a missing wsl.exe gave an answer'
}
Test-Case 'the question asks git as the checkout''s owner, keeps errors in bash, and is a valid bash script' {
    Assert-That ($script:VoiceProbe.Contains('exec 2>/dev/null')) 'errors are not kept in bash'
    Assert-That ($script:VoiceProbe -match 'runuser -u "\$owner" -- env "HOME=[^"]*" git -C "\$d" rev-parse HEAD') 'git does not run as the owner'
    Assert-That (-not $script:VoiceProbe.Contains("`r")) 'a CR in the script'
    if (Test-Path -LiteralPath $gitBash) {
        $r = Invoke-WithInputForOutput -FilePath $gitBash -Arguments @('-n', '-s') -Text $script:VoiceProbe
        Assert-Equal $r.Code 0 'bash -n refused it'
    }
}
Test-Case 'install.ps1 -Tts: git''s refusal in the distro plans the step and goes on; the pinned commit is "already in place"' {
    $st = Join-Path $tmp 'state-voice'
    $a = @('-NodePath', $node.Path, '-Port', [string]$port, '-NoBrowser', '-WhatIf', '-Tts', '-DistroName', 'cw-test-distro', '-StateDir', $st)
    Invoke-WithProbe 'dubious' {
        $r = Invoke-Script -Script 'install.ps1' -Arguments $a -State $st
        Assert-Equal $r.Code 0 $r.Text
        Assert-That ($r.Text.Contains('Install the computer voice') -and $r.Text.Contains('exists and is used as it is')) $r.Text
        Assert-That (-not $r.Text.Contains('NativeCommandError')) $r.Text
    }
    Invoke-WithProbe ('answer:owner=tontaube commit=' + $pinned) {
        $r = Invoke-Script -Script 'install.ps1' -Arguments $a -State $st
        Assert-Equal $r.Code 0 $r.Text
        Assert-That ($r.Text.Contains('The computer voice is installed in the WSL distro "cw-test-distro"')) $r.Text
        Assert-That (-not $r.Text.Contains('Install the computer voice')) $r.Text
    }
    Assert-That (-not (Test-Path $st)) 'created the folder'
}
Test-Case 'a program''s error output does not end a script that stops on errors (Invoke-Program)' {
    $ErrorActionPreference = 'Stop'
    $out = Invoke-Program -FilePath $node.Path -Arguments @('-e', 'console.log(''out''); console.error(''err''); process.exit(3)')
    Assert-Equal ($out -join '|') 'out'
    Assert-Equal $LASTEXITCODE 3
    $both = Invoke-Program -FilePath $node.Path -Arguments @('-e', 'console.log(''out''); console.error(''err'')') -MergeErrors
    Assert-That (($both -contains 'out') -and ($both -contains 'err')) ($both -join '|')
    Assert-Equal $ErrorActionPreference 'Stop'
}
Test-Case 'no script redirects a program''s error output in PowerShell itself (2>$null, 2>&1, *>) outside Invoke-Program' {
    foreach ($f in 'install.ps1', 'uninstall.ps1', 'doctor.ps1', 'scripts\common.ps1', 'bridge\start.ps1', 'bridge\pair.ps1') {
        $n = 0
        foreach ($line in [IO.File]::ReadAllLines((Join-Path $root $f))) {
            $n++
            if ($line -match '^\s*#') { continue }
            if ($line -match '(2>\s*\$null|2>&1|\*>)' -and $line -notmatch '\$out = & \$FilePath @Arguments 2>') { throw ($f + ':' + $n + ': ' + $line.Trim()) }
        }
    }
}

Start-Group 'Access to the folder'
Test-Case 'icacls: the folder is limited to you and the system, still usable, and a token file in it is readable' {
    $dir = Join-Path $tmp 'acl'; New-Item -ItemType Directory $dir | Out-Null
    Set-Content (Join-Path $dir 'token') 'secret-not-shown'
    Set-OwnerOnlyAcl -Path $dir
    Assert-That (Test-OwnerOnlyAcl -Path $dir) 'not private afterwards'
    $acl = Get-Acl $dir
    Assert-That $acl.AreAccessRulesProtected 'still inherits'
    Assert-That ((@(Get-AclOthers -Path (Join-Path $dir 'token')).Count) -eq 0) 'token not private'
    Set-Content (Join-Path $dir 'later.txt') 'new files work'
    Assert-That ((Get-Content (Join-Path $dir 'token')) -eq 'secret-not-shown') 'cannot read the token'
    Assert-That ((@(Get-AclOthers -Path (Join-Path $dir 'later.txt')).Count) -eq 0) 'a file made later is not private'
}
Test-Case 'a folder open to Users is noticed, and fixed' {
    $dir = Join-Path $tmp 'acl2'; New-Item -ItemType Directory $dir | Out-Null
    & icacls.exe $dir /grant '*S-1-5-32-545:(OI)(CI)R' | Out-Null
    Assert-That ((Get-AclOthers -Path $dir) -contains 'Users') 'did not notice Users'
    Assert-That (-not (Test-OwnerOnlyAcl -Path $dir)) 'called it private'
    Set-OwnerOnlyAcl -Path $dir
    Assert-That (Test-OwnerOnlyAcl -Path $dir) 'not fixed'
}

Start-Group 'Packages'
Test-Case 'pip: PyPI only, isolated, no prompts, wheels only; hashes required when the file has them' {
    $a = Get-PipArguments -File 'r.txt' -Hashes $false
    Assert-That ($a -contains '--isolated') 'not isolated'
    Assert-That ($a -contains '--index-url' -and $a[$a.IndexOf('--index-url') + 1] -eq 'https://pypi.org/simple') 'not PyPI'
    Assert-That (-not ($a -match 'extra-index|find-links|trusted-host')) 'extra source'
    Assert-That ($a -contains '--only-binary=:all:') 'builds allowed'
    Assert-That (-not ($a -contains '--require-hashes')) 'hashes required without hashes'
    Assert-That ((Get-PipArguments -File 'r.txt' -Hashes $true) -contains '--require-hashes') 'hashes not required'
}
Test-Case 'a hash-locked requirements file is preferred, the plain pinned one is the fallback' {
    $d = Join-Path $tmp 'stt'; New-Item -ItemType Directory $d | Out-Null
    Set-Content (Join-Path $d 'requirements.txt') 'six==1.16.0'
    Assert-That (-not (Get-RequirementsFile -SttDir $d).Hashes) 'plain file marked hashed'
    Set-Content (Join-Path $d 'requirements-lock.txt') "six==1.16.0 \`n    --hash=sha256:aaaa"
    $r = Get-RequirementsFile -SttDir $d
    Assert-That ($r.Hashes -and (Split-Path $r.File -Leaf) -eq 'requirements-lock.txt') 'lock file not chosen'
    Assert-Equal ((Get-PinnedPackages -File $r.File)['six']) '1.16.0'
}
Test-Case 'the dictation setup of a release install is beside the versions, so every update finds it; a clone keeps its own' {
    $saved = $env:CUFF_STT_HOME; $env:CUFF_STT_HOME = ''
    try {
        $inst = Join-Path $tmp 'inst'
        Assert-Equal (Get-SpeechHome -Root (Join-Path $inst 'versions\2.1.0')) (Join-Path $inst 'stt')
        Assert-Equal (Get-SpeechHome -Root (Join-Path $inst 'versions\2.2.0\')) (Join-Path $inst 'stt') 'after an update'
        Assert-Equal (Get-SpeechHome -Root (Join-Path $inst 'versions\2.2.0-rc.3')) (Join-Path $inst 'stt') 'a release candidate shares it too'
        Assert-Equal (Get-SpeechHome -Root (Join-Path $tmp 'clone')) (Join-Path $tmp 'clone\bridge\stt')
        Assert-Equal (Get-SpeechHome -Root (Join-Path $tmp 'versions\not-a-version')) (Join-Path $tmp 'versions\not-a-version\bridge\stt')
        $env:CUFF_STT_HOME = Join-Path $tmp 'elsewhere'
        Assert-Equal (Get-SpeechHome -Root (Join-Path $inst 'versions\2.1.0')) (Join-Path $tmp 'elsewhere')
        # The same answer as the bridge's own rule (bridge\releases.js), which the bridge and the doctor use.
        $env:CUFF_STT_HOME = ''
        $js = (& $node.Path -e "console.log(require(process.argv[1]).speechHome(process.argv[2], {}))" (Join-Path $root 'bridge\releases.js') (Join-Path $inst 'versions\2.2.0\bridge')) -join ''
        Assert-Equal $js (Get-SpeechHome -Root (Join-Path $inst 'versions\2.2.0'))
    } finally { $env:CUFF_STT_HOME = $saved }
}
if ($env:CUFF_TEST_PYTHON -and (Test-Path $env:CUFF_TEST_PYTHON)) {
    Test-Case 'the installed-package check agrees with the real environment' {
        $req = Join-Path $root 'bridge\stt\requirements.txt'
        $r = Test-PinnedPackages -Python $env:CUFF_TEST_PYTHON -File $req
        Write-Host ('       (CUFF_TEST_PYTHON matches the pinned file: ' + $r + ')')
        $d = Join-Path $tmp 'req-wrong'; New-Item -ItemType Directory $d | Out-Null
        Set-Content (Join-Path $d 'r.txt') 'numpy==0.0.1'
        Assert-That (-not (Test-PinnedPackages -Python $env:CUFF_TEST_PYTHON -File (Join-Path $d 'r.txt'))) 'accepted a wrong version'
    }
}

Start-Group 'start.ps1 -Stop and -Restart'
# A stand-in for "some other program on the bridge's port": a Node process that only listens.
function Get-FreePort { [int]((& $node.Path -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})") -join '') }
function Start-Listener([int]$Port) {
    $js = "require('net').createServer().listen($Port,'127.0.0.1');setInterval(function(){},1000)"
    $p = Start-Process -FilePath $node.Path -ArgumentList ('-e "' + $js + '"') -PassThru -WindowStyle Hidden
    for ($i = 0; $i -lt 40 -and -not (Test-Port -Port $Port); $i++) { Start-Sleep -Milliseconds 250 }
    if (-not (Test-Port -Port $Port)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; throw "the stand-in listener did not start on port $Port" }
    return $p
}
function Invoke-StartScript([string]$StateDir, [int]$Port, [string[]]$Arguments) {
    $env:CUFF_STATE_DIR = $StateDir; $env:CUFF_PORT = [string]$Port; $env:CUFF_TRAY = '0'
    return Invoke-Child -File (Join-Path $root 'bridge\start.ps1') -Arguments $Arguments
}
Test-Case 'another program on the port, with no bridge.pid, is left running by -Stop and by -Restart' {
    $p2 = Get-FreePort; $s2 = Join-Path $tmp 'start-nopid'; New-Item -ItemType Directory $s2 | Out-Null
    $l = Start-Listener $p2
    try {
        foreach ($flag in '-Stop', '-Restart') {
            $r = Invoke-StartScript -StateDir $s2 -Port $p2 -Arguments @($flag)
            Assert-Equal $r.Code 0 $r.Text
            Assert-That (-not $l.HasExited) ($flag + ' ended a program that is not the bridge')
            Assert-That ($r.Text.Contains('stop it yourself')) ($flag + ' said nothing: ' + $r.Text)
        }
        Assert-That (Test-Port -Port $p2) 'the program no longer listens'
    } finally { Stop-Process -Id $l.Id -Force -ErrorAction SilentlyContinue }
}
Test-Case 'a bridge.pid that names another process than the one on the port ends neither' {
    $p3 = Get-FreePort; $s3 = Join-Path $tmp 'start-otherpid'; New-Item -ItemType Directory $s3 | Out-Null
    $l = Start-Listener $p3
    $bystander = Start-Process -FilePath $node.Path -ArgumentList '-e "setInterval(function(){},1000)"' -PassThru -WindowStyle Hidden
    try {
        [IO.File]::WriteAllText((Join-Path $s3 'bridge.pid'), [string]$bystander.Id)
        $r = Invoke-StartScript -StateDir $s3 -Port $p3 -Arguments @('-Stop')
        Assert-That (-not $l.HasExited) 'ended the program on the port'
        Assert-That (-not $bystander.HasExited) 'ended the process bridge.pid named'
        Assert-That ($r.Text.Contains('left alone')) $r.Text
    } finally { Stop-Process -Id $l.Id, $bystander.Id -Force -ErrorAction SilentlyContinue }
}
Test-Case 'the process bridge.pid names, when it is what listens on the port, is stopped and bridge.pid goes' {
    $p4 = Get-FreePort; $s4 = Join-Path $tmp 'start-ownpid'; New-Item -ItemType Directory $s4 | Out-Null
    $l = Start-Listener $p4
    try {
        [IO.File]::WriteAllText((Join-Path $s4 'bridge.pid'), [string]$l.Id)
        $r = Invoke-StartScript -StateDir $s4 -Port $p4 -Arguments @('-Stop')
        Assert-Equal $r.Code 0 $r.Text
        Assert-That ($r.Text.Contains('Stopped the bridge')) $r.Text
        Assert-That (-not (Test-Port -Port $p4)) 'still listening'
        Assert-That (-not (Test-Path (Join-Path $s4 'bridge.pid'))) 'bridge.pid was left behind'
    } finally { Stop-Process -Id $l.Id -Force -ErrorAction SilentlyContinue }
}
Test-Case 'nothing on the port: -Stop says so and changes nothing' {
    $p5 = Get-FreePort; $s5 = Join-Path $tmp 'start-none'; New-Item -ItemType Directory $s5 | Out-Null
    $r = Invoke-StartScript -StateDir $s5 -Port $p5 -Arguments @('-Stop')
    Assert-Equal $r.Code 0 $r.Text
    Assert-That ($r.Text.Contains('was not running')) $r.Text
}

Test-Case '-Update in a git checkout says to use git; with an install folder named, -Rollback with nothing installed says so' {
    $s6 = Join-Path $tmp 'start-update'; New-Item -ItemType Directory $s6 | Out-Null
    $p6 = Get-FreePort
    $saved = $env:CUFF_INSTALL_DIR
    try {
        if (Test-Path -LiteralPath (Join-Path $root '.git')) {
            Remove-Item Env:CUFF_INSTALL_DIR -ErrorAction SilentlyContinue
            $r = Invoke-StartScript -StateDir $s6 -Port $p6 -Arguments @('-Update')
            Assert-Equal $r.Code 0 $r.Text
            Assert-That ($r.Text.Contains('git checkout') -and $r.Text.Contains('git pull')) $r.Text
        }
        $env:CUFF_INSTALL_DIR = Join-Path $tmp 'install-empty'
        $r = Invoke-StartScript -StateDir $s6 -Port $p6 -Arguments @('-Rollback')
        Assert-Equal $r.Code 1 $r.Text
        Assert-That ($r.Text.Contains('no previous version')) $r.Text
    } finally { if ($null -eq $saved) { Remove-Item Env:CUFF_INSTALL_DIR -ErrorAction SilentlyContinue } else { $env:CUFF_INSTALL_DIR = $saved } }
}

Start-Group 'pair.ps1'
Test-Case 'the token and the port come from the bridge folder it is told about; every address gets the pin; http is refused' {
    $d = Join-Path $tmp 'pair'; $bin = Join-Path $d 'bin'; $st = Join-Path $d 'state'
    New-Item -ItemType Directory $bin, $st | Out-Null
    [IO.File]::WriteAllText((Join-Path $st 'token'), 'pair-test-token-0123456789abcdef')
    [IO.File]::WriteAllText((Join-Path $st 'config.json'), '{ "CUFF_PORT": 9123 }')
    # The bridge's https key and certificate, as it makes them on its first start, and their pin.
    & $node.Path -e "require(process.argv[1]).ensure(process.argv[2])" (Join-Path $root 'bridge\tls-cert.js') $st
    $pin = ((& $node.Path (Join-Path $root 'bridge\tls-cert.js') --pin $st) -join '').Trim()
    Assert-That ($pin -match '^[A-Za-z0-9_-]{43}$') ('no pin: ' + $pin)
    # A stand-in for adb: one watch, and every other call is written to a file, its arguments as adb
    # gets them. (A PowerShell script, not a .cmd: cmd.exe would split the link at its & signs, which
    # the real adb.exe never sees.)
    $nl = [Environment]::NewLine
    [IO.File]::WriteAllText((Join-Path $bin 'adb.ps1'), ('if ($args[0] -eq ''devices'') { ''List of devices attached''; "W1`tdevice"; exit 0 }' + $nl + 'if ($args[3] -eq ''getprop'') { ''watch''; exit 0 }' + $nl + 'Add-Content -LiteralPath $env:CUFF_ADB_LOG -Value ($args -join '' '')' + $nl))
    $log = Join-Path $d 'adb.log'
    $savedPath = $env:PATH
    try {
        $env:PATH = $bin + ';' + $env:PATH
        $env:CUFF_ADB_LOG = $log
        $env:CUFF_STATE_DIR = $st
        Remove-Item Env:CUFF_PORT -ErrorAction SilentlyContinue
        $r = Invoke-Child -File (Join-Path $root 'bridge\pair.ps1') -Arguments @('-PairOnly')
        $url = Invoke-Child -File (Join-Path $root 'bridge\pair.ps1') -Arguments @('-PairOnly', '-Url', 'https://192.0.2.7:9999')
        $other = Invoke-Child -File (Join-Path $root 'bridge\pair.ps1') -Arguments @('-PairOnly', '-Url', 'https://bridge.example.net')
        $plain = Invoke-Child -File (Join-Path $root 'bridge\pair.ps1') -Arguments @('-PairOnly', '-Url', 'http://192.0.2.8:9999')
    } finally { $env:PATH = $savedPath; Remove-Item Env:CUFF_ADB_LOG -ErrorAction SilentlyContinue }
    $said = if (Test-Path $log) { Get-Content -Raw $log } else { '' }
    Assert-That ($said.Contains('pair-test-token-0123456789abcdef')) ('the token of the named folder was not sent: ' + $r.Text + $said)
    # One extra, the pairing link the setup page shows, quoted for the watch's shell; never the parts on their own.
    Assert-That ($said.Contains("--es link 'cuffcode://pair?url=https%3A%2F%2F192.0.2.7%3A9999&token=pair-test-token-0123456789abcdef&pin=$pin'")) ('the pairing link was not sent: ' + $url.Text + $said)
    Assert-That (-not ($said -match '--es (url|token|pin) ')) ('the address, token or pin was sent outside a pairing link: ' + $said)
    $lines = $said -split "`r?`n"
    # Any route the user picked is held to the same key: an address that is not this computer's gets the pin too.
    $otherLine = $lines | Where-Object { $_.Contains('bridge.example.net') }
    Assert-That ($otherLine -and $otherLine.Contains('&pin=' + $pin + "'")) ('another address got no pin: ' + $other.Text + $said)
    # Plain http is refused before adb is asked anything.
    Assert-That ($plain.Code -ne 0 -and $plain.Text.Contains('https only')) ('http was not refused: ' + $plain.Text)
    Assert-That (-not $said.Contains('192.0.2.8')) ('an http address was sent to the watch: ' + $said)
    # The guessed address needs a default route, which a build machine may not have.
    if ($r.Code -eq 0) { Assert-That ($said -match 'url=https%3A%2F%2F[0-9.]+%3A9123&') ('the port in config.json was not used: ' + $said) }
}

Start-Group 'Setup questions'
Test-Case 'the version, the plugin and the logon task follow the copy: a candidate, a release install, a clone' {
    $inst = Join-Path $tmp 'q-install'
    $rc = Join-Path $inst 'versions\2.1.0-rc.3'; $rel = Join-Path $inst 'versions\2.1.0'; $clone = Join-Path $tmp 'q-clone'
    foreach ($d in $rc, $rel, $clone) { New-Item -ItemType Directory -Force (Join-Path $d 'bridge') | Out-Null; Set-Content (Join-Path $d 'VERSION') '2.1.0' }
    Set-Content (Join-Path $rc 'CANDIDATE') 'rc.3'
    Set-Content (Join-Path $inst 'start.ps1') '# launcher'
    Assert-Equal (Get-ProductVersion -Root $rc) '2.1.0-rc.3'
    Assert-Equal (Get-ProductVersion -Root $rel) '2.1.0'
    Assert-Equal (Get-ProductVersion -Root (Join-Path $tmp 'q-none')) ''
    Assert-Equal (Get-PluginName -Root $rc) 'cuff-code-pre'
    Assert-Equal (Get-PluginName -Root $rel) 'cuff-code'
    Assert-Equal (Get-StartScript -Root $rc) (Join-Path $inst 'start.ps1')
    Assert-Equal (Get-StartScript -Root ($rel + '\')) (Join-Path $inst 'start.ps1')
    Assert-Equal (Get-StartScript -Root $clone) (Join-Path $clone 'bridge\start.ps1')
}
Test-Case 'an installed plugin is recognised in the listing, of either name; another plugin is not' {
    Assert-Equal (Find-InstalledPlugin -Listing "Installed plugins:`n  > cuff-code-pre@cuff-code`n    Version: 2.1.0") 'cuff-code-pre@cuff-code'
    Assert-Equal (Find-InstalledPlugin -Listing "  * cuff-code@cuff-code") 'cuff-code@cuff-code'
    Assert-Equal (Find-InstalledPlugin -Listing "  > other@synced`n  > cuff-codex@elsewhere") ''
    Assert-Equal (Find-InstalledPlugin -Listing '') ''
}
Test-Case 'the health check counts the doctor''s lines and repeats only the ones that need attention' {
    $h = Get-DoctorSummary -Lines @('OK    node: Node.js v26', 'WARN  firewall: another rule is wider', '      -> delete or narrow the other rule', 'OK    port: answers', 'FAIL  identity: not the bridge', '      -> stop it', '', 'No failures')
    Assert-Equal $h.Ok 2; Assert-Equal $h.Warn 1; Assert-Equal $h.Fail 1
    Assert-Equal $h.Problems.Count 4
    Assert-That (-not (($h.Problems -join '|') -match 'node:')) 'a line that is fine was repeated'
}
Test-Case 'a window that cannot be asked takes the defaults (the safe ones), and never waits' {
    $out = & (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -NoProfile -NonInteractive -Command ". '$root\scripts\common.ps1'; (Read-YesNo -Question 'q' -Default `$false); (Read-YesNo -Question 'q' -Default `$true); (Read-Choice -Question 'q' -Options 'a','b' -Default 1); (Read-Choice -Question 'q' -Options 'a','b' -Default 2 -Unasked 1)" 2>$null
    Assert-Equal ((@($out) | Where-Object { $_ -match '^(True|False|\d)$' }) -join ',') 'False,True,1,1'
}
Test-Case 'the pinned prerequisites: exact ids and versions, and only those go on a winget command line' {
    $pins = Get-Prerequisites -Root $root
    Assert-Equal (($pins.Keys | Sort-Object) -join ',') 'git,node,python'
    foreach ($k in $pins.Keys) { Assert-That ($pins[$k].Version -match '^\d+(\.\d+){1,3}$') ($k + ' has no exact version: ' + $pins[$k].Version) }
    $a = Get-WingetArguments -Pin $pins['node']
    Assert-Equal ($a[0..7] -join ' ') ('install --id OpenJS.NodeJS.LTS --exact --version ' + $pins['node'].Version + ' --source winget')
    Assert-That (-not (($a -join ' ') -match 'latest|--force|--ignore-security-hash|--skip-dependencies')) ('loose arguments: ' + ($a -join ' '))
    # A file someone tampered with: a version range, an id with a space or an option in it. None is taken.
    $bad = Join-Path $tmp 'pins-bad'; New-Item -ItemType Directory -Force (Join-Path $bad 'scripts') | Out-Null
    Set-Content (Join-Path $bad 'scripts\prerequisites.json') '{ "a": { "name": "A", "id": "Some.Pkg", "version": ">=1.0" }, "b": { "name": "B", "id": "Some.Pkg --override x", "version": "1.2.3" }, "c": { "name": "C", "id": "-evil", "version": "1.2.3" }, "ok": { "name": "Ok", "id": "Some.Pkg", "version": "1.2.3" } }'
    Assert-Equal ((Get-Prerequisites -Root $bad).Keys -join ',') 'ok'
    Assert-Equal (Get-Prerequisites -Root (Join-Path $tmp 'pins-none')).Count 0
}

Start-Group 'Install folders'
Test-Case 'a folder to install in: its own, on a local drive, new or empty; anything else is refused with a reason' {
    $d = Join-Path $tmp 'if'; $empty = Join-Path $d 'empty'; $full = Join-Path $d 'full'
    New-Item -ItemType Directory $empty, $full | Out-Null; Set-Content (Join-Path $full 'mine.txt') 'x'
    foreach ($good in $empty, (Join-Path $d 'new'), ('"' + (Join-Path $d 'a b') + '"')) { $r = Test-InstallFolder -Path $good; Assert-That $r.Ok ($good + ': ' + $r.Reason) }
    Assert-Equal (Test-InstallFolder -Path (Join-Path $d 'x\..\new\')).Path (Join-Path $d 'new')
    foreach ($bad in '', 'cuff-code', '..\x', 'C:', 'C:\', 'C:x', '\\server\share\x', 'C:\a*b', 'C:\a:b', 'C:\%TEMP%\x', $HOME, $env:LOCALAPPDATA, (Join-Path $env:ProgramFiles 'Cuff Code'), (Join-Path $env:SystemRoot 'x'), $full, (Join-Path $full 'mine.txt')) {
        $r = Test-InstallFolder -Path $bad
        Assert-That (-not $r.Ok -and $r.Reason) ('accepted: ' + $bad)
    }
    Assert-That (Test-InstallFolder -Path $full -Ours @($full)).Ok 'our own folder was refused'
}
Test-Case 'the saved folder is where every part looks: the scripts, and the bridge''s own rule' {
    $st = Join-Path $tmp 'if-state'; $chosen = Join-Path $tmp 'if-chosen'; New-Item -ItemType Directory $st | Out-Null
    $saved = $env:CUFF_INSTALL_DIR, $env:CUFF_STT_HOME, $env:CUFF_STATE_DIR
    try {
        $env:CUFF_INSTALL_DIR = ''; $env:CUFF_STT_HOME = ''; $env:CUFF_STATE_DIR = $st
        Assert-Equal (Get-InstallRoot -Config (Read-ConfigFile -StateDir $st)) (Join-Path $env:LOCALAPPDATA 'cuff-code')
        Add-MissingSettings -Config (Read-ConfigFile -StateDir $st) -Missing ([ordered]@{ CUFF_INSTALL_DIR = $chosen; CUFF_STT_HOME = (Join-Path $chosen 'elsewhere\stt') })
        $c = Read-ConfigFile -StateDir $st
        Assert-Equal (Get-InstallRoot -Config $c) $chosen
        Assert-Equal (Get-SpeechHome -Root (Join-Path $chosen 'versions\2.1.0') -Config $c) (Join-Path $chosen 'elsewhere\stt')
        $js = (& $node.Path -e "console.log(require(process.argv[1]).installRoot())" (Join-Path $root 'bridge\releases.js')) -join ''
        Assert-Equal $js $chosen
    } finally { $env:CUFF_INSTALL_DIR, $env:CUFF_STT_HOME, $env:CUFF_STATE_DIR = $saved }
}
Test-Case 'a folder for the prerequisites reaches winget; Claude Code keeps its own place' {
    $pins = Get-Prerequisites -Root $root
    $a = Get-WingetArguments -Pin $pins['node'] -Location (Get-ToolLocation -Key 'node' -ToolsDir 'D:\tools')
    Assert-Equal ($a[-2..-1] -join ' ') '--location D:\tools\nodejs'
    Assert-That (-not ((Get-WingetArguments -Pin $pins['node']) -contains '--location')) 'a location without one chosen'
    Assert-Equal (Get-ToolLocation -Key 'claude' -ToolsDir 'D:\tools') ''
    Assert-Equal (Get-ToolLocation -Key 'git' -ToolsDir '') ''
}
Test-Case 'a new folder outside the profile is closed to other accounts; one in it, or one with things in it, is left as it is' {
    $savedHome = $HOME
    try {
        Set-Variable -Name HOME -Value (Join-Path $tmp 'no-profile') -Force
        $made = Join-Path $tmp 'if-made'; New-InstallFolder -Path $made
        Assert-That (Test-OwnerOnlyAcl -Path $made) ('others can open it: ' + (@(Get-AclOthers -Path $made) -join ', '))
        $has = Join-Path $tmp 'if-has'; New-Item -ItemType Directory $has | Out-Null; Set-Content (Join-Path $has 'a') 'x'
        New-InstallFolder -Path $has
        Assert-That (-not (Get-Acl -LiteralPath $has).AreAccessRulesProtected) 'a folder with things in it was changed'
        Set-Variable -Name HOME -Value $tmp -Force
        $in = Join-Path $tmp 'if-in'; New-InstallFolder -Path $in
        Assert-That (-not (Get-Acl -LiteralPath $in).AreAccessRulesProtected) 'a folder in the profile was changed'
    } finally { Set-Variable -Name HOME -Value $savedHome -Force }
}
Test-Case 'an unpacked bundle installs where it is told; a clone and an existing install refuse another folder' {
    $b = Join-Path $tmp 'if-bundle'; $to = Join-Path $tmp 'if to'; $st = Join-Path $tmp 'if-bundle-state'; $lad = Join-Path $tmp 'if-lad'
    New-Item -ItemType Directory $b, $lad | Out-Null
    foreach ($x in 'install.ps1', 'VERSION', 'bridge', 'scripts') { Copy-Item -Recurse (Join-Path $root $x) (Join-Path $b $x) }
    $saved = $env:LOCALAPPDATA, $env:PATH, $env:CUFF_STATE_DIR, $env:CUFF_INSTALL_DIR
    try {
        $env:LOCALAPPDATA = $lad; $env:PATH = $standinBin + ';' + $env:PATH; $env:CUFF_STATE_DIR = $st; $env:CUFF_INSTALL_DIR = ''
        $opts = @('-WhatIf', '-Plugin', '-NodePath', $node.Path, '-Port', [string]$port, '-StateDir', $st, '-ClaudePath', $standinBin, '-ClaudeConfigDir', (Join-Path $tmp 'claude'))
        $r = Invoke-Child -File (Join-Path $b 'install.ps1') -Arguments ($opts + '-InstallDir', $to)
        Assert-Equal $r.Code 0 $r.Text
        $flat = $r.Text -replace '\s+', ' '
        Assert-That ($flat.Contains('Install Cuff Code') -and $flat.Contains('In ' + $to + ': version')) $r.Text
        Assert-That ($flat.Contains('CUFF_INSTALL_DIR = ' + $to)) ('the folder is not saved: ' + $r.Text)
        Assert-That (-not (Test-Path $to) -and -not (Test-Path $st)) '-WhatIf made something'
        $r = Invoke-Child -File (Join-Path $b 'install.ps1') -Arguments $opts
        Assert-That ((($r.Text -replace '\s+', ' ').Contains('In ' + (Join-Path $lad 'cuff-code'))) -and -not $r.Text.Contains('CUFF_INSTALL_DIR')) ('the default: ' + $r.Text)
        New-Item -ItemType Directory (Join-Path $lad 'cuff-code') | Out-Null; Set-Content (Join-Path $lad 'cuff-code\current') '2.1.0'
        $r = Invoke-Child -File (Join-Path $b 'install.ps1') -Arguments ($opts + '-InstallDir', $to)
        Assert-That ($r.Code -eq 1 -and $r.Text.Contains('already installed')) $r.Text
        $r = Invoke-Child -File (Join-Path $b 'install.ps1') -Arguments $opts
        Assert-That ($r.Code -eq 0 -and -not $r.Text.Contains('Install Cuff Code')) ('installed over an install: ' + $r.Text)
        if (Test-Path -LiteralPath (Join-Path $root '.git')) {
            $r = Invoke-Child -File (Join-Path $root 'install.ps1') -Arguments ($opts + '-InstallDir', $to)
            Assert-That ($r.Code -eq 1 -and $r.Text.Contains('git clone')) $r.Text
        }
        $r = Invoke-Child -File (Join-Path $b 'install.ps1') -Arguments ($opts + '-DataDir', 'C:\')
        Assert-That ($r.Code -eq 1 -and $r.Text.Contains('whole drive')) $r.Text
    } finally { $env:LOCALAPPDATA, $env:PATH, $env:CUFF_STATE_DIR, $env:CUFF_INSTALL_DIR = $saved }
}

Start-Group 'Finding Claude'
# A child PowerShell in a made-up profile (nothing of this computer's Claude is seen), with [Answers] typed into it, or
# unable to ask when there are none.
function Invoke-InstallIn {
    param([string]$Profile, [string[]]$Arguments, [string[]]$Answers = @(), [string]$Path = '')
    $names = 'HOMEDRIVE', 'HOMEPATH', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PATH', 'CUFF_CODEX_BIN', 'CUFF_CLAUDE_BIN', 'CUFF_CLAUDE_CONFIG_DIR', 'CLAUDE_CONFIG_DIR', 'CUFF_DESKTOP_DIR', 'CUFF_STATE_DIR', 'CUFF_INSTALL_DIR', 'CUFF_PORT'
    $saved = @{}; foreach ($n in $names) { $saved[$n] = [Environment]::GetEnvironmentVariable($n) }
    try {
        foreach ($n in 'CUFF_CODEX_BIN', 'CUFF_CLAUDE_BIN', 'CUFF_CLAUDE_CONFIG_DIR', 'CLAUDE_CONFIG_DIR', 'CUFF_DESKTOP_DIR', 'CUFF_STATE_DIR', 'CUFF_INSTALL_DIR') { [Environment]::SetEnvironmentVariable($n, $null) }
        $env:HOMEDRIVE = $Profile.Substring(0, 2); $env:HOMEPATH = $Profile.Substring(2); $env:USERPROFILE = $Profile
        $env:APPDATA = Join-Path $Profile 'AppData\Roaming'; $env:LOCALAPPDATA = Join-Path $Profile 'AppData\Local'
        foreach ($d in $env:APPDATA, $env:LOCALAPPDATA) { New-Item -ItemType Directory -Force $d | Out-Null }
        $env:CUFF_PORT = [string]$port
        $sys = Join-Path $env:SystemRoot 'System32'
        $gitDir = Split-Path (Get-Command git -CommandType Application | Select-Object -First 1).Source -Parent
        $env:PATH = (@($Path, $sys, (Join-Path $sys 'WindowsPowerShell\v1.0'), $gitDir) | Where-Object { $_ }) -join ';'
        $all = @('-WhatIf', '-NoBrowser', '-NodePath', $node.Path, '-StateDir', (Join-Path $Profile 'state')) + $Arguments
        if ($Answers.Count -eq 0) { return (Invoke-Child -File (Join-Path $root 'install.ps1') -Arguments $all) }
        $o = Join-Path $tmp ('ask-' + [guid]::NewGuid().ToString('N') + '.txt')
        [IO.File]::WriteAllText($o + '.in', (($Answers -join "`r`n") + "`r`n"))
        $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $root 'install.ps1') + '"')) + @($all | ForEach-Object { '"' + $_ + '"' } | ForEach-Object { if ($_ -match '^"-') { $_.Trim('"') } else { $_ } })
        $p = Start-Process -FilePath (Join-Path $sys 'WindowsPowerShell\v1.0\powershell.exe') -ArgumentList $argList -NoNewWindow -PassThru -RedirectStandardInput ($o + '.in') -RedirectStandardOutput $o -RedirectStandardError ($o + '.err')
        $null = $p.Handle
        if (-not $p.WaitForExit(120000)) { $p.Kill(); throw 'the installer did not end' }
        return [pscustomobject]@{ Code = $p.ExitCode; Text = ([IO.File]::ReadAllText($o) + [IO.File]::ReadAllText($o + '.err')) }
    } finally { foreach ($n in $names) { [Environment]::SetEnvironmentVariable($n, $saved[$n]) } }
}
$bare = Join-Path $tmp 'p-bare'; $full = Join-Path $tmp 'p-full'; $odd = Join-Path $tmp 'p odd'
New-Item -ItemType Directory $bare, (Join-Path $full '.claude\projects'), (Join-Path $full '.local\bin'), (Join-Path $odd 'cfg\projects'), (Join-Path $odd 'desk\claude-code-sessions'), (Join-Path $odd 'bin') -Force | Out-Null
Copy-Item (Join-Path $standinBin 'claude.exe') (Join-Path $full '.local\bin\claude.exe')
Copy-Item (Join-Path $standinBin 'claude.exe') (Join-Path $odd 'bin\claude.exe')
$oddArgs = @('-ClaudePath', (Join-Path $odd 'bin'), '-ClaudeConfigDir', (Join-Path $odd 'cfg'), '-ClaudeDesktopDir', (Join-Path $odd 'desk'))

Test-Case 'Claude Code is a claude.exe that says so: named itself, by its folder, or by npm''s launcher' {
    $npm = Join-Path $tmp 'c-npm'; $mod = Join-Path $npm 'node_modules\@anthropic-ai\claude-code\bin'; New-Item -ItemType Directory $mod -Force | Out-Null
    Copy-Item (Join-Path $standinBin 'claude.exe') $mod; Set-Content (Join-Path $npm 'claude.cmd') '@echo off'
    $apps = Join-Path $tmp 'c\WindowsApps'; New-Item -ItemType Directory $apps -Force | Out-Null; Copy-Item (Join-Path $standinBin 'claude.exe') $apps
    foreach ($good in (Join-Path $odd 'bin\claude.exe'), (Join-Path $odd 'bin'), ('"' + (Join-Path $odd 'bin') + '"'), (Join-Path $npm 'claude.cmd')) { $r = Test-ClaudeProgram -Path $good; Assert-That ($r.Ok -and $r.Path -like '*\claude.exe' -and $r.Version -eq '2.1.999') ($good + ': ' + $r.Reason) }
    foreach ($bad in '', 'claude', (Join-Path $tmp 'none'), $npm.Replace('c-npm', 'p-bare'), (Join-Path $env:SystemRoot 'System32\whoami.exe'), (Join-Path $apps 'claude.exe')) { Assert-That (-not (Test-ClaudeProgram -Path $bad).Ok) ('accepted: ' + $bad) }
    Assert-That (-not (Test-ClaudeFolder -Path $odd -Kind config).Ok) 'any folder was taken for Claude Code''s'
}
Test-Case 'the desktop app''s folder: the installer and the bridge find the same one' {
    $h = Join-Path $tmp 'd-home'; $saved = $env:APPDATA, $env:LOCALAPPDATA
    $pack = Join-Path $h 'l\Packages\Claude_abc\LocalCache\Roaming\Claude'; $usual = Join-Path $h 'r\Claude'
    New-Item -ItemType Directory $usual, $pack -Force | Out-Null
    try {
        $env:APPDATA = Join-Path $h 'r'; $env:LOCALAPPDATA = Join-Path $h 'l'
        $js = { (& $node.Path -e "console.log(require(process.argv[1]).findDesktopDir())" (Join-Path $root 'bridge\claude-paths.js')) -join '' }
        Assert-Equal (Find-ClaudeDesktopDir -Auto) ''; Assert-Equal (& $js) ''
        Set-Content (Join-Path $pack 'config.json') '{}'
        Assert-Equal (Find-ClaudeDesktopDir -Auto) $pack; Assert-Equal (& $js) $pack
        (Get-Item (Join-Path $pack 'config.json')).LastWriteTimeUtc = [datetime]'2020-01-01'
        Set-Content (Join-Path $usual 'config.json') '{}'
        Assert-Equal (Find-ClaudeDesktopDir -Auto) $usual; Assert-Equal (& $js) $usual
        New-Item -ItemType Directory (Join-Path $pack 'claude-code-sessions') | Out-Null
        Assert-Equal (Find-ClaudeDesktopDir -Auto) $pack; Assert-Equal (& $js) $pack
    } finally { $env:APPDATA, $env:LOCALAPPDATA = $saved }
}
Test-Case 'settings: the ones named are set or taken out, the rest stay' {
    $d = Join-Path $tmp 'c-set'; New-Item -ItemType Directory $d | Out-Null
    [IO.File]::WriteAllText((Join-Path $d 'config.json'), '{ "CUFF_HOST": "127.0.0.1", "CUFF_CLAUDE_BIN": "C:\\old.exe", "CUFF_DESKTOP_DIR": "C:\\old" }')
    Set-ConfigSettings -Config (Read-ConfigFile -StateDir $d) -Changes ([ordered]@{ CUFF_CLAUDE_BIN = 'C:\new.exe'; CUFF_DESKTOP_DIR = '' })
    $c = (Read-ConfigFile -StateDir $d).Data
    Assert-Equal $c.CUFF_CLAUDE_BIN 'C:\new.exe'; Assert-Equal $c.CUFF_HOST '127.0.0.1'
    Assert-That ($c.PSObject.Properties.Name -notcontains 'CUFF_DESKTOP_DIR') 'not taken out'
}
Test-Case 'Codex alone needs no Claude installation. Both checks each CLI. Plugins are optional.' {
    $bin = Join-Path $tmp 'codex-bin'
    New-Item -ItemType Directory $bin | Out-Null
    Copy-Item (Join-Path $standinBin 'claude.exe') (Join-Path $bin 'codex.exe')
    $r = Invoke-InstallIn -Profile $bare -Path $bin -Arguments @('-Yes','-Provider','Codex','-StartAtSignIn')
    Assert-Equal $r.Code 0 $r.Text
    Assert-That ($r.Text.Contains('Claude enabled = False, Codex enabled = True') -and -not $r.Text.Contains('Install the Codex plugin') -and -not $r.Text.Contains('CUFF_MCP_URL')) $r.Text
    $r = Invoke-InstallIn -Profile $full -Path $bin -Arguments @('-Yes','-Provider','Both','-CodexPlugin')
    Assert-Equal $r.Code 0 $r.Text
    Assert-That ($r.Text.Contains('Claude enabled = True, Codex enabled = True') -and $r.Text.Contains('Install the Codex plugin')) $r.Text
    $r = Invoke-InstallIn -Profile $bare -Path $bin -Arguments @('-Yes','-Provider','Both')
    Assert-Equal $r.Code 1 $r.Text
    $r = Invoke-InstallIn -Profile $full -Arguments @('-Yes','-Provider','Codex')
    Assert-Equal $r.Code 1 $r.Text
}
Test-Case 'unattended: found by itself where it is not on the PATH; not found, setup fails, says it is required, and changes nothing' {
    $r = Invoke-InstallIn -Profile $full -Arguments @('-Yes')
    Assert-Equal $r.Code 0 $r.Text
    Assert-That ($r.Text.Contains((Join-Path $full '.local\bin\claude.exe')) -and $r.Text.Contains('CUFF_CLAUDE_BIN = ')) $r.Text
    foreach ($p in @(@('-Yes'), @('-Yes', '-InstallMissing'), @('-Plugin'))) {
        $r = Invoke-InstallIn -Profile $bare -Arguments $p
        Assert-Equal $r.Code 1 $r.Text
        $flat = $r.Text -replace '\s+', ' '
        Assert-That ($flat.Contains('Claude Code was not found') -and $flat.Contains('-Provider Codex') -and $flat.Contains('https://claude.com/claude-code') -and $flat.Contains('-ClaudePath')) $r.Text
    }
    # Claude Code there, but never signed in: no folder of its own.
    $r = Invoke-InstallIn -Profile $bare -Arguments @('-Yes', '-ClaudePath', (Join-Path $odd 'bin'))
    Assert-That ($r.Code -eq 1 -and $r.Text.Contains('login and settings: not found') -and $r.Text.Contains('Claude Code is installed, but') -and -not $r.Text.Contains('Claude Code was not found')) $r.Text
    Assert-That (-not (Test-Path (Join-Path $bare 'state'))) 'made something'
}
Test-Case 'the MCP server only when asked for: -McpUrl saves its address; without it nothing of it; a wrong address fails' {
    $r = Invoke-InstallIn -Profile $full -Arguments @('-Yes')
    Assert-That ($r.Code -eq 0 -and -not $r.Text.Contains('CUFF_MCP_URL')) $r.Text
    $r = Invoke-InstallIn -Profile $full -Arguments @('-Yes', '-McpUrl', 'https://mcp.example.com/')
    $flat = $r.Text -replace '\s+', ' '
    Assert-That ($r.Code -eq 0 -and $flat -match 'CUFF_MCP_URL = https://mcp\.example\.com[ ,.]') $r.Text
    Assert-That ($flat.Contains('nothing reaches it from the internet until you set up a route')) $r.Text
    foreach ($bad in 'http://mcp.example.com', 'https://mcp.example.com/mcp', 'mcp.example.com') {
        $r = Invoke-InstallIn -Profile $full -Arguments @('-Yes', '-McpUrl', $bad)
        Assert-That ($r.Code -eq 1 -and $r.Text.Contains('give the public address as https://<name>')) ($bad + ': ' + $r.Text)
    }
}
Test-Case 'the places can be named with options or in a file; an option wins; a wrong one, or an unknown setting, fails' {
    $r = Invoke-InstallIn -Profile $bare -Arguments (@('-Yes') + $oddArgs)
    Assert-Equal $r.Code 0 $r.Text
    $flat = $r.Text -replace '\s+', ' '
    foreach ($want in 'CUFF_CLAUDE_BIN', 'CUFF_CLAUDE_CONFIG_DIR', 'CUFF_DESKTOP_DIR') { Assert-That ($flat.Contains($want + ' = ')) ('not saved: ' + $want + $r.Text) }
    $f = Join-Path $tmp 'places.json'
    [IO.File]::WriteAllText($f, (@{ claudePath = (Join-Path $odd 'bin\claude.exe'); claudeConfigDir = (Join-Path $tmp 'nowhere'); claudeDesktopDir = (Join-Path $odd 'desk') } | ConvertTo-Json))
    $r = Invoke-InstallIn -Profile $bare -Arguments @('-Yes', '-ConfigFile', $f, '-ClaudeConfigDir', (Join-Path $odd 'cfg'))
    Assert-Equal $r.Code 0 $r.Text
    $r = Invoke-InstallIn -Profile $full -Arguments @('-Yes', '-ConfigFile', $f)
    Assert-That ($r.Code -eq 1 -and $r.Text.Contains('no such folder')) ('a wrong place was passed over: ' + $r.Text)
    foreach ($badFile in '{ "claudPath": "C:\\x" }', '{ "claudePath": 7 }', '[1]', '{ nope') {
        [IO.File]::WriteAllText($f, $badFile)
        $r = Invoke-InstallIn -Profile $full -Arguments @('-Yes', '-ConfigFile', $f)
        Assert-That ($r.Code -eq 1 -and $r.Text.Contains('-ConfigFile: ')) ($badFile + ': ' + $r.Text)
    }
}
Test-Case 'asked: what is found is confirmed, picked anew, or setup is cancelled' {
    $r = Invoke-InstallIn -Profile $full -Arguments @() -Answers @('1')
    Assert-That ($r.Code -eq 0 -and $r.Text.Contains('Are these right?') -and $r.Text.Contains('The plan')) $r.Text
    Assert-That ($r.Text.Contains('Also run the MCP server?') -and -not $r.Text.Contains('CUFF_MCP_URL')) ('the MCP server is not asked about, or is on unasked: ' + $r.Text)
    $r = Invoke-InstallIn -Profile $full -Arguments @() -Answers @('3')
    Assert-That ($r.Code -eq 1 -and $r.Text.Contains('Setup was cancelled') -and -not $r.Text.Contains('The plan')) $r.Text
    $r = Invoke-InstallIn -Profile $full -Arguments @() -Answers @('2', 'C:\no\such', (Join-Path $odd 'bin'), (Join-Path $odd 'cfg'), '', '1')
    Assert-That ($r.Code -eq 0 -and $r.Text.Contains('There is no claude.exe there') -and (($r.Text -replace '\s+', ' ').Contains('CUFF_CLAUDE_CONFIG_DIR = ' + (Join-Path $odd 'cfg')))) $r.Text
}
Test-Case 'asked: a wrong answer is asked again, however often, and never answered for you' {
    $r = Invoke-InstallIn -Profile $full -Arguments @() -Answers @('x', 'x', 'x', 'x', 'x', 'x', '3')
    Assert-That ($r.Code -eq 1 -and $r.Text.Contains('Setup was cancelled') -and -not $r.Text.Contains('The plan')) $r.Text
    $r = Invoke-InstallIn -Profile $full -Arguments @() -Answers @('2', 'C:\1', 'C:\2', 'C:\3', 'C:\4', 'C:\5', 'C:\6', (Join-Path $odd 'bin'), '', '', '3')
    Assert-That ($r.Code -eq 1 -and $r.Text.Contains('Claude Code 2.1.999: ' + (Join-Path $odd 'bin\claude.exe'))) $r.Text
    $script:answers = New-Object System.Collections.Queue; foreach ($a in @('D:\', 'x', '\\s\h', 'C:', 'C:\Windows\x', 'y:z', (Join-Path $tmp 'made-later'))) { $answers.Enqueue($a) }
    function Read-Host { return $script:answers.Dequeue() }
    Assert-Equal (Read-Folder -Question 'q' -Default 'C:\usual') (Join-Path $tmp 'made-later')
    foreach ($a in @('maybe', 'x', '1', '2', 'n')) { $answers.Enqueue($a) }
    Assert-Equal (Read-YesNo -Question 'q' -Default $true) $false
    foreach ($a in @('mcp.example.com', 'http://mcp.example.com', 'https://mcp.example.com/mcp', ' https://mcp.example.com/ ')) { $answers.Enqueue($a) }
    Assert-Equal (Read-McpUrl -Question 'q') 'https://mcp.example.com'
    $answers.Enqueue('')
    Assert-Equal (Read-McpUrl -Question 'q') ''
}
Test-Case 'the networks are named for a person' {
    Assert-Equal (Format-Networks @([pscustomobject]@{ Network = 'Home'; Alias = 'Wi-Fi'; Address = '192.168.1.2' }, [pscustomobject]@{ Network = ''; Alias = 'vEthernet'; Address = '172.20.0.1' })) 'Home (192.168.1.2), vEthernet (172.20.0.1)'
}
Test-Case 'asked, and Claude Code is not there: pick it, or cancel; a window that cannot answer cancels' {
    $r = Invoke-InstallIn -Profile $bare -Arguments @() -Answers @('3')
    Assert-That ($r.Code -eq 1 -and $r.Text.Contains('Setup was cancelled') -and $r.Text.Contains('https://claude.com/claude-code')) $r.Text
    $r = Invoke-InstallIn -Profile $bare -Arguments @() -Answers @('1', (Join-Path $odd 'bin'), (Join-Path $odd 'cfg'), '', '1')
    Assert-That ($r.Code -eq 0 -and $r.Text.Contains('The plan')) $r.Text
    $r = Invoke-InstallIn -Profile $bare -Arguments @()
    Assert-That ($r.Code -eq 1 -and $r.Text.Contains('Setup was cancelled')) $r.Text
}

Start-Group 'install.ps1'
$state = Join-Path $tmp 'state'
New-Item -ItemType Directory (Join-Path $tmp 'claude\projects'), (Join-Path $tmp 'desktop') -Force | Out-Null
$common = @('-NodePath', $node.Path, '-Port', [string]$port, '-NoBrowser')
Test-Case '-WhatIf shows the steps and creates nothing' {
    $r = Invoke-Script -Script 'install.ps1' -Arguments ($common + '-WhatIf', '-Lan', '-StateDir', $state) -State $state
    Assert-Equal $r.Code 0 $r.Text
    Assert-That (-not (Test-Path $state)) 'created the folder'
    foreach ($want in 'Create the bridge folder', 'Save settings in config.json', 'firewall rule', '-RemoteAddress LocalSubnet', 'over https only', 'Nothing was changed') { Assert-That ($r.Text.Contains($want)) ('missing: ' + $want + "`n" + $r.Text) }
}
Test-Case 'a missing prerequisite stops with the publisher link and installs nothing' {
    $ErrorActionPreference = 'Continue'
    $emptyBin = Join-Path $tmp 'nobin'; New-Item -ItemType Directory $emptyBin | Out-Null
    $savedPath = $env:PATH
    try {
        $env:PATH = $emptyBin
        $r = Invoke-Child -File (Join-Path $root 'install.ps1') -Arguments @('-ClaudePath', $standinBin, '-ClaudeConfigDir', (Join-Path $tmp 'claude'), '-WhatIf', '-StateDir', (Join-Path $tmp 'state-none'), '-NodePath', (Join-Path $tmp 'no-such-node.exe'))
        $out = $r.Text; $code = $r.Code
    } finally { $env:PATH = $savedPath }
    Assert-Equal $code 1 $out
    foreach ($want in 'https://nodejs.org/en/download', 'https://git-scm.com/downloads', 'not installed for you') { Assert-That ($out.Contains($want)) ('missing: ' + $want + "`n" + $out) }
    Assert-That (-not (Test-Path (Join-Path $tmp 'state-none'))) 'created a folder'
}
Test-Case 'what is missing is installed only when asked, with winget, at the pinned versions' {
    $ErrorActionPreference = 'Continue'
    $bin = Join-Path $tmp 'wingetbin'; New-Item -ItemType Directory $bin | Out-Null
    # A stand-in winget that notes what it was asked and installs nothing.
    [IO.File]::WriteAllText((Join-Path $bin 'winget.cmd'), "@echo off`r`necho %*>>`"%~dp0asked.log`"`r`nexit /b 0`r`n")
    $asked = Join-Path $bin 'asked.log'
    $st = Join-Path $tmp 'state-winget'
    $savedPath = $env:PATH
    try {
        $env:PATH = $bin
        # Not asked for: the links, as before, with a word that setup could do it; winget is not run.
        $r = Invoke-Child -File (Join-Path $root 'install.ps1') -Arguments @('-ClaudePath', $standinBin, '-ClaudeConfigDir', (Join-Path $tmp 'claude'), '-Yes', '-NoStart', '-NoBrowser', '-StateDir', $st, '-NodePath', (Join-Path $tmp 'no-such-node.exe'))
        Assert-Equal $r.Code 1 $r.Text
        Assert-That ($r.Text.Contains('not installed for you') -and $r.Text.Contains('-InstallMissing')) $r.Text
        Assert-That (-not (Test-Path $asked)) 'winget was run without being asked'
        # Asked for: one winget call each, that exact package and version.
        $r = Invoke-Child -File (Join-Path $root 'install.ps1') -Arguments @('-ClaudePath', $standinBin, '-ClaudeConfigDir', (Join-Path $tmp 'claude'), '-Yes', '-InstallMissing', '-NoStart', '-NoBrowser', '-StateDir', $st, '-NodePath', (Join-Path $tmp 'no-such-node.exe'))
    } finally { $env:PATH = $savedPath }
    Assert-That (Test-Path $asked) ('winget was not run: ' + $r.Text)
    $lines = @(Get-Content $asked)
    $pins = Get-Prerequisites -Root $root
    foreach ($k in 'node', 'git') {
        $want = 'install --id ' + $pins[$k].Id + ' --exact --version ' + $pins[$k].Version + ' --source winget'
        Assert-That (@($lines | Where-Object { $_.StartsWith($want) }).Count -eq 1) ('not asked once for ' + $k + ': ' + ($lines -join ' | '))
    }
    Assert-Equal $lines.Count 2
    Assert-That ($r.Text.Contains('Installing missing components')) $r.Text
}
Test-Case 'a step that fails stops setup, and the script ends with a non-zero exit code' {
    # The bridge folder cannot be made: where its parent should be is a file.
    $blocker = Join-Path $tmp 'not-a-folder'; Set-Content $blocker 'x'
    $st = Join-Path $blocker 'state'
    $r = Invoke-Script -Script 'install.ps1' -Arguments ($common + '-Yes', '-NoStart', '-StateDir', $st) -State $st
    Assert-Equal $r.Code 1 $r.Text
    Assert-That ($r.Text.Contains('Setup stopped at that step')) $r.Text
    Assert-That (-not $r.Text.Contains('Setup finished')) $r.Text
}
Test-Case 'first run: private folder, config, bridge started and identified; the token is never printed' {
    $r = Invoke-Script -Script 'install.ps1' -Arguments ($common + '-Yes', '-StateDir', $state) -State $state
    Assert-Equal $r.Code 0 $r.Text
    Assert-That (Test-OwnerOnlyAcl -Path $state) 'folder not private'
    Assert-That (Test-Path (Join-Path $state 'token')) 'no token'
    Assert-That (Test-Port -Port $port) 'bridge not answering'
    $token = (Get-Content (Join-Path $state 'token') -Raw).Trim()
    $key = (Get-Content (Join-Path $state 'setup-key') -Raw).Trim()
    Assert-That (-not $r.Text.Contains($token)) 'the token was printed'
    Assert-That (-not $r.Text.Contains($key)) 'the setup key was printed'
    Assert-That ($r.Text -match 'Health check: \d+ passed, \d+ warning\(s\), 0 failed') ('no clean health check' + "`n" + $r.Text)
    Assert-That (-not ($r.Text -match '(?m)^\s*OK\s')) ('the checks that are fine were listed' + "`n" + $r.Text)
    Assert-That ($r.Text -match 'Setup finished in ') ('no closing line' + "`n" + $r.Text)
    Assert-That (@(Get-AclOthers -Path (Join-Path $state 'token')).Count -eq 0) 'token not private'
}
Test-Case 'second run changes nothing and says so; the token and settings are as they were' {
    $tokenBefore = (Get-Content (Join-Path $state 'token') -Raw)
    $cfgBefore = (Get-Content (Join-Path $state 'config.json') -Raw)
    $r = Invoke-Script -Script 'install.ps1' -Arguments ($common + '-Yes', '-StateDir', $state) -State $state
    Assert-Equal $r.Code 0 $r.Text
    Assert-That ($r.Text.Contains('Nothing needed changing')) ($r.Text)
    Assert-Equal (Get-Content (Join-Path $state 'token') -Raw) $tokenBefore
    Assert-Equal (Get-Content (Join-Path $state 'config.json') -Raw) $cfgBefore
}
Test-Case 'a setting you made is not overwritten (with -Lan the host stays 127.0.0.1 and the script says so)' {
    $cfg = Get-Content (Join-Path $state 'config.json') -Raw | ConvertFrom-Json
    Add-Member -InputObject $cfg -NotePropertyName CUFF_HOST -NotePropertyValue '127.0.0.1'
    [IO.File]::WriteAllText((Join-Path $state 'config.json'), ($cfg | ConvertTo-Json))
    $r = Invoke-Script -Script 'install.ps1' -Arguments ($common + '-Yes', '-WhatIf', '-Lan', '-StateDir', $state) -State $state
    Assert-That ((Get-Content (Join-Path $state 'config.json') -Raw | ConvertFrom-Json).CUFF_HOST -eq '127.0.0.1') 'overwritten'
    Assert-That ($r.Text.Contains('left as you set it') -or $r.Text.Contains('left as you have it')) $r.Text
}

Start-Group 'uninstall.ps1'
Test-Case '-WhatIf lists every step and deletes nothing' {
    $r = Invoke-Script -Script 'uninstall.ps1' -Arguments ('-WhatIf', '-StateDir', $state, '-RemoveState', '-DistroName', 'cw-test-no-such-distro', '-NodePath', $node.Path, '-KeepFirewallRule', '-KeepTask') -State $state
    Assert-Equal $r.Code 0 $r.Text
    foreach ($want in 'Stop the bridge', 'Delete the bridge folder', 'Nothing was changed') { Assert-That ($r.Text.Contains($want)) ('missing: ' + $want + "`n" + $r.Text) }
    Assert-That (Test-Path (Join-Path $state 'token')) 'deleted in -WhatIf'
    Assert-That (Test-Port -Port $port) 'stopped in -WhatIf'
}
Test-Case 'with -Yes alone nothing is deleted; with -RemoveState the folder goes, a link inside is only unlinked, the bridge is stopped' {
    $victim = Join-Path $tmp 'claude-projects'; New-Item -ItemType Directory $victim | Out-Null
    Set-Content (Join-Path $victim 'chat.jsonl') 'precious'
    New-Item -ItemType Directory (Join-Path $state 'accounts\second') -Force | Out-Null
    New-Item -ItemType Junction -Path (Join-Path $state 'accounts\second\projects') -Target $victim | Out-Null
    $r1 = Invoke-Script -Script 'uninstall.ps1' -Arguments ('-Yes', '-StateDir', $state, '-DistroName', 'cw-test-no-such-distro', '-NodePath', $node.Path, '-KeepFirewallRule', '-KeepTask') -State $state
    Assert-Equal $r1.Code 0 $r1.Text
    Assert-That ($r1.Text.Contains('add -RemoveState')) $r1.Text
    Assert-That (Test-Path (Join-Path $state 'token')) 'deleted without its switch'
    Assert-That (-not (Test-Port -Port $port)) 'the bridge was not stopped'
    $r2 = Invoke-Script -Script 'uninstall.ps1' -Arguments ('-Yes', '-RemoveState', '-StateDir', $state, '-DistroName', 'cw-test-no-such-distro', '-NodePath', $node.Path, '-KeepFirewallRule', '-KeepTask') -State $state
    Assert-Equal $r2.Code 0 $r2.Text
    Assert-That (-not (Test-Path $state)) 'the folder is still there'
    Assert-That ((Get-Content (Join-Path $victim 'chat.jsonl')) -eq 'precious') 'the link target lost its file'
    Assert-That ($r2.Text.Contains('removed the link')) $r2.Text
}
Test-Case 'the MCP server: its sign-ins go only with -RemoveMcp (or -RemoveState), and its route is left for you' {
    $ms = Join-Path $tmp 'state-mcp'; New-Item -ItemType Directory (Join-Path $ms 'mcp') -Force | Out-Null
    Set-Content (Join-Path $ms 'token') 'x'
    Set-Content (Join-Path $ms 'mcp\store.json') '{}'
    [IO.File]::WriteAllText((Join-Path $ms 'config.json'), ('{ "CUFF_MCP_URL": "https://mcp.example.com", "CUFF_MCP_PORT": "' + ($port + 3) + '" }'))
    $base = @('-StateDir', $ms, '-DistroName', 'cw-test-no-such-distro', '-NodePath', $node.Path, '-KeepFirewallRule', '-KeepTask')
    $r = Invoke-Script -Script 'uninstall.ps1' -Arguments (@('-WhatIf', '-RemoveMcp') + $base) -State $ms
    Assert-Equal $r.Code 0 $r.Text
    foreach ($want in 'The MCP server is not running', 'Delete the MCP server''s sign-ins', 'https://mcp.example.com', 'Connectors') { Assert-That ($r.Text.Contains($want)) ('missing: ' + $want + "`n" + $r.Text) }
    $r = Invoke-Script -Script 'uninstall.ps1' -Arguments (@('-Yes') + $base) -State $ms
    Assert-That ($r.Code -eq 0 -and $r.Text.Contains('add -RemoveMcp') -and (Test-Path (Join-Path $ms 'mcp\store.json'))) ('deleted without its switch: ' + $r.Text)
    $r = Invoke-Script -Script 'uninstall.ps1' -Arguments (@('-Yes', '-RemoveMcp') + $base) -State $ms
    Assert-Equal $r.Code 0 $r.Text
    Assert-That (-not (Test-Path (Join-Path $ms 'mcp')) -and (Test-Path (Join-Path $ms 'token'))) ('not just the sign-ins went: ' + $r.Text)
    Remove-Item -Recurse -Force $ms
}
Test-Case 'a folder that does not look like the bridge''s is not deleted even when asked' {
    $other = Join-Path $tmp 'documents'; New-Item -ItemType Directory $other | Out-Null
    Set-Content (Join-Path $other 'thesis.txt') 'mine'
    $r = Invoke-Script -Script 'uninstall.ps1' -Arguments ('-Yes', '-RemoveState', '-StateDir', $other, '-DistroName', 'cw-test-no-such-distro', '-NodePath', $node.Path, '-KeepFirewallRule', '-KeepTask') -State $other
    Assert-That (Test-Path (Join-Path $other 'thesis.txt')) 'deleted a folder that is not ours'
    Assert-That ($r.Text.Contains('does not look like')) $r.Text
}
$uninstallArgs = @('-Yes', '-RemoveState', '-RemoveDistro', '-DistroName', 'cw-test-no-such-distro', '-NodePath', $node.Path, '-KeepFirewallRule', '-KeepTask')
Test-Case 'a bridge folder emptied but held open by another program: a warning, the later steps still run, exit code 0' {
    $held = Join-Path $tmp 'state-held'; New-Item -ItemType Directory (Join-Path $held 'logs') -Force | Out-Null
    Set-Content (Join-Path $held 'token') 'x'; Set-Content (Join-Path $held 'logs\bridge.log') 'y'
    $holder = Start-FolderHolder $held
    try {
        $r = Invoke-Script -Script 'uninstall.ps1' -Arguments ($uninstallArgs + '-StateDir', $held) -State $held
    } finally { Stop-Process -Id $holder.Id -Force -ErrorAction SilentlyContinue; $holder.WaitForExit() }
    Assert-Equal $r.Code 0 $r.Text
    Assert-Equal @([IO.Directory]::GetFiles($held, '*', [IO.SearchOption]::AllDirectories)).Count 0 'files are left'
    Assert-That ($r.Text.Contains('the empty folder') -and $r.Text.Contains('safe to delete')) $r.Text
    Assert-That ($r.Text.Contains('There is no WSL distro named "cw-test-no-such-distro"')) ('the later steps did not run: ' + $r.Text)
    Assert-That (-not $r.Text.Contains('CategoryInfo')) ('a PowerShell error was shown: ' + $r.Text)
}
Test-Case 'a file in the bridge folder that cannot be deleted: told, the later steps still run, exit code 1' {
    $busy = Join-Path $tmp 'state-busy'; New-Item -ItemType Directory $busy | Out-Null
    $file = Join-Path $busy 'token'; Set-Content $file 'x'
    $fs = New-Object IO.FileStream($file, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
    try {
        $r = Invoke-Script -Script 'uninstall.ps1' -Arguments ($uninstallArgs + '-StateDir', $busy) -State $busy
    } finally { $fs.Dispose() }
    Assert-Equal $r.Code 1 $r.Text
    Assert-That (Test-Path $file) 'the file went after all'
    Assert-That ($r.Text.Contains('Not everything asked for was deleted')) $r.Text
    Assert-That ($r.Text.Contains('There is no WSL distro named "cw-test-no-such-distro"')) ('the later steps did not run: ' + $r.Text)
}

# ---- tidy up (the throwaway bridge, if a test left it running) ----
try {
    $env:CUFF_STATE_DIR = $state; $env:CUFF_PORT = [string]$port
    if (Test-Port -Port $port) { & $node.Path (Join-Path $root 'bridge\start.js') --stop | Out-Null }
} catch { }
Remove-Item Env:CUFF_STATE_DIR, Env:CUFF_PORT, Env:CUFF_HOST, Env:CLAUDE_CONFIG_DIR, Env:CUFF_DESKTOP_DIR -ErrorAction SilentlyContinue
foreach ($l in (Find-Links -Path $tmp)) { try { if ([IO.Directory]::Exists($l)) { [IO.Directory]::Delete($l) } else { [IO.File]::Delete($l) } } catch { } }
Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ''
Write-Host ($script:pass.ToString() + ' passed, ' + $script:failed.Count + ' failed.')
if ($script:failed.Count -gt 0) { exit 1 }
