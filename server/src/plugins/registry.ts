/**
 * The plugins built into this release (decisions/0354), and the checks that keep a broken one from starting.
 *
 * Rules it guarantees: a plugin is listed here by Ortho after review, never found on disk; every listed plugin speaks
 * PLUGIN_API, has a unique well-formed key and names only routes it registers itself (checked at start and in tests).
 * Never: load or install a plugin while the app runs.
 */
import { PERMISSIONS } from '../domain/identity/roles.js';
import { routeTable } from '../http/routeTable.js';
import { PLUGIN_API, type ClinicPlugin, type PluginModule } from './api.js';
import { forecastPlugin } from './forecast/index.js';
import { hostFor } from './host.js';

/**
 * Every plugin of this build, in the order their menu items, settings and worker steps appear: the app's own,
 * written against its internals, or one written with the SDK (`definePlugin`), set up here with its host.
 */
const LISTED: ReadonlyArray<ClinicPlugin | PluginModule> = [forecastPlugin];

/** A listed plugin as the app runs it: an SDK plugin's `setup` is called once with its own host (decisions/0373). */
export function resolvePlugin(p: ClinicPlugin | PluginModule): ClinicPlugin {
    if (!('setup' in p)) return p;
    const { setup, ...identity } = p;
    return { ...identity, ...setup(hostFor(p.key)) };
}

let installed: readonly ClinicPlugin[] | undefined;

/** The plugins of this build, set up once. */
export function installedPlugins(): readonly ClinicPlugin[] {
    installed ??= LISTED.map(resolvePlugin);
    return installed;
}

/**
 * Tests only: the app built next runs with these plugins (the SDK's sample, decisions/0373); none = the build's own
 * again. Throws outside vitest, so a release can never list a plugin it was not built with.
 */
export function usePluginsForTests(plugins?: ReadonlyArray<ClinicPlugin | PluginModule>): void {
    if (!process.env.VITEST) throw new Error('usePluginsForTests runs only under vitest');
    installed = plugins?.map(resolvePlugin);
}

/**
 * What is wrong with a set of plugins, as sentences (empty when nothing is). Input: the plugins, and the route names
 * registered once their routes are in (omit before routes exist). No side effects.
 */
export function pluginProblems(plugins: readonly ClinicPlugin[], registered?: ReadonlySet<string>): string[] {
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const p of plugins) {
        if (p.pluginApi !== PLUGIN_API) problems.push(`plugin ${p.key}: written for interface ${p.pluginApi}, this app speaks ${PLUGIN_API}`);
        if (!/^[a-z][a-z0-9_]*$/.test(p.key)) problems.push(`plugin ${p.key}: key must be lower-case letters, digits and _`);
        if (seen.has(p.key)) problems.push(`plugin ${p.key}: listed twice`);
        seen.add(p.key);
        for (const r of p.reports ?? []) for (const need of r.needs) if (!(PERMISSIONS as readonly string[]).includes(need)) problems.push(`plugin ${p.key}: report ${r.key} needs unknown permission ${need}`);
        if (!registered) continue;
        const named = [...(p.nav ?? []), ...(p.settings ?? []), ...(p.reports ?? [])].map((i) => i.route);
        for (const route of named) if (!registered.has(route)) problems.push(`plugin ${p.key}: names route ${route}, which no route registers`);
    }
    return problems;
}

/** Throws when this build's plugins are broken, so the app does not start half working. */
export function assertPluginsValid(): void {
    const problems = pluginProblems(installedPlugins(), new Set(Object.keys(routeTable())));
    if (problems.length) throw new Error(problems.join('\n'));
}
