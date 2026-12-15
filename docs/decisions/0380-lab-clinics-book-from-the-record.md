# 0380 — A lab doctor's clinic books its patients' visits from the record

- Date: 2026-12-15 (owner's launch plan, same day: ORTHO Lab is introduced first, doctors enter at the clinic, the
  clinic's own management stays off at launch, patients follow their treatment in my; owner's choice on the card:
  «یک پرونده سبک در Clinic», one patient record that grows into the full clinic's)
- Status: accepted. Extends 0035 (a lab doctor gets a free clinic with the lab module).

## Context
A lab doctor's clinic (0035) has the lab module and not «مطب کامل». Its patient records already carry lab orders,
and the record's «نوبت» button opened the booking form, but every booking step needed the full clinic, so the form
failed. The launch needs these patients' next visits in the clinic's own table, so the app shows them and nothing
has to be converted when the full clinic is turned on.

## Decision
- The booking steps of the record (`calendar.slots`, `calendar.doctors`, `appointments.store`,
  `appointments.consultation`, `appointments.status`, `appointments.move`, `appointments.undo`) need the full
  clinic **or** the lab module (`needsAnyModule('clinic', 'lab')` in http/router.ts).
- The calendar, the day's desk, visit completion and every other full-clinic screen stay `needsModule('clinic')`.
- Booking goes through the same `bookAppointment` rules (working hours, clinician, overlaps, policies): there is no
  second, lighter booking path.

- The patient-app module is on for such a clinic too (`modulesOfRow`, «امکانات» shows it active `via: 'lab_free'`),
  owner's choice on the card the same day: «رایگان برای بیماران سفارش Lab». ORTHO Lab charges nothing for a record
  it has an order for (its decisions/0017) and still asks the doctor's app package for any other patient, so the
  clinic needs no price rule of its own. This changes 0035, where the app stayed off.

- The patient's record in such a clinic (client Pages/Patients/Show.tsx, `labOnly`): the header keeps «نوبت» and
  editing (no «شروع درمان», «پروندهٔ درمان», «مشاوره» or «نامه»); «خلاصه» opens with the lab orders instead of
  «درمان فعالی ندارد»; the app tab shows without a file number, since such a patient never starts a treatment here.

## Consequences
- These visits are ordinary `appointments` rows; when «مطب کامل» is turned on they are already in the calendar.
- Patients still cannot book from the app in such a clinic (the app's booking stays the full clinic's); they see
  the visits once the app is on for them.
