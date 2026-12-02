/**
 * «حساب لابراتوارها» (decisions/0203): what the clinic owes each dental lab (the cost of work that came
 * back, less payments), one lab's statement with its running balance, and recording a payment
 * (`labwork.pay`). Every figure comes from the server's append-only lab ledger. The lab's invoices
 * (decisions/0292): «ثبت صورت‌حساب», each invoice's status, paying against one, and every overdue invoice.
 */
import { Link, router, useForm } from '@inertiajs/react';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, EmptyState, Field, PageHeader } from '@/Components/ui';
import { InvoiceList, OverdueInvoices, RecordInvoice, type InvoiceableJob, type LabInvoice } from '@/Components/labwork/LabInvoices';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, money } from '@/lib/format';
import { ArrowRight } from '@/lib/icons';

interface Account { id: number; name: string; is_active: boolean; costs: number; paid: number; balance: number; last_paid_at: string | null }
interface Row { id: number; kind: string; amount: number; effect: number; note: string | null; occurred_at: string; job_id: number | null; patient: string | null; by: string | null; balance: number; invoice: string | null }

const KIND_LABEL: Record<string, string> = { cost: 'هزینهٔ کار', adjust: 'اصلاح با صورت‌حساب', payment: 'پرداخت', reversal: 'برگشت چک' };

/** + the clinic owes the lab, − the lab holds the clinic's credit. */
const balanceText = (n: number) => (n > 0 ? `بدهی ${money(n)}` : n < 0 ? `بستانکار ${money(-n)}` : 'تسویه');

export default function LabAccounts({ accounts, lab, statement, invoices, invoiceable, overdue }: { accounts: Account[]; lab: number | null; statement: Row[]; invoices: LabInvoice[]; invoiceable: InvoiceableJob[]; overdue: LabInvoice[] }) {
    const open = (id: number | null) => router.get(route('labwork.accounts'), id ? { lab: id } : {}, { preserveScroll: true, preserveState: true });
    const current = accounts.find((a) => a.id === lab) ?? null;
    return (
        <AppLayout title="حساب لابراتوارها">
            <PageHeader title="حساب لابراتوارها" subtitle="هزینهٔ کارهایی که از لابراتوار برگشته، پرداخت‌ها و مانده" actions={<Link href={route('labwork.index')} className="btn-ghost"><ArrowRight size={16} />کار لابراتوار</Link>} />
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
                <div className="grid gap-4 content-start">
                <OverdueInvoices invoices={overdue} onOpen={open} />
                <Card padded={false}>
                    {accounts.length ? (
                        <ul className="divide-y divide-line">
                            {accounts.map((a) => (
                                <li key={a.id}>
                                    <button type="button" onClick={() => open(a.id)} className={`flex w-full items-center gap-3 px-4 py-3 text-start text-[13px] ${a.id === lab ? 'bg-brand-50' : 'hover:bg-canvas'}`}>
                                        <span className="min-w-0 flex-1">
                                            <span className="block font-medium">{a.name} {!a.is_active && <Badge>خاموش</Badge>}</span>
                                            <span className="block text-muted">کارها {money(a.costs)} · پرداخت {money(a.paid)}{a.last_paid_at ? ` · آخرین پرداخت ${faDateTime(a.last_paid_at)}` : ''}</span>
                                        </span>
                                        <span className={`font-semibold ${a.balance > 0 ? 'text-bad' : ''}`}>{balanceText(a.balance)}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : <EmptyState title="لابراتواری تعریف نشده است.">در «تنظیمات ← لابراتوارهای همکار» اضافه کنید.</EmptyState>}
                </Card>
                </div>
                {current ? <Statement account={current} rows={statement} invoices={invoices} invoiceable={invoiceable} /> : accounts.length ? <EmptyState title="یک لابراتوار را انتخاب کنید." /> : null}
            </div>
        </AppLayout>
    );
}

/** One lab's invoices, statement (newest first) and the payment form, which may settle one invoice. */
function Statement({ account, rows, invoices, invoiceable }: { account: Account; rows: Row[]; invoices: LabInvoice[]; invoiceable: InvoiceableJob[] }) {
    const form = useForm({ amount: account.balance > 0 ? account.balance : 0, note: '', invoice_id: '' });
    const unsettled = invoices.filter((i) => i.status !== 'paid');
    const pickInvoice = (id: string) => {
        const inv = unsettled.find((i) => String(i.id) === id);
        form.setData((d) => ({ ...d, invoice_id: id, amount: inv ? inv.remaining : d.amount }));
    };
    const submit = () => form.post(route('labwork.pay', account.id), { preserveScroll: true, onSuccess: () => form.reset('note', 'invoice_id') });
    return (
        <div className="grid gap-4 content-start">
            <Card title="صورت‌حساب‌ها" actions={<RecordInvoice labId={account.id} labName={account.name} jobs={invoiceable} />} padded={false}>
                <InvoiceList invoices={invoices} />
            </Card>
            <Card title={`پرداخت به ${account.name}`}>
                {unsettled.length > 0 && (
                    <Field label="بابت صورت‌حساب" error={form.errors.invoice_id}>
                        <select className="input mb-3" value={form.data.invoice_id} onChange={(e) => pickInvoice(e.target.value)}>
                            <option value="">علی‌الحساب (بدون صورت‌حساب)</option>
                            {unsettled.map((i) => <option key={i.id} value={i.id}>صورت‌حساب {i.number} · مانده {money(i.remaining)}</option>)}
                        </select>
                    </Field>
                )}
                <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end">
                    <Field label="مبلغ" error={form.errors.amount}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                    <Field label="شرح" error={form.errors.note}><input className="input" value={form.data.note} maxLength={300} onChange={(e) => form.setData('note', e.target.value)} placeholder="مثلاً کارت‌به‌کارت، شمارهٔ پیگیری" /></Field>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.amount} onClick={submit}>ثبت پرداخت</button>
                </div>
            </Card>
            <Card title="گردش حساب" padded={false}>
                {rows.length ? (
                    <ul className="divide-y divide-line">
                        {rows.map((r) => (
                            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                <span className="min-w-0 flex-1">
                                    <span className="block font-medium">
                                        {KIND_LABEL[r.kind] ?? r.kind}
                                        {r.kind === 'payment' && r.invoice ? ` · صورت‌حساب ${r.invoice}` : ''}
                                        {r.job_id ? <> · <Link href={route('labwork.show', r.job_id)} className="hover:text-brand-700">{r.note ?? 'کار'}</Link></> : r.note ? ` · ${r.note}` : ''}
                                    </span>
                                    <span className="block text-muted">{faDateTime(r.occurred_at)}{r.patient ? ` · ${r.patient}` : ''}{r.by ? ` · ${r.by}` : ''}</span>
                                </span>
                                <span className={`font-semibold ${r.effect > 0 ? 'text-bad' : 'text-ok'}`}>{r.effect > 0 ? '+' : '−'}{money(r.amount)}</span>
                                <span className="w-32 text-end text-muted">{balanceText(r.balance)}</span>
                            </li>
                        ))}
                    </ul>
                ) : <EmptyState title="هنوز گردشی نیست." />}
            </Card>
        </div>
    );
}
