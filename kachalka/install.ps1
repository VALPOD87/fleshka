# Kachalka VALPOD - Windows installer (beta)
# Run in PowerShell:  irm https://valpod87.github.io/fleshka/kachalka/install.ps1 | iex
# Installs into %LOCALAPPDATA%\VALPOD Kachalka, no admin rights needed.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'

$Base = 'https://valpod87.github.io/fleshka/kachalka'
$Sup  = Join-Path $env:LOCALAPPDATA 'VALPOD Kachalka'
$Bin  = Join-Path $Sup 'bin'
$App  = Join-Path $Sup 'app'
$Tmp  = Join-Path $env:TEMP ('kachalka_' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $Bin, $App, $Tmp | Out-Null

function Say($t) { Write-Host "  $t" }
function Fail($t) {
  Write-Host ""
  Write-Host "  X $t" -ForegroundColor Red
  Write-Host "  Take a screenshot of this window and send it to Telegram @valpod."
  throw $t
}
function Get-File($url, $out) {
  for ($i = 1; $i -le 3; $i++) {
    try { Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing; return } catch { Start-Sleep 2 }
  }
  Fail "Download failed: $url"
}

Write-Host ""
Write-Host "  ========================================"
Write-Host "     Kachalka VALPOD - installing (1-3 min)"
Write-Host "  ========================================"
Write-Host ""

Say '-> Kachalka'
Get-File "$Base/Kachalka-VALPOD-win.zip" "$Tmp\app.zip"
Expand-Archive -Force "$Tmp\app.zip" $App

Say '-> yt-dlp (downloader)'
if (-not (Test-Path "$Bin\yt-dlp.exe")) {
  Get-File 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' "$Bin\yt-dlp.exe"
}

Say '-> ffmpeg'
if (-not (Test-Path "$Bin\ffmpeg.exe")) {
  Get-File 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip' "$Tmp\ff.zip"
  Expand-Archive -Force "$Tmp\ff.zip" "$Tmp\ff"
  Get-ChildItem "$Tmp\ff" -Recurse -Include ffmpeg.exe, ffprobe.exe | Copy-Item -Destination $Bin -Force
}

Say '-> deno (needed for YouTube)'
if (-not (Test-Path "$Bin\deno.exe")) {
  Get-File 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip' "$Tmp\deno.zip"
  Expand-Archive -Force "$Tmp\deno.zip" $Bin
}

Say '-> python'
$Py = $null
$PyFile = Join-Path $Sup 'python_path.txt'
if (Test-Path $PyFile) { $Py = (Get-Content $PyFile -Raw).Trim(); if (-not (Test-Path $Py)) { $Py = $null } }
if (-not $Py) {
  if (-not (Test-Path "$Bin\uv.exe")) {
    Get-File 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip' "$Tmp\uv.zip"
    Expand-Archive -Force "$Tmp\uv.zip" $Bin
  }
  $ErrorActionPreference = 'Continue'
  & "$Bin\uv.exe" python install 3.12 *> $null
  $Py = (& "$Bin\uv.exe" python find 3.12 2> $null | Select-Object -First 1)
  $ErrorActionPreference = 'Stop'
  if ($Py) { $Py = $Py.Trim() }
  if (-not $Py -or -not (Test-Path $Py)) { Fail 'Python was not installed' }
  Set-Content -Path $PyFile -Value $Py -Encoding UTF8
}
$PyW = Join-Path (Split-Path $Py) 'pythonw.exe'
if (-not (Test-Path $PyW)) { $PyW = $Py }

Write-Host ""
Say 'Check:'
try { $v = & "$Bin\yt-dlp.exe" --version; Say "OK yt-dlp $v" } catch { Fail 'yt-dlp does not start' }
try { & "$Bin\ffmpeg.exe" -version | Out-Null; Say 'OK ffmpeg' } catch { Fail 'ffmpeg does not start' }
try { & "$Bin\deno.exe" --version | Out-Null; Say 'OK deno' } catch { Fail 'deno does not start' }
try { & $Py -c 'print()' | Out-Null; Say 'OK python' } catch { Fail 'python does not start' }
Set-Content -Path (Join-Path $Sup 'ready') -Value 'ok'

# Shortcuts: Desktop + Start menu
$Ws = New-Object -ComObject WScript.Shell
$Desk = [Environment]::GetFolderPath('Desktop')
$Start = Join-Path ([Environment]::GetFolderPath('Programs')) 'Kachalka VALPOD.lnk'
foreach ($lnkPath in @((Join-Path $Desk 'Kachalka VALPOD.lnk'), $Start)) {
  $l = $Ws.CreateShortcut($lnkPath)
  $l.TargetPath = $PyW
  $l.Arguments = '"' + (Join-Path $App 'server.py') + '" --open'
  $l.WorkingDirectory = $App
  $l.IconLocation = (Join-Path $App 'icon.ico')
  $l.Description = 'Kachalka VALPOD'
  $l.Save()
}
Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "  Done! Kachalka opens in your browser." -ForegroundColor Green
Write-Host "  Next time: the 'Kachalka VALPOD' icon on your Desktop."
Start-Process -FilePath $PyW -ArgumentList ('"' + (Join-Path $App 'server.py') + '" --open') -WorkingDirectory $App
