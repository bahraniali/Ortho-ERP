/**
 * The plugins' side-menu items and settings screens for one page (decisions/0354), decided on the server.
 *
 * Rules it guarantees: an item is sent only when its plugin's `show` says yes for this request, so a hidden screen's
 * name never reaches the browser; the items keep the registry's order. The route itself still checks its own guards.
 * Never: decide permissions here; `show` is about the menu only.
 */
import type { Request } from 'express';
import type { ClinicPlugin, PluginIcon, PluginNavGroup } from './api.js';
import { installedPlugins } from './registry.js';

/** A side-menu item as the client draws it. */
export interface PluginNavEntry {
    label: string;
    route: string;
    match: string | string[];
    icon: PluginIcon;
    group: PluginNavGroup | null;
}

/** A settings screen as the client lists it under «افزونه‌ها». */
export interface PluginSettingsEntry {
    label: string;
    hint: string;
    route: string;
    match: string | string[];
    icon: PluginIcon;
    keywords: string[];
}

/** The menus of one page. */
export interface PluginMenus {
    nav: PluginNavEntry[];
    settings: PluginSettingsEntry[];
}

/** Nothing (a guest page, or a person outside any clinic). */
export const NO_PLUGIN_MENUS: PluginMenus = { nav: [], settings: [] };

/**
 * The items this request's person sees. Input: the request (signed in, with a clinic) and the plugins (this build's by
 * default). Throws what a plugin's `show` throws: a broken plugin shows on the page, not as a missing menu item.
 */
export async function pluginMenus(req: Request, plugins: readonly ClinicPlugin[] = installedPlugins()): Promise<PluginMenus> {
    const nav: PluginNavEntry[] = [];
    const settings: PluginSettingsEntry[] = [];
    for (const plugin of plugins) {
        for (const item of plugin.nav ?? []) {
            if (await item.show(req)) nav.push({ label: item.label, route: item.route, match: item.match, icon: item.icon, group: item.group ?? null });
        }
        for (const item of plugin.settings ?? []) {
            if (await item.show(req)) settings.push({ label: item.label, hint: item.hint, route: item.route, match: item.match, icon: item.icon, keywords: item.keywords ?? [] });
        }
    }
    return { nav, settings };
}
