# 0336 Staff attendance: ZKTeco, Finto or the app

- Date: 2026-11-13 (phase 4 of the plan of 2026-11-13, owner's «نسخه‌های قابل ساخت و بدون نیاز به من رو شروع کن»;
  the sources chosen by the owner the same day: «ZK Teco خوبه… مدیر مطب تنظیم کنه که به کدوم وصل بشه», Finto once
  its web-service document arrived; DingOnTime left out, no public API)
- Status: accepted.

## Why
The plan asks for clock-ins from the clinic's fingerprint device or from the app on the clinic's network, shifts from
the weekly hours and leave already kept, a monthly report of lateness, absence and overtime, a manager's correction
with a reason, the USB-drive file for a device without a network, and no biometric data. Payroll (phase 5) reads it.

## Decision
1. «حضور و غیاب» in settings (`staff.manage`, the full clinic; `attendance_settings`, migration 0292): off by default;
   one source the manager picks (shared/attendance.ts):
   - `device`: a ZKTeco (or compatible) device on the clinic's network, read by «پل مطب» (bridge/drivers/zkteco.mjs,
     the device's own TCP protocol on port 4370, Comm Key supported) every 5 minutes and sent to
     `POST /api/device/v1/attendance/punches` (a device key with the new ability `attendance`); the first run sends the
     last 62 days. A device without a network: its `attlog.dat` from a USB drive at `POST /attendance/file`. Both keep
     a punch once (`zk:<user>:<epoch>`, unique per clinic). The driver only reads; it never clears the device's log,
     writes users or sets its clock. Only the user number and the time leave the device.
   - `app`: «ثبت ورود / خروج» on «حضور من», taken only from an address or IPv4 range the manager listed («نشانی فعلی
     من» fills the one in use), at most one tap a minute.
   - `finto`: Finto's web service (`https://attapi.finto.ir/api/v1/custom`, header `token`, the token sealed with
     APP_KEY and never sent back): the worker reads `/persons` and `/{from}/{to}/timesheet` every hour, from the start
     of this Persian month (the last month too in the first 7 days), into `attendance_days`. Finto computes each day;
     the report shows it as it is and corrections are made in Finto. `FINTO_URL` overrides the address.
2. People: a device number or a Finto person is matched to a colleague in settings (`attendance_people`); matching a
   device number moves its earlier punches to the colleague.
3. The month (`domain/attendance/report.ts`, Persian months): expected time is the colleague's weekly hours, else the
   clinic's, less the clinic's closed blocks and the colleague's leave; punches pair in order (in, out, in, out);
   lateness counts from the shift's start once it passes the clinic's grace (10 minutes by default, a common office
   tolerance); a day with an odd punch is «خروج ثبت نشده»; a day not over yet is never absent; a day before attendance
   was first switched on (`started_on`) counts only when it has punches (a device's log reaches back), else it is
   «پیش از شروع», so switching on mid-month does not make the earlier days absences.
4. Corrections: a manager adds a missed punch or voids a wrong one, both with a reason; a voided punch stays visible
   and never counts. Audit: `attendance.settings`, `attendance.person_matched`, `attendance.punch_added`,
   `attendance.punch_voided`, `attendance.file_imported` (never the Finto token).
5. Pages: «حضور و غیاب» (`attendance.index`, the manager's month, in the menu once it is on), «حضور من»
   (`attendance.mine`, every colleague), settings «حضور و غیاب»; all in the background `setup` file.
6. Tests: server/test/attendance.test.ts (a fake ZKTeco device speaking the protocol, a fake Finto).

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- The ZKTeco driver follows the open pyzk/node-zklib protocol and is tested against a simulator; it needs a run on
  the clinic's real device (firmware differences in the record size are handled: 8, 16 and 40 bytes).
- Finto is tested against a fake built from its document; its `entrances` are undocumented, so only the day totals
  are read. A real token is needed to confirm the field names.
- Overtime counts any time beyond the expected day; the clinic may want a minimum or approval first (phase 5).
