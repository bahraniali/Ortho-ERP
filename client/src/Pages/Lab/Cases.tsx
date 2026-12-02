/**
 * «لابراتوار» (decisions/0034): every ORTHO Lab case of the doctor, as the lab's old doctor panel
 * listed them: what waits for the doctor, drafts, cases in progress and finished ones. Read live
 * from the lab; a clinic with several clinicians picks whose cases it works on.
 */
import { Link, router } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faNum } from '@/lib/format';
import { ClipboardList, Flask, Message, Receipt, Settings2 } from '@/lib/icons';

export interface DeskCase { id: number; code: string | null; status: string; step: string | null; patient_name: string | null; service: string | null; clinic_patient_id: number | null; waiting_doctor: boolean; unread: boolean; submitted_at: string | null; updated_at: string | null }

export const CASE_STATUS: Record<string, string> = { draft: 'پیش‌نویس', active: 'در جریان', on_hold: 'متوقف', completed: 'تمام‌شده', cancelled: 'لغو شده' };

function Row({ c }: { c: DeskCase }) {
    return (
        <li>
            <Link href={route('lab.cases.show', c.id)} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[13px] hover:bg-canvas">
                <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                        {c.code && <span className="ltr font-mono font-medium">{c.code}</span>}
                        <span className="font-medium">{c.patient_name ?? 'بیمار'}</span>
                        {c.unread && <Badge tone="brand"><Message size={12} />پیام تازه</Badge>}
                        {c.waiting_doctor && <Badge tone="warn">منتظر شما</Badge>}
                    </span>
                    <span className="mt-0.5 block text-muted">{[c.service, c.step].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="text-[12px] text-faint">{CASE_STATUS[c.status] ?? c.status} · {faDate(c.updated_at)}</span>
            </Link>
        </li>
    );
}

function Section({ title, rows, empty }: { title: string; rows: DeskCase[]; empty?: string }) {
    if (!rows.length && !empty) return null;
    return (
        <Card padded={false} title={<span className="flex items-center gap-2">{title} <span className="text-[12px] font-normal text-faint">{faNum(rows.length)} پرونده</span></span>}>
            {rows.length ? <ul className="divide-y divide-line">{rows.map((c) => <Row key={c.id} c={c} />)}</ul> : <EmptyState title={empty!} />}
        </Card>
    );
}

export default function LabCases({ cases, doctors, doctor }: { cases: DeskCase[]; doctors: Array<{ id: number; name: string }>; doctor: number }) {
    const turn = cases.filter((c) => c.waiting_doctor || c.unread);
    const rest = cases.filter((c) => !turn.includes(c));
    return (
        <AppLayout title="لابراتوار">
            <PageHeader
                title="پرونده‌های لابراتوار"
                subtitle="پرونده‌های شما در ORTHO Lab: طرح درمان، گفتگو با لابراتوار، مدارک، تولید و ارسال. سفارش تازه از پرونده بیمار داده می‌شود."
                actions={
                    <div className="flex flex-wrap gap-2">
                        <Link href={route('lab.account')} className="btn-secondary"><Settings2 size={18} />حساب لابراتوار</Link>
                        <Link href={route('lab.finance')} className="btn-secondary"><Receipt size={18} />مالی</Link>
                        <Link href={route('lab.orders')} className="btn-ghost"><ClipboardList size={18} />سفارش‌های مطب</Link>
                    </div>
                }
            />
            {doctors.length > 1 && (
                <div className="mb-4 flex flex-wrap items-center gap-2 text-[13px]" role="group" aria-label="پزشک">
                    <span className="text-muted">پرونده‌های</span>
                    {doctors.map((d) => (
                        <button key={d.id} type="button" aria-pressed={d.id === doctor} onClick={() => router.post(route('lab.doctor'), { doctor: d.id })}
                            className={`min-h-9 rounded-full border px-3 transition-colors ${d.id === doctor ? 'border-brand-300 bg-brand-50 font-medium text-brand-700' : 'border-line text-muted hover:bg-canvas'}`}>
                            {d.name}
                        </button>
                    ))}
                </div>
            )}
            {cases.length ? (
                <div className="grid gap-5">
                    <Section title="منتظر شما" rows={turn} />
                    <Section title="پیش‌نویس‌ها" rows={rest.filter((c) => c.status === 'draft')} />
                    <Section title="در جریان" rows={rest.filter((c) => c.status === 'active' || c.status === 'on_hold')} />
                    <Section title="بسته‌شده‌ها" rows={rest.filter((c) => c.status === 'completed' || c.status === 'cancelled')} />
                </div>
            ) : (
                <Card>
                    <EmptyState title="هنوز پرونده‌ای در لابراتوار ندارید.">
                        <span className="inline-flex items-center gap-1"><Flask size={14} />از پرونده بیمار، در کارت «سفارش لابراتوار»، اولین سفارش را بدهید.</span>
                    </EmptyState>
                </Card>
            )}
        </AppLayout>
    );
}
