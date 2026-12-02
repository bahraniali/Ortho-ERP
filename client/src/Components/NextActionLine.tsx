/**
 * «اقدام بعدی» (module integration phase 3, decisions/0273): one line at the top of the patient's record
 * naming the task this person should do next here (domain/patients/nextAction.ts), its «انجام» that opens
 * the task's action, and «چرا؟» that shows why it comes first and where it came from. Display only;
 * nothing when the server sends none (no `tasks.view`, or nothing to work).
 */
import { Link } from '@inertiajs/react';
import { useState } from 'react';
import { faDateTime } from '@/lib/format';
import { ArrowLeft, Info } from '@/lib/icons';

/** The next action, as the server sends it. */
export interface NextAction {
    task_id: number;
    title: string;
    due_at: string | null;
    tier: 'overdue' | 'today' | 'before_stage' | 'other';
    action: string | null;
    why: { tier: string; source: string };
}

/** The line; nothing without a next action. */
export default function NextActionLine({ next }: { next: NextAction | null }) {
    const [explained, setExplained] = useState(false);
    if (!next) return null;
    const late = next.tier === 'overdue';
    return (
        <section aria-label="اقدام بعدی" className={`rounded-2xl border px-3 py-2.5 text-[13px] ${late ? 'border-bad/40 bg-bad/5' : 'border-brand-100 bg-brand-50'}`}>
            <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">اقدام بعدی:</span>
                <Link href={route('tasks.show', next.task_id)} className={`min-w-0 flex-1 truncate hover:underline ${late ? 'text-bad' : ''}`}>{next.title}</Link>
                {next.due_at && <span className="text-[12px] text-faint">موعد {faDateTime(next.due_at)}</span>}
                <button type="button" className="btn-ghost min-h-9 px-2 text-[12px]" aria-expanded={explained} onClick={() => setExplained(!explained)}><Info size={16} />چرا؟</button>
                {next.action && <Link href={next.action} className="btn-primary min-h-9 px-3 text-[12px]">انجام<ArrowLeft size={16} /></Link>}
            </div>
            {explained && <p className="mt-1.5 text-[12px] text-muted">{next.why.tier} · منبع: {next.why.source}</p>}
        </section>
    );
}
