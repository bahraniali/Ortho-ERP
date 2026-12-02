import { router } from '@inertiajs/react';
import { lazy, Suspense, useState } from 'react';
import { Badge, Field } from '@/Components/ui';
import { STAGE_KIND_LABELS, STAGE_ROLE_LABELS } from '../../../shared/processWords';
import { faDate, faDayShort } from '@/lib/format';
import { AlertTriangle, CalendarPlus, Check, CheckCircle2, Clock, FileText, Hourglass, XCircle } from '@/lib/icons';

// «ساخت سند» is opened from a button; it comes with the background file (lib/chunks.ts, decisions/0332).
const GeneratedDocument = lazy(() => import('@/Components/rare/GeneratedDocument'));

export interface OpenStage {
    id: number;
    key: string;
    label: string;
    kind: string;
    role: string;
    description: string;
    checklist: string[];
    /** The checklist lines ticked so far, kept with the stage (bpms/checklist.ts, decisions/0295). */
    checked: number[];
    iteration: number;
    window: { from: string; to: string } | null;
    due_at: string | null;
    appointment_type: string | null;
    prerequisites: Array<{ label: string; ok: boolean; mode: 'block' | 'warn'; override: string }>;
    /** The signed documents this stage still waits for, to issue from here (bpms/engine.ts `ISSUABLE`, decisions/0297). */
    issue?: string[];
    outcomes: Array<{ key: string; label: string; next: string | null }>;
    can_work: boolean;
    /** A treatment plan's row still waiting for the row before it (decisions/0298): no «نوبت بدهید» yet. */
    plan_wait?: boolean;
    /** What it waits for when that is a companion treatment («منتظر جرم‌گیری», decisions/0312). */
    wait_label?: string | null;
    /** The first day the plan's order allows this visit (decisions/0298); null when any day does. */
    book_from?: string | null;
}

/** The same words as the process builder (shared/processWords.ts). */
const KIND: Record<string, string> = STAGE_KIND_LABELS;
const ROLE: Record<string, string> = STAGE_ROLE_LABELS;

/**
 * Each kind of stage on its own pastel (decisions/0347), the same family in every clinic: a visit sky, colleagues'
 * work mint, a doctor's approval or decision lavender, a wait sun, the rest the brand's tint.
 */
const KIND_TONE: Record<string, { card: string; badge: 'info' | 'ok' | 'lav' | 'warn' | 'brand' }> = {
    appointment: { card: 'bg-sky/60', badge: 'info' },
    task: { card: 'bg-mint/60', badge: 'ok' },
    approval: { card: 'bg-lav/60', badge: 'lav' },
    decision: { card: 'bg-lav/60', badge: 'lav' },
    wait: { card: 'bg-sun/60', badge: 'warn' },
};
const OTHER_KIND = { card: 'bg-brand-50/60', badge: 'brand' } as const;

/** The words of each issue button, by template code (generated.ts). */
const ISSUE: Record<string, string> = { treatment_plan: 'صدور طرح درمان', treatment_contract: 'صدور قرارداد' };

/**
 * One open step of a treatment: what it needs, what is missing, and the ways it can end. A stage waiting for the
 * plan or the contract issues them from here, the treatment already chosen; once both are signed the stage closes
 * itself and the next visit's «نوبت … بدهید» shows (decisions/0297). Its checklist ticks are
 * saved with the stage as they are made (they used to live in the page's memory only, decisions/0295); someone who
 * cannot work on the stage sees them read-only.
 */
