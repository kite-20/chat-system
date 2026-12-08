$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$stateFile = Join-Path $projectRoot '.tools\run\processes.json'
if (-not (Test-Path -LiteralPath $stateFile)) { Write-Host 'No managed services found.'; exit 0 }
$records = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
foreach ($record in $records) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($record.Id)"
    if ($process) {
        if (-not $process.CommandLine -or -not $process.CommandLine.Contains([string]$record.Marker)) {
            throw "Process $($record.Id) no longer matches this project. It was left running."
        }
        Stop-Process -Id $record.Id
        Write-Host "Stopped project process $($record.Id)"
    }
}
Remove-Item -LiteralPath $stateFile
Write-Host 'Project services stopped. Run scripts\start.ps1 to restart.'
