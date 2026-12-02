/**
 * What a letter's recipient sees after opening its link (/l/<token>, decisions/0088). Before a code:
 * only the clinic's name and a code form (by SMS to the recipient's mobile, or read out by the
 * clinic). After it: the letter, the requested work with every tooth in words, the attachments, and
 * the read-back form when the clinic asked for one, and the reply form when the letter waits for an
 * answer (decisions/0089). No sign-in; the link and the code are the permission.
 */
import { useForm, usePage } from '@inertiajs/react';
import ToothPicker from '@/Components/clinical/ToothPicker';
import LetterChart, { type LetterChartData } from '@/Components/letters/LetterChart';
import LetterReplyShown, { type Reply } from '@/Components/letters/LetterReplyShown';
import ReadBackForm from '@/Components/letters/ReadBackForm';
import ReplyForm, { type ReplyChoices } from '@/Components/letters/ReplyForm';
import GuestLayout from '@/Layouts/GuestLayout';
import { faDateTime, toPersianDigits } from '@/lib/format';
import { CheckCircle2, FileText, Phone, ShieldCheck } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Letter {
    subject: string;
    body: string;
    purpose_label: string;
    recipient: { name: string | null; specialty: string | null };
    attachments: Array<{ id: number; title: string }>;
    request: { sentences: string[]; teeth: Array<{ fdi: number; words: string }> };
    /** The patient's chart as the letter was sent with it (decisions/0322). */
    chart: LetterChartData | null;
    clinician: { name: string } | null;
    sent: { at: string } | null;
    acknowledged: { at: string; name: string } | null;
    reply: Reply | null;
}

interface Props {
    token: string;
    clinic: { name: string; phone: string | null };
    sms_to: string | null;
    letter: Letter | null;
    read_back: { teeth_count: number } | null;
    reply_choices: ReplyChoices | null;
}

/** The page's notices; once the letter is open each form shows its own errors. */
function Notices({ showErrors }: { showErrors: boolean }) {
    const { flash, errors } = usePage<SharedProps>().props;
    const error = Object.values(errors)[0];
    return (
        <>
            {flash.success && <p role="status" className="mt-4 rounded-xl bg-mint px-3 py-2 text-[13px] text-mint-ink">{flash.success}</p>}
            {showErrors && error && <p role="alert" className="mt-4 rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{error}</p>}
        </>
    );
}

/** The code form: ask for an SMS code, or type the one the clinic read out. */
function CodeForm({ token, sms_to }: Pick<Props, 'token' | 'sms_to'>) {
    const form = useForm({ code: '' });
    const askCode = useForm({});
    return (
        <div className="mt-4 grid gap-3">
            <p className="text-[14px]">این نامه محرمانه است. برای باز کردنش کد یک‌بارمصرف را وارد کنید.</p>
            {sms_to && <button type="button" className="btn-secondary min-h-11" disabled={askCode.processing} onClick={() => askCode.post(`/l/${token}/code`, { preserveScroll: true })}><ShieldCheck size={18} />پیامک کد به <span className="ltr">{toPersianDigits(sms_to)}</span></button>}
            <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); form.post(`/l/${token}/verify`, { preserveScroll: true }); }}>
                <label className="text-[13px] text-muted" htmlFor="code">کد شش‌رقمی{sms_to ? '' : ' (از مطب بگیرید)'}</label>
                <input id="code" className="input ltr min-h-11 text-center text-lg tracking-widest" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={form.data.code} onChange={(e) => form.setData('code', e.target.value)} />
                <button type="submit" className="btn-primary min-h-11" disabled={form.processing}>باز کردن نامه</button>
            </form>
        </div>
    );
}

function Opened({ token, letter, read_back, reply_choices }: { token: string; letter: Letter; read_back: Props['read_back']; reply_choices: Props['reply_choices'] }) {
    const to = [letter.recipient.name, letter.recipient.specialty].filter(Boolean).join('، ');
    return (
        <article className="mt-4 grid gap-4 text-[14px] leading-8">
            <h2 className="text-lg font-bold">{letter.subject}</h2>
            {to && <p className="text-muted">به: {to}</p>}
            <p className="whitespace-pre-line">{letter.body}</p>
            {!!letter.request.sentences.length && (
                <section>
                    <p className="font-medium">کار درخواستی</p>
                    <ol className="list-decimal ps-5">{letter.request.sentences.map((s, i) => <li key={i}>{s}</li>)}</ol>
                    {!!letter.request.teeth.length && (
                        <>
                            {letter.chart?.view === 'normal'
                                ? <LetterChart chart={letter.chart} label="دندان‌ها" />
                                : <ToothPicker readOnly label="دندان‌ها" value={letter.request.teeth.map((t) => t.fdi)} onChange={() => undefined} />}
                            <ul className="mt-2 text-[13px]">{letter.request.teeth.map((t) => <li key={t.fdi}>{t.words}</li>)}</ul>
                        </>
                    )}
                </section>
            )}
            {letter.chart?.view === 'perio' && (
                <section>
                    <p className="font-medium">چارت پریو</p>
                    <LetterChart chart={letter.chart} label="چارت پریوی بیمار" />
                </section>
            )}
            {!!letter.attachments.length && (
                <section>
                    <p className="font-medium">مدارک پیوست</p>
                    <ul className="grid gap-1">{letter.attachments.map((a) => <li key={a.id}><a className="inline-flex items-center gap-1 text-brand-700 underline" href={`/l/${token}/documents/${a.id}`} target="_blank" rel="noreferrer"><FileText size={16} />{a.title}</a></li>)}</ul>
                </section>
            )}
            {letter.clinician && <p className="text-[13px] text-muted">{letter.clinician.name}{letter.sent ? ` · ${faDateTime(letter.sent.at)}` : ''}</p>}
            {letter.acknowledged ? (
                <p className="flex items-center gap-2 text-ok"><CheckCircle2 size={18} />{letter.acknowledged.name} در {faDateTime(letter.acknowledged.at)} تأیید کرد.</p>
            ) : (
                read_back && <ReadBackForm action={`/l/${token}/acknowledge`} count={read_back.teeth_count} />
            )}
            {letter.reply && <LetterReplyShown reply={letter.reply} />}
            {reply_choices && <ReplyForm action={`/l/${token}/reply`} choices={reply_choices} />}
        </article>
    );
}

export default function LetterPublic({ token, clinic, sms_to, letter, read_back, reply_choices }: Props) {
    return (
        <GuestLayout title="نامهٔ مطب">
            <p className="text-[13px] text-muted">{clinic.name}</p>
            {letter ? <Opened token={token} letter={letter} read_back={read_back} reply_choices={reply_choices} /> : <CodeForm token={token} sms_to={sms_to} />}
            <Notices showErrors={!letter} />
            {clinic.phone && <a className="btn-ghost mt-3 min-h-11 w-full" href={`tel:${clinic.phone}`}><Phone size={18} /><span className="ltr">{toPersianDigits(clinic.phone)}</span></a>}
        </GuestLayout>
    );
}
