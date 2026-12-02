# 0218 «پروفایل پزشک»

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 6.1)
- Status: accepted. The owner's plan of 2026-11-02 asked for one page per doctor. Its tabs are: today and the week, patients, open work, performance, finance and settings. Links to it come from the calendar, the patient file and «پزشکان». The owner gave the go for all six phases on 2026-11-02.

## Decision
- `GET /doctors/:staff` (`doctors.show`) shows one active doctor of the clinic. Anyone else is 404. The page is guarded by `appointments.view`: whoever sees the calendar may see who the doctors are and what waits on them.
- Each tab is its own request (`?tab=`), and the controller loads only that tab's data (domain/doctors/profile.ts):
  - «امروز و هفته»: today's patients (the same rows as «روز من»), visits booked per day for seven days, leave ahead, and the nearest free time within 14 days for each of the three visit types this doctor booked most in the last 90 days.
  - «بیماران»: patients with an active treatment of this doctor. The page filters them by «بدهکار», «عقب‌افتاده» and «گم‌شده» (the same flags as «پیگیری بیماران»).
  - «کارهای باز»: sessions waiting for the doctor's signature, letters waiting for an answer (theirs, or addressed to them), and their open lab jobs.
- The patient tab shows only a «بدهکار» badge, never an amount. Money stays on the finance tab (phase 6.3).
- Links: the doctor's name heads each calendar column, the treatment's doctor on the patient file, and «پروفایل» on each card of «پزشکان».
- The page sits in the `setup` build file, because it is opened from a name and not as a first page.

## Decided by the development team under the owner's go 2026-11-02; to review
- The nearest free time is searched for 14 days and only for the doctor's three usual visit types.
- «نوبت با این پزشک» opens the calendar on that day. The booking sheet is not opened from the profile.
