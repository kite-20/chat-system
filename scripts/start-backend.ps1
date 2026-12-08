param([switch]$SkipBuild, [switch]$EnableOutboxFaults)
. (Join-Path $PSScriptRoot 'java-env.ps1')
& (Join-Path $PSScriptRoot 'start-database.ps1')
& (Join-Path $PSScriptRoot 'start-rocketmq.ps1')
try { & (Join-Path $PSScriptRoot 'start-redis.ps1') }
catch { Write-Warning 'Project Redis unavailable; Java will use local connection fallback and rebuild the index after recovery.' }
. (Join-Path $PSScriptRoot 'database-env.ps1')
$jarPath = Join-Path $projectRoot 'backend\target\chat-backend-0.0.1-SNAPSHOT.jar'
Push-Location (Join-Path $projectRoot 'backend')
try {
    if (-not $SkipBuild) {
        & $mavenExe "-Dmaven.repo.local=$mavenRepo" '-B' '-ntp' '-DskipTests' 'package'
        if ($LASTEXITCODE -ne 0) { throw 'Backend build failed.' }
    }
    if (-not (Test-Path -LiteralPath $jarPath)) { throw 'Build the backend before using -SkipBuild.' }
    Write-Host 'Backend: http://127.0.0.1:8080/api/health | Stop: Ctrl+C'
    $javaArgs = @('-jar', $jarPath)
    if ($EnableOutboxFaults) {
        $javaArgs += '--app.outbox.faults-enabled=true'
        $javaArgs += ('--app.outbox.fault-file=' + (Join-Path $projectRoot '.tools\outbox-fault.json'))
        Write-Host 'Local Outbox fault injection enabled; rules: .tools\outbox-fault.json'
    }
    & $javaExe @javaArgs
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 130) { Write-Host "Java exited with code $LASTEXITCODE" }
} finally { Pop-Location }
