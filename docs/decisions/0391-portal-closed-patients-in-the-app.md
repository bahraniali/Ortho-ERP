# 0391 The clinic's web portal is closed: every patient uses the patient app

- Date: 2026-12-18 (owner's decision 2026-12-18, D2 «درگاه بیمار کلینیک بسته شود و همه به my بروند؟»: «بله، بعد از
  رفع خطای خواهر و برادر»; the sibling fix is 0389).
- Status: accepted. Replaces the switch of 0033.

## Context
0033 moved the portal's functions into the patient app (my.ortho.ir) behind `PATIENT_LINKS_IN_APP`, off by default. The
identity audit found the portal still live: sign-in by an SMS code to any mobile on a patient or guardian row, full
rights to every record with that mobile, and its writes open. Two patient sign-ins meant two answers to "who is this".

## Decision
1. `PATIENT_LINKS_IN_APP` is gone (config, Core settings list): what it turned on is the only behaviour. New reminder
   and offer links are `<app>/r/<clinic>.<token>` and `<app>/w/<clinic>.<token>`; messages that named the portal name
   `<app>/`; `GET /r/:token` and `GET /w/:token` of a genuine link send the patient to the same token in the app (a
   forged one stays 404). A value Core still sends for the switch is ignored like any unknown key.
2. `/portal`, `/portal/login`, `/portal/clinics` and every other GET under /portal show one page, `Portal/Moved`: «صفحهٔ
   بیمار به اپ بیمار منتقل شد» with «رفتن به اپ بیمار». Every former portal write (sign-in code, sign-in, clinic choice,
   booking, cancelling, moving, paying, receipts, documents, the waitlist) answers 410 `{message: 'portal_closed',
   app_url}`, or the same page for an Inertia form left open. A portal session left from before is dropped on its next
   request there. No code is made or sent.
3. What stays reachable, each through its own signed link and never through a sign-in by mobile:
   - `/portal/pay/callback`, ZarinPal's return for payments started from the app, a payment link and a deposit; the
     outcome shows on the moved page when no app address came with it;
   - `/pay/<token>` («ارسال لینک پرداخت», 0351), `/l/<token>` (letters), `/tp/<token>` (a treatment file's proposal),
     the deposit, intake, referral and survey links: none of them is the portal and the app has no screen for them yet;
   - `POST /r/:token/confirm|cancel` and `POST /w/:token/accept|decline`: the signed link is the permission for its one
     visit or offer, as in the app's own link screens.
4. Checked against my (docs/portal-move.md and src/, read only): visits, booking, moving, cancelling, the waitlist,
   online and card-to-card payment with a receipt, documents, a guardian's children and installments are all in the
   app. What the app does not cover: a mobile known to two clinics (the lab account has one clinic; the lab's
   multi-patient switcher of 2026-12-18 lists accounts, not clinics) and a patient the clinic never attached to the app
   (the bridge answers `not_attached`): both now need the clinic to attach them, and the pairing code is the way in
   without SMS.
5. Removed: the portal's sign-in, home, pay and clinic-choice pages, PortalLayout, SlotPicker and the documents card
   only they used, the clinic's own Reminder and WaitlistOffer pages, `portalClinics` and the mirror's booking-request
   list (`portalBookingRequests`). `domain/portal/portal.ts` stays: the app's bridge uses it.

## Consequences
- Patients not yet in the app lose self-service booking until the clinic attaches them; reception sees «اتصال
  اپلیکیشن» on the record.
- The staff sign-in page still has the line «بیمار یا ولی بیمار هستید؟»; it now lands on the moved page.
- Operator guide: docs/operations/install.md (the switch is gone).
