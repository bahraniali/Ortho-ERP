# 0228 Each doctor's own values for the treatments' session templates

- Date: 2026-11-03 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار»)
- Status: accepted. Stage 3 of the plan the owner approved on 2026-11-03 («بله، هر ۳ مرحله»), from the owner's «دکتر برای هر الگو بتونه فیلدهای پیش‌فرض رو تغییر بده». Builds on 0227.

## Decision
- «ترجیحات بالینی من» has a card, «پیش‌فرض‌های من در الگوهای جلسه». It lists every active treatment's published templates that have a form. The doctor sets their own starting value for any field, or leaves it empty to keep the treatment's default.
- The values are stored in the doctor's clinical preferences as `template_defaults`, by treatment code, then template key, then field key. They are checked against each treatment's published template when saved; a template or field since removed is dropped, while a treatment switched off keeps its values for when it comes back.
- Each field shows the treatment's own default beside its label («پیش‌فرض درمان: ۱۴ ساعت»), and the templates are grouped under their treatment.
- **Values only**: a doctor never adds, removes or reshapes fields; the treatment page does (owner's ask: «فیلدهای پیش‌فرض رو تغییر بده»).
- Layering at a session, lowest first:
  1. the template's default;
  2. the doctor's own value, applied only when the session is that doctor's;
  3. the treatment's same-key answer;
  4. «از جلسهٔ قبل».
  So the patient's last value still wins over a doctor's habit.
- The clinic's row holds none: the treatment page is the clinic's default for its templates.

## Decided by the development team under the owner's go 2026-11-03; to review
- A doctor's value sits under the treatment's same-key answer (e.g. the appliance chosen at «درمان جدید»), so a patient's own treatment always wins.
