import { Link, router, usePage } from '@inertiajs/react';
import { useState } from 'react';
import PeriodPicker from '@/Components/PeriodPicker';
import type { Panel } from '@/Components/earnings/ContractPanel';
import { EarningsBoard, type Board, type Settlement } from '@/Pages/Earnings';
import { DoctorFeeRules } from '@/Components/services/FeeRules';
import { ProfileModal, type Doctor as ProfileDoctor, type Type } from '@/Pages/Settings/Doctors';
import { Blocks, WeekEditor, type Block, type Hour } from '@/Pages/Settings/Schedule';
import { Badge, Card, EmptyState, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDay, faDayShort, faNum, faTime } from '@/lib/format';
import { CalendarPlus, Flask, Mail, Package, Pencil } from '@/lib/icons';

/**
 * «پروفایل پزشک» (decisions/0218): one doctor on one page, reached from the calendar's column, the
 * patient file's treatment and «پزشکان». Each tab is its own request (`?tab=`), so the week never waits
 * for the patient list. Names and visit facts only; money stays on the finance pages. «کارکرد» shows to
 * whoever has «دیدن کارکرد پزشکان» and to the doctor themself (decisions/0219); «مالی» to finance and the
 * doctor, «تنظیمات» to the manager (decisions/0220). The server says which tabs this person may open.
 */

type Tab = 'week' | 'patients' | 'work' | 'performance' | 'finance' | 'settings';

interface Doctor { id: number; name: string; title: string | null; specialty: string | null; color: string | null }

interface DayRow { at: string; patient: { id: number; name: string }; reason: string; state: string; state_label: string; unit: string | null }
interface Week {
    today: DayRow[];
    days: Array<{ day: string; booked: number }>;
    leave: Array<{ from_day: string; from: string; to_day: string; to: string; reason: string | null }>;
    free: Array<{ type: { id: number; name: string }; day: string | null; start: string | null }>;
}

interface Patient { id: number; name: string; treatments: string[]; last_visit: string | null; next_visit: string | null; balance: number; behind: boolean; lost: boolean }

interface Work {
    sessions: Array<{ session_id: number; patient: { id: number; name: string }; day: string; service: string | null; actions: number; amending: boolean }>;
    letters: Array<{ id: number; patient: { id: number; name: string }; subject: string; status: string; to_doctor: boolean; sent_at: string | null }>;
    lab: Array<{ id: number; patient: { id: number; name: string }; title: string; status: string; due_on: string | null }>;
}

interface Performance {
    from: string;
    to: string;
    visits: { completed: number; no_show: number; cancelled: number };
    signed_sessions: number;
    treatments: { started: number; completed: number; stopped: number; by_service: Array<{ service: string; started: number }> };
}

interface BrandChoice { kind: { id: number; name: string }; items: Array<{ id: number; name: string }>; clinic_default: string | null; chosen: number | null }
interface Settings { profile: ProfileDoctor; types: Type[]; hours: Hour[]; blocks: Block[]; specialties: Record<string, string>; brands: BrandChoice[] }

interface Props {
    doctor: Doctor;
    tab: Tab;
    tabs: Tab[];
    week?: Week;
    patients?: Patient[];
    work?: Work;
    performance?: Performance;
    board?: Board;
    settlements?: Settlement[];
    panel?: Panel;
    settings?: Settings;
    is_self: boolean;
    can_book: boolean;
    can_settle: boolean;
}

const TABS: Array<{ key: Tab; label: string }> = [
    { key: 'week', label: 'امروز و هفته' },
    { key: 'patients', label: 'بیماران' },
    { key: 'work', label: 'کارهای باز' },
    { key: 'performance', label: 'کارکرد' },
    { key: 'finance', label: 'مالی' },
    { key: 'settings', label: 'تنظیمات' },
];

const STATE_TONES: Record<string, 'brand' | 'ok' | 'idle' | 'bad'> = { expected: 'idle', in_clinic: 'brand', left: 'ok', no_show: 'bad' };
const clock = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });

