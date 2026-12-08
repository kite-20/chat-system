. (Join-Path $PSScriptRoot 'stack-env.ps1')
# Never print the resolved Compose configuration: it contains database credentials.
$stackConfigurationText = & docker @stackComposeArgs config --format json
if ($LASTEXITCODE -ne 0) { throw 'Cannot parse stack configuration.' }
$stackConfiguration = $stackConfigurationText | ConvertFrom-Json
$stackServices = foreach ($property in $stackConfiguration.services.PSObject.Properties) {
    $service = $property.Value
    $containerId = & docker @stackComposeArgs ps -a -q $property.Name
    $containerState = $null
    if ($containerId) {
        $containerText = & docker inspect $containerId
        if ($LASTEXITCODE -ne 0) { throw "Cannot inspect $($property.Name)" }
        $container = @($containerText | ConvertFrom-Json)[0]
        $containerState = [ordered]@{
            id=$container.Id
            state=$container.State.Status
            health=$container.State.Health.Status
            oomKilled=$container.State.OOMKilled
            imageId=$container.Image
            memoryLimitBytes=$container.HostConfig.Memory
            nanoCpus=$container.HostConfig.NanoCpus
            user=$container.Config.User
            readOnly=$container.HostConfig.ReadonlyRootfs
            mounts=@($container.Mounts | Where-Object Type -eq 'volume' | ForEach-Object { $_.Name })
        }
    }
    [ordered]@{
        service=$property.Name
        image=$service.image
        configuredCpuLimit=$service.cpus
        configuredMemoryLimit=$service.mem_limit
        publishedPorts=@($service.ports | Where-Object { $_ } | ForEach-Object { "$($_.host_ip):$($_.published)->$($_.target)" })
        container=$containerState
    }
}
[ordered]@{
    checkedAt=(Get-Date).ToString('o')
    project=$stackConfiguration.name
    services=@($stackServices)
    entry='http://127.0.0.1:5180/'
    independentDataVolumes=$true
    benchmark=$false
} | ConvertTo-Json -Depth 8
