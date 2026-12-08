param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$stackProjectRoot = Split-Path $PSScriptRoot -Parent
$stackEnvFile = Join-Path $stackProjectRoot '.tools\stack.env'
& docker info --format '{{.ServerVersion}}' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Open the existing Docker Desktop and retry.' }
if (-not (Test-Path -LiteralPath $stackEnvFile)) {
    $existingStackVolumes = & docker volume ls --filter 'label=com.docker.compose.project=chujian-chat-stack' --format '{{.Name}}'
    if ($LASTEXITCODE -ne 0) { throw 'Cannot check stack volumes.' }
    if ($existingStackVolumes) { throw 'Existing stack data found. Restore .tools/stack.env; credentials were not regenerated.' }
    New-Item -ItemType Directory -Path (Split-Path $stackEnvFile -Parent) -Force | Out-Null
    function New-StackPassword {
        $bytes = New-Object byte[] 24
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
    }
    @("CHAT_STACK_DB_PASSWORD=$(New-StackPassword)", "CHAT_STACK_DB_ROOT_PASSWORD=$(New-StackPassword)") |
        Set-Content -LiteralPath $stackEnvFile -Encoding ASCII
}
. (Join-Path $PSScriptRoot 'stack-env.ps1')
if (-not $SkipBuild) {
    . (Join-Path $PSScriptRoot 'java-env.ps1')
    $artifactDirectory = Join-Path $stackProjectRoot '.tools\stack-artifacts'
    New-Item -ItemType Directory -Path $artifactDirectory -Force | Out-Null
    # A separate Maven build directory avoids locking the running development JAR.
    & $mavenExe "-Dmaven.repo.local=$mavenRepo" -f (Join-Path $stackProjectRoot 'backend/pom.xml') -B -ntp `
        "-Dchat.build.directory=$artifactDirectory\backend" -DskipTests package
    if ($LASTEXITCODE -ne 0) { throw 'Stack backend build failed.' }
    Copy-Item -LiteralPath (Join-Path $artifactDirectory 'backend\chat-backend-0.0.1-SNAPSHOT.jar') `
        -Destination (Join-Path $artifactDirectory 'backend.jar')
    Push-Location (Join-Path $stackProjectRoot 'frontend')
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Stack frontend build failed.' }
    } finally { Pop-Location }
    & docker @stackComposeArgs build
    if ($LASTEXITCODE -ne 0) { throw 'Stack image build failed.' }
}
& docker @stackComposeArgs up -d --no-build --wait --wait-timeout 240
if ($LASTEXITCODE -ne 0) { throw 'Stack startup failed. Inspect: docker compose --env-file .tools/stack.env -f deploy/stack-compose.yaml logs' }
& docker @stackComposeArgs exec -T broker sh mqadmin updateTopic -c ChujianStack -t ChujianStackMessagesV1 -r 1 -w 1 -n namesrv:9876 | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Stack topic initialization failed.' }
Write-Host 'Docker chat: http://127.0.0.1:5180/'
Write-Host 'Independent demo database. Existing development data remains on port 5173.'
Write-Host 'Stop and preserve data: scripts/stop-stack.ps1'
