$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$dbEnvFile = Join-Path $projectRoot '.tools\database.env'
$composeFile = Join-Path $projectRoot 'deploy\compose.yaml'
function Test-ExistingDockerEngine {
    # Capture expected native stderr without PowerShell turning it into a terminating error.
    $probeInfo = [System.Diagnostics.ProcessStartInfo]::new()
    $probeInfo.FileName = (Get-Command docker.exe -ErrorAction Stop).Source
    $probeInfo.Arguments = 'info --format "{{.ServerVersion}}"'
    $probeInfo.UseShellExecute = $false
    $probeInfo.CreateNoWindow = $true
    $probeInfo.RedirectStandardOutput = $true
    $probeInfo.RedirectStandardError = $true
    $probeProcess = [System.Diagnostics.Process]::Start($probeInfo)
    try {
        $probeProcess.StandardOutput.ReadToEnd() | Out-Null
        $probeProcess.StandardError.ReadToEnd() | Out-Null
        $probeProcess.WaitForExit()
        return $probeProcess.ExitCode -eq 0
    } finally { $probeProcess.Dispose() }
}
if (-not (Test-ExistingDockerEngine)) {
    $dockerDesktop = 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
    if (Test-Path -LiteralPath $dockerDesktop) { Start-Process -FilePath $dockerDesktop -WindowStyle Hidden }
    for ($attempt=0; $attempt -lt 40; $attempt++) {
        Start-Sleep -Milliseconds 1000
        if (Test-ExistingDockerEngine) { break }
    }
    if (-not (Test-ExistingDockerEngine)) { throw 'Open Docker Desktop, wait until Engine is running, and retry.' }
}
if (-not (Test-Path -LiteralPath $dbEnvFile)) {
    $existingVolumes = & docker volume ls --filter 'name=^chujian-chat_mysql-data$' --format '{{.Name}}'
    if ($LASTEXITCODE -ne 0) { throw 'Cannot check existing MySQL volumes. Credentials were not generated.' }
    if ($existingVolumes) {
        throw 'Existing project MySQL volume found, but .tools/database.env is missing. Restore its original credentials; do not reset the volume.'
    }
    New-Item -ItemType Directory -Path (Split-Path $dbEnvFile -Parent) -Force | Out-Null
    function New-LocalPassword {
        $bytes = New-Object byte[] 24
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
    }
    @("CHAT_DB_PASSWORD=$(New-LocalPassword)", "CHAT_DB_ROOT_PASSWORD=$(New-LocalPassword)") | Set-Content -LiteralPath $dbEnvFile -Encoding ASCII
}
& docker compose --env-file $dbEnvFile -f $composeFile up -d --wait --wait-timeout 180
if ($LASTEXITCODE -ne 0) { throw 'MySQL startup failed. Inspect docker compose logs.' }
. (Join-Path $PSScriptRoot 'database-env.ps1')
Write-Host 'MySQL ready: 127.0.0.1:3307 / chat_dev. Data is kept in the Docker volume.'
