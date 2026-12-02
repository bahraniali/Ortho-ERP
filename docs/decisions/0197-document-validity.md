# 0197 — A document's validity is judged when a treatment starts

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 2.1)
- Status: accepted. Owner's rule 2026-11-01: an OPG serves a new treatment for at most six months;
  an expired document is not a gap by itself, only when a new treatment starts with it or a doctor
  asks for a new one; one valid document serves every treatment. The other defaults were decided by
  the development team under the owner's go 2026-11-01; to review.

## Decision
- Each kind has a validity: `always`, `treatment` (each treatment needs its own), or months.
  Catalogue defaults (`DEFAULT_VALIDITY`): OPG, cephalometry, hand-wrist and periapical 6 months; CBCT
  12; photos and scans 3; contract, consent, guardian consent and treatment plan per treatment;
  everything else always. A clinic changes them on «انواع مدرک» (`document_kinds.validity`,
  migration 0165).
- One rule in domain/patients/documentValidity.ts: a counted document serves a treatment when its day
  (taken, else filed, shown «تقریبی») is at most the kind's months before the treatment's first day. A
  treatment not started yet, the first-visit check and the clinic's automation rules judge against
  today. A `treatment` kind counts when filed for that treatment, or filed on the patient on or after
  the day it started.
- `document:<kind>` facts, the treatment's document slots (with `stale` and `newest`), the first-visit
  check and the completion engine all use it, so they never disagree.

## Consequences
- A running treatment never turns red because its OPG aged.
- A doctor's request for a new document is phase 2.2 (decisions/0198).
