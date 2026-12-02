# 0125 — Rotating the data key without changing APP_KEY

- Date: 2026-11-01 (phase 11.10)
- Status: accepted. Decided by the development team under the owner's go 2026-10-31; to review.

## Context
Every sealed field (national code, notes, medical answers, letters, clinical details and others) was
sealed with one key derived from APP_KEY. APP_KEY must never change, because changing it makes every
value unreadable. So the key that protects the data could never change either. Rotating "APP_KEY"
was deferred in phase 0 for that reason.

## Decision
- **Envelope keys.** `data_keys` holds random 256-bit data keys. Each is wrapped (AES-GCM) with a
  key derived from APP_KEY (`data-keys:wrap`). APP_KEY stays the same; only the data key rotates.
- **Format.** New values are `v2:<key id>:` + iv | tag | ciphertext with the current data key.
  `v1:` values (APP_KEY's own key) are read as before, forever. With no data key, nothing changes.
- **Every process knows a key before anyone seals with it.** A new key is current five minutes after
  it is made. The web server and the worker reload the list every minute, and a one-shot command
  loads it once. So no process can meet a value sealed with a key it has not loaded.
- **Commands.** `ortho-clinic-cli key:rotate-data` makes a key. `ortho-clinic-cli key:reseal` moves
  every older value to the current key.
- **What re-sealing finds.** It walks every text column of every table with a one-column primary
  key, found from the schema. A registered list would miss a sealed column added later.
  - It changes a value only when it opens and is still what was read; an edit made meanwhile wins.
  - Text that only looks sealed (a note starting «v1:») does not open, is counted and left alone.
- **Out of scope.**
  - Blind indexes stay on APP_KEY's index key, so a lookup still matches old rows.
  - Sealed files keep APP_KEY's file key (`OCF1`). Re-sealing every file would rewrite all of the
    storage, including Core's metered copies, for little gain.
  - Patient links' signatures stay on APP_KEY's key too.
- **Keys are never deleted.** A backup restored later must still open.

## Consequences
- A leaked data key exposes only the values sealed with it, and only until a rotation and re-seal.
  Anyone holding both the database and APP_KEY can still read everything, as before. The keys are
  wrapped, not separate secrets.
- APP_KEY is still the one thing to keep off the server. Losing it still loses everything.
- A future change of APP_KEY would only need to re-wrap the `data_keys` rows, but it would also need
  the files, the indexes and the links moved first. That stays out of scope.
