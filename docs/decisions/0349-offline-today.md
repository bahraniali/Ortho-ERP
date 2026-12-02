# 0349 «امروز» without internet: an encrypted, read-only copy on the device

- Date: 2026-11-15 (owner's decision 2026-11-15 on the decision card: «امروز» readable without internet, read-only;
  today's list kept encrypted on the phone and cleared at sign-out; booking without internet stays off).
- Status: accepted.

## Why
During the 2026 internet shutdown in Iran (70+ days) reception still has to see who is coming today. The clinic's
server is reachable only over the internet, so the device itself must hold the day's board. Writing offline is not
offered: a check-in or a booking made offline and sent later could double-book a time another desk took meanwhile.

## What is stored, and where
- Each time «امروز» opens or its board changes online (the board's stamp, decisions/0051), the page copies, field by
  field (`client/src/lib/offline/today.ts`), today's board: units and who sits on them, the doctor's queue, who is in
  the clinic, who is on the way and who has left, each with time, patient name, unit (chair), doctor, kind/type,
  status and the appointment's own short note. Never medical alerts, mobiles, national codes, the patient's sealed
  notes, ids or links.
- The copy lives in IndexedDB (database `ortho-clinic-offline`, `lib/offline/vault.ts`), sealed with AES-GCM 256
  (random IV per save) under a key WebCrypto generated as non-extractable and stored beside it as a CryptoKey: page
  code, including ours, can use it but never read its bytes. Readable in the record: only the scope (clinic id and
  user id), the day and the save time. Never localStorage, never plain text. One copy per device.
- What this protects against and what not: the copy cannot be read as text from the browser's files or copied off
  the device with its key; someone who can use the unlocked phone's browser while the copy exists can see today's
  board, as the owner accepted (that person could also see it online, the session is the same browser's).

## When it is deleted
- «خروج» deletes the whole database (copy and key) before signing out (`lib/offlineWipe.ts`).
- On every page, the copy is deleted unless it belongs to the signed-in clinic and person (`lib/offline/boot.ts`):
  an expired session's login page, a switch of clinic or person all remove it.
- It expires at the end of its day in Tehran: read or kept on another day, it is deleted first.

## The service worker
- `/sw.js` (`server/src/http/controllers/offline.ts`), registered after the first paint at idle time from the
  background `setup` file (first load unchanged: 218 → 219 KB, limit 230), only for a signed-in staff member.
- It precaches the `/offline` shell, fetched without cookies and rendered by `renderShell` with no shared props, so it
  can hold nobody's data (a signed-in visit to /offline is sent to «امروز»), plus the build files the shell names.
- A page navigation goes to the network; only when the network itself fails is the shell drawn (page
  `OfflineToday`), which reads the copy and shows «بدون اینترنت — آخرین به‌روزرسانی ساعت …» with no links or buttons;
  it reloads when the connection returns. An in-app page change that fails with no answer becomes a full load of
  that address, so the worker can answer it; partial reloads and form sends are never redirected.
- It never caches /api, Inertia JSON or any other page's HTML; /portal pages never fall back to the staff shell. Its
  cache is named after the build and is dropped on the next release's activation.

## Verified
Server tests (`server/test/offlineToday.test.ts`) and a Chromium run on a seeded clinic: «امروز» online, offline
reload and opening `/` show the board read-only; the record has no plain name, no mobile or alerts, the key is not
extractable; sign-out leaves `indexedDB.databases()` empty; a copy of an earlier day is deleted and not shown.
