$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'cluster-env.ps1')
$directory = Join-Path $clusterRoot 'docs/evidence/interview'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$suites = @(Get-ChildItem -LiteralPath (Join-Path $clusterRoot 'backend/target/surefire-reports') -Filter 'TEST-*.xml' |
    ForEach-Object {
        [xml]$report = Get-Content -LiteralPath $_.FullName -Raw
        [pscustomobject][ordered]@{name=$report.testsuite.name; tests=[int]$report.testsuite.tests;
            failures=[int]$report.testsuite.failures; errors=[int]$report.testsuite.errors;
            skipped=[int]$report.testsuite.skipped; seconds=[double]$report.testsuite.time}
    })
$backend = [ordered]@{command='scripts/check.ps1 (Maven verify and frontend production build)';
    tests=($suites | Measure-Object -Property tests -Sum).Sum;
    failures=($suites | Measure-Object -Property failures -Sum).Sum;
    errors=($suites | Measure-Object -Property errors -Sum).Sum;
    skipped=($suites | Measure-Object -Property skipped -Sum).Sum; suites=$suites}
if ($backend.tests -lt 132 -or $backend.failures -or $backend.errors -or $backend.skipped) { throw 'Backend report is not passing.' }
$backend | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $directory 'backend-tests.json') -Encoding UTF8
$verification = Get-Content -LiteralPath (Join-Path $clusterRoot '.tools/last-verification.json') -Raw | ConvertFrom-Json
if ($verification.status -ne 'PASS' -or -not $verification.freshDatabase) { throw 'Require a passing isolated verification run.' }
[ordered]@{status='PASS'; checkedAt=(Get-Date).ToUniversalTime().ToString('o'); command='scripts/check.ps1';
    tests=$backend.tests; failures=$backend.failures; errors=$backend.errors; skipped=$backend.skipped;
    freshDatabase=$true; details='backend-tests.json'; historicalInterruptedAttempt='backend-disk-interrupted.json'} |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $directory 'backend-latest-attempt.json') -Encoding UTF8
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Get-ApplicationDigests([string]$Path) {
    $archive = [IO.Compression.ZipFile]::OpenRead($Path)
    $digests = @{}
    try {
        foreach ($entry in $archive.Entries) {
            if (-not $entry.FullName.StartsWith('BOOT-INF/classes/') -or $entry.FullName.EndsWith('/')) { continue }
            $stream = $entry.Open()
            $hash = [Security.Cryptography.SHA256]::Create()
            try { $digests[$entry.FullName] = ([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-','').ToLowerInvariant() }
            finally { $hash.Dispose(); $stream.Dispose() }
        }
    } finally { $archive.Dispose() }
    return $digests
}
$testedJar = Join-Path $clusterRoot 'backend/target/chat-backend-0.0.1-SNAPSHOT.jar'
$tested = Get-ApplicationDigests $testedJar
$running = foreach ($service in @('gateway-a','gateway-b')) {
    $containerId = (& docker @clusterArgs ps -q $service).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $containerId) { throw "Missing service: $service" }
    $jar = Join-Path $clusterRoot ".tools/$service-verified.jar"
    & docker cp "${containerId}:/app/backend.jar" $jar
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect deployed application.' }
    $deployed = Get-ApplicationDigests $jar
    $different = @($tested.Keys | Where-Object { $tested[$_] -ne $deployed[$_] })
    if ($different.Count -or $tested.Count -ne $deployed.Count) {
        throw "Tested/deployed classes or resources differ on ${service}: $($different -join ',')"
    }
    [ordered]@{service=$service; jarSha256=(Get-FileHash -LiteralPath $jar -Algorithm SHA256).Hash.ToLowerInvariant();
        applicationEntries=$deployed.Count; testedApplicationEntriesIdentical=$true}
}
[ordered]@{checkedAt=(Get-Date).ToUniversalTime().ToString('o'); backendTests=$backend.tests;
    testedApplicationEntries=$tested.Count; running=@($running);
    scope='Windows Maven verify JAR application classes/resources compared byte-for-byte with Linux-built runtime JARs; package metadata may differ.'} |
    ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $directory 'release-identity.json') -Encoding UTF8
Write-Host "Recorded $($backend.tests) passing backend tests and $($tested.Count) identical tested/deployed application entries."
