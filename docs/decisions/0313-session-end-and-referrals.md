# 0313 The end of a one-visit treatment's session, and «ادامه با درمان دیگر»

- Date: 2026-11-11 (owner's ask 2026-11-11: «درمان‌های تک جلسه‌ای، در پایان یک جلسه به اتمام نمی‌رسند … اگر پزشک یا پذیرش
  گزینه اتمام درمان را انتخاب نکرد، گزینه نوبت بعدی بعنوان تسک برای پذیرش ثبت شود»; «در میان درمان تک جلسه ای پزشک متوجه
  می‌شود که ادامه درمان نیازمند درمان‌های دیگر است … یا به متخصص ارجاع می‌دهد (داخلی یا خارجی) یا خودش …»; go on the
  proposed design with «ممکنه نیاز باشه بیمار بعد از ارجاع دوباره پیش همین دکتر برگرده، اگر چنین باشه باید پیگیری انجام بشه»)
- Status: accepted. Builds on 0296 (sessions), 0298 and 0305 (the treatment file), 0091 (internal letters), 0312.

## Why
A single-session treatment ended with its first signature, though a filling or a scaling often needs another visit.
And a doctor who finds mid-session that the tooth needs root canal, a post or a crown had no way to say so from the
chair: the next treatment, a referral to a colleague or to another clinic, and the patient's return were all by word.

## Decision
1. **A single-session treatment always may go round again.** Its generated path offers «جلسهٔ دیگر» beside «پایان
   درمان» (sessionShape.ts `pathSessions`; the stored list is unchanged, so conditions read as before). The «ممکن است
   بیمار دوباره بیاید» switch is gone. Existing paths that follow their sessions get the loop at the next start (the
   start-up apply of decisions/0297); running treatments keep their version.
2. **The signature picks «جلسهٔ دیگر» unless the doctor chose «پایان درمان»** on a path with one visit going round
   (treatments/sessionEnd.ts `defaultOutcome`), and going round gives reception the task «نوبت جلسهٔ بعد …»
   (`stage:<sid>:book`, closed by the booking). A patient never booked falls into «پیگیری بیماران» as before.
3. **«درمان تمام شد» on the treatment's card** (`treatments.finish`, `stages.work`): the desk ends such a treatment
   when its open visit can end the path and has no visit booked; audited `treatment.finished`.
4. **«ادامه با درمان دیگر» on the session page** (`sessions.continue`, a doctor or the manager):
   - «خودم» and «همکار در مطب»: a row of the patient's file (plans.ts `addFileRow`, origin `session`) with that doctor,
     priced at the treatment's default level and ordered by the file's rules; reception gets the row's task to agree
     and start it, or «همین حالا شروع شود» starts it at once (all or nothing);
   - «همکار در مطب» and «مطب دیگر» are a `treatment_referrals` row (migration 0279): the colleague gets a task;
     reception gets the external one's follow-up task due in 14 days, and closing it records the referral as done;
   - «بیمار برمی‌گردد»: while the referral is open the referring treatment's visits wait («منتظر ارجاع …», fact
     `referred:<id>`, overridable as clinical); when it is done (the colleague's treatment completed, or the desk closed
     the external task) or cancelled (the row declined, the treatment stopped), reception gets the task to book the
     return: on the referring treatment's open visit, else as its own task (`referral:<id>:return`).
5. The letter itself stays in «نامه‌ها» (decisions/0087, 0091); the referral only follows the patient.

## To review
Decided by the development team under the owner's go 2026-11-11; to review:
- the next-session task is made only for a path with one visit stage (single-session treatments and a repeated
  one-session list), not for orthodontic monthly visits, which reception books at the desk;
- the external follow-up is due after 14 days (`FOLLOW_UP_DAYS`);
- a row the doctor adds is priced at the treatment's default level; reception changes the level in the file;
- «همین حالا» starts with no instalment plan; reception records it in «مالی».

## Consequences
- Single-session paths get a new published version at the next start.
- tasks.ts loads the referrals module only when an external referral's task is closed (no import cycle at start).
