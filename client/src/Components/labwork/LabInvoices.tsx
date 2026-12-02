/**
 * Dental lab invoices on «حساب لابراتوارها» (decisions/0292; owner's decision 2026-11-09): «ثبت صورت‌حساب» with
 * the jobs it covers and their difference from the price list, each lab's invoices with how settled they
 * are, and every lab's overdue ones. The server checks and records everything (domain/labwork/invoices.ts);
 * the split shown here mirrors its `allocate` only to show the difference before saving.
 * Never: decide what is owed here, or send the file anywhere but the clinic's own sealed storage.
 */
import { router } from '@inertiajs/react';
import { useRef, useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, EmptyState, Field, Modal, Toggle } from '@/Components/ui';
import { faDate, faDay, money } from '@/lib/format';
import { JsonError, postJson, uploadFile } from '@/lib/http';
import { Eye, Plus, Upload } from '@/lib/icons';
import { todayIso } from '@/lib/jalali';

/** A job that came back and waits for an invoice (`InvoiceableJob`). */
export interface InvoiceableJob { id: number; title: string; patient: string; received_at: string; priced: number }

/** An invoice as the server sends it (`LabInvoiceView`). */
export interface LabInvoice {
    id: number;
    lab: { id: number; name: string };
    number: string;
    issued_on: string;
    due_on: string | null;
    amount: number;
    priced: number;
    difference: number;
    paid: number;
    remaining: number;
    status: 'unpaid' | 'partial' | 'paid';
    status_label: string;
    overdue: boolean;
    note: string | null;
    has_file: boolean;
    jobs: Array<{ id: number; title: string; patient: string; priced: number; amount: number }>;
}

const STATUS_TONE = { unpaid: 'bad', partial: 'warn', paid: 'ok' } as const;

/** + the lab asked more than the price list, − less. */
const differenceText = (n: number) => (n === 0 ? 'برابر فهرست قیمت' : n > 0 ? `${money(n)} بیشتر از فهرست قیمت` : `${money(-n)} کمتر از فهرست قیمت`);

/** The server's split by price-list figures (invoices.ts `allocate`), to show each job's part before saving. */
function allocate(total: number, priced: number[]): number[] {
    if (!priced.length) return [];
    const base = priced.reduce((a, b) => a + b, 0);
    const parts = priced.map((p) => (base > 0 ? Math.floor((total * p) / base) : Math.floor(total / priced.length)));
    parts[parts.length - 1] += total - parts.reduce((a, b) => a + b, 0);
    return parts;
}

/** A lab's invoices with their status, difference, jobs and file. */
export function InvoiceList({ invoices }: { invoices: LabInvoice[] }) {
    if (!invoices.length) return <EmptyState title="هنوز صورت‌حسابی ثبت نشده است." />;
    return (
        <ul className="divide-y divide-line">
            {invoices.map((i) => (
                <li key={i.id} className="grid gap-2 px-4 py-3 text-[13px]">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 flex-1">
                            <span className="block font-medium">صورت‌حساب {i.number} · {money(i.amount)}</span>
                            <span className="block text-muted">{faDay(i.issued_on)}{i.due_on ? ` · سررسید ${faDay(i.due_on)}` : ''} · {differenceText(i.difference)}</span>
                        </span>
                        {i.overdue && <Badge tone="bad">سررسید گذشته</Badge>}
                        <Badge tone={STATUS_TONE[i.status]}>{i.status_label}</Badge>
                    </div>
                    {i.status === 'partial' && <p className="text-muted">پرداخت‌شده {money(i.paid)} · مانده {money(i.remaining)}</p>}
                    <details>
                        <summary className="cursor-pointer text-muted">{i.jobs.length} کار</summary>
                        <ul className="mt-1 grid gap-1">
                            {i.jobs.map((j) => (
                                <li key={j.id} className="flex flex-wrap gap-2">
                                    <span className="min-w-0 flex-1">{j.title} · {j.patient}</span>
                                    <span>{money(j.amount)}</span>
                                    {j.amount !== j.priced && <span className="text-muted">(فهرست {money(j.priced)})</span>}
                                </li>
                            ))}
                        </ul>
                    </details>
                    {i.note && <p className="text-muted">{i.note}</p>}
                    <InvoiceFile invoice={i} />
                </li>
            ))}
        </ul>
    );
}

