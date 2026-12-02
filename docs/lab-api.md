# Clinic API — the contract between Ortho Clinic and ORTHO Lab

Decision (owner, 2026-10-24): Ortho Clinic (repo Ortho-Management-System) is the doctor's central
dashboard. The lab server keeps the patient app's data and API (`/api/patient`) unchanged and exposes
this JSON API to Ortho Clinic at `/api/clinic/v1`. A doctor who has no lab or Smile sees only the
«اپ بیمار» module in Ortho Clinic. Patients are created once, in Ortho Clinic; an aligner order sends
the record and its documents to the lab without a second upload.

## Who owns what

| Data | Owner | Notes |
|---|---|---|
| Doctor and staff identity, sign-in | Ortho Clinic | Lab matches/creates its doctor row by mobile (`domain/clinic/doctors.ts`) |
| Patient record (name, mobile, treatment, appointments) | Ortho Clinic | Lab stores `clinic_id` + `clinic_patient_id` on `patient_accounts`; changes flow Clinic → Lab only |
| App data: wear, care log, photos, chat, incidents, kids stars | ORTHO Lab | Clinic reads/writes through this API |
| Aligner order, documents, production | ORTHO Lab | Created from the Clinic record through this API; status read back |
| Packages (capacity) and payment | ORTHO Lab billing (existing invoices/ZarinPal) | Clinic shows offers, calls buy, redirects to the payment URL it gets back |
| Lab staff screens (production, finance, shipping) | ORTHO Lab panel | Unchanged |

## Authentication

Every request: `Authorization: Bearer <token>`. The token is HS256 `header.payload.signature`
(base64url), signed with the shared secret `CLINIC_API_SECRET` (lab `.env`) = `LAB_SECRET` (clinic
`.env`). Lifetime 5 minutes. Claims (`server/src/http/clinic/auth.ts`):

```json
{ "iss": "ortho-clinic", "clinic_id": 3, "clinic_name": "مطب دکتر …",
  "mobile": "09121234567", "name": "دکتر …", "role": "doctor" | "secretary" | "owner",
  "actor_name": "منشی …", "iat": 1700000000, "exp": 1700000300 }
```

`mobile`/`name` are the doctor the call is about; `role`/`actor_name` are who acts. The lab resolves
the doctor (creating a doctor user with role `doctor` on first sight) and puts `ClinicActor` on
`req.clinic`: `{ clinicId, clinicName, doctorId, doctorUserId, doctorName, role, actorName }`.

Errors: `401 {error:'unauthorized'}`, `403 {error:'forbidden'}`, `404 {error:'not_found'}`,
`422 {error:'validation', fields:{...}}`, `409 {error:'<reason>'}` (e.g. `no_capacity`).
Secretaries may do everything except change packages and app settings (`403`).

Sub-routers (each its own file in `server/src/http/clinic/`, mounted in `clinicApi.ts`):

## /patients — `clinic/patients.ts`

- `GET /patients` → `{ patients: PatientRow[] , capacity: { total, used, free_aligner } }`
  PatientRow: `{ account_id, clinic_patient_id, name, mobile, treatment_type, plan_source: 'order'|'clinic'|'self',
  tier: 'full'|'basic', wear_hours_7d, last_photo_at, unread_messages, open_incidents, last_seen_at, finished_at }`.
  `tier` = `full` when the patient is an Ortho Lab aligner case or inside the doctor's package capacity, else `basic`.
