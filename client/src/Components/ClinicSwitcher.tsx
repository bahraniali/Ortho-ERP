/**
 * The clinic this page works in, always in sight, with the switch beside it (identity audit 2026-12-18,
 * decisions/0388): before, «تغییر مطب» was small text under the person's name and nothing on the page said which
 * clinic a patient or payment would go to. With one clinic it is a plain label. A switch reloads into the dashboard;
 * other open tabs keep their page and are refused (and reloaded) at their next write.
 */
import { router, usePage } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';
import { Building2, Check, ChevronDown } from '@/lib/icons';
import type { SharedProps } from '@/types';

/** `compact`: the phone's top bar; otherwise a full-width block under the brand in the menu. */
export default function ClinicSwitcher({ compact = false }: { compact?: boolean }) {
    const { auth } = usePage<SharedProps>().props;
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: Event) => {
            if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', close);
        return () => {
            document.removeEventListener('mousedown', close);
            document.removeEventListener('keydown', close);
        };
    }, [open]);
    const current = auth?.clinic;
    if (!current) return null;
    const many = auth!.memberships.length > 1;
    const label = (
        <>
            <Building2 size={compact ? 16 : 18} className="shrink-0 text-brand-700" />
            <span className="min-w-0 flex-1 text-right">
                {!compact && <span className="block text-[11px] leading-4 text-faint">مطب فعلی</span>}
                <span className="block truncate font-semibold leading-5">{current.name}</span>
            </span>
            {many && <ChevronDown size={14} className="shrink-0 text-faint" />}
        </>
    );
    const shape = compact ? 'flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-2' : 'flex w-full items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2';
    // One clinic on a computer: the brand above already names it, and there is nothing to switch to.
    if (!many) return compact ? <div className={shape}>{label}</div> : null;
    return (
        <div ref={box} className={`relative ${compact ? 'min-w-0 flex-1' : 'mx-3 mt-2'}`}>
            <button type="button" className={`${shape} hover:bg-subtle`} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="listbox" title="تغییر مطب">
                {label}
            </button>
            {open && (
                <ul role="listbox" aria-label="مطب‌های شما" className="absolute inset-x-0 top-full z-50 mt-1 max-h-80 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-lg">
                    {auth!.memberships.map((m) => (
                        <li key={m.id} role="option" aria-selected={m.id === current.id}>
                            <button
                                type="button"
                                className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-right hover:bg-subtle disabled:font-semibold"
                                disabled={m.id === current.id}
                                onClick={() => router.post(route('clinic.switch'), { clinic_id: m.id })}
                            >
                                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                                {m.id === current.id && <Check size={16} className="text-brand-700" />}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
