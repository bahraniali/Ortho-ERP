/**
 * «در لابراتوار» on the patient summary (owner's ask 2026-11-15): each case of this patient still at ORTHO Lab or
 * on its way back, as one short line of the lab's steps with the current one marked. It draws only what the
 * clinic stores (`lab_orders`, labSteps.ts): the current state, the lab's production step and the day each step was
 * reached (decisions/0352: the lab pushes each change). A step with no recorded day (reached before the clinic kept
 * them) shows none, and the line falls back to when the lab last answered; never a made-up step date.
 * Read only: ordering, documents and the treatment plan stay on LabOrders.tsx under «مدارک». In `rare/` (decisions/0106):
 * few patients have a lab case, so the first page does not carry it.
 */
import { Card } from '@/Components/ui';
import { stepLabel } from '@/Components/LabOrders';
import { faDate } from '@/lib/format';
import { Check, ChevronLeft } from '@/lib/icons';
import type { LabOrderRow } from '@/types';
import { labStepLine, openLabCases, type LabStep } from './labSteps';

/**
 * The card, or nothing when no case is open. Inputs: the patient's orders as the page sends them (newest first)
 * and `onMore`, which opens the tab that holds the full order card.
 */
export default function LabStepLine({ orders, onMore }: { orders: LabOrderRow[]; onMore: () => void }) {
    const open = openLabCases(orders);
    if (!open.length) return null;
    return (
        <Card title="در لابراتوار" actions={<button type="button" className="btn-ghost min-h-9 text-[13px]" onClick={onMore}>جزئیات<ChevronLeft size={16} /></button>}>
            <ul className="grid gap-4">
                {open.map((o) => <LabCase key={o.id} o={o} />)}
            </ul>
        </Card>
    );
}

function LabCase({ o }: { o: LabOrderRow }) {
    const steps = labStepLine(o.status, o.reached);
    const current = steps.find((s) => s.state === 'current')!;
    const detail = o.status === 'production' && stepLabel(o.step);
    return (
        <li className="grid gap-2 text-[13px]">
            <p className="flex flex-wrap items-center gap-x-2">
                {o.code && <span className="ltr font-mono font-medium">{o.code}</span>}
                <span className="font-medium">{current.label}{detail && ` · ${detail}`}</span>
                {/* The day this step was reached; for an order older than the step history, the lab's last answer. */}
                <span className="text-[12px] text-faint">{current.at ? `از ${faDate(current.at)}` : `به‌روزرسانی ${faDate(o.synced_at ?? o.updated_at)}`}</span>
            </p>
            <ol className="flex" aria-label="مراحل در لابراتوار">
                {steps.map((s, n) => <Step key={s.status} step={s} last={n === steps.length - 1} />)}
            </ol>
        </li>
    );
}

const DOT: Record<LabStep['state'], string> = {
    done: 'bg-brand-600 text-white',
    current: 'bg-surface ring-2 ring-brand-600',
    todo: 'bg-line',
};

/** One step: its dot, the rail to the next step, and its name (on a phone the names do not fit; the line above names the current one). */
function Step({ step, last }: { step: LabStep; last: boolean }) {
    return (
        <li className="relative flex min-w-0 flex-1 flex-col items-center gap-1" aria-current={step.state === 'current' ? 'step' : undefined}>
            {!last && <span aria-hidden className={`absolute start-1/2 top-[7px] h-0.5 w-full ${step.state === 'done' ? 'bg-brand-600' : 'bg-line'}`} />}
            <span aria-hidden className={`relative flex size-4 items-center justify-center rounded-full ${DOT[step.state]}`}>{step.state === 'done' && <Check size={11} stroke={3} />}</span>
            <span className={`sr-only max-w-full truncate text-[12px] sm:not-sr-only ${step.state === 'current' ? 'font-semibold text-ink' : 'text-muted'}`}>
                {step.label}
                {step.at && step.state === 'done' && <span className="block text-[11px] text-faint">{faDate(step.at)}</span>}
                {step.state !== 'current' && <span className="sr-only">{step.state === 'done' ? ' (انجام شد)' : ' (مانده)'}</span>}
            </span>
        </li>
    );
}
