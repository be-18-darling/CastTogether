[Setup]
AppId=TogetherCast
AppName=TogetherCast
AppVersion={#Version}
DefaultDirName={autopf}\TogetherCast
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\dist
OutputBaseFilename=TogetherCast-Setup
SolidCompression=yes

[Languages]
Name: "uk"; MessagesFile: "compiler:Languages\Ukrainian.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"

[Files]
Source: "..\app\*"; DestDir: "{app}\app"; Flags: recursesubdirs
Source: "..\runtime\*"; DestDir: "{app}\runtime"
Source: "..\Запустити TogetherCast.cmd"; DestDir: "{app}"

[Icons]
Name: "{autoprograms}\TogetherCast"; Filename: "{app}\Запустити TogetherCast.cmd"
Name: "{autodesktop}\TogetherCast"; Filename: "{app}\Запустити TogetherCast.cmd"; Tasks: desktopicon

[Run]
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=TogetherCastTURN"; Flags: runhidden
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=TogetherCastTURN dir=in action=allow protocol=UDP localport=3478,49160-49219 program=""{app}\runtime\node.exe"""; Flags: runhidden
Filename: "{app}\Запустити TogetherCast.cmd"; Description: "{cm:LaunchProgram,TogetherCast}"; Flags: postinstall shellexec nowait skipifsilent runasoriginaluser

[UninstallRun]
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=TogetherCastTURN"; Flags: runhidden; RunOnceId: "fw"
