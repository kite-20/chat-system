param([switch]$SkipBuild)
. (Join-Path $PSScriptRoot 'java-env.ps1')
$frontendDir = Join-Path $projectRoot 'frontend'
$jarPath = Join-Path $projectRoot 'backend\target\chat-backend-0.0.1-SNAPSHOT.jar'
$vitePath = Join-Path $frontendDir 'node_modules\vite\bin\vite.js'
$runDir = Join-Path $projectRoot '.tools\run'
$stateFile = Join-Path $runDir 'processes.json'
foreach ($port in @(8080, 8081, 5173)) {
    if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
        throw "Port $port is in use. Stop the existing service before starting."
    }
}
& (Join-Path $PSScriptRoot 'start-database.ps1')
& (Join-Path $PSScriptRoot 'start-rocketmq.ps1')
try { & (Join-Path $PSScriptRoot 'start-redis.ps1') }
catch { Write-Warning 'Project Redis unavailable; Java will use local connection fallback and rebuild the index after recovery.' }
. (Join-Path $PSScriptRoot 'database-env.ps1')
if (-not $SkipBuild) {
    Push-Location (Join-Path $projectRoot 'backend')
    try {
        & $mavenExe "-Dmaven.repo.local=$mavenRepo" '-B' '-ntp' '-DskipTests' 'package'
        if ($LASTEXITCODE -ne 0) { throw 'Backend build failed.' }
    } finally { Pop-Location }
}
if (-not (Test-Path -LiteralPath $jarPath)) { throw 'Backend JAR is missing. Run without -SkipBuild.' }
if (-not (Test-Path -LiteralPath $vitePath)) {
    Push-Location $frontendDir
    try {
        & npm.cmd ci
        if ($LASTEXITCODE -ne 0) { throw 'Frontend install failed.' }
    } finally { Pop-Location }
}
New-Item -ItemType Directory -Path $runDir -Force | Out-Null
$backendProcess = $null
$frontendProcess = $null
try {
    $backendProcess = Start-Process -FilePath $javaExe -ArgumentList @('-jar', ('"' + $jarPath + '"')) -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runDir 'backend.log') -RedirectStandardError (Join-Path $runDir 'backend-error.log')
    $nodeExe = (Get-Command node.exe -ErrorAction Stop).Source
    $frontendProcess = Start-Process -FilePath $nodeExe -ArgumentList ('"' + $vitePath + '"') -WorkingDirectory $frontendDir -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runDir 'frontend.log') -RedirectStandardError (Join-Path $runDir 'frontend-error.log')
    @(
        @{ Id=$backendProcess.Id; Marker=$jarPath },
        @{ Id=$frontendProcess.Id; Marker=$vitePath }
    ) | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8
    foreach ($url in @('http://127.0.0.1:8080/api/health', 'http://127.0.0.1:5173')) {
        $ready = $false
        for ($attempt = 0; $attempt -lt 40; $attempt++) {
            if ($backendProcess.HasExited -or $frontendProcess.HasExited) { throw "A service exited. Read logs in $runDir" }
            try {
                $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
                if ($response.StatusCode -eq 200) { $ready = $true; break }
            } catch { Start-Sleep -Milliseconds 500 }
        }
        if (-not $ready) { throw "Service did not become ready: $url" }
    }
    if (-not (Get-NetTCPConnection -State Listen -LocalPort 8081 -ErrorAction SilentlyContinue |
            Where-Object OwningProcess -eq $backendProcess.Id)) {
        throw 'Project Netty listener did not become ready on port 8081.'
    }
    Write-Host 'Frontend: http://127.0.0.1:5173'
    Write-Host 'Backend:  http://127.0.0.1:8080/api/health'
    Write-Host 'Netty:    ws://127.0.0.1:8081/ws (frontend /ws proxy)'
    Write-Host 'Stop: powershell -ExecutionPolicy Bypass -File .\scripts\stop.ps1'
    Write-Host "Logs: $runDir"
} catch {
    foreach ($process in @($backendProcess, $frontendProcess)) {
        if ($process -and -not $process.HasExited) { Stop-Process -Id $process.Id -ErrorAction SilentlyContinue }
    }
    throw
}
