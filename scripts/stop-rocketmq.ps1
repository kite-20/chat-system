$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
& docker compose -f (Join-Path $projectRoot 'deploy\rocketmq-compose.yaml') stop
if ($LASTEXITCODE -ne 0) { throw 'RocketMQ stop failed.' }
Write-Host 'Only project RocketMQ services stopped; MySQL and all volumes retained.'
