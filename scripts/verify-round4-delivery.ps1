param(
    [ValidateRange(0, 500)][int]$Idle = 18,
    [ValidateRange(1, 200000)][int]$Messages = 60,
    [ValidateRange(1, 1000)][int]$Rate = 5,
    [ValidateRange(1, 1000)][int]$PollMs = 25,
    [ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$Label = 'baseline'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'java-env.ps1')
$evidence = Join-Path $projectRoot ("docs\evidence\round4-capacity-2026-11-16\" + $Label + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
$previous = @{}
foreach ($key in @('CHAT_EVIDENCE_DIR','CHAT_LOAD_MESSAGES','CHAT_LOAD_RATE','CHAT_LOAD_IDLE','CHAT_LOAD_PHASES','CHAT_OUTBOX_POLL_MS')) {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key)
}
& (Join-Path $PSScriptRoot 'stop.ps1')
if (Get-NetTCPConnection -State Listen -LocalPort 8080,8081,5173 -ErrorAction SilentlyContinue) { throw 'Required ports are occupied by another service.' }
if (-not ('Round4PowerRequest' -as [type])) {
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Round4PowerRequest { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags); }'
}
if ([Round4PowerRequest]::SetThreadExecutionState([uint32]2147483651) -eq 0) { throw 'Temporary wake request failed.' }
try {
    $env:CHAT_EVIDENCE_DIR = $evidence
    $env:CHAT_LOAD_MESSAGES = "$Messages"
    $env:CHAT_LOAD_RATE = "$Rate"
    $env:CHAT_LOAD_IDLE = "$Idle"
    $env:CHAT_LOAD_PHASES = 'true'
    $env:CHAT_OUTBOX_POLL_MS = "$PollMs"
    $ErrorActionPreference = 'Continue'
    & node.exe (Join-Path $projectRoot 'frontend\tests\round3-delivery.mjs') *> (Join-Path $evidence 'verification.log')
    $nodeExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    Get-Content -LiteralPath (Join-Path $evidence 'verification.log') -Tail 25
    if ($nodeExit -ne 0) { throw "Phased delivery check failed. Evidence: $evidence" }
    @{ pollMs=$PollMs; messages=$Messages; rate=$Rate; idle=$Idle; label=$Label
        jarSha256=(Get-FileHash (Join-Path $projectRoot 'backend\target\chat-backend-0.0.1-SNAPSHOT.jar')).Hash } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'configuration.json') -Encoding UTF8
} finally {
    [Round4PowerRequest]::SetThreadExecutionState([uint32]2147483648) | Out-Null
    @{ released=$true; checkedAt=(Get-Date).ToString('o') } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $evidence 'wake-request-released.json') -Encoding UTF8
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key,$previous[$key]) }
}
Write-Host "Phased check finished; ports released. Evidence: $evidence"
Write-Host 'Restore ordinary services with scripts/start.ps1 -SkipBuild.'