export default function DoctorShow({ doctor, tab, tabs, week, patients, work, performance, board, settlements, panel, settings, is_self, can_book, can_settle }: Props) {
    const subtitle = [doctor.specialty, doctor.title, is_self ? 'پروفایل شما' : null].filter(Boolean).join('، ');
    return (
        <AppLayout title={doctor.name}>
            <PageHeader
                title={<span className="flex items-center gap-2"><span className="size-3 rounded-full border border-line" style={{ background: doctor.color ?? 'transparent' }} aria-hidden />{doctor.name}</span>}
                subtitle={subtitle || undefined}
            />
            <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="بخش‌های پروفایل">
                {TABS.filter((t) => tabs.includes(t.key)).map((t) => (
                    <Link key={t.key} href={route('doctors.show', doctor.id)} data={{ tab: t.key }} preserveScroll
                        className={`min-h-11 whitespace-nowrap border-b-2 px-4 py-2.5 text-[14px] ${tab === t.key ? 'border-brand-600 font-semibold text-brand-700' : 'border-transparent text-muted hover:text-ink'}`}
                        aria-current={tab === t.key ? 'page' : undefined}>
                        {t.label}
                    </Link>
                ))}
            </nav>
            {tab === 'week' && week && <WeekTab week={week} canBook={can_book} />}
            {tab === 'patients' && patients && <PatientsTab patients={patients} />}
            {tab === 'work' && work && <WorkTab work={work} />}
            {tab === 'performance' && performance && <PerformanceTab doctorId={doctor.id} p={performance} />}
            {tab === 'finance' && board && settlements && (
                <div className="grid gap-5">
                    <EarningsBoard board={board} settlements={settlements} panel={panel} readOnly={!can_settle}
                        onPeriod={(from, to) => router.get(route('doctors.show', doctor.id), { tab: 'finance', from, to }, { preserveScroll: true, preserveState: true })} />
                    <DoctorFeeRules staffId={doctor.id} name={doctor.name} />
                </div>
            )}
            {tab === 'settings' && settings && <SettingsTab doctorId={doctor.id} s={settings} />}
        </AppLayout>
    );
}

