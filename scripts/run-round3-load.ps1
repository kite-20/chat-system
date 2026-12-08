param(
    [ValidateRange(0, 500)][int]$Idle = 18,
    [ValidateRange(1, 200000)][int]$Messages = 60,
    [ValidateRange(1, 1000)][int]$Rate = 5,
    [string]$User,
    [string]$Conversation,
    [string]$EvidenceRoot = 'docs\evidence\round3-delivery-2026-11-16'
)
$ErrorActionPreference = 'Stop'
if (-not $User) { throw 'Pass -User without exposing the password in the command history.' }
if (-not $Conversation) { throw 'Pass -Conversation.' }
$password = [Environment]::GetEnvironmentVariable('CHAT_LOAD_PASSWORD')
if (-not $password) { throw 'Set CHAT_LOAD_PASSWORD in the current PowerShell session.' }
$projectRoot = Split-Path $PSScriptRoot -Parent
$run = Get-Date -Format 'yyyyMMdd-HHmmss'
$evidence = Join-Path (Join-Path $projectRoot $EvidenceRoot) "load-$run"
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
. (Join-Path $PSScriptRoot 'java-env.ps1')
$env:CHAT_LOAD_USER = $User
$env:CHAT_LOAD_PASSWORD = $password
$env:CHAT_LOAD_CONVERSATION = $Conversation
$env:CHAT_LOAD_RUN = $run
$env:CHAT_LOAD_IDLE = "$Idle"
$env:CHAT_LOAD_MESSAGES = "$Messages"
$env:CHAT_LOAD_RATE = "$Rate"
Push-Location (Join-Path $projectRoot 'loadtest')
try {
    & $mavenExe "-Dmaven.repo.local=$mavenRepo" '-B' '-ntp' 'gatling:test' 2>&1 |
        Tee-Object -FilePath (Join-Path $evidence 'gatling.log')
    if ($LASTEXITCODE -ne 0) { throw "Gatling run failed. Evidence: $evidence" }
} finally { Pop-Location }
Get-ChildItem (Join-Path $projectRoot 'loadtest\target\gatling') -Directory |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1 |
    Copy-Item -Destination (Join-Path $evidence 'report') -Recurse -Force
@{
    passed = $true
    idleConnections = $Idle
    messages = $Messages
    ratePerSecond = $Rate
    evidence = $evidence
    note = 'This is a short repeatable smoke run; it is not the 500-connection/100-msg/s/30-minute target.'
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'load-result.json') -Encoding UTF8
Write-Host "Load smoke passed. Evidence: $evidence"
