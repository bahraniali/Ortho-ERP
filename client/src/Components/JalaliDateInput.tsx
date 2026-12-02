/**
 * A Persian (Jalali) date picker that reads and writes Gregorian "YYYY-MM-DD", so the server only ever sees
 * Gregorian dates.
 */
import { useState } from 'react';
import { JALALI_MONTHS, monthLength, toGregorian, toJalali } from '@/lib/jalali';

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Persian (Jalali) date picker that reads and writes Gregorian "YYYY-MM-DD".
 * With `optional`, it starts empty and writes a date only once day, month and year are all chosen.
 */
export default function JalaliDateInput({ value, onChange, minYear, maxYear, optional = false, disabled }: {
    value: string; onChange: (iso: string) => void; minYear?: number; maxYear?: number; optional?: boolean; disabled?: boolean;
}) {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');
    const today = new Date();
    const fallback = valid || optional ? null : toJalali(today.getFullYear(), today.getMonth() + 1, today.getDate());
    const current = valid ? (() => { const [gy, gm, gd] = value.split('-').map(Number); return toJalali(gy, gm, gd); })() : fallback;
    const [partial, setPartial] = useState<{ jy?: number; jm?: number; jd?: number }>({});
    const j = { jy: current?.jy ?? partial.jy, jm: current?.jm ?? partial.jm, jd: current?.jd ?? partial.jd };
    const thisYear = toJalali(today.getFullYear(), today.getMonth() + 1, today.getDate()).jy;
    const years = [];
    for (let y = maxYear ?? thisYear; y >= (minYear ?? thisYear - 2); y--) years.push(y);
    const set = (next: { jy?: number; jm?: number; jd?: number }) => {
        const m = { ...j, ...next };
        if (m.jy && m.jm && m.jd) {
            const g = toGregorian(m.jy, m.jm, Math.min(m.jd, monthLength(m.jy, m.jm)));
            setPartial({});
            onChange(`${g.gy}-${pad(g.gm)}-${pad(g.gd)}`);
        } else {
            setPartial(m);
            if (valid) onChange('');
        }
    };
    const days = j.jy && j.jm ? monthLength(j.jy, j.jm) : 31;
    const num = (v: string) => (v === '' ? undefined : Number(v));
    // Grid tracks that may shrink (minmax(0, …)) and selects with min-w-0: in a narrow card header or a
    // phone the three fields squeeze instead of spilling over their neighbours (owner's report 2026-11-07).
    return (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,4fr)_minmax(0,6fr)_minmax(0,5fr)] gap-1.5">
                <select className="input min-w-0 px-2" aria-label="روز" disabled={disabled} value={j.jd ?? ''} onChange={(e) => set({ jd: num(e.target.value) })}>
                    {optional && <option value="">روز</option>}
                    {Array.from({ length: days }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d.toLocaleString('fa-IR')}</option>)}
                </select>
                <select className="input min-w-0 px-2" aria-label="ماه" disabled={disabled} value={j.jm ?? ''} onChange={(e) => set({ jm: num(e.target.value) })}>
                    {optional && <option value="">ماه</option>}
                    {JALALI_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                </select>
                <select className="input min-w-0 px-2" aria-label="سال" disabled={disabled} value={j.jy ?? ''} onChange={(e) => set({ jy: num(e.target.value) })}>
                    {optional && <option value="">سال</option>}
                    {years.map((y) => <option key={y} value={y}>{y.toLocaleString('fa-IR', { useGrouping: false })}</option>)}
                </select>
            </div>
            {optional && valid && !disabled && <button type="button" className="btn-ghost px-2 text-[12px] text-muted" onClick={() => { setPartial({}); onChange(''); }}>پاک کردن</button>}
        </div>
    );
}
