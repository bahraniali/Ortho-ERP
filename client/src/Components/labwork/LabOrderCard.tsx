/**
 * «دستور پزشک» on a lab job's page (decisions/0291, owner's decision 2026-11-09): the order generated from the
 * treatment's lab work, prefilled from the start answers and the visit's session form. Until a doctor signs it
 * anyone on the job may fill it in and the job cannot be sent; once signed it is fixed, kept in the patient's
 * «مدارک», and goes to the lab like a letter: printed in the letterhead with the doctor's stamp, or by a link
 * the lab opens without an account. Beside it: sent, seen by the lab, back.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import ActionFields from '@/Components/clinical/ActionFields';
import type { DetailValue } from '@/Components/clinical/types';
import { Badge, Card } from '@/Components/ui';
import { faDateTime } from '@/lib/format';
import { Copy, Printer, Send } from '@/lib/icons';
import type { LabJob, LabJobOrder } from './types';

/** Inputs: the job, its order, the jaws' names and whether this user is a doctor who may sign. */
export default function LabOrderCard({ job, order, jaws, canSign }: { job: LabJob; order: LabJobOrder; jaws: Record<string, string>; canSign: boolean }) {
    return (
        <Card title="دستور پزشک" actions={order.status === 'signed' ? <Badge tone="ok">امضا شده</Badge> : <Badge tone="warn">در انتظار امضای پزشک</Badge>}>
            {order.status === 'signed' ? <Signed job={job} order={order} /> : <Draft job={job} order={order} jaws={jaws} canSign={canSign} />}
        </Card>
    );
}

function Draft({ job, order, jaws, canSign }: { job: LabJob; order: LabJobOrder; jaws: Record<string, string>; canSign: boolean }) {
    const form = useForm<{ values: Record<string, DetailValue> }>({ values: order.values });
    const action = { code: 'lab_order', label: 'دستور لابراتوار', enabled: true, fields: order.fields };
    const errors = form.errors as Record<string, string>;
    return (
        <div className="grid gap-4">
            <p className="text-[13px] text-muted">از جواب‌های شروع درمان و فرم ویزیت پر شده است. ببینید، کامل کنید و امضا کنید؛ کار پیش از امضای پزشک فرستاده نمی‌شود.</p>
            {order.fields.length > 0 && <ActionFields action={action} values={form.data.values} errors={errors} jaws={jaws} onChange={(k, v) => form.setData('values', { ...form.data.values, [k]: v })} />}
            {errors.order && <p className="text-[13px] text-bad">{errors.order}</p>}
            <div className="flex flex-wrap gap-2">
                {canSign && <button type="button" className="btn-primary min-h-11" disabled={form.processing} onClick={() => form.post(route('labwork.order.sign', job.id), { preserveScroll: true })}>امضا و ثبت دستور</button>}
                {order.fields.length > 0 && <button type="button" className="btn-secondary min-h-11" disabled={form.processing} onClick={() => form.put(route('labwork.order.update', job.id), { preserveScroll: true })}>ذخیره بدون امضا</button>}
                <a href={route('labwork.slip', job.id)} target="_blank" rel="noreferrer" className="btn-ghost min-h-11"><Printer size={16} />پیش‌نمایش</a>
            </div>
            {!canSign && <p className="text-[13px] text-muted">امضا با پزشک است؛ پزشک همین صفحه را باز می‌کند و امضا می‌کند.</p>}
        </div>
    );
}

function Signed({ job, order }: { job: LabJob; order: LabJobOrder }) {
    const [copied, setCopied] = useState(false);
    const share = async () => {
        if (!order.link) return;
        // On a phone the share sheet hands the link to WhatsApp, Bale or SMS; elsewhere it is copied.
        if (navigator.share) await navigator.share({ title: `سفارش لابراتوار ${job.title}`, url: order.link }).catch(() => undefined);
        else await navigator.clipboard?.writeText(order.link).then(() => setCopied(true)).catch(() => undefined);
    };
    const states: Array<[string, string | null]> = [['ارسال شد', job.sent_at], ['لابراتوار دید', order.seen_at], ['برگشت', job.received_at]];
    return (
        <div className="grid gap-3 text-[13px]">
            {order.lines.length > 0 && (
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                    {order.lines.map(([k, v]) => <div key={k}><dt className="text-faint">{k}</dt><dd className="font-medium whitespace-pre-line">{v}</dd></div>)}
                </dl>
            )}
            {order.signed && <p className="text-muted">امضای {order.signed.doctor} · {faDateTime(order.signed.at)}؛ نسخهٔ ثابت در «مدارک» بیمار است.</p>}
            <ul className="flex flex-wrap gap-2">
                {states.map(([label, at]) => <li key={label}><Badge tone={at ? 'ok' : 'gray'}>{label}{at ? ` · ${faDateTime(at)}` : ''}</Badge></li>)}
            </ul>
            <div className="flex flex-wrap gap-2">
                <a href={route('labwork.slip', job.id)} target="_blank" rel="noreferrer" className="btn-secondary min-h-11"><Printer size={16} />چاپ با سربرگ</a>
                {order.link && <button type="button" className="btn-secondary min-h-11" onClick={share}><Copy size={16} />{copied ? 'پیوند کپی شد' : 'پیوند امن برای لابراتوار'}</button>}
                {order.link && job.lab.phone && <button type="button" className="btn-ghost min-h-11" onClick={() => router.post(route('labwork.order.sms', job.id), {}, { preserveScroll: true })}><Send size={16} />پیامک به لابراتوار</button>}
            </div>
            <p className="text-muted">لابراتوار پیوند را بدون حساب باز می‌کند؛ اولین باز شدن «لابراتوار دید» را ثبت می‌کند.</p>
        </div>
    );
}
