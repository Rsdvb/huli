# Only use the audited Windows components of a pinned Cage Direct release.
# No desktop shell, WebView installer, user data or global installation.
param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference = 'Stop'
$expected = '0AE2CB4742C579B13B5DDE73697CAB8E5523C0D0916715C2C4C903A6EC018218'
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $Archive).Hash -ne $expected) {
    throw 'Unexpected Cage Direct archive. Expected 0.2.9-rc-direct.3 x64.'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$dest = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../resources/kite-isolation'))
[void][IO.Directory]::CreateDirectory($dest)
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Archive).Path)
try {
    foreach ($entry in $zip.Entries) {
        $name = $entry.FullName.Replace('\','/')
        if ($name -eq 'Cage-Direct/LICENSE.txt') { $relative = 'LICENSE.txt' }
        elseif ($name -match '^Cage-Direct/resources/((?:cage|mihomo)\.exe|dependencies\.json|cloud-linux-amd64\.tar(?:\.sha256)?|(?:licenses/|runtime/(?:qemu|openssh|conpty)/).+)$') {
            $relative = $Matches[1]
        } else { continue }
        if ($name.EndsWith('/')) { continue }
        $file = [IO.Path]::GetFullPath((Join-Path $dest $relative))
        if (!$file.StartsWith($dest + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid entry' }
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$file,$true)
    }
} finally { $zip.Dispose() }
foreach ($required in @('cage.exe','runtime/qemu/qemu-system-x86_64.exe','mihomo.exe','LICENSE.txt')) {
    if ((Get-Item -LiteralPath (Join-Path $dest $required)).Length -eq 0) { throw "Missing $required" }
}
(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $dest 'cage.exe')).Hash
& (Join-Path $PSScriptRoot '../isolation/platform.ps1')
