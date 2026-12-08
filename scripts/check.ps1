. (Join-Path $PSScriptRoot 'java-env.ps1')
& (Join-Path $PSScriptRoot 'start-database.ps1')
& (Join-Path $PSScriptRoot 'start-redis.ps1')
. (Join-Path $PSScriptRoot 'database-env.ps1')
$verificationDatabase = 'chat_verify_' + [Guid]::NewGuid().ToString('N')
if ($verificationDatabase -notmatch '^chat_verify_[a-f0-9]{32}$') { throw 'Invalid verification database name.' }
$databaseArgs = @('compose','--env-file',(Join-Path $projectRoot '.tools/database.env'),
    '-f',(Join-Path $projectRoot 'deploy/compose.yaml'),'exec','-T','mysql','sh','-c',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -h 127.0.0.1 -u root --batch -e "$1"','sh')
& docker @databaseArgs "CREATE DATABASE $verificationDatabase CHARACTER SET utf8mb4; GRANT ALL PRIVILEGES ON $verificationDatabase.* TO 'chat_app'@'%';"
if ($LASTEXITCODE -ne 0) { throw 'Cannot create a fresh verification database.' }
$verificationUrl = "jdbc:mysql://127.0.0.1:3307/${verificationDatabase}?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true"
$verification = [ordered]@{database=$verificationDatabase; startedAt=(Get-Date).ToUniversalTime().ToString('o');
    status='RUNNING'; freshDatabase=$true; retainedForInspection=$true}
$verificationFile = Join-Path $projectRoot '.tools/last-verification.json'
$verification | ConvertTo-Json | Set-Content -LiteralPath $verificationFile -Encoding UTF8
$previousDatasourceUrl = $env:SPRING_DATASOURCE_URL
$env:SPRING_DATASOURCE_URL = $verificationUrl
Push-Location (Join-Path $projectRoot 'backend')
try {
    & $mavenExe "-Dmaven.repo.local=$mavenRepo" '-B' '-ntp' 'verify'
    if ($LASTEXITCODE -ne 0) {
        $verification.status='FAIL'
        $verification | ConvertTo-Json | Set-Content -LiteralPath $verificationFile -Encoding UTF8
        throw 'Backend checks failed. The isolated database is retained; see .tools/last-verification.json.'
    }
    $verification.status='PASS'
    $verification | ConvertTo-Json | Set-Content -LiteralPath $verificationFile -Encoding UTF8
} finally {
    Pop-Location
    $env:SPRING_DATASOURCE_URL = $previousDatasourceUrl
}
Push-Location (Join-Path $projectRoot 'frontend')
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend type check or build failed.' }
} finally { Pop-Location }
