# 0014 — Patient files in Ortho Core's metered storage

- Date: 2026-10-25 (roadmap phase 2.4; owner's choice the same day: Core storage on the server's disk only for now)
- Status: accepted (extends 0002: files stay encrypted with the clinic's APP_KEY)

## Context
Storage is a package (Core's decisions/0008 and 0009). Core counts each clinic's stored bytes
against its quota, so the clinic must store new files there.

## Decision
- A new patient file is sealed with the clinic's APP_KEY as before, then sent to Core's
  `/api/v1/files` for the clinic's billing account; the document keeps `core:<id>` as its path.
- Core is used only when this server is connected to Core and the clinic's wallet is connected.
  Otherwise, and whenever Core cannot be reached, the file goes to this server's disk as before,
  so an upload is never lost to a Core outage.
- A full quota stops the upload with a message pointing to «بسته‌ها».
- Files already on disk stay there and keep working; nothing is moved.
- Settings → «بسته‌ها» shows how much the clinic stores and its quota.

## Consequences
- Core only ever holds ciphertext; losing the clinic's APP_KEY still loses the files.
- Files kept on disk during an outage are not counted in Core; a later phase may move them.
- If saving the document fails after Core stored the file, the file stays in Core unused (rare;
  it counts against the quota until removed).
