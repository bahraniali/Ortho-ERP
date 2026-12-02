# 0202 — Care team: several doctors on one treatment

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 6)
- Status: accepted. Owner 2026-11-01: some treatments are done by several doctors (an implant by a surgeon
  and a prosthodontist, a root canal and its restoration by two people); the plan asked for roles in the
  service, a person per role on the treatment, each stage with its role's person, and each role's share in
  the doctors' earnings. Phase 6 is done when one implant item gives two correct earnings.

## Decision
- A service's definition may name a team (`team`, at most 6 roles): a role's name, its share of the
  treatment's money in the earnings (all shares add up to 100), the specialty it is usually filled from,
  and the process stages its person does (a stage belongs to one role at most). No roles = one doctor,
  exactly as before. Edited on the service page («تیم درمان»), versioned with the service.
- `treatment_team` (migration 0169) holds who fills each role of a treatment; the roles themselves stay
  in the treatment's service version. The first role leads: its person is `patient_treatments.clinician_id`,
  so every screen that reads the treatment's doctor keeps working. «درمان جدید» asks a person for each
  further role; the treatment page shows the team and lets `treatments.manage` change it
  (`treatments.team`, audited `treatment.team_updated`).
- Booking: a stage a role does is offered with that role's person (`stageDoctor`); any other stage with
  the treatment's doctor. Reception may still pick anyone (decisions/0194).
- Earnings: every ledger row of a team treatment is shared by the roles' shares, whoever saw the visit; a
  role without a person leaves its share with the lead. Signed actions and material cost stay with the
  doctor who signed the session. Decided by the development team under the owner's go 2026-11-01; to review.
