# 0195 — «پزشکان»: one page for each doctor's specialty, visit types, hours and leave

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 1.2)
- Status: accepted. The owner asked (2026-11-01) for the doctor role to be separated, with days, hours
  and the treatments each doctor does, and chose on the cards: a doctor is a profile on any user,
  with weekly hours and leave.

## Decision
- Settings → «نوبت‌دهی» → «پزشکان» (`settings.doctors`) lists every active doctor (staff with
  «درمانگر است و نوبت می‌گیرد»): specialty, title, colour, the visit types they take
  (`clinician_types`, decisions/0194), their weekly hours and their leave.
- `staff.specialty` (migration 0164) holds one of `SPECIALTIES` (domain/scheduling/doctorProfiles.ts).
  Phase 5 uses it to split a letter by specialty.
- Hours and leave use the existing routes; «ساعت کاری و تعطیلی» still holds units and whole-clinic
  closures.
- A doctor stays an ordinary account: role and permissions remain on «کادر مطب».

## Consequences
- Hours alternating week by week are out of scope; a doctor's week repeats.
