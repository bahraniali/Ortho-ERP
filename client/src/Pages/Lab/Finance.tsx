/**
 * «مالی لابراتوار» (decisions/0021): the doctor's ORTHO Lab invoices with what is left on each,
 * their payments and unused credit, read live from the lab. Paying goes to the lab's gateway and
 * comes back here; a card transfer is reported with its receipt (decisions/0034).
 */
import { useState } from 'react';
import { CardPayModal } from '@/Components/LabDesk';
import { Card, EmptyState, PageHeader, StatusDot } from '@/Components/ui';
import { InvoiceRow, type LabInvoice } from '@/Components/LabWork';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, toman } from '@/lib/format';

interface Payment { id: number; amount_rials: number; method: string; status: string; reference: string | null; created_at: string | null }
const PAYMENT_STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'idle' }> = { confirmed: { label: 'تأییدشده', tone: 'ok' }, pending: { label: 'در انتظار', tone: 'warn' }, failed: { label: 'ناموفق', tone: 'bad' }, rejected: { label: 'ردشده', tone: 'bad' } };
const METHOD: Record<string, string> = { zarinpal: 'درگاه اینترنتی', card: 'کارت‌به‌کارت', manual: 'ثبت لابراتوار', credit: 'اعتبار' };

export default function LabFinance({ finance, card }: { finance: { invoices: LabInvoice[]; payments: Payment[]; credit_rials: number | null }; card: { number?: string | null; holder?: string | null; bank?: string | null } | null }) {
    const [cardFor, setCardFor] = useState<LabInvoice | null>(null);
    const due = finance.invoices.reduce((s, i) => s + i.due_rials, 0);
    return (
        <AppLayout title="مالی لابراتوار">
            <PageHeader title="مالی لابراتوار" subtitle={due > 0 ? `مانده قابل پرداخت: ${toman(due)}` : 'همهٔ صورت‌حساب‌های لابراتوار تسویه است.'} />
            <div className="grid gap-5">
                {!!finance.credit_rials && finance.credit_rials > 0 && <Card><p className="text-[13px]">اعتبار استفاده‌نشده نزد لابراتوار: <span className="font-semibold">{toman(finance.credit_rials)}</span></p></Card>}
                <Card title="صورت‌حساب‌ها" padded={false}>
                    {finance.invoices.length ? <ul className="divide-y divide-line">{finance.invoices.map((i) => <InvoiceRow key={i.id} i={i} canPay onCard={setCardFor} />)}</ul> : <EmptyState title="صورت‌حسابی از لابراتوار ندارید." />}
                </Card>
                <Card title="پرداخت‌ها" padded={false}>
                    {finance.payments.length ? (
                        <ul className="divide-y divide-line">
                            {finance.payments.map((p) => (
                                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[13px]">
                                    <span>{toman(p.amount_rials)} <span className="text-muted">· {METHOD[p.method] ?? p.method}{p.created_at && ` · ${faDate(p.created_at)}`}</span></span>
                                    <StatusDot tone={PAYMENT_STATUS[p.status]?.tone ?? 'idle'}>{PAYMENT_STATUS[p.status]?.label ?? p.status}</StatusDot>
                                </li>
                            ))}
                        </ul>
                    ) : <EmptyState title="هنوز پرداختی ثبت نشده است." />}
                </Card>
            </div>
            {cardFor && <CardPayModal invoiceId={cardFor.id} due={cardFor.due_rials} card={card} onClose={() => setCardFor(null)} />}
        </AppLayout>
    );
}
