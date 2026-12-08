param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$clusterRoot = Split-Path $PSScriptRoot -Parent
$clusterEnv = Join-Path $clusterRoot '.tools\cluster.env'
& docker info --format '{{.ServerVersion}}' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Open Docker Desktop and retry.' }
if (-not (Test-Path -LiteralPath $clusterEnv)) {
    $volumes = & docker volume ls --filter 'label=com.docker.compose.project=chujian-chat-complete' --format '{{.Name}}'
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect existing data volumes.' }
    if ($volumes) { throw 'Existing cluster data found. Restore .tools/cluster.env; passwords were not regenerated.' }
    New-Item -ItemType Directory -Path (Split-Path $clusterEnv -Parent) -Force | Out-Null
    function New-ClusterPassword {
        $bytes = New-Object byte[] 24
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
    }
    @("CHAT_CLUSTER_DB_PASSWORD=$(New-ClusterPassword)", "CHAT_CLUSTER_DB_ROOT_PASSWORD=$(New-ClusterPassword)") |
        Set-Content -LiteralPath $clusterEnv -Encoding ASCII
}
& node (Join-Path $PSScriptRoot 'init-local.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Local operations credential initialization failed.' }
. (Join-Path $PSScriptRoot 'cluster-env.ps1')
if (-not $SkipBuild) {
    . (Join-Path $PSScriptRoot 'java-env.ps1')
    $artifactDirectory = Join-Path $clusterRoot '.tools\stack-artifacts'
    New-Item -ItemType Directory -Path $artifactDirectory -Force | Out-Null
    & $mavenExe "-Dmaven.repo.local=$mavenRepo" -f (Join-Path $clusterRoot 'backend/pom.xml') -B -ntp `
        "-Dchat.build.directory=$artifactDirectory\backend" -DskipTests package
    if ($LASTEXITCODE -ne 0) { throw 'Backend build failed.' }
    Copy-Item -LiteralPath (Join-Path $artifactDirectory 'backend\chat-backend-0.0.1-SNAPSHOT.jar') `
        -Destination (Join-Path $artifactDirectory 'backend.jar')
    Push-Location (Join-Path $clusterRoot 'frontend')
    try {
        if (-not (Test-Path -LiteralPath node_modules)) {
            & npm.cmd ci --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw 'Frontend installation failed.' }
        }
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    } finally { Pop-Location }
    & docker @clusterArgs build
    if ($LASTEXITCODE -ne 0) { throw 'Docker image build failed.' }
}
& docker @clusterArgs up -d --no-build --wait --wait-timeout 300
if ($LASTEXITCODE -ne 0) { throw 'Cluster startup failed. Inspect docker compose logs.' }
& docker @clusterArgs exec -T broker sh mqadmin updateTopic -c ChujianComplete -t ChujianCompleteMessagesV1 -r 4 -w 4 -n namesrv:9876 | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Topic initialization failed.' }
Write-Host 'Chat: http://127.0.0.1:5190/'
Write-Host 'Gateway A: HTTP 8180 / WebSocket 8181; Gateway B: HTTP 8280 / WebSocket 8281.'
Write-Host 'Stop while keeping data: scripts/stop-cluster.ps1'
