# 0038 — Smile's signature covers the whole call and a single-use nonce

Date: 2026-10-25. Status: accepted; decided by the development team under the owner's go 2026-10-25;
to review (phase 4 review, finding 3).

## Context

Ortho Smile's calls to `/api/smile/v1/:action` (decisions/0037) were signed over
`timestamp + "\n" + raw body` only. A captured call could be sent again within its five minutes,
and its body could be sent to another action. Every action was idempotent or read-only and the
bodies differ, so the harm was small, but the gap had no reason to stay.

## Decision

- **Canonical string, one field per line**, kept close to Core's admin scheme
  (`ortho-core-admin-v1`): `ortho-smile-clinic-v1`, timestamp (Unix seconds), nonce, method,
  path with its query as sent (`/api/smile/v1/leads`), hex SHA-256 of the raw body.
  `X-Smile-Signature` = hex HMAC-SHA256(SMILE_SECRET, that string). No actor line: Smile calls as
  itself, not for a person.
- **Nonce** in `X-Smile-Nonce`: 16 to 64 URL-safe characters (Smile sends 16 random bytes,
  base64url), taken once: `INSERT IGNORE` on the primary key of `smile_nonces` (migration 0038),
  after the signature and time check so unsigned calls write nothing. Rows older than 11 minutes
  are deleted as calls arrive. A replay answers 401 `replayed`.
- **No transition period.** The old scheme is refused at once: Smile is not in production yet
  (the PHP app is) and both sides change in the same phase; deploy them together.
- **Shared test vector**: secret `smile-clinic-test-vector-secret-0123456789`, timestamp
  `1761400000`, nonce `AbCdEfGhIjKlMnOp0123`, `POST /api/smile/v1/leads`, body
  `{"clinic_id":1,"ref":"smile:ld_vector"}` →
  `b17304f92f860f41d04c41d452f6ede269c9c818a7d0c40f4eb55a684c3f70f0`, checked by
  server/test/smileApi.test.ts here and Smile's server/test/leads.test.ts.

## Consequences

- `smile_nonces` is a system table without `clinic_id`, like `web_sessions`: nonces belong to
  Smile's link, not to a clinic.
- A clinic behind a proxy that rewrites the path would fail every call; the clinic runs at its
  own host (/srv/ortho-clinic), so the path Smile signs is the path Express sees.
