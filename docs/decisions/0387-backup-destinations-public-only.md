# 0387 Backup destinations reach only the internet, except on the desktop edition

- Date: 2026-12-18 (security review 2026-12-18, approved with the owner's identity decisions of the same day).
- Status: accepted. Narrows 0342 (destinations), 0344 (S3 and SFTP) and 0346 (host keys).

## Context
A clinic's manager types a backup destination's S3 endpoint, SFTP host or server folder. On a cloud server that holds
many clinics this let one manager point the server at itself (127.0.0.1, its database port), the provider's private
network or the metadata service (169.254.169.254), send S3 keys over plain http, or write into any folder the app can.

## Decision
1. Off the desktop edition the `folder` kind is refused, when saving and when a saved row is used; the settings page
   no longer offers it (`folderAllowed`).
2. S3 endpoints must be `https://` when saved; at run time a non-https endpoint is refused off the desktop edition.
3. S3 and SFTP hosts must be public addresses off the desktop edition (server/src/lib/publicAddress.ts: loopback,
   RFC 1918, CGNAT, link-local, unique-local, multicast, reserved and IPv4-mapped forms refused). Saving checks the
   spelling only (literal addresses, `localhost`, `.local`, `.internal`, `.lan`, single-label names): nothing is
   contacted when a form is saved. Every connection resolves the name and checks every address it has. SFTP then
   connects to the checked address (the pinned host key still proves the server); fetch cannot be told an address,
   so S3 checks right before each request.
4. The desktop edition keeps the clinic's own LAN: a NAS at 192.168.x.x is the usual SFTP target there and the server
   is the clinic's own machine.

## Consequences
- A cloud clinic whose saved destination was a folder or a local host now sees its check and runs fail with the
  Persian reason; it must choose Ortho's storage, an internet S3 or SFTP.
