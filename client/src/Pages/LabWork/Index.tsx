/**
 * «لابراتوار», the one lab board (decisions/0293; owner's decision 2026-11-09): every job of the clinic in one list,
 * the dental labs' work beside ORTHO Lab's orders, by stage and lab, with what needs someone on top: late jobs,
 * orders waiting for the doctor's signature and, for `labwork.pay`, what the clinic owes the labs.
 * Phone first: each row is a card (patient, treatment and work, lab, stage, due day, money, then its steps).
 * A dental job keeps its steps and order slip here; an ORTHO Lab row opens the lab desk's own case page.
 * Never computes a figure: every count and amount is the server's.
 */
import { Link, router, usePage } from '@inertiajs/react';
import { Badge, Card, ChoiceCards, EmptyState, PageHeader, StatusDot } from '@/Components/ui';
import JobBilling from '@/Components/labwork/JobBilling';
import JobSteps from '@/Components/labwork/JobSteps';
import type { LabJob } from '@/Components/labwork/types';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faNum, money } from '@/lib/format';
import { ExternalLink, Printer, Wallet } from '@/lib/icons';

/** One row as domain/labwork/board.ts `BoardRow` sends it. */
interface BoardRow {
    key: string;
    source: 'dental' | 'ortho_lab';
    patient: { id: number; name: string };
    treatment: string | null;
    work: string;
    lab: string;
    stage: 'waiting_doctor' | 'ready' | 'sent' | 'back' | 'delivered' | 'closed';
    stage_label: string;
    detail: string | null;
    late: boolean;
    due_on: string | null;
    amount: number | null;
    invoice: string | null;
    settled: boolean | null;
    link: string;
    job: LabJob | null;
}

/** The counts on top (`BoardSummary`); `owed` and `overdue_invoices` are null without `labwork.pay`. */
interface Summary { late: number; to_sign: number; back: number; owed: number | null; overdue_invoices: number | null }

interface Props {
    rows: BoardRow[];
    summary: Summary;
    filters: Record<string, string>;
    filter: string;
    labs: Array<{ value: string; label: string }>;
    lab: string;
    orthoLab: boolean;
}

const STAGE_TONE: Record<BoardRow['stage'], 'brand' | 'ok' | 'warn' | 'bad' | 'idle'> = { waiting_doctor: 'warn', ready: 'warn', sent: 'brand', back: 'ok', delivered: 'ok', closed: 'idle' };

export default function LabBoard({ rows, summary, filters, filter, labs, lab, orthoLab }: Props) {
    const permissions = (usePage().props as { auth?: { permissions: string[] } }).auth?.permissions ?? [];
    const pays = permissions.includes('labwork.pay');
    const moves = permissions.includes('labwork.manage');
    const go = (next: { filter?: string; lab?: string }) => {
        const l = next.lab ?? lab;
        router.get(route('labwork.index'), { filter: next.filter ?? filter, ...(l !== 'all' ? { lab: l } : {}) }, { preserveState: true, preserveScroll: true });
    };
    return (
        <AppLayout title="لابراتوار">
            <PageHeader
                title="لابراتوار"
                subtitle="همهٔ کارهای لابراتوار مطب: از دستور پزشک تا تحویل به بیمار"
                actions={
                    <div className="flex flex-wrap gap-2">
                        {pays && <Link href={route('labwork.accounts')} className="btn-ghost"><Wallet size={16} />حساب لابراتوارها</Link>}
                        {orthoLab && <Link href={route('lab.cases')} className="btn-ghost"><ExternalLink size={16} />میز لابراتوار ارتو</Link>}
                    </div>
                }
            />
            <div className="grid gap-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Count label="دیرکرد" value={faNum(summary.late)} tone={summary.late ? 'bad' : undefined} onClick={() => go({ filter: 'late' })} />
                    <Count label="منتظر امضای پزشک" value={faNum(summary.to_sign)} tone={summary.to_sign ? 'warn' : undefined} onClick={() => go({ filter: 'waiting_doctor' })} />
                    <Count label="رسیده و امتحان" value={faNum(summary.back)} onClick={() => go({ filter: 'back' })} />
                    {summary.owed !== null && <Count label={`بدهی به لابراتوارها${summary.overdue_invoices ? ` · ${faNum(summary.overdue_invoices)} سررسیدگذشته` : ''}`} value={money(summary.owed)} tone={summary.overdue_invoices ? 'bad' : undefined} href={route('labwork.accounts')} />}
                </div>
                <ChoiceCards size="sm" columns={3} value={filter} onChange={(v) => go({ filter: v })} options={Object.entries(filters).map(([value, label]) => ({ value, label }))} />
                {labs.length > 2 && (
                    <select className="input sm:max-w-64" value={lab} onChange={(e) => go({ lab: e.target.value })} aria-label="لابراتوار">
                        {labs.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                    </select>
                )}
                <Card padded={false}>
                    {rows.length ? <ul className="divide-y divide-line">{rows.map((r) => <Row key={r.key} row={r} moves={moves} />)}</ul> : <EmptyState title="کاری در این فهرست نیست." />}
                </Card>
            </div>
        </AppLayout>
    );
}

/** A count on top that opens its list. */
function Count({ label, value, tone, onClick, href }: { label: string; value: string; tone?: 'bad' | 'warn'; onClick?: () => void; href?: string }) {
    const body = (
        <>
            <p className="text-[12px] text-muted">{label}</p>
            <p className={`text-lg font-bold ${tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : ''}`}>{value}</p>
        </>
    );
    const cls = 'card px-3 py-2 text-right hover:border-brand-200';
    return href ? <Link href={href} className={cls}>{body}</Link> : <button type="button" className={cls} onClick={onClick}>{body}</button>;
}

/** One job as a card: who and what, where it is, its money, then its steps (dental) or the desk's page (ORTHO Lab). */
function Row({ row, moves }: { row: BoardRow; moves: boolean }) {
    return (
        <li className="grid gap-2 px-4 py-3 text-[13px] sm:px-5">
            <div className="flex flex-wrap items-start gap-2">
                <Link href={row.link} className="min-w-0 flex-1 hover:text-brand-700">
                    <span className="font-medium">{row.patient.name}</span>
                    <span className="block text-muted">{[row.treatment, row.work].filter(Boolean).join(' · ')}</span>
                    <span className="block text-muted">{row.lab}{row.detail ? ` · ${row.detail}` : ''}{row.due_on && row.stage === 'sent' ? ` · تحویل ${faDate(row.due_on)}` : ''}</span>
                </Link>
                {row.late ? <Badge tone="bad">دیرکرد</Badge> : <StatusDot tone={STAGE_TONE[row.stage]}>{row.stage_label}</StatusDot>}
            </div>
            {row.job && <JobBilling billing={row.job.billing} />}
            {row.job ? (
                <div className="flex flex-wrap items-center gap-2">
                    {moves && <JobSteps job={row.job} />}
                    <a href={route('labwork.slip', row.job.id)} target="_blank" rel="noreferrer" className="btn-ghost min-h-9 text-[12px] ms-auto"><Printer size={14} />برگهٔ سفارش</a>
                </div>
            ) : (
                <div className="flex">
                    <Link href={row.link} className="btn-ghost min-h-9 text-[12px] ms-auto"><ExternalLink size={14} />باز کردن در لابراتوار ارتو</Link>
                </div>
            )}
        </li>
    );
}
