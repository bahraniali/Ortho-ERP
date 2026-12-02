/**
 * «از … تا …»: a report's period as two Persian date pickers, for a card's header.
 * Rule: on a phone it takes the header's full width under the title, one date per line, so the
 * day, month and year never overlap (owner's report 2026-11-07); from `sm` up the two sit side by side.
 * Never sends a half-picked date: a cleared field leaves the period as it was.
 */
import JalaliDateInput from '@/Components/JalaliDateInput';

/** Inputs: the period's Gregorian `from` and `to` (YYYY-MM-DD), `onChange` with both, `maxYear` (Jalali). */
export default function PeriodPicker({ from, to, onChange, maxYear = 1410 }: { from: string; to: string; onChange: (from: string, to: string) => void; maxYear?: number }) {
    return (
        <div className="grid w-full grid-cols-1 gap-2 sm:w-auto sm:grid-cols-2">
            <div className="flex items-center gap-2 sm:w-60"><span className="w-5 shrink-0 text-[13px] text-muted">از</span><div className="min-w-0 flex-1"><JalaliDateInput value={from} onChange={(v) => v && onChange(v, to)} maxYear={maxYear} /></div></div>
            <div className="flex items-center gap-2 sm:w-60"><span className="w-5 shrink-0 text-[13px] text-muted">تا</span><div className="min-w-0 flex-1"><JalaliDateInput value={to} onChange={(v) => v && onChange(from, v)} maxYear={maxYear} /></div></div>
        </div>
    );
}
