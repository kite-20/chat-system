. (Join-Path $PSScriptRoot 'cluster-env.ps1')
& docker @clusterArgs stop
if ($LASTEXITCODE -ne 0) { throw 'Cluster stop failed.' }
Write-Host 'Cluster stopped. Database and MQ volumes are retained.'
