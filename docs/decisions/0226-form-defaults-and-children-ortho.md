# 0226 Default values in a treatment's start form, and the ready «ارتودنسی کودکان»

- Date: 2026-11-03 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار»)
- Status: accepted. Stage 1 of the plan the owner approved on 2026-11-03 («بله، هر ۳ مرحله»), from the owner's ask «امکان ساخت فیلد فرم‌ساز برای هر درمان… مقادیر پیش‌فرض داشته باشه… خودت متناسب با هر درمان، فیلدهای پیش‌فرض رو بگذار».

## Decision
- **A field of a treatment's form may carry `default`** (services/definition.ts). The schema refuses a default that the field's own type or options would not accept (`cleanValue`, the same check a submitted form goes through).
  - The treatment page shows «مقدار پیش‌فرض» under each field, drawn by the same form control.
  - «درمان جدید» starts the form from the defaults (`formDefaults`); the desk can still change every value. A default only prefills: nothing is saved until the desk starts the treatment.
- **Ready defaults** for every ready treatment (starter.ts, generalSet.ts): jaw «هر دو فک», bracket metal, 18 months, aligner attachments, composite A2, endodontic one canal / irreversible pulpitis, simple extraction, scaling both jaws.
- **New ready treatment «ارتودنسی کودکان»** (`ortho_children`, category ortho): appliance (removable plate, RPE, face mask, headgear, functional, space maintainer, lip bumper), jaw, goal, months; one price level per appliance; OPG, photos and contract; 40% prepay and six monthly installments; visit types «تحویل دستگاه» and «کنترل دستگاه»; process: contract → delivery → monthly check → retention check → recall in 180 days for growth and phase two.
- **«درمان‌های آماده»** (the button that was «افزودن درمان‌های عمومی») adds what is missing and fills ready defaults into the clinic's ready treatments (`fillReadyDefaults`): only where the field key matches, it has no default yet, and the value fits the clinic's own field. The draft and the current version are updated in place, since a default changes no treatment already started; the run is audited.

## Decided by the development team under the owner's go 2026-11-03; to review
- Children's orthodontics is its own treatment, not a level of fixed orthodontics.
- A clinic's own default is never overwritten by the ready one.
