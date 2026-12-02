/**
 * Named routes on the client: route(name, params) builds a URL from the table the
 * server injects (window.__ROUTES__), and route().current(pattern) tests the current page.
 */
type Params = number | string | Array<number | string> | Record<string, unknown> | undefined | null;

declare global {
    interface Window {
        __ROUTES__?: Record<string, string>;
    }
}

const table = (): Record<string, string> => window.__ROUTES__ ?? {};

function build(name: string, params?: Params): string {
    const pattern = table()[name];
    if (pattern === undefined) throw new Error(`Route [${name}] not defined.`);
    const keys = [...pattern.matchAll(/:(\w+)/g)].map((m) => m[1]);
    let named: Record<string, unknown> = {};
    if (Array.isArray(params)) keys.forEach((k, i) => (named[k] = params[i]));
    else if (params !== null && params !== undefined && typeof params === 'object') {
        named = { ...params };
        // A record ({id: 5}) works for a single parameter.
        if (keys.length === 1 && !(keys[0] in named) && 'id' in named) named = { [keys[0]]: named.id };
    } else if (params !== undefined && params !== null) named[keys[0]] = params;
    let path = pattern;
    for (const k of keys) {
        if (named[k] === undefined || named[k] === null) throw new Error(`Missing parameter [${k}] for route [${name}].`);
        path = path.replace(`:${k}`, encodeURIComponent(String(named[k])));
        delete named[k];
    }
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(named)) if (v !== undefined && v !== null) qs.append(k, String(v));
    const q = qs.toString();
    return q ? `${path}?${q}` : path;
}

/** A route pattern ('/patients/:id') as a regex over a pathname; a trailing slash is allowed. */
function patternRegex(pattern: string): RegExp {
    return new RegExp('^' + pattern.split('/').map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/') + '/?$');
}

/** A name pattern ('settings.*') as a regex over route names. */
function namePatternRegex(name: string): RegExp {
    return new RegExp('^' + name.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
}

// Why the caches: the layout asks current() about 80 times per render (the menu's active items) and re-renders on
// every keystroke in a search box; scanning ~700 routes with a fresh RegExp each time cost 12–13 ms per render.
// The route regexes are compiled once per table, the matched name is kept per pathname, and name patterns are
// compiled once (frontend review, 2026-11-15). Results are the same as the uncached scan.
let compiledFor: Record<string, string> | null = null;
let compiled: Array<[string, RegExp]> = [];
let resolvedPath: string | null = null;
let resolvedName: string | null = null;
const namePatterns = new Map<string, RegExp>();

function compiledRoutes(): Array<[string, RegExp]> {
    const routes = table();
    if (compiledFor !== routes) {
        compiledFor = routes;
        compiled = Object.entries(routes).map(([name, pattern]) => [name, patternRegex(pattern)]);
        resolvedPath = null;
    }
    return compiled;
}

/** Name of the route the current URL matches (the first in table order, as before). */
function currentName(): string | null {
    const routes = compiledRoutes();
    const path = window.location.pathname;
    if (resolvedPath !== path) {
        resolvedPath = path;
        resolvedName = routes.find(([, re]) => re.test(path))?.[0] ?? null;
    }
    return resolvedName;
}

function current(name?: string): boolean | string | null {
    const now = currentName();
    if (name === undefined) return now;
    if (!now) return false;
    let re = namePatterns.get(name);
    if (!re) namePatterns.set(name, (re = namePatternRegex(name)));
    return re.test(now);
}

export function route(): { current: (name?: string) => boolean };
export function route(name: string, params?: Params, absolute?: boolean): string;
export function route(name?: string, params?: Params, absolute = false): unknown {
    if (name === undefined) return { current };
    const path = build(name, params);
    return absolute ? window.location.origin + path : path;
}

(globalThis as unknown as { route: typeof route }).route = route;
