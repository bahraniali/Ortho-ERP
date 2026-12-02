/**
 * Keeping the page where it was after an action on it (owner 2026-11-15: «وقتی روی یک چیزی کلیک می‌کنیم، صفحه به
 * بالا برمیگرده حتی وقتی بهتره که صفحه رو در همونجا داشته باشیم»). Inertia scrolls to the top after every visit
 * unless the call says `preserveScroll`, and most of the app's actions (a tick, «شروع»، «انجام شد», a save) post and
 * come back to the same page without saying it, so the person lost their place in the list.
 *
 * Rule, given to Inertia as the default for every visit (app.tsx): a POST, PUT, PATCH or DELETE that ends on the page
 * it started from keeps the scroll; one that lands on another page (opening a notification, «ثبت و رفتن به پرونده»)
 * starts at the top as before. A visit that says `preserveScroll` itself keeps its own choice; GET visits (links,
 * filters) are unchanged.
 */
import type { Page, VisitOptions } from '@inertiajs/core';

const pathOf = (url: string) => new URL(url, window.location.origin).pathname;

/** The default options Inertia merges into each visit (`createInertiaApp({ defaults: { visitOptions } })`). */
export function keepPlace(_href: string, options: VisitOptions): Partial<VisitOptions> {
    const method = (options.method ?? 'get').toLowerCase();
    if (method === 'get' || options.preserveScroll !== undefined) return {};
    const from = window.location.pathname;
    return { preserveScroll: (page: Page) => pathOf(page.url) === from };
}
