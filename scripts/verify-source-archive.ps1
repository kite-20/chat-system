param([string]$ArchivePath)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Split-Path $PSScriptRoot -Parent))
if (-not $ArchivePath) { $ArchivePath = Join-Path (Split-Path $root -Parent) 'chat-system-complete.zip' }
$ArchivePath = [IO.Path]::GetFullPath($ArchivePath)
$prefix = $root + [IO.Path]::DirectorySeparatorChar
$excluded = @('.tools','.git','.idea','node_modules','target','dist','test-results','.qa')
$files = @(Get-ChildItem -LiteralPath $root -File -Force -Recurse | Where-Object {
    $relative = $_.FullName.Substring($prefix.Length)
    $parts = $relative.Split([IO.Path]::DirectorySeparatorChar)
    -not @($parts | Where-Object { $_ -in $excluded }).Count -and
    $_.Extension -notin @('.log','.env','.zip','.pem','.key') -and $_.Name -notlike '.env*'
})
$localSecrets = @()
foreach ($environmentFile in @('.tools/cluster.env','.tools/database.env')) {
    $localEnv = Join-Path $root $environmentFile
    if (Test-Path -LiteralPath $localEnv) {
        foreach ($line in Get-Content -LiteralPath $localEnv) {
            if ($line -match '^CHAT_(?:CLUSTER_)?(?:DB_PASSWORD|DB_ROOT_PASSWORD|OPS_TOKEN)=(.+)$') {
                if ($Matches[1].Length -ge 16) { $localSecrets += $Matches[1] }
            }
        }
    }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($ArchivePath)
$manifest = @()
try {
    if ($archive.Entries.Count -ne $files.Count) { throw 'Archive/source file count differs.' }
    foreach ($file in $files) {
        $relative = $file.FullName.Substring($prefix.Length).Replace('\','/')
        $entry = $archive.GetEntry('chat-system/' + $relative)
        if (-not $entry -or $entry.Length -ne $file.Length) { throw "Archive entry missing or size differs: $relative" }
        $stream = $entry.Open()
        $memory = New-Object IO.MemoryStream
        try { $stream.CopyTo($memory); $bytes = $memory.ToArray() }
        finally { $stream.Dispose(); $memory.Dispose() }
        $hash = [Security.Cryptography.SHA256]::Create()
        try { $digest = ([BitConverter]::ToString($hash.ComputeHash($bytes))).Replace('-','').ToLowerInvariant() }
        finally { $hash.Dispose() }
        if ($digest -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()) {
            throw "Archive/source content differs: $relative"
        }
        $text = [Text.Encoding]::UTF8.GetString($bytes)
        if (@($localSecrets | Where-Object { $text.Contains($_) }).Count) { throw "Local credential found in archive entry: $relative" }
        if ($text -match '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----') { throw "Private key found in archive entry: $relative" }
        $manifest += [pscustomobject]@{path=$relative; bytes=$file.Length; sha256=$digest}
    }
} finally { $archive.Dispose() }
$base = Join-Path (Split-Path $ArchivePath -Parent) ([IO.Path]::GetFileNameWithoutExtension($ArchivePath))
$manifest | Sort-Object path | ConvertTo-Json -Depth 4 |
    Set-Content -LiteralPath ($base + '.manifest.json') -Encoding UTF8
$report = [ordered]@{status='PASS'; checkedAt=(Get-Date).ToUniversalTime().ToString('o');
    verifiedFiles=$files.Count; archiveSha256=(Get-FileHash -LiteralPath $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant();
    archiveMatchesCurrentSource=$true; checkedAgainstCurrentLocalCredentials=$localSecrets.Count;
    localCredentialsFound=$false; ideFilesAndDependenciesExcluded=$true;
    boundary='Checks excluded paths, byte identity, currently configured cluster/development database credentials and private-key markers; not a comprehensive security audit.'}
$report | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath ($base + '.verification.json') -Encoding UTF8
$report | ConvertTo-Json
