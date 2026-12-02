/**
 * «دستمزد پزشکان» per treatment (decisions/0241 §3, owner's ask 2026-11-07): a table of doctor × treatment (or
 * category) with each doctor's effective fee rule in words and where it comes from, and the sheet that edits
 * one rule. Shown on the treatment page's «انتخاب‌ها و قیمت» tab, in a category card's «دستمزد» popup and, in
 * reverse (treatment × this doctor), on the doctor profile's «مالی».
 * Rules:
 * - the server picks the effective rule and its layer (treatment, then its categories nearest first, then the
 *   doctor's base rule); this file only shows `from` with the layer wording of decisions/0231 and never
 *   recomputes a rule or an earning;
 * - a rule for «همهٔ پزشکان» (staff_id null) sits above the per-doctor rows and applies where a doctor has none;
 * - every save is a new version («ذخیره فوری», not with the treatment's draft); amounts are rials;
 * - the editor opens only for `payments.adjust` (the base rules' permission, decisions/0081); others read.
 * Must never: show a made-up rule where the server gave none, or save without the server's answer.
 */
import { usePage } from '@inertiajs/react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, ChoiceCards, Field, Modal, NumberInput, Toggle } from '@/Components/ui';
import { faNum, money, moneyUnitLabel } from '@/lib/format';
import { deleteJson, getJson, isAbort, JsonError, putJson } from '@/lib/http';
import { Check, Pencil } from '@/lib/icons';

/** The shape of a fee rule a treatment or category sets on top of the doctor's base rule. */
export type FeeMode = 'percent' | 'per_case' | 'per_session';
export type FeeBasis = 'collected' | 'billed';
export type FeeTarget = 'service' | 'category';
export interface FeeRule {
    id: number;
    version: number;
    mode: FeeMode;
    /** Basis points: ۳۰٪ is 3000 (the base rules' unit, decisions/0081). */
    percent_bp: number;
    amount: number;
    basis: FeeBasis;
    deduct_materials: boolean;
    deduct_lab: boolean;
    staff_id: number | null;
    target: FeeTarget;
    target_id: number;
}
/** Where the effective rule comes from: `clinic` means no treatment rule, the doctor's base rule applies. */
export interface FeeSource { level: 'service' | 'category' | 'clinic'; name?: string; id?: number }
/** A doctor's row of the treatment table ('services.fees'). */
export interface FeeDoctorRow { staff_id: number; name: string; rule: FeeRule | null; from: FeeSource }
/** A treatment's row of the doctor table ('doctors.fees'). */
export interface FeeTreatmentRow { service_id: number; name: string; category: string | string[]; rule: FeeRule | null; from: FeeSource }
/** What the server gives for a treatment or a category: its doctors and the categories a rule may name. */
export interface FeeTable { doctors: FeeDoctorRow[]; categories?: Array<{ id: number; name: string }>; /** The «همهٔ پزشکان» rule of this place itself (staff_id null), when the server names it. */ all?: FeeRule | null; everyone?: { rule: FeeRule | null; from: FeeSource } }

const MODES: Record<FeeMode, string> = { percent: 'درصدی', per_case: 'به ازای هر بیمار', per_session: 'هر جلسه' };
const BASES: Record<FeeBasis, string> = { collected: 'دریافتی', billed: 'صورت‌حساب' };

/** « پس از کسر مواد و لابراتوار» for what a percent rule takes off first, or nothing. */
function deductions(r: FeeRule): string {
    const parts = [r.deduct_materials && 'مواد', r.deduct_lab && 'لابراتوار'].filter(Boolean);
    return parts.length ? `، پس از کسر ${parts.join(' و ')}` : '';
}

/** A rule in words: «۳۰٪ از دریافتی، پس از کسر مواد» / «به ازای هر بیمار ۸۰٬۰۰۰٬۰۰۰ ریال» / «هر جلسه …». */
export function ruleWords(r: FeeRule): string {
    if (r.mode === 'percent') return `${faNum(r.percent_bp / 100)}٪ از ${BASES[r.basis]}${deductions(r)}`;
    return `${MODES[r.mode]} ${money(r.amount)}`;
}

/** The effective rule of a row in words, naming the base rule when no treatment rule applies. */
function effectiveWords(rule: FeeRule | null, from: FeeSource): string {
    if (from.level === 'clinic') return rule ? `قانون پایهٔ پزشک: ${ruleWords(rule)}` : 'قانون پایهٔ پزشک';
    return rule ? ruleWords(rule) : 'تعریف نشده';
}

/** The place a table is about: the rule's target and the words for «مخصوص این …». */
export interface FeePlace { target: FeeTarget; id: number; name: string }
const ownWord = (p: FeePlace) => (p.target === 'service' ? 'مخصوص این درمان' : 'مخصوص این دسته');