/** Today's patients, the week's load, leave ahead and the nearest free time per usual visit type. */
function WeekTab({ week, canBook }: { week: Week; canBook: boolean }) {
    const busiest = Math.max(1, ...week.days.map((d) => d.booked));
    return (
        <div className="grid gap-5 lg:grid-cols-2">
            <Card title={`امروز (${faNum(week.today.length)} بیمار)`} padded={false} className="lg:col-span-2">
                {week.today.length === 0 ? <EmptyState title="امروز بیماری ندارد." /> : (
                    <ul className="divide-y divide-line">
                        {week.today.map((r, i) => (
                            <li key={i} className="flex flex-wrap items-center gap-3 px-5 py-3">
                                <span className="w-12 shrink-0 text-[13px] tabular-nums text-muted">{clock.format(new Date(r.at))}</span>
                                <div className="min-w-0 flex-1">
                                    <Link href={route('patients.show', r.patient.id)} className="font-semibold hover:text-brand-700">{r.patient.name}</Link>
                                    <p className="text-[12px] text-muted">{[r.reason, r.unit].filter(Boolean).join('، ')}</p>
                                </div>
                                <StatusDot tone={STATE_TONES[r.state] ?? 'idle'}>{r.state_label}</StatusDot>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
            <Card title="هفتهٔ پیش رو">
                <ul className="grid gap-2">
                    {week.days.map((d) => (
                        <li key={d.day}>
                            <Link href={route('calendar')} data={{ day: d.day }} className="flex min-h-10 items-center gap-3 rounded-xl px-2 hover:bg-canvas">
                                <span className="w-24 shrink-0 text-[13px]">{faDayShort(d.day)}</span>
                                <span className="h-2 flex-1 overflow-hidden rounded-full bg-subtle"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${(d.booked / busiest) * 100}%` }} /></span>
                                <span className="w-16 shrink-0 text-left text-[13px] tabular-nums text-muted">{faNum(d.booked)} نوبت</span>
                            </Link>
                        </li>
                    ))}
                </ul>
            </Card>
            <Card title="نزدیک‌ترین وقت خالی">
                {week.free.length === 0 ? <EmptyState title="نوع نوبتی برای این پزشک تعریف نشده است." /> : (
                    <ul className="divide-y divide-line">
                        {week.free.map((f) => (
                            <li key={f.type.id} className="flex flex-wrap items-center gap-3 py-2.5">
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium">{f.type.name}</p>
                                    <p className="text-[12px] text-muted">{f.day && f.start ? `${faDay(f.day)}، ساعت ${faTime(f.start)}` : 'تا دو هفته وقت خالی نیست'}</p>
                                </div>
                                {canBook && f.day && <Link href={route('calendar')} data={{ day: f.day }} className="btn-secondary min-h-10"><CalendarPlus size={16} />نوبت با این پزشک</Link>}
                            </li>
                        ))}
                    </ul>
                )}
                {week.leave.length > 0 && (
                    <div className="mt-4 border-t border-line pt-3">
                        <p className="mb-2 text-[13px] font-semibold">مرخصی‌های پیش رو</p>
                        <ul className="grid gap-1 text-[13px] text-muted">
                            {week.leave.map((l, i) => (
                                <li key={i}>{l.from_day === l.to_day ? `${faDay(l.from_day)}، ${faTime(l.from)} تا ${faTime(l.to)}` : `${faDay(l.from_day)} تا ${faDay(l.to_day)}`}{l.reason && ` (${l.reason})`}</li>
                            ))}
                        </ul>
                    </div>
                )}
            </Card>
        </div>
    );
}

type PatientFilter = 'all' | 'owing' | 'behind' | 'lost';

/** Patients with an active treatment of this doctor, filtered on the page (the list is at most 500). */
function PatientsTab({ patients }: { patients: Patient[] }) {
    const [filter, setFilter] = useState<PatientFilter>('all');
    const filters: Array<{ key: PatientFilter; label: string; match: (p: Patient) => boolean }> = [
        { key: 'all', label: 'همه', match: () => true },
        { key: 'owing', label: 'بدهکار', match: (p) => p.balance > 0 },
        { key: 'behind', label: 'عقب‌افتاده', match: (p) => p.behind },
        { key: 'lost', label: 'گم‌شده', match: (p) => p.lost },
    ];
    const shown = patients.filter(filters.find((f) => f.key === filter)!.match);
    return (
        <Card padded={false} title={`بیماران در درمان (${faNum(patients.length)})`}>
            <div className="flex flex-wrap gap-2 border-b border-line px-5 py-3">
                {filters.map((f) => (
                    <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
                        className={`min-h-9 rounded-full border px-3 text-[13px] ${filter === f.key ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-line text-muted'}`}>
                        {f.label} {faNum(patients.filter(f.match).length)}
                    </button>
                ))}
            </div>
            {shown.length === 0 ? <EmptyState title="بیماری در این فهرست نیست." /> : (
                <ul className="divide-y divide-line">
                    {shown.map((p) => (
                        <li key={p.id}>
                            <Link href={route('patients.show', p.id)} className="flex min-h-14 flex-wrap items-center gap-3 px-5 py-3 hover:bg-canvas">
                                <div className="min-w-0 flex-1">
                                    <p className="font-semibold">{p.name}</p>
                                    <p className="text-[12px] text-muted">{[p.treatments.join('، '), p.last_visit ? `آخرین مراجعه ${faDay(p.last_visit)}` : null].filter(Boolean).join(' · ')}</p>
                                </div>
                                {p.lost && <Badge tone="bad">گم‌شده</Badge>}
                                {p.behind && <Badge tone="warn">عقب‌افتاده</Badge>}
                                {p.balance > 0 && <Badge tone="gray">بدهکار</Badge>}
                                {!p.next_visit && !p.lost && <Badge tone="gray">بدون نوبت</Badge>}
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}

/** What is still waiting on this doctor: signatures, letters and lab jobs. Links only where the viewer may open them. */
function WorkTab({ work }: { work: Work }) {
    const { auth } = usePage<{ auth: { permissions: string[] } }>().props;
    const can = (p: string) => auth.permissions.includes(p);
    const empty = !work.sessions.length && !work.letters.length && !work.lab.length;
    if (empty) return <Card><EmptyState title="کار بازی برای این پزشک نمانده است." /></Card>;
    return (
        <div className="grid gap-5">
            {work.sessions.length > 0 && (
                <Card title={`منتظر امضا (${faNum(work.sessions.length)})`} padded={false}>
                    <ul className="divide-y divide-line">
                        {work.sessions.map((s) => (
                            <Row key={s.session_id} href={route('sessions.show', s.session_id)} icon={<Pencil size={16} />} title={s.patient.name}
                                detail={[faDay(s.day), s.service, `${faNum(s.actions)} کار درمانی`].filter(Boolean).join('، ')} badge={s.amending ? <Badge tone="warn">اصلاحیه</Badge> : null} />
                        ))}
                    </ul>
                </Card>
            )}
            {work.letters.length > 0 && (
                <Card title={`نامه‌های بی‌پاسخ (${faNum(work.letters.length)})`} padded={false}>
                    <ul className="divide-y divide-line">
                        {work.letters.map((l) => (
                            <Row key={l.id} href={can('clinical.draft') ? route('letters.show', l.id) : null} icon={<Mail size={16} />} title={`${l.subject} · ${l.patient.name}`}
                                detail={[l.to_doctor ? 'به این پزشک' : 'از این پزشک', l.status, l.sent_at ? `فرستاده ${faDay(l.sent_at.slice(0, 10))}` : null].filter(Boolean).join('، ')} />
                        ))}
                    </ul>
                </Card>
            )}
            {work.lab.length > 0 && (
                <Card title={`کارهای لابراتوار (${faNum(work.lab.length)})`} padded={false}>
                    <ul className="divide-y divide-line">
                        {work.lab.map((j) => (
                            <Row key={j.id} href={can('labwork.manage') ? route('labwork.show', j.id) : null} icon={<Flask size={16} />} title={`${j.title} · ${j.patient.name}`}
                                detail={[j.status, j.due_on ? `موعد ${faDay(j.due_on)}` : null].filter(Boolean).join('، ')} />
                        ))}
                    </ul>
                </Card>
            )}
        </div>
    );
}

/** The doctor's work in a period, counted and never priced. */
function PerformanceTab({ doctorId, p }: { doctorId: number; p: Performance }) {
    const pick = (from: string, to: string) => router.get(route('doctors.show', doctorId), { tab: 'performance', from, to }, { preserveScroll: true, preserveState: true });
    const visits = p.visits.completed + p.visits.no_show;
    const tiles: Array<{ label: string; value: number; hint?: string }> = [
        { label: 'ویزیت انجام‌شده', value: p.visits.completed },
        { label: 'عدم حضور', value: p.visits.no_show, hint: visits ? `${faNum(Math.round((p.visits.no_show / visits) * 100))}٪ نوبت‌ها` : undefined },
        { label: 'نوبت لغوشده', value: p.visits.cancelled },
        { label: 'جلسهٔ امضاشده', value: p.signed_sessions },
        { label: 'درمان شروع‌شده', value: p.treatments.started },
        { label: 'درمان پایان‌یافته', value: p.treatments.completed, hint: p.treatments.stopped ? `${faNum(p.treatments.stopped)} متوقف` : undefined },
    ];
    return (
        <div className="grid gap-5">
            <Card title="دوره" actions={<PeriodPicker from={p.from} to={p.to} onChange={pick} />}>
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                    {tiles.map((t) => (
                        <div key={t.label} className="rounded-xl border border-line p-3">
                            <dt className="text-[13px] text-muted">{t.label}</dt>
                            <dd className="mt-1 text-[22px] font-semibold tabular-nums">{faNum(t.value)}</dd>
                            {t.hint && <dd className="text-[12px] text-faint">{t.hint}</dd>}
                        </div>
                    ))}
                </dl>
            </Card>
            {p.treatments.by_service.length > 0 && (
                <Card title="درمان‌های شروع‌شده به تفکیک خدمت" padded={false}>
                    <ul className="divide-y divide-line">
                        {p.treatments.by_service.map((s) => (
                            <li key={s.service} className="flex items-center justify-between px-5 py-3"><span>{s.service}</span><span className="tabular-nums text-muted">{faNum(s.started)}</span></li>
                        ))}
                    </ul>
                </Card>
            )}
        </div>
    );
}

/**
 * The manager's settings of this doctor in one place (decisions/0220): specialty and visit types (the
 * treatments they may do follow these, decisions/0194), weekly hours, leave, and the doctor's own brand of
 * each material kind that has more than one (level 2 of decisions/0216).
 */
function SettingsTab({ doctorId, s }: { doctorId: number; s: Settings }) {
    const [editing, setEditing] = useState(false);
    const p = s.profile;
    const saveBrand = (kindId: number, itemId: number | null) => router.put(route('material_defaults.save'), { kind_id: kindId, staff_id: doctorId, item_id: itemId }, { preserveScroll: true, preserveState: true });
    return (
        <div className="grid gap-5">
            <Card title="تخصص و نوبت‌ها" actions={<button type="button" className="btn-ghost min-h-10" onClick={() => setEditing(true)}><Pencil size={16} />ویرایش</button>}>
                <dl className="grid gap-2 text-[13px] sm:grid-cols-2">
                    <div><dt className="text-faint">تخصص</dt><dd className="font-medium">{p.specialty ? s.specialties[p.specialty] : '—'}</dd></div>
                    <div><dt className="text-faint">عنوان</dt><dd className="font-medium">{p.title ?? '—'}</dd></div>
                    <div className="sm:col-span-2"><dt className="text-faint">نوبت‌هایی که می‌گیرد</dt><dd className="font-medium">{p.type_ids.length ? s.types.filter((t) => p.type_ids.includes(t.id)).map((t) => t.name).join('، ') : 'همهٔ انواع نوبت'}</dd></div>
                </dl>
            </Card>
            <WeekEditor title={p.name} ownerType="staff" ownerId={doctorId} rows={s.hours} />
            <Blocks owner={`staff:${doctorId}`} blocks={s.blocks} clinicians={[{ id: doctorId, name: p.name, color: p.color }]} resources={[]} ownerName={() => p.name} />
            <Card title={<span className="flex items-center gap-2"><Package size={18} />برند مواد این پزشک</span>} padded={false}>
                {s.brands.length === 0 ? <EmptyState title="هیچ نوع ماده‌ای بیش از یک برند فعال ندارد." /> : (
                    <ul className="divide-y divide-line">
                        {s.brands.map((b) => (
                            <li key={b.kind.id} className="grid gap-2 px-5 py-3 sm:grid-cols-[1fr_16rem] sm:items-center">
                                <div>
                                    <p className="font-medium">{b.kind.name}</p>
                                    <p className="text-[12px] text-muted">پیش‌فرض مطب: {b.clinic_default ?? 'زودتر منقضی‌شونده'}</p>
                                </div>
                                <select className="input" aria-label={`برند ${b.kind.name}`} value={b.chosen ?? ''} onChange={(e) => saveBrand(b.kind.id, e.target.value ? Number(e.target.value) : null)}>
                                    <option value="">همان پیش‌فرض مطب</option>
                                    {b.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                                </select>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
            {editing && <ProfileModal doctor={p} types={s.types} specialties={s.specialties} onClose={() => setEditing(false)} />}
        </div>
    );
}

/** One line of open work; a plain line when the viewer may not open the record. */
function Row({ href, icon, title, detail, badge }: { href: string | null; icon: React.ReactNode; title: string; detail: string; badge?: React.ReactNode }) {
    const body = (
        <>
            <span className="text-muted">{icon}</span>
            <div className="min-w-0 flex-1">
                <p className="font-semibold">{title}</p>
                <p className="text-[12px] text-muted">{detail}</p>
            </div>
            {badge}
        </>
    );
    return <li>{href ? <Link href={href} className="flex min-h-14 items-center gap-3 px-5 py-3 hover:bg-canvas">{body}</Link> : <div className="flex min-h-14 items-center gap-3 px-5 py-3">{body}</div>}</li>;
}
