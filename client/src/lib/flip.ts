/**
 * A tiny FLIP for live lists (owner's decisions 2026-11-15, decisions/0347): when a board refreshes, a row that moved
 * slides from where it was to where it is now (220 ms), and a row that was not there rises 6 px (200 ms) on a brand-50
 * wash that fades over 1.2 s, so the desk sees what changed without reading the list again.
 * Rules: rows are found by `data-flip="<key>"` under the root, keys unique on the page (a row may move between lists);
 * positions are relative to the root, so a scroll between two refreshes is not taken for a move; all rows move at once
 * (a list people scan is never staggered); transform and opacity only, plus the one background wash.
 * Never: animate on the first paint, delay a page change, or run when the device asks for reduced motion.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';

type Places = Map<string, DOMRect>;

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Where each keyed row sits now, relative to the root's corner. */
function measure(root: HTMLElement): Places {
    const origin = root.getBoundingClientRect();
    const places: Places = new Map();
    root.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
        const r = el.getBoundingClientRect();
        places.set(el.dataset.flip!, new DOMRect(r.left - origin.left, r.top - origin.top, r.width, r.height));
    });
    return places;
}

/** Slide each moved row from its old place and raise each new one; rows that stayed put are left alone. */
function play(root: HTMLElement, before: Places, after: Places): void {
    const wash = getComputedStyle(root).getPropertyValue('--color-brand-50');
    root.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
        const was = before.get(el.dataset.flip!);
        const now = after.get(el.dataset.flip!)!;
        if (!was) {
            el.animate([{ transform: 'translateY(6px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
            // One keyframe: the wash fades back into the row's own background, whatever that is (a seated call is brand-50 itself).
            if (wash) el.animate([{ backgroundColor: wash, offset: 0 }], { duration: 1200, easing: 'ease-out' });
            return;
        }
        const dx = was.left - now.left;
        const dy = was.top - now.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
        el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    });
}

/**
 * Animate the keyed rows under `root` each time `data` changes (a new object from the server's refresh). Inputs: the
 * list's container and the props it draws. No result; side effects are Web Animations on the rows only.
 */
export function useFlip(root: RefObject<HTMLElement | null>, data: unknown): void {
    const last = useRef<{ data: unknown; places: Places } | null>(null);
    useLayoutEffect(() => {
        const el = root.current;
        if (!el) return;
        const places = measure(el);
        const prev = last.current;
        last.current = { data, places };
        if (prev && prev.data !== data && !reduced()) play(el, prev.places, places);
    });
}
