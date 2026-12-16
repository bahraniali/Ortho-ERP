/**
 * The shared UI primitives every page builds from (headers, fields, cards, badges, modals, side panels, toggles,
 * number and password inputs, choices), on the design tokens of app.css.
 * Never: give a page its own variant of a primitive here; a new need becomes a prop or a new primitive.
 */
import { Link } from '@inertiajs/react';
import { ChevronDown, Eye, EyeOff, Info, X } from '@/lib/icons';
import { type CSSProperties, InputHTMLAttributes, type PointerEvent as ReactPointerEvent, ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toLatinDigits, toPersianDigits } from '@/lib/format';
import type { Page } from '@/types';

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
    return (
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
                <h1 className="text-[1.6rem] leading-tight font-bold">{title}</h1>
                {subtitle && <p className="mt-1 text-muted">{subtitle}</p>}
            </div>
            {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
    );
}

export function Field({ label, error, hint, tip = false, children, className = '' }: { label?: ReactNode; error?: string; hint?: ReactNode; tip?: boolean; children: ReactNode; className?: string }) {
    // With `tip`, the hint hides behind an (i) next to the label, so forms read short.
    const [shown, setShown] = useState(false);
    return (
        <div className={className}>
            {label && (
                <div className="flex items-center gap-1">
                    <label className="label">{label}</label>
                    {tip && hint && <button type="button" className="hit mb-1.5 text-faint hover:text-brand-600" aria-label="راهنما" aria-expanded={shown} onClick={() => setShown(!shown)}><Info size={15} /></button>}
                </div>
            )}
            {children}
            {hint && !error && (!tip || shown) && <p className="mt-1 text-[12px] text-faint">{hint}</p>}
            {error && <p className="mt-1 text-[12px] text-bad" role="alert">{error}</p>}
        </div>
    );
}

/**
 * A badge's meaning as one of the pastel families (decisions/0347): a soft fill and its own deep ink, no border, so
 * a row of states reads by colour family rather than by outlined boxes. `info` and `lav` are for kinds, not alarms.
 */
const badgeTones = {
    gray: 'bg-subtle text-muted',
    brand: 'bg-brand-50 text-brand-700',
    ok: 'bg-mint text-mint-ink',
    warn: 'bg-sun text-sun-ink',
    bad: 'bg-peach text-peach-ink',
    info: 'bg-sky text-sky-ink',
    lav: 'bg-lav text-lav-ink',
} as const;

export function Badge({ tone = 'gray', children }: { tone?: keyof typeof badgeTones; children: ReactNode }) {
    return <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${badgeTones[tone]}`}>{children}</span>;
}

const dotTones = { brand: 'text-brand-600', ok: 'text-ok', warn: 'text-warn', bad: 'text-bad', idle: 'text-disabled' } as const;

/**
 * A state written in ink with a small coloured dot: colour carries meaning without shouting. `live` makes the dot
 * pulse, for what is happening now (a patient in the clinic; decisions/0347).
 */
export function StatusDot({ tone = 'brand', live = false, children }: { tone?: keyof typeof dotTones; live?: boolean; children: ReactNode }) {
    return (
        <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <span className={`shrink-0 ${dotTones[tone]} ${live ? 'live-dot' : 'h-2 w-2 rounded-full bg-current'}`} aria-hidden />
            {children}
        </span>
    );
}

export function Card({ title, actions, children, className = '', padded = true, style }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean; style?: CSSProperties }) {
    return (
        <section className={`card ${className}`} style={style}>
            {/* A padded card's heading sits on its body with no line between (decisions/0347); a table card keeps the
                line, where the rows start. */}
            {(title || actions) && (
                <header className={`flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 ${padded ? 'pt-4' : 'border-b border-line py-3.5'}`}>
                    <h2 className="text-[15px] font-bold">{title}</h2>
                    {actions}
                </header>
            )}
            <div className={padded ? 'p-4 sm:p-5' + (title || actions ? ' pt-3 sm:pt-3' : '') : ''}>{children}</div>
        </section>
    );
}

/**
 * A section that stays folded to one line until clicked: the title, a short summary, and an
 * optional badge. Used for context that is not the task at hand (the order, the plan, files).
 */
export function Disclosure({ id, title, summary, badge, open, onToggle, children, icon }: {
    id?: string; title: ReactNode; summary?: ReactNode; badge?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode; icon?: ReactNode;
}) {
    return (
        <section id={id} className="card scroll-mt-20 overflow-hidden">
            <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-right hover:bg-canvas sm:px-5">
                {icon && <span className="shrink-0 text-brand-600">{icon}</span>}
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-semibold">{title}{badge}</span>
                    {summary && !open && <span className="block truncate text-[13px] text-muted">{summary}</span>}
                </span>
                <ChevronDown size={18} className={`shrink-0 text-faint transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && <div className="fade-in border-t border-line p-4 sm:p-5">{children}</div>}
        </section>
    );
}

