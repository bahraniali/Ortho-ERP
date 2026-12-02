/**
 * «تکمیل پرونده» (phase 5, decisions/0082): what is missing from the records that this person can
 * fill, counted per rule. A gap goes away by itself once the record is filled anywhere; one that
 * should not be filled is answered «مورد ندارد» (with a reason) or «بعداً» (until a day).
 * The server decides which gaps a person sees; this page only lists them.
 */
import { Link } from '@inertiajs/react';
import { useState } from 'react';
import GapMarkModal, { type Gap } from '@/Components/GapMarkModal';
import { Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort, faNum } from '@/lib/format';

type GapType = Gap['type'];
interface Doctor { staff_id: number; name: string; visits: number; recorded: number; signed: number; late: number; percent: number }
interface Props { gaps: Gap[]; counts: Record<GapType, number>; types: Record<GapType, { label: string; action: string }>; doctors: Doctor[]; doctor_days: number }

/** Each doctor's share of signed visits, weakest first (decisions/0085); a doctor sees only their own line. */
function DoctorCompleteness({ doctors, days }: { doctors: Doctor[]; days: number }) {
    return (
        <Card title={`درصد تکمیل پرونده (${faNum(days)} روز اخیر)`} padded={false}>
            <ul className="divide-y divide-line">
                {doctors.map((d) => (
                    <li key={d.staff_id} className="grid gap-2 px-4 py-3 text-[13px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">{d.name}</span>
                            <span className={d.percent >= 90 ? 'text-ok' : d.percent >= 70 ? 'text-warn' : 'text-bad'}>{faNum(d.percent)}٪ امضاشده</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-canvas"><div className="h-full rounded-full bg-brand-500" style={{ width: `${d.percent}%` }} /></div>
                        <p className="text-muted">{faNum(d.visits)} ویزیت · {faNum(d.recorded)} ثبت‌شده · {faNum(d.signed)} امضاشده{d.late ? ` · ${faNum(d.late)} ثبت با تأخیر` : ''}</p>
                    </li>
                ))}
            </ul>
        </Card>
    );
}

/** Where a gap is filled: the session for a signature, the patient's record for the rest. */
const hrefOf = (g: Gap) => (g.ref.session_id ? route('sessions.show', g.ref.session_id) : g.ref.letter_id ? route('letters.show', g.ref.letter_id) : route('patients.show', g.patient.id));

export default function Completion({ gaps, counts, types, doctors, doctor_days }: Props) {
    const order = Object.keys(types) as GapType[];
    const withGaps = order.filter((t) => counts[t] > 0);
    const [type, setType] = useState<GapType | null>(withGaps[0] ?? null);
    const [marking, setMarking] = useState<Gap | null>(null);
    const shown = gaps.filter((g) => g.type === type);
    return (
        <AppLayout title="تکمیل پرونده">
            <PageHeader title="تکمیل پرونده" subtitle="آنچه در پرونده‌ها مانده و از دست شما برمی‌آید. با ثبت در پرونده، هر مورد خودش از این فهرست می‌رود." />
            {!!doctors.length && <div className="mb-5"><DoctorCompleteness doctors={doctors} days={doctor_days} /></div>}
            {!withGaps.length ? (
                <EmptyState title="همه‌چیز کامل است">موردی برای تکمیل نمانده است.</EmptyState>
            ) : (
                <div className="grid gap-5">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                        {withGaps.map((t) => (
                            <button key={t} type="button" onClick={() => setType(t)} className={`rounded-xl border p-3 text-start transition ${t === type ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface hover:border-line-strong'}`}>
                                <p className="text-[22px] font-semibold">{faNum(counts[t])}</p>
                                <p className="text-[13px] text-muted">{types[t].label}</p>
                            </button>
                        ))}
                    </div>
                    {type && (
                        <Card title={`${faNum(counts[type])} ${types[type].label}`} actions={type === 'visit_unrecorded' ? <Link href={route('completion.visits')} className="btn-primary min-h-9 px-3">ثبت گروهی</Link> : undefined} padded={false}>
                            <ul className="divide-y divide-line">
                                {shown.map((g) => (
                                    <li key={g.key} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                        <div className="min-w-0 flex-1">
                                            <p className="font-medium">{g.patient.name}</p>
                                            <p className="text-muted">{g.day ? `${faDayShort(g.day)} · ` : ''}{g.detail}</p>
                                        </div>
                                        <Link href={hrefOf(g)} className="btn-primary min-h-9 px-3">{types[g.type].action}</Link>
                                        <button type="button" className="btn-ghost min-h-9 px-2" onClick={() => setMarking(g)}>بعداً / مورد ندارد</button>
                                    </li>
                                ))}
                            </ul>
                        </Card>
                    )}
                </div>
            )}
            {marking && <GapMarkModal gap={marking} onClose={() => setMarking(null)} />}
        </AppLayout>
    );
}
