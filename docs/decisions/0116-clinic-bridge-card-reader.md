# 0116 — «پل مطب» and the card reader

- Date: 2026-10-31 (phase 11.1)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
A card reader sits on the desk inside the clinic's network. The clinic server is on the internet
and cannot reach it, and a browser cannot talk to a reader. Each bank's PC-POS has its own SDK.

## Decision
- **Devices.** «دستگاه‌های مطب» (Settings, `settings.manage`, migration 0086 `clinic_devices`):
  a device is the clinic's bridge program on one computer.
  - It holds a key (`ocd_…`), shown once. Only the key's SHA-256 is stored.
  - It has abilities: `pos` (card reader) and `folder` (phase 11.5).
  - Revoking a key stops it at once.
- **Pull only.** The bridge calls `/api/device/v1` with `Authorization: Bearer <key>`: `POST /hello`,
  `GET /pos/next`, `POST /pos/:id/result`. The server never calls into the clinic.
- **Card reader.**
  - In «ثبت دریافت» with «کارت‌خوان», the desk presses «ارسال مبلغ به کارت‌خوان». This makes a
    `pos_requests` row, which is pending until a bridge takes it, then sent.
  - A request no bridge takes in 2 minutes expires.
  - A paid answer is recorded through `receivePayment` as the person who sent it, with the
    reader's reference, terminal and last four digits. The request's key makes it a single payment.
  - A paid answer that arrives after the desk cancelled is still recorded: the card was charged.
    If its installment or visit no longer takes it, it goes to the patient's account.
- **The bridge program** (`bridge/`, Node 22, no dependencies) runs on the clinic's computer.
  - A reader is driven by a driver in `bridge/drivers/`.
  - The included `simulator` answers «اتصال برقرار است» as failed, so a connection test never
    records money that was not taken. Its `approve` option is for automated tests only.
  - A bank's driver is written against that bank's SDK and tried with the real device before use.
    None is included yet.

## Consequences
- The same bridge sends a scanner's folder in 11.5.
- Typing the reference by hand stays as before, for a clinic without a bridge.
