/**
 * The consultation's trail on the person's record, on the lead page (decisions/0235): its visits, the open
 * steps of the consultation treatment (worked here with the same step cards as the record: OPG before the
 * visit, the advance after it), and its documents, offers and payments since it was opened. The record's
 * own sections stay one tap away («پروندهٔ بیمار»). Loaded lazily (Components/rare): only leads with a
 * record have a trail.
 */
import { Link } from '@inertiajs/react';
import { useState } from 'react';
import BookingModal, { type BookingType } from '@/Components/BookingModal';
import StageCard, { type OpenStage } from '@/Components/StageCard';
import { Card, StatusDot } from '@/Components/ui';
import { STATUS_TONE } from '@/lib/appointments';
import { faDate, faDayShort, faTime, money } from '@/lib/format';

/** What the server's domain/crm/consultationFile.ts sends. */
export interface ConsultationFile {
    visits: Array<{ id: number; day: string; start: string; status: string; status_label: string; type: string; clinician: string | null }>;
    work: { treatment_id: number; service: string; open: OpenStage[]; booked: number[] } | null;
    documents: Array<{ id: number; title: string | null; kind_label: string; taken_on: string | null; created_at: string }>;
    offers: Array<{ id: number; service: string; status_label: string; valid_until: string; total: number }>;
    payments: Array<{ id: number; amount: number; method_label: string; status_label: string; at: string }> | null;
    types: Array<BookingType & { code: string }>;
}

export default function ConsultationTrail({ file, patient, canBook }: { file: ConsultationFile; patient: { id: number; name: string }; canBook: boolean }) {
    const [booking, setBooking] = useState<OpenStage | null>(null);
    const record = (tab: string) => route('patients.show', { patient: patient.id, file: 1, ...(tab === 'summary' ? {} : { tab }) });
    return (
        <>
            {file.work && file.work.open.length > 0 && (
                <Card title={`مراحل ${file.work.service}`} className="lg:col-span-3">
                    <div className="grid gap-3 md:grid-cols-2">
                        {file.work.open.map((s) => <StageCard key={s.id} stage={s} booked={file.work!.booked.includes(s.id)} onBook={canBook ? () => setBooking(s) : undefined} />)}
                    </div>
                </Card>
            )}
            <Card title="نوبت‌های مشاوره" padded={false}>
                {file.visits.length ? (
                    <ul className="divide-y divide-line">
                        {file.visits.map((v) => (
                            <li key={v.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[13px]">
                                <span>
                                    <Link href={route('calendar', { day: v.day })} className="font-medium hover:text-brand-700">{faDayShort(v.day)} · {faTime(v.start)}</Link>
                                    <span className="block text-[12px] text-muted">{v.type}{v.clinician && ` · ${v.clinician}`}</span>
                                </span>
                                <StatusDot tone={STATUS_TONE[v.status]}>{v.status_label}</StatusDot>
                            </li>
                        ))}
                    </ul>
                ) : <p className="px-5 py-4 text-[13px] text-muted">هنوز نوبت مشاوره‌ای گرفته نشده است.</p>}
            </Card>
            <Card title="مدارک" actions={<Link href={record('documents')} className="text-[13px] text-brand-700">همهٔ مدارک</Link>} padded={false}>
                {file.documents.length ? (
                    <ul className="divide-y divide-line">
                        {file.documents.map((d) => <li key={d.id} className="px-4 py-2.5 text-[13px]"><span className="font-medium">{d.title ?? d.kind_label}</span><span className="block text-[12px] text-muted">{d.kind_label} · {faDate(d.taken_on ?? d.created_at)}</span></li>)}
                    </ul>
                ) : <p className="px-5 py-4 text-[13px] text-muted">از زمان این مشاوره مدرکی ثبت نشده است.</p>}
            </Card>
            {(file.offers.length > 0 || (file.payments && file.payments.length > 0)) && (
                <Card title="پیشنهاد و پرداخت" actions={<Link href={record('summary')} className="text-[13px] text-brand-700">پرونده</Link>} padded={false}>
                    <ul className="divide-y divide-line text-[13px]">
                        {file.offers.map((o) => <li key={`o${o.id}`} className="flex justify-between gap-2 px-4 py-2.5"><span><span className="font-medium">پیشنهاد {o.service}</span><span className="block text-[12px] text-muted">{o.status_label} · تا {faDate(o.valid_until)}</span></span><span>{money(o.total)}</span></li>)}
                        {file.payments?.map((p) => <li key={`p${p.id}`} className="flex justify-between gap-2 px-4 py-2.5"><span><span className="font-medium">پرداخت {p.method_label}</span><span className="block text-[12px] text-muted">{p.status_label} · {faDate(p.at)}</span></span><span>{money(p.amount)}</span></li>)}
                    </ul>
                </Card>
            )}
            {booking && (
                <BookingModal open onClose={() => setBooking(null)} types={file.types} patient={patient}
                    stage={{ id: booking.id, label: booking.label, type_id: file.types.find((t) => t.code === booking.appointment_type)?.id ?? null, window: booking.window }} />
            )}
        </>
    );
}
