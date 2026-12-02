/**
 * «روز پزشک»: the doctor's patients of the day in order, each with where they are (expected, in the clinic, left,
 * no show) and a link to record the visit.
 */
import { Link, router } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDay, faNum } from '@/lib/format';
import { Pencil, Stethoscope } from '@/lib/icons';

type DayState = 'expected' | 'in_clinic' | 'left' | 'no_show';

/** One patient of the day, as domain/clinical/doctorDay.ts `DoctorDayRow` sends it. */
interface Row {
    at: string;
    patient: { id: number; name: string };
    reason: string;
    state: DayState;
    state_label: string;
    unit: string | null;
    visit_id: number | null;
    sessions: Array<{ id: number; treatment_id: number | null; status: string }>;
    treatments: Array<{ id: number; service: string }>;
}

interface Awaiting {
    session_id: number;
    patient: { id: number; name: string };
    day: string;
    service: string | null;
    actions: number;
    amending: boolean;
}

interface Props {
    day: string;
    rows: Row[];
    awaiting: Awaiting[];
    can_sign: boolean;
}

const STATE_TONES: Record<DayState, 'brand' | 'ok' | 'idle' | 'bad'> = { expected: 'idle', in_clinic: 'brand', left: 'ok', no_show: 'bad' };
const SESSION_LABELS: Record<string, string> = { draft: 'پیش‌نویس', signed: 'امضاشده', amending: 'در حال اصلاح' };
const time = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });

/**
 * «روز من» (decisions/0062): the doctor's own day on one screen. On top, what waits for their
 * signature (a stage does not move until they sign, decisions/0061); below, today's patients in time
 * order with where each one is, the unit, and the way into the visit's session.
 */
export default function DoctorDay({ day, rows, awaiting, can_sign }: Props) {
    const here = rows.filter((r) => r.state === 'in_clinic').length;
    return (
        <AppLayout title="روز من">
            <PageHeader title="روز من" subtitle={`${faDay(day)}، ${faNum(rows.length)} بیمار، ${faNum(here)} در مطب`} />
            <div className="grid gap-5">
                {awaiting.length > 0 && (
                    <Card title={`منتظر امضا (${faNum(awaiting.length)})`} padded={false}>
                        <ul className="divide-y divide-line">
                            {awaiting.map((a) => (
                                <li key={a.session_id}>
                                    <Link href={route('sessions.show', a.session_id)} className="flex min-h-14 items-center gap-3 px-5 py-3 hover:bg-canvas">
                                        <div className="min-w-0 flex-1">
                                            <p className="font-semibold">{a.patient.name}</p>
                                            <p className="text-[12px] text-muted">{[faDay(a.day), a.service, `${faNum(a.actions)} کار درمانی`].filter(Boolean).join('، ')}</p>
                                        </div>
                                        {a.amending && <Badge tone="warn">اصلاحیه</Badge>}
                                        <span className="btn-secondary min-h-10"><Pencil size={16} />{can_sign ? 'امضا' : 'دیدن'}</span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}
                <Card title="بیماران امروز" padded={false}>
                    {rows.length === 0 ? (
                        <EmptyState title="امروز بیماری برای شما ثبت نشده است." />
                    ) : (
                        <ul className="divide-y divide-line">
                            {rows.map((r, i) => (
                                <li key={`${r.visit_id ?? 'a'}-${i}`} className="flex flex-wrap items-center gap-3 px-5 py-3">
                                    <span className="w-12 shrink-0 text-[13px] tabular-nums text-muted">{time.format(new Date(r.at))}</span>
                                    <div className="min-w-0 flex-1">
                                        <Link href={route('patients.show', r.patient.id)} className="font-semibold hover:text-brand-700">{r.patient.name}</Link>
                                        <p className="text-[12px] text-muted">{[r.reason, r.unit].filter(Boolean).join('، ')}</p>
                                    </div>
                                    <StatusDot tone={STATE_TONES[r.state]}>{r.state_label}</StatusDot>
                                    <div className="flex w-full flex-wrap justify-end gap-2 empty:hidden sm:w-auto">
                                        <SessionLinks row={r} />
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>
            </div>
        </AppLayout>
    );
}

/**
 * The visit's sessions, and for a patient in the clinic one way in per active treatment (one general
 * session without a treatment), as on «امروز» (decisions/0057): the same session wherever it is opened.
 */
function SessionLinks({ row }: { row: Row }) {
    const opened = row.sessions.map((s) => (
        <Link key={s.id} href={route('sessions.show', s.id)} className="btn-secondary min-h-11">
            <Stethoscope size={16} />جلسه<span className="text-[12px] text-muted">({SESSION_LABELS[s.status] ?? s.status})</span>
        </Link>
    ));
    if (row.state !== 'in_clinic' || !row.visit_id) return <>{opened}</>;
    const choices = row.treatments.length ? row.treatments.map((t) => ({ id: t.id as number | null, label: row.treatments.length > 1 ? `جلسهٔ ${t.service}` : 'شروع جلسه' })) : [{ id: null, label: 'شروع جلسه' }];
    const toOpen = choices.filter((c) => !row.sessions.some((s) => s.treatment_id === c.id));
    return (
        <>
            {opened}
            {toOpen.map((c) => (
                <button key={c.id ?? 0} type="button" className="btn-primary min-h-11" onClick={() => router.post(route('sessions.open', row.visit_id!), { treatment_id: c.id ?? '' })}>
                    <Stethoscope size={16} />{c.label}
                </button>
            ))}
        </>
    );
}
