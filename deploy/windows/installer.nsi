; OrthoClinicSetup-<version>.exe: the Windows installer of Ortho Clinic's desktop edition (decisions/0370,
; docs/desktop/contract.md 13.1 and 13.5). Persian, 64-bit, run as an administrator.
;
; Two choices on one page:
;   «سرور مطب»               Node, MariaDB (a hidden service on 127.0.0.1:3307), the app as a WinSW service, .env
;                            with fresh secrets, the firewall rule on private networks, the migrations: all done
;                            by scripts\install-server.ps1 after the files are copied.
;   «فقط اتصال به سرور مطب»  the server's address and the first 16 hex of its certificate fingerprint, checked
;                            before going on; then scripts\install-client.ps1 trusts the certificate.
; Both get OrthoClinic.exe (launcher.nsi: the WinUI shell when installed, else Edge app mode) and the shortcut.
; Running it again repairs or updates the same role; the role page shows only on the first install.
; Silent: /S [/ROLE=server|client] [/SERVER=<address> /FP=<hex>].
;
; Guarantees: uninstall and reinstall keep %ProgramData%\OrthoClinic (database, files, .env with APP_KEY).
; Must never: delete the data folder, or ask anyone to set up a database.
;
; Built only by scripts/build-windows.sh, which passes VERSION, VIVERSION, STAGE and OUTFILE. Saved as UTF-8
; with a byte order mark so makensis reads the Persian text as Unicode.
Unicode true
Target amd64-unicode
ManifestDPIAware true
RequestExecutionLevel admin
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!macro REQUIRE NAME
  !ifndef ${NAME}
    !error "${NAME} is required: build with scripts/build-windows.sh"
  !endif
!macroend
!insertmacro REQUIRE VERSION
!insertmacro REQUIRE VIVERSION
!insertmacro REQUIRE STAGE
!insertmacro REQUIRE OUTFILE

!include MUI2.nsh
!include nsDialogs.nsh
!include LogicLib.nsh
!include Sections.nsh
!include x64.nsh
!include WinVer.nsh
!include FileFunc.nsh

!define REG_APP "Software\OrthoClinic"
!define REG_UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\OrthoClinic"
!define PS '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File'

Name "$(ProductName)"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\Ortho Clinic"
; A second run (repair, a newer version) goes where the first one went, even after /D=<folder>.
InstallDirRegKey HKLM "${REG_APP}" "InstallDir"
BrandingText "Ortho Clinic ${VERSION}"
ShowInstDetails show
ShowUninstDetails show

Var Role           ; server | client
Var PrevRole       ; the role of an existing install, '' on the first
Var ServerAddress
Var FpPrefix
Var InstallKey
Var AppUrl
Var FinishText
Var DataDir
Var RadioServer
Var RadioClient
Var AddressField
Var FpField

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
Page custom RolePageCreate RolePageLeave
Page custom AddressPageCreate AddressPageLeave
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_TEXT "$FinishText"
!define MUI_FINISHPAGE_RUN ""
!define MUI_FINISHPAGE_RUN_TEXT "$(RunText)"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchClinic
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Farsi"

VIProductVersion "${VIVERSION}"
VIAddVersionKey /LANG=${LANG_FARSI} "ProductName" "Ortho Clinic"
VIAddVersionKey /LANG=${LANG_FARSI} "LegalCopyright" "Ortho"
VIAddVersionKey /LANG=${LANG_FARSI} "FileDescription" "Ortho Clinic Setup"
VIAddVersionKey /LANG=${LANG_FARSI} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_FARSI} "ProductVersion" "${VERSION}"

