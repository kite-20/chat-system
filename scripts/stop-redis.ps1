$redisCompose = Join-Path (Split-Path $PSScriptRoot -Parent) 'deploy\redis-compose.yaml'
& docker compose -f $redisCompose stop
if ($LASTEXITCODE -ne 0) { throw 'Project Redis stop failed.' }
