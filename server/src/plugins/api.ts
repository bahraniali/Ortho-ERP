/**
 * The plugin interface (decisions/0354): what a plugin may add to Ortho Clinic without anyone editing the app's
 * central files (routes.ts, the worker, the menus, the reports catalogue, the migrations folder). The types are the
 * SDK's (packages/clinic-plugin-sdk, decisions/0373), re-exported here so the app and a plugin cannot drift apart.
 *
 * Rules it guarantees:
 * - a plugin declares the interface version it was written for (`pluginApi`); the app refuses one it does not speak,
 *   so an old plugin fails at start, not halfway through a request;
 * - everything a plugin adds goes through the same guards as the app's own code: its routes sit inside the signed-in
 *   group and take the same `permission`/`needsModule` middleware, its menu items are shown only when the server says
 *   so, its tables carry `clinic_id` like every other table (docs/DEVELOPING.md).
 * Never: run code a plugin downloads, or load a plugin from a folder at run time. Plugins are reviewed and built into
 * the release by Ortho (owner's decision 2026-11-17: «with our help and our approval»).
 */
export { PLUGIN_API, PLUGIN_ICONS, definePlugin } from '@ortho/clinic-plugin-sdk';
export type {
    ClinicPlugin,
    PluginAudience,
    PluginHandler,
    PluginHost,
    PluginIcon,
    PluginIdentity,
    PluginModule,
    PluginNavGroup,
    PluginNavItem,
    PluginParts,
    PluginReport,
    PluginRoutes,
    PluginSettingsItem,
    PluginWorkerStep,
} from '@ortho/clinic-plugin-sdk';
