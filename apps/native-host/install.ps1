# Реєстрація Native Messaging host для поточного користувача (потрібен Node.js 20+).
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'TogetherCast\NativeHost'
New-Item -ItemType Directory -Force $dir | Out-Null
Copy-Item "$PSScriptRoot\host.mjs","$PSScriptRoot\host.cmd","$PSScriptRoot\allowed-origin.txt" $dir -Force
$origin = (Get-Content "$dir\allowed-origin.txt" -Raw).Trim()
$json = Join-Path $dir 'com.togethercast.host.json'
$manifest = [ordered]@{ name = 'com.togethercast.host'; description = 'TogetherCast Native Host'; path = (Join-Path $dir 'host.cmd'); type = 'stdio'; allowed_origins = @($origin) }
[IO.File]::WriteAllText($json, ($manifest | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.togethercast.host'
New-Item -Path $key -Force | Out-Null
Set-ItemProperty -Path $key -Name '(default)' -Value $json
Write-Host 'Готово. Перезапустіть Chrome.'
