$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'stack-env.ps1')
$stackEvidence = Join-Path $stackProjectRoot ('docs\evidence\round5-docker-2026-11-16\browser-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $stackEvidence -Force | Out-Null
$previousStackEvidence = $env:CHAT_EVIDENCE_DIR
if (-not ('Round5PowerRequest' -as [type])) {
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Round5PowerRequest { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags); }'
}
if ([Round5PowerRequest]::SetThreadExecutionState([uint32]2147483651) -eq 0) { throw 'Temporary wake request failed.' }
try {
    $env:CHAT_EVIDENCE_DIR = $stackEvidence
    $ErrorActionPreference = 'Continue'
    & node.exe (Join-Path $stackProjectRoot 'frontend\tests\round5-stack.mjs') *> (Join-Path $stackEvidence 'verification.log')
    $verificationExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    Get-Content -LiteralPath (Join-Path $stackEvidence 'verification.log') -Tail 30
    if ($verificationExit -ne 0) { throw "Docker browser verification failed. Evidence: $stackEvidence" }
    Write-Host "Docker verification passed. Evidence: $stackEvidence"
} finally {
    [Round5PowerRequest]::SetThreadExecutionState([uint32]2147483648) | Out-Null
    @{ released=$true; checkedAt=(Get-Date).ToString('o') } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $stackEvidence 'wake-request-released.json') -Encoding UTF8
    $env:CHAT_EVIDENCE_DIR = $previousStackEvidence
}
