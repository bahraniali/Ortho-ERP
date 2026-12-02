# 0291 The doctor's generated lab order

- Date: 2026-11-09 (the work on «یکپارچه کردن تنظیمات درمان», phase 4 of the owner's "one treatment page" plan)
- Status: accepted. The owner decided the shape in the Persian chat on 2026-11-09. Builds on 0290 (a treatment's
  lab works, the job made at signing), 0203 (lab jobs and the slip with its QR), 0086/0088 (letters: print or a
  secure link), 0072 (issued documents never change) and 0282 (letterhead and the doctor's stamp).

## Why
- After 0290 the job was made by itself at signing, but what the lab should make (jaw, design, clasps, screw,
  colour…) was still typed into a note, or phoned in. The owner wants the order generated from what the clinic
  already knows, signed by the doctor and delivered like a letter.

## Decision
- **Each lab work has its order form** (`order_fields` in `lab.works[]`, services/labWorks.ts). It has the shape of
  the action catalogue's fields (clinical/catalogue.ts `actionFieldSchema`), edited with the same
  `FieldListEditor` inside the work on the treatment's «لابراتوار» tab, and filled with the same `ActionFields`.
  The presets come with a form: a plate (jaw, design, clasps, screw, acrylic colour, note), a crown (teeth,
  material, shade, note), a denture (jaw, shade, note).
- **The order is generated when the job is made** (labwork/sessionOrders.ts → labwork/jobOrders.ts). Each field
  takes the value of the same key from that visit's session form (`tpl_*` actions of the signed session), else the
  treatment's start answers, else its own default. A value the field does not accept is left out. The form is
  copied onto the order (`lab_job_orders.fields`), so a later edit of the treatment never reshapes it. Values are
  sealed: they are clinical.
- **The doctor signs it.** Until then the job shows «در انتظار دستور پزشک», «ارسال» is not offered and `moveJob`
  refuses to send it. Anyone on the job (`labwork.manage`) may fill it in; only a doctor (`clinical.sign` and a
  clinician) signs, with every required field filled. A signed order never changes (audits `lab_order.saved`,
  `lab_order.signed`).
- **Delivery like a letter.** The printed page (labwork/slip.ts) is now the order's page: the clinic's print
  layout (letterhead, paper, footer), the order's lines, the arch, the signing doctor's name and stamp, and the QR
  of the job's address in the clinic, so scanning it on return still opens the job for «رسید». The lab gets:
  - the print (`/lab-work/:id/slip`);
  - a secure link `/o/<token>` that opens the fixed page without an account, in the documents' sandbox. The token
    is random, sealed and kept as a keyed hash. It works 90 days, never for a cancelled job. Every opening is
    audited `lab_order.viewed`; the first marks the order seen;
  - an SMS of that link to the lab's phone when it is a mobile, through the clinic's wallet (`lab_order.link_sent`),
    or the phone's share sheet / copy.
- **A fixed copy in «مدارک».** Signing stores the page as a document of the patient (kind `lab_order`, group
  «ارجاع و مکاتبه», template `lab_order@1`, `source: system`), like an issued document: a later letterhead, stamp or
  price never changes it, and the print page of a signed order is that copy. The documents list shows beside it
  «ارسال شد / لابراتوار دید / برگشت» from the job's sent and received days and the link's first opening. The patient's
  own lists (portal, app) leave it out.
- **Jobs recorded by hand** have no order and are sent as before; their print is the same page without an order.
- **A remake** copies the failed job's order as a draft: the doctor signs it again, since the remake's reason may
  change what the lab is asked.

## Out of scope (other phases)
- The unified lab board, automatic tasks, the dashboard card and lab invoices.
- **ORTHO Lab's panel** (later): the integrated lab's API (domain/lab, docs/lab-api.md) takes aligner cases
  (`/cases`) and has no call for a dental lab job, and a dental lab is not linked to ORTHO Lab. Sending the order
  straight to its panel waits for such a call.

## Decided by the development team under the owner's go 2026-11-09; to review
- The lab's link opens with the token alone, without the one-time SMS code letters ask (0088): a lab is a business
  that needs the order quickly and may have no mobile on file, and the paper slip carries the same facts. The link
  shows only the fixed order page.
- The link works 90 days, since a work with try-ins goes back and forth for weeks.
- Any doctor of the clinic may sign the order, not only the treatment's doctor; the signer's name and stamp print.
- The session's form comes before the start answers when both have the key: it speaks for this visit.
- Every job a signed session makes carries an order, even when its work has no fields (the doctor then only signs).
- A remake's order is signed again.
- A lab order is not shown to the patient in the portal or app.
- The table is `lab_job_orders`, since `lab_orders` is ORTHO Lab's aligner orders.
