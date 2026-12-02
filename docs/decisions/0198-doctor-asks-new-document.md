# 0198 — A doctor can ask for a new document; older files stop counting

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار», phase 2.2)
- Status: accepted. Owner's rule 2026-11-01: a document is lacking when a new treatment starts with an
  expired one (decisions/0197) or when a doctor asks for a new one.

## Decision
- «نسخهٔ تازه» on a treatment's document slot (route `patients.documents.request`, roles with
  `patients.manage` or `clinical.draft`) records a row in `document_requests` (migration 0166).
- The latest request per kind is a floor in documentValidity.ts: documents of that kind taken before it
  stop counting, for every treatment, until a newer one is filed. The kind becomes required on every
  active treatment, so stage gates and the completion engine ask for it.
- Files are never hidden or deleted; requests stay as history (audit `document.requested`).
