/**
 * One enquiry (decisions/0023): details, the follow-up log, moving it along its path and turning it
 * into a patient (a new record, or linking a patient of this clinic with the same mobile), and its
 * phone calls, placed from the app or reported by Telefonchy (decisions/0141, Components/rare/LeadCallsCard). «درمان در آینده» and
 * «انصراف» close it with a reason from the clinic's list (decisions/0232); a deferred lead comes back
 * to follow-up on its return day. «نوبت مشاوره» books the consultation visit from here (decisions/0234):
 * a lead without a record gets its light record first, since a visit needs one, and the page comes back
 * with the booking open. It is the consultation's home (decisions/0235): a consultee's record opens here, and
 * the consultation's visits, steps, documents, offers and payments show below. Calls, notes and messages are recorded
 * on «پیگیری‌ها» (Components/rare/LeadFollowCard, decisions/0302), one way each. The moment the person says yes is
 * worked here too (decisions/0299): «شروع درمان» opens the same dialog as the record, and «پروندهٔ درمان» the file
 * where every proposal is now written, orthodontics included (decisions/0307; offers made before it stay listed
 * read-only); the new treatment then opens in the file with its «قدم بعدی».
 */
import { Link, router, usePage } from '@inertiajs/react';
import { lazy, Suspense, useEffect, useState } from 'react';
import BookingModal, { type BookingType } from '@/Components/BookingModal';
import CallButton from '@/Components/CallButton';
import { Badge, Card, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faDay } from '@/lib/format';
import { ArrowRight, CalendarPlus, ListCheck, Pencil, Play, UserPlus } from '@/lib/icons';
import type { SharedProps } from '@/types';
import type { Outcome, Reason } from '@/Components/rare/LeadOutcomeModal';
import type { Call } from '@/Components/rare/LeadCallsCard';
import type { ConsultationFile } from '@/Components/rare/ConsultationTrail';
import type { LeadNote as Note, Messaging } from '@/Components/rare/LeadFollowCard';
import type { Offer } from '@/Components/rare/OffersCard';
import type { FileGaps, StartableService } from '@/Components/rare/StartTreatment';
import type { KindGroup } from '@/Components/PatientDocuments';
import type { DocumentRow } from '@/types';
import { STATUS_TONES, type Lead, type LeadStatus } from './Index';

// Editing, closing a lead and giving it a record happen on few visits, so their forms load with the rarely used file (decisions/0106).
const LeadOutcomeModal = lazy(() => import('@/Components/rare/LeadOutcomeModal'));
const LeadConvertModal = lazy(() => import('@/Components/rare/LeadConvertModal'));
const LeadForm = lazy(() => import('@/Components/rare/LeadForm'));
// Only leads the clinic phoned through Telefonchy have calls (decisions/0141).
const LeadCallsCard = lazy(() => import('@/Components/rare/LeadCallsCard'));
// The consultation's trail on the record (decisions/0235), only for a lead with a record.
const ConsultationTrail = lazy(() => import('@/Components/rare/ConsultationTrail'));
const LeadFollowCard = lazy(() => import('@/Components/rare/LeadFollowCard'));
// «شروع درمان» on the consultation's page (decisions/0299): the record's own dialog; offers made before decisions/0307.
const StartTreatment = lazy(() => import('@/Components/rare/StartTreatment'));
const OffersCard = lazy(() => import('@/Components/rare/OffersCard'));

/** What «شروع درمان» needs here (controllers/leads.ts `startData`); null without a record or the right. */
interface StartData {
    patient_id: number;
    services: StartableService[];
    offers: Offer[];
    clinicians: Array<{ id: number; name: string }>;
    documents: DocumentRow[];
    kinds: KindGroup[];
    file_gaps: FileGaps | null;
    open_bundle: string | null;
    has_app: boolean;
    can: { start: boolean; offer: boolean };
}

type Props = {
    lead: Lead & { outcome_label: string | null; outcome_note: string | null; created_at: string };
    notes: Note[];
    calls: Call[];
    matching_patients: Array<{ id: number; name: string; mobile: string | null }>;
    staff: Array<{ id: number; name: string }>;
    sources: Record<string, string>;
    offered_sources: string[];
    campaigns: Array<{ id: number; name: string; source: string }>;
    messaging: Messaging;
    statuses: Record<LeadStatus, string>;
    reasons: Record<Outcome, Reason[]>;
    treatments: Array<{ id: number; name: string }>;
    /** The visit types a consultation is booked with. */
    consult_types: BookingType[];
    /** The upcoming consultation visit booked for this lead. */
    consult_visit: { id: number; starts_at: string } | null;
    /** Its visits, steps, documents, offers and payments on the record; null without a record. */
    consultation_file: ConsultationFile | null;
    start: StartData | null;
};

