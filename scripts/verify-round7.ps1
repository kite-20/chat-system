param([ValidateSet('Smoke','Cache','Capacity','Full','Matrix')][string]$Mode = 'Smoke')
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'verify-round6.ps1') -Mode $Mode -Round round7