LangString ProductName ${LANG_FARSI} "ارتو کلینیک"
LangString ShortcutName ${LANG_FARSI} "ارتو کلینیک"
LangString Need64 ${LANG_FARSI} "ارتو کلینیک فقط روی ویندوز ۶۴ بیتی نصب می‌شود."
LangString NeedWin10 ${LANG_FARSI} "ارتو کلینیک به ویندوز ۱۰ یا ۱۱ نیاز دارد."
LangString RoleTitle ${LANG_FARSI} "این رایانه در مطب چه کاری می‌کند؟"
LangString RoleSubtitle ${LANG_FARSI} "سرور مطب فقط روی یک رایانه نصب می‌شود؛ رایانه‌های دیگر به آن وصل می‌شوند."
LangString RoleServer ${LANG_FARSI} "سرور مطب"
LangString RoleServerHelp ${LANG_FARSI} "داده‌های مطب روی همین رایانه نگه داشته می‌شود و رایانه‌های دیگر مطب به آن وصل می‌شوند. این رایانه در ساعت کار باید روشن باشد. به نصب پایگاه داده جداگانه نیازی نیست."
LangString RoleClient ${LANG_FARSI} "فقط اتصال به سرور مطب"
LangString RoleClientHelp ${LANG_FARSI} "این رایانه از راه شبکهٔ مطب به سرور مطب وصل می‌شود و داده‌ای روی آن نگه داشته نمی‌شود."
LangString AddrTitle ${LANG_FARSI} "اتصال به سرور مطب"
LangString AddrSubtitle ${LANG_FARSI} "نشانی و اثر انگشت را از «تنظیمات ← سرور مطب» روی رایانهٔ سرور بخوانید."
LangString AddrLabel ${LANG_FARSI} "نشانی سرور مطب (مثلاً 192.168.1.10):"
LangString FpLabel ${LANG_FARSI} "دست‌کم ۱۶ نویسهٔ اول اثر انگشت گواهی (مثلاً AB:12:CD:34:EF:56:78:9A):"
LangString AddrHelp ${LANG_FARSI} "اثر انگشت نشان می‌دهد که این رایانه به سرور واقعی مطب وصل می‌شود، نه رایانهٔ دیگری در شبکه."
LangString AddrEmpty ${LANG_FARSI} "نشانی سرور مطب و اثر انگشت را بنویسید."
LangString TrustUnreachable ${LANG_FARSI} "سرور مطب در این نشانی پیدا نشد. روشن بودن سرور، درستی نشانی و اتصال شبکه را بررسی کنید."
LangString TrustMismatch ${LANG_FARSI} "اثر انگشت با گواهی این سرور یکی نیست. آن را دوباره از «سرور مطب» بخوانید؛ اگر درست است، ممکن است رایانهٔ دیگری خود را جای سرور مطب جا زده باشد."
LangString TrustBad ${LANG_FARSI} "نشانی یا اثر انگشت درست نوشته نشده است."
LangString StepStop ${LANG_FARSI} "پشتیبان‌گیری و توقف سرویس‌های ارتو کلینیک…"
LangString StepServer ${LANG_FARSI} "راه‌اندازی سرور مطب (پایگاه داده، برنامه و گواهی شبکه)؛ چند دقیقه طول می‌کشد…"
LangString StepClient ${LANG_FARSI} "اتصال به سرور مطب…"
LangString StopFailed ${LANG_FARSI} "سرویس‌های ارتو کلینیک متوقف نشدند. رایانه را دوباره راه بیندازید و نصب را دوباره اجرا کنید."
LangString ServerFailed ${LANG_FARSI} "راه‌اندازی سرور مطب کامل نشد. داده‌های مطب دست نخورده است. گزارش نصب در $DataDir\logs است؛ نصب را دوباره اجرا کنید."
LangString ClientFailed ${LANG_FARSI} "اتصال به سرور مطب کامل نشد. نصب را دوباره اجرا کنید."
LangString FinishServer ${LANG_FARSI} "سرور مطب آماده است.$\r$\n$\r$\nنشانی روی همین رایانه: $AppUrl$\r$\nکد نصب (در اولین باز کردن برنامه پرسیده می‌شود): $InstallKey$\r$\n$\r$\nرایانه‌های دیگر مطب را با همین برنامه و گزینهٔ «فقط اتصال به سرور مطب» نصب کنید. نشانی و اثر انگشت در «تنظیمات ← سرور مطب» است."
LangString FinishClient ${LANG_FARSI} "این رایانه به سرور مطب وصل است:$\r$\n$AppUrl"
LangString RunText ${LANG_FARSI} "باز کردن ارتو کلینیک"
LangString UninstKept ${LANG_FARSI} "ارتو کلینیک حذف شد. داده‌های مطب در $DataDir نگه داشته شده است و با نصب دوباره برمی‌گردد."

; ---- sections: exactly one of server and client is selected (SelectRoleSections) ----

