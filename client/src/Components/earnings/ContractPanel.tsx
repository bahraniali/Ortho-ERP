/**
 * «قرارداد پزشک» (decisions/0339) beside a doctor's row on «کارکرد پزشکان» and the doctor's «مالی»: the contract in
 * force and what is still owed, in one line; for finance, the contract form (fixed pay, the guaranteed minimum, off
 * unless switched on, who pays the tax, the signed file) and «علی‌الحساب و کسورات». The server checks every figure.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import { Field, Modal, Toggle } from '@/Components/ui';
import { JsonError, postJson, putJson, uploadFile } from '@/lib/http';
import { faDayShort, faNum, money } from '@/lib/format';
import { Check, FileText, Plus } from '@/lib/icons';

type TaxMode = 'doctor' | 'clinic';
export interface Contract { id: number; staff_id: number; starts_on: string; ends_on: string | null; fixed_monthly: number; minimum_monthly: number | null; tax_mode: TaxMode; tax_percent: number; terms: string | null; has_file: boolean }
export interface Advance { id: number; staff_id: number; kind: 'advance' | 'charge'; amount: number; given_on: string; method: string | null; note: string | null; owed: number }
export interface Panel { contracts: Contract[]; advances: Advance[]; tax_modes: Record<TaxMode, string>; methods: Record<string, string>; advance_kinds: Record<Advance['kind'], string> }

/** Today in the clinic's time zone. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date());

/** The contract in force today, else the latest. */
const current = (contracts: Contract[]) => contracts.find((c) => c.starts_on <= today() && (!c.ends_on || c.ends_on >= today())) ?? null;

/** One line on the contract's money terms. */
export function contractText(c: Contract, panel: Panel): string {
    const parts = [`از ${faDayShort(c.starts_on)}${c.ends_on ? ` تا ${faDayShort(c.ends_on)}` : ''}`];
    if (c.fixed_monthly) parts.push(`ثابت ماهانه ${money(c.fixed_monthly)}`);
    if (c.minimum_monthly !== null) parts.push(`حداقل تضمینی ماهانه ${money(c.minimum_monthly)}`);
    parts.push(`مالیات: ${panel.tax_modes[c.tax_mode]}${c.tax_mode === 'clinic' ? ` ${faNum(c.tax_percent)}٪` : ''}`);
    return parts.join(' · ');
}

