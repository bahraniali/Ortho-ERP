# Ortho Clinic desktop shell (WinUI 3)

The Windows window of the desktop edition (decisions/0371, docs/desktop/contract.md §13.5): a WinUI 3 frame
(menu, tray icon, notifications, first run, finding the clinic server, status, settings) around the clinic
server's own web pages, which run inside WebView2. Right to left, Persian. It holds no clinic data: everything
lives on the clinic server; the shell only remembers which server this PC uses and that server's pin.

## Layout

| Path | What |
| --- | --- |
| `src/OrthoClinic.Desktop.Core` | The rules without Windows (net8.0): `shell.json`, connect links and typed addresses, DNS-SD answers, the CA pin, the status JSON (§4.5) and its Persian lines, the QR decoder |
| `tests/OrthoClinic.Desktop.Core.Tests` | xUnit tests of the core, including real TLS through Kestrel and the contract's status example |
| `src/OrthoClinic.Desktop` | The WinUI 3 app: `Program.cs` (one instance per user), `MainWindow`, `Pages/` (FirstRun, Connect, Browser, Status, Settings), `Services/` (Shell state, WebView2 rules, status monitor, tray, notifications, DNS-SD watcher, Windows services, registry, QR pictures) |
| `check.sh`, `tools/xaml-stubs.py` | A check for machines without Windows: core tests + C# compile of the app (see below) |
| `publish/` | The output of `dotnet publish` (not in git): what the installer copies to `<INSTDIR>\shell\` |

## What it does

- **First run** (`%LOCALAPPDATA%\OrthoClinic\shell.json` missing): «این رایانه سرور مطب است» (needs the
  `OrthoClinicServer` service; pins the CA served on `https://localhost:8100`) or «این رایانه به سرور مطب وصل
  می‌شود» (the connect screen).
- **Connect**: servers announcing `_ortho-clinic._tcp` on the LAN (Windows' own DNS-SD browser), a typed address
  (`192.168.1.10`, `host:port`, `https://…`; port 8100 by default), the link
  `orthoclinic://connect?url=…&fp=…&id=…`, or a picture of the QR code on «سرور مطب». The address the installer
  wrote in `<INSTDIR>\launcher.ini` is filled in. A QR picture picked on this screen pins by its fingerprint; a
  found server and an `orthoclinic://` link must match the fingerprint they carry **and** the person confirms the
  first 16 hex characters against «سرور مطب» (mDNS and links can be forged by anyone on the LAN or any web page);
  a typed address needs the confirmation only.
- **Pinning**: the pin is the CA's SHA-256 (§13.2). WebView2's `ServerCertificateErrorDetected` allows a
  certificate only when it chains to the pinned CA (`ca.crt` kept beside `shell.json`) and the request is for the
  saved server; the shell's own status calls use the same check. Other sites open in the PC's browser; the
  clinic's pop-ups (print views, documents) open in shell windows under the same rules.
- **Status** («وضعیت سرور», tray tooltip, the bar under the menu): `GET /api/desktop/v1/status` every 15 s; on
  the server PC also the services `OrthoClinicDB` and `OrthoClinicServer`. A Windows notification when a line
  gets worse (server unreachable, backup late, sync failing…).
- **Tray and start with Windows**: closing the window hides it; «خروج» ends it. The first connect turns on
  `HKCU\…\Run\OrthoClinic` = `"…\OrthoClinic.Desktop.exe" --tray` (switch in «تنظیمات این رایانه»).
- **Files and registry it writes** (current user only): `%LOCALAPPDATA%\OrthoClinic\shell.json`, `ca.crt`,
  `WebView2\` (browser profile); `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` value `OrthoClinic`;
  `HKCU\Software\Classes\orthoclinic` (the link scheme).
- Command line: `--tray` (start hidden when set up), or an `orthoclinic://connect?…` link. A second start hands
  its command line to the running shell.

## Build on Windows

Needs Windows 10 1809+ or 11, x64, and the .NET 8 SDK (Visual Studio 2022 17.8+ with «WinUI application
development» works too: open `OrthoClinic.Desktop.sln`, platform x64). The Windows App SDK, WebView2,
H.NotifyIcon and ServiceController come from NuGet.

```powershell
cd desktop\OrthoClinic.Desktop
dotnet test tests\OrthoClinic.Desktop.Core.Tests
dotnet publish src\OrthoClinic.Desktop -c Release -r win-x64 -p:Platform=x64
# -> desktop\OrthoClinic.Desktop\publish\OrthoClinic.Desktop.exe and its files (self-contained: .NET and the Windows App SDK are inside the folder)
```

Run while developing: `dotnet build src\OrthoClinic.Desktop -p:Platform=x64` then start
`src\OrthoClinic.Desktop\bin\x64\Debug\net8.0-windows10.0.19041.0\win-x64\OrthoClinic.Desktop.exe` (DevTools stay on in
Debug builds only).

## How the installer picks it up

The installer's launcher (`deploy/windows/launcher.nsi`, decisions/0370) starts `<INSTDIR>\shell\OrthoClinic.Desktop.exe`
when that file exists, else Microsoft Edge in app mode. So the shell ships by putting the whole `publish\` folder
at `shell\` in the setup: `scripts/build-windows.sh` copies `desktop/OrthoClinic.Desktop/publish/` (built on
Windows and brought to the build machine) into the bundle's `shell/` when it contains `OrthoClinic.Desktop.exe`
(contract §13.5). Nothing else is registered at install time; the shell registers its link scheme and start entry
for each user itself.

## Check on a machine without Windows

`./check.sh` (needs the .NET 8 SDK and python3) runs the core's tests and compiles every C# file of the app
against the real Windows App SDK, WebView2 and H.NotifyIcon assemblies, with stand-ins for what the XAML compiler
generates (`tools/xaml-stubs.py`: a field per `x:Name`, `InitializeComponent()`, typed handler checks). It cannot
run the XAML compiler, MakePri or the app.

## Check on Windows (not possible in the build container)

1. `dotnet publish` succeeds (XAML compile, PRI, self-contained Windows App SDK) and `publish\OrthoClinic.Desktop.exe`
   starts on a clean Windows 10 22H2 and Windows 11 PC without any runtime installed.
2. The window is right to left (menu, pages, dialogs), Persian text renders, the icon shows in the title bar and
   the tray.
3. First run as server on the server PC (services installed): pins localhost; status shows both services.
4. First run as client: the server appears under «سرورهای پیدا شده» (DNS-SD watcher sees the server's mDNS
   announcement and its TXT `fp`); a found server, a typed address and a clicked `orthoclinic://` link ask for the
   short code; a QR screenshot connects at once.
5. Pinning: with the CA **not** in Windows' root store, the clinic pages load (the certificate-error handler
   allows them); a server with another CA at the same address is refused with the notice; with the CA in the root
   store (trust-server.ps1) pages load without the handler.
6. A pop-up of the clinic (a `target="_blank"` link, print preview) opens in a shell window; an outside link
   (payment gate, ortho.ir) opens in the default browser; downloads and printing work.
7. Closing hides to the tray; tray left click and menu work while hidden; «خروج» removes the icon.
8. Start with Windows: after sign-in the shell sits in the tray; the switch in «تنظیمات این رایانه» removes it.
9. Notifications: stop `OrthoClinicServer` → a notification within 15 s; start it → the page reloads by itself.
10. A second start (shortcut, or clicking an `orthoclinic://` link in a browser) brings the running window forward
    and does not create a second tray icon.
11. Without the WebView2 Runtime (some Windows 10 PCs) the notice offers «باز کردن در مرورگر».