/** Open the invoice's photo or PDF, or attach one (sealed on the server). */
function InvoiceFile({ invoice }: { invoice: LabInvoice }) {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const send = async (file: File | undefined) => {
        if (!file) return;
        setBusy(true);
        setError('');
        try {
            await uploadFile(route('labwork.invoices.file', invoice.id), file);
            router.reload({ only: ['invoices'] });
        } catch (e) {
            setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'ارسال فایل ناموفق بود.');
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="flex flex-wrap items-center gap-2">
            <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e) => send(e.target.files?.[0])} />
            {invoice.has_file && <a href={route('labwork.invoices.file.show', invoice.id)} target="_blank" rel="noreferrer" className="btn-ghost min-h-9 text-[12px]"><Eye size={14} />دیدن صورت‌حساب</a>}
            <button type="button" className="btn-ghost min-h-9 text-[12px]" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} />{invoice.has_file ? 'عکس تازه' : 'عکس یا PDF صورت‌حساب'}</button>
            {error && <span className="text-bad">{error}</span>}
        </div>
    );
}

/** Every lab's unsettled invoices past their due day; a tap opens that lab. */
export function OverdueInvoices({ invoices, onOpen }: { invoices: LabInvoice[]; onOpen: (labId: number) => void }) {
    if (!invoices.length) return null;
    return (
        <Card title="صورت‌حساب‌های سررسیدگذشته" padded={false}>
            <ul className="divide-y divide-line">
                {invoices.map((i) => (
                    <li key={i.id}>
                        <button type="button" onClick={() => onOpen(i.lab.id)} className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-start text-[13px] hover:bg-canvas">
                            <span className="min-w-0 flex-1">
                                <span className="block font-medium">{i.lab.name} · صورت‌حساب {i.number}</span>
                                <span className="block text-muted">سررسید {faDay(i.due_on)} · مانده {money(i.remaining)}</span>
                            </span>
                            <Badge tone={STATUS_TONE[i.status]}>{i.status_label}</Badge>
                        </button>
                    </li>
                ))}
            </ul>
        </Card>
    );
}

/** «ثبت صورت‌حساب»: the button and its form for one lab. */
export function RecordInvoice({ labId, labName, jobs }: { labId: number; labName: string; jobs: InvoiceableJob[] }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" className="btn-secondary" onClick={() => setOpen(true)}><Plus size={16} />ثبت صورت‌حساب</button>
            <Modal open={open} onClose={() => setOpen(false)} title={`صورت‌حساب ${labName}`} wide>
                {open && <InvoiceForm labId={labId} jobs={jobs} onDone={() => setOpen(false)} />}
            </Modal>
        </>
    );
}

