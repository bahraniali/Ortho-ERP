/**
 * An in-process stand-in for ORTHO Lab, used by tests and `LAB_DRIVER=fake`. Each feature registers its
 * own handlers in its own file under fake/ (imported from fake/index.ts) so the files do not collide.
 * Paths are matched as `/patients/:account/messages` patterns; state lives in `store`, reset by `reset()`.
 */
import type { LabActor, Method } from '../client.js';
import { LabError } from '../client.js';

/** A fake endpoint's handler: the acting doctor, the path's parameters, the query and the body. */
export type Handler = (ctx: { actor: LabActor; params: Record<string, string>; query: URLSearchParams; body: unknown }) => unknown | Promise<unknown>;

interface Route {
    method: Method;
    pattern: RegExp;
    keys: string[];
    handler: Handler;
}

export class FakeLab {
    private routes: Route[] = [];
    /** Feature state, keyed by feature name; cleared by reset(). */
    store = new Map<string, unknown>();
    private resets: Array<() => void> = [];

    on(method: Method, path: string, handler: Handler): void {
        const keys: string[] = [];
        const pattern = new RegExp('^' + path.replace(/:(\w+)/g, (_m, k: string) => (keys.push(k), '([^/]+)')) + '$');
        this.routes.push({ method, pattern, keys, handler });
    }

    /** Called from reset(); features register how to clear their state. */
    onReset(fn: () => void): void {
        this.resets.push(fn);
    }

    reset(): void {
        this.store.clear();
        this.resets.forEach((f) => f());
    }

    state<T>(key: string, init: () => T): T {
        if (!this.store.has(key)) this.store.set(key, init());
        return this.store.get(key) as T;
    }

    async handle(actor: LabActor, method: Method, fullPath: string, body: unknown): Promise<unknown> {
        const [path, qs = ''] = fullPath.split('?');
        for (const r of this.routes) {
            if (r.method !== method) continue;
            const m = r.pattern.exec(path);
            if (!m) continue;
            const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
            return r.handler({ actor, params, query: new URLSearchParams(qs), body });
        }
        throw new LabError(404, 'not_found');
    }
}
