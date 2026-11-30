# Builds Kite's review demo computer from this checkout's HEAD: the daemon's bundle and the fake
# agent in one tarball, with the units, the admin command and the install script, for
# tools/huli/demo/install-demo.sh on oracle-relay (tools/huli/README.md, Review demo computer).
# Windows PowerShell 5.1 or later.
#
#   powershell -File tools\huli\demo\build-demo.ps1           build into out\demo-deploy only
#   powershell -File tools\huli\demo\build-demo.ps1 -Deploy   build, upload, install
#
# It builds in a copy of HEAD (git archive) with the checkout's node_modules, so the rebrand never
# touches the working tree; uncommitted changes are not built. -Deploy needs `ssh oracle-relay` to
# work (Tailscale) with passwordless sudo there, and Huli Cloud installed.

param(
  [switch]$Deploy,
  [string]$Server = 'oracle-relay'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$git = 'git'
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { $git = 'C:\Program Files\Git\cmd\git.exe' }
# Windows' own bsdtar, which takes drive letters; a GNU tar first in PATH reads C: as a host.
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
if (-not (Test-Path $tar)) { $tar = 'tar' }

function Invoke-Checked([string]$what, [scriptblock]$block) {
  & $block
  if ($LASTEXITCODE -ne 0) { throw "$what failed ($LASTEXITCODE)" }
}

$commit = (& $git -C $root rev-parse --short HEAD).Trim()
if ((& $git -C $root status --porcelain).Length -gt 0) {
  Write-Warning "The working tree has uncommitted changes; building $commit as committed."
}
if (-not (Test-Path (Join-Path $root 'node_modules'))) {
  throw 'Run `npx -y pnpm@10.11.1 install` in the checkout first.'
}

$out = Join-Path $root 'out\demo-deploy'
$work = Join-Path ([IO.Path]::GetTempPath()) "kite-demo-$commit-$(Get-Random)"
New-Item -ItemType Directory -Force $out | Out-Null
Get-ChildItem $out | Remove-Item -Recurse -Force
New-Item -ItemType Directory $work | Out-Null
try {
  Write-Host "Building $commit in $work"
  Invoke-Checked 'git archive' { & $git -C $root archive -o (Join-Path $work 'src.tar') HEAD }
  Invoke-Checked 'tar' { & $tar -xf (Join-Path $work 'src.tar') -C $work }
  Remove-Item (Join-Path $work 'src.tar')
  New-Item -ItemType Junction -Path (Join-Path $work 'node_modules') -Target (Join-Path $root 'node_modules') | Out-Null
  Push-Location $work
  try {
    $env:VITE_CONFIG_NATIVE_IGNORE_WARNING = 'true'
    # What reviewers see says Kite; the update channel's path stays out, as the demo never updates.
    Invoke-Checked 'rebrand' { node tools/huli/rebrand.mjs --no-update-path }
    Invoke-Checked 'daemon build' { npx.cmd vite build -c vite.daemon.config.mts }
    $stage = Join-Path $work 'out\kite-demo'
    New-Item -ItemType Directory -Force (Join-Path $stage 'deploy') | Out-Null
    Copy-Item -Recurse (Join-Path $work 'out\daemon') (Join-Path $stage 'daemon')
    Invoke-Checked 'fake agent bundle' { node tools/huli/ios/sim/bundle-fake-agent.mjs (Join-Path $stage 'fake-agent') }
    foreach ($file in 'kite-demo', 'kite-demo.service', 'kite-demo-reset.service', 'kite-demo-reset.timer', 'hosts') {
      # The server's shell and systemd read LF line endings only.
      $text = [IO.File]::ReadAllText((Join-Path $work "tools\huli\demo\$file")) -replace "`r`n", "`n"
      [IO.File]::WriteAllText((Join-Path $stage "deploy\$file"), $text)
    }
    [IO.File]::WriteAllText((Join-Path $stage 'deploy\commit'), "$commit`n")
    Invoke-Checked 'tarball' { & $tar -czf (Join-Path $out 'kite-demo.tar.gz') -C $stage . }
  } finally {
    Pop-Location
  }
  $install = [IO.File]::ReadAllText((Join-Path $work 'tools\huli\demo\install-demo.sh')) -replace "`r`n", "`n"
  [IO.File]::WriteAllText((Join-Path $out 'install-demo.sh'), $install)
  $hash = (Get-FileHash (Join-Path $out 'kite-demo.tar.gz') -Algorithm SHA256).Hash.ToLower()
  [IO.File]::WriteAllText((Join-Path $out 'kite-demo.tar.gz.sha256'), "$hash  kite-demo.tar.gz`n")
} finally {
  # The junction first, so removing the copy never reaches into the checkout's node_modules.
  $junction = Join-Path $work 'node_modules'
  if (Test-Path $junction) { cmd /c rmdir "$junction" | Out-Null }
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}

Get-ChildItem $out | ForEach-Object {
  '{0,-28} {1,12:N0} bytes  sha256 {2}' -f $_.Name, $_.Length, (Get-FileHash $_.FullName).Hash.Substring(0, 12).ToLower()
}
if (-not $Deploy) {
  Write-Host "Built into $out; not deployed."
  return
}

$remote = "/tmp/kite-demo-deploy-$commit"
Write-Host "Uploading to ${Server}:$remote"
Invoke-Checked 'ssh mkdir' { ssh $Server "rm -rf $remote && mkdir -m 700 $remote" }
Invoke-Checked 'scp' { scp -q (Get-ChildItem $out).FullName "${Server}:$remote/" }
Write-Host 'Installing (sudo bash install-demo.sh)'
Invoke-Checked 'install-demo.sh' { ssh $Server "sudo bash $remote/install-demo.sh $remote; status=`$?; sudo rm -rf $remote; exit `$status" }
Write-Host "Deployed $commit. Record it in the ops log (tools/huli/README.md, Review demo computer)."
