# Ortho Clinic backup format, version 1

For other software, successor systems and people who need a clinic's data without Ortho Clinic (decisions/0342).
A reference reader that uses only Node.js is `scripts/backup-decrypt.mjs`; Ortho Clinic's own is
`ortho-clinic-cli backup:decrypt` (server/src/domain/backup/reader.ts).

## Two forms

- **Plain layout**: what «دانلود بکاپ» (Settings → «پشتیبان‌گیری» or «دریافت همهٔ اطلاعات مطب») downloads as one ZIP,
  and what the decrypt tools write. No encryption.
- **Encrypted snapshot**: what is kept at a backup place (Ortho Core's storage, S3, SFTP, a folder). Decrypting it
  gives the plain layout.

## Plain layout

| Path | What |
|---|---|
| `manifest.json` | What this is (below). |
| `data/<table>.json` | One table's rows of the clinic, a JSON array, one object per row. Encrypted fields (national code, medical alerts, notes…) are opened; columns ending in `_hash` are left out; dates are ISO 8601 UTC; binary values are base64. `data/clinics.json` is the clinic's own row, `data/staff_users.json` its staff (id, name, mobile). |
| `data/<table>.csv` | The same rows as CSV (RFC 4180, UTF-8 with a BOM so Excel shows Persian; objects as JSON text). |
| `sql/clinic.sql` | The rows exactly as stored, as MariaDB `INSERT` statements (100 rows each), for an exact restore into Ortho Clinic. Encrypted fields stay encrypted here: they need that server's APP_KEY. Times are UTC (`SET time_zone = '+00:00'`). |
| `files.csv` | One line per stored file (columns below). |
| `files/<file number>/<document id>.<ext>` | A patient's files, by the patient's file number (`p<patient id>` before one is given). A corrected picture's original is `<id>-original.<ext>`, a waiting correction `<id>-corrected.<ext>`. Files keep their own format: JPG, PNG, WebP, PDF, DICOM (`.dcm`), STL, HTML (generated pages). |
| `files/other/<table>/<row id>.<ext>` | The clinic's other files: inbox pages, purchase and lab invoices, task files, doctors' contracts, «دانشنامه» pictures. |

### files.csv

`document_id` (row id in its table), `patient_id`, `file_no`, `kind` (the document's kind, or the table name),
`name` (the document's title), `mime`, `size` (plain bytes), `sha256` (of the plain bytes), `object` (the encrypted
object's name; empty in a download), `path` (in the plain layout), `source` (`<table>.<column>`), `missing` (why the
file is not included, e.g. `not readable`; empty normally).

### manifest.json

```json
{
  "format": "ortho-clinic-backup", "format_version": 1, "app": "ortho-clinic", "app_version": "0.25.0",
  "snapshot": "20261115T020000Z", "created_at": "2026-11-15T02:00:00.000Z",
  "kind": "full", "filters": null,
  "clinic": { "id": 12, "name": "…" },
  "tables": { "patients": 1830, "appointments": 20412, "…": 0 },
  "entries": { "data/patients.json": { "sha256": "…", "bytes": 123 }, "…": {} },
  "files": { "count": 5210, "bytes": 3815100000, "missing": 0 },
  "encryption": null
}
```

`kind` is `filtered` when only part of the data was kept; `filters` then says what. `entries` lists every file of
the data part with its SHA-256. `encryption` is filled in an encrypted snapshot (below). A reader should refuse a
`format_version` it does not know.

## Encrypted snapshot

Under the clinic's folder `clinic-<id>/` at the backup place (in Ortho Core, file labels `backup/clinic-<id>/…`,
each split into `…/part-0001`, `…/part-0002` of at most 24 MB, joined in order):

| Key | What |
|---|---|
| `snapshots/<name>/header.json` | Clear JSON: `format`, `format_version`, `snapshot`, `created_at`, `kind`, `key_id`, `manifest_sha256` (of `manifest.ocb` as stored) and `recovery` (the key sealed with the server's APP_KEY, or null). Written last: a snapshot without it is unfinished. |
| `snapshots/<name>/manifest.ocb` | `manifest.json`, encrypted. Its `encryption` is `{ "algorithm": "AES-256-GCM", "container": "OCB1", "key_id", "object_name": "HMAC-SHA256(key, \"object:\" + sha256)", "data_part": { "sha256", "bytes" } }`, the hash being of `data.ocb` as stored. |
| `snapshots/<name>/data.ocb` | A ZIP (deflate, no ZIP64) of `data/`, `sql/` and `files.csv`, encrypted. |
| `objects/<object>.ocb` | One stored file, encrypted. `<object>` = hex HMAC-SHA256(key, `"object:" + <plain sha256 hex>`). Shared by every snapshot that names it; never re-sent. |

Snapshot names are their UTC time, `YYYYMMDDTHHMMSSZ`, so they sort by time.

### The container (`OCB1`)

```
"OCB1" (4 bytes) | n (1 byte) | key id (n bytes, ASCII) | IV (12 bytes) | ciphertext | GCM tag (16 bytes)
```

AES-256-GCM, the additional authenticated data being every byte before the ciphertext.

### The key

32 random bytes per clinic. Written for people as `OCB-` and the key in RFC 4648 base32 (no padding, 52 letters) in
groups of four, e.g. `OCB-ABCD-EFGH-…`; readers ignore case, spaces and dashes. Its id is the first 16 hex characters
of SHA-256(`"ortho-clinic-backup-key:"` + key bytes).

### Reading a snapshot

1. Pick the newest `snapshots/<name>/` that has `header.json`; check `format`.
2. Check the key's id against `key_id`.
3. Check SHA-256 of `manifest.ocb` against `manifest_sha256`, open it.
4. Check SHA-256 of `data.ocb` against `encryption.data_part.sha256`, open it, unzip; check each entry against
   `entries`.
5. For each line of `files.csv` with an `object`, open `objects/<object>.ocb`, check SHA-256 of the plain bytes against
   `sha256`, and write it at `path`.

Retention keeps the newest snapshot of each of the last 7 days, 4 weeks and 12 months that have one (the clinic may
change the numbers); filtered snapshots are kept 30 days; objects no kept snapshot names are deleted.

## Filtered snapshots

A filtered snapshot (`kind: "filtered"` in header.json and manifest.json, «بکاپ موردی», decisions/0346) holds only
part of a clinic; it is never a source for a full restore. Its manifest's `filters` is
`{ "sets": { "<list>": { <checked filters> } }, "files": true|false, "description": ["<Persian lines>"] }`, the lists
being `patients`, `appointments`, `payments`, `leads`, `treatments` with the list pages' own filter keys
(domain/datasets).

Which rows it keeps (domain/backup/filtered.ts):

1. the rows each chosen list shows with its filters;
2. every row that belongs to a kept chosen or belonging row, transitively (a row whose reference points at it);
3. every row a kept row points at, transitively, as the bare row (nothing that belongs to it);
4. the clinic's own row and its staff names; stored files only of kept rows, and none when `files` is false.

A reference is a declared foreign key between the clinic's tables, or a column named `patient_id`, `appointment_id`,
`treatment_id` (patient_treatments), `lead_id`, `payment_id`, `document_id`, `visit_id`, `session_id`
(clinical_sessions), `task_id`, `job_id` (lab_jobs), `instance_id` (process_instances), `stage_instance_id`,
`clinician_id`/`staff_id` (staff), `appointment_type_id`, `service_id`, `service_version_id`, `lab_id` (dental_labs),
`cheque_id`, `installment_id` (plan_installments), `ledger_id` (patient_ledger), `bundle_id` (treatment_bundles),
`insurer_id`, `claim_id` (insurance_claims) or `offer_id` (treatment_offers). Polymorphic columns (`subject_id`,
`target_id`, `ref_id`, `owner_id`, `scope_id`) and ambiguous ones (`plan_id`, `item_id`) without a foreign key are not
followed. No kept row points at a row of the clinic that is left out.

The tables each choice can reach under these rules (schema of 2026-11-15; a table appears only when a kept row leads
to it):

| Chosen | Rows that belong (rule 2) | Bare rows pointed at (rule 3) |
|---|---|---|
| بیماران (patients) | the whole file: appointments and their events and reminders, visits, clinical sessions and their actions, amendments, advice, materials; documents and annotations; patient_treatments, treatment offers, bundles, plan rows, process instances, stages, events and timers; payments, ledger, invoices, payment plans, advances, POS requests, cheques and their events; insurance (patient_insurance, claims, claim payments); lab jobs, orders, events, ledger lines; leads with notes, services and tags; tasks with notes, files and checklists; letters, prescriptions, intake and patient forms, guardians, medical record, tags, tooth charts, findings and pictures, notices, notifications, phone calls, CRM messages, club points, surveys, waitlist entries and offers, app usage, capture sessions, inbox files, domain events, incentive suggestions and citations, retention plans, signature and document requests | staff, services, service categories and versions, appointment types, process definitions and versions, insurers, dental labs and their invoices, inventory items, locations, kinds and suppliers, resources, clinic devices, action catalogues, automation rules, plan installments |
| نوبت‌ها (appointments) | events, reminders, notices, surveys, visits and their clinical sessions (actions, amendments, advice, materials, extra charges, lab jobs and their lines, referrals), payments and POS requests, ledger lines and invoices, advances, queue calls, unit assignments, external visits, waitlist offers and openings | patients, staff, appointment types, services and versions, patient_treatments, process instances and stages, leads, documents, cheques, plan installments, bundles, offers, labs, inventory, resources, devices |
| پرداخت‌ها (payments) | ledger lines, invoices, advances, POS requests, extra charges, incentive suggestions | patients, appointments, visits, clinical sessions, patient_treatments, cheques, plan installments, staff, services, appointment types, process instances and stages, leads, bundles, offers, devices |
| متقاضیان (leads) | notes, services, tags, CRM messages, phone calls, tasks (notes, files, checklists), automation runs, their appointments (as for نوبت‌ها) | patients, staff, services, appointment types, documents, patient_treatments, labs, inventory, resources, devices |
| درمان‌ها (patient_treatments) | sessions and their actions, documents, process instances, stages, events, timers and the appointments of its stages, payment plans, ledger, invoices, offers, plan rows, team, letters, prescriptions, insurance claims, lab jobs, retention plans, cover sheets, tasks, waitlist entries | patients, staff, services and versions, appointment types, bundles, leads, insurers, labs, inventory, resources, devices |

## Restoring a clinic

`ortho-clinic-cli backup:restore <folder | dest:<ref>> --clinic <id> (--into-database <name> | --replace --confirm)`
(domain/backup/restore.ts, decisions/0346; the operator's guide is docs/operations/backup.md):

- only a full snapshot of that clinic is accepted, and only if `format_version` is one this version reads;
- sql/clinic.sql is checked statement by statement before anything runs: only `SET NAMES utf8mb4`,
  `SET time_zone = '+00:00'`, `SET FOREIGN_KEY_CHECKS = 0|1` and `INSERT INTO` one of the clinic's tables with literal
  values (numbers, `NULL`, quoted text, `X'…'`); anything else refuses the restore;
- `--into-database` migrates an existing empty database to this version, loads the rows exactly as stored and compares
  every table with data/<table>.json (sealed values opened on both sides; a newer schema's extra columns are not
  compared); files are checked against their SHA-256;
- `--replace` first takes a fresh full backup (refused if it reaches no place), then in one transaction deletes the
  clinic's rows (not its audit trail, which only gains the snapshot's rows back, nor the backup system's own tables),
  loads the snapshot, compares, and commits only when every table matches; afterwards each file whose stored copy is
  lost or changed is written back (at its own disk path, or stored anew when it lived in Ortho Core).
