# 0390 One-time codes carry their purpose

- Date: 2026-12-18 (owner's go 2026-12-18 for the identity audit's security fixes; audit: «shared OTP table without
  purpose»).
- Status: accepted.

## Context
`otp_codes` held the staff sign-in codes and the web portal's patient codes in one table keyed by mobile only. A code
sent to a number for one use could be typed into the other form: a patient's code could sign in a staff member with the
same number, and the other way round.

## Decision
1. `otp_codes.purpose` (`staff_sign_in`, `patient_mobile_change`) and `subject` (what the code is bound to inside its
   purpose, e.g. `patient:12`; null for sign-in), migration 0320. `sendOtp` and `verifyOtp` (domain/identity/otp.ts)
   take both and a check looks only at codes of the same purpose and subject.
2. Rows written before the column are `legacy`; no check asks for that purpose, so they never verify (they lived two
   minutes anyway).
3. The resend wait and the hourly cap still count every code of a number, whatever its purpose, so a second purpose is
   no way round them.
4. The portal's purpose is gone with the portal (0391); «شماره عوض شد» (0392) is the patient purpose.

## Consequences
- A new use of codes adds a purpose to `OtpPurpose`; it never reuses another's.
- Tests: server/test/otpPurpose.test.ts.
