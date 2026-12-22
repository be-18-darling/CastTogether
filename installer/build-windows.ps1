# Збірка інсталятора TogetherCast для Windows. Потрібні: .NET 8 SDK, Inno Setup 6 (choco install innosetup).
# Запуск із кореня репозиторію: powershell -File installer\build-windows.ps1 [-Version 0.16.0]
param([string]$Version = '0.16.0')
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$dist = Join-Path $root 'dist'
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }

dotnet publish "$root\apps\windows\TogetherCast.Desktop" -c Release -r win-x64 --self-contained -p:PublishSingleFile=false -o "$dist\app"
if ($LASTEXITCODE -ne 0) { throw 'Збірка Desktop не вдалась' }
dotnet publish "$root\apps\windows\TogetherCast.NativeHost" -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -o "$dist\native"
if ($LASTEXITCODE -ne 0) { throw 'Збірка Native Host не вдалась' }

$iscc = (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source
if (-not $iscc) { $iscc = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe' }
if (-not (Test-Path $iscc)) { throw 'Inno Setup 6 не знайдено' }
& $iscc "/DAppVersion=$Version" (Join-Path $PSScriptRoot 'togethercast.iss')
if ($LASTEXITCODE -ne 0) { throw 'Збірка інсталятора не вдалась' }
Write-Host "Готово: $dist\installer"
