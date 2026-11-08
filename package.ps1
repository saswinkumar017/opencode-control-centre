# Packages OpenCode Control Centre into a portable zip.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$rel  = Join-Path $root 'src-tauri\target\release'
$exe  = Join-Path $rel 'opencode-control-centre.exe'
if (-not (Test-Path $exe)) { throw "Release exe not found at $exe - run cargo build --release first." }

$conf = Get-Content (Join-Path $root 'src-tauri\tauri.conf.json') -Raw
if ($conf -match '"version"\s*:\s*"([^"]+)"') { $ver = $Matches[1] } else { $ver = '1.1.0' }

$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null

$portableDir = Join-Path $env:TEMP "occ-portable-$ver"
Remove-Item -Recurse -Force $portableDir -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $portableDir | Out-Null
Copy-Item $exe $portableDir
Copy-Item (Join-Path $root 'README.md') $portableDir
Set-Content (Join-Path $portableDir 'Run OpenCode Control Centre.cmd') @('@echo off', 'start "" "%~dp0opencode-control-centre.exe"') -Encoding ASCII
$zip = Join-Path $dist "OpenCode-Control-Centre-$ver-portable.zip"
Remove-Item $zip -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $portableDir '*') -DestinationPath $zip

Write-Output "Portable zip: $zip"
Write-Output "Exe size: $([math]::Round((Get-Item $exe).Length / 1KB, 1)) KB"
