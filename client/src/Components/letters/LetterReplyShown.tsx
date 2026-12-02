/**
 * A letter's reply as the clinic and the recipient read it (decisions/0089): the written answer, or
 * the clearance form's outcome, points and note, with who answered and when.
 */
import { Badge } from '@/Components/ui';
import { faDateTime } from '@/lib/format';

export type Reply =
    | { kind: 'text'; text: string; name: string; at: string }
    | { kind: 'clearance'; outcome: 'ready' | 'conditions' | 'not_now'; outcome_label: string; points: Array<{ code: string; label: string }>; note: string; name: string; at: string };

const TONES = { ready: 'ok', conditions: 'warn', not_now: 'bad' } as const;

export default function LetterReplyShown({ reply }: { reply: Reply }) {
    return (
        <section className="grid gap-2 rounded-xl border border-line bg-canvas p-4 text-[14px] leading-7">
            <p className="font-medium">پاسخ گیرنده</p>
            {reply.kind === 'clearance' ? (
                <>
                    <p><Badge tone={TONES[reply.outcome]}>{reply.outcome_label}</Badge></p>
                    {!!reply.points.length && <ul className="list-disc ps-5 text-[13px]">{reply.points.map((p) => <li key={p.code}>{p.label}</li>)}</ul>}
                    {reply.note && <p className="whitespace-pre-line">{reply.note}</p>}
                </>
            ) : (
                <p className="whitespace-pre-line">{reply.text}</p>
            )}
            <p className="text-[12px] text-muted">{reply.name} · {faDateTime(reply.at)}</p>
        </section>
    );
}
