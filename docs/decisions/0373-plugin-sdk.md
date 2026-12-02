# 0373 The plugin SDK: one package, a host, and a sample plugin

- Date: 2026-11-30 (owner's order 2026-11-30: finish the plugin base and bring the app to a public release; plan
  project file plugins/phases-2026-11-30.md, phase «د»: «بستهٔ `@ortho/clinic-plugin-sdk` با افزونهٔ نمونه»; owner's
  «همین الان شروع کن», 2026-11-30). Details decided by the development team under the owner's go 2026-11-30; to review.
- Status: accepted.

## Context
The plugin interface of decisions/0354 lived in server/src/plugins/api.ts and imported the app's own types (Express's
request through the app's router, permissions, report audiences). A plugin written outside the app could only copy
those files, and a plugin's code reached the database, rendering and guards by importing the app's internals, so any
refactor of the app could break it.

## Decision
- **The package:** packages/clinic-plugin-sdk (`@ortho/clinic-plugin-sdk`, an npm workspace, version 1.0.0 for
  interface 1) holds the whole interface: `PLUGIN_API`, the icons, the menu, settings, report and worker types,
  `ClinicPlugin`, and `definePlugin`. server/src/plugins/api.ts re-exports it, so there is one definition. Permission
  and audience names are plain strings there; the app checks them at start (`pluginProblems`, and a type test that the
  SDK's audiences are the app's).
- **The host:** an SDK plugin is a `PluginModule` with `setup(host)`; server/src/plugins/host.ts builds one
  `PluginHost` per plugin key: the database, `clinicOf`, `userIdOf`, `can`, `render` (its pages only), `back`,
  `flash`, `input`, `idParam`, `audit` (`<key>.<action>`), `invalid`, `notFound` and the guards. A guard naming an
  unknown permission or module throws while routes register. The app's config, keys and sealing are not on it.
- **Both kinds run:** the registry lists built-in plugins (`ClinicPlugin`, like «پیش‌بینی‌ها», which may use internals)
  and SDK plugins, set up once with their host (`resolvePlugin`).
- **The sample:** packages/clinic-plugin-sdk/example, «یادداشت‌های نمونه»: a table with `clinic_id`, a page, a form with
  a field error, an audit line, a menu item and a worker step, using only the SDK. It is not built into the app;
  server/test/pluginSdk.test.ts runs it inside the real app (`usePluginsForTests`, which throws outside vitest).
- **Build:** the server bundles the package from source (`noExternal` in tsup.config.ts); `npm run build -w
  @ortho/clinic-plugin-sdk` makes `dist/` for publishing.

## Consequences
- A plugin author needs the package and the guide, not the app's source; the app may refactor anything behind the host.
- A new helper for plugins is added to the host and the SDK together, and a breaking change raises `PLUGIN_API`.

## To review
- The SDK's licence: MIT in package.json, so a closed plugin may use it (matches the plugin exception drafted for the
  lawyer). The lawyer's review of the exception covers it too.
- Publishing the package to npm, and under which scope, is the owner's step with the public repository.
