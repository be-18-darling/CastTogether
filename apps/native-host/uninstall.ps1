Remove-Item 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.togethercast.host' -ErrorAction SilentlyContinue
Remove-Item (Join-Path $env:LOCALAPPDATA 'TogetherCast\NativeHost') -Recurse -Force -ErrorAction SilentlyContinue
