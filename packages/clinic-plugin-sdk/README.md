# @ortho/clinic-plugin-sdk

Types and helpers for writing an Ortho Clinic plugin (plugin interface 1). A plugin is a `definePlugin({ … })` whose
`setup` receives the app's host: the database, the signed-in clinic and user, permissions, rendering, form errors, the
audit log and the app's guards.

- The guide: docs/plugins/README.md in the Ortho Clinic repository (Persian: README.fa.md).
- The types: src/index.ts.
- A complete sample: example/ («یادداشت‌های نمونه»: a page, a form, a menu item, a table and a worker step).

Inside the Ortho Clinic repository the package is a workspace and is used from source; `npm run build` makes `dist/`
for publishing.
