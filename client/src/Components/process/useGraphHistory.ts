import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Graph } from './types';

/**
 * Undo and redo for the process editor (owner's review 2026-11-08, decisions/0242): every change of
 * the graph goes through `set`, which keeps the graph before it. Fast typing in one field is one step,
 * not one per letter: a change marked `typing` within a second of the last one joins it.
 * Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) work outside text fields, where the browser's own undo stays.
 * Never: keep more than 100 steps (a long session would otherwise hold every graph).
 */
const LIMIT = 100;
const JOIN_MS = 1000;

export interface GraphHistory {
    /** Change the graph; `typing` joins it to the previous change when that was a moment ago. */
    set: (next: Graph, typing?: boolean) => void;
    undo: () => void;
    redo: () => void;
    canUndo: boolean;
    canRedo: boolean;
}

/** The history around the editor's graph. `current` is the graph shown; `apply` puts a graph in its place. */
export function useGraphHistory(current: Graph, apply: (g: Graph) => void): GraphHistory {
    const past = useRef<Graph[]>([]);
    const future = useRef<Graph[]>([]);
    const lastTyped = useRef(0);
    const now = useRef(current);
    now.current = current;
    const [, redraw] = useState(0);

    const set = useCallback((next: Graph, typing = false) => {
        const t = Date.now();
        if (!(typing && t - lastTyped.current < JOIN_MS)) past.current = [...past.current, now.current].slice(-LIMIT);
        lastTyped.current = typing ? t : 0;
        future.current = [];
        apply(next);
        redraw((n) => n + 1);
    }, [apply]);
    const step = useCallback((from: MutableRefObject<Graph[]>, to: MutableRefObject<Graph[]>) => {
        const g = from.current.at(-1);
        if (!g) return;
        from.current = from.current.slice(0, -1);
        to.current = [...to.current, now.current];
        lastTyped.current = 0;
        apply(g);
        redraw((n) => n + 1);
    }, [apply]);
    const undo = useCallback(() => step(past, future), [step]);
    const redo = useCallback(() => step(future, past), [step]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey)) return;
            const el = e.target as HTMLElement | null;
            if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
            const k = e.key.toLowerCase();
            if (k === 'z' && !e.shiftKey) undo();
            else if ((k === 'z' && e.shiftKey) || k === 'y') redo();
            else return;
            e.preventDefault();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [undo, redo]);

    return { set, undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}
