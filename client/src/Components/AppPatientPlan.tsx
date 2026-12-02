/** The plan the app follows for one patient: the treatment type and the few numbers each type needs. */
import { ChoiceCards, Field, NumberInput, Toggle } from '@/Components/ui';

/** The kind of treatment the app follows for a patient. */
export type TreatmentType = 'fixed' | 'aligner' | 'retainer' | 'removable_kids';
export const TREATMENT_LABELS: Record<TreatmentType, string> = { fixed: 'ثابت', aligner: 'الاینر', retainer: 'ریتینر', removable_kids: 'پلاک کودک' };
export const TREATMENT_TYPES = Object.keys(TREATMENT_LABELS) as TreatmentType[];

export interface PlanData {
    treatment_type: TreatmentType;
    aligner_total: string;
    aligner_days: string;
    brush_minutes: string;
    /** Elastic changes a day as the lab counts them (1–6), '' for none. */
    elastics: string;
    screw_turns: string;
    retainer_plan: 'full_time' | 'nights';
    retainer_nights: string;
    kids: boolean;
}

const faDigits = (v: string) => v.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

/** The lab's elastic choices: changes a day, 1 to 6 (its ELASTIC_CHOICES). */
const ELASTIC_OPTIONS = [{ value: '', label: 'ندارد' }, ...['1', '2', '3', '4', '5', '6'].map((v) => ({ value: v, label: `${faDigits(v)} بار در روز` }))];

export const emptyPlan = (type: TreatmentType = 'fixed'): PlanData => ({ treatment_type: type, aligner_total: '', aligner_days: '14', brush_minutes: '2', elastics: '', screw_turns: '', retainer_plan: 'nights', retainer_nights: '7', kids: type === 'removable_kids' });

/** From the lab's plan object (GET /patients/:account → plan) back to the form. */
export function planFromLab(p: Record<string, unknown> | null | undefined, type: TreatmentType | null): PlanData {
    const base = emptyPlan(((p?.treatment_type as TreatmentType) ?? type) || 'fixed');
    if (!p) return base;
    const s = (v: unknown, d: string) => (v === null || v === undefined ? d : String(v));
    // The lab keeps the retainer as stages; this form shows the current (first) one.
    const stage = Array.isArray(p.retainer_plan) ? (p.retainer_plan[0] as { hours: number | null; nights: number | null } | undefined) : undefined;
    return {
        ...base,
        aligner_total: s(p.aligner_total, ''),
        aligner_days: s(p.aligner_days, base.aligner_days),
        brush_minutes: s(p.brush_minutes, base.brush_minutes),
        elastics: s(p.elastics, ''),
        screw_turns: s(p.screw_turns, ''),
        retainer_plan: stage?.hours != null ? 'full_time' : 'nights',
        retainer_nights: s(stage?.nights ?? p.retainer_nights, base.retainer_nights),
        kids: !!p.kids_since,
    };
}

/** What goes to the server: numbers as numbers, blanks dropped, the kids toggle as a start date. */
export function planPayload(d: PlanData): Record<string, unknown> {
    const n = (v: string) => (v.trim() === '' ? null : Number(v));
    const out: Record<string, unknown> = { treatment_type: d.treatment_type, brush_minutes: n(d.brush_minutes), kids_since: d.kids ? new Date().toISOString().slice(0, 10) : null };
    if (d.treatment_type === 'aligner') Object.assign(out, { aligner_total: n(d.aligner_total), aligner_days: n(d.aligner_days), elastics: n(d.elastics) });
    if (d.treatment_type === 'fixed') out.elastics = n(d.elastics);
    if (d.treatment_type === 'retainer') Object.assign(out, { retainer_plan: d.retainer_plan, retainer_nights: d.retainer_plan === 'nights' ? n(d.retainer_nights) : null });
    if (d.treatment_type === 'removable_kids') out.screw_turns = n(d.screw_turns);
    return out;
}

