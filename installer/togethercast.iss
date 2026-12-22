; Інсталятор TogetherCast для Windows (Inno Setup 6). Збирається скриптом installer/build-windows.ps1.
#define AppName "TogetherCast"
#ifndef AppVersion
  #define AppVersion "0.16.0"
#endif

[Setup]
AppId={{B3A1E5F2-7C2D-4E0B-9C61-3E7D2A9F5A10}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=TogetherCast
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
PrivilegesRequired=lowest
OutputDir=..\dist\installer
OutputBaseFilename=TogetherCast-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\TogetherCast.exe
WizardStyle=modern

[Languages]
Name: "ukrainian"; MessagesFile: "compiler:Languages\Ukrainian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "..\dist\app\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "..\dist\native\*"; DestDir: "{app}\native"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\TogetherCast.exe"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\TogetherCast.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

; Реєстрація Native Messaging для Chrome і Edge (лише для поточного користувача); видаляється разом із програмою
[Registry]
Root: HKCU; Subkey: "Software\Google\Chrome\NativeMessagingHosts\com.togethercast.host"; ValueType: string; ValueData: "{app}\native\com.togethercast.host.json"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Microsoft\Edge\NativeMessagingHosts\com.togethercast.host"; ValueType: string; ValueData: "{app}\native\com.togethercast.host.json"; Flags: uninsdeletekey

[Run]
Filename: "{app}\TogetherCast.exe"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent

[Code]
// Маніфест Native Messaging містить шлях встановлення, тож створюється під час установки.
procedure CurStepChanged(CurStep: TSetupStep);
var
  Origin: AnsiString;
  HostPath, Json: String;
begin
  if CurStep = ssPostInstall then
  begin
    if not LoadStringFromFile(ExpandConstant('{app}\native\allowed-origin.txt'), Origin) then
      Origin := '';
    HostPath := ExpandConstant('{app}\native\TogetherCast.NativeHost.exe');
    StringChangeEx(HostPath, '\', '\\', True);
    Json := '{"name":"com.togethercast.host","description":"TogetherCast Native Host","path":"' + HostPath +
            '","type":"stdio","allowed_origins":["' + Trim(String(Origin)) + '"]}';
    SaveStringToFile(ExpandConstant('{app}\native\com.togethercast.host.json'), AnsiString(Json), False);
  end;
end;
