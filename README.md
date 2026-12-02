# Ortho Clinic releases

Built releases, one folder per version, added by `scripts/publish-release.sh` from a commit of the
main history (its hash is in `<version>/SOURCE`, its tag is `v<version>`). Never edit or delete a
folder here. A server installs one with `sudo ortho-clinic-update <version>`
(docs/operations/install.md «به‌روزرسانی از git», decisions/0040).

First time on a server without that command: clone this branch (`--sparse` checks out only this
folder's files) and run `sudo bash ortho-clinic-git-update.sh <version> --domain <domain> --email <email>`.
