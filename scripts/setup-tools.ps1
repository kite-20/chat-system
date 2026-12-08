$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$toolsDir = Join-Path $projectRoot '.tools'
$downloadsDir = Join-Path $toolsDir 'downloads'
New-Item -ItemType Directory -Path $downloadsDir -Force | Out-Null

function Install-Archive($Name, $Url, $Algorithm, $Checksum, $ExpectedFolder) {
    $expectedPath = Join-Path $toolsDir $ExpectedFolder
    if (Test-Path -LiteralPath $expectedPath) {
        Write-Host "Reusing $expectedPath"
        return
    }
    $archivePath = Join-Path $downloadsDir $Name
    if (-not (Test-Path -LiteralPath $archivePath)) {
        Write-Host "Downloading $Name from official distribution..."
        Invoke-WebRequest -Uri $Url -OutFile $archivePath
    }
    $actualHash = (Get-FileHash -LiteralPath $archivePath -Algorithm $Algorithm).Hash
    if ($actualHash -ne $Checksum.Trim()) { throw "Checksum mismatch for $Name. Remove the archive and retry." }
    Expand-Archive -LiteralPath $archivePath -DestinationPath $toolsDir -Force
    if (-not (Test-Path -LiteralPath $expectedPath)) { throw "Missing expected folder: $expectedPath" }
}

Install-Archive 'OpenJDK21U-jdk_x64_windows_hotspot_21.0.13_9.zip' `
    'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13%2B9/OpenJDK21U-jdk_x64_windows_hotspot_21.0.13_9.zip' `
    'SHA256' 'a4dbaa05fca4bd89d84584e58c459bd732efebb1722af80ab13c6516832004f9' 'jdk-21.0.13+9'

$mavenUrl = 'https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.16/apache-maven-3.9.16-bin.zip'
$mavenHash = (Invoke-WebRequest -Uri "$mavenUrl.sha512").Content
if ($mavenHash -is [byte[]]) { $mavenHash = [Text.Encoding]::UTF8.GetString($mavenHash) }
Install-Archive 'apache-maven-3.9.16-bin.zip' $mavenUrl 'SHA512' ([string]$mavenHash) 'apache-maven-3.9.16'

. (Join-Path $PSScriptRoot 'java-env.ps1')
& $javaExe -version
& $mavenExe -version
if ($LASTEXITCODE -ne 0) { throw 'Tool verification failed.' }
