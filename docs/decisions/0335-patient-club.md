# 0335 Patient club: points, levels and rewards

- Date: 2026-11-13 (phase 3 of the plan of 2026-11-13, owner's «نسخه‌های قابل ساخت و بدون نیاز به من رو شروع کن»)
- Status: accepted.

## Why
The plan asks for points for what the clinic wants from a patient (coming on time, paying on time, bringing a friend
who starts treatment, answering the survey), levels, and rewards given as a discount or a free service, shown in the
patient app, built on the existing «تشویق و جریمه» (decisions/0080) rather than beside it, and off until the clinic
switches it on.

## Decision
1. «باشگاه بیماران» in settings (`settings.manage`, the full clinic): on/off, the points of each event and the levels
   (`club_settings`, migration 0291; starting values in shared/club.ts). Off by default. Switching it on stamps
   `enabled_at`: only what happens after it earns.
2. The worker (`runClub`, domain/club/earn.ts) gives points once per subject (`club_points`, unique per clinic):
   - `visit:<id>`: the patient was checked in no later than 10 minutes after the visit's start;
   - `installment:<id>`: an installment due since the club opened was paid in full by the end of its due day;
   - `referral:<lead>`: a lead a patient referred (decisions/0112) became a patient who started a treatment; the
     referrer earns;
   - `survey:<id>`: an answered survey.
   It looks back at most 60 days, like «تشویق و جریمه». An event the clinic set to 0 earns nothing.
3. The balance is the sum of the ledger; the level follows points earned (spending never lowers it).
4. Rewards (`club_rewards`): a discount (rials) or a free service; switched off, never deleted. The record's money tab
   shows the club to whoever takes money (`payments.record`) with «خرج امتیاز» (`patients.club.redeem`): the points
   are spent under the patient's row lock. A discount becomes a reward suggestion in «تشویق و جریمه» (`rule_id` 0,
   labelled «جایزهٔ باشگاه بیماران»), so it reaches the ledger only through finance's approval; a dismissed one gives
   the points back (`refund:<suggestion>`). A free service is given at the desk.
5. The patient app reads `GET /api/app/v1/club` (`{enabled:false}` while off). Audit: `club.settings`,
   `club.reward_saved`, `club.redeemed`.
6. Tests: server/test/club.test.ts; browser scenario «۸» in e2e/tests/8-patient-club.spec.ts.

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- The starting points (10, 20, 200, 10) and levels (0, 500, 1500) are guesses for the clinic to change.
- «On time» is 10 minutes after the start, by the check-in; the clinic cannot change the 10 minutes yet.
- Points never expire, and a level is not lost; an expiry can be added if the owner wants one.
