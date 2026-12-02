import { lazy, Suspense, useState } from 'react';

/** The patient's chart as a picture, in its own build file (decisions/0322); app.tsx fetches it after the first page. */
const ChartPicture = lazy(() => import('@/Components/odontogram/ChartPicture'));

/**
 * «نقشهٔ قوس» (decisions/0058, 0060; on the patient's odontogram since decisions/0322): teeth picked by
 * tap in FDI numbers, as the doctor faces the patient: the patient's right on the screen's left. Primary
 * teeth sit behind a switch, opened by itself when a primary tooth is already chosen. `max` stops the
 * choice at that many teeth (one replaces the other). `readOnly` only shows the chosen teeth, as a sent
 * letter does (decisions/0087).
 */
export default function ToothPicker({ value, onChange, max, label, readOnly = false }: { value: number[]; onChange: (v: number[]) => void; max?: number; label: string; readOnly?: boolean }) {
    const [primary, setPrimary] = useState(() => value.some((t) => t > 50));
    const tap = (t: number) => {
        if (value.includes(t)) onChange(value.filter((x) => x !== t));
        else if (max === 1) onChange([t]);
        else if (!max || value.length < max) onChange([...value, t].sort((a, b) => a - b));
    };
    return (
        <div className="grid gap-2">
            <Suspense fallback={<ChartSpace />}>
                <ChartPicture label={label} primary={primary} selected={value} onTooth={readOnly ? undefined : tap} />
            </Suspense>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
                <span>{value.length ? `انتخاب‌شده: ${value.join('، ')}` : readOnly ? '' : 'روی دندان‌ها بزنید.'}</span>
                {!readOnly && <button type="button" className="btn-ghost min-h-9 px-2 text-[12px]" onClick={() => setPrimary(!primary)}>{primary ? 'دندان‌های دائمی' : 'دندان‌های شیری'}</button>}
            </div>
        </div>
    );
}

/** The chart's place while its drawing loads, so the form below does not jump. */
export function ChartSpace() {
    return <div className="skeleton mx-auto aspect-[664/524] w-full max-w-[42rem] rounded-xl" aria-hidden />;
}
