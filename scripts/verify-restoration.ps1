param(
    [ValidateSet('2','3','4a','4b','5','6a','6b','6c','7b','7c')]
    [string[]]$Stages = @('2','3','4a','4b','5','6a','6b','6c','7b','7c'),
    [string]$EvidenceRoot = 'docs\evidence\restore-2026-11-16'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'java-env.ps1')
. (Join-Path $PSScriptRoot 'database-env.ps1')
if (Get-NetTCPConnection -State Listen -LocalPort 8080,8081,5173 -ErrorAction SilentlyContinue) {
    throw 'Stop project Java/frontend services before browser verification. Database, MQ and Redis must remain running.'
}
$runId = Get-Date -Format 'yyyyMMdd-HHmmss'
$runDirectory = Join-Path (Join-Path $projectRoot $EvidenceRoot) $runId
New-Item -ItemType Directory -Path $runDirectory -Force | Out-Null
$previousEvidenceDirectory = $env:CHAT_EVIDENCE_DIR
$env:CHAT_EVIDENCE_DIR = $runDirectory
$matrix = [ordered]@{
    startedAt = (Get-Date).ToString('o')
    javaExecutable = $javaExe
    complete = $false
    passed = $false
    groups = @()
}
function Save-Matrix {
    $matrix | ConvertTo-Json -Depth 8 |
        Set-Content -LiteralPath (Join-Path $runDirectory 'matrix.json') -Encoding UTF8
}
try {
    Save-Matrix
    foreach ($stage in $Stages) {
        $entry = [ordered]@{
            stage = $stage
            startedAt = (Get-Date).ToString('o')
            status = 'RUNNING'
            passed = $false
            log = "stage$stage.log"
        }
        $matrix.groups += $entry
        Save-Matrix
        Write-Host "Verifying stage $stage..."
        $ErrorActionPreference = 'Continue'
        & node.exe (Join-Path $projectRoot "frontend\tests\stage$stage.mjs") *> (Join-Path $runDirectory $entry.log)
        $stageExitCode = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
        $resultPath = Join-Path $runDirectory "stage$stage-result.json"
        $resultPassed = $false
        if (Test-Path -LiteralPath $resultPath) {
            $resultPassed = (Get-Content -LiteralPath $resultPath -Raw -Encoding UTF8 | ConvertFrom-Json).passed -eq $true
        }
        $entry.finishedAt = (Get-Date).ToString('o')
        $entry.exitCode = $stageExitCode
        $entry.passed = $stageExitCode -eq 0 -and $resultPassed
        $entry.status = if ($entry.passed) { 'PASSED' } else { 'FAILED' }
        Save-Matrix
        Get-Content -LiteralPath (Join-Path $runDirectory $entry.log) -Tail 12
        if (-not $entry.passed) { throw "Stage $stage failed. Evidence retained in $runDirectory" }
    }
    $matrix.complete = $true
    $matrix.passed = $true
    Write-Host "All selected browser checks passed. Evidence: $runDirectory"
} catch {
    $matrix.runnerError = $_.Exception.Message
    if ($entry -and $entry.status -eq 'RUNNING') { $entry.status = 'ERROR' }
    throw
} finally {
    $matrix.finishedAt = (Get-Date).ToString('o')
    Save-Matrix
    $env:CHAT_EVIDENCE_DIR = $previousEvidenceDirectory
}
