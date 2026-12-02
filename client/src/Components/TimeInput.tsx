/**
 * A time of day as two selects, hour and minute, in Persian digits. It reads and writes "HH:MM"
 * (24-hour, Latin digits) like the server expects.
 * Why not `<input type="time">`: phones draw it with Latin digits and AM/PM in the browser's own
 * language, which the desk cannot read at a glance (owner's report 2026-11-07).
 * Rules: minutes come in `step` steps, and a value already saved off the step (e.g. 23:59) stays
 * selectable so opening a form never changes it. With `optional` it may stay empty; picking the hour
 * alone writes minute 00. Never shows AM/PM.
 */
import { toPersianDigits } from '@/lib/format';

const pad = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * Inputs: `value` "HH:MM" or "" (only with `optional`), `onChange` with the new "HH:MM" (or "" when
 * cleared), `step` minutes (default 5), `label` for screen readers, `invalid` to draw the error border,
 * `compact` for the dense rows of the week editor.
 */
export default function TimeInput({ value, onChange, step = 5, optional = false, label, invalid = false, compact = false, disabled }: {
    value: string; onChange: (hhmm: string) => void; step?: number; optional?: boolean; label?: string; invalid?: boolean; compact?: boolean; disabled?: boolean;
}) {
    const match = /^(\d{1,2}):(\d{2})/.exec(value ?? '');
    const hour = match ? Number(match[1]) : null;
    const minute = match ? Number(match[2]) : null;
    const minutes = Array.from({ length: Math.ceil(60 / step) }, (_, i) => i * step);
    if (minute !== null && !minutes.includes(minute)) minutes.push(minute), minutes.sort((a, b) => a - b);
    const write = (h: number | null, m: number | null) => onChange(h === null ? '' : `${pad(h)}:${pad(m ?? 0)}`);
    const cls = `input min-w-0 text-center ${compact ? 'min-h-8 w-[3.25rem] px-1 py-1' : 'w-[3.75rem] px-2'} ${invalid ? 'border-bad' : ''}`;
    return (
        <span dir="ltr" role="group" aria-label={label} className="inline-flex items-center gap-1">
            <select className={cls} aria-label={label ? `${label}، ساعت` : 'ساعت'} disabled={disabled} value={hour ?? ''}
                onChange={(e) => write(e.target.value === '' ? null : Number(e.target.value), minute)}>
                {(optional || hour === null) && <option value="">ساعت</option>}
                {HOURS.map((h) => <option key={h} value={h}>{toPersianDigits(pad(h))}</option>)}
            </select>
            <span className="text-faint" aria-hidden>:</span>
            <select className={cls} aria-label={label ? `${label}، دقیقه` : 'دقیقه'} disabled={disabled || hour === null} value={minute ?? ''}
                onChange={(e) => write(hour, Number(e.target.value))}>
                {minute === null && <option value="">دقیقه</option>}
                {minutes.map((m) => <option key={m} value={m}>{toPersianDigits(pad(m))}</option>)}
            </select>
        </span>
    );
}
