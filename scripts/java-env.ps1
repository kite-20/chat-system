$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$javaCandidates = @()
if ($env:CHAT_JAVA_EXE) { $javaCandidates += $env:CHAT_JAVA_EXE }
if ($env:JAVA_HOME) { $javaCandidates += Join-Path $env:JAVA_HOME 'bin\java.exe' }
$javaCandidates += Join-Path $projectRoot '.tools\jdk-21.0.13+9\bin\java.exe'
$installedJava = Get-Command java.exe -ErrorAction SilentlyContinue
if ($installedJava) { $javaCandidates += $installedJava.Source }
$javaExe = $javaCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $javaExe) { throw 'JDK 21 not found. Set JAVA_HOME or run scripts/setup-tools.ps1.' }
$javaRelease = Join-Path (Split-Path (Split-Path $javaExe -Parent) -Parent) 'release'
if (-not (Test-Path -LiteralPath $javaRelease) -or
    -not ((Get-Content -LiteralPath $javaRelease) -match '^JAVA_VERSION="21(\.|")')) {
    throw "Expected JDK 21. Check JAVA_HOME or CHAT_JAVA_EXE: $javaExe"
}
$env:JAVA_HOME = Split-Path (Split-Path $javaExe -Parent) -Parent
$env:CHAT_JAVA_EXE = $javaExe
$mavenCandidates = @()
if ($env:CHAT_MAVEN_EXE) { $mavenCandidates += $env:CHAT_MAVEN_EXE }
$mavenCandidates += Join-Path $projectRoot '.tools\apache-maven-3.9.16\bin\mvn.cmd'
$installedMaven = Get-Command mvn.cmd -ErrorAction SilentlyContinue
if ($installedMaven) { $mavenCandidates += $installedMaven.Source }
$wrapperRoot = Join-Path $env:USERPROFILE '.m2\wrapper\dists\apache-maven-3.9.16-bin'
if (Test-Path -LiteralPath $wrapperRoot) {
    $mavenCandidates += Get-ChildItem -LiteralPath $wrapperRoot -Filter mvn.cmd -Recurse -File |
        Select-Object -ExpandProperty FullName
}
$mavenExe = $mavenCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $mavenExe) { throw 'Maven not found. Set CHAT_MAVEN_EXE or run scripts/setup-tools.ps1.' }
$mavenRepo = if ($env:CHAT_MAVEN_REPO) { $env:CHAT_MAVEN_REPO } else { Join-Path $env:USERPROFILE '.m2\repository' }
if (Test-Path -LiteralPath (Join-Path $projectRoot '.tools\database.env')) {
    . (Join-Path $PSScriptRoot 'database-env.ps1')
}
