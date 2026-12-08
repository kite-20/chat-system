param(
    [ValidateSet('Smoke','Cache','Capacity','Full','Matrix')][string]$Mode = 'Smoke',
    [ValidateSet('round6','round7')][string]$Round = 'round6'
)
$ErrorActionPreference = 'Stop'
$Mode = switch ($Mode.ToLowerInvariant()) { 'smoke' { 'Smoke' }; 'cache' { 'Cache' }; 'capacity' { 'Capacity' }; 'full' { 'Full' }; 'matrix' { 'Matrix' } }
$projectRoot = Split-Path $PSScriptRoot -Parent
$evidenceRoot = if ($Round -eq 'round7') { 'round7-capacity-2026-11-16' } else { 'round6-load-2026-11-16' }
$evidence = Join-Path $projectRoot ('docs\evidence\' + $evidenceRoot + '\' + $Mode.ToLowerInvariant() + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
$savedEvidence = $env:CHAT_EVIDENCE_DIR
$savedMode = $env:CHAT_LOAD_MODE
$savedRounds = $env:CHAT_STACK_ROUNDS
$savedCacheFailure = $env:CHAT_STACK_CACHE_FAILURE
$wakeRequested = $false
$overlayApplied = $false
$runLock = $null
$result = [ordered]@{ round=$Round; mode=$Mode; startedAt=(Get-Date).ToString('o'); passed=$false; status='PREFLIGHT'; evidence=$evidence }
function Invoke-RecordedDocker([string[]]$Arguments, [string]$Log) {
    # Windows PowerShell wraps native stderr as errors, including normal Compose progress.
    $ErrorActionPreference = 'Continue'
    & docker @Arguments *> $Log
    return $LASTEXITCODE
}
try {
    $runLock = [IO.File]::Open((Join-Path $projectRoot '.tools\run\round6.lock'),
        [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    # Fail before creating fixtures or changing services if this session cannot control Docker.
    $dockerExit = Invoke-RecordedDocker -Arguments @('info','--format','{{.ServerVersion}}') -Log (Join-Path $evidence 'docker-preflight.log')
    if ($dockerExit -ne 0) { throw 'Docker access unavailable. Read docker-preflight.log; no workload was started.' }
    . (Join-Path $PSScriptRoot 'stack-env.ps1')
    & (Join-Path $PSScriptRoot 'inspect-stack.ps1') |
        Set-Content -LiteralPath (Join-Path $evidence 'stack-before.json') -Encoding utf8
    if (-not ('Round6PowerRequest' -as [type])) {
        Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Round6PowerRequest { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags); }'
    }
    if ([Round6PowerRequest]::SetThreadExecutionState([uint32]2147483651) -eq 0) { throw 'Temporary wake request failed.' }
    $wakeRequested = $true
    $env:CHAT_EVIDENCE_DIR = $evidence
    $env:CHAT_LOAD_MODE = $Mode
    $env:CHAT_STACK_CACHE_FAILURE = $null
    if ($Mode -in @('Matrix','Cache')) {
        $env:CHAT_STACK_ROUNDS = if ($Mode -eq 'Matrix') { '20' } else { $null }
        if ($Mode -eq 'Cache') { $env:CHAT_STACK_CACHE_FAILURE = '1' }
        $test = Join-Path $projectRoot 'frontend\tests\round5-stack.mjs'
    } else {
        . (Join-Path $PSScriptRoot 'java-env.ps1')
        $env:CHAT_STACK_ROUNDS = $null
        $overlay = Join-Path $projectRoot 'deploy\stack-benchmark.yaml'
        $overlayApplied = $true
        $dockerExit = Invoke-RecordedDocker -Arguments @($stackComposeArgs + @('-f',$overlay,'up','-d','--no-deps','--force-recreate','--wait','--wait-timeout','120','backend')) -Log (Join-Path $evidence 'metrics-start.log')
        if ($dockerExit -ne 0) { throw 'Cannot start measured backend.' }
        & (Join-Path $PSScriptRoot 'inspect-stack.ps1') |
            Set-Content -LiteralPath (Join-Path $evidence 'stack-measured.json') -Encoding utf8
        $test = Join-Path $projectRoot 'frontend\tests\round6-load.mjs'
    }
    $result.status = 'RUNNING'
    $ErrorActionPreference = 'Continue'
    & node.exe $test *> (Join-Path $evidence 'verification.log')
    $nodeExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    Get-Content -LiteralPath (Join-Path $evidence 'verification.log') -Tail 25
    $result.exitCode = $nodeExit
    if ($nodeExit -ne 0) { throw "$Round verification failed. Read result.json and verification.log." }
    $result.passed = $true
    $result.status = 'COMPLETED'
} catch {
    $result.error = $_.Exception.Message
    if ($result.status -eq 'PREFLIGHT') { $result.status = 'BLOCKED' } else { $result.status = 'FAILED' }
    throw
} finally {
    if ($stackComposeArgs) {
        try {
            $null = Invoke-RecordedDocker -Arguments @($stackComposeArgs + @('logs','--no-color','--since',$result.startedAt,'backend')) `
                -Log (Join-Path $evidence 'backend-final.log')
        } catch { $result.diagnosticLogError=$_.Exception.Message }
    }
    # Restore normal metrics settings even when a load or sample-completeness check fails.
    if ($overlayApplied) {
        try {
            $dockerExit = Invoke-RecordedDocker -Arguments @($stackComposeArgs + @('up','-d','--no-deps','--force-recreate','--wait','--wait-timeout','120','backend')) -Log (Join-Path $evidence 'metrics-restore.log')
            $result.normalBackendRestored = $dockerExit -eq 0
            if (-not $result.normalBackendRestored) { throw 'Normal backend restoration failed.' }
        } catch { $result.passed=$false; $result.status='FAILED'; $result.restoreError=$_.Exception.Message }
    }
    $wakeReleased = $false
    if ($wakeRequested) {
        $wakeReleased = [Round6PowerRequest]::SetThreadExecutionState([uint32]2147483648) -ne 0
        if (-not $wakeReleased) { $result.passed=$false; $result.status='FAILED'; $result.wakeReleaseError='Temporary wake request release failed.' }
    }
    @{ requested=$wakeRequested; released=$wakeReleased; checkedAt=(Get-Date).ToString('o') } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'wake-request.json') -Encoding utf8
    $env:CHAT_EVIDENCE_DIR = $savedEvidence
    $env:CHAT_LOAD_MODE = $savedMode
    $env:CHAT_STACK_ROUNDS = $savedRounds
    $env:CHAT_STACK_CACHE_FAILURE = $savedCacheFailure
    $result.finishedAt = (Get-Date).ToString('o')
    $result | ConvertTo-Json -Depth 6 |
        Set-Content -LiteralPath (Join-Path $evidence 'runner-result.json') -Encoding utf8
    if ($runLock) { $runLock.Dispose() }
    Write-Host "Evidence: $evidence"
}
if (-not $result.passed) { throw "$Round failed or restoration incomplete. Read runner-result.json." }
