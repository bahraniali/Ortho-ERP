/**
 * One letter (phase 6.1, decisions/0086). While a draft: its recipient, subject, body, attachments
 * and signing doctor can change; the doctor sends it, and from then on it is locked. A printable page
 * opens in a new tab.
 */
import { Link, router, useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import ToothPicker from '@/Components/clinical/ToothPicker';
import LetterReplyShown, { type Reply } from '@/Components/letters/LetterReplyShown';
import ReadBackForm from '@/Components/letters/ReadBackForm';
import ReplyForm, { type ReplyChoices } from '@/Components/letters/ReplyForm';
import type { ActionDef } from '@/Components/clinical/types';
import WorkPicker, { type LetterWork, type RequestItem } from '@/Components/letters/WorkPicker';
import LetterChart, { letterPicture, type LetterChartData } from '@/Components/letters/LetterChart';
import type { ChartView } from '@/lib/chartView';
import RecipientPicker from '@/Components/letters/RecipientPicker';
import { Badge, Card, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ChartPatient, usePrintableChart } from '@/lib/chartPatient';
import { ask } from '@/lib/confirm';
import { faDateTime } from '@/lib/format';
import { Check, Copy, Printer, Send, ShieldCheck, X } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Letter {
    id: number;
    status: string;
    status_label: string;
    purpose_label: string;
    patient: { id: number; name: string };
    treatment: { id: number; service: string } | null;
    recipient: { kind: string; kind_label: string; name: string | null; specialty: string | null; mobile: string | null; staff_id: number | null; colleague: string | null };
    subject: string;
    body: string;
    frame: { subject: string; body: string } | null;
    attachments: Array<{ id: number; title: string }>;
    request: { items: RequestItem[]; sentences: string[]; teeth: Array<{ fdi: number; words: string }> };
    /** The patient's chart on the letter (decisions/0322); null when there is none to show. */
    chart: LetterChartData | null;
    chart_view: ChartView;
    reply_label: string;
    requires_ack: boolean;
    clinician: { id: number; name: string } | null;
    sent: { at: string; by: string | null; method: string | null } | null;
    opened_at: string | null;
    acknowledged: { at: string; name: string } | null;
    reply: Reply | null;
    reply_kind: string;
    closed: { at: string; reason: string | null } | null;
}
interface Props { letter: Letter; documents: Array<{ id: number; title: string }>; staff: Array<{ id: number; name: string; clinician: boolean }>; request_actions: ActionDef[]; request_specialties: Record<string, string | null>; can_send: boolean; link: string | null; addressee: boolean; read_back_teeth: number | null; reply_choices: ReplyChoices | null }

/**
 * «کار درخواستی» (decisions/0087, 0201): what the recipient is asked to do, teeth first on the arch. The
 * letter's «{کار}» follows it; the server checks every item, the page only collects them.
 */
function RequestEditor({ letter, work }: { letter: Letter; work: LetterWork }) {
    const form = useForm({ items: letter.request.items });
    return (
        <Card title="کار درخواستی" actions={<span className="text-[12px] text-muted">هر دندان با شماره، نام و روی نقشه نوشته می‌شود</span>}>
            <div className="grid gap-4">
                <WorkPicker work={work} value={form.data.items} onChange={(items) => form.setData('items', items)} errors={form.errors as Record<string, string>} />
                <div className="flex justify-end">
                    <button type="button" className="btn-primary" disabled={form.processing || !form.isDirty} onClick={() => form.put(route('letters.request', letter.id), { preserveScroll: true })}><Check size={16} />ذخیرهٔ درخواست</button>
                </div>
            </div>
        </Card>
    );
}

/** The request as sent: each item in words, each tooth by number and place, and the chart the letter carries. */
function RequestShown({ request, chart }: { request: Letter['request']; chart: Letter['chart'] }) {
    if (!request.items.length) return null;
    return (
        <Card title="کار درخواستی">
            <div className="grid gap-3 text-[14px]">
                <ol className="list-decimal ps-5">{request.sentences.map((s, i) => <li key={i}>{s}</li>)}</ol>
                {!!request.teeth.length && (chart?.view === 'normal'
                    ? <LetterChart chart={chart} label="دندان‌های درخواستی" />
                    : <ToothPicker readOnly label="دندان‌های درخواستی" value={request.teeth.map((t) => t.fdi)} onChange={() => undefined} />)}
            </div>
        </Card>
    );
}

/** «چارت پریو» of a letter whose template asks for it (decisions/0322). */
function PerioShown({ chart }: { chart: Letter['chart'] }) {
    if (chart?.view !== 'perio') return null;
    return <Card title="چارت پریو"><LetterChart chart={chart} label="چارت پریوی بیمار" /></Card>;
}

function DraftForm({ letter, documents, staff }: Pick<Props, 'letter' | 'documents' | 'staff'>) {
    const form = useForm({
        recipient_name: letter.recipient.name ?? '',
        recipient_specialty: letter.recipient.specialty ?? '',
        recipient_mobile: letter.recipient.mobile ?? '',
        recipient_staff_id: letter.recipient.staff_id,
        subject: letter.frame?.subject ?? letter.subject,
        body: letter.frame?.body ?? letter.body,
        attachments: letter.attachments.map((a) => a.id),
        clinician_id: letter.clinician?.id ?? null,
    });
    const toggle = (id: number) => form.setData('attachments', form.data.attachments.includes(id) ? form.data.attachments.filter((x) => x !== id) : [...form.data.attachments, id]);
    const internal = letter.recipient.kind === 'internal';
    return (
        <Card title="پیش‌نویس نامه">
            <div className="grid gap-4">
                {internal ? (
                    <Field label="همکار گیرنده" error={form.errors.recipient_staff_id ?? form.errors.recipient_name}>
                        <select className="input" value={form.data.recipient_staff_id ?? ''} onChange={(e) => form.setData('recipient_staff_id', e.target.value ? Number(e.target.value) : null)}>
                            <option value="">انتخاب کنید</option>
                            {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                    </Field>
                ) : (
                    <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="نام گیرنده" error={form.errors.recipient_name} hint={<Link href={route('colleagues.index')} className="underline">پزشکان همکار</Link>}>
                            <RecipientPicker
                                value={form.data.recipient_name}
                                onChange={(name) => form.setData('recipient_name', name)}
                                onPick={(c) => form.setData((d) => ({ ...d, recipient_name: c.name, recipient_specialty: c.specialty ?? d.recipient_specialty, recipient_mobile: c.mobile ?? d.recipient_mobile }))}
                            />
                        </Field>
                        <Field label="رشته یا تخصص" error={form.errors.recipient_specialty}><input className="input" value={form.data.recipient_specialty} onChange={(e) => form.setData('recipient_specialty', e.target.value)} /></Field>
                        <Field label="همراه گیرنده" hint="برای فرستادن پیوند امن در قدم بعد" error={form.errors.recipient_mobile}><input className="input ltr" inputMode="tel" value={form.data.recipient_mobile} onChange={(e) => form.setData('recipient_mobile', e.target.value)} /></Field>
                    </div>
                )}
                <Field label="پزشک امضاکننده" error={form.errors.clinician_id}>
                    <select className="input" value={form.data.clinician_id ?? ''} onChange={(e) => form.setData('clinician_id', e.target.value ? Number(e.target.value) : null)}>
                        <option value="">انتخاب کنید</option>
                        {staff.filter((s) => s.clinician).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                </Field>
                <p className="text-[12px] text-muted">«{'{کار}'}» در موضوع و متن، خودش از «کار درخواستی» پر می‌شود؛ امضا، نام مطب و تاریخ را برگهٔ چاپی می‌گذارد.</p>
                <Field label="موضوع" error={form.errors.subject}><input className="input" value={form.data.subject} onChange={(e) => form.setData('subject', e.target.value)} /></Field>
                <Field label="متن" error={form.errors.body ?? (form.errors as Record<string, string>).letter}><textarea className="input min-h-56 leading-8" value={form.data.body} onChange={(e) => form.setData('body', e.target.value)} /></Field>
                <Field label="مدارک پیوست" hint="گیرنده فقط همین مدارک را می‌بیند" error={form.errors.attachments}>
                    {documents.length ? (
                        <div className="grid gap-1 sm:grid-cols-2">
                            {documents.map((d) => (
                                <label key={d.id} className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={form.data.attachments.includes(d.id)} onChange={() => toggle(d.id)} />{d.title}</label>
                            ))}
                        </div>
                    ) : <p className="text-[13px] text-muted">مدرکی در پروندهٔ بیمار نیست.</p>}
                </Field>
                <div className="flex justify-end">
                    <button type="button" className="btn-primary" disabled={form.processing || !form.isDirty} onClick={() => form.put(route('letters.update', letter.id), { preserveScroll: true })}><Check size={16} />ذخیرهٔ پیش‌نویس</button>
                </div>
            </div>
        </Card>
    );
}

function Locked({ letter }: { letter: Letter }) {
    const to = [letter.recipient.colleague, letter.recipient.name, letter.recipient.specialty].filter(Boolean).join('، ');
    return (
        <Card title={letter.subject}>
            <div className="grid gap-3 text-[14px] leading-8">
                {to && <p className="text-muted">به: {to}</p>}
                <p className="whitespace-pre-line">{letter.body}</p>
                {!!letter.attachments.length && (
                    <div><p className="font-medium">مدارک پیوست</p><ul className="list-disc ps-5 text-[13px]">{letter.attachments.map((a) => <li key={a.id}>{a.title}</li>)}</ul></div>
                )}
                {letter.sent && <p className="text-[12px] text-muted">ارسال در {faDateTime(letter.sent.at)}{letter.sent.by ? ` توسط ${letter.sent.by}` : ''}</p>}
            </div>
        </Card>
    );
}

/**
 * Closing a sent letter (decisions/0089): an answered letter or one needing no reply closes at once;
 * one still waiting for its reply needs a reason, so an unanswered referral never vanishes silently.
 */
function Closing({ letter }: { letter: Letter }) {
    const form = useForm({ reason: '' });
    if (letter.closed) return <p className="text-[13px] text-muted">نامه در {faDateTime(letter.closed.at)} بسته شد{letter.closed.reason ? `: ${letter.closed.reason}` : '.'}</p>;
    if (letter.status === 'cancelled') return null;
    const waiting = letter.reply_kind !== 'none' && !letter.reply;
    const submit = () => form.post(route('letters.close', letter.id), { preserveScroll: true });
    return (
        <Card title="بستن نامه">
            <div className="grid gap-3 text-[14px]">
                {waiting ? (
                    <Field label="دلیل بستن بدون پاسخ" error={form.errors.reason}>
                        <input className="input" placeholder="مثلاً بیمار به پزشک دیگری رفت" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} />
                    </Field>
                ) : (
                    <p className="text-[13px] text-muted">{letter.reply ? 'پاسخ رسیده است؛ پس از بررسی، نامه را ببندید.' : 'این نامه پاسخی نمی‌خواهد.'}</p>
                )}
                <button type="button" className="btn-secondary justify-self-start" disabled={form.processing} onClick={submit}><Check size={16} />بستن نامه</button>
                {(form.errors as Record<string, string>).letter && <p className="text-[13px] text-bad">{(form.errors as Record<string, string>).letter}</p>}
            </div>
        </Card>
    );
}

/**
 * A letter sent by link (decisions/0088): the link to pass on, a one-time code to read out over the
 * phone when SMS does not reach the recipient, and whether they opened and confirmed it.
 */
function LinkCard({ letter, link }: { letter: Letter; link: string }) {
    const { flash } = usePage<SharedProps>().props;
    const [copied, setCopied] = useState(false);
    return (
        <Card title="پیوند امن گیرنده">
            <div className="grid gap-3 text-[14px]">
                <p className="text-[13px] text-muted">گیرنده نامه را با این پیوند و یک کد یک‌بارمصرف باز می‌کند؛ کد به همراه گیرنده پیامک می‌شود یا شما تلفنی می‌خوانید.</p>
                <div className="flex flex-wrap items-center gap-2">
                    <code className="ltr min-w-0 flex-1 truncate rounded-xl bg-canvas px-3 py-2 text-[12px]">{link}</code>
                    <button type="button" className="btn-ghost min-h-10" onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true))}><Copy size={16} />{copied ? 'کپی شد' : 'کپی'}</button>
                    <button type="button" className="btn-secondary min-h-10" onClick={() => router.post(route('letters.access_code', letter.id), {}, { preserveScroll: true })}><ShieldCheck size={16} />کد برای تلفن</button>
                </div>
                {flash.letter_code && <p role="status" className="rounded-xl bg-brand-50 px-3 py-2">کد یک‌بارمصرف (۱۵ دقیقه): <b className="ltr text-lg tracking-widest">{flash.letter_code}</b></p>}
                <p className="text-[13px]">
                    {letter.opened_at ? `گیرنده نامه را در ${faDateTime(letter.opened_at)} باز کرد.` : 'گیرنده هنوز نامه را باز نکرده است.'}
                    {letter.acknowledged && ` ${letter.acknowledged.name} در ${faDateTime(letter.acknowledged.at)} کار درخواستی را بازخوانی و تأیید کرد.`}
                    {letter.requires_ack && !letter.acknowledged && ' تأیید بازخوانی هنوز نرسیده است.'}
                </p>
            </div>
        </Card>
    );
}

