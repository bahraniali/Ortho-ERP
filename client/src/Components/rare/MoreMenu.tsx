/**
 * «بیشتر»: a small menu for the actions that do not fit a phone's header (owner's ask 2026-11-15: six buttons
 * wrapped onto several lines on a phone). It holds the same actions as the buttons it stands for, so nothing is
 * reachable only on a computer. Keyboard: Enter or Space opens it on the first item, the arrows move, Escape and
 * Tab close it and Escape gives the focus back to «بیشتر». It never runs an action on its own. In `rare/` (decisions/0106)
 * to keep the first page's size: only a phone draws it, and the background file is there by the time one taps it.
 */
import { Link } from '@inertiajs/react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Dots } from '@/lib/icons';

/** One entry: a page to open (`href`) or something to do on this page (`onClick`). */
export interface MenuAction { key: string; label: string; icon: ReactNode; href?: string; onClick?: () => void; title?: string }

/** The «بیشتر» button and its list; `className` places the button (e.g. only on a phone). */
export default function MoreMenu({ items, className = '' }: { items: MenuAction[]; className?: string }) {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const listId = useId();
    const entries = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

    useEffect(() => {
        if (!open) return;
        entries()[0]?.focus();
        const outside = (e: PointerEvent) => {
            if (!box.current?.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('pointerdown', outside);
        return () => document.removeEventListener('pointerdown', outside);
    }, [open]);

    const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
            setOpen(false);
            trigger.current?.focus();
        } else if (e.key === 'Tab') setOpen(false);
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const list = entries();
            const at = list.indexOf(document.activeElement as HTMLElement);
            list[(at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
        }
    };
    const item = 'flex min-h-11 w-full items-center gap-2 px-3 text-start text-[14px] hover:bg-canvas';

    return (
        <div ref={box} className={`relative ${className}`} onKeyDown={onKey}>
            <button ref={trigger} type="button" className="btn-secondary" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen((o) => !o)}>
                <Dots size={18} />بیشتر
            </button>
            {open && (
                <ul id={listId} role="menu" aria-label="کارهای دیگر" className="card pop-in absolute left-0 top-full z-20 mt-1 w-60 py-1 shadow-float">
                    {items.map((m) => (
                        <li key={m.key} role="none">
                            {m.href
                                ? <Link href={m.href} role="menuitem" title={m.title} className={item} onClick={() => setOpen(false)}>{m.icon}{m.label}</Link>
                                : <button type="button" role="menuitem" title={m.title} className={item} onClick={() => { setOpen(false); m.onClick?.(); }}>{m.icon}{m.label}</button>}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
