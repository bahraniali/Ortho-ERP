# 0375 The public edition's licence, notice, name and contributing texts

- Date: 2026-12-01 (owner's question «تغییر کپی‌رایت‌ها و نوشته‌ها و این‌ها چی؟»; owner's choice the same day on the
  name and logo: «نام بماند، با شرط»). The texts are the drafts of project file plugins/legal-drafts-2026-11-30.md and
  wait for the lawyer (owner's decision 2026-11-18). Details decided by the development team under the owner's go
  2026-12-01; to review.
- Status: accepted; the lawyer approved the texts (owner's message 2026-12-01: «وکیل تایید کرد»).

## Decision
- **One source:** public-edition/ holds the public repository's root texts: `LICENSE` (the GNU AGPL 3 verbatim, taken
  from two AGPL projects' copies that match byte for byte, since gnu.org was out of reach from the build machine; the
  FSF's address line reads https), `LICENSE-EXCEPTION.md` (plugins, AGPL §7), `NOTICE.md`, `CONTRIBUTING.md` with the
  individual CLA, and `README.public.md`. scripts/public-snapshot.mjs moves them to the root and drops the folder.
- **Name and logo:** the public edition keeps «ارتو» and the logo. NOTICE.md says the licence covers the code, not the
  name: a modified version must not call itself Ortho or an official edition (owner's choice 2026-12-01).
- **Licences of the libraries:** scripts/third-party-licenses.mjs lists every production dependency with its licence in
  THIRD-PARTY-LICENSES.md; the snapshot stops when one has no licence or one that cannot ship in an AGPL program.
- **package.json:** the public edition's say `AGPL-3.0-only`; the private repository's stay `private` without a licence.
- The texts carried a «DRAFT: waiting for legal review» line until the lawyer's approval (2026-12-01); a later change
  to any of them goes to the lawyer again before it is published.

## Still open
- A «کد منبع» link inside the app for the public edition (AGPL §13 binds only modified copies; ours offers it anyway).