export default function LetterShow({ letter, documents, staff, request_actions, request_specialties, can_send, link, addressee, read_back_teeth, reply_choices }: Props) {
    const draft = letter.status === 'draft';
    // A draft printed from here shows the patient's chart, not the old arch (decisions/0326).
    usePrintableChart(letter.patient.id, letter.chart_view, draft && !letter.chart && (letter.chart_view === 'perio' || letter.request.teeth.length > 0), ['letter']);
    const internal = letter.recipient.kind === 'internal';
    const send = async (method: 'print' | 'link') =>
        (await ask(method === 'link' ? 'نامه با پیوند امن ارسال شود؟ پس از ارسال دیگر تغییر نمی‌کند.' : internal ? 'نامه برای همکار فرستاده شود؟ پس از ارسال دیگر تغییر نمی‌کند.' : 'نامه چاپی/حضوری ارسال شود؟ پس از ارسال دیگر تغییر نمی‌کند.')) &&
        router.post(route('letters.send', letter.id), { method, picture: letter.chart_view === 'perio' || letter.request.teeth.length ? await letterPicture(letter.patient.id, letter.chart_view) : null }, { preserveScroll: true });
    const cancel = async () => (await ask('این پیش‌نویس لغو شود؟')) && router.post(route('letters.cancel', letter.id), {}, { preserveScroll: true });
    return (
        <ChartPatient patientId={letter.patient.id}>
            <AppLayout title={letter.subject}>
                <PageHeader
                    title={<Link href={route('patients.show', letter.patient.id)} className="hover:text-brand-700">{letter.patient.name}</Link>}
                    subtitle={[letter.purpose_label, letter.treatment?.service, letter.recipient.kind_label, letter.reply_label, letter.requires_ack ? 'با تأیید بازخوانی' : null].filter(Boolean).join('، ')}
                    actions={
                        <span className="flex flex-wrap gap-2">
                            <Badge tone={draft ? 'warn' : 'brand'}>{letter.status_label}</Badge>
                            <a href={route('letters.print', letter.id)} target="_blank" rel="noreferrer" className="btn-secondary"><Printer size={16} />چاپ</a>
                            {draft && <button type="button" className="btn-ghost" onClick={cancel}><X size={16} />لغو</button>}
                            {draft && can_send && <button type="button" className={internal ? 'btn-primary' : 'btn-secondary'} onClick={() => send('print')}><Send size={16} />{internal ? 'ارسال به همکار' : 'ارسال چاپی'}</button>}
                            {draft && can_send && !internal && <button type="button" className="btn-primary" onClick={() => send('link')}><ShieldCheck size={16} />ارسال با پیوند امن</button>}
                        </span>
                    }
                />
                {draft && !can_send && <p className="mb-4 rounded-xl border border-line bg-canvas px-4 py-3 text-[13px] text-muted">نامه را پزشکِ امضاکننده‌اش ارسال می‌کند{letter.clinician ? ` (${letter.clinician.name})` : ''}.</p>}
                <div className="grid gap-5">
                    {draft ? <DraftForm letter={letter} documents={documents} staff={staff} /> : <Locked letter={letter} />}
                    {draft ? <RequestEditor letter={letter} work={{ actions: request_actions, specialties: request_specialties }} /> : <RequestShown request={letter.request} chart={letter.chart} />}
                    <PerioShown chart={letter.chart} />
                    {link && <LinkCard letter={letter} link={link} />}
                    {addressee && read_back_teeth !== null && <Card title="برای شما"><ReadBackForm action={route('letters.read_back', letter.id)} count={read_back_teeth} withName={false} /></Card>}
                    {letter.reply && <LetterReplyShown reply={letter.reply} />}
                    {addressee && reply_choices && <Card title="پاسخ به همکار"><ReplyForm action={route('letters.reply', letter.id)} choices={reply_choices} withName={false} /></Card>}
                    {!draft && !addressee && <Closing letter={letter} />}
                </div>
            </AppLayout>
        </ChartPatient>
    );
}