export default function AppPatientPlan({ value, onChange, errors = {}, lockType = false }: { value: PlanData; onChange: (v: PlanData) => void; errors?: Record<string, string>; lockType?: boolean }) {
    const set = <K extends keyof PlanData>(k: K, v: PlanData[K]) => onChange({ ...value, [k]: v });
    const t = value.treatment_type;
    return (
        <div className="grid gap-4">
            <Field label="نوع درمان" error={errors.treatment_type}>
                <ChoiceCards columns={4} value={t} disabled={lockType} onChange={(v: TreatmentType) => onChange({ ...emptyPlan(v), brush_minutes: value.brush_minutes, kids: v === 'removable_kids' ? true : value.kids })}
                    options={TREATMENT_TYPES.map((k) => ({ value: k, label: TREATMENT_LABELS[k] }))} />
            </Field>
            {t === 'aligner' && (
                <div className="grid grid-cols-2 gap-3">
                    <Field label="تعداد الاینرها" error={errors.aligner_total}><NumberInput className="input" value={value.aligner_total} onChange={(e) => set('aligner_total', e.target.value)} /></Field>
                    <Field label="روز برای هر الاینر" error={errors.aligner_days}><NumberInput className="input" value={value.aligner_days} onChange={(e) => set('aligner_days', e.target.value)} /></Field>
                </div>
            )}
            {t === 'retainer' && (
                <div className="grid gap-3">
                    <Field label="برنامه ریتینر" error={errors.retainer_plan}>
                        <ChoiceCards columns={2} value={value.retainer_plan} onChange={(v: PlanData['retainer_plan']) => set('retainer_plan', v)} options={[{ value: 'nights', label: 'فقط شب‌ها' }, { value: 'full_time', label: 'تمام‌وقت' }]} />
                    </Field>
                    {value.retainer_plan === 'nights' && <Field label="شب در هفته" error={errors.retainer_nights}><NumberInput className="input" value={value.retainer_nights} onChange={(e) => set('retainer_nights', e.target.value)} /></Field>}
                </div>
            )}
            {t === 'removable_kids' && <Field label="پیچ در هفته" hint="تعداد چرخش پیچ پلاک در هفته." error={errors.screw_turns}><NumberInput className="input" value={value.screw_turns} onChange={(e) => set('screw_turns', e.target.value)} /></Field>}
            {(t === 'fixed' || t === 'aligner') && (
                <Field label="کش (الاستیک)" error={errors.elastics}>
                    <select className="input" value={value.elastics} onChange={(e) => set('elastics', e.target.value)}>
                        {ELASTIC_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </Field>
            )}
            <div className="grid grid-cols-2 items-end gap-3">
                <Field label="دقیقه مسواک" error={errors.brush_minutes}>
                    <select className="input" value={value.brush_minutes} onChange={(e) => set('brush_minutes', e.target.value)}>
                        {['2', '3', '4'].map((m) => <option key={m} value={m}>{faDigits(m)} دقیقه</option>)}
                    </select>
                </Field>
                <div className="grid gap-2 pb-1">
                    <Toggle checked={value.kids} onChange={(v) => set('kids', v)} label="حالت کودک (ستاره و جایزه)" />
                </div>
            </div>
            {errors.capacity && (
                <div className="rounded-xl border border-sun-ink/25 bg-sun px-4 py-3 text-[13px] text-sun-ink" role="alert">
                    <p>{errors.capacity}</p>
                    <a href={packagesUrl()} className="mt-2 inline-flex font-semibold underline">خرید پکیج اپلیکیشن</a>
                </div>
            )}
            {errors._ && <p className="text-[12px] text-bad" role="alert">{errors._}</p>}
        </div>
    );
}

/** Another module owns the package screens; link to them by name when they exist. */
export const packagesUrl = () => ('app.packages' in (window.__ROUTES__ ?? {}) ? route('app.packages') : '/app/packages');
export const inboxUrl = (accountId?: number | null) => ('app.inbox' in (window.__ROUTES__ ?? {}) ? route('app.inbox', accountId ? { account: accountId } : undefined) : `/app/inbox${accountId ? `?account=${accountId}` : ''}`);
