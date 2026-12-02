# 0007 Linking staff to Ortho accounts

- Date: 2026-10-24 · Status: partly replaced by 0031 (no OIDC client or button; the linking rules stay)

**Context.** With "ورود با حساب ارتو" (0004) Ortho Core vouches for a person: a permanent id
(`sub`) and every mobile they have verified. Clinic users already exist, identified by one
mobile each, and a clinic decides who its staff are.

**Decision.**
- The clinic is an OpenID Connect client of Core (authorization code + PKCE, `openid-client`),
  configured by `ORTHO_SSO_*`; without them the button is hidden.
- First sign-in links the active user whose mobile is one of the account's verified numbers
  (primary first) by saving `sub` in `users.platform_sub`. After that only `sub` matters, so a
  number later removed from the account, or changed in the clinic, does not lock anyone out.
- A user linked to one account is never relinked to another automatically; that needs a person
  (support) to clear the link.
- Core never creates clinic users: an account with no matching staff member is refused with a
  message to ask the clinic's manager.
- Mobile + password and SMS code stay as the fallback sign-in.

**Consequences.** Adding a doctor to a clinic is unchanged (staff by mobile). Signing out of the
clinic does not sign out of Core; the next "ورود با حساب ارتو" in the same browser is instant.
