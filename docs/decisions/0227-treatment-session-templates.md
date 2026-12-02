# 0227 Session templates belong to each treatment

- Date: 2026-11-03 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار»)
- Status: replaced by 0296 (2026-11-09): a form's fields became an action of the treatment and its presets the session's starting values. Stage 2 of the plan the owner approved on 2026-11-03 («بله، هر ۳ مرحله»), from the owner's «الگوهای درمان منتقل بشه به هر درمان… امکان ساخت فیلد فرم‌ساز برای هر درمان». Replaces where decisions/0060 kept templates (clinical preferences); the session aids of 0060 stay.

## Decision
- **Templates live in the treatment's definition** (`session_templates`, clinical/templateShape.ts).
  - A template has a key, a name, and a form whose fields are built like the action catalogue's (choice, multi, number with unit, text, jaw, teeth). Each field may have a default and may be marked «از جلسهٔ قبل» (`carry`).
  - It may also add catalogue actions with the values it fixes. These are checked against the clinic's catalogue when the draft is saved.
  - The treatment page has a new tab «فرم‌ها و الگوها» that holds the start form and the templates.
- **At the session**, only the treatment's templates are offered, from its current published version. A session without a treatment offers none.
  - A template's form is recorded as one action, `tpl_<key>`, so the list, the signature, «مثل دفعهٔ قبل» and the summary work unchanged.
  - The action keeps the treatment version it was written with (`clinical_actions.service_version_id`, migration 0185), so a later change to a template never rewrites a recorded session.
  - Its sentence names each value by its field's label.
- **Starting values** layer as decisions/0059 does, with the template's own defaults in the catalogue's place:
  1. the template's defaults;
  2. the clinic's and the doctor's preferences (the doctor's per template come in stage 3);
  3. the treatment's answers under the same key (e.g. the appliance);
  4. «از جلسهٔ قبل»: the latest value recorded under that key by any of the treatment's templates, so the screw plan set at delivery reaches the check.
- **Ready templates** for every ready treatment (services/readyTemplates.ts), from the plan's table: consultation, fixed orthodontics, aligner, children's orthodontics, restorative, endodontic, extraction, scaling.
  - New clinics get them with their ready treatments.
  - «درمان‌های آماده» gives an existing clinic the ones it lacks. A template is matched by key, and a catalogue action the clinic does not offer is left out.
- **The old templates move**: once, at start (`moveSessionTemplates`), the clinic's and each doctor's templates go into the clinic's fixed orthodontics (else its first orthodontic treatment). A doctor's template keeps the doctor's name in its title, and the preferences lose their templates.
  - «الگوهای جلسه» is gone from the clinical preferences page.
  - The templates are written into the current version and draft in place, since templates only shape later sessions.

## Decided by the development team under the owner's go 2026-11-03; to review
- A doctor's old private template becomes a template of the treatment, visible to every doctor, named with its author.
- A field marked «از جلسهٔ قبل» takes the last value under the same key from any template of the treatment, not only from the same template.
- Template changes reach running treatments' next sessions (not only treatments started later), unlike the start form.
