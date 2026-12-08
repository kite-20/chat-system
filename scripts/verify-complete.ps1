param([ValidateSet('Functional','Faults','UI','Smoke','Capacity','Full')][string]$Mode='Functional',
    [ValidateRange(1,60000)][int]$P99TargetMs=500)
$ErrorActionPreference = 'Stop'
$clusterRoot = Split-Path $PSScriptRoot -Parent
$loadNames = @('CHAT_LOAD_CONNECTIONS','CHAT_LOAD_SENDERS','CHAT_LOAD_RECEIVERS',
    'CHAT_LOAD_RECEIVER_USERS','CHAT_LOAD_RATE','CHAT_LOAD_SECONDS','CHAT_LOAD_P99_MS')
$previous = @{}
foreach ($name in $loadNames) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
if ($Mode -eq 'Full') {
    Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class ChatLoadPower {
    [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
}
'@
    [ChatLoadPower]::SetThreadExecutionState([Convert]::ToUInt32('80000001',16)) | Out-Null
}
Push-Location (Join-Path $clusterRoot 'frontend')
try {
    switch ($Mode) {
        Functional { & npm.cmd run test:cluster }
        Faults { & npm.cmd run test:cluster-faults }
        UI { & npm.cmd run test:cluster-ui }
        default {
            $env:CHAT_LOAD_CONNECTIONS = if ($Mode -eq 'Smoke') { '20' } else { '500' }
            $env:CHAT_LOAD_SENDERS = if ($Mode -eq 'Full') { '50' } else { '10' }
            $env:CHAT_LOAD_RECEIVERS = if ($Mode -eq 'Full') { '5' } else { '1' }
            $env:CHAT_LOAD_RECEIVER_USERS = if ($Mode -eq 'Full') { '3' } else { '1' }
            $env:CHAT_LOAD_RATE = '100'
            $env:CHAT_LOAD_SECONDS = switch ($Mode) { Smoke {'30'} Capacity {'60'} Full {'1800'} }
            $env:CHAT_LOAD_P99_MS = "$P99TargetMs"
            & npm.cmd run test:cluster-load
        }
    }
    if ($LASTEXITCODE -ne 0) { throw "Verification failed: $Mode. See docs/evidence/complete." }
} finally {
    Pop-Location
    foreach ($name in $loadNames) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    if ($Mode -eq 'Full') {
        [ChatLoadPower]::SetThreadExecutionState([Convert]::ToUInt32('80000000',16)) | Out-Null
    }
}
