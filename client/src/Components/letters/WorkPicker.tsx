/**
 * «کار درخواستی» picked tooth first (decisions/0201), the way ORTHO Lab's chart works: tap the teeth on
 * the patient's chart, then the work for them; work without teeth (scaling, frenectomy, a note) is a chip of its
 * own. Teeth already asked for keep their colour on the chart. Below, how many letters the request makes,
 * one per specialty, as the server will split it (requests.ts `splitRequest`).
 * Never: decide anything the server does not check again; it only collects the items.
 */
import { lazy, Suspense, useState } from 'react';
import ActionFields from '@/Components/clinical/ActionFields';
import type { ChartGroup } from '@/Components/odontogram/ChartPicture';
import { ChartSpace } from '@/Components/clinical/ToothPicker';
import type { ActionDef, DetailValue } from '@/Components/clinical/types';
import { faNum } from '@/lib/format';
import { Trash2 } from '@/lib/icons';

const ChartPicture = lazy(() => import('@/Components/odontogram/ChartPicture'));

/** One requested action, as the server cleans it. */
export interface RequestItem { code: string; details: Record<string, DetailValue> }

/** What the page needs to offer the work: the actions and the specialty each goes to. */
export interface LetterWork { actions: ActionDef[]; specialties: Record<string, string | null> }

const COLOURS = [
    { fill: '#fee2e2', outline: '#dc2626' },
    { fill: '#dbeafe', outline: '#2563eb' },
    { fill: '#dcfce7', outline: '#16a34a' },
    { fill: '#fef3c7', outline: '#d97706' },
    { fill: '#f1f5f9', outline: '#475569' },
];

const hasTeeth = (a: ActionDef) => a.fields.some((f) => f.type === 'teeth');
const teethOf = (i: RequestItem) => (Array.isArray(i.details.teeth) ? (i.details.teeth as number[]) : []);

/** The specialties a request goes to, in order: one letter each (opinion requests have none). */
export function lettersOf(items: RequestItem[], work: LetterWork): string[] {
    const out: string[] = [];
    for (const i of items) {
        if (i.code === 'note') continue;
        const s = work.specialties[i.code] ?? 'درخواست نظر';
        if (!out.includes(s)) out.push(s);
    }
    return out.length || !items.length ? out : ['درخواست نظر'];
}

/**
 * Inputs: the work on offer, the items so far, a change handler and the server's errors keyed
 * `request.<n>.<field>`. Teeth-taking actions show only once teeth are picked.
 */
export default function WorkPicker({ work, value, onChange, errors = {} }: { work: LetterWork; value: RequestItem[]; onChange: (items: RequestItem[]) => void; errors?: Record<string, string> }) {
    const [picked, setPicked] = useState<number[]>([]);
    const toothActions = work.actions.filter(hasTeeth);
    const otherActions = work.actions.filter((a) => !hasTeeth(a));
    const label = (code: string) => work.actions.find((a) => a.code === code)?.label ?? code;
    const tap = (t: number) => setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));

    /** Give the picked teeth an action: joined to that action's item, unless it caps its teeth (a mini-screw's two). */
    const assign = (a: ActionDef) => {
        const max = a.fields.find((f) => f.type === 'teeth')?.max;
        const at = value.findIndex((i) => i.code === a.code);
        if (at >= 0 && !max) {
            const merged = [...new Set([...teethOf(value[at]), ...picked])].sort((x, y) => x - y);
            onChange(value.map((i, k) => (k === at ? { ...i, details: { ...i.details, teeth: merged } } : i)));
        } else onChange([...value, { code: a.code, details: { teeth: [...picked].sort((x, y) => x - y) } }]);
        setPicked([]);
    };

    const groups: ChartGroup[] = toothActions.flatMap((a, k) => {
        const teeth = value.filter((i) => i.code === a.code).flatMap(teethOf);
        return teeth.length ? [{ label: a.label, teeth, ...COLOURS[k % COLOURS.length] }] : [];
    });
    const letters = lettersOf(value, work);

    return (
        <div className="grid gap-4">
            <div>
                <p className="mb-2 text-[13px] text-muted">اول دندان‌ها را روی نقشه بزنید، بعد کاری که برایشان می‌خواهید.</p>
                <Suspense fallback={<ChartSpace />}><ChartPicture label="دندان‌های درخواست" selected={picked} groups={groups} onTooth={tap} /></Suspense>
            </div>
            {picked.length > 0 ? (
                <div className="grid gap-2 rounded-xl border border-brand-100 bg-brand-50 p-3">
                    <p className="text-[13px]">برای دندان‌های {picked.map((t) => faNum(t)).join('، ')}:</p>
                    <div className="flex flex-wrap gap-2">
                        {toothActions.map((a) => <button key={a.code} type="button" className="btn-secondary min-h-10" onClick={() => assign(a)}>{a.label}</button>)}
                        <button type="button" className="btn-ghost min-h-10" onClick={() => setPicked([])}>پاک کردن انتخاب</button>
                    </div>
                </div>
            ) : (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] text-muted">کار بدون دندان:</span>
                    {otherActions.map((a) => <button key={a.code} type="button" className="btn-ghost min-h-10 border border-line" onClick={() => onChange([...value, { code: a.code, details: {} }])}>{a.label}</button>)}
                </div>
            )}
            {value.length > 0 && (
                <ol className="grid gap-2" aria-label="کارهای درخواستی">
                    {value.map((item, n) => {
                        const def = work.actions.find((a) => a.code === item.code);
                        const rest = def ? { ...def, fields: def.fields.filter((f) => f.type !== 'teeth') } : null;
                        const fieldErrors = Object.fromEntries(Object.entries(errors).filter(([k]) => k.startsWith(`request.${n}.`)).map(([k, v]) => [`details.${k.split('.').slice(2).join('.')}`, v]));
                        return (
                            <li key={n} className="grid gap-2 rounded-xl border border-line p-3">
                                <div className="flex items-center gap-2">
                                    <span className="min-w-0 flex-1 text-[14px]">
                                        <span className="font-medium">{label(item.code)}</span>
                                        {teethOf(item).length > 0 && <span className="text-muted"> · دندان {teethOf(item).map((t) => faNum(t)).join('، ')}</span>}
                                    </span>
                                    <button type="button" className="btn-ghost min-h-9 px-2 text-bad" aria-label={`حذف ${label(item.code)}`} onClick={() => onChange(value.filter((_, k) => k !== n))}><Trash2 size={16} /></button>
                                </div>
                                {rest && rest.fields.length > 0 && <ActionFields action={rest} values={item.details} errors={fieldErrors} jaws={{}} onChange={(key, v) => onChange(value.map((x, k) => (k === n ? { ...x, details: { ...x.details, [key]: v } } : x)))} />}
                                {(errors[`request.${n}`] || fieldErrors['details.teeth']) && <p className="text-[13px] text-bad">{errors[`request.${n}`] ?? fieldErrors['details.teeth']}</p>}
                            </li>
                        );
                    })}
                </ol>
            )}
            {errors.request && <p className="text-[13px] text-bad">{errors.request}</p>}
            {letters.length > 1 && <p className="rounded-xl bg-canvas px-3 py-2 text-[13px]">این درخواست {faNum(letters.length)} نامه می‌شود، هر تخصص یکی: {letters.join('، ')}.</p>}
        </div>
    );
}
