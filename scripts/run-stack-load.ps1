$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'java-env.ps1')
if (-not $env:CHAT_EVIDENCE_DIR -or -not $env:CHAT_LOAD_PASSWORD) { throw 'Run scripts/verify-round6.ps1.' }
& $mavenExe "-Dmaven.repo.local=$mavenRepo" -o -f (Join-Path $projectRoot 'loadtest/pom.xml') -B -ntp `
    '-Dgatling.simulationClass=com.example.chat.load.ChatStackSimulation' `
    "-Dchat.load.results.directory=$env:CHAT_EVIDENCE_DIR\gatling" gatling:test
if ($LASTEXITCODE -ne 0) { throw 'Gatling failed. Retain this run as failed evidence.' }
