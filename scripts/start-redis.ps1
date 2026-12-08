$ErrorActionPreference = 'Stop'
$redisCompose = Join-Path (Split-Path $PSScriptRoot -Parent) 'deploy\redis-compose.yaml'
& docker compose -f $redisCompose up -d
if ($LASTEXITCODE -ne 0) { throw 'Project Redis startup failed.' }
for ($redisAttempt=0; $redisAttempt -lt 20; $redisAttempt++) {
    $ErrorActionPreference = 'Continue'
    $redisPing = & docker compose -f $redisCompose exec -T redis redis-cli ping 2>&1
    $redisExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($redisExit -eq 0 -and ($redisPing -join '') -match 'PONG') {
        Write-Host 'Project Redis ready: 127.0.0.1:6380; rebuildable connection index, persistence disabled.'
        exit 0
    }
    Start-Sleep -Milliseconds 500
}
throw 'Project Redis did not become ready.'
