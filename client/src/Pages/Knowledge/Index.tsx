/**
 * «دانشنامه» (decisions/0340, owner's go 2026-11-14): the clinic's book and the doctors' books this person reads, each
 * with their own progress through its essentials; for whoever manages the staff, every assistant's assignment with how
 * far they are, and «اختصاص دستیار». Assigning never waits for the reading (owner's go 2026-11-14): the progress shows
 * instead. The server decides which books are listed.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import ProgressLine, { type Progress } from '@/Components/knowledge/Progress';
import { Card, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { Book, Building2, Stethoscope, UserPlus, X } from '@/lib/icons';

interface BookLine { doctor: { id: number; name: string } | null; card: number; notes: number; mine: Progress | null; can_edit: boolean }
interface Assignment { id: number; doctor: { id: number; name: string }; assistant: { id: number; name: string }; progress: Progress }
interface Choice { id: number; name: string; role: string }
interface Props { clinic: BookLine; doctors: BookLine[]; assignments: Assignment[]; assistant_choices: Choice[]; can_assign: boolean }

export default function Index({ clinic, doctors, assignments, assistant_choices, can_assign }: Props) {
    const [assigning, setAssigning] = useState(false);
    return (
        <AppLayout title="دانشنامه">
            <PageHeader title="دانشنامه" subtitle="باید و نبایدها، روش‌ها و متریال مطب و هر پزشک. موارد ضروری را بخوانید و تأیید کنید." />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <BookCard line={clinic} />
                {doctors.map((d) => <BookCard key={d.doctor!.id} line={d} />)}
            </div>
            {!doctors.length && !can_assign && (
                <p className="mt-3 text-[13px] text-muted">دانشنامهٔ هر پزشک وقتی اینجا می‌آید که مدیر مطب شما را دستیار آن پزشک کند.</p>
            )}
            {can_assign && (
                <Card className="mt-6" title="دستیارهای پزشکان" actions={<button type="button" className="btn-secondary" onClick={() => setAssigning(true)}><UserPlus size={16} />اختصاص دستیار</button>}>
                    {assignments.length ? (
                        <ul className="divide-y divide-line">
                            {assignments.map((a) => (
                                <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                                    <span className="min-w-0 flex-1"><span className="font-medium">{a.assistant.name}</span><span className="text-muted"> با </span><Link href={route('knowledge.doctor', a.doctor.id)} className="text-brand-700">{a.doctor.name}</Link></span>
                                    <ProgressLine p={a.progress} who="theirs" />
                                    <EndButton id={a.id} who={`${a.assistant.name} با ${a.doctor.name}`} />
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <EmptyState title="هنوز دستیاری به پزشکی اختصاص نیافته است.">با «اختصاص دستیار»، دانشنامهٔ پزشک برای دستیار باز می‌شود و موارد ضروری‌اش در «کارهای من» او می‌آید.</EmptyState>
                    )}
                </Card>
            )}
            {assigning && <AssignForm doctors={doctors.map((d) => d.doctor!)} choices={assistant_choices} onClose={() => setAssigning(false)} />}
        </AppLayout>
    );
}

function BookCard({ line }: { line: BookLine }) {
    const href = line.doctor ? route('knowledge.doctor', line.doctor.id) : route('knowledge.clinic');
    const empty = !line.card && !line.notes;
    return (
        <Link href={href} className="press card flex flex-col gap-2 p-4 text-right">
            <span className="flex items-center gap-2 font-semibold">
                {line.doctor ? <Stethoscope size={18} className="shrink-0 text-brand-700" /> : <Building2 size={18} className="shrink-0 text-brand-700" />}
                <span className="truncate">{line.doctor ? line.doctor.name : 'دانشنامهٔ مطب'}</span>
            </span>
            <span className="text-[13px] text-muted">
                {empty ? (line.can_edit ? 'هنوز خالی است؛ با کارت باید و نباید شروع کنید.' : 'هنوز چیزی نوشته نشده است.') : `کارت: ${faNum(line.card)} مورد · نکته: ${faNum(line.notes)}`}
            </span>
            {line.mine && <ProgressLine p={line.mine} />}
        </Link>
    );
}

/** «پایان اختصاص»: the assistant no longer works with the doctor; their reading task for that book closes. */
export function EndButton({ id, who }: { id: number; who: string }) {
    const end = () => {
        if (window.confirm(`اختصاص ${who} پایان یابد؟`)) router.post(route('knowledge.unassign', id), {}, { preserveScroll: true });
    };
    return <button type="button" className="btn-ghost text-[13px]" onClick={end} aria-label={`پایان اختصاص ${who}`}><X size={16} />پایان اختصاص</button>;
}

function AssignForm({ doctors, choices, onClose }: { doctors: Array<{ id: number; name: string }>; choices: Choice[]; onClose: () => void }) {
    const form = useForm({ doctor_id: doctors[0]?.id ?? 0, assistant_id: choices[0]?.id ?? 0 });
    const submit = () => form.post(route('knowledge.assign', form.data.doctor_id), { preserveScroll: true, onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title="اختصاص دستیار به پزشک">
            {!doctors.length || !choices.length ? (
                <p className="text-[13px] text-muted">{!doctors.length ? 'مطب پزشک فعالی ندارد.' : 'کارمند فعالی برای دستیاری نیست؛ اول در تنظیمات همکاران او را اضافه کنید.'}</p>
            ) : (
                <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                    <Field label="پزشک"><select className="input" value={form.data.doctor_id} onChange={(e) => form.setData('doctor_id', Number(e.target.value))}>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
                    <Field label="دستیار" error={form.errors.assistant_id} hint="اگر هنوز موارد ضروری پزشک را نخوانده باشد، اختصاص انجام می‌شود و کار خواندن در «کارهای من» او می‌آید.">
                        <select className="input" value={form.data.assistant_id} onChange={(e) => form.setData('assistant_id', Number(e.target.value))}>{choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                    </Field>
                    <div className="flex gap-2">
                        <button type="submit" className="btn-primary" disabled={form.processing}><Book size={16} />اختصاص</button>
                        <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                    </div>
                </form>
            )}
        </Modal>
    );
}
