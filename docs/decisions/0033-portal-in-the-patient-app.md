# 0033 — The patient portal moves into the patient app (clinic side)

- Date: 2026-10-25 (phase 3 of the roadmap: entry points)
- Status: accepted; points marked "decided by the development team under the owner's go 2026-10-25;
  to review" were taken without asking, as the owner said to build to the end
- Number: 0033 (0032 left to the Ortho.ir section built at the same time; renumber at merge if needed)
- Design: the phase-3 note «Moving the clinic's patient portal into my.ortho.ir» (docs/portal-move.md
  in the p2-8 worktree)

## Context
Owner's decision 2026-10-25: patients use my.ortho.ir. The clinic's web portal (`/portal`), the
reminder page (`/r/<token>`) and the waitlist offer page (`/w/<token>`) move into the app, and
links already sent by SMS keep working. The app has no server: every call goes to ORTHO Lab,
which forwards clinic calls to `/api/app/v1` (decisions/0025).

## Decision
- **Signed-link screens through the lab** (`http/appLinks.ts`): `GET /api/app/v1/links/r/:token`,
  `POST .../confirm`, `POST .../cancel`, `GET /links/w/:token`, `POST .../accept`, `POST .../decline`.
  They call the same functions as the clinic's pages (`reminderView`, `confirmFromReminder`,
  `cancelFromReminder`, `offerView`, `acceptOffer`, `declineOffer`); each answers JSON, the
  actions the fresh view. The lab signs these calls with its bridge token carrying `scope: 'link'`,
  `account_id: 0` and an empty mobile; the clinic accepts a link token only there and an account
  token never there. The signed link token stays the permission; a link of another clinic is 404.
  Limits as on the pages (60 views, 20 answers per 10 minutes) per patient address, which the lab
  sends in `X-Client-Ip` (read only after its token is checked). Audit lines carry the link's
  clinic and the patient's address.
- **What the app lacked** (`http/appApi.ts`):
  - documents: `GET /documents` (list without payment receipts, plus the kinds a patient may send),
    `GET /documents/:id` (bytes, `no-store`, audited `document.viewed`), `POST /documents?kind=&title=`
    (raw body, 16 MB, stored encrypted, pending until staff accept it);
  - card-to-card: `GET /visits/:id/pay` (what is owed, the clinic's card), `POST /visits/:id/pay/card`
    `{tracking_code, card_last4?}` → 201 `{payment_id}`, `POST /payments/:id/receipt` (raw body);
    `/home` now says `card_payment` and `person`;
  - the waitlist join/leave was already there (decisions/0025).
- **Guardians** (decided by the development team under the owner's go 2026-10-25; to review): the
  design note's recommendation, "several patients per account", without a new table.
  `GET /people` lists the attached patient (full rights) and, as the web portal does, the patients
  whose record or guardian row carries the account's mobile, with the guardian's rights. Any call
  may send `X-Clinic-Patient: <id>` to act for one of them (`PortalIdentity.appRights`); a person
  not in the list is 404. The lab vouches for the mobile (the account's own, proven at sign-in).
  This changes decisions/0025's "the attached patient only": a guardian could already do the same
  in the web portal with an SMS code to that mobile.
- **The switch** `PATIENT_LINKS_IN_APP` (+ `PATIENT_APP_URL`, default https://my.ortho.ir), in
  `.env` and in the clinic's Core settings list (`domain/system/coreSettings.ts`), off by default
  until the app's screens ship:
  - on: new links are `<app>/r/<clinic>.<token>` and `<app>/w/<clinic>.<token>`
    (`domain/portal/patientLinks.ts`, `reminderLink(clinicId, …)`, `offerLink(clinicId, …)`);
    messages that pointed to `/portal` point to `<app>/`; `GET /r/:token` and `GET /w/:token` of a
    genuine link answer 302 (409 + X-Inertia-Location for Inertia) to the same token in the app,
    a forged one stays 404; `GET /portal`, `/portal/login` and `/portal/clinics` go to `<app>/`;
    the POST routes and `/portal/pay/callback` stay so a page open during the switch still works;
  - off: everything works as before.
- **`<clinic>` in the link is the clinic's numeric id** (decided by the development team under the
  owner's go 2026-10-25; to review): the design note asked for "the clinic's public slug on the
  lab", but the lab has no slug; it already keeps this id for each app account
  (`patient_accounts.clinic_id`) and puts it in every bridge token. The token is unchanged and
  never re-signed, so an old link and a new one are the same permission.

## Consequences
- The lab must add the forwards (`/api/patient/links/{r,w}/:token[...]` with a link-scoped token
  and `X-Client-Ip`; documents and receipts as bytes; `X-Clinic-Patient` passed through) and the
  app the screens, before the team turns the switch on.
- Core's settings schema for `clinic` needs `PATIENT_LINKS_IN_APP` (boolean) and `PATIENT_APP_URL`
  (address); until then they are set in `.env`.
- Multi-clinic patients still need one app account per clinic (the lab's account has one clinic).
- The web portal's pages can be removed one release after the switch is on everywhere.
