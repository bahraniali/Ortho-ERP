/**
 * How fast pages open on the staff's own phones and computers (owner's ask 2026-10-27: decide
 * speed work from real numbers, not guesses).
 *
 * The browser reports two kinds of time (client/src/lib/timing.ts):
 * - `open`: from the address being entered to the first page on screen (a cold start);
 * - `visit`: from a tap on a link to the next page on screen.
 * The last 15 minutes are kept in memory and reported to Ortho Core as median and 90th percentile
 * in each heartbeat, where the app's dashboard charts them over 90 days.
 *
 * Rules it guarantees:
 * - real measurements only: a kind with no report in the window sends no number at all, never a 0
 *   (owner's rule: no made-up numbers on any screen);
 * - no personal data: only a kind, a duration and, for slow pages, the page's component name;
 * - bounded: at most MAX_KEPT reports, impossible durations dropped.
 *
 * Never: write to the database, or keep anything about who reported.
 */
import { logger } from '../../lib/logger.js';

/** The two measured moments; see the module comment. */
export type TimingKind = 'open' | 'visit';

/** One report from a browser. */
export interface PageTiming {
    kind: TimingKind;
    /** Milliseconds. */
    ms: number;
    /** The Inertia component shown, such as `Patients/Index`. */
    page?: string;
}

/** Reports older than this leave the numbers; Core samples every five minutes, so a window of three samples. */
export const WINDOW_MS = 15 * 60_000;
/** Enough for a busy server's window; the oldest go first. */
const MAX_KEPT = 5000;
/** Longer than this is a phone put to sleep mid-load, not a page time. */
const MAX_MS = 120_000;
/** A page that takes longer is logged by name, to find the screen that needs work. */
const SLOW_MS = 3000;

let kept: { at: number; kind: TimingKind; ms: number }[] = [];

/** Takes a browser's reports; drops impossible durations. Side effect: a log line per slow page. */
export function recordPageTimings(reports: PageTiming[], now = Date.now()): void {
    for (const r of reports) {
        if (!(r.ms > 0 && r.ms < MAX_MS)) continue;
        kept.push({ at: now, kind: r.kind, ms: Math.round(r.ms) });
        if (r.ms > SLOW_MS) logger.info({ kind: r.kind, ms: Math.round(r.ms), page: r.page }, 'slow page');
    }
    if (kept.length > MAX_KEPT) kept = kept.slice(-MAX_KEPT);
}

/**
 * The heartbeat's speed metrics for the last WINDOW_MS: `page_<kind>_p50_ms`, `page_<kind>_p90_ms`
 * per kind that has reports, and `page_timings_15m`, how many reports they rest on.
 */
export function pageTimingMetrics(now = Date.now()): Record<string, number> {
    kept = kept.filter((r) => now - r.at <= WINDOW_MS);
    const metrics: Record<string, number> = {};
    for (const kind of ['open', 'visit'] as const) {
        const times = kept.filter((r) => r.kind === kind).map((r) => r.ms).sort((a, b) => a - b);
        if (times.length === 0) continue;
        metrics[`page_${kind}_p50_ms`] = percentile(times, 0.5);
        metrics[`page_${kind}_p90_ms`] = percentile(times, 0.9);
    }
    if (kept.length > 0) metrics.page_timings_15m = kept.length;
    return metrics;
}

/** Nearest-rank percentile of sorted values. */
function percentile(sorted: number[], p: number): number {
    return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

/** Forgets every report (tests). */
export function clearPageTimings(): void {
    kept = [];
}
