# 0193 — Rule drafts ask Ortho Core's AI, not a key of the clinic's own

- Date: 2026-11-01 (the work on «انتقال هوش مصنوعی به Core برای همهٔ سیستم‌ها»)
- Status: accepted. The owner asked (2026-11-01) for AI to come from Core for every app, approved the
  design and chose «رایگان فعلاً». Replaces the configuration part of decisions/0192.

## Context
decisions/0192 called the AI service with `AI_API_KEY` in the clinic's .env. Core now offers AI to
every app (Core decisions/0034), with the key in Core only and a switch per app.

## Decision
- domain/automation/plainWords.ts sends the same system prompt and sentence to Core's
  `POST /api/v1/ai/messages` with the clinic's client id and secret, asking for the answer's JSON
  Schema; the answer is still checked here with the same Zod shape and then `definitionSchema`.
- The box shows when `GET /api/v1/ai` says `available` (Core has a key and the clinic's client has
  «اجازهٔ هوش مصنوعی»), remembered for 5 minutes and given 3 seconds, so «کارهای خودکار» never waits
  on Core. A 403 or 503 on a draft forgets the answer, so the box goes away on the next page.
- `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` and the Anthropic SDK are removed from the clinic.
- Unchanged from 0192: only the sentence and the clinic's words leave the server, identifiers are
  refused before sending, the draft opens in the editor and is saved only by the person.

## Consequences
- One key and one place for the owner to switch AI on or off for every clinic server.
- No clinic wallet is charged (owner 2026-11-01); Core counts calls per app.
- Since Core decisions/0035 (owner 2026-11-01: a service and model per use) the clinic names its use
  `rule_draft` in both calls; the owners choose its service and model in Core's «هوش مصنوعی».

