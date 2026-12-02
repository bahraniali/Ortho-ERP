# 0340 «دانشنامه»: the clinic's and each doctor's book, read by their assistants

- Date: 2026-11-14 (owner's ask 2026-11-14, discussed in «طراحی دانشنامهٔ مطب و پزشکان»; owner's go «با پیشنهاداتت موافقم … فازبندی کن و انجامش بده»)
- Status: accepted.

## Why
Each doctor works their own way: rubber dam or not, a material they trust, an impression technique, things an
assistant must always or never do («کلاه بپوشد»، «دربارهٔ فلان مسئله حرف نزند»). An assistant learnt this by being told,
and the manager could not see whether a new assistant knew it before putting them beside a doctor. The clinic had no
place for its own rules either.

## Decision
1. Two kinds of book (`knowledge_items`, migration 0296): the clinic's (`doctor_id` null), written by whoever holds
   `settings.manage`, read by every active member; and one per doctor, written by the doctor (or whoever holds
   `staff.manage`), read only by the doctor, the staff manager and the assistants assigned to that doctor, because a
   «نباید» line can be private (domain/knowledge/books.ts).
2. On top of each book the «باید و نباید» card (the surgeon preference card and the do/don't pairs of design guides,
   owner's go 2026-11-14): one short sentence per line with an optional «چرا», no links or files, always essential, at
   most seven a side (`MAX_CARD_LINES`) so it stays read. «باید» and «نباید» differ by heading and icon as well as colour.
   The reader confirms the whole card at once («خواندم و رعایت می‌کنم»).
3. Beneath it the notes: text, a link (a video on Aparat, YouTube or anywhere; nothing is uploaded as video, owner's go
   2026-11-14), up to six pictures or PDFs sealed like every file (`knowledge_files`), and optionally the material kind
   or treatment it is about. A note is essential only when marked «ضروری»; each essential note is confirmed on its own.
4. Confirmations (`knowledge_reads`) hold for the version they were given at. A change of an entry's words raises its
   version and the entry shows «تغییر کرده» to readers until they confirm again; «فقط اصلاح نوشتاری» keeps the version.
   The writer's own confirmation moves with their edit. Entries are switched off, never deleted.
5. «اختصاص دستیار» (`assistant_assignments`, `staff.manage`): from the overview or the doctor's book. It is soft (owner's
   go 2026-11-14): the assignment is made even before the assistant has read anything; the answer says how many
   essentials are left and the manager and the doctor see each assistant's progress. An ended assignment is kept.
6. Each reader who has essentials left in a book has one task in «کارهای من» (`knowledge:<book>:<staff>`, source
   `data`, reason «چون نکته‌های ضروری دانشنامه هنوز تأیید نشده است»), linked to the book; it closes by itself when they
   are done, when the entries are removed or when the assignment ends (`syncReadingTasks`).
7. Where the work happens: «آماده‌سازی» shows the card of each doctor of the day and, on each visit, the notes about
   its treatment from the doctor's book and the clinic's; a doctor's lines only to readers of that book
   (domain/knowledge/atWork.ts).
8. Menu: «دانشنامه» for every member of a full clinic. Tests: server/test/knowledge.test.ts; browser scenario «۹»
   (e2e/tests/9-knowledge.spec.ts), with a seeded assistant account.

## To review
Decided by the development team under the owner's go 2026-11-14; to review:
- A person who joins the clinic after an entry was written gets their reading task at the next change of the clinic's
  book, not on joining; their unread count shows on «دانشنامه» meanwhile.
- A doctor's book is per clinic; a doctor working in two clinics writes it in each.
- Other doctors do not see a colleague's book; the reception does not see doctors' cards on «آماده‌سازی».
- No sign-off by the doctor after the assistant's «خواندم» (proposed as optional, not built).
- Files added to a note do not raise its version.