Section "-server" SecServer
  SetOutPath "$PLUGINSDIR"
  File "${STAGE}/common/scripts/common.ps1"
  File "${STAGE}/common/scripts/install-server.ps1"
  DetailPrint "$(StepStop)"
  nsExec::ExecToLog '${PS} "$PLUGINSDIR\install-server.ps1" -Stage Stop -InstallDir "$INSTDIR"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "$(StopFailed)" /SD IDOK
    Abort
  ${EndIf}
  ; The bundled programs are replaced whole, so a file a newer version dropped cannot linger.
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\node"
  RMDir /r "$INSTDIR\mariadb"
  SetOutPath "$INSTDIR"
  File /r "${STAGE}/server/*"
  Call WriteCommonFiles
  DetailPrint "$(StepServer)"
  nsExec::ExecToLog '${PS} "$INSTDIR\scripts\install-server.ps1" -Stage Install -InstallDir "$INSTDIR" -ResultFile "$PLUGINSDIR\result.ini"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "$(ServerFailed)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  ReadINIStr $InstallKey "$PLUGINSDIR\result.ini" result install_key
  ReadINIStr $AppUrl "$PLUGINSDIR\result.ini" result url
  StrCpy $FinishText "$(FinishServer)"
  Call CreateShortcuts
SectionEnd

Section "-client" SecClient
  Call WriteCommonFiles
  DetailPrint "$(StepClient)"
  nsExec::ExecToLog '${PS} "$INSTDIR\scripts\install-client.ps1" -InstallDir "$INSTDIR" -Server "$ServerAddress" -Fingerprint "$FpPrefix" -ResultFile "$PLUGINSDIR\result.ini"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "$(ClientFailed)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  ReadINIStr $AppUrl "$PLUGINSDIR\result.ini" result url
  StrCpy $FinishText "$(FinishClient)"
  Call CreateShortcuts
SectionEnd

