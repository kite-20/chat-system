$ErrorActionPreference = 'Stop'
$stackProjectRoot = Split-Path $PSScriptRoot -Parent
$stackEnvFile = Join-Path $stackProjectRoot '.tools\stack.env'
$stackComposeFile = Join-Path $stackProjectRoot 'deploy\stack-compose.yaml'
if (-not (Test-Path -LiteralPath $stackEnvFile)) { throw 'Run scripts/start-stack.ps1 first.' }
$stackComposeArgs = @('compose', '--env-file', $stackEnvFile, '-f', $stackComposeFile)