const OPEN_STEPS: LeadStatus[] = ['new', 'contacted', 'booked', 'consulted'];

export default function LeadShow({ lead, notes, calls, matching_patients, staff, sources, offered_sources, campaigns, messaging, statuses, reasons, treatments, consult_types, consult_visit, consultation_file, start = null }: Props) {
    const { auth, modules } = usePage<SharedProps>().props;
    const [starting, setStarting] = useState<{ serviceId: number | null; offerId: number | null } | null>(null);
    const canManage = auth!.permissions.includes('patients.manage');
    const [editing, setEditing] = useState(false);
    const [closing, setClosing] = useState<Outcome | null>(null);
    const [converting, setConverting] = useState(false);
    // `?book=1`: back from «تشکیل پرونده» for a booking, or sent here by the board or a call's «نوبت گرفت» (decisions/0303).
    const [askedToBook] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('book') === '1');
    const [booking, setBooking] = useState(() => askedToBook && !!lead.patient_id);
    const canBook = auth!.permissions.includes('appointments.manage') && consult_types.length > 0;
    // A second click on «نوبت» before the page reloads makes no second record (decisions/0261).
    const [convertKey] = useState(() => crypto.randomUUID());
    const book = () => (lead.patient_id ? setBooking(true) : router.post(route('leads.convert', lead.id), { book: true, request_key: convertKey }));
    // Drop `?book=1` from the address, so going back to this page later does not open the booking again; a lead
    // without a record gets one first, as «نوبت مشاوره» does.
    useEffect(() => {
        if (!askedToBook) return;
        window.history.replaceState(window.history.state, '', route('leads.show', lead.id));
        if (!lead.patient_id && canBook && !consult_visit) book();
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const openOutcome = (o: Outcome) => setClosing(o);
    const closed = lead.status === 'won' || lead.status === 'lost';
    const setStatus = (status: LeadStatus) => router.post(route('leads.status', lead.id), { status }, { preserveScroll: true });
    return (
        <AppLayout title={lead.name}>
            <PageHeader
                title={<span className="flex flex-wrap items-center gap-2">{lead.name}<Badge tone={STATUS_TONES[lead.status]}>{statuses[lead.status]}</Badge></span>}
                subtitle={<Link href={route('leads.index')} className="inline-flex items-center gap-1 text-muted hover:text-brand-700"><ArrowRight size={14} />همهٔ متقاضیان</Link>}
                actions={canManage && !closed && (
                    <>
                        <button type="button" className="btn-secondary" onClick={() => setEditing(true)}><Pencil size={16} />ویرایش</button>
                        {!lead.patient_id && <button type="button" className={canBook && !consult_visit ? 'btn-secondary' : 'btn-primary'} onClick={() => setConverting(true)}><UserPlus size={16} />تشکیل پرونده</button>}
                        {canBook && !consult_visit && <button type="button" className={start?.can.start ? 'btn-secondary' : 'btn-primary'} onClick={book}><CalendarPlus size={16} />نوبت مشاوره</button>}
                        {start && <Link href={route('plans.show', start.patient_id)} className="btn-secondary"><ListCheck size={16} />پروندهٔ درمان</Link>}
                        {start?.can.start && <button type="button" className="btn-primary" onClick={() => setStarting({ serviceId: null, offerId: null })}><Play size={16} />شروع درمان</button>}
                    </>
                )}
            />
            <div className="grid gap-4 lg:grid-cols-3">
                <Card title="مشخصات" className="lg:col-span-1">
                    <dl className="grid gap-2 text-[14px]">
                        {lead.former_patient && <p><Badge tone="brand">بیمار قبلی</Badge> <span className="text-[13px] text-muted">مشاوره برای درمان تازه</span></p>}
                        {consult_visit && <div className="flex justify-between gap-2"><dt className="text-muted">نوبت مشاوره</dt><dd className="font-medium text-ok">{faDateTime(consult_visit.starts_at)}</dd></div>}
                        <div className="flex justify-between gap-2"><dt className="text-muted">موبایل</dt><dd dir="ltr">{lead.mobile ? <CallButton number={lead.mobile} leadId={lead.id} patientId={lead.patient_id ?? undefined} /> : '—'}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-muted">از کجا</dt><dd>{sources[lead.source] ?? lead.source}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-muted">درمان مورد نظر</dt><dd>{lead.services.length ? lead.services.map((t) => t.name).join('، ') : lead.interest ?? '—'}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-muted">{lead.status === 'deferred' ? 'روز برگشت' : 'پیگیری بعدی'}</dt><dd className={lead.due ? 'font-medium text-bad' : ''}>{faDay(lead.next_follow_up_on)}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-muted">مسئول</dt><dd>{lead.assigned_name ?? '—'}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-muted">ثبت</dt><dd>{faDateTime(lead.created_at)}</dd></div>
                        {lead.tags.length > 0 && <div className="flex flex-wrap gap-1.5 pt-1">{lead.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>}
                        {lead.outcome_label && <p className="pt-1 text-muted">دلیل: {lead.outcome_label}{lead.outcome_note && ` (${lead.outcome_note})`}</p>}
                        {lead.patient_id && <Link href={route('patients.show', { patient: lead.patient_id, file: 1 })} className="btn-secondary mt-2">پروندهٔ بیمار</Link>}
                    </dl>
                    {canManage && !closed && (
                        <div className="mt-4 border-t border-line pt-4">
                            <p className="mb-2 text-[13px] text-muted">مرحله</p>
                            <div className="flex flex-wrap gap-2">
                                {/* «نوبت گرفت» books the visit and «مشاوره شد» comes from it being done; neither is a label (decisions/0303). */}
                                {OPEN_STEPS.filter((s) => s !== 'consulted' || s === lead.status).map((s) => (
                                    <button key={s} type="button" className={s === lead.status ? 'btn-primary' : 'btn-secondary'} disabled={s === lead.status || (s === 'booked' && !canBook)} onClick={() => (s === 'booked' ? book() : setStatus(s))}>{statuses[s]}</button>
                                ))}
                                {lead.status !== 'deferred' && <button type="button" className="btn-secondary" onClick={() => openOutcome('deferred')}>{statuses.deferred}</button>}
                                <button type="button" className="btn-ghost text-bad" onClick={() => openOutcome('lost')}>{statuses.lost}</button>
                            </div>
                        </div>
                    )}
                    {canManage && lead.status === 'lost' && <button type="button" className="btn-secondary mt-4" onClick={() => setStatus('contacted')}>بازکردن دوباره</button>}
                </Card>
                <Suspense fallback={null}><LeadFollowCard lead={lead} notes={notes} messaging={messaging} canWrite={canManage && !closed} statuses={statuses} /></Suspense>
                {calls.length > 0 && <Suspense fallback={null}><LeadCallsCard calls={calls} /></Suspense>}
                {start && !closed && (
                    <Suspense fallback={null}>
                        <div className="lg:col-span-2"><OffersCard patientId={start.patient_id} offers={start.offers} canOffer={start.can.offer && !!modules?.clinic} canStart={start.can.start} onStart={(serviceId, offerId) => setStarting({ serviceId, offerId })} /></div>
                    </Suspense>
                )}
                {consultation_file && lead.patient_id && <Suspense fallback={null}><ConsultationTrail file={consultation_file} patient={{ id: lead.patient_id, name: lead.name }} canBook={auth!.permissions.includes('appointments.manage')} /></Suspense>}
            </div>
            <Modal open={editing} onClose={() => setEditing(false)} title="ویرایش متقاضی" wide>
                <Suspense fallback={null}>
                    <LeadForm
                        initial={{ name: lead.name, mobile: lead.mobile ?? '', source: lead.source, interest: lead.interest === lead.services.map((t) => t.name).join('، ') ? '' : lead.interest ?? '', service_ids: lead.services.map((t) => t.id), tags: lead.tags, next_follow_up_on: lead.next_follow_up_on ?? '', assigned_to: lead.assigned_to, campaign_id: lead.campaign_id }}
                        sources={sources}
                        offered={offered_sources}
                        campaigns={campaigns}
                        treatments={treatments}
                        staff={staff}
                        knownTags={[]}
                        action={{ method: 'put', url: route('leads.update', lead.id) }}
                        onDone={() => setEditing(false)}
                        onCancel={() => setEditing(false)}
                    />
                </Suspense>
            </Modal>
            {closing && (
                <Suspense fallback={null}>
                    <LeadOutcomeModal leadId={lead.id} outcome={closing} title={statuses[closing]} reasons={reasons[closing]} onClose={() => setClosing(null)} />
                </Suspense>
            )}
            {booking && lead.patient_id && (
                <BookingModal open onClose={() => setBooking(false)} types={consult_types} patient={{ id: lead.patient_id, name: lead.name }} />
            )}
            {starting && start && (
                <Suspense fallback={null}>
                    <StartTreatment preset={starting} onClose={() => setStarting(null)} patientId={start.patient_id} services={start.services} offers={start.offers} clinicians={start.clinicians} fileGaps={start.file_gaps} documents={start.documents} kinds={start.kinds} openBundle={start.open_bundle} appOffer={!!modules?.app && !start.has_app && !!lead.mobile} />
                </Suspense>
            )}
            {converting && (
                <Suspense fallback={null}>
                    <LeadConvertModal leadId={lead.id} name={lead.name} mobile={lead.mobile} matches={matching_patients} onClose={() => setConverting(false)} />
                </Suspense>
            )}
        </AppLayout>
    );
}
