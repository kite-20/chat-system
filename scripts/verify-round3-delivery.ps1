param(
    [ValidateRange(0, 500)][int]$Idle = 18,
    [ValidateRange(1, 200000)][int]$Messages = 60,
    [ValidateRange(1, 1000)][int]$Rate = 5
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'java-env.ps1')
$run = Get-Date -Format 'yyyyMMdd-HHmmss'
$evidence = Join-Path $projectRoot "docs\evidence\round3-delivery-2026-11-16\browser-load-$run"
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
$previous = @{}
foreach ($key in @('CHAT_EVIDENCE_DIR', 'CHAT_LOAD_MESSAGES', 'CHAT_LOAD_RATE', 'CHAT_LOAD_IDLE')) {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key)
}
& (Join-Path $PSScriptRoot 'stop.ps1')
if (Get-NetTCPConnection -State Listen -LocalPort 8080,8081,5173 -ErrorAction SilentlyContinue) {
    throw 'A different service owns a required port. Evidence retained; no foreign process was stopped.'
}
if (-not ('Round3PowerRequest' -as [type])) {
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Round3PowerRequest { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags); }'
}
$wake = [Round3PowerRequest]::SetThreadExecutionState([uint32]2147483651)
if ($wake -eq 0) { throw 'Cannot request temporary wakefulness for the verification.' }
try {
    $env:CHAT_EVIDENCE_DIR = $evidence
    $env:CHAT_LOAD_MESSAGES = "$Messages"
    $env:CHAT_LOAD_RATE = "$Rate"
    $env:CHAT_LOAD_IDLE = "$Idle"
    & node.exe (Join-Path $projectRoot 'frontend\tests\round3-delivery.mjs') 2>&1 |
        Tee-Object -FilePath (Join-Path $evidence 'verification.log')
    if ($LASTEXITCODE -ne 0) { throw "Browser/Gatling ACK verification failed. Evidence: $evidence" }
} finally {
    [Round3PowerRequest]::SetThreadExecutionState([uint32]2147483648) | Out-Null
    @{ released = $true; checkedAt = (Get-Date).ToString('o') } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $evidence 'wake-request-released.json') -Encoding UTF8
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key]) }
    & (Join-Path $PSScriptRoot 'start.ps1') -SkipBuild
}
Write-Host "Complete chain verified. Results: $evidence"
