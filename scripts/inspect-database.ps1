$ErrorActionPreference = 'Stop'
# Pass SQL using a Node argument array for Windows PowerShell 5 compatibility.
& node.exe (Join-Path $PSScriptRoot 'inspect-database.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Database inspection failed. Start MySQL first.' }
