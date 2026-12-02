/** Every aligner order of the clinic at ORTHO Lab, with its production state, filtered by status. */
import { Link, router, usePage } from '@inertiajs/react';
import { OrderActions, OrderSummary } from '@/Components/LabOrders';
import { Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faNum, toman } from '@/lib/format';
import { ClipboardText, Flask, Users } from '@/lib/icons';
import type { LabOrderRow, SharedProps } from '@/types';

type Row = LabOrderRow & { patient: { id: number; name: string; mobile: string | null } };
interface Awaiting { proposal_id: number; case_id: number; code: string | null; clinic_patient_id: number | null; patient_name: string; price_rials: number | null; published_at: string | null }

/** The lab orders page. */
export default function LabOrders({ orders, status, statuses, awaiting = [] }: { orders: Row[]; status: string; statuses: Record<string, string>; awaiting?: Awaiting[] }) {
    const { auth } = usePage<SharedProps>().props;
    const canOrder = !!auth!.clinic?.isClinician || auth!.clinic?.role === 'owner';
    const filter = (s: string) => router.get(route('lab.orders'), s ? { status: s } : {}, { preserveState: true, preserveScroll: true, replace: true });
    const chip = (value: string, label: string) => (
        <button key={value} type="button" onClick={() => filter(value)} aria-pressed={status === value}
            className={`min-h-9 rounded-full border px-3 text-[13px] transition-colors ${status === value ? 'border-brand-300 bg-brand-50 font-medium text-brand-700' : 'border-line text-muted hover:bg-canvas'}`}>
            {label}
        </button>
    );
    return (
        <AppLayout title="لابراتوار">
            <PageHeader title="سفارش‌های لابراتوار" subtitle="سفارش‌های این مطب در ORTHO Lab، طرح‌های درمان و وضعیت تولید آن‌ها. سفارش جدید از پرونده بیمار داده می‌شود."
                actions={<div className="flex flex-wrap gap-2"><Link href={route('lab.cases')} className="btn-secondary"><Flask size={18} />پرونده‌های لابراتوار</Link><Link href={route('patients.index')} className="btn-ghost"><Users size={18} />پرونده بیماران</Link></div>} />
            {awaiting.length > 0 && (
                <Card className="mb-4" padded={false} title={<span className="flex items-center gap-2"><ClipboardText size={16} />طرح‌های منتظر تأیید شما <span className="text-[12px] font-normal text-faint">{faNum(awaiting.length)} طرح</span></span>}>
                    <ul className="divide-y divide-line">
                        {awaiting.map((a) => (
                            <li key={a.proposal_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[13px]">
                                <span>
                                    {a.code && <span className="ltr font-mono font-medium">{a.code}</span>} {a.patient_name}
                                    <span className="text-muted"> · {toman(a.price_rials)}{a.published_at && ` · ${faDate(a.published_at)}`}</span>
                                </span>
                                {a.clinic_patient_id && <Link href={route('patients.show', a.clinic_patient_id)} className="btn-secondary text-[13px]">بررسی طرح</Link>}
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
            <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="فیلتر وضعیت">
                {chip('', 'همه')}
                {Object.entries(statuses).map(([k, v]) => chip(k, v))}
            </div>
            <Card padded={false} title={<span className="flex items-center gap-2"><Flask size={16} />{status ? statuses[status] ?? status : 'همه سفارش‌ها'} <span className="text-[12px] font-normal text-faint">{faNum(orders.length)} سفارش</span></span>}>
                {orders.length ? (
                    <ul className="divide-y divide-line">
                        {orders.map((o) => (
                            <li key={o.id} className="grid gap-2 px-4 py-3 sm:flex sm:items-center sm:justify-between">
                                <OrderSummary o={o} withPatient />
                                <div className="flex items-center gap-3">
                                    <span className="text-[12px] text-faint">ثبت {faDate(o.created_at)}</span>
                                    <OrderActions o={o} canOrder={canOrder} />
                                </div>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <EmptyState title={status ? 'سفارشی با این وضعیت نیست.' : 'هنوز سفارشی به لابراتوار داده نشده است.'}>
                        از پرونده بیمار، در کارت «سفارش لابراتوار»، پرونده و مدارک او را یک‌جا به ORTHO Lab بفرستید.
                    </EmptyState>
                )}
            </Card>
        </AppLayout>
    );
}
