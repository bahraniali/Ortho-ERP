# 0312 Companion treatments in a path, one patient's own path, providers who are not doctors

- Date: 2026-11-11 (owner's ask and go 2026-11-11: «بعضی از نوبت‌های یک درمان، باید به یک درمان دیگه یا خدمت دیگه
  متصل بشه … باید بشه که در فرآیند یک درمان در حال انجام، مرحله ای رو کم یا زیاد کرد»; «موافقم. انجام بده»)
- Status: accepted. Builds on 0287 (each treatment owns its path), 0296 (sessions), 0298 (plan order gates) and
  0305–0306 (the treatment file and its contract annexes).

## Why
Photography is a visit of orthodontics in time (at the start and at the end) but not in work: it has its own
provider, its own price and its own account. A clinic also needs to change one running treatment, for example a
doctor who wants scaling before the next adjustment, without touching the treatment's settings or other patients.

## Decision
1. **«درمان همراه» (companion treatment), a stage kind `linked`.** It names another active treatment of the clinic
   (`linked.service`, never the owner itself), whether the path waits for it (`wait`, default on) and whether it is
   free as part of this treatment (`included`, default off). Reaching the stage starts the companion for the same
   patient (treatments/linked.ts `startLinkedTreatment`) and moves on at once; the stage is never worked by hand.
   In «جلسه‌های درمان» it is «جلسه از درمان دیگر» (a session `link_<n>` with `link`); a path still needs one session
   of its own.
2. **Money.** A companion is priced at its default level ×1 and becomes its own row in the treatment file with a
   contract annex and a one-instalment cash plan; «رایگان، جزو همین درمان» gives it no price, plan or annex.
3. **Waiting.** While a waiting companion runs, every appointment stage of the parent carries the blocking
   prerequisite «منتظر <name>» (`linked:<id>`, policy prerequisites like 0298's plan order, overridable as
   clinical). When it completes or stops, open appointment stages of the parent get reception's booking task.
4. **Provider.** The companion's own doctor: the only one allowed for that treatment, else picked at booking.
5. **One patient's own path («تغییر مسیر این بیمار»).** On a running treatment's card the doctor adds a step (a visit
   of this treatment or a general one, or a companion) now, before an upcoming stage or at the end; removes an
   upcoming stage with one way on; or passes an open stage with no booked visit. The changed map is saved as a
   process version with status `personal` and a negative `version_no` (migration 0278), pinned to that instance
   only, so «latest» and «published» readers never see it. Each change has a reason and is audited
   (`treatment.path_changed`); removing a step never changes the price (finance adjusts by hand).
6. **Who changes it.** The doctor (clinician or owner role, with the clinician switch) only; anyone else who works
   stages sends a suggestion that becomes the treatment doctor's task (`treatment.path_suggested`).
7. **Providers who are not doctors.** An assistant may now be «درمانگر» (`staff.is_clinician`): appointments,
   «روز من» and «کارکرد من», with no doctor powers. `Membership.isProvider` is the switch; `isClinician` now means a
   doctor (the switch and a doctor role, `DOCTOR_ROLES`), and doctor-only surfaces (letters' signer, Space and
   Ortho.ir links, the patient app's doctor, the lab desk) check it.

## To review
Decided by the development team under the owner's go 2026-11-11; to review:
- one level only: a companion's own path cannot start another companion;
- when the companion's insurance choice is required, it starts «بدون بیمه» (reception can change the cover);
- the companion's starter is the person who reached the stage, else the parent's starter, else the clinic owner;
- a step added «همین حالا» runs beside the open stages and never blocks the main path.

## Consequences
- patient_treatments has `parent_treatment_id`, `parent_stage_instance_id` (unique: one companion per stage) and
  `holds_parent`; process_versions.version_no is a signed INT.
- Process lists filter `personal` versions out; running treatments still move only through their own instance.
