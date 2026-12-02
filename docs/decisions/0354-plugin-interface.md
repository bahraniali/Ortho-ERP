# 0354 The plugin interface

- Date: 2026-11-30 (owner's order 2026-11-30: «تمرکز روی جدا کردن زیرساخت و بیس اضافه کردن پلاگین و تکمیل برنامهٔ
  اصلی و رسوندنش به انتشار»; plugins written by others «with our help and our approval», owner 2026-11-16). Details
  decided by the development team under the owner's go 2026-11-30; to review.
- Status: accepted. Plan: project file plugins/phases-2026-11-30.md, phase «الف».

## Context
Every screen is wired by hand into central files: routes.ts, the worker's tick, AppLayout's and settingsMenu's lists,
the reports catalogue and the one migrations folder. A third party, or our own next feature, cannot be added without
editing all of them, and the coming public repository needs a stable place for plugins to attach.

## Decision
- **One interface, `ClinicPlugin`** (server/src/plugins/api.ts), every part optional: `routes` (inside the signed-in
  group) and `settingsRoutes` (under `/settings`), `nav` and `settings` menu items, `reports` in «گزارش‌ها», `worker`
  steps and a `migrations` folder. `pluginApi: 1` is the interface version, separate from the app's version; the app
  refuses a plugin written for another one.
- **Built in, never loaded at run time.** server/src/plugins/registry.ts lists this build's plugins. Ortho reviews a
  plugin and adds it there; nothing is read from disk or downloaded while the app runs (docs/DEVELOPING.md: no endpoint that runs
  uploaded code). The app does not start when a plugin's key is malformed or repeated, or when a menu item or report
  names a route nobody registered.
- **The same guards as the app.** A plugin's routes take `permission`/`needsModule` like any other; its menu items'
  `show` runs on the server per page, so a hidden item never reaches the browser; its tables carry `clinic_id`.
- **Migrations** run after the app's, recorded as `<key>/NNNN_name` in `app_migrations`, so two plugins may number
  theirs alike and a plugin's tables may rely on the app's, never the reverse.
- **A failing worker step is logged and skipped**, unlike the app's own steps, so one plugin cannot stop reminders,
  sends or the heartbeat.
- **Pages** live in client/src/plugins/<key>/Pages and are rendered as `plugins/<key>/<Page>`. Menu icons are names
  from a fixed list (PLUGIN_ICONS, client/src/lib/pluginIcons.tsx), so every icon stays in the reviewed bundle.
- **The first plugin is «پیش‌بینی‌ها»** (decisions/0115), moved unchanged to server/src/plugins/forecast and
  client/src/plugins/forecast: same address, route names, permissions and catalogue entry. «عملکرد مطب» still links to it
  by route name, as the app's built-in plugins are always in the build.

## Room left for later
- The public SDK package (`@ortho/clinic-plugin-sdk`), a sample plugin, review and signing (phase «د»).
- More attachment points the plan names: dashboard widgets, report datasets, accounting entries, domain events and
  device drivers; each is added when a real plugin needs it.
- Plugins switched per clinic: today a built-in plugin is on for every clinic and gates itself with `needsModule` or
  permissions.

## To review
- The settings group's name «افزونه‌ها» and the fixed icon list.
