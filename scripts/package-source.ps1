param([string]$Destination)
$ErrorActionPreference = 'Stop'
$sourceRoot = [IO.Path]::GetFullPath((Split-Path $PSScriptRoot -Parent))
if (-not $Destination) {
    $Destination = Join-Path (Split-Path $sourceRoot -Parent) 'chat-system-complete.zip'
}
$archivePath = [IO.Path]::GetFullPath($Destination)
if ($archivePath.StartsWith($sourceRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose an archive path outside the source directory.'
}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$excludedDirectories = @('.tools', '.git', '.idea', 'node_modules', 'target', 'dist', 'test-results', '.qa')
$sourcePrefix = $sourceRoot + [IO.Path]::DirectorySeparatorChar
$files = Get-ChildItem -LiteralPath $sourceRoot -File -Recurse -Force |
    Where-Object {
        $relative = $_.FullName.Substring($sourcePrefix.Length)
        $parts = $relative.Split([IO.Path]::DirectorySeparatorChar)
        $excluded = @($parts | Where-Object { $_ -in $excludedDirectories }).Count -gt 0
        -not $excluded -and $_.Extension -notin @('.log', '.env', '.zip', '.pem', '.key') -and $_.Name -notlike '.env*'
    }
$stream = [IO.File]::Open($archivePath, [IO.FileMode]::Create)
try {
    $archive = New-Object IO.Compression.ZipArchive($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in ($files | Sort-Object FullName)) {
            $name = 'chat-system/' + $file.FullName.Substring($sourcePrefix.Length).Replace('\', '/')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, $file.FullName, $name, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
Write-Host "Source archive: $archivePath"
Write-Host "Files: $($files.Count)"
Get-FileHash -LiteralPath $archivePath -Algorithm SHA256
