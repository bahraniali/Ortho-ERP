/**
 * «نمای مسیر» on the treatment page (decisions/0241, 0318): the path the patient walks, read-only, as one vertical rail
 * of its stages, each with its appointment type and duration, the window after the step before, the responsible role
 * and the material kit of that appointment type (edited on «انبار › کم شدن خودکار از انبار»).
 *
 * Rules: since decisions/0318 (owner 2026-11-12: the builder leaves the UI, the BPMS engine stays) the session list
 * above is the only place a path is edited; this view never edits, copies or links to the old builder. The patient's
 * advice belongs to the sessions («بعد از جلسه», decisions/0289, 0296), not to the stages.
 */
import { Link } from '@inertiajs/react';
import { Badge, EmptyState } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { STAGE_KIND_LABELS } from '../../../../shared/processWords';

/** One row the server built (domain/services/treatmentPath.ts). */
export interface PathStage {
    key: string;
    label: string;
    kind: string;
    role: string;
    role_label: string;
    appointment_type: { code: string; name: string; duration_min: number } | null;
    interval: { min_days: number; max_days: number } | null;
    kit: Array<{ item: string; qty: number; qty_mode: string }>;
}

export interface TreatmentPathData {
    process: { id: number; name: string; version: number } | null;
    stages: PathStage[];
}

/** The same words as the open stage card (shared/processWords.ts). */
const KIND_LABELS: Record<string, string> = STAGE_KIND_LABELS;
const QTY_MODE_LABELS: Record<string, string> = { fixed: '', per_tooth: 'هر دندان', per_jaw: 'هر فک' };

/** Inputs: the treatment's published path as rows and the draft's process error. No side effects. */
export default function TreatmentPath({ path, processError }: { path: TreatmentPathData; processError?: string }) {
    return (
        <div className="grid gap-3 text-[13px]">
            {processError && <p className="text-bad">{processError}</p>}
            {path.process && path.stages.length ? (
                <ol className="grid" aria-label="مرحله‌های مسیر">
                    {path.stages.map((s, i) => (
                        <li key={s.key} className="relative grid grid-cols-[1.25rem_1fr] gap-3 pb-4 last:pb-0">
                            {i < path.stages.length - 1 && <span aria-hidden className="absolute start-[0.56rem] top-5 bottom-0 w-px bg-line" />}
                            <span aria-hidden className={`mt-1 h-3.5 w-3.5 rounded-full border-2 ${s.kind === 'appointment' ? 'border-brand-600 bg-brand-50' : 'border-line bg-surface'}`} />
                            <div className="grid gap-1">
                                <StageName stage={s} />
                                <Appointment stage={s} />
                                <span className="text-muted">مسئول: {s.role_label}</span>
                                <Kit stage={s} />
                            </div>
                        </li>
                    ))}
                </ol>
            ) : (
                <EmptyState title="مسیر این درمان هنوز منتشر نشده">با انتشار درمان، مسیر از «مسیر درمان» بالا ساخته می‌شود.</EmptyState>
            )}
        </div>
    );
}

function StageName({ stage }: { stage: PathStage }) {
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{stage.label}</span>
            <Badge tone={stage.kind === 'appointment' ? 'brand' : 'gray'}>{KIND_LABELS[stage.kind] ?? stage.kind}</Badge>
        </div>
    );
}

function Appointment({ stage }: { stage: PathStage }) {
    if (!stage.appointment_type) return null;
    const t = stage.appointment_type;
    return (
        <span>
            {t.name} <span className="text-muted">· {faNum(t.duration_min)} دقیقه</span>
            {stage.interval && <span className="block text-[12px] text-muted">{faNum(stage.interval.min_days)} تا {faNum(stage.interval.max_days)} روز پس از مرحلهٔ قبل</span>}
        </span>
    );
}

/** Read-only: the kit belongs to the appointment type and is edited on «انبار». */
function Kit({ stage }: { stage: PathStage }) {
    if (!stage.appointment_type) return null;
    const items = stage.kit.map((k) => `${k.item} × ${faNum(k.qty)}${QTY_MODE_LABELS[k.qty_mode] ? ` ${QTY_MODE_LABELS[k.qty_mode]}` : ''}`);
    return (
        <span className="text-muted">
            کیت مواد: {items.length ? <span className="text-ink">{items.join('، ')}</span> : 'ندارد'}
            {' · '}<Link href={route('inventory.rules')} className="text-brand-700 hover:underline">ویرایش کیت</Link>
        </span>
    );
}
