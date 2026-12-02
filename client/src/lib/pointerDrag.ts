/**
 * Dragging with a finger as well as a mouse (owner 2026-11-15: «درگ اند دراپ‌ها در موبایل کار نمی‌کنه … نمادش (::)
 * باید باشه»). The browser's own drag and drop (`draggable`, `onDrop`) does not start from a touch on most phones,
 * so a list or board that can be dragged uses this instead: pointer events from a visible grip (⋮⋮, `GripVertical`),
 * which work the same for touch, pen and mouse.
 *
 * Rules:
 * - a drag starts only from the grip (`handle(item)`), so scrolling the page with a finger elsewhere still scrolls;
 *   the grip has `touch-action: none` for the same reason;
 * - it starts after the finger moves 6px, so a tap on the grip does nothing;
 * - the dragged element (`data-drag-item` around the grip) follows the finger with a transform, set on the element
 *   itself, so nothing re-renders per frame; places that accept a drop carry `data-drop="<key>"`;
 * - near the top or bottom of the screen the page scrolls, so a long list can be reordered on a phone;
 * - the buttons beside it (arrows, «انتقال به…») stay: a drag is never the only way (keyboards, screen readers).
 * Never: start from anything but the grip, or keep a transform after the finger lifts.
 */
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

const THRESHOLD_PX = 6;
const EDGE_PX = 72;
const SCROLL_STEP_PX = 12;

interface Drag<T> {
    item: T;
    el: HTMLElement;
    x: number;
    y: number;
    /** The page's scroll when the finger went down: the card sits in the page, so an auto-scroll moves it too. */
    scrollX: number;
    scrollY: number;
    moving: boolean;
}

/** Where the finger is: the `data-drop` key of the place under it, or null. */
function dropUnder(x: number, y: number): string | null {
    const hit = document.elementFromPoint(x, y);
    return (hit?.closest('[data-drop]') as HTMLElement | null)?.dataset.drop ?? null;
}

/**
 * Pointer dragging from a grip. `onDrop(item, key)` runs when the finger lifts over a `data-drop` place.
 * Returns the grip's props, the item being dragged and the key under it (for highlighting).
 */
export function usePointerDrag<T>(onDrop: (item: T, key: string) => void) {
    const drag = useRef<Drag<T> | null>(null);
    const [dragging, setDragging] = useState<T | null>(null);
    const [over, setOver] = useState<string | null>(null);
    const overRef = useRef<string | null>(null);

    const settle = () => {
        const d = drag.current;
        if (d) {
            d.el.style.transform = '';
            d.el.style.pointerEvents = '';
            d.el.style.zIndex = '';
            d.el.style.position = '';
        }
        drag.current = null;
        overRef.current = null;
        setDragging(null);
        setOver(null);
    };

    const handle = (item: T) => ({
        style: { touchAction: 'none' as const },
        onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
            if (e.button !== 0) return;
            const el = e.currentTarget.closest('[data-drag-item]') as HTMLElement | null;
            if (!el) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { item, el, x: e.clientX, y: e.clientY, scrollX: window.scrollX, scrollY: window.scrollY, moving: false };
        },
        onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (!d.moving) {
                if (Math.hypot(dx, dy) < THRESHOLD_PX) return;
                d.moving = true;
                // The element under the finger must be the target, not the dragged card itself.
                d.el.style.pointerEvents = 'none';
                d.el.style.position = 'relative';
                d.el.style.zIndex = '30';
                navigator.vibrate?.(8);
                setDragging(d.item);
            }
            if (e.clientY < EDGE_PX) window.scrollBy(0, -SCROLL_STEP_PX);
            else if (e.clientY > window.innerHeight - EDGE_PX) window.scrollBy(0, SCROLL_STEP_PX);
            // Add what the page scrolled since the drag began, or the card drifts from the finger by that much
            // (frontend review, 2026-11-15).
            d.el.style.transform = `translate(${dx + window.scrollX - d.scrollX}px, ${dy + window.scrollY - d.scrollY}px)`;
            const key = dropUnder(e.clientX, e.clientY);
            if (key !== overRef.current) {
                overRef.current = key;
                setOver(key);
            }
        },
        onPointerUp: () => {
            const d = drag.current;
            const key = overRef.current;
            settle();
            if (d?.moving && key !== null) onDrop(d.item, key);
        },
        onPointerCancel: settle,
    });

    return { handle, dragging, over };
}