/** The doctor's contract and open advances in one line, with finance's buttons. */
export function DoctorContractLine({ staffId, name, panel, readOnly }: { staffId: number; name: string; panel: Panel; readOnly: boolean }) {
    const [open, setOpen] = useState<'contract' | 'advances' | null>(null);
    const mine = panel.contracts.filter((c) => c.staff_id === staffId);
    const owed = panel.advances.filter((a) => a.staff_id === staffId);
    const now = current(mine);
    return (
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <p className="flex-1">{now ? `قرارداد ${contractText(now, panel)}` : 'قرارداد جاری ثبت نشده'}{owed.length ? ` · علی‌الحساب و کسورات باز ${money(owed.reduce((s, a) => s + a.owed, 0))}` : ''}</p>
            {!readOnly && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" onClick={() => setOpen('contract')}><FileText size={14} />قرارداد</button>}
            {!readOnly && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" onClick={() => setOpen('advances')}>علی‌الحساب و کسورات</button>}
            {open === 'contract' && <ContractsModal staffId={staffId} name={name} contracts={mine} panel={panel} onClose={() => setOpen(null)} />}
            {open === 'advances' && <AdvancesModal staffId={staffId} name={name} advances={owed} panel={panel} onClose={() => setOpen(null)} />}
        </div>
    );
}

function ContractsModal({ staffId, name, contracts, panel, onClose }: { staffId: number; name: string; contracts: Contract[]; panel: Panel; onClose: () => void }) {
    const [editing, setEditing] = useState<Contract | 'new' | null>(contracts.length ? null : 'new');
    return (
        <Modal open onClose={onClose} title={`قرارداد ${name}`} wide>
            {editing ? <ContractForm staffId={staffId} contract={editing === 'new' ? null : editing} panel={panel} onDone={() => setEditing(null)} /> : (
                <div className="grid gap-3 text-[13px]">
                    <ul className="divide-y divide-line rounded-xl border border-line">
                        {contracts.map((c) => (
                            <li key={c.id} className="grid gap-1 px-4 py-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <p className="flex-1">{contractText(c, panel)}</p>
                                    {c.has_file && <a className="btn-ghost min-h-8 px-2 text-[12px]" href={route('earnings.contracts.file.show', c.id)} target="_blank" rel="noreferrer"><FileText size={14} />قرارداد امضاشده</a>}
                                    <button type="button" className="btn-secondary min-h-8 px-3" onClick={() => setEditing(c)}>ویرایش</button>
                                </div>
                                {c.terms && <p className="whitespace-pre-line text-muted">{c.terms}</p>}
                            </li>
                        ))}
                    </ul>
                    <p className="text-[12px] text-muted">قانون سهم پزشک (درصد و مبلغ هر کار) با دکمهٔ «قانون» تعیین می‌شود؛ قرارداد مبلغ ثابت، حداقل تضمینی و مالیات را به تسویه اضافه می‌کند.</p>
                    <div><button type="button" className="btn-primary" onClick={() => setEditing('new')}><Plus size={16} />قرارداد تازه</button></div>
                </div>
            )}
        </Modal>
    );
}

function ContractForm({ staffId, contract, panel, onDone }: { staffId: number; contract: Contract | null; panel: Panel; onDone: () => void }) {
    const [data, setData] = useState({ starts_on: contract?.starts_on ?? today(), ends_on: contract?.ends_on ?? '', fixed_monthly: contract?.fixed_monthly ?? 0, minimum_on: contract ? contract.minimum_monthly !== null : false, minimum_monthly: contract?.minimum_monthly ?? 0, tax_mode: contract?.tax_mode ?? 'doctor' as TaxMode, tax_percent: contract?.tax_percent ?? 0, terms: contract?.terms ?? '' });
    const [file, setFile] = useState<File | null>(null);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const set = <K extends keyof typeof data>(k: K, v: (typeof data)[K]) => setData({ ...data, [k]: v });
    const save = async () => {
        setBusy(true);
        setErrors({});
        try {
            const payload = { ...data, staff_id: staffId };
            const { id } = contract ? await putJson<{ id: number }>(route('earnings.contracts.update', contract.id), payload) : await postJson<{ id: number }>(route('earnings.contracts.store'), payload);
            if (file) await uploadFile(route('earnings.contracts.file', id), file);
            router.reload({ onSuccess: onDone });
        } catch (e) {
            setErrors(e instanceof JsonError ? (Object.keys(e.errors).length ? e.errors : { form: e.message }) : { form: 'ذخیره نشد.' });
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="آغاز" error={errors.starts_on}><JalaliDateInput value={data.starts_on} onChange={(v) => set('starts_on', v ?? '')} maxYear={1410} /></Field>
                <Field label="پایان (خالی: بدون پایان)" error={errors.ends_on}><JalaliDateInput value={data.ends_on} onChange={(v) => set('ends_on', v ?? '')} maxYear={1415} optional /></Field>
            </div>
            <Field label="مبلغ ثابت ماهانه، جدا از سهم (صفر: ندارد)" error={errors.fixed_monthly}><MoneyInput value={data.fixed_monthly} onChange={(v) => set('fixed_monthly', v)} /></Field>
            <Toggle checked={data.minimum_on} onChange={(v) => set('minimum_on', v)} label="حداقل تضمینی: اگر سهم و مبلغ ثابت کمتر شد، تا این مبلغ پرداخت شود" />
            {data.minimum_on && <Field label="حداقل تضمینی ماهانه" error={errors.minimum_monthly}><MoneyInput value={data.minimum_monthly} onChange={(v) => set('minimum_monthly', v)} /></Field>}
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="مالیات سهم پزشک" error={errors.tax_mode}>
                    <select className="input" value={data.tax_mode} onChange={(e) => set('tax_mode', e.target.value as TaxMode)}>{(Object.keys(panel.tax_modes) as TaxMode[]).map((k) => <option key={k} value={k}>{panel.tax_modes[k]}</option>)}</select>
                </Field>
                {data.tax_mode === 'clinic' && <Field label="درصدی که مطب کم می‌کند" error={errors.tax_percent}><input className="input" type="number" min={0} max={100} step={0.01} value={data.tax_percent} onChange={(e) => set('tax_percent', Number(e.target.value || 0))} /></Field>}
            </div>
            <Field label="شرایط قرارداد" error={errors.terms}><textarea className="input min-h-24" value={data.terms} onChange={(e) => set('terms', e.target.value)} /></Field>
            <Field label={contract?.has_file ? 'فایل امضاشده (جایگزین فایل قبلی)' : 'فایل امضاشده (عکس یا PDF)'} error={errors.file}><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            {errors.form && <p className="text-[13px] text-bad">{errors.form}</p>}
            <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>
                <button type="button" className="btn-primary" disabled={busy} onClick={save}><Check size={16} />ذخیره</button>
            </div>
        </div>
    );
}

function AdvancesModal({ staffId, name, advances, panel, onClose }: { staffId: number; name: string; advances: Advance[]; panel: Panel; onClose: () => void }) {
    const form = useForm({ staff_id: staffId, kind: 'advance' as Advance['kind'], amount: 0, given_on: today(), method: 'bank', note: '' });
    return (
        <Modal open onClose={onClose} title={`علی‌الحساب و کسورات ${name}`} wide>
            <div className="grid gap-4 text-[13px]">
                {advances.length ? (
                    <ul className="divide-y divide-line rounded-xl border border-line">
                        {advances.map((a) => (
                            <li key={a.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                                <p className="flex-1">{panel.advance_kinds[a.kind]} · {faDayShort(a.given_on)} · {money(a.amount)}{a.owed !== a.amount ? ` (ماندهٔ ${money(a.owed)})` : ''}{a.note ? ` · ${a.note}` : ''}</p>
                                {a.owed === a.amount && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" onClick={() => router.post(route('earnings.advances.void', a.id), {}, { preserveScroll: true })}>باطل</button>}
                            </li>
                        ))}
                    </ul>
                ) : <p className="text-muted">چیزی باز نیست.</p>}
                <p className="text-[12px] text-muted">از تسویه‌های بعدی پزشک کم می‌شود، قدیمی‌ترین اول، و خالص تسویه منفی نمی‌شود.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="نوع" error={form.errors.kind}>
                        <select className="input" value={form.data.kind} onChange={(e) => form.setData('kind', e.target.value as Advance['kind'])}>{(Object.keys(panel.advance_kinds) as Advance['kind'][]).map((k) => <option key={k} value={k}>{panel.advance_kinds[k]}</option>)}</select>
                    </Field>
                    <Field label="مبلغ" error={form.errors.amount}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                    <Field label="روز" error={form.errors.given_on}><JalaliDateInput value={form.data.given_on} onChange={(v) => form.setData('given_on', v ?? '')} maxYear={1410} /></Field>
                    {form.data.kind === 'advance' && <Field label="روش پرداخت" error={form.errors.method}><select className="input" value={form.data.method} onChange={(e) => form.setData('method', e.target.value)}>{Object.entries(panel.methods).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
                </div>
                <Field label={form.data.kind === 'charge' ? 'بابت (مثلاً اجارهٔ یونیت آبان)' : 'یادداشت'} error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                <div className="flex justify-end"><button type="button" className="btn-primary" disabled={form.processing || !form.data.amount} onClick={() => form.post(route('earnings.advances.store'), { preserveScroll: true, onSuccess: () => form.reset('amount', 'note') })}><Plus size={16} />ثبت</button></div>
            </div>
        </Modal>
    );
}