export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
    return (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <p className="font-semibold">{title}</p>
            {children && <p className="mt-1 max-w-md text-muted">{children}</p>}
            {action && <div className="mt-4">{action}</div>}
        </div>
    );
}

/** The dialog's exit (owner's decisions 2026-11-15: exits shorter than entries); app.css `dialog.modal[data-leaving]`. */
const MODAL_EXIT_MS = 200;
/** How far the phone's sheet is pulled down before letting go closes it. */
const SHEET_CLOSE_PX = 96;

/**
 * A dialog on the browser's own `<dialog>` (showModal): the page behind is inert, Escape and a tap on the backdrop
 * close it, and focus goes back to what opened it (owner's decisions 2026-11-15). On a computer it pops in near the
 * top; on a phone it is a sheet from the bottom, within the thumb's reach, with a handle that can be dragged down
 * to close it (the «بستن» button stays for those who cannot drag). Every close the person makes plays the 200 ms
 * exit first and then calls `onClose`; when the page sets `open` to false the exit plays too.
 */
export function Modal({ open, onClose, title, children, wide = false }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
    const [shown, setShown] = useState(open);
    const [leaving, setLeaving] = useState(false);
    const closedByPerson = useRef(false);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    if (open && !shown) setShown(true);
    useLayoutEffect(() => {
        // Opened again while leaving: it stays.
        if (open) return void setLeaving(false);
        if (!shown) return;
        if (closedByPerson.current) return void (closedByPerson.current = false, setShown(false));
        setLeaving(true);
        const t = window.setTimeout(() => (setLeaving(false), setShown(false)), MODAL_EXIT_MS);
        return () => window.clearTimeout(t);
    }, [open, shown]);
    const dismiss = () => {
        if (leaving) return;
        setLeaving(true);
        window.setTimeout(() => {
            closedByPerson.current = true;
            onCloseRef.current();
            setLeaving(false);
        }, MODAL_EXIT_MS);
    };
    if (!shown) return null;
    // On the page body, so a dialog opened from inside another part keeps the page's React tree but not its styles.
    return createPortal(<Dialog title={title} wide={wide} leaving={leaving} onDismiss={dismiss} onClosedByBrowser={() => ((closedByPerson.current = true), onCloseRef.current())}>{children}</Dialog>, document.body);
}