export default function StageCard({ stage, booked, onBook, patientId, treatmentId }: { stage: OpenStage; booked: boolean; onBook?: () => void; patientId?: number; treatmentId?: number | null }) {
    const [issuing, setIssuing] = useState<string | null>(null);
    const issuable = patientId && treatmentId && stage.can_work ? (stage.issue ?? []) : [];
    const [done, setDone] = useState<Set<number>>(() => new Set(stage.checked));
    const tick = (line: number) => {
        const on = !done.has(line);
        const next = new Set(done);
        if (on) next.add(line);
        else next.delete(line);
        setDone(next);
        router.post(route('stages.checklist', stage.id), { line, done: on }, { preserveScroll: true, preserveState: true, onError: () => setDone(done) });
    };
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const blocking = stage.prerequisites.filter((p) => !p.ok && p.mode === 'block');
    const finish = (outcome: string) => {
        setBusy(true);
        setError(null);
        router.post(route('stages.complete', stage.id), { outcome, reason: reason || null }, {
            preserveScroll: true,
            onError: (e) => setError(Object.values(e)[0] ?? null),
            onFinish: () => setBusy(false),
        });
    };
    const tone = KIND_TONE[stage.kind] ?? OTHER_KIND;
    return (
        <div className={`rise-in rounded-2xl p-4 ${tone.card}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <p className="font-display text-[16px] font-bold">{stage.label}{stage.iteration > 1 && <span className="font-normal text-muted"> · بار {stage.iteration.toLocaleString('fa-IR')}</span>}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                        <Badge tone={tone.badge}>{KIND[stage.kind] ?? stage.kind}</Badge>
                        <span>مسئول: {ROLE[stage.role] ?? stage.role}</span>
                        {stage.window && <span className="flex items-center gap-1"><Clock size={13} />{faDayShort(stage.window.from)} تا {faDayShort(stage.window.to)}</span>}
                        {stage.due_at && <span>مهلت {faDate(stage.due_at)}</span>}
                        {stage.book_from && <span>نوبت از {faDayShort(stage.book_from)}</span>}
                    </p>
                </div>
                {stage.kind === 'appointment' && !booked && stage.plan_wait && <Badge tone="warn">{stage.wait_label ?? 'در انتظار درمان قبلی طرح'}</Badge>}
                {stage.kind === 'appointment' && onBook && !booked && !stage.plan_wait && <button type="button" className="btn-primary min-h-10" onClick={onBook}><CalendarPlus size={16} />نوبت {stage.label} بدهید</button>}
                {stage.kind === 'appointment' && booked && <Badge tone="ok">نوبت دارد</Badge>}
            </div>
            {stage.description && <p className="mt-2 text-[13px] text-muted">{stage.description}</p>}
            {stage.checklist.length > 0 && (
                <ul className="mt-3 grid gap-1">
                    {stage.checklist.map((c, i) => (
                        <li key={i}>
                            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-[13px]">
                                <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={done.has(i)} disabled={!stage.can_work} onChange={() => tick(i)} />
                                <span className={done.has(i) ? 'text-muted line-through' : ''}>{c}</span>
                            </label>
                        </li>
                    ))}
                </ul>
            )}
            {stage.prerequisites.length > 0 && (
                <ul className="mt-3 grid gap-1 text-[13px]">
                    {stage.prerequisites.map((p, i) => (
                        <li key={i} className={`flex items-center gap-2 ${p.ok ? 'text-ok' : p.mode === 'block' ? 'text-bad' : 'text-warn'}`}>
                            {p.ok ? <CheckCircle2 size={16} /> : p.mode === 'block' ? <XCircle size={16} /> : <AlertTriangle size={16} />}
                            {p.label}{!p.ok && p.mode === 'warn' && ' (هشدار)'}
                        </li>
                    ))}
                </ul>
            )}
            {issuable.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                    {issuable.map((t) => <button key={t} type="button" className="btn-secondary min-h-10" onClick={() => setIssuing(t)}><FileText size={16} />{ISSUE[t] ?? t}</button>)}
                </div>
            )}
            {issuing && patientId && treatmentId && <Suspense fallback={null}><GeneratedDocument patientId={patientId} reissue={null} preset={{ code: issuing, source_id: treatmentId }} onClose={() => setIssuing(null)} /></Suspense>}
            {stage.kind === 'wait' && <p className="mt-3 flex items-center gap-2 text-[13px] text-muted"><Hourglass size={16} />این مرحله در زمان خودش خودکار جلو می‌رود.</p>}
            {stage.kind === 'appointment' && <p className="mt-3 text-[12px] text-faint">با ثبت «انجام شد» برای ویزیت در تقویم، این مرحله کامل می‌شود.</p>}
            {stage.can_work && stage.kind !== 'appointment' && stage.outcomes.length > 0 && (
                <div className="mt-4 grid gap-3 border-t border-ink/10 pt-3">
                    {blocking.length > 0 && (
                        <Field label="دلیل شروع بدون انجام شرط" hint="فقط نقش‌هایی که مطب اجازه داده می‌توانند. در پرونده ثبت می‌شود.">
                            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
                        </Field>
                    )}
                    {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
                    <div className="flex flex-wrap gap-2">
                        {stage.outcomes.map((o, i) => (
                            <button key={o.key} type="button" disabled={busy || (blocking.length > 0 && !reason.trim())} className={i === 0 ? 'btn-primary min-h-10' : 'btn-secondary min-h-10'} onClick={() => finish(o.key)}>
                                {i === 0 && <Check size={16} />}{o.label}
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
