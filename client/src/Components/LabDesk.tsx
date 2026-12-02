/**
 * Pieces of the «لابراتوار» desk (decisions/0034): the lab's order form drawn from the service's
 * field list, and the card-transfer report with its receipt. The lab validates every answer again;
 * these only collect them in the shapes its order validator reads.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Field, Modal } from '@/Components/ui';
import { toman } from '@/lib/format';
import { JsonError, uploadFile } from '@/lib/http';
import { CreditCard, Loader2 } from '@/lib/icons';

export interface FormField { key: string; label: string; type: string; required: boolean; help?: string | null; options?: Array<{ value: string; label: string }>; min?: number | string | null; max?: number | string | null; unit?: string | null; show_if?: { field?: string | null; equals?: unknown } | null }
export interface BracketBrand { name: string; types: Array<{ name: string }> }

const QUADRANTS = [[18, 17, 16, 15, 14, 13, 12, 11], [21, 22, 23, 24, 25, 26, 27, 28], [48, 47, 46, 45, 44, 43, 42, 41], [31, 32, 33, 34, 35, 36, 37, 38]];
const CLINICIAN = 'clinician';
const JAWS = [{ value: 'upper', label: 'فک بالا' }, { value: 'lower', label: 'فک پایین' }, { value: 'both', label: 'هر دو فک' }];

/** Same rule as the lab's form: a field with `show_if` shows only when the other answer matches. */
function visible(f: FormField, data: Record<string, unknown>): boolean {
    const field = f.show_if?.field;
    if (!field) return true;
    const v = data[field];
    const want = String(f.show_if?.equals ?? '');
    return Array.isArray(v) ? v.map(String).includes(want) : String(v ?? '') === want;
}

/** Neighbouring contacts of one arch for IPR (11-21 and 31-41 across the midline). */
function contacts(): string[] {
    const out: string[] = [];
    for (const [r, l] of [[QUADRANTS[0], QUADRANTS[1]], [QUADRANTS[2], QUADRANTS[3]]]) {
        const arch = [...r, ...l];
        for (let i = 0; i < arch.length - 1; i++) out.push([arch[i], arch[i + 1]].sort((a, b) => a - b).join('-'));
    }
    return out;
}

function TeethPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
    const toggle = (t: number) => onChange(value.includes(t) ? value.filter((x) => x !== t) : [...value, t].sort((a, b) => a - b));
    return (
        <div className="grid gap-1 ltr">
            {[[0, 1], [2, 3]].map((pair) => (
                <div key={pair[0]} className="flex flex-wrap justify-center gap-1">
                    {pair.flatMap((q) => QUADRANTS[q]).map((t) => (
                        <button key={t} type="button" aria-pressed={value.includes(t)} onClick={() => toggle(t)}
                            className={`h-8 w-8 rounded-md border text-[12px] ${value.includes(t) ? 'border-brand-400 bg-brand-50 font-semibold text-brand-700' : 'border-line text-muted'}`}>{t}</button>
                    ))}
                </div>
            ))}
        </div>
    );
}

