@echo off
chcp 65001 >nul
title TogetherCast
set "APP=%~dp0app"
set "RT=%~dp0runtime"
if not exist "%APP%\apps\launcher\internet.mjs" goto unzip
if exist "%RT%\node.exe" goto run
type "%APP%\windows\first-run.txt"
if not exist "%RT%" mkdir "%RT%"
curl.exe -fL --progress-bar -o "%RT%\node.exe.part" "https://nodejs.org/dist/v24.24.0/win-x64/node.exe"
if errorlevel 1 goto failed
certutil -hashfile "%RT%\node.exe.part" SHA256 | findstr /i "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e" >nul
if errorlevel 1 goto failed
move /y "%RT%\node.exe.part" "%RT%\node.exe" >nul
:run
netsh advfirewall firewall show rule name=TogetherCastTURN >nul 2>&1 || powershell -NoProfile -Command "Start-Process netsh -Verb RunAs -Wait -ArgumentList 'advfirewall firewall add rule name=TogetherCastTURN dir=in action=allow protocol=UDP localport=3478,49160-49219'"
"%RT%\node.exe" "%APP%\apps\launcher\internet.mjs"
echo.
pause
exit /b
:failed
del "%RT%\node.exe.part" 2>nul
type "%APP%\windows\download-failed.txt"
pause
exit /b 1
:unzip
echo Spochatku rozpakuite VES arkhiv: pravoiu knopkoiu po ZIP - "Vydobuty vse" (Extract All).
pause
exit /b 1
