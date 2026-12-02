/**
 * «قدم بعدی» on a treatment (decisions/0299, review 2026-11-09: «هیچ صفحه‌ای نمی‌گوید قدم بعدی کجاست»): the steps from
 * the start to «درمان شروع شد و نوبت بعدی گرفته شد», each done or not, and the one to do now with its button:
 * issue the plan or contract the open step waits for (Phase 3's conditions, decisions/0297), book the visit the path
 * opens next, connect the patient app when the treatment is connected to it (decisions/0289). Read from the treatment's
 * open stages, so it follows the path and its conditions without rules of its own.
 * Loaded lazily from Components/rare: shown on an open treatment only.
 * Never: complete a stage or book by itself; its buttons open the same dialogs the stage card opens.
 */
import { useState } from 'react';
import GeneratedDocument from '@/Components/rare/GeneratedDocument';
import type { OpenStage } from '@/Components/StageCard';
import { faDayShort, faTime } from '@/lib/format';
import { CalendarPlus, CheckCircle2, FileText, QrCode } from '@/lib/icons';

/** The words of each issue button, by template code (as StageCard's). */
const ISSUE: Record<string, string> = { treatment_plan: 'صدور طرح درمان', treatment_contract: 'صدور قرارداد' };

interface Step { key: string; label: string; done: boolean }

export default function NextStepCard({ patientId, treatmentId, stages, booked, nextVisit, onBook, appStep, onApp }: {
    patientId: number;
    treatmentId: number;
    stages: OpenStage[];
    /** Stage ids with an upcoming visit. */
    booked: number[];
    /** The treatment's next booked visit, when there is one. */
    nextVisit: { day: string; start: string } | null;
    /** Opens the booking sheet for a stage; absent without `appointments.manage`. */
    onBook?: (s: OpenStage) => void;
    /** The treatment is connected to the patient app and the patient is not in it yet. */
    appStep: boolean;
    onApp: () => void;
}) {
    const [issuing, setIssuing] = useState<string | null>(null);
    const toIssue = stages.find((s) => s.can_work && (s.issue ?? []).length > 0);
    const visit = stages.find((s) => s.kind === 'appointment');
    const waitingVisit = visit && !booked.includes(visit.id) ? visit : undefined;
    const steps: Step[] = [
        ...(toIssue ? [{ key: 'documents', label: 'امضای طرح درمان و قرارداد', done: false }] : []),
        ...(visit || !toIssue ? [{ key: 'visit', label: visit ? `نوبت ${visit.label}` : 'نوبت جلسهٔ بعد', done: !!visit && !waitingVisit && !toIssue }] : []),
        ...(appStep ? [{ key: 'app', label: 'اتصال اپلیکیشن بیمار', done: false }] : []),
    ];
    const now = steps.find((s) => !s.done);
    const task = stages.find((s) => s.kind !== 'appointment' && !(s.issue ?? []).length);
    const blocking = waitingVisit?.prerequisites.filter((p) => !p.ok && p.mode === 'block') ?? [];
    return (
        <section className="rounded-xl border-2 border-brand-500/40 bg-surface p-4" aria-label="قدم بعدی">
            <p className="text-[12px] text-muted">قدم بعدی</p>
            {now?.key === 'documents' && toIssue && (
                <>
                    <p className="font-semibold">{toIssue.label}</p>
                    <p className="mt-1 text-[13px] text-muted">پیش از نوبت بعدی، این‌ها باید صادر و با کد پیامکی امضا شوند.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                        {(toIssue.issue ?? []).map((t, i) => <button key={t} type="button" className={i === 0 ? 'btn-primary min-h-11' : 'btn-secondary min-h-11'} onClick={() => setIssuing(t)}><FileText size={16} />{ISSUE[t] ?? t}</button>)}
                    </div>
                </>
            )}
            {now?.key === 'visit' && (
                waitingVisit ? (
                    <>
                        <p className="font-semibold">نوبت {waitingVisit.label}</p>
                        {waitingVisit.plan_wait ? (
                            <p className="mt-1 text-[13px] text-warn">در انتظار درمان قبلی طرح؛ وقتی انجام شد، کار «نوبت …» برای پذیرش باز می‌شود.</p>
                        ) : (
                            <>
                                {waitingVisit.window && <p className="mt-1 text-[13px] text-muted">از {faDayShort(waitingVisit.window.from)} تا {faDayShort(waitingVisit.window.to)}</p>}
                                {blocking.length > 0 && <p className="mt-1 text-[13px] text-warn">هنوز: {blocking.map((p) => p.label).join('، ')}</p>}
                                {onBook && <button type="button" className="btn-primary mt-3 min-h-11" onClick={() => onBook(waitingVisit)}><CalendarPlus size={16} />نوبت {waitingVisit.label} بدهید</button>}
                            </>
                        )}
                    </>
                ) : (
                    <p className="font-semibold">{task ? `${task.label} (در کارت مرحله)` : 'مرحلهٔ بعد در مسیر درمان'}</p>
                )
            )}
            {now?.key === 'app' && (
                <>
                    <p className="font-semibold">اتصال اپلیکیشن بیمار</p>
                    <p className="mt-1 text-[13px] text-muted">این درمان به اپ بیمار وصل است؛ QR اتصال را به بیمار نشان دهید.</p>
                    <button type="button" className="btn-primary mt-3 min-h-11" onClick={onApp}><QrCode size={16} />فعال کردن اپ و نمایش QR</button>
                </>
            )}
            {!now && <p className="flex items-center gap-2 font-semibold text-ok"><CheckCircle2 size={18} />درمان شروع شده و نوبت بعدی گرفته شده است{nextVisit && `: ${faDayShort(nextVisit.day)} ساعت ${faTime(nextVisit.start)}`}.</p>}
            {steps.length > 1 && (
                <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-[12px]">
                    {steps.map((s, i) => (
                        <li key={s.key} className={s.done ? 'text-ok' : s === now ? 'font-semibold text-ink' : 'text-faint'}>{s.done ? '✓' : `${(i + 1).toLocaleString('fa-IR')}.`} {s.label}</li>
                    ))}
                </ol>
            )}
            {issuing && <GeneratedDocument patientId={patientId} reissue={null} preset={{ code: issuing, source_id: treatmentId }} onClose={() => setIssuing(null)} />}
        </section>
    );
}
