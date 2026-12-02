/**
 * Starts the offline «امروز» (decisions/0349) after the first page has shown, from app.tsx: registers the service
 * worker (/sw.js, server/src/http/controllers/offline.ts), keeps the device's copy to the signed-in clinic and person,
 * and sends a page change that failed for lack of network to the offline view.
 *
 * Rules: runs only after the first paint and idle time (never slows the first load or a page change); the copy is
 * deleted on every page where nobody, or somebody else, is signed in.
 * Never: redirect a partial reload or a form send (a session being written must not be left), or register the
 * worker during development (Vite serves sources, not the build the worker caches).
 */
import { router } from '@inertiajs/react';
import { keepOnlyScope, scopeOf } from './vault';

/** The part of the shared `auth` prop that names the scope. */
export interface ScopeAuth {
    user: { id: number };
    clinic: { id: number } | null;
}

const scopeFrom = (auth: ScopeAuth | null | undefined) => (auth?.clinic ? scopeOf(auth.clinic.id, auth.user.id) : null);

/**
 * Starts everything for the page that opened first (`component`, and `auth` its shared prop). Side effects: a
 * service worker registration, router listeners, and a possible delete of the offline copy.
 */
export function startOffline(component: string, auth: ScopeAuth | null | undefined): void {
    // The offline view is drawn without a session (its shell carries none): it must read the copy, not delete it.
    if (component === 'OfflineToday') return;
    let scope = scopeFrom(auth);
    void keepOnlyScope(scope);
    router.on('success', (event) => {
        const next = scopeFrom((event.detail.page.props as { auth?: ScopeAuth | null }).auth);
        if (next === scope) return;
        scope = next;
        void keepOnlyScope(scope);
    });
    fallBackWhenOffline();
    if (scope && 'serviceWorker' in navigator && !import.meta.env.DEV) {
        navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
}

/**
 * A page change (an Inertia GET without `only`/`except`) that failed with no answer at all becomes a full load of
 * the same address, which the service worker answers with the offline «امروز» while the network is down.
 */
function fallBackWhenOffline(): void {
    let last: { url: string; navigation: boolean } | null = null;
    router.on('start', (event) => {
        const visit = event.detail.visit;
        last = { url: visit.url.href, navigation: visit.method === 'get' && !visit.only.length && !visit.except.length && !visit.async };
    });
    router.on('exception', (event) => {
        const noAnswer = !(event.detail.exception as { response?: unknown }).response;
        if (!noAnswer || !last?.navigation) return;
        event.preventDefault();
        window.location.assign(last.url);
    });
}
