/**
 * One lab job (decisions/0203): what it is, where it is now, every step with who took it and why, and
 * the next steps. The order slip's QR opens this page, so whoever unpacks the work records «رسید» here.
 * A job a signed session made carries the doctor's order (decisions/0291), signed here before it is sent.
 */
import { Link } from '@inertiajs/react';
import JobBilling from '@/Components/labwork/JobBilling';
import JobPlan from '@/Components/labwork/JobPlan';
import JobSteps from '@/Components/labwork/JobSteps';
import LabOrderCard from '@/Components/labwork/LabOrderCard';
import { JOB_TONE } from '@/Components/labwork/LabJobsCard';
import type { LabJob, LabJobOrder } from '@/Components/labwork/types';
import { Badge, Card, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { usePrintableChart } from '@/lib/chartPatient';
import { faDate, faDateTime, faNum, money } from '@/lib/format';
import { Printer } from '@/lib/icons';

interface Step { id: number; status: string; label: string; note: string | null; at: string; by: string | null }

export default function LabWorkShow({ job, events, order, jaws, can_sign }: { job: LabJob; events: Step[]; order: LabJobOrder | null; jaws: Record<string, string>; can_sign: boolean }) {
    // The slip prints the teeth on the patient's chart, so the server needs its picture first (decisions/0326).
    usePrintableChart(job.patient.id, 'normal', job.teeth.length > 0 || !!order);
    const facts: Array<[string, string]> = [
        ['لابراتوار', `${job.lab.name}${job.lab.phone ? ` · ${job.lab.phone}` : ''}`],
        ['درمان', job.treatment?.service ?? '—'],
        ['دندان‌ها', job.teeth.length ? job.teeth.map((t) => faNum(t)).join('، ') : '—'],
        ['رنگ', job.shade ?? '—'],
        ['پزشک', job.clinician ?? '—'],
        ['هزینهٔ لابراتوار', money(job.cost)],
        ['تاریخ تحویل از لابراتوار', job.due_on ? faDate(job.due_on) : '—'],
    ];
    return (
        <AppLayout title={job.title}>
            <PageHeader
                title={job.title}
                subtitle={<Link href={route('patients.show', job.patient.id)} className="hover:text-brand-700">{job.patient.name}</Link>}
                actions={
                    <span className="flex flex-wrap items-center gap-2">
                        {job.late && <Badge tone="warn">دیرکرد</Badge>}
                        <StatusDot tone={JOB_TONE[job.status] ?? 'idle'}>{job.status_label}</StatusDot>
                        <a href={route('labwork.slip', job.id)} target="_blank" rel="noreferrer" className="btn-secondary"><Printer size={16} />{order ? 'چاپ دستور' : 'برگهٔ سفارش'}</a>
                    </span>
                }
            />
            <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
                {order && <div className="lg:col-span-2"><LabOrderCard job={job} order={order} jaws={jaws} canSign={can_sign} /></div>}
                <Card title="کار">
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                        {facts.map(([k, v]) => <div key={k}><dt className="text-faint">{k}</dt><dd className="font-medium">{v}</dd></div>)}
                    </dl>
                    <div className="mt-3"><JobBilling billing={job.billing} /></div>
                    {job.note && <p className="mt-3 whitespace-pre-line rounded-xl bg-canvas p-3 text-[13px]">{job.note}</p>}
                    {job.remake_of && <p className="mt-3 text-[13px] text-muted">بازسازی <Link href={route('labwork.show', job.remake_of)} className="text-brand-700">کار {faNum(job.remake_of)}</Link>: {job.remake_reason}</p>}
                    {job.ordered_by_session && <p className="mt-3 text-[13px] text-muted">با امضای جلسهٔ ویزیت، خودکار از کار لابراتواری درمان ساخته شد.</p>}
                    <JobPlan job={job} />
                    {job.next.length > 0 && <div className="mt-4"><JobSteps job={job} /></div>}
                </Card>
                <Card title="مراحل" padded={false}>
                    <ol className="divide-y divide-line text-[13px]">
                        {events.map((e) => (
                            <li key={e.id} className="px-4 py-2.5">
                                <p className="font-medium">{e.label}</p>
                                <p className="text-[12px] text-muted">{faDateTime(e.at)}{e.by ? ` · ${e.by}` : ''}</p>
                                {e.note && <p className="mt-1">{e.note}</p>}
                            </li>
                        ))}
                    </ol>
                </Card>
            </div>
        </AppLayout>
    );
}
