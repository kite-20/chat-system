$ErrorActionPreference = 'Stop'
$clusterRoot = Split-Path $PSScriptRoot -Parent
$clusterEnv = Join-Path $clusterRoot '.tools\cluster.env'
if (-not (Test-Path -LiteralPath $clusterEnv)) { throw 'Run scripts/start-cluster.ps1 first.' }
$clusterArgs = @('compose', '--env-file', $clusterEnv, '-f', (Join-Path $clusterRoot 'deploy\cluster-compose.yaml'))
