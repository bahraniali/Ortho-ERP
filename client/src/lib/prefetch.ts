import { router } from '@inertiajs/react';

/**
 * Starting a menu visit before the tap ends, so the next page is usually there when the finger lifts.
 *
 * Inertia prefetches on mouse hover only; a phone has no hover, so the touch start is added. The
 * answer is kept for five seconds only: a reception desk changes the calendar all day, and an older
 * copy would show a visit list without the visit just booked. Used only on menu links, whose pages
 * have no side effects: never on a link that opens a patient (that GET is audited as `patient.viewed`
 * and a prefetch would record an opening that never happened) or on rows a finger may scroll past.
 */
const KEEP_FOR = '5s';

/** Link props for a menu item: prefetch on hover (mouse) and on touch start (phone). */
export function menuPrefetch(href: string) {
    return {
        prefetch: 'hover' as const,
        cacheFor: KEEP_FOR,
        onTouchStart: () => router.prefetch(href, { method: 'get' }, { cacheFor: KEEP_FOR }),
    };
}
