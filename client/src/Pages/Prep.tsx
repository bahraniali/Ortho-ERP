import { Link, router } from '@inertiajs/react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDay, faNum, faTime } from '@/lib/format';
import { AlertTriangle, Book, CheckCircle2, Printer, Video, XCircle } from '@/lib/icons';
import type { MedicalAlert } from '@/types';

/** One booked visit as domain/visits/prep.ts `prepList` sends it. */
interface PrepVisit {
    appointment_id: number;
    start: string;
    patient: { id: number; name: string; alerts: MedicalAlert[] };
    type: string;
    clinician: string | null;
    clinician_id: number | null;
    service_id: number | null;
    unit: string | null;
    needs: string[];
}

/** «دانشنامه» on the list (server domain/knowledge/atWork.ts): only what this person may read. */
interface DayKnowledge {
    cards: Array<{ doctor: { id: number; name: string }; must: Line[]; must_not: Line[] }>;
    notes: Record<string, Array<{ id: number; title: string; doctor_id: number | null; has_video: boolean }>>;
}
interface Line { title: string; why: string | null }

/** One line of the day's totals. */
interface PrepTotal { kind: 'item' | 'device' | 'staff'; label: string; qty: number }

const TOTAL_GROUPS = [
    { kind: 'item', title: 'اقلام' },
    { kind: 'device', title: 'دستگاه‌ها' },
    { kind: 'staff', title: 'افراد' },
] as const;

/**
 * «آماده‌سازی» (phase 1.7, decisions/0055): what the assistant gets ready for a day, tomorrow by
 * default. The totals come first (what to take out of the store), then each visit in time order with
 * its needs and the patient's alerts. Printable: the menus hide on paper.
 * Since decisions/0340 (owner's go 2026-11-14) the «باید و نباید» card of each doctor of the day stands above the visits,
 * and a visit names the «دانشنامه» notes about its treatment, so the assistant meets them where the work is.
 */
export default function Prep({ day, today, tomorrow, visits, totals, knowledge }: { day: string; today: string; tomorrow: string; visits: PrepVisit[]; totals: PrepTotal[]; knowledge: DayKnowledge }) {
    const go = (d: string) => router.get(route('prep'), { day: d }, { preserveState: true });
    return (
        <AppLayout title="آماده‌سازی">
            <PageHeader
                title={`آماده‌سازی ${day === tomorrow ? 'فردا' : day === today ? 'امروز' : ''}`.trim()}
                subtitle={`${faDay(day)}، ${faNum(visits.length)} نوبت`}
                actions={(
                    <div className="flex flex-wrap items-center gap-2 print:hidden">
                        <JalaliDateInput value={day} onChange={(v) => v && go(v)} maxYear={1410} />
                        <button type="button" className="btn-secondary min-h-11" onClick={() => window.print()}><Printer size={18} />چاپ</button>
                    </div>
                )}
            />
            {visits.length === 0 ? (
                <EmptyState title="برای این روز نوبتی نیست." />
            ) : (
                <div className="grid gap-5 lg:grid-cols-3">
                    {knowledge.cards.length > 0 && <DayCards cards={knowledge.cards} />}
                    <Card title="جمع روز" className="lg:col-span-1">
                        {totals.length === 0 ? (
                            <p className="text-muted">برای نوع نوبت‌های این روز نیازی ثبت نشده است. از «تنظیمات ← انواع نوبت» نیازها را بنویسید.</p>
                        ) : (
                            <div className="grid gap-4">
                                {TOTAL_GROUPS.map((g) => {
                                    const lines = totals.filter((t) => t.kind === g.kind);
                                    if (!lines.length) return null;
                                    return (
                                        <section key={g.kind}>
                                            <h3 className="mb-1 text-[13px] font-medium text-muted">{g.title}</h3>
                                            <ul className="grid gap-1">
                                                {lines.map((t) => (
                                                    <li key={t.label} className="flex items-center justify-between gap-3">
                                                        <span>{t.label}</span>
                                                        <span className="font-semibold tabular-nums">{faNum(t.qty)}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                        </section>
                                    );
                                })}
                            </div>
                        )}
                    </Card>
                    <Card title="نوبت‌ها" className="lg:col-span-2" padded={false}>
                        <ul className="divide-y divide-line">
                            {visits.map((v) => <VisitRow key={v.appointment_id} v={v} notes={v.service_id ? knowledge.notes[`${v.clinician_id ?? 0}:${v.service_id}`] ?? [] : []} />)}
                        </ul>
                    </Card>
                </div>
            )}
        </AppLayout>
    );
}

/** The day's doctors' cards, one column per doctor; the full book is a tap away. */
function DayCards({ cards }: { cards: DayKnowledge['cards'] }) {
    return (
        <Card title="باید و نبایدهای پزشکان این روز" className="lg:col-span-3">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {cards.map((c) => (
                    <section key={c.doctor.id} className="grid gap-1.5 [break-inside:avoid]">
                        <Link href={route('knowledge.doctor', c.doctor.id)} className="flex items-center gap-1.5 font-semibold hover:text-brand-700"><Book size={16} />{c.doctor.name}</Link>
                        {c.must.map((l) => <CardLine key={`m${l.title}`} line={l} must />)}
                        {c.must_not.map((l) => <CardLine key={`n${l.title}`} line={l} must={false} />)}
                    </section>
                ))}
            </div>
        </Card>
    );
}

function CardLine({ line, must }: { line: Line; must: boolean }) {
    const Icon = must ? CheckCircle2 : XCircle;
    return (
        <p className="flex items-start gap-1.5 text-[13px]">
            <Icon size={16} className={`mt-0.5 shrink-0 ${must ? 'text-ok' : 'text-bad'}`} aria-label={must ? 'باید' : 'نباید'} />
            <span>{line.title}{line.why && <span className="text-muted"> (چرا: {line.why})</span>}</span>
        </p>
    );
}

function VisitRow({ v, notes }: { v: PrepVisit; notes: DayKnowledge['notes'][string] }) {
    const alerts = v.patient.alerts.filter((a) => a.severity !== 'info');
    return (
        <li className="grid gap-1.5 px-5 py-3 [break-inside:avoid]">
            <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold tabular-nums">{faTime(v.start)}</span>
                <Link href={route('patients.show', v.patient.id)} className="font-medium hover:text-brand-700">{v.patient.name}</Link>
                <span className="text-muted">{v.type}</span>
                {v.unit && <Badge tone="brand">{v.unit}</Badge>}
                {v.clinician && <span className="text-[13px] text-muted">{v.clinician}</span>}
            </div>
            {v.needs.length > 0 && <p className="text-[13px]">{v.needs.join('، ')}</p>}
            {notes.length > 0 && (
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                    {notes.map((n) => (
                        <Link key={n.id} href={`${n.doctor_id ? route('knowledge.doctor', n.doctor_id) : route('knowledge.clinic')}#item-${n.id}`} className="inline-flex items-center gap-1 text-brand-700">
                            {n.has_video ? <Video size={15} /> : <Book size={15} />}{n.title}
                        </Link>
                    ))}
                </p>
            )}
            {alerts.map((a) => (
                // The hint is the preparation itself («دستکش و کش بدون لاتکس»), so it is shown, not just the alert.
                <p key={a.code} className={`flex items-start gap-1.5 text-[13px] ${a.severity === 'critical' ? 'text-bad' : 'text-warn'}`}>
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                    <span>{a.label}{a.detail && `: ${a.detail}`}{a.hint && ` (${a.hint})`}</span>
                </p>
            ))}
        </li>
    );
}
