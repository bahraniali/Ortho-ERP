# 0046 — The patient app's chat and photos get their own permission and are audited

- Date: 2026-10-30 (phase 0 «اعتماد» of the alpha plan; the owner's go the same day)
- Status: accepted

## Context
Any signed-in staff member could open the patient-app desk: patients' chat, emergency reports and
treatment photos. These are part of the patient's record, but unlike the record, opening them left
no trace. Anyone with `tasks.view` could also write tasks for other people.

## Decision
- **`app.messages`** guards the whole patient-app desk (`/app/*`: to-do, inbox, emergencies, photos,
  live events). By default the clinician, reception and assistant roles have it. Finance does not,
  because it has no reason to read patients' chat. Each clinic can change this (decisions/0045).
- **`tasks.manage`** writes a task for someone. `tasks.view` still sees and completes one's own and
  one's role's tasks. By default the clinician and reception roles have it.
- **Audit**:
  - `app.chat.viewed` when a chat is opened (the open page's polling with `after` is not a new look);
  - `app.photo.viewed` for a full photo or an emergency photo (thumbnails in the review list are not);
  - `app.photos.downloaded` for a set's ZIP.
