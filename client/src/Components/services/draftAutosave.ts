/**
 * The treatment page's autosave (decisions/0301): the draft and the details save themselves a moment after the last
 * change, so the page has no «ذخیره پیش‌نویس» and no «ذخیره مشخصات», and nothing typed is lost to a reload.
 *
 * Rules:
 * - a save waits `DELAY` ms after the last change (one request per pause, not per key) and keeps the page's state
 *   (`preserveState`), so switches flipped meanwhile stay as they are;
 * - the server names things the page added (a new session's visit, a new action: `new_<n>` → a real code); those
 *   names are carried into whatever the person changed while the save was on its way (`carryNewCodes`);
 * - while a change is not saved yet, leaving the page asks first (the browser's own prompt, and Inertia's links);
 * - `flush` saves now and resolves when the server has answered (true when it took the value), for «انتشار».
 * Never: publish, or retry a save the server refused (the person sees why on the page).
 */
import { router } from '@inertiajs/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SaveState } from './SaveMode';

/** How long the page waits after the last change before saving. */
export const DELAY = 1200;

/** What the server answered for a save: its version of the value (for new codes), or the refusal. */
interface Saver<T> { url: string; payload: (value: T) => Record<string, unknown>; savedOf?: (props: Record<string, unknown>) => T | undefined }

/**
 * Codes the server gave to things the page added: the sessions' visits and the actions' codes, by position in the
 * list the page sent. Pure.
 */
export function newCodes(sent: unknown, saved: unknown): Map<string, string> {
    const out = new Map<string, string>();
    const pair = (a: unknown, b: unknown, field: string) => {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return;
        a.forEach((x, i) => {
            const from = (x as Record<string, unknown>)?.[field];
            const to = (b[i] as Record<string, unknown>)?.[field];
            if (typeof from === 'string' && typeof to === 'string' && from !== to) out.set(from, to);
        });
    };
    const s = sent as Record<string, unknown> | null;
    const v = saved as Record<string, unknown> | null;
    pair(s?.sessions, v?.sessions, 'visit');
    pair(s?.own_actions, v?.own_actions, 'code');
    return out;
}

/** The value with every code the server renamed swapped for its new name (codes are whole JSON strings). Pure. */
export function carryNewCodes<T>(value: T, renamed: Map<string, string>): T {
    if (!renamed.size) return value;
    let json = JSON.stringify(value);
    for (const [from, to] of renamed) json = json.split(JSON.stringify(from)).join(JSON.stringify(to));
    return JSON.parse(json) as T;
}

/**
 * Save `value` a moment after it changes. Inputs: the value, `setValue` (to carry new codes into it), and the
 * saver (route, request body, and where the saved value is in the page's props). Result: the state for the bar,
 * the last refusal's errors, and `flush`.
 */
export function useAutosave<T>(value: T, setValue: (v: T) => void, saver: Saver<T>) {
    const [state, setState] = useState<SaveState>('saved');
    const [errors, setErrors] = useState<Record<string, string>>({});
    const known = useRef(JSON.stringify(value));
    const latest = useRef(value);
    latest.current = value;
    const timer = useRef<number | undefined>(undefined);
    const waiting = useRef<Array<(ok: boolean) => void>>([]);
    const saverRef = useRef(saver);
    saverRef.current = saver;

    const save = useCallback(() => {
        window.clearTimeout(timer.current);
        const sent = latest.current;
        const json = JSON.stringify(sent);
        if (json === known.current) {
            setState('saved');
            waiting.current.splice(0).forEach((f) => f(true));
            return;
        }
        setState('saving');
        // `async`: a save never cancels, or is cancelled by, another request of the page (an instant card's).
        router.put(saverRef.current.url, saverRef.current.payload(sent) as never, {
            async: true,
            preserveScroll: true,
            preserveState: true,
            onSuccess: (page) => {
                const saved = saverRef.current.savedOf?.(page.props as Record<string, unknown>);
                const renamed = saved === undefined ? new Map<string, string>() : newCodes(sent, saved);
                known.current = JSON.stringify(carryNewCodes(sent, renamed));
                if (renamed.size) setValue(carryNewCodes(latest.current, renamed));
                setErrors({});
                const changedMeanwhile = JSON.stringify(carryNewCodes(latest.current, renamed)) !== known.current;
                setState(changedMeanwhile ? 'pending' : 'saved');
                if (changedMeanwhile) timer.current = window.setTimeout(save, DELAY);
                else waiting.current.splice(0).forEach((f) => f(true));
            },
            onError: (e) => {
                setErrors(e as Record<string, string>);
                setState('failed');
                waiting.current.splice(0).forEach((f) => f(false));
            },
        });
    }, [setValue]);

    useEffect(() => {
        if (JSON.stringify(value) === known.current) return;
        setState('pending');
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(save, DELAY);
    }, [value, save]);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    /** Save now (if anything waits) and resolve when the server has answered: true when it took the value. */
    const flush = useCallback(() => new Promise<boolean>((resolve) => {
        waiting.current.push(resolve);
        save();
    }), [save]);

    return { state, errors, flush };
}

/**
 * Ask before leaving while `unsaved`: the browser's prompt for a reload or a closed tab, and a confirmation for an
 * Inertia link (a GET visit) to another page.
 */
export function useLeaveGuard(unsaved: boolean): void {
    useEffect(() => {
        if (!unsaved) return;
        const onUnload = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', onUnload);
        const off = router.on('before', (ev) => {
            const visit = ev.detail.visit;
            if (visit.method === 'get' && !window.confirm('آخرین تغییر هنوز ذخیره نشده است. صفحه را ترک می‌کنید؟')) ev.preventDefault();
        });
        return () => {
            window.removeEventListener('beforeunload', onUnload);
            off();
        };
    }, [unsaved]);
}
