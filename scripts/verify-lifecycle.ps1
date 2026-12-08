param([switch]$LeaveRunning)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$passed = $false
try {
    & (Join-Path $PSScriptRoot 'start.ps1')
    $first = Invoke-RestMethod -Uri 'http://127.0.0.1:5173/api/health'
    if ($first.status -ne 'UP') { throw 'First startup health check failed.' }

    & (Join-Path $PSScriptRoot 'stop.ps1')
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        $listeners = Get-NetTCPConnection -State Listen -LocalPort 8080,8081,5173 -ErrorAction SilentlyContinue
        if (-not $listeners) { break }
        Start-Sleep -Milliseconds 500
    }
    if ($listeners) { throw 'Project ports were not released after stop.' }

    & (Join-Path $PSScriptRoot 'start.ps1') -SkipBuild
    $second = Invoke-RestMethod -Uri 'http://127.0.0.1:5173/api/health'
    if ($second.status -ne 'UP') { throw 'Restart health check failed.' }
    $evidenceDir = if ($env:CHAT_EVIDENCE_DIR) {
        [System.IO.Path]::GetFullPath($env:CHAT_EVIDENCE_DIR)
    } else {
        Join-Path $projectRoot 'docs\evidence'
    }
    New-Item -ItemType Directory -Path $evidenceDir -Force | Out-Null
    @{ Passed=$true; CheckedAt=(Get-Date).ToString('o'); FirstStartup=$first.status; PortsReleased=$true; Restart=$second.status; LeftRunning=[bool]$LeaveRunning } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidenceDir 'lifecycle-result.json') -Encoding UTF8
    $passed = $true
    Write-Host 'Start -> health -> stop -> ports released -> restart -> health: PASS'
} finally {
    if (-not $passed -or -not $LeaveRunning) { & (Join-Path $PSScriptRoot 'stop.ps1') }
}
