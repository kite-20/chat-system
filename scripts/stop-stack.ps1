. (Join-Path $PSScriptRoot 'stack-env.ps1')
& docker @stackComposeArgs stop --timeout 30
if ($LASTEXITCODE -ne 0) { throw 'Stack stop failed.' }
Write-Host 'Docker chat stopped. Containers, images, credentials and data volumes retained.'