Section "Uninstall"
  SetRegView 64
  SetShellVarContext all
  ExpandEnvStrings $DataDir "%ProgramData%\OrthoClinic"
  ReadRegStr $Role HKLM "${REG_APP}" "Role"
  ${If} $Role != "client"
    StrCpy $Role "server"
  ${EndIf}
  nsExec::ExecToLog '${PS} "$INSTDIR\scripts\uninstall.ps1" -InstallDir "$INSTDIR" -Role $Role'
  Pop $0
  Delete "$DESKTOP\$(ShortcutName).lnk"
  Delete "$SMPROGRAMS\$(ShortcutName).lnk"
  ; Only the install folder: the data folder is never touched (owner's ask 2026-11-07 via the contract).
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "${REG_UNINSTALL}"
  DeleteRegKey HKLM "${REG_APP}"
  MessageBox MB_ICONINFORMATION "$(UninstKept)" /SD IDOK
SectionEnd

; ---- functions ----

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "$(Need64)" /SD IDOK
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "$(NeedWin10)" /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  InitPluginsDir
  ExpandEnvStrings $DataDir "%ProgramData%\OrthoClinic"
  ReadRegStr $PrevRole HKLM "${REG_APP}" "Role"
  StrCpy $Role $PrevRole
  ${GetParameters} $0
  ${If} $PrevRole == ""
    ClearErrors
    ${GetOptions} $0 "/ROLE=" $1
    ${IfNot} ${Errors}
      StrCpy $Role $1
    ${EndIf}
  ${EndIf}
  ${GetOptions} $0 "/SERVER=" $ServerAddress
  ${GetOptions} $0 "/FP=" $FpPrefix
  ${If} $Role != "client"
    StrCpy $Role "server"
  ${EndIf}
  Call SelectRoleSections
FunctionEnd

Function un.onInit
  SetRegView 64
FunctionEnd

Function SelectRoleSections
  ${If} $Role == "client"
    !insertmacro UnselectSection ${SecServer}
    !insertmacro SelectSection ${SecClient}
  ${Else}
    !insertmacro SelectSection ${SecServer}
    !insertmacro UnselectSection ${SecClient}
  ${EndIf}
FunctionEnd

Function RolePageCreate
  ; A second run keeps the role: turning a server into a client would strand its database.
  ${If} $PrevRole != ""
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(RoleTitle)" "$(RoleSubtitle)"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateRadioButton} 0 4u 100% 12u "$(RoleServer)"
  Pop $RadioServer
  ${NSD_CreateLabel} 14u 18u 94% 30u "$(RoleServerHelp)"
  Pop $0
  ${NSD_CreateRadioButton} 0 60u 100% 12u "$(RoleClient)"
  Pop $RadioClient
  ${NSD_CreateLabel} 14u 74u 94% 24u "$(RoleClientHelp)"
  Pop $0
  ${If} $Role == "client"
    ${NSD_Check} $RadioClient
  ${Else}
    ${NSD_Check} $RadioServer
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function RolePageLeave
  ${NSD_GetState} $RadioClient $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $Role "client"
  ${Else}
    StrCpy $Role "server"
  ${EndIf}
  Call SelectRoleSections
FunctionEnd

Function AddressPageCreate
  ; A client run again keeps its server (install-client.ps1 reads launcher.ini when no address is given).
  ${If} $Role != "client"
  ${OrIf} $PrevRole == "client"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(AddrTitle)" "$(AddrSubtitle)"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 4u 100% 12u "$(AddrLabel)"
  Pop $0
  ${NSD_CreateText} 0 18u 100% 13u "$ServerAddress"
  Pop $AddressField
  ${NSD_CreateLabel} 0 40u 100% 12u "$(FpLabel)"
  Pop $0
  ${NSD_CreateText} 0 54u 100% 13u "$FpPrefix"
  Pop $FpField
  ${NSD_CreateLabel} 0 78u 100% 30u "$(AddrHelp)"
  Pop $0
  nsDialogs::Show
FunctionEnd

; Checks the address and the fingerprint before anything is installed, so a typo is fixed on this page.
Function AddressPageLeave
  ${NSD_GetText} $AddressField $ServerAddress
  ${NSD_GetText} $FpField $FpPrefix
  ${If} $ServerAddress == ""
    MessageBox MB_ICONEXCLAMATION "$(AddrEmpty)"
    Abort
  ${EndIf}
  ; A plain http:// address has no certificate to check (a server without windows-runtime's LAN certificate).
  StrCpy $0 $ServerAddress 7
  ${If} $0 == "http://"
    Return
  ${EndIf}
  ${If} $FpPrefix == ""
    MessageBox MB_ICONEXCLAMATION "$(AddrEmpty)"
    Abort
  ${EndIf}
  File "/oname=$PLUGINSDIR\trust-server.ps1" "${STAGE}/common/scripts/trust-server.ps1"
  nsExec::ExecToStack '${PS} "$PLUGINSDIR\trust-server.ps1" -Server "$ServerAddress" -Fingerprint "$FpPrefix" -CheckOnly'
  Pop $0
  Pop $1
  ${If} $0 == 0
    Return
  ${ElseIf} $0 == 2
    MessageBox MB_ICONEXCLAMATION "$(TrustUnreachable)"
  ${ElseIf} $0 == 3
    MessageBox MB_ICONSTOP "$(TrustMismatch)"
  ${Else}
    MessageBox MB_ICONEXCLAMATION "$(TrustBad)"
  ${EndIf}
  Abort
FunctionEnd

; Scripts, the launcher, the uninstaller and the entries in «برنامه‌ها و ویژگی‌ها».
Function WriteCommonFiles
  SetOutPath "$INSTDIR"
  File /r "${STAGE}/common/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "${REG_APP}" "Role" "$Role"
  WriteRegStr HKLM "${REG_APP}" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${REG_APP}" "Version" "${VERSION}"
  WriteRegStr HKLM "${REG_UNINSTALL}" "DisplayName" "$(ProductName) (Ortho Clinic)"
  WriteRegStr HKLM "${REG_UNINSTALL}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${REG_UNINSTALL}" "Publisher" "Ortho"
  WriteRegStr HKLM "${REG_UNINSTALL}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${REG_UNINSTALL}" "DisplayIcon" "$INSTDIR\OrthoClinic.exe"
  WriteRegStr HKLM "${REG_UNINSTALL}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKLM "${REG_UNINSTALL}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKLM "${REG_UNINSTALL}" "NoModify" 1
  WriteRegDWORD HKLM "${REG_UNINSTALL}" "NoRepair" 1
FunctionEnd

Function CreateShortcuts
  SetShellVarContext all
  CreateShortcut "$DESKTOP\$(ShortcutName).lnk" "$INSTDIR\OrthoClinic.exe"
  CreateShortcut "$SMPROGRAMS\$(ShortcutName).lnk" "$INSTDIR\OrthoClinic.exe"
FunctionEnd

; Opened through explorer.exe so the browser or shell does not inherit the installer's administrator rights.
Function LaunchClinic
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\OrthoClinic.exe"'
FunctionEnd
