/**
 * «انجام شد» with its result (decisions/0320, owner's go 2026-11-13: «بله، هر دو»): a task of a kind that has results
 * (records, booking, money, lab; server catalogue.ts TASK_RESULTS) asks «نتیجه چه شد؟» before it closes, as a call
 * asks for its call result; any other task closes with one tap. Used on the row in «کارهای من» and on the task's page.
 * Since decisions/0321 the button always says «انجام شد» in words beside its tick, and when it cannot be pressed the
 * reason is written next to it (`blockedReason`), not hidden in a hover title a phone never shows.
 * With `fold` (the row in «کارهای من», owner's decisions 2026-11-15) the close is optimistic: the tick fills and the row
 * is told to fold away at once while the request goes on; on a refusal the row is told to come back and the reason
 * shows in the layout's toast.
 * Never: decide which results a task has, or close a task with something left on it; the server checks both again.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { ChoiceCards, Modal } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { Check } from '@/lib/icons';

/** Why «انجام شد» cannot be pressed yet, in words; null when it can (the server checks the same, tasks.ts `checkFinished`). */
export function blockedReasonOf(checklistLeft: number, subtasksOpen: number): string | null {
    if (checklistLeft > 0) return `اول ${faNum(checklistLeft)} مورد چک‌لیست را بزنید.`;
    if (subtasksOpen > 0) return `اول ${faNum(subtasksOpen)} زیرکار باز را ببندید.`;
    return null;
}

/** What a row does while its task closes optimistically: fold away at once, come back if the server refuses. */
export interface FoldHandlers { onClosing: () => void; onRefused: () => void }

/** The layout's toast (AppLayout reads `flash.error`) for a refusal the row has no room to show itself. */
const toastError = (text: string) => router.replaceProp('flash', (f: unknown) => ({ ...(f as object), success: null, undo: null, error: text }));

/**
 * «انجام شد» for one task. Inputs: the task's id, the results its kind asks for, why it cannot close yet (or null), the
 * button's classes and, on a list row, `fold`. Side effects: POST tasks.done (the server audits and closes it).
 */
export default function TaskDone({ taskId, results, blockedReason, className, fold }: { taskId: number; results: readonly string[]; blockedReason: string | null; className: string; fold?: FoldHandlers }) {
    const [asking, setAsking] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [ticked, setTicked] = useState(false);
    const close = (result: string | null) => {
        if (fold) {
            setTicked(true);
            setAsking(false);
            fold.onClosing();
        }
        router.post(route('tasks.done', taskId), result ? { result } : {}, {
            preserveScroll: true,
            onSuccess: () => setAsking(false),
            onError: (e) => {
                const text = Object.values(e)[0] ?? 'ثبت نشد.';
                if (!fold) return setError(text);
                setTicked(false);
                fold.onRefused();
                toastError(text);
            },
        });
    };
    return (
        <>
            <button type="button" className={className} disabled={!!blockedReason || ticked} onClick={() => (results.length ? setAsking(true) : close(null))}>
                {/* The tick fills: a solid disc behind it, no extra icon in the first download. */}
                <span className={`inline-flex rounded-full transition-colors duration-150 motion-reduce:transition-none ${ticked ? 'bg-surface text-brand-700' : ''}`}><Check size={18} /></span>
                انجام شد
            </button>
            {blockedReason && <span className="text-[13px] text-muted">{blockedReason}</span>}
            <Modal open={asking} onClose={() => setAsking(false)} title="نتیجه چه شد؟">
                <div className="grid gap-3">
                    <ChoiceCards columns={2} value={null} onChange={(v: string) => close(v)} options={results.map((r) => ({ value: r, label: r }))} />
                    {error && <p className="text-[12px] text-bad">{error}</p>}
                </div>
            </Modal>
        </>
    );
}
