/** The patient app's emergency reports: open reports first, with the photo, and the clinic's handling of each. */
import { Link, router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime } from '@/lib/format';
import { AlertTriangle, Calendar, Check, Eye, Photo, XCircle } from '@/lib/icons';
import { useLive } from '@/lib/live';

interface Incident {
    id: number;
    account_id: number;
    patient_name: string;
    clinic_patient_id: number | null;
    kind: string;
    kind_label: string;
    severity: 'low' | 'urgent';
    note: string | null;
    has_photo: boolean;
    created_at: string;
    status: 'open' | 'seen' | 'scheduled';
}

const STATUS: Record<string, { label: string; tone: 'bad' | 'warn' | 'brand' | 'ok' }> = {
    open: { label: 'جدید', tone: 'bad' },
    seen: { label: 'دیده شد', tone: 'warn' },
    scheduled: { label: 'نوبت داده شد', tone: 'brand' },
};

/** What patients reported from the app as an emergency, urgent first; the desk moves each one along. */
export default function Incidents({ incidents }: { incidents: Incident[]; kinds: Record<string, string> }) {
    const [photo, setPhoto] = useState<Incident | null>(null);
    const [busy, setBusy] = useState<number | null>(null);
    useLive(
        (e) => {
            if (e.type === 'incident') router.reload({ only: ['incidents'] });
        },
        [],
    );
    const set = (i: Incident, status: 'seen' | 'scheduled' | 'closed') => {
        setBusy(i.id);
        router.put(route('app.incidents.update', i.id), { status }, { preserveScroll: true, onFinish: () => setBusy(null) });
    };
    const urgent = incidents.filter((i) => i.severity === 'urgent').length;
    return (
        <AppLayout title="موارد اورژانسی">
            <PageHeader title="موارد اورژانسی" subtitle={incidents.length ? `${incidents.length} مورد باز${urgent ? ` · ${urgent} فوری` : ''}` : 'گزارش‌های فوری بیماران از اپلیکیشن'} />
            <Card padded={false}>
                {incidents.length ? (
                    <ul className="divide-y divide-line">
                        {incidents.map((i) => (
                            <li key={i.id} className={`flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:px-5 ${i.severity === 'urgent' ? 'border-r-4 border-r-bad' : ''}`}>
                                <span className={`mt-0.5 hidden h-10 w-10 shrink-0 items-center justify-center rounded-full sm:flex ${i.severity === 'urgent' ? 'bg-peach text-peach-ink' : 'bg-sun text-sun-ink'}`}><AlertTriangle size={20} /></span>
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2">
                                        <span className="font-semibold">{i.kind_label}</span>
                                        {i.severity === 'urgent' && <Badge tone="bad">فوری</Badge>}
                                        <Badge tone={STATUS[i.status]?.tone ?? 'gray'}>{STATUS[i.status]?.label ?? i.status}</Badge>
                                    </p>
                                    <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                                        {i.clinic_patient_id ? <Link href={route('patients.show', i.clinic_patient_id)} className="font-medium text-ink hover:text-brand-700">{i.patient_name}</Link> : <span className="font-medium text-ink">{i.patient_name}</span>}
                                        <span>{faDateTime(i.created_at)}</span>
                                        <Link href={route('app.inbox', { account: i.account_id })} className="hover:text-brand-700">پیام به بیمار</Link>
                                    </p>
                                    {i.note && <p className="mt-2 rounded-xl bg-canvas px-3 py-2 text-[14px] leading-6">{i.note}</p>}
                                    {i.has_photo && (
                                        <button type="button" className="mt-2 flex items-center gap-1 text-[13px] text-brand-700 hover:underline" onClick={() => setPhoto(i)}>
                                            <Photo size={16} />عکس بیمار
                                        </button>
                                    )}
                                </div>
                                <div className="flex flex-wrap gap-2 sm:flex-col sm:items-stretch">
                                    {i.status === 'open' && <button type="button" className="btn-secondary text-[13px]" disabled={busy === i.id} onClick={() => set(i, 'seen')}><Eye size={16} />دیده شد</button>}
                                    {i.status !== 'scheduled' && (
                                        i.clinic_patient_id ? (
                                            <Link href={route('patients.show', i.clinic_patient_id)} className="btn-secondary text-[13px]" onClick={() => set(i, 'scheduled')}><Calendar size={16} />نوبت داده شد</Link>
                                        ) : (
                                            <button type="button" className="btn-secondary text-[13px]" disabled={busy === i.id} onClick={() => set(i, 'scheduled')}><Calendar size={16} />نوبت داده شد</button>
                                        )
                                    )}
                                    <button type="button" className="btn-primary text-[13px]" disabled={busy === i.id} onClick={() => set(i, 'closed')}><Check size={16} />بسته شد</button>
                                </div>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <EmptyState title="مورد بازی نیست.">وقتی بیماری از اپلیکیشن مشکلی را گزارش کند، همین‌جا با صدا و نشان قرمز خبر می‌دهیم.</EmptyState>
                )}
            </Card>
            <Modal open={!!photo} onClose={() => setPhoto(null)} title={photo ? `${photo.kind_label} · ${photo.patient_name}` : ''}>
                {photo && (
                    <div className="grid gap-3">
                        <img src={route('app.incidents.photo', photo.id)} alt="عکس فرستاده‌شده‌ی بیمار" className="max-h-[70vh] w-full rounded-xl object-contain bg-canvas" />
                        <div className="flex justify-end"><button type="button" className="btn-secondary" onClick={() => setPhoto(null)}><XCircle size={16} />بستن</button></div>
                    </div>
                )}
            </Modal>
        </AppLayout>
    );
}
