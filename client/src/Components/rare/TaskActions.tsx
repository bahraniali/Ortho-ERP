/**
 * The three things a person does to a task besides «انجام شد» (decisions/0300, owner's go 2026-11-09), on its row in
 * «کارهای من» and on its own page: «من برمی‌دارم» (a role's task becomes one's own, so two colleagues never call the
 * same person), «جواب نداد» (a note, one more try, due tomorrow; offered on call tasks), «لازم نیست» (closed with
 * a reason, apart from the done ones) and, since decisions/0320 (owner's go 2026-11-13: «ارجاع داخلی کارها به درون
 * سازمان رو امکان پذیر کن»), «ارجاع» (handed to a colleague or a role with a note; the recipient hears of it).
 *
 * Rules: «من برمی‌دارم» shows only on a task nobody holds yet; «لازم نیست» never on a running treatment stage's own
 * task (its outcome on the record closes it, decisions/0267); «ارجاع» of such a task offers only colleagues of its role.
 * The server checks all of it again and audits each.
 * Since decisions/0321 (owner's go 2026-11-13) a row in «کارهای من» shows only the frequent ones («من برمی‌دارم»,
 * «جواب نداد») and folds «ارجاع» and «لازم نیست» under «بیشتر» (`fold`): fewer buttons to read on every row; the
 * task's page shows them all. Buttons are 44px high, the size a thumb hits without aiming.
 * Never: decide who may work the task; the server sends only tasks this person works.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { ChoiceCards, Field, Modal } from '@/Components/ui';
import { Clock, Dots, Send, UserRound, XCircle } from '@/lib/icons';

/** What the buttons need to know about the task. */
export interface ActionableTask { id: number; assignee_staff_id: number | null; assignee_role?: string | null; phone?: string | null }

/** A colleague a task can be handed to. */
export interface Colleague { id: number; role: string; name: string }

/** Who «ارجاع» can reach: the clinic's colleagues and its roles' labels; left out, the button is not offered. */
export interface Referral { colleagues: Colleague[]; roles: Record<string, string> }

export default function TaskActions({ task, me, stage, call, referral, fold = false }: { task: ActionableTask; me: number | null; stage: boolean; call: boolean; referral?: Referral; fold?: boolean }) {
    const [asking, setAsking] = useState<'no_answer' | 'drop' | null>(null);
    const [referring, setReferring] = useState(false);
    const [more, setMore] = useState(!fold);
    const claimable = !!me && !task.assignee_staff_id;
    const button = 'btn-ghost min-h-11 px-3 text-[14px]';
    const rare = !!referral || !stage;
    return (
        <>
            {claimable && <button type="button" className={button} onClick={() => router.post(route('tasks.claim', task.id), {}, { preserveScroll: true })}><UserRound size={18} />من برمی‌دارم</button>}
            {call && <button type="button" className={button} onClick={() => setAsking('no_answer')}><Clock size={18} />جواب نداد</button>}
            {rare && !more && <button type="button" className={button} aria-expanded={false} onClick={() => setMore(true)}><Dots size={18} />بیشتر</button>}
            {more && referral && <button type="button" className={button} onClick={() => setReferring(true)}><Send size={18} />ارجاع به همکار</button>}
            {more && !stage && <button type="button" className={button} onClick={() => setAsking('drop')}><XCircle size={18} />لازم نیست</button>}
            {asking && <AskModal taskId={task.id} kind={asking} onClose={() => setAsking(null)} />}
            {referring && referral && <ReferModal task={task} stage={stage} referral={referral} onClose={() => setReferring(false)} />}
        </>
    );
}

const ASK = {
    no_answer: { title: 'جواب نداد', label: 'یادداشت (اختیاری)', hint: 'کار برای فردا می‌ماند و یک بار تلاش شمرده می‌شود.', field: 'note', route: 'tasks.no_answer', submit: 'برای فردا' },
    drop: { title: 'لازم نیست', label: 'چرا لازم نیست؟', hint: 'کار بسته می‌شود و جدا از کارهای انجام‌شده شمرده می‌شود.', field: 'reason', route: 'tasks.drop', submit: 'بستن کار' },
} as const;

/** The note of «جواب نداد» or the reason of «لازم نیست», then the post. */
function AskModal({ taskId, kind, onClose }: { taskId: number; kind: keyof typeof ASK; onClose: () => void }) {
    const a = ASK[kind];
    const [text, setText] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const send = () => {
        setBusy(true);
        router.post(route(a.route, taskId), { [a.field]: text.trim() || null }, {
            preserveScroll: true,
            onSuccess: onClose,
            onError: (e) => setError(Object.values(e)[0] ?? 'ثبت نشد.'),
            onFinish: () => setBusy(false),
        });
    };
    return (
        <Modal open onClose={onClose} title={a.title}>
            <div className="grid gap-3">
                <p className="text-[13px] text-muted">{a.hint}</p>
                <Field label={a.label} error={error ?? undefined}><textarea className="input min-h-20" autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={kind === 'drop' ? 200 : 300} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={busy || (kind === 'drop' && text.trim().length < 3)} onClick={send}>{a.submit}</button>
                </div>
            </div>
        </Modal>
    );
}

/**
 * «ارجاع»: a colleague or a role, and the note that says what is left (3 to 300 characters). A treatment stage's own
 * task offers only its role's colleagues and pool (the path decides who may do the stage).
 */
function ReferModal({ task, stage, referral, onClose }: { task: ActionableTask; stage: boolean; referral: Referral; onClose: () => void }) {
    const only = stage && task.assignee_role ? task.assignee_role : null;
    const people = referral.colleagues.filter((c) => !only || c.role === only);
    const roles = Object.entries(referral.roles).filter(([k]) => !only || k === only);
    const [to, setTo] = useState<{ staff_id: number } | { role: string } | null>(null);
    const [note, setNote] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const send = () => {
        setBusy(true);
        router.post(route('tasks.refer', task.id), { ...to, note: note.trim() }, {
            preserveScroll: true,
            onSuccess: onClose,
            onError: (e) => setError(Object.values(e)[0] ?? 'ثبت نشد.'),
            onFinish: () => setBusy(false),
        });
    };
    return (
        <Modal open onClose={onClose} title="ارجاع به همکار">
            <div className="grid gap-3">
                {people.length > 0 && <ChoiceCards columns={2} value={to && 'staff_id' in to ? to.staff_id : null} onChange={(v: number) => setTo({ staff_id: v })} options={people.map((c) => ({ value: c.id, label: c.name, hint: referral.roles[c.role] }))} />}
                <p className="text-[13px] text-muted">یا به همهٔ یک نقش:</p>
                <ChoiceCards size="sm" columns={3} value={to && 'role' in to ? to.role : null} onChange={(v: string) => setTo({ role: v })} options={roles.map(([value, label]) => ({ value, label }))} />
                <Field label="یادداشت: چه کاری مانده است؟" error={error ?? undefined}><textarea className="input min-h-20" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>
                <p className="text-[12px] text-muted">گیرنده باخبر می‌شود و یادداشت در سابقهٔ کار می‌ماند.</p>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={busy || !to || note.trim().length < 3} onClick={send}>سپردن کار</button>
                </div>
            </div>
        </Modal>
    );
}
