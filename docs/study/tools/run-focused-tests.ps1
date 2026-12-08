param(
    [Parameter(Mandatory=$true)]
    [string]$Tests,
    [switch]$Preview
)

$ErrorActionPreference = 'Stop'
$studyDirectory = Split-Path $PSScriptRoot -Parent
$learningProjectRoot = Split-Path (Split-Path $studyDirectory -Parent) -Parent
$learningTestRoot = Join-Path $learningProjectRoot 'backend\src\test\java'
if (-not (Test-Path -LiteralPath (Join-Path $learningProjectRoot 'backend\pom.xml'))) {
    throw 'Cannot locate the chat-system backend.'
}
$learningSelections = @($Tests.Split(',') | ForEach-Object { $_.Trim() })
if ($learningSelections.Count -lt 1 -or $learningSelections.Count -gt 12) {
    throw 'Choose 1 to 12 exact test classes, separated by commas.'
}
$learningFiles = @(Get-ChildItem -LiteralPath $learningTestRoot -Filter '*Test.java' -Recurse -File)
$learningSelectedFiles = @()
foreach ($learningSelection in $learningSelections) {
    if ($learningSelection -notmatch '^[A-Za-z][A-Za-z0-9]*Test(#[A-Za-z][A-Za-z0-9_]*)?$') {
        throw "Invalid exact test selection: $learningSelection"
    }
    $learningParts = $learningSelection.Split('#')
    $learningMatched = @($learningFiles | Where-Object BaseName -eq $learningParts[0])
    if ($learningMatched.Count -ne 1) { throw "Test class not found or ambiguous: $learningParts[0]" }
    if ($learningParts.Count -eq 2) {
        $learningSource = Get-Content -LiteralPath $learningMatched[0].FullName -Raw
        if ($learningSource -notmatch ('\bvoid\s+' + [regex]::Escape($learningParts[1]) + '\s*\(')) {
            throw "Test method not found: $learningSelection"
        }
    }
    $learningSelectedFiles += $learningMatched[0]
}
if (@($learningSelections | Select-Object -Unique).Count -ne $learningSelections.Count) {
    throw 'Do not repeat an exact test selection.'
}
if ($Preview) {
    [pscustomobject]@{
        mode='PREVIEW_ONLY'; project=$learningProjectRoot
        tests=($learningSelections -join ',')
        sourceFiles=@($learningSelectedFiles | ForEach-Object FullName)
        actions=@('Start project test MySQL 3307 and Redis 6380 using existing scripts',
            'Create a new random chat_verify_ database; retain it for inspection',
            'Run selected Maven tests locally; copy selected reports into study/work/evidence')
        servicesStarted=$false; testsExecuted=$false
    } | ConvertTo-Json -Depth 4
    return
}

$learningRunName = 'java-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$learningEvidence = Join-Path $studyDirectory ("work\evidence\" + $learningRunName)
$learningBuild = Join-Path $learningProjectRoot ("backend\target\study\" + $learningRunName)
New-Item -ItemType Directory -Path $learningEvidence -Force | Out-Null
$learningRecord = [ordered]@{
    startedAt=(Get-Date).ToUniversalTime().ToString('o'); tests=($learningSelections -join ',')
    status='RUNNING'; database=$null; buildDirectory=$learningBuild; exitCode=$null; testCount=0
    failures=0; errors=0; skipped=0; reports=@()
}
$learningPreviousDatasource = $env:SPRING_DATASOURCE_URL
$learningPreviousLocation = Get-Location
$learningFailure = $null
try {
    . (Join-Path $learningProjectRoot 'scripts\java-env.ps1')
    & (Join-Path $learningProjectRoot 'scripts\start-database.ps1')
    & (Join-Path $learningProjectRoot 'scripts\start-redis.ps1')
    . (Join-Path $learningProjectRoot 'scripts\database-env.ps1')
    $learningDatabase = 'chat_verify_' + [Guid]::NewGuid().ToString('N')
    if ($learningDatabase -notmatch '^chat_verify_[a-f0-9]{32}$') { throw 'Invalid verification database.' }
    $learningRecord.database = $learningDatabase
    $learningDockerArgs = @('compose','--env-file',(Join-Path $learningProjectRoot '.tools\database.env'),
        '-f',(Join-Path $learningProjectRoot 'deploy\compose.yaml'),'exec','-T','mysql','sh','-c',
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -h 127.0.0.1 -u root --batch -e "$1"','sh')
    & docker @learningDockerArgs "CREATE DATABASE $learningDatabase CHARACTER SET utf8mb4; GRANT ALL PRIVILEGES ON $learningDatabase.* TO 'chat_app'@'%';"
    if ($LASTEXITCODE -ne 0) { throw 'Cannot create isolated learning test database.' }
    $env:SPRING_DATASOURCE_URL = "jdbc:mysql://127.0.0.1:3307/${learningDatabase}?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true"
    Set-Location (Join-Path $learningProjectRoot 'backend')
    # A unique build directory prevents an old Surefire report from becoming new evidence.
    & $mavenExe "-Dmaven.repo.local=$mavenRepo" ("-Dchat.build.directory=" + $learningBuild) '-B' '-ntp' ("-Dtest=" + ($learningSelections -join ',')) 'test'
    $learningRecord.exitCode = $LASTEXITCODE
    $learningReportRoot = Join-Path $learningBuild 'surefire-reports'
    if (-not (Test-Path -LiteralPath $learningReportRoot)) { throw 'This run produced no Surefire report directory.' }
    foreach ($learningClass in @($learningSelectedFiles | Select-Object -ExpandProperty BaseName -Unique)) {
        $learningXml = @(Get-ChildItem -LiteralPath $learningReportRoot -Filter ("TEST-*." + $learningClass + '.xml') -File)
        if ($learningXml.Count -ne 1) { throw "Missing selected test report: $learningClass" }
        [xml]$learningSuite = Get-Content -LiteralPath $learningXml[0].FullName -Raw
        if ([int]$learningSuite.testsuite.GetAttribute('tests') -lt 1) {
            throw "Selected test class ran zero tests: $learningClass"
        }
        foreach ($learningCounter in @('tests','failures','errors','skipped')) {
            $learningRecordKey = if ($learningCounter -eq 'tests') { 'testCount' } else { $learningCounter }
            $learningRecord[$learningRecordKey] += [int]$learningSuite.testsuite.GetAttribute($learningCounter)
        }
        Copy-Item -LiteralPath $learningXml[0].FullName -Destination $learningEvidence
        Get-ChildItem -LiteralPath $learningReportRoot -Filter ("*." + $learningClass + '.txt') -File |
            Copy-Item -Destination $learningEvidence
        $learningRecord.reports += $learningXml[0].Name
    }
    if ($learningRecord.exitCode -ne 0 -or $learningRecord.testCount -lt 1 -or
        $learningRecord.failures -gt 0 -or $learningRecord.errors -gt 0 -or $learningRecord.skipped -gt 0) {
        throw 'Selected tests did not all pass. Keep the evidence and inspect the failures.'
    }
    $learningRecord.status = 'PASS'
} catch {
    $learningRecord.status = 'FAIL'
    $learningRecord.error = $_.Exception.Message
    $learningFailure = $_
} finally {
    Set-Location $learningPreviousLocation
    $env:SPRING_DATASOURCE_URL = $learningPreviousDatasource
    $learningRecord.finishedAt = (Get-Date).ToUniversalTime().ToString('o')
    $learningRecord | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $learningEvidence 'run.json') -Encoding UTF8
    Write-Output ("Evidence: " + $learningEvidence)
}
if ($learningFailure) { throw $learningFailure }
