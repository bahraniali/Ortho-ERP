# 0357 Windows desktop edition: one writer in the clinic, the cloud as its mirror

- Date: 2026-11-07
- Status: accepted. Owner's decisions 2026-11-07 (hadis, bahraniali); the technical contract that splits the
  work is docs/desktop/contract.md (decided by the development team under the owner's go 2026-11-07; to review).

## Context
Clinics asked for Ortho Clinic on their own Windows PCs: it must keep working with no internet, keep its data on a
server inside the clinic, serve several PCs on the clinic's network, install without any database setup, and still
have the web (cloud) version when they want it. Today the product is cloud only (one multi-clinic server).

## Decision
- **One code base, two editions.** `EDITION=cloud` (today) or `EDITION=desktop` (a Windows PC in the clinic). The
  desktop server is the same Node server and the same MariaDB migrations, packaged for Windows.
- **Three clinic modes.**
  1. *Desktop only* (`standalone`): the clinic server is the only copy and never needs the cloud. Only SMS, the
     wallet, packages/modules and updates talk to Ortho Core; they queue or degrade while offline. Staff sign in
     with local passwords on the clinic server.
  2. *Desktop + cloud* (`primary` here, `mirror` in the cloud): «فعال‌سازی نسخهٔ ابری» uploads everything once,
     then syncs continuously.
  3. *Cloud only* (`cloud`): today's product, unchanged.
  A cloud clinic that installs the desktop gets a one-time full download; then the clinic server is the writer and
  the cloud its mirror.
- **A single writer, always.** In desktop + cloud only the clinic server writes data. The cloud copy is the same
  app in mirror mode with its own database per clinic and identical ids. Data flows clinic → cloud as row changes
  (captured in the same transaction into `sync_log`, pushed in signed batches over HTTPS, applied idempotently in
  sequence order) plus the sealed files. Whatever arrives at the cloud (portal booking, a Zarinpal payment, leads
  from Ortho.ir or Smile, patient-app messages and photos, a doctor writing from home) becomes a *command* queued
  on the mirror; the clinic server pulls it and applies it through the existing domain functions, so every rule is
  checked once, on the writer. While the clinic is offline a portal booking is a request awaiting confirmation;
  payments are never lost (idempotency keys).
- **Rejected: two-way merge** (double bookings, duplicate payments, AUTO_INCREMENT ids colliding).
- **Same APP_KEY** on the clinic server and its mirror (sealed fields, blind indexes and files stay readable as
  they are). A clinic moving off the multi-clinic cloud does not receive that server's APP_KEY: its data is
  re-sealed under the clinic server's own key during the download (contract §11).
- **Database:** a bundled MariaDB as a hidden Windows service; Node 22 runs the server as a Windows service
  (WinSW). SQLite and PostgreSQL are rejected (two SQL dialects, every migration twice).
- **UI:** a WinUI 3 shell (C#/XAML): window, menu, tray icon, first run (server or client PC), finding the clinic
  server on the LAN (mDNS, else an address or QR code), server and sync status, settings; the existing web pages run
  in WebView2 inside it. Client PCs may also use any browser. The bridge (card reader, scanner folder) runs inside
  the shell later; for now as its own service.
- **LAN:** HTTPS with a certificate the clinic server makes itself; the shell pins it.
- **Offline sign-in for Core-linked users:** after each successful Core sign-in an offline verifier (bcrypt) is kept
  30 days; when Core answers again, a password change or a switched-off account clears it; the break-glass login
  link stays.
- **Packages and modules:** the last answer from Core is kept, valid 14 days offline; after that a warning, never a
  block on clinic work.
- **Backups:** nightly mysqldump plus the storage folder to a second disk or USB folder, with retention and an
  in-app warning when one is missed; the mirror is the second backup.
- **Updates:** from Ortho Core like the other apps (signed packages, rollback), with a Windows updater instead of
  the root bash updater.
- **Hardware:** Windows 10/11 64-bit, 8 GB RAM, SSD.

## Consequences
- Fourteen work streams (decisions/0358–0371), built in parallel against docs/desktop/contract.md.
- Open questions for the owner: where Ortho Core lists the desktop as a product for updates (`ortho-clinic-desktop`
  asset, contract §13); integration addresses (Smile, Ortho.ir hooks, the lab) of a clinic that moved from the
  multi-clinic cloud must point at its mirror; a desktop-only clinic has no public address, so patient links in its
  SMS only open inside the clinic's network.
