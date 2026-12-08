$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$mqCompose = Join-Path $projectRoot 'deploy\rocketmq-compose.yaml'
& docker compose -f $mqCompose up -d
if ($LASTEXITCODE -ne 0) { throw 'RocketMQ startup failed.' }
for ($mqAttempt=0; $mqAttempt -lt 50; $mqAttempt++) {
    $ErrorActionPreference = 'Continue'
    $mqCheck = & docker compose -f $mqCompose exec -T broker sh mqadmin clusterList -n namesrv:9876 2>&1
    $mqCheckExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($mqCheckExit -eq 0 -and ($mqCheck -join ' ') -match 'chujian-broker') {
        & docker compose -f $mqCompose exec -T broker sh mqadmin updateTopic -c ChujianLocal -t ChujianMessagesV1 -r 1 -w 1 -n namesrv:9876 | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'RocketMQ topic initialization failed.' }
        Write-Host 'RocketMQ ready: nameserver 127.0.0.1:9876, broker 127.0.0.1:10911; persistent project volume retained.'
        exit 0
    }
    Start-Sleep -Seconds 1
}
throw 'RocketMQ did not become ready. Inspect docker compose -f deploy/rocketmq-compose.yaml logs.'
