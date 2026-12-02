# 0205 — «پزشک» treats patients; the staff form asks only the manager

- Date: 2026-11-02 (the work on «یکپارچه‌سازی تعریف درمان», phase 1)
- Status: accepted. Owner 2026-11-02 10:31Z: «کاربر پزشک رو هم باید تعریف کنیم و هم بگیم که درمانگره! این
  دو عملا یکی هستند»; go for all six phases 10:48Z.

## Decision
- `staff.is_clinician` stays, because many queries read it, but it is now derived from the role by
  `treatsPatients` (domain/clinic/setup.ts):
  - «پزشک» (`clinician`) always treats and takes appointments;
  - «مدیر مطب» (`owner`) chooses, because a manager may or may not treat;
  - every other role does not.
- The form in «کادر مطب» shows the switch only for the manager («خودش هم درمان می‌کند و نوبت می‌گیرد»).
  For a doctor it shows a note pointing to «پزشکان».
- Old data stays safe. A non-doctor already marked as treating, for example an assistant who took
  hygiene visits, keeps the mark while their role stays the same, so no booked visit silently loses
  its doctor. The list shows them with a warning, «نوبت می‌گیرد ولی نقشش پزشک نیست». Changing the role
  clears the mark.
