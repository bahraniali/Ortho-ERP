# 0371 The WinUI shell of the desktop edition

- Date: 2026-11-07
- Status: accepted. The shell itself is the owner's decision of 2026-11-07 (decisions/0357: WinUI 3 frame,
  WebView2, LAN discovery, pinned certificate, status, tray); the details below were decided by the development team
  under the owner's go 2026-11-07; to review.

## Context
The desktop edition runs the clinic server on one Windows PC of the clinic and the same web pages on every other
PC. Staff need a window that finds the clinic server without typing addresses, refuses any other server, shows
when the server, backup or sync is in trouble, and stays out of the way (tray, start with Windows). The
contract (docs/desktop/contract.md §13.5) pins the folder, the settings file, the status JSON (§4.5), the mDNS
service and link (§13.2) and the service names.

## Decision
- **Project** `desktop/OrthoClinic.Desktop`: WinUI 3, Windows App SDK 1.6 (1.6.250602001), .NET 8, unpackaged and
  self-contained for win-x64, so the installer copies a folder and nothing is installed from the Store or the
  web. The rules that do not need Windows are a separate net8.0 library (`OrthoClinic.Desktop.Core`) with xUnit
  tests, so they are tested on any machine; the WinUI project only wires Windows APIs to them.
- **First run**: server PC (requires the `OrthoClinicServer` service; pins the CA its own localhost serves on
  port 8100) or client PC (connect screen). After «تغییر سرور» the first-run screen comes back.
- **Finding the server**: Windows' own DNS-SD browser (`DeviceWatcher` on `_ortho-clinic._tcp`), not an mDNS
  library of our own, so the shell opens no UDP 5353 socket next to the server's responder and Windows' mDNS. An
  IPv4 address is preferred (the server certificate lists every IPv4). Fallbacks: a typed address, the
  `orthoclinic://connect` link (registered per user, so clicking it opens the shell), or a picture of the QR
  code (a screenshot or a phone photo; no webcam scanning, which would need camera permissions and a frame loop
  for a once-per-PC step). The address the installer wrote in `launcher.ini` is filled in.
- **Trust**: the pin is the CA fingerprint. A QR picture the person picks in the shell pins directly; a server
  found by mDNS or an `orthoclinic://` link opened from outside must match the fingerprint it carries and the
  person also compares the first 16 hex characters with «سرور مطب» (like the installer's trust-server.ps1 check),
  because anyone on the LAN can announce a server and any web page can open the link, which would otherwise
  replace the pinned server silently; a typed address needs the comparison only. 16 characters, not
  trust-server.ps1's 8: the whole fingerprint is public (mDNS TXT, QR, `/ca.crt`), and a CA whose first 32 bits
  match takes minutes on one GPU, 64 bits do not (review 2026-11-07; the installer should move to 16 as well).
  The CA certificate is kept as `ca.crt` beside `shell.json` and used only while its
  fingerprint is `fp`. A server certificate is accepted when it chains to that CA (X509Chain with the pinned CA as
  the only root), whatever the server sends with it; the host name is not checked, because the CA is private to
  this server and a PC may reach it by any of its addresses. WebView2 raises its certificate-error event only for
  certificates Windows does not trust: where the installer imported the clinic CA into the root store (after the
  same fingerprint check), Windows' trust stands in for the pin.
- **Pages**: WebView2 with its profile in `%LOCALAPPDATA%\OrthoClinic\WebView2` (the install folder is read-only).
  Only the saved server's pages stay inside; other sites (payment gate, ortho.ir) open in the PC's browser; the
  clinic's pop-ups open in shell windows under the same rules. No client or server code changes: the pages are the
  web app as it is.
- **Status**: the shell polls §4.5 every 15 s (and the two services on the server PC) and turns it into Persian
  lines; the overall level drives the bar under the menu and the tray tooltip. A Windows notification is shown
  only when a line gets worse; at start only errors notify, so a lasting warning (no internet on a desktop-only
  clinic) does not greet the staff at every Windows start. The backup line uses the dashboard's sentence.
- **Tray and start**: closing hides to the tray (reminders and alerts keep coming); «خروج» ends the process. The
  very first connect of a Windows user turns on start with Windows (`HKCU\…\Run`, `--tray`); after that the switch
  in «تنظیمات این رایانه» decides. One shell per user (Windows App SDK `AppInstance`); a second start goes to the
  first.
- **No server change**: the status endpoint and the CA endpoint belong to the edition and windows-runtime streams;
  this stream adds no migration, route or server code.
- **Icon**: a placeholder (the clinic teal with a white tooth) until design gives one.
- **Fonts**: the shell's own frame uses Windows' Persian UI font; Bonyade Koodak stays in the web pages (it is
  woff2, which WinUI cannot load, and its files must not be converted).

## Consequences
- The installer ships the shell by copying `desktop/OrthoClinic.Desktop/publish/` (built on Windows with
  `dotnet publish`) to `<INSTDIR>\shell\`; its launcher already prefers the shell when the exe is there.
- The shell cannot be built or run in the Linux build container; `check.sh` runs the core's tests and compiles the
  app's C# against the real Windows App SDK assemblies with stand-ins for the XAML compiler. The list of what must
  be checked on Windows is in the shell's README.
- Windows 10 PCs without the WebView2 Runtime show a notice with «باز کردن در مرورگر»; the installer should
  install the runtime (open for the installer stream).
- The bridge (card reader, scanner folder) still runs as its own service; moving it into the shell is later
  (decisions/0357).
