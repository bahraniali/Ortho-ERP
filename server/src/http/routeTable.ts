/**
 * Named routes, like route() in the lab. The router registers every route here; the domain
 * layer and the client (through window.__ROUTES__) build URLs from the same table.
 */
const table = new Map<string, string>();

export function registerRoute(name: string, path: string): void {
    table.set(name, path);
}

export function routeTable(): Record<string, string> {
    return Object.fromEntries(table);
}

export type RouteParams = number | string | Array<number | string> | Record<string, unknown> | undefined;

/** Fill ":param" placeholders in order (or by name); extra named params become the query string. */
export function route(name: string, params?: RouteParams): string {
    const pattern = table.get(name);
    if (pattern === undefined) throw new Error(`Route [${name}] not defined.`);
    const keys = [...pattern.matchAll(/:(\w+)/g)].map((m) => m[1]);
    let named: Record<string, unknown> = {};
    if (Array.isArray(params)) keys.forEach((k, i) => (named[k] = params[i]));
    else if (params !== undefined && params !== null && typeof params === 'object') named = { ...params };
    else if (params !== undefined) named[keys[0]] = params;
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
