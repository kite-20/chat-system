$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
& docker compose --env-file (Join-Path $projectRoot '.tools\database.env') -f (Join-Path $projectRoot 'deploy\compose.yaml') stop
if ($LASTEXITCODE -ne 0) { throw 'MySQL stop failed.' }
Write-Host 'MySQL stopped. Accounts and data volume are preserved.'