function Dialog({ title, wide, leaving, onDismiss, onClosedByBrowser, children }: { title: ReactNode; wide: boolean; leaving: boolean; onDismiss: () => void; onClosedByBrowser: () => void; children: ReactNode }) {
    const ref = useRef<HTMLDialogElement>(null);
    // The body mounts once the dialog is open, so a field's autoFocus inside it takes the focus.
    const [ready, setReady] = useState(false);
    const pull = useRef<{ y: number; dy: number } | null>(null);
    const titleId = useId();
    useLayoutEffect(() => {
        const d = ref.current!;
        const opener = document.activeElement as HTMLElement | null;
        d.showModal();
        d.focus();
        setReady(true);
        return () => void (opener?.isConnected && opener.focus({ preventScroll: true }));
    }, []);
    const grab = {
        onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
            if ((e.target as Element).closest('button') || !window.matchMedia('(max-width: 39.99rem)').matches) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            pull.current = { y: e.clientY, dy: 0 };
            ref.current!.style.transition = 'none';
        },
        onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
            const p = pull.current;
            if (!p) return;
            p.dy = Math.max(0, e.clientY - p.y);
            ref.current!.style.transform = `translateY(${p.dy}px)`;
        },
        onPointerUp: () => {
            const p = pull.current;
            pull.current = null;
            if (!p) return;
            if (p.dy > SHEET_CLOSE_PX) return onDismiss();
            // Back up the way a drawer settles, no overshoot (decisions/0347 `--ease-drawer`).
            ref.current!.style.transition = 'transform 280ms var(--ease-drawer)';
            ref.current!.style.transform = '';
        },
    };
    return (
        <dialog
            ref={ref}
            aria-labelledby={titleId}
            tabIndex={-1}
            data-leaving={leaving || undefined}
            className={`modal card w-full flex-col overflow-hidden p-0 open:flex text-ink shadow-float outline-none max-sm:mb-0 max-sm:mt-auto max-sm:max-h-[92vh] max-sm:max-w-full max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom)] sm:mt-[8vh] sm:max-h-[84vh] ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}
            onCancel={(e) => (e.preventDefault(), onDismiss())}
            // A browser may close it past a refused Escape (a second press); the page still hears of it.
            onClose={onClosedByBrowser}
            // The dialog has no padding, its parts fill it and its body scrolls inside, so a press on the dialog itself is
            // on the backdrop.
            onPointerDown={(e) => e.target === e.currentTarget && onDismiss()}
        >
            <div className="touch-none" {...grab} onPointerCancel={grab.onPointerUp}>
                <span className="mx-auto mt-2 block h-1 w-10 rounded-full bg-line-strong sm:hidden" aria-hidden />
                <header className="flex items-center justify-between px-5 pt-3 pb-1 sm:pt-4">
                    <h2 id={titleId} className="text-[17px] font-bold">{title}</h2>
                    <button type="button" className="btn-ghost" onClick={onDismiss} aria-label="بستن">
                        <X size={18} />
                    </button>
                </header>
            </div>
            <div className="min-h-0 overflow-y-auto p-5">{ready && children}</div>
        </dialog>
    );
}

/**
 * A side panel: beside the page from `xl` up, a sheet over it below (tablets and phones), so an
 * editor opened from a list or a map does not push the list off the screen (owner's review
 * 2026-11-08). Below `xl` it shows only while `open`; Escape or the backdrop closes it.
 */
export function SidePanel({ open, onClose, label, children }: { open: boolean; onClose: () => void; label: string; children: ReactNode }) {
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !window.matchMedia('(min-width: 80rem)').matches && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);
    return (
        <>
            {open && <div className="fade-in fixed inset-0 z-40 bg-ink/40 backdrop-blur-[2px] xl:hidden" onClick={onClose} aria-hidden />}
            <div aria-label={label} className={open ? 'max-xl:drawer-in-end max-xl:fixed max-xl:inset-y-0 max-xl:end-0 max-xl:z-50 max-xl:w-full max-xl:max-w-xl max-xl:overflow-y-auto max-xl:bg-canvas max-xl:p-3 max-xl:shadow-float' : 'max-xl:hidden'}>
                <div className="mb-2 flex justify-end xl:hidden">
                    <button type="button" className="btn-secondary" onClick={onClose}><X size={16} />بستن</button>
                </div>
                {children}
            </div>
        </>
    );
}

/** Page links for a list; keeps the other query parameters. */
export function Pagination({ data }: { data: Page<unknown> }) {
    const last = Math.ceil(data.total / data.per_page);
    if (last <= 1) return null;
    const href = (p: number) => {
        const u = new URL(window.location.href);
        u.searchParams.set('page', String(p));
        return u.pathname + u.search;
    };
    return (
        <nav className="flex items-center justify-between gap-2 p-4 text-[13px]" aria-label="صفحه‌ها">
            <Link href={href(data.page - 1)} preserveScroll className={`btn-secondary ${data.page <= 1 ? 'pointer-events-none opacity-40' : ''}`}>قبلی</Link>
            <span className="text-muted">صفحه {toPersianDigits(String(data.page))} از {toPersianDigits(String(last))}</span>
            <Link href={href(data.page + 1)} preserveScroll className={`btn-secondary ${data.page >= last ? 'pointer-events-none opacity-40' : ''}`}>بعدی</Link>
        </nav>
    );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode }) {
    return (
        // The whole row toggles: a tap on the words should work like a tap on the switch.
        <label className="inline-flex cursor-pointer items-center gap-2 select-none" onClick={() => onChange(!checked)}>
            <span
                role="switch"
                aria-checked={checked}
                tabIndex={0}
                onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), onChange(!checked))}
                className={`hit relative h-6 w-10 shrink-0 rounded-full transition-colors duration-200 ${checked ? 'bg-brand-600' : 'bg-field'}`}
            >
                <span className={`absolute top-0.5 right-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-300 ease-[var(--ease-spring)] ${checked ? '' : '-translate-x-4'}`} />
            </span>
            {label && <span>{label}</span>}
        </label>
    );
}

/** A password field with a show/hide button. Passwords stay left-to-right, as typed. `className` adds to the field (e.g. the sign-in page's taller fields). */
export function PasswordInput({ value, onChange, className = '', ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'value'> & { value: string; onChange: (v: string) => void }) {
    const [shown, setShown] = useState(false);
    return (
        <div className="relative">
            <input {...rest} type={shown ? 'text' : 'password'} dir="ltr" className={`input pl-11 text-left ${className}`} value={value} onChange={(e) => onChange(e.target.value)} />
            <button type="button" className="hit absolute inset-y-0 left-0 flex w-11 items-center justify-center text-faint hover:text-ink" onClick={() => setShown(!shown)} aria-label={shown ? 'پنهان کردن رمز' : 'نمایش رمز'} aria-pressed={shown}>
                {shown ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
        </div>
    );
}

/**
 * A number field that shows Persian digits and accepts Persian, Arabic or Latin ones; onChange receives
 * the value with Latin digits, so callers use it like <input type="number">.
 */
export function NumberInput({ value, onChange, step, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> & { value: string | number | readonly string[] | undefined | null; onChange?: (e: { target: { value: string } }) => void }) {
    const decimal = step !== undefined && Number(step) % 1 !== 0;
    return (
        <input
            {...rest}
            type="text"
            inputMode={decimal ? 'decimal' : 'numeric'}
            dir="ltr"
            value={toPersianDigits(String(value ?? '')).replace('.', '٫')}
            onChange={(e) => {
                const latin = toLatinDigits(e.target.value).replace(/[٫,]/g, '.').replace(/[^0-9.-]/g, '');
                onChange?.({ target: { value: latin } });
            }}
        />
    );
}

export interface Choice<T extends string | number = string> { value: T; label: ReactNode; hint?: ReactNode; disabled?: boolean }

/**
 * Options as tappable cards instead of a dropdown: everything is visible at once and one tap picks.
 * With `multiple` the value is an array and each card toggles. `allowEmpty` lets a second tap clear a single choice.
 */
export function ChoiceCards<T extends string | number>({ options, value, onChange, multiple = false, allowEmpty = false, disabled, columns = 3, label, size = 'md' }: {
    options: Choice<T>[];
    value: T | T[] | null | undefined;
    onChange: (v: any) => void;
    multiple?: boolean;
    allowEmpty?: boolean;
    disabled?: boolean;
    columns?: 2 | 3 | 4;
    label?: string;
    size?: 'sm' | 'md';
}) {
    const picked = (v: T) => (multiple ? Array.isArray(value) && value.includes(v) : value === v);
    const tap = (v: T) => {
        if (multiple) {
            const arr = Array.isArray(value) ? value : [];
            onChange(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
        } else onChange(allowEmpty && value === v ? null : v);
    };
    const grid = { 2: 'grid-cols-2', 3: 'grid-cols-2 sm:grid-cols-3', 4: 'grid-cols-2 sm:grid-cols-4' }[columns];
    return (
        <div className={`grid gap-2 ${grid}`} role={multiple ? 'group' : 'radiogroup'} aria-label={label}>
            {options.map((o) => {
                const on = picked(o.value);
                return (
                    <button key={String(o.value)} type="button" role={multiple ? 'checkbox' : 'radio'} aria-checked={on} disabled={disabled || o.disabled} onClick={() => tap(o.value)}
                        className={`press rounded-xl border text-right transition disabled:opacity-50 ${size === 'sm' ? 'px-2.5 py-1.5 text-[12px]' : 'px-3 py-2.5 text-[13px]'} ${on ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-line bg-surface hover:border-brand-500'}`}>
                        <span className="block">{o.label}</span>
                        {o.hint && <span className={`mt-0.5 block text-[12px] font-normal ${on ? 'text-brand-700/80' : 'text-faint'}`}>{o.hint}</span>}
                    </button>
                );
            })}
        </div>
    );
}
