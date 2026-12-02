/**
 * The toast after a save or an error (decisions/0347): dark, with an icon, rising with a spring and leaving in 160 ms
 * (owner's decisions 2026-11-15: exits shorter than entries). With `undo` it shows «برگرداندن» and a bar that empties
 * over the ten seconds it stays; a tap runs the undo on the server (decisions/0321). Swiping it down or «بستن»
 * dismisses it. In the first-load file (lib/chunks.ts), so a cold load's first action does not wait for the background one.
 * Above an open dialog: a modal `<dialog>` (ui.tsx Modal) makes everything outside it inert, popovers included, so
 * while one is open the toast is drawn inside it, as a `popover="manual"` in the top layer so the dialog's overflow
 * and transforms do not clip it; otherwise in the body. Measured in Chromium: a popover in the body above a modal
 * cannot be tapped, one inside it can (frontend review, 2026-11-15).
 * Errors are `role="alert"`, the rest `role="status"`.
 * Never: run the undo more than once, or stay after its time.
 */
import { router } from '@inertiajs/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, X } from '@/lib/icons';
import type { SharedProps } from '@/types';

/** One message; a new `id` each time, so the same words twice in a row still show and time out afresh. */
export type ToastMessage = { id: number; tone: 'ok' | 'bad'; text: string; undo?: SharedProps['flash']['undo'] };

/** How long a toast stays: «برگرداندن» needs time to be read and reached (decisions/0321); a plain message goes sooner. */
const TOAST_MS = { plain: 4500, undo: 10_000 };
/** The exit, shorter than the entry (owner's decisions 2026-11-15: exits shorter than entries); app.css `toast-out`. */
const TOAST_OUT_MS = 160;
/** How far a finger pulls the toast down before letting go dismisses it. */
const TOAST_SWIPE_PX = 40;

/** The topmost open modal dialog that is not leaving, or the body: where a tap on the toast still lands. */
function topHost(): HTMLElement {
    const open = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].filter((d) => d.matches(':modal') && !d.hasAttribute('data-leaving'));
    return open.at(-1) ?? document.body;
}

/**
 * Where to draw the toast, followed while it shows: a dialog opening, leaving or going away moves it. It starts in the
 * body and picks a dialog only after the commit: a toast often comes in the same render that closes the dialog it was
 * saved from, and a dialog picked during render may be gone by the commit (phone e2e, 2026-11-15). A dialog unmounted
 * with the toast inside is noticed by the observer, which moves the toast back to the body.
 */
function useToastHost(): HTMLElement {
    const [host, setHost] = useState<HTMLElement>(document.body);
    useLayoutEffect(() => {
        setHost(topHost());
        const observer = new MutationObserver(() => setHost(topHost()));
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'data-leaving'] });
        return () => observer.disconnect();
    }, []);
    return host;
}

/** The toast; `onGone` once it has left, `onUndoFailed` with the server's reason when «برگرداندن» was refused. */
export default function Toast({ toast, onGone, onUndoFailed }: { toast: ToastMessage; onGone: () => void; onUndoFailed: (text: string) => void }) {
    const [leaving, setLeaving] = useState(false);
    const [pull, setPull] = useState<{ y: number; dy: number } | null>(null);
    const host = useToastHost();
    const box = useRef<HTMLDivElement>(null);
    // A new host draws a new element: put it in the top layer again (where the browser has popovers). Never on an
    // element outside the document (its dialog already removed): showPopover throws there; the move to the body follows.
    useLayoutEffect(() => {
        const el = box.current;
        if (el?.isConnected && 'showPopover' in el && !el.matches(':popover-open')) el.showPopover();
    }, [host]);
    const leave = () => {
        if (leaving) return;
        setLeaving(true);
        window.setTimeout(onGone, TOAST_OUT_MS);
    };
    useEffect(() => {
        const t = window.setTimeout(leave, toast.undo ? TOAST_MS.undo : TOAST_MS.plain);
        return () => window.clearTimeout(t);
    }, []);
    const undo = () => {
        const u = toast.undo!;
        leave();
        router.post(u.url, u.data ?? {}, { preserveScroll: true, onError: (e) => onUndoFailed(Object.values(e)[0] ?? 'برنگشت.') });
    };
    const release = () => {
        if (pull && pull.dy > TOAST_SWIPE_PX) leave();
        setPull(null);
    };
    return createPortal(
        <div
            ref={box}
            popover="manual"
            role={toast.tone === 'bad' ? 'alert' : 'status'}
            className={`${leaving ? 'toast-out' : 'toast-in'} fixed inset-x-4 top-auto bottom-[calc(6rem+env(safe-area-inset-bottom))] z-50 mx-auto w-fit max-w-sm touch-none overflow-hidden rounded-2xl bg-ink text-[15px] text-canvas shadow-float lg:inset-x-auto lg:bottom-5 lg:left-5`}
            style={pull ? { transform: `translateY(${Math.max(0, pull.dy)}px)` } : undefined}
            onPointerDown={(e) => {
                if ((e.target as Element).closest('button')) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                setPull({ y: e.clientY, dy: 0 });
            }}
            onPointerMove={(e) => pull && setPull({ y: pull.y, dy: e.clientY - pull.y })}
            onPointerUp={release}
            onPointerCancel={() => setPull(null)}
        >
            <div className="flex items-center gap-3 py-2.5 ps-2.5 pe-2">
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white ${toast.tone === 'ok' ? 'bg-ok' : 'bg-bad'}`} aria-hidden>
                    {toast.tone === 'ok' ? <Check size={18} /> : <AlertTriangle size={18} />}
                </span>
                <span>{toast.text}</span>
                {toast.undo && <button type="button" className="press min-h-11 shrink-0 rounded-xl border border-canvas/30 px-3 font-semibold hover:bg-canvas/10" onClick={undo}>برگرداندن</button>}
                <button type="button" className="flex min-h-11 min-w-9 shrink-0 items-center justify-center rounded-xl text-canvas/70 hover:text-canvas" aria-label="بستن" onClick={leave}><X size={16} /></button>
            </div>
            {toast.undo && <span className="toast-timer block h-0.5 origin-right bg-canvas/50 motion-reduce:hidden" style={{ animationDuration: `${TOAST_MS.undo}ms` }} aria-hidden />}
        </div>,
        host,
    );
}

