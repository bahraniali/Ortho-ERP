# 0235 The consultation's page is its home; leads leave the patients list

- Date: 2026-11-03 (the work on «بازطراحی پروندهٔ لید و مسیر مشاوره در CRM», phase 3)
- Status: accepted. On the decision cards of 2026-11-03 the owner chose «صفحهٔ مشاوره در CRM» as the consultation's
  home and «نه، فقط بورد CRM» for leads in the patients list. In the discussion the owner added that only people with no started
  treatment stay out of the list.

## Context
A consultee (someone who came only to ask, decisions/0135) had a light record and was listed under «بیماران». Opening
them showed a record of mostly empty tabs. The consultation's work (the «مشاوره و تشکیل پرونده» treatment, with OPG
before the visit and the advance after it) sat in «درمان‌ها» beside real treatments, also for a former patient.

## Decision
- **Patients list.** `/patients` lists only records with a file number, so the «مراجعه‌کننده‌ها» tab is gone. A line
  says how many consultees the same search finds and links to «سرنخ‌ها».
  - The picker and the header search (`patients.search`) still find consultees and mark them «لید». Booking and
    payments need the record.
- **Opening a consultee.** `GET /patients/:id` for a record without a file number that has a lead redirects to its
  newest lead's page (`consultationHome`). That covers search, the calendar, the cash desk and call cards, which all
  link the record. `?file=1` opens the light record itself, which the lead page links. A consultee without a lead
  opens the record as before.
- **The consultation's trail on its page** (domain/crm/consultationFile.ts, Components/rare/ConsultationTrail.tsx):
  - the visits booked for the lead;
  - the open steps of the running consultation treatment, with the record's own step cards, booking included;
  - documents, offers and payments since the lead was opened. Offers need `offers.manage` or `payments.record`, and
    payments need `payments.record`, as on the record.
- **Out of «درمان‌ها».** When the person has a consultation page, the record leaves out the consultation treatments,
  their steps and any bundle left empty. The process engine is unchanged; only where the steps show moved. A
  consultation started without a lead keeps its steps on the record.
- **One line on the timeline.** A finished consultation adds «مشاورهٔ <درمان>: <نتیجه>» with the reason, so a former
  patient's record keeps its story.

## Decided by the development team under the owner's go 2026-11-03; to review
- The redirect picks the newest lead, whatever its status, so a lost consultation still opens on its page until a
  treatment starts and the person gets a file number.
- Documents, offers and payments count "since the lead was opened" (offers: still open or valid past that day). This
  keeps a former patient's old work off a new consultation's page.
- No KPI counted consultees as patients, so none changed.

## Consequences
- Phase 4's report reads the same leads; the patients list and the board no longer overlap.
