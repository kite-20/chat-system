param([ValidateSet('Quick','Extended')][string]$Profile = 'Quick',
    [ValidateRange(1,60000)][int]$P99TargetMs = 500)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$connections = if ($Profile -eq 'Quick') { 100 } else { 500 }
$seconds = if ($Profile -eq 'Quick') { 30 } else { 60 }
$cases = @(
    @{Name='idle-heavy'; Senders=10; Receivers=1; Users=1},
    @{Name='group-fanout'; Senders=10; Receivers=3; Users=3},
    @{Name='active-devices'; Senders=50; Receivers=5; Users=3}
)
$names = @('CHAT_LOAD_CONNECTIONS','CHAT_LOAD_SENDERS','CHAT_LOAD_RECEIVERS',
    'CHAT_LOAD_RECEIVER_USERS','CHAT_LOAD_RATE','CHAT_LOAD_SECONDS','CHAT_LOAD_P99_MS')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
Push-Location (Join-Path $root 'frontend')
try {
    $failed = @()
    foreach ($case in $cases) {
        Write-Host "Running $($case.Name): $connections connections, $($case.Senders) senders, $($case.Receivers) receivers, 100 msg/s, ${seconds}s"
        $env:CHAT_LOAD_CONNECTIONS = "$connections"
        $env:CHAT_LOAD_SENDERS = "$($case.Senders)"
        $env:CHAT_LOAD_RECEIVERS = "$($case.Receivers)"
        $env:CHAT_LOAD_RECEIVER_USERS = "$($case.Users)"
        $env:CHAT_LOAD_RATE = '100'
        $env:CHAT_LOAD_SECONDS = "$seconds"
        $env:CHAT_LOAD_P99_MS = "$P99TargetMs"
        & node tests/cluster-load.mjs
        if ($LASTEXITCODE -ne 0) { $failed += $case.Name }
    }
    if ($failed.Count) { throw "Load cases failed: $($failed -join ', '). All case reports were retained." }
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    Pop-Location
}
