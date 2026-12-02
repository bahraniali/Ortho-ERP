# 0036 — Recorded contracts with Ortho.ir and the lab; «اتصال اپ» on the patient page

- Date: 2026-10-25 (owner's go 2026-10-25 to close out phase 3). Details below decided by the
  development team under the owner's go 2026-10-25; to review.
- Status: accepted. Changes the client of 0032 (the «ارتو» panel) to Ortho.ir's real
  `/api/v1/app`; adds tests to 0034 (lab desk) and 0035 (people/lookup); adds a patient-page action
  to 0016/0019 (the patient app).

## Context
The «ارتو» panel (0032) and the lab desk (0034) were built against in-repo fakes while the other
side was built in parallel. Checked against the real APIs, the lab desk agreed, but the Ortho.ir
client disagreed in many places: profile, schedule and booking settings are wrapped
(`{ professional|clinic }`, `{ scheduleConfig }`), Ortho.ir's strict schemas refuse extra keys
(a clinic's province and city, a booking `reason`), an affiliation is asked by `doctorId` (not a
medical code), answered with `action` (not `decision`), errors are `422 { errors: [{ path, message }] }`,
reviews and stats had other shapes, booking dates are instants, leads come in pages, and some
dates are Jalali display strings. A hand-written fake can only repeat the author's guess.

## Decision
- **Recorded contracts, one file per pair, identical copies in both repos.** The provider records
  real answers of its API into a JSON file and, on every test run, checks that its answers keep the
  recorded status and shape (keys and value types, not values):
  Ortho.ir's docs/integrations/clinic-app-contract.json (its test/clinicAppContract.test.ts) and the
  lab's docs/clinic-desk-contract.json (its server/test/clinicDeskContract.test.ts). The clinic keeps
  copies in server/test/fixtures/ and runs its real client against a server that answers only with
  the recorded exchanges (test/orthoIrContract.test.ts, test/labDeskContract.test.ts): the clinic
  must send exactly the recorded request and read every field it shows. Why not in-process: the
  repos do not share code or a database, and the products talk over HTTP only.
- **The clinic follows Ortho.ir's documented contract** (`domain/ortho/orthoIrApp.ts`,
  test/fakeOrthoIr.ts rewritten to it): the wrappings and fields above; a medical code is looked up
  with `GET /doctors?q=` before asking (Ortho.ir now matches Persian and Latin digits alike);
  `422` field errors land on the form under the form's names (the `scheduleConfig.` prefix dropped);
  Ortho.ir's English `403`s become the clinic's own Persian page states; bookings are asked for
  whole Tehran days (`to` exclusive); leads follow `nextSince` up to ten pages; dates that are not
  ISO are shown as given (`faDateOrText`).
- **«اتصال اپ».** On the patient page's app card, reception makes a pairing code
  (`POST /patients/:patient/app/pair-code`, route `app.patients.pair_code`,
  `domain/app/pairing.ts`) through the lab's `POST /api/clinic/v1/patients/:account/pair-code`.
  The dialog shows the eight digits (Persian, 4+4), a QR code of the lab's `link` and a countdown;
  an expired code offers «کد تازه». Shown and allowed only with the «اپ بیمار» (`app`) module, for
  a patient already linked to a lab account, with `patients.manage`. Why the `app` module and not
  a new one: every lab-account link of a patient is made under it (0016). Audited
  `app.pair_code_made` with the account and expiry, never the code (it opens the patient's data).
- **QR on the server** with `qrcode-generator` 2.0.4 (MIT, no dependencies) as an SVG data URL:
  nothing is fetched from a third party and the CSP already allows `img-src data:`. Only the lab's
  http(s) link is encoded; any other answer is a 503.

## Consequences
- A change to either API fails a test on one side; the two copies of a contract file must change
  together (re-record with `CONTRACT_WRITE=1` on the provider, then copy).
- No migration. The kit was re-synced at the same time (dependency checks are `depends_<name>`).
