#define MyAppName "Aura Music"
#ifndef MyAppVersion
  #define MyAppVersion "2.4.0"
#endif
#define MyAppPublisher "MariusInfo"
#define MyAppURL "https://github.com/MariusInfo/aura-music"
#define MyAppExeName "Aura Music.exe"

[Setup]
AppId={{9A7E5B3F-84D2-4C8F-B623-8F02B1D5E932}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}/releases
AppMutex=AuraMusicSingleInstanceMutex
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
CloseApplications=force
CloseApplicationsFilter=*.exe,*.dll
RestartApplications=no
OutputDir=release_out
OutputBaseFilename=Aura-Music-Pro-Setup
SetupIconFile=assets\aura_music.ico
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
Source: "dist\Aura Music\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\aura_music.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\aura_music.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Porneste {#MyAppName}"; Flags: nowait postinstall runasoriginaluser
