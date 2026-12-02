# 0234 The CRM board of consultations, and «مشاورهٔ تازه» for a former patient

- Date: 2026-11-03 (the work on «بازطراحی پروندهٔ لید و مسیر مشاوره در CRM», phase 2)
- Status: accepted. The owner asked to track the consultation on a CRM board, with the two kinds of consultation
  (a newcomer and a former patient), and gave the go for all phases on 2026-11-03 («عالی. ادامه بده.»).

## Context
«سرنخ‌ها» was a filtered list: one status at a time, no sense of where the pipeline stood. The new-lead form asked
for nine fields while reception is on the phone. A former patient asking about new work (e.g. cosmetic after
orthodontics) had no way in but a hand-made lead, and booking the consultation meant leaving the lead for the
calendar.

## Decision
- **Board by default.** `/leads` shows the board (`leadBoard`, Components/rare/LeadBoard.tsx); `?view=list` keeps
  the old list with its status tabs.
  - Columns: the four open steps («تازه»، «در تماس»، «نوبت مشاوره»، «در تصمیم») side by side, then the three
    outcomes. «شروع درمان» and «انصراف» show the last 30 days (`BOARD_RECENT_DAYS`); «درمان در آینده» shows all.
  - A card shows the treatments, the source, the booked consultation's time (or the follow-up/return day, red
    when due), the mobile and who follows it up. «بیمار قبلی» marks a former patient's consultation.
  - On a wide screen a card is dragged to another step. Dropping on «درمان در آینده» or «انصراف» opens the reason
    form; nothing is dropped on «شروع درمان». On a phone one column shows at a time, picked from chips.
  - Tag and search filter the board too. At most 200 cards per column.
- **Four fields first.** «سرنخ تازه» asks name, mobile, source and treatment (`quick` in LeadForm); «جزئیات بیشتر»
  opens description, labels, follow-up day, owner and note. Editing shows everything.
- **«نوبت مشاوره» on the lead.** The lead page books a `consult` visit with the booking sheet. A lead without a
  record gets its light record first (`convert` with `book: true` returns to the lead with `?book=1`), since a
  visit needs a patient. A booked visit shows on the lead instead of the button.
- **«مشاورهٔ تازه» on the record.** `POST /patients/:patient/consultation` (`startConsultation`) opens a lead linked
  to the record, named and numbered from it, with the treatments and source picked in a small form. It is refused
  while the patient has a live consultation; the record then shows «مشاورهٔ باز» linking to it.
- **Former patient kept on the lead.** `leads.former_patient` (migration 0190; `returning` is reserved in MariaDB)
  is set when the lead is opened from, or linked to, a record that already has a file number. The record's file
  number alone cannot tell it later, because a newcomer gets one at their first treatment. Existing leads were
  filled from the record's `became_patient_at`.

## Decided by the development team under the owner's go 2026-11-03; to review
- The board's column names are shorter than the lead page's («در تماس» for «تماس گرفته شد», «در تصمیم» for
  «مشاوره شد، در انتظار تصمیم») to fit a column head.
- The board, the calls card and the new-consultation form load with the background file (Components/rare): the
  first page was 2 KB over its 220 KB budget.

## Consequences
- Phase 3 makes the lead page the consultation's home and hides leads from the patients list; phase 4's report
  counts `former_patient` apart.
