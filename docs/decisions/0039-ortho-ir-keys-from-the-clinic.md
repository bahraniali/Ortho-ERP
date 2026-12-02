# 0039 — The practice's Ortho.ir keys are made in the clinic («اتصال نرم‌افزار»)

Date: 2026-10-26. Status: accepted; decided by the development team under the owner's go 2026-10-25;
to review (phase-5 end-to-end run, finding 1).

## Context

Ortho.ir's first visits reach the clinic by a signed webhook (decisions/0026). The doctor used to
make the PMS key with the clinic's webhook address in Ortho.ir's panel («اتصال نرم‌افزار مطب») and
paste the `whsec_` secret into «اتصال به ارتو». That panel has moved to the clinic (owner's decision
2026-10-25, decisions/0032), so «اتصال به ارتو» pointed at a page that no longer exists, and no
screen made a key. Ortho.ir's rewrite already offers the call: the clinic-app API's
`/integrations/keys` (its docs/integrations/clinic-app-api.md; exchanges `integrations.keys.*` in
the shared contract, server/test/fixtures/ortho-ir-app-contract.json).

## Decision

- **A tab in «ارتو»: «اتصال نرم‌افزار»** (`/ortho-ir/keys`, routes `ortho_ir.keys`,
  `ortho_ir.keys.store`, `ortho_ir.keys.revoke`; page `OrthoIr/Keys`): lists the practice's keys
  (the doctor's office keys, or the clinic manager's clinic keys; Ortho.ir decides which, a
  secretary gets «not for your role»), makes one (`name`, optional https `webhookUrl`) and revokes
  one. Client functions `orthoIrKeys`, `issueOrthoIrKey`, `revokeOrthoIrKey` in
  domain/ortho/orthoIrApp.ts. The contract was not changed; the clinic's contract test now covers
  the four `integrations.keys.*` exchanges.
- **A key for the clinic's own address connects the clinic by itself.** For a user with
  `settings.manage` the form starts with the clinic's intake address; when the new key's webhook
  is that address (matched by path, so an https front or another host name for the same server
  counts), the webhook secret is sealed into «اتصال به ارتو» (`adoptOrthoIrWebhookSecret` in
  domain/ortho/orthoIr.ts, audited `ortho_ir.connected` with `via: 'key'`). The clinician choice
  stays as it was. Why: nothing to copy by hand, and a secret that never leaves the server.
  Someone without `settings.manage` (who could not connect the clinic either) sees no address
  prefilled and gets the secret shown like any other key.
- **Secrets are shown once and never stored elsewhere.** The answer to the POST is the page
  itself (not a redirect through the session), with `Cache-Control: no-store`; the next visit
  lists the keys by prefix only. Why not a flash message: flash lives in the session table.
- **https only, checked first.** Ortho.ir delivers webhooks to https only; the clinic refuses an
  http address with a Persian sentence before asking Ortho.ir, and both pages say so when the
  clinic's own address is http (a clinic must be on https to take Ortho.ir's visits).
- **«اتصال به ارتو» points at the new tab**; pasting a secret stays for a key made elsewhere
  (e.g. by Ortho.ir's team).

## Consequences

- The e2e harness's clinic flow makes the key on this screen instead of calling the API itself.
- The embed-site and CRM exchanges (`integrations.embed_sites.*`, `integrations.crm.*`) still have
  no clinic screen; they are not needed for the visits to arrive.