/** True when the row's rule is this place's own (not inherited from a category above or the base rule). */
function isOwn(from: FeeSource, place: FeePlace): boolean {
    return from.level === place.target && (place.target === 'service' || (from.id !== undefined ? from.id === place.id : from.name === place.name));
}

/** The layer wording of decisions/0231 for where a rule comes from. */
function sourceWords(from: FeeSource, place: FeePlace): string {
    if (isOwn(from, place)) return ownWord(place);
    if (from.level === 'category') return `از دستهٔ «${from.name ?? '—'}»`;
    if (from.level === 'service') return 'مخصوص این درمان';
    return 'پیش‌فرض مطب';
}

/** True when the signed-in person may edit fee rules (`payments.adjust`, decisions/0081). */
function useCanEdit(): boolean {
    const { auth } = usePage<{ auth: { permissions: string[] } }>().props;
    return auth.permissions.includes('payments.adjust');
}

/** Fetch a JSON table once per `url`, with the error shown in the user's words and a way to refetch. */
function useTable<T>(url: string): { data: T | null; error: string | null; reload: () => void } {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [tick, setTick] = useState(0);
    useEffect(() => {
        const ctl = new AbortController();
        getJson<T>(url, { signal: ctl.signal })
            .then((t) => { setData(t); setError(null); })
            .catch((e: unknown) => { if (!isAbort(e)) setError(e instanceof Error ? e.message : 'اتصال برقرار نشد؛ دوباره امتحان کنید'); });
        return () => ctl.abort();
    }, [url, tick]);
    return { data, error, reload: useCallback(() => setTick((n) => n + 1), []) };
}

/** What the sheet edits: the place, the doctor (null = «همهٔ پزشکان») and the rule it starts from. */
interface Editing { place: FeePlace; staffId: number | null; who: string; rule: FeeRule | null; own: boolean }

/** One row's words and buttons; `lead` is the doctor's or the treatment's name. */
function RuleLine({ lead, sub, rule, from, place, canEdit, onEdit, onClear }: { lead: string; sub?: string; rule: FeeRule | null; from: FeeSource; place: FeePlace; canEdit: boolean; onEdit: () => void; onClear: () => void }) {
    const own = isOwn(from, place);
    return (
        <li className="grid gap-1 px-4 py-3 text-[13px] sm:px-5">
            <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 font-medium">
                    {lead} {sub && <span className="font-normal text-faint">· {sub}</span>} <Badge tone={own ? 'brand' : 'gray'}>{sourceWords(from, place)}</Badge>
                </span>
                {canEdit && <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={onEdit}><Pencil size={14} />{own ? 'ویرایش' : ownWord(place)}</button>}
                {canEdit && own && <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={onClear}>برگرد به پیش‌فرض</button>}
            </div>
            <p className="text-muted">{effectiveWords(rule, from)}{rule && own ? ` (نسخهٔ ${faNum(rule.version)})` : ''}</p>
        </li>
    );
}

/** The doctor × place table: «همهٔ پزشکان» first, then each doctor; empty and error states in words. */
function DoctorTable({ place, table, error, canEdit, onEdit, onClear }: { place: FeePlace; table: FeeTable | null; error: string | null; canEdit: boolean; onEdit: (e: Editing) => void; onClear: (staffId: number | null) => void }) {
    if (error) return <p className="px-4 py-4 text-[13px] text-bad sm:px-5">{error}</p>;
    if (!table) return <p className="px-4 py-4 text-[13px] text-muted sm:px-5">در حال خواندن…</p>;
    // The «همهٔ پزشکان» row is the rule with staff_id null; the server lists it under any doctor it reaches.
    const all = table.all !== undefined ? table.all : (table.doctors.map((d) => d.rule).find((r) => r && r.staff_id === null && r.target === place.target && r.target_id === place.id) ?? null);
    const allFrom: FeeSource = all ? { level: place.target, name: place.name, id: place.id } : (table.everyone?.from ?? { level: 'clinic' });
    return (
        <ul className="divide-y divide-line">
            <RuleLine lead="همهٔ پزشکان" sub="وقتی پزشک قانون خودش را ندارد" rule={all} from={allFrom} place={place} canEdit={canEdit}
                onEdit={() => onEdit({ place, staffId: null, who: 'همهٔ پزشکان', rule: all, own: !!all })} onClear={() => onClear(null)} />
            {table.doctors.map((d) => (
                <RuleLine key={d.staff_id} lead={d.name} rule={d.rule} from={d.from} place={place} canEdit={canEdit}
                    onEdit={() => onEdit({ place, staffId: d.staff_id, who: d.name, rule: d.rule, own: isOwn(d.from, place) })} onClear={() => onClear(d.staff_id)} />
            ))}
            {table.doctors.length === 0 && <li className="px-4 py-3 text-[13px] text-muted sm:px-5">پزشک فعالی در مطب نیست.</li>}
        </ul>
    );
}

