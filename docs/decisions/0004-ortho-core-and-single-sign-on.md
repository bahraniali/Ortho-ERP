# 0004 Ortho Core: shared services and single sign-on

- Date: 2026-10-24 · Status: accepted (owner); its single sign-on (OIDC button) replaced by 0031

**Context.** Four products each implement SMS sign-in, three use different SMS providers, and
the owner wants one account for doctors across Ortho.ir, Space and Clinic.

**Decision.** A separate service, Ortho Core at core.ortho.ir (own repository), holds what
every product shares: identity and single sign-on (OpenID Connect, "ورود با حساب ارتو"),
messaging (SMS, Telegram/Bale, admin e-mail), wallet and usage metering, storage adapters and
the platform admin panel. Ortho Clinic is its first client. Products keep a local admin
sign-in only as a fallback.

**Consequences.** A Clinic release can no longer break sign-in or messages for the Lab or
Space. One more service to deploy and back up.
