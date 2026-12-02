# 0168 — Ready-made rules with tappable blanks, one condition language

- Date: 2026-11-01 (the work on «فرآیندساز ساده و مسیر پذیرش»)
- Status: accepted. Phase 4.4 of the new phasing,
  owner's go 2026-11-01 «شروع کن».

## Context
«کارهای خودکار» (decisions/0134) asks a clinic to build each rule from its parts. Most clinics need
the same few: the day-before call for OPG, medical history before the visit, chasing records after
the consultation, overdue installments, the 18th birthday, the first call to a new enquiry. The
rule screen also had its own small condition picker beside the process builder's.

## Decision
- Six ready-made rules (server/src/domain/automation/recipes.ts) shown at the top of
  «کارهای خودکار» as sentences whose blanks are tapped to change (days, visit type, document, role,
  stage, counts) and switched on with «روشن کن» (client/src/Components/process/Recipes.tsx).
- A recipe is a starting definition plus the paths of its blanks; what is saved is an ordinary
  rule, validated the same way, with the recipe's code in `automation_rules.recipe` to show
  «روشن است». A recipe can be added again with other blanks (e.g. one per visit type).
- The texts follow the owner's intake flow (2026-11-01): OPG asked the day before the first visit,
  records chased 7 days after reaching the records stage and again every 3 weeks at most twice,
  then the manager decides.
- The rule form's conditions now use the process builder's sentence editor (decisions/0165),
  limited to the patient's facts (documents, age, medical history), so the clinic learns one way
  of writing a condition.

## Consequences
- «پیگیری مدارک بعد از مشاوره» starts from the starter process's records stage; a clinic that
  renamed or removed it picks its own stage in the blank.
