# 0332 Signing a contract on the clinic's tablet

- Date: 2026-11-13 (phase 2 of the plan of 2026-11-13, owner's «نسخه‌های قابل ساخت و بدون نیاز به من رو شروع کن»)
- Status: accepted.

## Why
A contract, a consent, a plan or an addendum is signed with a six-digit SMS code (decisions/0076). That fails when the
signer has no mobile on file, when the clinic's SMS wallet is empty, or simply when the patient is in front of the desk
and the clinic prefers a signature on paper's terms. Competing clinic software signs on a tablet.

## Decision
1. A new way to sign in «ساخت سند» and the treatment stage's «صدور طرح درمان» / «صدور قرارداد»: «امضا روی تبلت
   مطب». The signer (the patient, or a guardian on file; under 18 only a guardian while `signature.minor_signer` is
   «فقط ولی») reads the page and draws the signature with a finger or a pen; «ثبت امضا» issues the page locked, as a
   right code does, with what a signature sets off (the contract charges the plan, the consent, the stage's conditions,
   the cited rules; `afterSigned` in domain/patients/signatures.ts, shared by both ways).
2. The drawing is a PNG data URL (at most 300 KB), checked to be exactly that, printed on the page under «امضا روی
   تبلت مطب: name (relation)، day, time · شمارهٔ امضا» and kept in the sealed data beside the document. The page is
   still served in a sandbox (`img-src data:` only).
3. `signature_requests.method` records the way (`sms` or `tablet`, migration 0289); a tablet row has no code, its
   `signer_mobile` is empty when the signer has none. Audit `document.signed` carries the method.
4. Policy `signature.method` (clinic): «کد پیامکی یا تبلت مطب» (default), «فقط کد پیامکی», «فقط امضا روی تبلت
   مطب». The dialog starts on the tablet when no signer has a mobile.
5. The drawing pad (`Components/forms/SignaturePad.tsx`, shared with the clinic forms of decisions/0331) and the tablet
   half of the dialog (`Components/rare/TabletSign.tsx`) are in the background build file, so the first page stays
   inside its size limit.
6. Tests: server/test/signaturesTablet.test.ts; browser scenario e2e/tests/7b-tablet-signature.spec.ts.

## To review
Decided by the development team under the owner's go 2026-11-13; to review:
- Either way is enough by default (the plan's recommended default, said to the owner on 2026-11-13).
- A drawn signature proves less than a code to the signer's own mobile: it shows who the desk chose and the drawing,
  not that the person owns a number. Clinics that want the code's proof keep «فقط کد پیامکی».
