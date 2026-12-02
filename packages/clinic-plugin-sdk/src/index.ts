/**
 * The Ortho Clinic plugin SDK (decisions/0354, 0373): everything a plugin written outside the app needs, and nothing
 * of the app itself. A plugin is a `PluginModule` made with `definePlugin`; the app gives its `setup` a `PluginHost`
 * (the database, the signed-in clinic, rendering, guards, audit) and reads back the parts it adds.
 *
 * Rules it guarantees: one definition of the interface: the app's own server/src/plugins/api.ts re-exports these
 * types, so the app and a plugin cannot drift apart; `PLUGIN_API` is raised only by a change that breaks a plugin
 * written for the last one. Never: import a file of the app, or ship code that runs anything at import time.
 */
import type { Request, RequestHandler, Response } from 'express';
import type { Kysely } from 'kysely';

/** The interface version this SDK describes. The app refuses a plugin whose `pluginApi` differs from its own. */
export const PLUGIN_API = 1;

/** The side menu's groups a plugin may put an item in; none = a daily screen at the top. */
export type PluginNavGroup = 'follow' | 'money' | 'links';

/**
 * The icons a plugin may name, drawn by the app's client (lib/pluginIcons.ts). A fixed list keeps every icon in the
 * reviewed bundle; a plugin that needs another asks for it to be added.
 */
export const PLUGIN_ICONS = ['puzzle', 'chart', 'calendar', 'clipboard', 'file', 'users', 'wallet', 'settings', 'bell', 'message'] as const;
export type PluginIcon = (typeof PLUGIN_ICONS)[number];

/** Who a report is for, as «گزارش‌ها» groups them. Only a heading: permissions decide who sees what. */
export type PluginAudience = 'manager' | 'doctor' | 'reception' | 'finance' | 'marketing';

/** A request handler: answers with `host.render`, `host.back` or the Express response. */
export type PluginHandler = (req: Request, res: Response) => Promise<unknown> | unknown;

/** Registers a route: a path, a route name (used by the client's `route()`), any guards, then the handler last. */
export type PluginRouteAdder = (path: string, name: string | null, ...handlers: [...guards: RequestHandler[], handler: PluginHandler]) => void;

/** The router a plugin's `routes` and `settingsRoutes` receive. */
export interface PluginRoutes {
    get: PluginRouteAdder;
    post: PluginRouteAdder;
    put: PluginRouteAdder;
    patch: PluginRouteAdder;
    delete: PluginRouteAdder;
}

/** One item of the side menu. `show` runs on the server for each page, so a hidden item is never sent. */
export interface PluginNavItem {
    label: string;
    /** The route name the item opens; it must be one of the plugin's own routes. */
    route: string;
    /** Route names (with `*`) that mark the item as the current page. */
    match: string | string[];
    icon: PluginIcon;
    group?: PluginNavGroup;
    show(req: Request): boolean | Promise<boolean>;
}

/** One screen in «تنظیمات», listed under «افزونه‌ها». */
export interface PluginSettingsItem {
    label: string;
    hint: string;
    route: string;
    match: string | string[];
    icon: PluginIcon;
    keywords?: string[];
    show(req: Request): boolean | Promise<boolean>;
}

/** A report page of the plugin listed in «گزارش‌ها», opened for anyone holding one of `needs` (permission names). */
export interface PluginReport {
    key: string;
    audience: PluginAudience;
    title: string;
    description: string;
    route: string;
    needs: readonly string[];
}

/** One step of the background worker, run every minute after the app's own steps. Must be safe to repeat. */
export interface PluginWorkerStep {
    /** Shown in the log next to the count it returns. */
    name: string;
    /** Does the due work and returns how many things it did (0 when there was nothing to do). */
    run(now: Date): Promise<number>;
}

/** What a plugin adds; every part is optional. */
export interface PluginParts {
    /** Routes inside the signed-in group (no prefix); each takes its own guards. */
    routes?(r: PluginRoutes): void;
    /** Routes under `/settings`, named `settings.…`. */
    settingsRoutes?(s: PluginRoutes): void;
    nav?: PluginNavItem[];
    settings?: PluginSettingsItem[];
    reports?: PluginReport[];
    worker?: PluginWorkerStep[];
}

/** Who the plugin is: read before anything runs. */
export interface PluginIdentity {
    /** The interface version it was written for; must equal the app's PLUGIN_API. */
    pluginApi: number;
    /** Unique, lower-case letters, digits and `_`: names its migrations, its pages' folder and its audit actions. */
    key: string;
    /** Its name in Persian, for logs and the settings group. */
    label: string;
    /**
     * Absolute path of its SQL migrations folder (files `NNNN_name.sql`). They run after the app's, recorded as
     * `<key>/NNNN_name`. Every table has `clinic_id` and its name starts with the plugin's key.
     */
    migrations?: string;
}

/** A plugin as the app runs it: who it is and what it adds. The app's own built-in plugins are written this way. */
export interface ClinicPlugin extends PluginIdentity, PluginParts {}

/**
 * What the app gives a plugin: the only door to the app. Every helper acts as the signed-in person in their clinic.
 */
export interface PluginHost {
    /** The app's interface version, for a plugin that adapts to it. */
    readonly pluginApi: number;
    /**
     * The database. A plugin's own tables are not in the app's types, hence `any`; every query of a clinic's rows
     * must filter by `clinicOf(req)` (the app's rule: every table has `clinic_id`).
     */
    db(): Kysely<any>;
    /** The signed-in person's clinic. */
    clinicOf(req: Request): number;
    /** The signed-in person's user id. */
    userIdOf(req: Request): number;
    /** Whether the signed-in person holds a permission (e.g. `reports.view`). */
    can(req: Request, permission: string): boolean;
    /** Answers with the plugin's Inertia page `plugins/<key>/<page>` and its props. */
    render(req: Request, res: Response, page: string, props?: Record<string, unknown>): Promise<void>;
    /** Back to the page the request came from (after a form). */
    back(req: Request, res: Response): void;
    /** A one-time message shown on the next page. */
    flash(req: Request, message: { success?: string; error?: string }): void;
    /** The request's form or JSON body (never undefined). */
    input(req: Request): Record<string, unknown>;
    /** A route parameter as a positive integer id; 404 otherwise. */
    idParam(req: Request, name: string): number;
    /** Records `<key>.<action>` in the clinic's audit log. */
    audit(action: string, subject: { type: string; id: number } | null, data?: Record<string, unknown>): Promise<void>;
    /** Stops the request with a form error on `field` (Persian message); the page shows it beside the field. */
    invalid(field: string, message: string): never;
    /** Stops the request with 404. */
    notFound(): never;
    /** The app's guards, to put before a handler. Unknown permission or module names throw when routes register. */
    guards: {
        permission(...permissions: string[]): RequestHandler;
        needsModule(module: string): RequestHandler;
        throttle(max: number, minutes: number): RequestHandler;
    };
}

/** A plugin written with the SDK: its identity, and `setup`, called once at start with the host. */
export interface PluginModule extends PluginIdentity {
    setup(host: PluginHost): PluginParts;
}

/**
 * Declares a plugin. Returns it unchanged: the helper exists for the types, so an editor checks every part.
 * Example: `export default definePlugin({ pluginApi: PLUGIN_API, key: 'notes', label: 'یادداشت‌ها', setup: (host) => ({ … }) })`.
 */
export function definePlugin(plugin: PluginModule): PluginModule {
    return plugin;
}
