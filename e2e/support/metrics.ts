/**
 * How much a scenario asks of the people at the desk and the chair (decisions/0294): screens they pass through,
 * dialogs opened, taps and fields typed, counted in the browser while the scenario runs, plus the dead ends the
 * flows note where today's screens make them detour. Later phases compare their numbers with e2e/BASELINE.md.
 *
 * What counts:
 * - screen: the first page an actor opens, then every Inertia visit that lands on another page or tab (path or
 *   `?tab=` changed); a form that returns to the same page is not a new screen;
 * - dialog: every `role="dialog"` that appears;
 * - tap: every trusted click (Playwright's clicks are real input events) and every choice in a `<select>`;
 * - field: every text box, number or text area typed into (counted once per box per screen).
 * Never: change what the page does; the listeners only watch.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page, TestInfo } from 'playwright/test';
import { OUT_DIR } from './harness';

/** The counts of one scenario run. */
export interface ScenarioCounts {
    scenario: string;
    project: string;
    screens: number;
    dialogs: number;
    taps: number;
    fields: number;
    deadEnds: string[];
    /** Screens per actor (desk, doctor…), to see who carries the work. */
    byActor: Record<string, { screens: number; dialogs: number; taps: number; fields: number }>;
    /** Every counted event in order («desk tap: ثبت نوبت»), to see what changed between two runs. */
    log: string[];
}

type Kind = 'screen' | 'dialog' | 'tap' | 'field';

/** Runs in every page before the app: reports what the person does to the binding below. */
function watchThePage(): void {
    const report = (kind: string, what = '') => (window as unknown as { __e2eCount: (k: string, w: string) => void }).__e2eCount(kind, what.replace(/\s+/g, ' ').trim().slice(0, 60));
    let place = '';
    const placeOf = (url: string) => {
        const u = new URL(url, location.href);
        return `${u.pathname}?tab=${u.searchParams.get('tab') ?? ''}`;
    };
    const visit = (url: string) => {
        const next = placeOf(url);
        if (next !== place) report('screen', next);
        place = next;
    };
    // The file's tabs change only the address (history), not the page: each is a screen of its own to a person.
    for (const method of ['pushState', 'replaceState'] as const) {
        const original = history[method].bind(history);
        history[method] = (data: unknown, unused: string, url?: string | URL | null) => {
            original(data, unused, url);
            if (url && place) visit(String(url));
        };
    }
    let typed = new WeakSet<EventTarget>();
    document.addEventListener('inertia:navigate', (e) => {
        visit((e as CustomEvent<{ page: { url: string } }>).detail.page.url);
        typed = new WeakSet();
    });
    window.addEventListener('DOMContentLoaded', () => {
        if (!place) visit(location.href);
        // By title: a dialog React draws again after a save (same title, new element) was not opened again.
        let open = new Set<string>();
        new MutationObserver(() => {
            const now = new Set(Array.from(document.querySelectorAll('[role="dialog"]')).map((d) => d.querySelector('h2')?.textContent ?? ''));
            for (const title of now) if (!open.has(title)) report('dialog', title);
            open = now;
        }).observe(document.body, { childList: true, subtree: true });
    });
    const nameOf = (el: Element | null | undefined) => el?.getAttribute('aria-label') || el?.textContent || '';
    document.addEventListener('click', (e) => e.isTrusted && report('tap', nameOf((e.target as HTMLElement | null)?.closest('button, a, label, [role]'))), true);
    document.addEventListener('change', (e) => (e.target as Element | null)?.tagName === 'SELECT' && report('tap', `select ${(e.target as HTMLSelectElement).selectedOptions[0]?.textContent ?? ''}`), true);
    document.addEventListener('input', (e) => {
        const t = e.target as HTMLElement | null;
        if (!t || t.tagName === 'SELECT' || typed.has(t)) return;
        typed.add(t);
        report('field', t.getAttribute('aria-label') ?? t.getAttribute('placeholder') ?? t.tagName);
    }, true);
}

/** The counter of one scenario; every actor's page is attached to it. */
export class Metrics {
    private totals: Record<Kind, number> = { screen: 0, dialog: 0, tap: 0, field: 0 };
    private actors: ScenarioCounts['byActor'] = {};
    private deadEnds: string[] = [];
    private log: string[] = [];

    /** Count what happens on this page as the actor's work. Call before the page opens anything. */
    async watch(page: Page, actor: string): Promise<void> {
        this.actors[actor] ??= { screens: 0, dialogs: 0, taps: 0, fields: 0 };
        const mine = this.actors[actor];
        await page.exposeBinding('__e2eCount', (_source, kind: Kind, what: string) => {
            this.totals[kind]++;
            mine[`${kind}s` as 'screens']++;
            this.log.push(`${actor} ${kind}: ${what}`);
        });
        await page.addInitScript(watchThePage);
    }

    /** A place where the scenario had to detour or type a reason the screens should not need. */
    deadEnd(what: string): void {
        if (!this.deadEnds.includes(what)) this.deadEnds.push(what);
    }

    /** The counts so far. */
    counts(scenario: string, project: string): ScenarioCounts {
        const t = this.totals;
        return { scenario, project, screens: t.screen, dialogs: t.dialog, taps: t.tap, fields: t.field, deadEnds: this.deadEnds, byActor: this.actors, log: this.log };
    }

    /** Write the counts next to the run's other output (.out/metrics) for the baseline table. */
    save(testInfo: TestInfo): void {
        const counts = this.counts(testInfo.title, testInfo.project.name);
        const dir = path.join(OUT_DIR, 'metrics');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${testInfo.project.name}--${slug(testInfo.title)}.json`), JSON.stringify(counts, null, 2));
    }
}

const slug = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
