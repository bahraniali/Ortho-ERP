/**
 * The free-time picker for booking a treatment visit: days in the visit's window, each with its free times, a
 * week at a time.
 */
import { useEffect, useState } from 'react';
import { getJson, JsonError } from '@/lib/http';
import { faDay, faDayShort, faTime, toman } from '@/lib/format';
import { ChevronLeft, Loader2 } from '@/lib/icons';

export interface SlotPage {
    stage: { id: number; label: string; type: string | null; fee: number; patient: string; window: { from: string; to: string } | null };
    range: { from: string; to: string };
    next: string | null;
    days: Array<{ day: string; label: string; times: string[] }>;
}

/** Pick a day, then a time, from the free times the server offers (two weeks at a time). */
export function SlotPicker({ url, busy, error, onPick }: { url: (from?: string) => string; busy: boolean; error?: string; onPick: (day: string, start: string) => void }) {
    const [page, setPage] = useState<SlotPage | null>(null);
    const [days, setDays] = useState<SlotPage['days']>([]);
    const [loading, setLoading] = useState(true);
    const [problem, setProblem] = useState<string | null>(null);
    const [day, setDay] = useState<string | null>(null);
    const [time, setTime] = useState<string | null>(null);

    const load = async (from?: string) => {
        setLoading(true);
        try {
            const p = await getJson<SlotPage>(url(from));
            setPage(p);
            setDays((d) => (from ? [...d, ...p.days] : p.days));
            if (!from && p.days[0]) setDay(p.days[0].day);
            setProblem(null);
        } catch (e) {
            setProblem(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'خطا در دریافت زمان‌ها');
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => {
        void load();
    }, []);

    const chosen = days.find((d) => d.day === day);
    return (
        <div className="grid min-w-0 gap-4 [&>*]:min-w-0">
            {page && (
                <div className="rounded-xl bg-canvas px-3 py-2 text-[13px]">
                    <p className="font-medium">{page.stage.label}{page.stage.type && page.stage.type !== page.stage.label ? `، ${page.stage.type}` : ''}</p>
                    <p className="text-muted">برای {page.stage.patient}{page.stage.window ? `؛ بازه ${faDayShort(page.stage.window.from)} تا ${faDayShort(page.stage.window.to)}` : ''}</p>
                    {page.stage.fee > 0 && <p className="mt-1 text-warn">هزینه رزرو: {toman(page.stage.fee)}؛ نوبت پس از پرداخت قطعی می‌شود.</p>}
                </div>
            )}
            {problem && <p className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink" role="alert">{problem}</p>}
            {!problem && !loading && !days.length && <p className="text-muted">در این بازه زمان آزادی نمانده است. لطفاً با پذیرش مطب تماس بگیرید.</p>}
            {days.length > 0 && (
                <div>
                    <p className="label">روز</p>
                    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="روز">
                        {days.map((d) => (
                            <button key={d.day} type="button" role="radio" aria-checked={day === d.day} onClick={() => { setDay(d.day); setTime(null); }}
                                className={`min-h-11 shrink-0 rounded-xl border px-3 text-[13px] ${day === d.day ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-line'}`}>
                                {faDayShort(d.day)}
                            </button>
                        ))}
                        {page?.next && (
                            <button type="button" className="btn-ghost min-h-11 shrink-0 text-[13px]" disabled={loading} onClick={() => load(page.next!)}>
                                {loading ? <Loader2 size={16} className="animate-spin" /> : <ChevronLeft size={16} />}روزهای بعد
                            </button>
                        )}
                    </div>
                </div>
            )}
            {chosen && (
                <div>
                    <p className="label">ساعت، {faDay(chosen.day)}</p>
                    <div className="grid grid-cols-4 gap-2 sm:grid-cols-6" role="radiogroup" aria-label="ساعت">
                        {chosen.times.map((t) => (
                            <button key={t} type="button" role="radio" aria-checked={time === t} onClick={() => setTime(t)}
                                className={`min-h-11 rounded-xl border text-[14px] ${time === t ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-line'}`}>
                                {faTime(t)}
                            </button>
                        ))}
                    </div>
                </div>
            )}
            {loading && !days.length && <p className="flex items-center gap-2 text-muted"><Loader2 size={16} className="animate-spin" />در حال یافتن زمان‌های آزاد…</p>}
            {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
            <button type="button" className="btn-primary min-h-11" disabled={!day || !time || busy} onClick={() => day && time && onPick(day, time)}>
                {busy && <Loader2 size={16} className="animate-spin" />}
                {day && time ? `ثبت نوبت ${faDayShort(day)} ساعت ${faTime(time)}` : 'روز و ساعت را انتخاب کنید'}
            </button>
        </div>
    );
}
