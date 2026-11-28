#define MyAppName "Aura Studio Pro"
#ifndef MyAppVersion
  #define MyAppVersion "1.6.2"
#endif
#define MyAppPublisher "MariusInfo"
#define MyAppURL "https://github.com/MariusInfo/aura-studio"
#define MyAppExeName "Aura Studio.exe"

[Setup]
AppId={{8F6D4A2E-93C1-4B7E-A512-7E91A0C4D821}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}/releases
AppMutex=AuraStudioProSingleInstanceMutex
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
CloseApplications=force
CloseApplicationsFilter=*.exe,*.dll
RestartApplications=no
OutputDir=release_out
OutputBaseFilename=Aura-Studio-Pro-Setup
SetupIconFile=assets\aura_studio.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Creeaza scurtatura pe Desktop (Create a desktop shortcut)"; GroupDescription: "Scurtaturi:"; Flags: checkedonce

[InstallDelete]
Type: filesandordirs; Name: "{app}\_internal"
Type: filesandordirs; Name: "{app}\static"

[Files]
Source: "dist\Aura Studio\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\aura_studio.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\aura_studio.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Porneste {#MyAppName}"; Flags: nowait postinstall runasoriginaluser