function InvoiceForm({ labId, jobs, onDone }: { labId: number; jobs: InvoiceableJob[]; onDone: () => void }) {
    const [data, setData] = useState({ number: '', issued_on: todayIso(), due_on: '', amount: 0, note: '' });
    const [picked, setPicked] = useState<number[]>([]);
    const [perJob, setPerJob] = useState(false);
    const [typed, setTyped] = useState<Record<number, number>>({});
    const [file, setFile] = useState<File | null>(null);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const chosen = jobs.filter((j) => picked.includes(j.id));
    const priced = chosen.reduce((s, j) => s + j.priced, 0);
    const parts = perJob ? chosen.map((j) => typed[j.id] ?? j.priced) : allocate(data.amount, chosen.map((j) => j.priced));
    const partsTotal = parts.reduce((a, b) => a + b, 0);
    const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    const save = async () => {
        setBusy(true);
        setErrors({});
        try {
            const body = { ...data, jobs: chosen.map((j, i) => ({ id: j.id, amount: perJob ? parts[i] : null })) };
            const { id } = await postJson<{ id: number }>(route('labwork.invoices.store', labId), body);
            // The invoice stands once recorded; a file that fails is attached again from its row.
            if (file) await uploadFile(route('labwork.invoices.file', id), file).catch(() => undefined);
            onDone();
            router.reload({ only: ['accounts', 'statement', 'invoices', 'invoiceable', 'overdue'] });
        } catch (e) {
            setErrors(e instanceof JsonError ? e.errors : { number: 'ثبت صورت‌حساب ناموفق بود.' });
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="شمارهٔ صورت‌حساب" error={errors.number}><input className="input" value={data.number} maxLength={60} onChange={(e) => setData({ ...data, number: e.target.value })} /></Field>
                <Field label="مبلغ صورت‌حساب" error={errors.amount}><MoneyInput value={data.amount} onChange={(v) => setData({ ...data, amount: v })} /></Field>
                <Field label="تاریخ صورت‌حساب" error={errors.issued_on}><JalaliDateInput value={data.issued_on} onChange={(v) => setData({ ...data, issued_on: v })} /></Field>
                <Field label="سررسید پرداخت" error={errors.due_on}><JalaliDateInput optional value={data.due_on} onChange={(v) => setData({ ...data, due_on: v })} /></Field>
            </div>
            <Field label="کارهای این صورت‌حساب" error={errors.jobs} hint="کارهای برگشته از این لابراتوار که هنوز در صورت‌حسابی نیامده‌اند.">
                {jobs.length ? (
                    <ul className="grid max-h-72 gap-1 overflow-y-auto rounded-xl border border-line p-2 text-[13px]">
                        {jobs.map((j) => {
                            const at = chosen.findIndex((c) => c.id === j.id);
                            return (
                                <li key={j.id} className="flex flex-wrap items-center gap-2">
                                    <label className="flex min-w-0 flex-1 items-center gap-2">
                                        <input type="checkbox" checked={at >= 0} onChange={() => toggle(j.id)} />
                                        <span className="min-w-0">{j.title} · {j.patient} <span className="text-muted">· برگشت {faDate(j.received_at)} · فهرست {money(j.priced)}</span></span>
                                    </label>
                                    {at >= 0 && (perJob ? (
                                        <span className="w-40"><MoneyInput value={typed[j.id] ?? j.priced} onChange={(v) => setTyped({ ...typed, [j.id]: v })} /></span>
                                    ) : <span className={parts[at] !== j.priced ? 'font-medium' : 'text-muted'}>{money(parts[at])}</span>)}
                                </li>
                            );
                        })}
                    </ul>
                ) : <p className="text-[13px] text-muted">کار برگشته‌ای بی‌صورت‌حساب نیست.</p>}
            </Field>
            {chosen.length > 0 && (
                <div className="grid gap-1 rounded-xl bg-canvas p-3 text-[13px]">
                    <Toggle checked={perJob} onChange={setPerJob} label="مبلغ هر کار را جدا می‌نویسم" />
                    <p>فهرست قیمت {money(priced)} · صورت‌حساب {money(data.amount)} · <span className="font-medium">{differenceText(data.amount - priced)}</span></p>
                    {perJob && partsTotal !== data.amount && <p className="text-bad">جمع مبلغ کارها ({money(partsTotal)}) با مبلغ صورت‌حساب برابر نیست.</p>}
                    {!perJob && <p className="text-muted">مبلغ صورت‌حساب به نسبت فهرست قیمت میان کارها پخش می‌شود.</p>}
                </div>
            )}
            <Field label="یادداشت" error={errors.note}><input className="input" value={data.note} maxLength={300} onChange={(e) => setData({ ...data, note: e.target.value })} /></Field>
            <Field label="عکس یا PDF صورت‌حساب" error={errors.file}><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            <button type="button" className="btn-primary" disabled={busy || !chosen.length || !data.amount || !data.number.trim()} onClick={save}>ثبت صورت‌حساب</button>
        </div>
    );
}