/** Save and clear through the JSON routes, then refetch; the error of a clear is shown in the table's place. */
function useRuleWrites(reload: () => void) {
    const [error, setError] = useState<string | null>(null);
    const clear = async (place: FeePlace, staffId: number | null) => {
        try {
            await deleteJson(route('earnings.treatment_rule.clear'), { target: place.target, target_id: place.id, staff_id: staffId });
            setError(null);
            reload();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'اتصال برقرار نشد؛ دوباره امتحان کنید');
        }
    };
    return { clearError: error, clear };
}

/**
 * The «دستمزد پزشکان» card for a treatment or a category: inputs the place and the route that lists its table
 * (`url`). Reads the table itself (the page's props stay as they are) and saves at once («ذخیره فوری»).
 */
export default function FeeRules({ place, url, title = 'دستمزد پزشکان', intro, before }: { place: FeePlace; url: string; title?: ReactNode; intro?: string; /** Drawn above the doctors' table: on a treatment, the price's default shares (decisions/0301). */ before?: ReactNode }) {
    const canEdit = useCanEdit();
    const { data, error, reload } = useTable<FeeTable>(url);
    const { clearError, clear } = useRuleWrites(reload);
    const [editing, setEditing] = useState<Editing | null>(null);
    return (
        <Card title={title} padded={false}>
            {before && <div className="border-b border-line px-4 py-3 sm:px-5">{before}</div>}
            <p className="px-4 pt-3 text-[13px] text-muted sm:px-5">{intro ?? 'سهم هر پزشک از پول این درمان؛ به‌جای قانون پایهٔ او به کار می‌رود. اگر مخصوص این درمان نباشد، از دسته یا قانون پایهٔ پزشک می‌آید. تغییر فوری ذخیره می‌شود و نسخهٔ تازه می‌گیرد.'}</p>
            <DoctorTable place={place} table={data} error={error ?? clearError} canEdit={canEdit} onEdit={setEditing} onClear={(staffId) => void clear(place, staffId)} />
            {!canEdit && <p className="px-4 pb-3 text-[12px] text-muted sm:px-5">تغییر دستمزد با دسترسی «کارکرد و تسویهٔ پزشکان» است.</p>}
            {editing && <FeeRuleSheet editing={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
        </Card>
    );
}

/**
 * The reverse view for a doctor's profile («دستمزد به تفکیک درمان», decisions/0220): every treatment with this
 * doctor's effective rule; the sheet edits the treatment's rule for this doctor only (target service).
 */
export function DoctorFeeRules({ staffId, name }: { staffId: number; name: string }) {
    const canEdit = useCanEdit();
    const { data, error, reload } = useTable<{ treatments: FeeTreatmentRow[] }>(route('doctors.fees', staffId));
    const { clearError, clear } = useRuleWrites(reload);
    const [editing, setEditing] = useState<Editing | null>(null);
    const placeOf = (t: FeeTreatmentRow): FeePlace => ({ target: 'service', id: t.service_id, name: t.name });
    const shown = error ?? clearError;
    return (
        <Card title="دستمزد به تفکیک درمان" padded={false}>
            <p className="px-4 pt-3 text-[13px] text-muted sm:px-5">قانونی که برای هر درمان به‌جای قانون پایهٔ این پزشک به کار می‌رود؛ از خود درمان، دسته‌اش یا قانون پایه.</p>
            {shown && <p className="px-4 py-4 text-[13px] text-bad sm:px-5">{shown}</p>}
            {!shown && !data && <p className="px-4 py-4 text-[13px] text-muted sm:px-5">در حال خواندن…</p>}
            {!shown && data && (
                <ul className="divide-y divide-line">
                    {data.treatments.map((t) => (
                        <RuleLine key={t.service_id} lead={t.name} sub={Array.isArray(t.category) ? t.category.join(' › ') : t.category} rule={t.rule} from={t.from} place={placeOf(t)} canEdit={canEdit}
                            onEdit={() => setEditing({ place: placeOf(t), staffId, who: name, rule: t.rule, own: isOwn(t.from, placeOf(t)) })} onClear={() => void clear(placeOf(t), staffId)} />
                    ))}
                    {data.treatments.length === 0 && <li className="px-4 py-3 text-[13px] text-muted sm:px-5">درمانی تعریف نشده است.</li>}
                </ul>
            )}
            {editing && <FeeRuleSheet editing={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
        </Card>
    );
}

/** The sheet's fields; `percent` is whole percent for typing, sent as basis points. */
interface Draft { mode: FeeMode; percent: number; amount: number; basis: FeeBasis; deduct_materials: boolean; deduct_lab: boolean }
const draftOf = (r: FeeRule | null): Draft => ({
    mode: r?.mode ?? 'percent',
    percent: r ? r.percent_bp / 100 : 0,
    amount: r?.amount ?? 0,
    basis: r?.basis ?? 'collected',
    deduct_materials: r?.deduct_materials ?? false,
    // A new percent rule deducts the lab like a new base rule does (Earnings.tsx RuleModal).
    deduct_lab: r ? r.deduct_lab : true,
});

/**
 * Edits one rule (place × doctor or «همهٔ پزشکان»): the mode as choice cards, the percent or the amount, the
 * basis and the two deductions for a percent rule. PUT earnings.treatment_rule, then `onSaved`.
 */
export function FeeRuleSheet({ editing, onClose, onSaved }: { editing: Editing; onClose: () => void; onSaved: () => void }) {
    const [d, setD] = useState<Draft>(() => draftOf(editing.own ? editing.rule : null));
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const patch = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
    const save = async () => {
        setBusy(true);
        try {
            await putJson(route('earnings.treatment_rule'), {
                target: editing.place.target,
                target_id: editing.place.id,
                staff_id: editing.staffId,
                mode: d.mode,
                ...(d.mode === 'percent' ? { percent_bp: Math.round(d.percent * 100), basis: d.basis, deduct_materials: d.deduct_materials, deduct_lab: d.deduct_lab } : { amount: d.amount }),
            });
            onSaved();
        } catch (e) {
            setErrors(e instanceof JsonError && Object.keys(e.errors).length ? e.errors : { form: e instanceof Error ? e.message : 'اتصال برقرار نشد؛ دوباره امتحان کنید' });
        } finally {
            setBusy(false);
        }
    };
    const err = (k: string) => errors[k] ?? errors[k.replace('percent', 'percent_bp')];
    return (
        <Modal open onClose={onClose} title={`دستمزد ${editing.who} برای «${editing.place.name}»`}>
            <div className="grid gap-4">
                {!editing.own && editing.rule && <p className="text-[13px] text-muted">اکنون: {effectiveWords(editing.rule, { level: 'clinic' })}</p>}
                <Field label="شکل دستمزد" error={err('mode')}>
                    <ChoiceCards<FeeMode> options={[{ value: 'percent', label: MODES.percent, hint: 'درصدی از پول این درمان' }, { value: 'per_case', label: MODES.per_case, hint: 'یک مبلغ برای هر بیمار، کامل در شروع درمان' }, { value: 'per_session', label: MODES.per_session, hint: 'یک مبلغ برای هر جلسهٔ امضاشده' }]} value={d.mode} onChange={(v: FeeMode) => patch({ mode: v })} />
                </Field>
                {d.mode === 'percent' ? (
                    <>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="درصد" error={err('percent')}><NumberInput value={d.percent} min={0} max={100} step={0.01} onChange={(e) => patch({ percent: Number(e.target.value || 0) })} /></Field>
                            <Field label="درصد از" error={err('basis')}>
                                <ChoiceCards<FeeBasis> columns={2} size="sm" options={[{ value: 'collected', label: BASES.collected }, { value: 'billed', label: BASES.billed }]} value={d.basis} onChange={(v: FeeBasis) => patch({ basis: v })} />
                            </Field>
                        </div>
                        <Toggle checked={d.deduct_materials} onChange={(v) => patch({ deduct_materials: v })} label="درصد پس از کسر هزینهٔ مواد مصرفی" />
                        <Toggle checked={d.deduct_lab} onChange={(v) => patch({ deduct_lab: v })} label="درصد پس از کسر هزینهٔ لابراتوار" />
                        {(err('deduct_materials') || err('deduct_lab')) && <p className="text-[13px] text-bad">{err('deduct_materials') ?? err('deduct_lab')}</p>}
                    </>
                ) : (
                    <Field label={`مبلغ (${moneyUnitLabel()})`} error={err('amount')} hint={d.mode === 'per_case' ? 'در شروع درمان، کامل به کارکرد پزشک می‌نشیند (تصمیم مالک ۱۴۰۵/۰۸/۱۶).' : undefined}>
                        <MoneyInput value={d.amount} onChange={(v) => patch({ amount: v })} />
                    </Field>
                )}
                {errors.form && <p className="text-[13px] text-bad">{errors.form}</p>}
                <p className="text-[12px] text-muted">ذخیره فوری است و قانون نسخهٔ تازه می‌شود؛ تسویه‌های گذشته با نسخهٔ خودشان می‌مانند.</p>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={busy} onClick={() => void save()}><Check size={16} />ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
