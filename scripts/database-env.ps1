$projectRoot = Split-Path $PSScriptRoot -Parent
$dbEnvFile = Join-Path $projectRoot '.tools\database.env'
if (-not (Test-Path -LiteralPath $dbEnvFile)) { throw 'Run scripts\start-database.ps1 first.' }
foreach ($line in Get-Content -LiteralPath $dbEnvFile) {
    if ($line -match '^([A-Z_]+)=(.+)$') { [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process') }
}
$env:SPRING_PROFILES_ACTIVE = 'local'
