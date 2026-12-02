# 0290 A treatment's lab works

- Date: 2026-11-09 (the work on «یکپارچه کردن تنظیمات درمان», phase 3 of the owner's "one treatment page" plan)
- Status: accepted. The owner decided the shape in the Persian chat on 2026-11-09. Builds on 0203 (lab jobs),
  0211 (one lab and price line per treatment), 0111 (visits that wait for the lab) and 0287 (a treatment
  owns its visits and choices).

## Why
- A treatment's «لابراتوار» tab held one lab and one price line, and every lab job was recorded by hand.
- Removable orthodontics has several works (Hawley, expansion plate, twin block). A complete denture comes
  back several times (bite record, wax try-in, delivery). Nobody could see when a job was late without
  typing its date.

## Decision
- **The treatment's lab works** (`lab` in the definition, `domain/services/labWorks.ts`):
  - `lab.enabled` is «این درمان کار لابراتواری دارد».
  - `lab.works` is «کارهای لابراتواری این درمان». Each work holds:
    - its name and its default lab and price line;
    - its try-in rounds before delivery, each with a name, its days and an «اختیاری» flag;
    - the days of the delivery round (empty means the price line's turnaround);
    - the start answers that pick it (`answers`);
    - the visits after which it is ordered (`order_after`).
  - The tab shows the approximate cost to the clinic beside each work: its price line's price.
  - Presets for common works: پلاک هاولی، پلاک اکسپنشن، توین‌بلاک، روکش (one optional «امتحان»)، پروتز کامل (رکورد بایت ← امتحان مومی).
  - On save and publish, `labWorkErrors` checks each work. Its lab and line must be this clinic's. Its answer
    must be an option of a single-choice start question. Its visits must be the treatment's own visits or the
    general visits it lists.
- **Migration.** `upgradeEveryClinicsLabWorks` runs at startup. It rewrites decisions/0211's `{lab_id, price_id}`
  as one work named after its price line, in place, in each treatment's published version and draft. It is
  idempotent. Older versions read the same way through the schema's preprocess.
- **Which work a patient gets.** In «انتخاب‌ها و قیمت», each option row of a single-choice start question has
  a lab-work select beside its price-level select. The answer is stored as the work's `answers`, the same way a
  price level's answers are stored (`withOptionLevel`, now generic).
  - A work without answers goes to every patient, so a treatment with one work needs no question.
  - The patient page's «کار تازه» starts from the patient's own work (`treatmentLinks`).
- **Per visit.** Each visit card on «ویزیت‌ها» has two settings (`VisitLab`):
  - «سفارش لابراتوار بعد از این ویزیت» picks which works this visit orders. It is saved with the draft.
  - «این ویزیت منتظر کار لابراتوار است» is the visit type's own `needs_lab` switch from decisions/0111, so
    booking keeps reading it from one place. It is saved at once, and the card says so.
- **Booking a visit that waits for the lab.** Booking now also counts the patient's dental lab jobs that are
  not back yet («آماده ارسال» or «ارسال‌شده»), besides ORTHO Lab orders (`awaitedJobs`). For staff this is only
  a warning that names the work and its due day: the booking is never blocked.
- **The signed session orders the job** (`domain/labwork/sessionOrders.ts`, one call in `signSession`).
  - When a session of an ordering visit is signed, each of the patient's works for that visit becomes a job in
    «آماده ارسال». The job carries the work's lab, price line (title and cost), try-ins, delivery days and the
    treatment's doctor.
  - Its due day starts as the first round's days from the signature, and is set again each time the job is sent.
  - Staff confirm and send the job as before, and can change its lab or details.
  - Jobs are unique per `(session_id, work_key)` (migration 0228), so an amendment's new signature never makes
    a second job.
  - A work without an active lab makes no job: there is nowhere to send it.
- **Which version is read.** The works come from the version the treatment started with, like its price, path
  and letters (0211), not from the current published version. Three reasons:
  - the answers and visit codes the works name are that version's own;
  - a later version cannot change what was agreed with a patient already in treatment;
  - the job's lab, price and dates can still be changed on the job itself.
- **Rounds on the job** (`lab_jobs.steps`, `final_days`, `rounds`). Sending a job uses the next planned round's
  days. Going on to a planned round («ارسال برای امتحان مومی») needs no note; an unplanned return still asks what
  to fix.
  - The job page shows the rounds and has «تغییر برنامه» for this patient alone: an extra try-in, other days or
    a later due day (`planJob`, route `labwork.plan`, audited `lab_job.planned`).
  - A remake copies the plan and starts its rounds again.

## Out of scope (later phases)
- The doctor's generated lab order form and its print or link.
- The unified lab board.
- Lab invoices.

## Decided by the development team under the owner's go 2026-11-09; to review
- The works are read from the version the treatment started with (reasons above).
- Several works may be ordered after one visit, for example an upper and a lower plate. All of the patient's
  works for that visit are made.
- The «optional» flag on a try-in only labels it: a work that comes back finished can always be delivered.
- Online booking by the patient stays refused while a job is out, as for ORTHO Lab orders (0111). The patient
  cannot see a warning, and the visit would otherwise be booked before the work arrives. Staff only get the
  warning.
- A job counts as out while it is «آماده ارسال» or «ارسال‌شده»; «رسیده» and «امتحان» mean the work is in the clinic.
- «این ویزیت منتظر کار لابراتوار است» stays on the visit type rather than the treatment's draft. On a general
  visit it applies to every treatment, and the card says so.
- The worker's three-day «lab.not_ready» reminder (0111) still reads only ORTHO Lab orders.
- A job recorded by hand on the patient page starts from the patient's work's lab and line, but not from its rounds.
  Rounds can be added on the job page.
