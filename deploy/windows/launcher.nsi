; OrthoClinic.exe: what the desktop and Start-menu shortcut «ارتو کلینیک» open (decisions/0370, contract 13.5).
;
; Order: the WinUI shell (shell\OrthoClinic.Desktop.exe beside this file, made by the winui-shell stream) when it
; is installed; otherwise the clinic server from launcher.ini in Microsoft Edge app mode (a window without tabs
; or an address bar); otherwise the default browser. The hook for the shell is only that file's presence: the
; shell's installer drops it into shell\ and every shortcut starts using it.
; No window and no questions: it only starts another program. It never writes anything.
;
; Built by scripts/build-windows.sh: makensis -DOUTFILE=<path> deploy/windows/launcher.nsi
Unicode true
Target amd64-unicode
SilentInstall silent
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
!ifndef OUTFILE
  !error "OUTFILE is required"
!endif
Name "Ortho Clinic"
OutFile "${OUTFILE}"
!ifdef VIVERSION
  VIProductVersion "${VIVERSION}"
  VIAddVersionKey /LANG=0 "ProductName" "Ortho Clinic"
  VIAddVersionKey /LANG=0 "LegalCopyright" "Ortho"
  VIAddVersionKey /LANG=0 "FileDescription" "Ortho Clinic"
  VIAddVersionKey /LANG=0 "FileVersion" "${VIVERSION}"
!endif

Section
  IfFileExists "$EXEDIR\shell\OrthoClinic.Desktop.exe" 0 browser
    Exec '"$EXEDIR\shell\OrthoClinic.Desktop.exe"'
    Quit
  browser:
  ReadINIStr $0 "$EXEDIR\launcher.ini" server url
  StrCmp $0 "" 0 +2
    StrCpy $0 "https://localhost:8100"
  ; Edge registers itself here on every supported Windows; per-user installs only under HKCU. Its 32-bit
  ; setup may have written only the WOW6432Node view, and the fixed folder is the last resort.
  SetRegView 64
  ReadRegStr $1 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" ""
  StrCmp $1 "" 0 +2
    ReadRegStr $1 HKCU "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" ""
  StrCmp $1 "" 0 +4
    SetRegView 32
    ReadRegStr $1 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" ""
    SetRegView 64
  StrCmp $1 "" 0 +2
    StrCpy $1 "$PROGRAMFILES32\Microsoft\Edge\Application\msedge.exe"
  IfFileExists "$1" 0 default
    Exec '"$1" --app=$0'
    Quit
  default:
  ExecShell "open" "$0"
SectionEnd
