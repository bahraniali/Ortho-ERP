/**
 * Pieces both «حضور و غیاب» pages draw, in the background `setup` file with them (lib/chunks.ts) (decisions/0336): the month switcher, durations and punch times in Persian,
 * and the tone of each day's state. Never: fetch anything; the pages hand in what they show.
 */
import { router } from '@inertiajs/react';
import { faNum } from '@/lib/format';
import { ChevronLeft, ChevronRight } from '@/lib/icons';
import { JALALI_MONTHS } from '@/lib/jalali';
import type { DayState } from '../../../../shared/attendance';

/** Minutes as «۷ ساعت و ۳۵ دقیقه», short. */
export function duration(min: number): string {
    const h = Math.floor(min / 60);
    const m = min % 60;
    if (!h) return `${faNum(m)} دقیقه`;
    return m ? `${faNum(h)}:${String(m).padStart(2, '0').replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]!)}` : `${faNum(h)} ساعت`;
}

const timeFmt = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' });
/** A punch's wall-clock time in the clinic's zone. */
export const punchTime = (iso: string) => timeFmt.format(new Date(iso));

/** How each day's state reads at a glance. */
export const STATE_TONES: Record<DayState, 'gray' | 'ok' | 'warn' | 'bad' | 'brand'> = { ok: 'ok', late: 'warn', absent: 'bad', missing: 'bad', leave: 'brand', closed: 'gray', off: 'gray', future: 'gray', before: 'gray' };

/** The month before or after `1405-08`. */
const shift = (month: string, by: number) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const n = y * 12 + (m - 1) + by;
    return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
};

/** «‹ آبان ۱۴۰۵ ›»: moves the page to another Persian month. */
export function MonthSwitch({ month, routeName }: { month: string; routeName: string }) {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const go = (by: number) => router.get(route(routeName), { month: shift(month, by) }, { preserveScroll: true });
    return (
        <span className="flex items-center gap-1">
            <button type="button" className="btn-ghost min-h-9 px-2" aria-label="ماه قبل" onClick={() => go(-1)}><ChevronRight size={16} /></button>
            <span className="min-w-28 text-center font-medium">{JALALI_MONTHS[m - 1]} {faNum(y).replace(/٬/g, '')}</span>
            <button type="button" className="btn-ghost min-h-9 px-2" aria-label="ماه بعد" onClick={() => go(1)}><ChevronLeft size={16} /></button>
        </span>
    );
}
