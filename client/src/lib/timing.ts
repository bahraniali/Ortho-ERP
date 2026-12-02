import { router } from '@inertiajs/react';
import { xsrf } from './http';

/**
 * Measures how fast pages show on this device and reports it to the clinic server, which sends the
 * median and 90th percentile to Ortho Core's dashboard (server/src/domain/system/pageTimings.ts).
 *
 * - `open`: from navigation start to the first page painted (performance.now() at that frame);
 * - `visit`: from the start of a link's visit to the next page painted.
 * Background reloads (badges, polling: `async` or partial `only` visits) are not page changes and
 * are left out. Reports go in batches of ten, and the rest when the tab is hidden, with `keepalive`
 * so they survive the page closing. Measuring must never disturb the app: every failure is ignored.
 * Never sends anything but the kind, the duration and the page's component name.
 */
type Report = { kind: 'open' | 'visit'; ms: number; page?: string };

const BATCH = 10;
let pending: Report[] = [];

/** Starts measuring; call once, right after the app's first render. `page` is the first component. */
export function startPageTiming(page: string): void {
    afterPaint(() => add({ kind: 'open', ms: performance.now(), page }));
    let started: number | null = null;
    router.on('start', (event) => {
        const v = event.detail.visit;
        started = v.method === 'get' && !v.async && v.only.length === 0 ? performance.now() : null;
    });
    router.on('navigate', (event) => {
        if (started === null) return;
        const from = started;
        started = null;
        afterPaint(() => add({ kind: 'visit', ms: performance.now() - from, page: event.detail.page.component }));
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush();
    });
}

/** Runs after the browser has painted the frame that is being prepared now. */
function afterPaint(run: () => void): void {
    requestAnimationFrame(() => setTimeout(run, 0));
}

function add(r: Report): void {
    pending.push(r);
    if (pending.length >= BATCH) flush();
}

function flush(): void {
    if (pending.length === 0) return;
    const timings = pending;
    pending = [];
    try {
        void fetch(route('timings.store'), {
            method: 'POST',
            keepalive: true,
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'X-XSRF-TOKEN': xsrf() },
            body: JSON.stringify({ timings }),
        }).catch(() => undefined);
    } catch {
        // A browser without keepalive fetch simply reports nothing.
    }
}