- `POST /patients/attach` `{ clinic_patient_id, mobile, name, locale?, treatment_type: 'aligner'|'fixed'|'retainer'|'removable_kids',
  plan?: Plan }` → `{ account_id, invited: boolean, tier }`. Creates or links the `patient_accounts`
  row (by mobile), sets `doctor_id`, `clinic_id`, `clinic_patient_id`, writes the plan, sends the SMS invitation
  (existing `invitePatient` path). A number that already has a personal account is linked, its data kept.
  `409 no_capacity` when the doctor's package is full and the patient is not an aligner lab case: nothing is linked and
  Clinic shows the buy prompt (owner's decision 2026-10-24: a patient of a doctor without capacity keeps a personal account).
- `GET /patients/:account` → `{ profile, plan, timeline, care_log, kids, photo_sets, appointments, incidents, tier }`
  (reuse `domain/patient/overview.ts`, `profile`, `timeline`, `careLog`, `kidsState`, `photoSetsOfAccount`).
- `PUT /patients/:account/plan` `Plan` → `{ ok: true }`. Plan: `{ treatment_type, aligner_total?, aligner_days?, stage_anchor?,
  stage_anchor_date?, brush_minutes?, elastics?, screw_turns?, retainer_plan?, retainer_nights?, kids_since? }`
  (same fields `savePersonal`/`setCarePlan`/retainer use). Types as the lab checks them: `elastics` is changes a day (1–6) or
  null, `brush_minutes` 2–4, `retainer_plan` an array of stages `{ hours, nights, weeks }` (one of hours 8–23 or nights 1–7;
  only the last stage open-ended). The clinic's form sends one open stage: full time = 22 hours, else nights a week
  (`toLabPlan` in domain/app/patients.ts). 422 field keys inside an attach body carry the `plan.` prefix; the clinic strips it.
- `PUT /patients/:account/instructions` `{ instructions: [{ title (≤120), body (≤4000) }] }` (≤20) → `{ ok: true }`: the
  doctor's own instructions, sent whole and shown in that order under Treatment in the patient app; a changed non-empty
  list pushes «دستور تازه از پزشک». `POST /patients/attach` takes the same `instructions` as a starting list.
- `PUT /patients/:account/finish` → `{ ok: true }`: treatment finished; frees package capacity, account moves to retainer mode.
- `DELETE /patients/:account/link` → unlinks from the clinic (account becomes personal; data kept).
- `POST /patients/:account/pair-code` → `{ code: '<8 digits>', expires_at, link }` (decisions/0036, «اتصال اپ»): a
  single-use code, ten minutes, a new one voids the older; the patient types it in the app («کد مطب دارم») or scans a
  QR code of `link` (`https://my.ortho.ir/p/<code>`). Clinic side `domain/app/pairing.ts` (`makePairCode`), route
  `app.patients.pair_code`; the clinic validates the answer strictly and never stores or logs the code.
- `GET /patients/:account/messages?after=<id>` → `{ messages }`; `POST /patients/:account/messages` `{ body }` → `{ message }`
  (sender name = `actor_name`); `PUT /patients/:account/messages/read` → `{ ok }`.
- `GET /settings` / `PUT /settings` (doctor, owner only) → `ClinicFeatures` JSON of `domain/patient/features.ts`
  plus new fields other changes add (`emergencyPhone`, `urgentSms`, `kidsRewards`).

## /packages — `clinic/packages.ts`

- `GET /packages/offer` → `{ min_quantity, max_quantity, presets: [10,30,100], months: [12], tiers: [{ up_to, unit_price }] , currency: 'IRT' }`
  (a custom package priced by tiers, like the lab's indirect-bonding custom package: `domain/billing/customPackages.ts`).
- `GET /packages/mine` → `{ active: [{ id, quantity, used, starts_on, expires_on }], capacity: { total, used, free_aligner } }`.
- `POST /packages/buy` `{ quantity, months, callback_url }` → `{ invoice_id, amount, payment_url }` (lab billing + ZarinPal; or
  `{ invoice_id, amount, card_transfer: {...} }` when online payment is off). Doctor/owner only.
- Capacity rule: `used` = linked accounts with `finished_at IS NULL` and no open Ortho Lab aligner case; aligner lab
  patients are free and never counted. When `used >= total`, new attaches get `409 no_capacity`; existing stay. A package
  past `expires_on` + 30 days stops counting.

## /incidents — `clinic/incidents.ts`

- `GET /incidents?status=open|all` → `{ incidents: [{ id, account_id, patient_name, kind, severity: 'low'|'urgent', note, photo_id, created_at, status: 'open'|'seen'|'scheduled'|'closed' }] }`
- `PUT /incidents/:id` `{ status }` → `{ incident }`. Photo: `GET /incidents/:id/photo`.
- Patient side (in `/api/patient`): `POST /incidents` (multipart: kind, severity, note, photo?), `GET /incidents`.
  Urgent incidents also SMS the clinic's `emergencyPhone` when `urgentSms` is on (owner's decision 2026-10-24).

## /photos — `clinic/photos.ts`

- `GET /photos/sets?account=` → `{ sets }`; `PUT /photos/sets/:set/review` `{ review: 'ok'|'retake', note? }`;
  `GET /photos/:photo/file`, `GET /photos/:photo/thumb` (320px), `GET /photos/sets/:set/zip`.

## /events — `clinic/events.ts`

- `GET /events?after=<id>` → Server-Sent Events: `event: message|read|incident|photos|wear`, `data: { id, type, account_id, at, ... }`, with `id:` for
  resume (`?after=` or `Last-Event-ID`; a first `event: hello` says `{ after, gap }`, `gap: true` = older events fell out of the 500-event
  buffer, refresh your lists). `message` carries `message: { id, from_patient, author, body, read, created_at }`; `read` carries `by: 'patient'|'clinic'`.
  A comment line every 25 s keeps the line open through nginx. The lab's in-process event bus (`domain/patient/events.ts`) also feeds the
  patient app's `/api/patient/events` (bearer header or `?token=`) and the lab panel's `/patient-app/events` (session).

## /cases — `clinic/cases.ts`

- `POST /cases` `{ clinic_patient_id, account_id?, patient: { name, mobile?, birth_date?, sex? }, service: 'aligner', notes?,
  documents: [{ name, mime?, kind?, url | base64 }] }` → `201 { case_id, code: null, status: 'draft', created: true, missing: [{ field, message }] }`.
  Creates the lab case draft for this doctor through the normal intake, stores the documents on it (base64 or an https URL,
  15 MB each; the bytes are sniffed and must be JPG/PNG/WebP/PDF/STL — they are stored, never opened), sets
  `cases.ortho_clinic_id` + `cases.clinic_patient_id`, and with `account_id` links that patient-app account to the case's
  patient (`tier: full`, free of the package). `kind` is a document key of the service (`scan`, `photos`, `opg`, `ceph`);
  without it the lab guesses from the name and type. Idempotent: the same `clinic_patient_id` with an open draft answers
  `200 { …, created: false }` with the existing case.
- `GET /cases?clinic_patient_id=` → `{ cases: [{ id, code, status, step, phases, waiting_doctor, clinic_patient_id, submitted_at, due_date, updated_at }] }`
  (`step` is the doctor-facing status line; without the filter, all of the doctor's cases).
- `GET /cases/:id` → the row above plus `service, patient, account_id, notes, documents: [{ id, kind, label, name, ext, size, review_status, review_note }],
  required_documents: [{ kind, label, required }], missing`, and since 2026-11-15 `order_status`: the case in the clinic's
  words (`submitted`, `review`, `planning`, `approved`, `production`, `shipped`, `delivered`, `cancelled`; never a lab-only
  state), which the clinic's periodic sync stores (clinic decisions/0352, lab decisions/0015; recorded as `case.detail.production`).
- `POST /cases/:id/documents` `{ documents: [...] }` → `{ document_ids, …detail }`; allowed while the case is a draft or open.
- `POST /cases/:id/submit` → `{ case_id, code, status: 'active', submitted_at }`; `422 { error: 'validation', fields }` while something is missing.
- Any case of another doctor is `404`.

### Pushed case states: the lab → `POST <CLINIC_URL>/api/lab/v1/case-status` (owner's decision 2026-11-15)

When a case that came from Ortho Clinic (`ortho_clinic_id`) reaches a new state in the clinic's words (as `order_status`
above; drafts are never pushed), the lab's queue sends, after the change committed and never inside the lab user's save:
`{ event_id: uuid, case_id, code, status, step (the doctor-facing status line), reached_at (ISO instant) }`.
- Auth: `Authorization: Bearer <HS256 token>` signed with the shared secret (the lab's CLINIC_API_SECRET = the clinic's
  LAB_SECRET), `iss: ortho-lab`, `aud: ortho-clinic-lab` (never good on `/api/app/v1`, nor an app token here), `clinic_id`,
  `body_sha256` (hex SHA-256 of the exact body bytes), `iat`, `exp` ≤ 5 minutes.
- Answers: `200 { ok: true, duplicate }` (the same `event_id` again is `duplicate: true` and changes nothing), `401` bad token
  or body, `404 { message: 'unknown_case' }` (no order of that clinic has the case), `422 { message, errors }`.
- The clinic records each state with its time (`lab_order_steps`), never moves an order back for an older `reached_at`, and
  tells the ordering doctor and reception (`lab.step`; shipped or delivered also `lab.shipped`). The lab retries no answer,
  5xx, 408 and 429 eight times over about three hours; any other 4xx ends the event (a clinic without the route answers 404).
  The clinic's periodic sync of `GET /cases/:id` stays the fallback.
- Recorded by the clinic: its server/test/fixtures/lab-status-contract.json = the lab's docs/clinic-status-contract.json.

## /people/lookup — who a newcomer is at the lab (decisions/0035)

Asked once, when someone signs in at the clinic through Core and has no user there yet. The token
is HS256 with the same secret but **no clinic or doctor claims**:
`{ iss: 'ortho-clinic', aud: 'people.lookup', sub, mobiles, iat, exp }` (60 s). The lab must mount
this route **before** the middleware that resolves (and creates) the doctor, and must never create
anything for it.

- `POST /people/lookup` `{ sub: <Core public_id>, mobiles: ['09…', …] }` →
  `{ doctor: { lab_doctor_id, mobile, name, active } | null, secretary_of: [{ lab_doctor_id, mobile, name, active }] }`.
  Match by `users.core_sub = sub` first, else by any of the mobiles. `doctor` is set when that user
  has a `doctors` row; `secretary_of` lists the doctors in `doctor_delegates` for that user.
  `mobile` is the number the lab keys the doctor on (the clinic creates the doctor's user with it).
  Inactive doctors may be sent with `active: false`; the clinic ignores them.
- Errors: `401` bad token. A `404` (route missing) is read by the clinic as "not at the lab".
- Clinic side: `lookUpLabPerson` in `server/src/domain/lab/people.ts`; fake in `domain/lab/fake/people.ts`.
- The token is checked byte for byte against a fixed vector in both repos (the clinic's
  test/labDeskContract.test.ts, the lab's test/clinicPeople.test.ts).

## Contract fixtures (decisions/0036)

The lab records real answers of the desk, account, people/lookup and pair-code calls in its
docs/clinic-desk-contract.json (its server/test/clinicDeskContract.test.ts, `CONTRACT_WRITE=1` to
re-record) and checks on every run that its answers keep those shapes. The clinic keeps an
identical copy, server/test/fixtures/lab-desk-contract.json, and maps every recorded answer with
its own client (server/test/labDeskContract.test.ts). Change both copies in the same pair of PRs.

## Clinic side (Ortho-Management-System)

- `server/src/domain/lab/client.ts`: `lab(actor).get/post/put/del(path, body)`; drivers `LAB_DRIVER=http|fake|off`
  (`LAB_URL`, `LAB_SECRET`). `fake` answers from `server/src/domain/lab/fake/` in tests. `off` hides the modules.
- Modules per clinic: `clinics.modules` JSON `{ app: boolean, lab: boolean }`; without `lab`, the lab order screens are hidden;
  without `app`, the patient-app screens are hidden. A doctor's mobile in Clinic is the key to the lab.

## /lab (owner's scenario S6, 2026-10-25)

Amounts are the lab's tomans (`currency: 'IRT'`); the clinic converts to rials. Deciding and paying: `doctor`/`owner` only.

- `GET /lab/services` → `{ services: [{ code, name, category, summary }] }`.
- `GET /lab/plans/awaiting` → `{ plans: [{ proposal_id, version_no, case_id, code, clinic_patient_id, patient_name, price, published_at }] }`.
- `GET /lab/cases/:case/plans` → `{ awaiting, plans: [{ id, version_no, status, treatment_summary, limitations, duration_weeks, upper_stages,
  lower_stages, animation_url, price, installments, doctor_note, published_at, decided_at }] }`.
- `POST /lab/cases/:case/plans/:plan/decision` `{ decision: approve|question|revision|reject, body?, idempotency_key? }` → same as GET plans.
- `GET /lab/finance[?clinic_patient_id=]` → `{ invoices: [{ id, number, title, status, total, paid, due, case_id, case_code, clinic_patient_id,
  issued_at, installments }], payments, credit }`.
- `POST /lab/invoices/:invoice/pay` `{ callback_url }` → `{ invoice_id, amount, payment_url }` or `{ ..., payment_url: null, card_transfer }`;
  the lab returns the doctor to `callback_url?invoice=<id>&status=paid|failed`.


## Case desk and the doctor's account (phase 3, decisions/0034)

The lab's doctor panel moved here; the full contract and parity table are in the lab's docs/clinic-api.md.
Called from `domain/lab/desk.ts` and `domain/lab/account.ts`; the fake lab plays them in `domain/lab/fake/desk.ts`.

- Case: `GET /cases/:id/view`, `PUT /cases/:id/order`, `DELETE /cases/:id`, `POST /cases/:id/messages`,
  `GET /cases/:id/documents/:doc/file`, `DELETE /cases/:id/documents/:doc`, `POST /cases/:id/records-supplied`,
  `/revise`, `/reorder` (→ `{ case_id }`), `/unapprove`, `/action-sets/:set/decision`, `/batches/:b/approve`,
  `/batches/:b/request-date`, `/shipments/:s/delivered`, `GET /cases/:id/plans/:plan/animation`. Files come back as bytes
  (`labFile`, ≤ `MAX_LAB_FILE_BYTES`).
- Account: `GET /lab/account`, `POST /lab/packages/buy`, `POST /lab/invoices/:i/card` (receipt as base64),
  `POST /lab/installments/:n/credit`, `/lab/addresses` CRUD, `GET|PUT /lab/preferences`, `GET|POST /lab/support`.
- `GET /cases` rows now also carry `patient_name`, `service` and `unread`. A lab `403` (secretary) becomes a Persian 403 here.
- `POST /people/lookup` (token audience `people.lookup`): who a newcomer already is at the lab (used by decisions/0035).

Clinic routes (all `patients.view`, 404 without the lab module): `lab.index`, `lab.cases`, `lab.doctor`, `lab.cases.show`,
`lab.cases.order`, `lab.cases.submit`, `lab.cases.destroy`, `lab.cases.messages`, `lab.cases.documents.upload|show|destroy`,
`lab.cases.records`, `lab.cases.revise`, `lab.cases.reorder`, `lab.cases.unapprove`, `lab.cases.plans.decide|video`,
`lab.cases.actions.decide`, `lab.cases.batches.approve|date`, `lab.cases.shipments.delivered`, `lab.account`, `lab.packages.buy`,
`lab.invoices.card`, `lab.installments.credit`, `lab.addresses.store|update|destroy`, `lab.preferences`, `lab.support`.

## The other direction: the patient app into the clinic, `/api/app/v1` (owner's scenario S7, 2026-10-25)

ORTHO Lab serves the patient app; for a patient attached to a clinic it forwards visits, booking and paying to the
clinic (decisions/0025). Each call: `Authorization: Bearer <token>`, HS256 with the same shared secret, claims
`{ iss: 'ortho-lab', aud: 'ortho-clinic-app', clinic_id, account_id, mobile, iat, exp }`, `exp - iat` ≤ 300 s.
The clinic answers 401 for a bad token and 404 `not_attached` when the account is not a patient of that clinic.
Booking, moving and the waitlist answer 403 `module_off` for a clinic without the full clinic. Errors: 422
`{ message, errors }`, else `{ message }`. Amounts are rials.

- `GET /home` → `{ clinic: { name, phone }, booking, online_payment, visits, to_book, waitlist, installments }`
  (`visits` and `to_book` as the clinic's portal shows them; `installments`: open ones of active plans with `plan`).
- `/home` also returns `journey` (decisions/0109), «مسیر درمان من»: `[{ treatment, earlier_done, steps: [{ label,
  text, state: 'done' | 'current' | 'upcoming', done_on }] }]`, one per active treatment, newest first. `text` is
  the clinic's note for the patient at that step (may be null); `upcoming` steps are the usual path, not a promise.
- `GET /stages/:stage/slots[?start=YYYY-MM-DD]` → `{ stage, range, next, days: [{ day, label, times }] }`.
- `POST /visits` `{ stage_instance_id, day, start, idempotency_key? }` → 201 `{ id }` (200 for a repeated key).
- `POST /visits/:visit/cancel` → `{ ok }`; 422 when the clinic's cancel rule has closed.
- `GET /visits/:visit/slots`, `POST /visits/:visit/move` `{ day, start }` → `{ id }` (the new visit).
- `POST /visits/:visit/pay` and `POST /installments/:installment/pay` `{ return_url }` → `{ url }` (the gateway).
  `return_url` must be on LAB_URL's origin or one of `LAB_APP_ORIGINS`; after the gateway the patient lands on
  `return_url?payment=paid|paid_late|checking|failed[&ref=<ref id>]`.
- `POST /waitlist` `{ appointment_id | stage_instance_id }` → 201 `{ id }`; `DELETE /waitlist/:entry` → `{ ok }`.
- `/home` also returns `booking_lock` (decisions/0078): null, or `{ level: 'warn' | 'block', message, amount,
  installment_ids }` when an installment is overdue. At `block`, `POST /visits` answers 422 (field `start`) until it is
  paid; emergencies are booked at the desk and never locked. `POST /booking-lock/pay` `{ return_url }` → `{ url }`:
  «پرداخت برای نوبت», the gateway for the oldest overdue installment (422 `payment` when none is left); call `/home`
  again afterwards, another may still be overdue.
- «پیشنهاد درمان» (decisions/0188): `GET /offers` → `{ offers: [{ id, group_id, service, teeth, valid_until, chosen: null | { level,
  plan }, options: [{ level, label, description, total, discount, plans: [{ key: 'installments' | 'single', label,
  payments: [{ label, amount, after_days }] }] }] }] }`, the open offers in the patient's words (rials, never the clinic's
  share or profit). `POST /offers/:offer/choose` `{ level, plan }` → the same list; 422 `level` / `plan` for a choice the
  offer does not give, 422 `offer` once it is no longer open, 403 for a guardian without «پرداخت», 404 for another
  patient's offer. The desk then starts the treatment from the offer. Offers with the same non-null `group_id` were
  made together (decisions/0190): show them as one offer with the sum of the chosen totals. Since decisions/0307 the
  clinic makes no new offers; this lists those made before until they expire.
- «پروندهٔ درمان» (decisions/0307, what replaced new offers): `GET /file` → `{ file: null | { id, total, rows: [{ id,
  service, teeth, state: 'proposed' | 'accepted', periodic, level, chosen_in_app_at, total, options: [{ level, label,
  description, total, chosen }] }] } }`, the open file's rows not yet started, put off or declined, in the patient's
  words (rials before the insurer's part, never the clinic's share or profit); `periodic` marks orthodontics, paid on its
  own terms. `options` is empty when a row offers one level. `POST /file/rows/:row/choose` `{ level }` → the same; 422
  `level` for a level the row does not offer, 422 `row` once it is no longer open, 403 for a guardian without «پرداخت»,
  404 for another patient's row. The desk then starts it from the file.

### The portal in the app (decisions/0033)

- `/home` also returns `person` (`{ patient_id, name, relation, can_book, can_pay }`, who the call acts for) and
  `card_payment`.
- `GET /people` → `{ people: [{ id, name, relation, can_book, can_pay, attached }] }`: the attached patient first,
  then the children (or others) whose record or guardian row carries the account's mobile. Send
  `X-Clinic-Patient: <id>` on any call to act for one of them (guardian's rights apply: 403 for a missing right);
  404 `not_yours` for anyone else.
- `GET /documents` → `{ documents, kinds: [{ value, label }] }`; `GET /documents/:id` → the file's bytes
  (`Content-Type` of the file, `Cache-Control: private, no-store`); `POST /documents?kind=&title=` with the file
  as the raw body (images and PDFs, ≤ 16 MB) → 201 `{ id }`. The bridge must pass bytes both ways.
- `GET /visits/:visit/pay` → `{ due, submitted, status, due_at, methods: { zarinpal, card: { number, holder } | null, cash } }`;
  `POST /visits/:visit/pay/card` `{ tracking_code, card_last4? }` → 201 `{ payment_id }`;
  `POST /payments/:payment/receipt` with the image as the raw body → `{ ok }`.
- Signed-link screens, **no account**: the lab signs with `{ ..., clinic_id: <from the link>, account_id: 0,
  mobile: '', scope: 'link' }` and sends the patient's address in `X-Client-Ip`. The app's link is
  `<app>/r/<clinic_id>.<token>` or `<app>/w/<clinic_id>.<token>`; the lab forwards `<token>`:
  - `GET /links/r/:token` → `{ clinic, visit: { first_name, type, when, status, status_label }, upcoming,
    confirmed_by_patient, can_cancel, cancel_hours }`; `POST /links/r/:token/confirm` and `/cancel` → the fresh view
    (422 `errors.visit` when no longer possible);
  - `GET /links/w/:token` → `{ clinic, offer: { first_name, type, when, until, status, status_label, replaces },
    can_answer }`; `POST /links/w/:token/accept` and `/decline` → the fresh view (422 `errors.offer` when gone).
  - 401 for an account token here (and for a link token anywhere else), 404 for a forged, stale or other clinic's
    link, 429 past 60 views or 20 answers per 10 minutes per address.
