# Writing a plugin for Ortho Clinic

فارسی: [README.fa.md](README.fa.md)

A plugin adds screens, menu items, reports, background work and tables without editing the app's central files
(decisions/0354). It is written against one package, `@ortho/clinic-plugin-sdk` (packages/clinic-plugin-sdk,
decisions/0373), never against the app's own files. Ortho reviews every plugin and builds it into the release; nothing
is installed while the app runs.

## Where the files go

```
plugins/<key>/server/index.ts          the plugin: export default definePlugin({ … })
plugins/<key>/server/migrations/       optional SQL files, NNNN_name.sql
plugins/<key>/client/Pages/            its Inertia pages, rendered as plugins/<key>/<Page>
```

To build it into the app, Ortho adds it to `LISTED` in server/src/plugins/registry.ts and copies its pages to
client/src/plugins/<key>/Pages/. That is the only central edit.

## The plugin

```ts
import { fileURLToPath } from 'node:url';
import { definePlugin, PLUGIN_API } from '@ortho/clinic-plugin-sdk';

export default definePlugin({
    pluginApi: PLUGIN_API,
    key: 'notes',
    label: 'یادداشت‌ها',
    migrations: fileURLToPath(new URL('./migrations', import.meta.url)),
    setup: (host) => ({
        routes(r) {
            r.get('/notes', 'notes', host.guards.permission('patients.view'), async (req, res) => {
                const rows = await host.db().selectFrom('notes_items').selectAll().where('clinic_id', '=', host.clinicOf(req)).execute();
                await host.render(req, res, 'Notes', { rows });
            });
        },
        nav: [{ label: 'یادداشت‌ها', route: 'notes', match: 'notes*', icon: 'file', group: 'follow', show: (req) => host.can(req, 'patients.view') }],
        worker: [{ name: 'tidy', run: async (now) => 0 }],
    }),
});
```

`setup` runs once at start with the **host**, the plugin's only door to the app: the database, the signed-in clinic and
user, permission checks, rendering its own pages, form errors, flash messages, the audit log (`<key>.<action>`) and the
app's guards (`permission`, `needsModule`, `throttle`). Every part `setup` returns is optional. The types, with what
each one guarantees, are in packages/clinic-plugin-sdk/src/index.ts.

## Rules

- Every table has `clinic_id` and its name starts with the plugin's key; every query filters by `host.clinicOf(req)`.
- Every route takes its own guards; `show` on a menu item hides it but does not protect it. A guard naming an unknown
  permission or module stops the app at start.
- A migration is never edited once released; a later file changes it.
- A worker step must be safe to repeat and return how many things it did.
- Never run uploaded code or shell commands.
- `pluginApi` says which interface the plugin was written for; the app refuses another.

## Examples

- packages/clinic-plugin-sdk/example: «یادداشت‌های نمونه», written only with the SDK: a page, a form with an error, a
  menu item, a table, a worker step and an audit line. server/test/pluginSdk.test.ts runs it inside the real app.
- «پیش‌بینی‌ها» (server/src/plugins/forecast): the app's own built-in plugin, which uses the app's internals directly
  because it is part of the app.
