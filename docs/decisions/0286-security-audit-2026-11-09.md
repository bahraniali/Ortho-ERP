# 0286 Fixes from the security audit of 2026-11-09

- Date: 2026-11-09 (the work on «بررسی امنیتی همهٔ اپ‌های ارتو»)
- Status: accepted. The owner asked to fix every finding (2026-11-09, «همه موارد امنیتی رو اصلاح کن،
  از بالا تا پایین»). The rules below were decided by the development team under that go; to review.
  Report: project files security/security-audit-2026-11-09.md.

## Decision
- **«همکاران» keeps the rules of decisions/0045.** A non-owner with `staff.manage` cannot change their
  own role, cannot give a role (adding or editing a colleague) whose permissions they do not hold, and
  cannot set the password of a colleague who can do more than they can (`assertMayGiveRole`,
  `assertMaySetPasswordOf` in identity/permissions.ts). Before, a delegated manager could make
  themselves «مالی» or sign in as a colleague.
- **The full export is the owner's** (role «مدیر مطب»), not every holder of `settings.manage`: it holds
  every patient in clear and the clinic's integration secrets.
- **Ortho Space's calls take each signature once** (migration 0224 `space_signatures`): Space signs only
  `<timestamp>.<body>`, so a captured `link` could be replayed or sent to `/unlink`. Space's contract
  does not change.
- **`back()` never redirects to a path starting with `//` or `/\`** (protocol-relative open redirect).
- **The patient-app token** (appBridge) needs integer `iat` and `exp`, `iat` not in the future.
- **Shared keys from Core** (LAB_SECRET, SPACE_SECRET, SMILE_SECRET) need 32 characters.
- **Production refuses to start without APP_KEY** instead of signing sessions with a known key.
- **The web installer** makes the first clinic under a named lock and only while there are no users.
- **The root updater reads only plain files** from the request folder (a FIFO no longer holds its lock).
- **The device bridge refuses plain http** to a server outside the clinic's own computer or network.
- **A card reader's answer is handled once at a time per request** (named lock), not only by the
  payment's request_key.
- **/health reuses Core's and the lab's answers for 30 seconds**, so an anonymous caller cannot make the
  server call them on every request.
- **Changing one's password signs out one's other sessions.**
- **Document names** go out RFC 5987-encoded in Content-Disposition.

## Not changed (recorded)
- The sign-in lockout per number and IP stays in memory; each code's own 5-try cap (otp.ts) and Core's
  database lock are the durable limits.
- Ortho.ir's webhook signature covers the body only: that is Ortho.ir's fixed contract.
- Several pending Zarinpal payments for one visit can each complete: the patient overpays their own
  money and the refund task covers it.
