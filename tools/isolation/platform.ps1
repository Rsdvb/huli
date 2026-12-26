$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot '../../resources/Cage.exe'
# A regular Windows build ships just the helper and the adapter. The runtime
# folder can also contain the verified offline components for a local build.
[void][IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot '../../resources/kite-isolation'))
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Management.dll /reference:System.Security.dll "/out:$target" (Join-Path $PSScriptRoot 'Platform.cs') (Join-Path $PSScriptRoot 'DirectLink.cs')
if ($LASTEXITCODE -ne 0) { throw 'Could not compile the Kite native helper' }
& node (Join-Path $PSScriptRoot '../../node_modules/vite/bin/vite.js') build --config (Join-Path $PSScriptRoot 'vite.ssh.config.mts')
if ($LASTEXITCODE -ne 0) { throw 'Could not bundle the isolated SSH client' }
