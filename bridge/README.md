# پل مطب (Ortho Clinic bridge)

A small program for a computer inside the clinic. It connects the clinic's own devices to its Ortho
Clinic server (decisions/0116). It always calls out to the server with its device key, so nothing
on the clinic's network has to be opened.

## Install (Windows or Linux)
1. Install Node.js 22.
2. Copy this folder to the computer, for example `C:\OrthoBridge`.
3. In Ortho Clinic open «تنظیمات ← دستگاه‌های مطب» and make a device with the jobs it should do.
   Copy the key; it is shown only once.
4. Copy `bridge.example.json` to `bridge.json`. Set `server` to the clinic's address and `key` to
   the key. Alternatively, put the key in the environment variable `ORTHO_BRIDGE_KEY`.
5. Run `node bridge.mjs --config bridge.json`. «پل مطب وصل شد» means it works.
   To start it with Windows, add a scheduled task "At log on" with this command.

## Card reader (`pos`)
The desk presses «ارسال مبلغ به کارت‌خوان» in «ثبت دریافت». The bridge takes the amount, the
reader charges the card, and the bridge reports the answer. A paid answer is recorded as a payment
with the reader's reference.

A reader is driven by a driver in `drivers/<name>.mjs`. A driver exports
`createDriver(options)`, which returns `{ charge(amountRials) }` and answers
`{ status: 'paid' | 'failed', reference, terminal, card_last4, failure }`.
- `simulator` answers every amount as failed with «اتصال برقرار است», so trying the connection
  never records money that was not taken. Its `approve: true` option is for automated tests only.
- A bank's reader (PC-POS) needs that bank's driver, written against its SDK. It must be tried
  with the real device before a clinic uses it. No bank driver is included yet.

## Folder (`folder`)
Point a scanner or an X-ray machine's export at one folder and set `folder.path` to it. Every file
there goes to «مدارک بی‌پرونده» (decisions/0120). That includes pictures, PDFs, DICOM and STL.
- Files are sent in name order, because scanners number their pages, so a cover sheet still names
  the patient for the pages after it.
- A file changed in the last `settle_ms` (5 s by default) is still being written, so it waits for
  the next round.
- After the server answers, the file is moved into `sent/`, or into `refused/` with its reason in
  `refused/reasons.txt`. A file is never deleted.
- If the server cannot be reached, the bridge stops the round and tries again later, in the same
  order.

## Attendance device (`attendance`)
For a clinic whose «حضور و غیاب» comes from a ZKTeco (or compatible) fingerprint or face device (decisions/0336).
Give the device a fixed address on the clinic's network and set `attendance.options.host` to it (`port` 4370 by
default; `password` is the device's «Comm Key», 0 when none). Every `every_ms` (5 minutes by default) the bridge reads
the device's punches and sends the new ones. The first time it sends the last 62 days (`first_days`). The last punch
sent is kept in `attendance-state.json`; delete that file to send again (the server keeps each punch once).
- Only the user number and the time are read; fingerprints and faces stay on the device. The bridge never clears the
  device's log or changes its users or clock.
- Each user number is matched to a colleague once in «تنظیمات ← حضور و غیاب».
- A device that cannot be reached over the network: copy `attlog.dat` from its USB drive and upload it in «حضور و غیاب».

## Rules
- The key is never printed or logged. Revoke it in «دستگاه‌های مطب» if the computer is lost.
- The bridge never runs anything the server sends. It only reads amounts, sends answers, sends the folder's files and the attendance device's punches.
- Only the last four digits of a card are kept.
