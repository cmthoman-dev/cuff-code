<#
.SYNOPSIS
    Checks this Cuff Code installation: one line per check, OK, WARN or FAIL, and what to do about it.
    Only reads; changes nothing; never prints the token or the setup key. Exit code 1 when a check FAILs.

.PARAMETER Fast
    Compare the large model files by size only instead of reading them through for their SHA-256.
.PARAMETER Json
    Print the results as JSON.
.PARAMETER NodePath
    The node.exe to run it with (default: "node" in config.json, then PATH).

    It is the same as: node bridge\start.js --doctor
#>
param([switch]$Fast, [switch]$Json, [string]$NodePath = '')

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts\common.ps1')
$state = Get-StateDir
$node = Find-Node -Hint $NodePath -Config (Read-ConfigFile -StateDir $state)
if (-not $node) {
    Write-Host 'FAIL  node: Node.js was not found.'
    Write-Host ('      -> install it from ' + $script:Links.Node + ', or pass -NodePath')
    exit 1
}
$flags = @()
if ($Fast) { $flags += '--fast' }
if ($Json) { $flags += '--json' }
& $node.Path (Join-Path $PSScriptRoot 'bridge\start.js') --doctor @flags
exit $LASTEXITCODE
