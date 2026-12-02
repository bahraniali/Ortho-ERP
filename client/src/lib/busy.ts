/**
 * One busy state for every button that sends something (owner's decisions 2026-11-15): about forty one-tap buttons
 * call `router.post`/`put`/`delete` themselves, each with its own idea of «busy» or none, so a second tap sent the
 * same thing twice. Instead of a prop on each, this watches Inertia: a write visit (not GET) that starts right after
 * a tap marks the tapped button busy until the visit ends.
 *
 * Rules:
 * - busy at once: `aria-disabled` and `data-busy`, and further taps on it are swallowed (no double submit);
 * - a spinner only after 150 ms (`data-busy="spin"`, app.css), so a quick answer never flickers;
 * - the button's own `disabled` is left to React, so a page's own disabling is never overwritten;
 * - GET visits (links, filters) and visits not started by a tap are left alone.
 * Never: keep a button busy after its visit finished, or block a tap on another button.
 */
import { router } from '@inertiajs/react';

const SPIN_AFTER_MS = 150;
/** How soon after a tap a visit counts as that tap's: the call runs in the same click handler, or one `await` later. */
const SAME_TAP_MS = 400;

let tapped: { el: HTMLElement; at: number } | null = null;

function swallowBusyTaps(e: Event): void {
    const el = (e.target as Element | null)?.closest?.('button, [role="button"]') as HTMLElement | null;
    if (!el) return;
    if (el.dataset.busy) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
    }
    tapped = { el, at: performance.now() };
}

function markBusy(el: HTMLElement): () => void {
    el.dataset.busy = '1';
    el.setAttribute('aria-disabled', 'true');
    el.setAttribute('aria-busy', 'true');
    const spin = window.setTimeout(() => {
        // The ring takes the button's own colour before its words are hidden (app.css `[data-busy=spin]`).
        el.style.setProperty('--busy-ink', getComputedStyle(el).color);
        el.dataset.busy = 'spin';
    }, SPIN_AFTER_MS);
    return () => {
        window.clearTimeout(spin);
        delete el.dataset.busy;
        el.removeAttribute('aria-disabled');
        el.removeAttribute('aria-busy');
        el.style.removeProperty('--busy-ink');
    };
}

/** Install once at start (app.tsx): the tap watcher and Inertia's start listener. */
export function watchBusyButtons(): void {
    document.addEventListener('click', swallowBusyTaps, true);
    router.on('start', (event) => {
        const visit = event.detail.visit;
        const t = tapped;
        if (visit.method === 'get' || !t || performance.now() - t.at > SAME_TAP_MS || !t.el.isConnected) return;
        tapped = null;
        const release = markBusy(t.el);
        const stop = router.on('finish', (e) => {
            if (e.detail.visit !== visit) return;
            stop();
            release();
        });
    });
}
