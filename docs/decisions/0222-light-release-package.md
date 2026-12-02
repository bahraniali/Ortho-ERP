# 0222 Light release packages: the libraries only when they change

- Date: 2026-11-02 (the work on «ساخت پروندهٔ باندلی، پزشکان، نامه و لابراتوار»)
- Status: accepted. The owner chose «بله، بستهٔ سبک بسازید» on 2026-11-02 («نسخه‌های بعدی کلینیک کتابخانه‌ها را فقط وقتی عوض شدند بفرستند؟»). The details were decided by the development team under the owner's go 2026-11-02; to review.

## Context
After decisions/0221 a package is 22 MB. About 19 MB of it is `server/node_modules`, which rarely changes between versions.

## Decision
- **The libraries' identity.** `scripts/deps-layer.mjs` hashes npm's own `node_modules/.package-lock.json` (path, version, integrity of every package), the layer format (bumped when build-release.sh prunes differently), Node's major version and the platform.
- **Build.** `build-release.sh` writes `server/deps.json` `{format, hash, base}` into every package and `release/deps.json` beside it. `--previous-deps` takes the deps.json of the newest version published below this one (`publish-release.sh` reads it from the `releases` branch). When the hash is the same, the package ships without `server/node_modules`: `base` is the previous one's (the release that brought the libraries), and `release-requires.json` also requires `"clinic": base`. The full package is kept at `release/full/` for the smoke start and the first-install bundle (`build-installer.sh`); it is never published.
- **Server.** The installer keeps each hash's libraries once, in `/srv/ortho-clinic/deps/<hash>/node_modules` (root:orthoclinic, read-only to the app). Each release's `server/node_modules` is a link to its layer. The libraries of a full package move there, or are dropped when that layer already exists. After the old releases are cleaned up, a layer no kept release links to is removed. A release without deps.json (0.10.0 and older) keeps its own folder, as before.
- **A light package only where its base's libraries are.** One block (`release_deps`, `ships_libraries`, `missing_base`), the same in the installer, the root updater and the git command (checked by server/test/updaterScript.test.ts), says when they are missing. The root updater then fails with `needs_base: install clinic <base> first`; `sudo ortho-clinic-update <v>` installs the base first through the base's own installer, then the version asked; it refuses when the base is older than the running version, so nothing older goes in.
- **Core** (Ortho Core decisions/0036) takes the clinic's own slug in `release-requires.json` when it names an older version. Until that version runs, the plan says «اول کلینیک <base> را نصب کنید» and queues nothing, because one app holds one open order.
- **The kept installer copy.** The root updater runs the installer copy from the last hand-run install. A copy from before layers would unpack a light package without libraries (the health check would roll it back). So the git command uses the fetched version's installer while the kept copy lacks the layers block, and the first release with layers goes in through `sudo ortho-clinic-update <v>`.

## Consequences
- An update whose libraries did not change is about 3 MB instead of 22 MB (measured: 2.9 MB). The light package started on a layer, and OCR read Persian through the link.
- One more thing to keep on the server (the layers). A server that skipped the base installs it first.
- Not chosen: an incremental diff of node_modules (more moving parts in a root script), and shipping the libraries separately from the release (a second artifact for Core to list and sign).