function FieldInput({ f, value, set, brackets, toothStatuses }: { f: FormField; value: unknown; set: (v: unknown) => void; brackets: BracketBrand[]; toothStatuses: Record<string, string> }) {
    const opts = f.options ?? [];
    switch (f.type) {
        case 'textarea':
            return <textarea className="input min-h-24" value={String(value ?? '')} onChange={(e) => set(e.target.value)} />;
        case 'number':
            return <input type="number" className="input ltr" value={value === null || value === undefined ? '' : String(value)} min={f.min ?? undefined} max={f.max ?? undefined} onChange={(e) => set(e.target.value)} />;
        case 'date':
            return <JalaliDateInput optional={!f.required} value={String(value ?? '')} onChange={(v) => set(v)} />;
        case 'checkbox':
            return <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={!!value} onChange={(e) => set(e.target.checked)} />بله</label>;
        case 'select':
        case 'radio':
        case 'jaw':
            return (
                <select className="input" value={String(value ?? '')} onChange={(e) => set(e.target.value || null)}>
                    <option value="">انتخاب کنید</option>
                    {(f.type === 'jaw' ? JAWS : opts).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
            );
        case 'multiselect': {
            const list = Array.isArray(value) ? value.map(String) : [];
            return (
                <div className="flex flex-wrap gap-2">
                    {opts.map((o) => (
                        <label key={o.value} className="flex items-center gap-1 text-[13px]">
                            <input type="checkbox" checked={list.includes(o.value)} onChange={(e) => set(e.target.checked ? [...list, o.value] : list.filter((x) => x !== o.value))} />{o.label}
                        </label>
                    ))}
                </div>
            );
        }
        case 'tooth_chart': {
            const leave = value === CLINICIAN || (value === undefined && !f.required);
            return (
                <div className="space-y-2">
                    {!f.required && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={leave} onChange={(e) => set(e.target.checked ? CLINICIAN : [])} />به تشخیص ارتودنتیست لابراتوار</label>}
                    {!leave && <TeethPicker value={Array.isArray(value) ? value.map(Number) : []} onChange={set} />}
                </div>
            );
        }
        case 'ipr_chart': {
            const leave = value === CLINICIAN || (value === undefined && !f.required);
            const list = Array.isArray(value) ? value.map(String) : [];
            return (
                <div className="space-y-2">
                    {!f.required && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={leave} onChange={(e) => set(e.target.checked ? CLINICIAN : [])} />به تشخیص ارتودنتیست لابراتوار</label>}
                    {!leave && (
                        <div className="flex flex-wrap gap-1 ltr">
                            {contacts().map((c) => (
                                <button key={c} type="button" aria-pressed={list.includes(c)} onClick={() => set(list.includes(c) ? list.filter((x) => x !== c) : [...list, c])}
                                    className={`rounded-md border px-2 py-1 text-[12px] ${list.includes(c) ? 'border-brand-400 bg-brand-50 text-brand-700' : 'border-line text-muted'}`}>{c}</button>
                            ))}
                        </div>
                    )}
                </div>
            );
        }
        case 'tooth_status': {
            const map = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : {};
            const [tooth, setTooth] = useState('');
            return (
                <div className="space-y-2">
                    {Object.entries(map).map(([t, s]) => (
                        <p key={t} className="flex items-center gap-2 text-[13px]"><span className="ltr font-mono">{t}</span>{toothStatuses[s] ?? s}
                            <button type="button" className="btn-ghost text-[12px]" onClick={() => { const next = { ...map }; delete next[t]; set(next); }}>حذف</button></p>
                    ))}
                    <div className="flex flex-wrap gap-2">
                        <input className="input w-24 ltr" placeholder="مثلاً 16" value={tooth} onChange={(e) => setTooth(e.target.value.replace(/\D/g, '').slice(0, 2))} />
                        {Object.entries(toothStatuses).map(([k, label]) => (
                            <button key={k} type="button" className="btn-secondary text-[12px]" disabled={tooth.length !== 2} onClick={() => { set({ ...map, [tooth]: k }); setTooth(''); }}>{label}</button>
                        ))}
                    </div>
                </div>
            );
        }
        case 'bracket': {
            const b = value && typeof value === 'object' ? (value as { brand?: string; type?: string; none?: boolean }) : {};
            const brand = brackets.find((x) => x.name === b.brand);
            return (
                <div className="flex flex-wrap gap-2">
                    <select className="input w-auto" value={b.none ? '__none' : (b.brand ?? '')} onChange={(e) => set(e.target.value === '__none' ? { none: true } : e.target.value ? { brand: e.target.value, type: '' } : null)}>
                        <option value="">برند براکت</option>
                        <option value="__none">بدون براکت</option>
                        {brackets.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
                    </select>
                    {brand && (
                        <select className="input w-auto" value={b.type ?? ''} onChange={(e) => set({ brand: brand.name, type: e.target.value })}>
                            <option value="">نوع</option>
                            {brand.types.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
                        </select>
                    )}
                </div>
            );
        }
        default:
            return <input className="input" value={String(value ?? '')} onChange={(e) => set(e.target.value)} />;
    }
}

/** The service's order form; `errors` are the lab's, keyed `form.<field>`. */
export function OrderFields({ fields, data, onChange, brackets, toothStatuses, errors }: { fields: FormField[]; data: Record<string, unknown>; onChange: (d: Record<string, unknown>) => void; brackets: BracketBrand[]; toothStatuses: Record<string, string>; errors: Record<string, string> }) {
    return (
        <div className="grid gap-4">
            {fields.filter((f) => visible(f, data)).map((f) => (
                <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}${f.unit ? ` (${f.unit})` : ''}`} hint={f.help ?? undefined} error={errors[`form.${f.key}`]}>
                    <FieldInput f={f} value={data[f.key]} set={(v) => onChange({ ...data, [f.key]: v })} brackets={brackets} toothStatuses={toothStatuses} />
                </Field>
            ))}
        </div>
    );
}

/**
 * Report a card transfer for what is due now on a lab invoice, with the receipt (optional). The
 * lab's finance confirms it later; until then it shows as «در انتظار».
 */
export function CardPayModal({ invoiceId, due, card, onClose }: { invoiceId: number; due: number; card: { number?: string | null; holder?: string | null; bank?: string | null } | null; onClose: () => void }) {
    const [reference, setReference] = useState('');
    const [paidOn, setPaidOn] = useState('');
    const [note, setNote] = useState('');
    const [file, setFile] = useState<File | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const send = async () => {
        setBusy(true);
        setError(null);
        try {
            const q = new URLSearchParams({ reference, paid_on: paidOn, ...(note ? { note } : {}), ...(file ? { name: file.name } : {}) });
            await uploadFile(`${route('lab.invoices.card', invoiceId)}?${q}`, file ?? new File([], 'none'));
            onClose();
            router.reload();
        } catch (e) {
            setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'ثبت رسید ناموفق بود.');
        } finally {
            setBusy(false);
        }
    };
    return (
        <Modal open onClose={onClose} title="پرداخت کارت‌به‌کارت">
            <div className="space-y-4 text-[13px]">
                <p>مبلغ قابل پرداخت: <span className="font-semibold">{toman(due)}</span></p>
                {card ? <p className="rounded-xl bg-canvas px-3 py-2">کارت لابراتوار: <span className="ltr font-mono">{card.number}</span>{card.holder && ` · ${card.holder}`}{card.bank && ` · ${card.bank}`}</p> : <p className="text-bad">کارت‌به‌کارت در لابراتوار فعال نیست.</p>}
                <Field label="کد پیگیری یا شماره مرجع"><input className="input ltr" value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
                <Field label="تاریخ واریز"><JalaliDateInput value={paidOn} onChange={setPaidOn} /></Field>
                <Field label="توضیح (اختیاری)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
                <Field label="تصویر رسید (اختیاری، عکس یا PDF)"><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
                {error && <p role="alert" className="text-bad">{error}</p>}
                <button type="button" className="btn-primary" disabled={busy || !card || !reference || !paidOn} onClick={send}>
                    {busy ? <Loader2 size={16} className="animate-spin" /> : <CreditCard size={16} />}ثبت رسید
                </button>
            </div>
        </Modal>
    );
}
