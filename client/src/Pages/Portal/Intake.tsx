/**
 * «فرم پیش‌پذیرش» as the patient sees it (/f/<token>, decisions/0106): no sign-in, the signed link is
 * the permission for this one form. It shows only the patient's first name and the clinic's name,
 * never anything already on the record; what is sent reaches the record only after staff review.
 */
import { useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { ChoiceCards, Field } from '@/Components/ui';
import GuestLayout from '@/Layouts/GuestLayout';
import { uploadFile } from '@/lib/http';
import { toLatinDigits } from '@/lib/format';
import { toJalali } from '@/lib/jalali';
import { CheckCircle2, Loader2, Send, Upload } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Question { code: string; label: string; hint: string | null; kind: 'yes_no' | 'text' }
interface Props {
    token: string;
    state: 'open' | 'submitted' | 'expired';
    clinic: string;
    first_name: string;
    questions: Question[];
    document_kinds: string[];
}
type Answer = { yes?: boolean | null; detail?: string | null };

/** The files a patient most often has at home; the rest go as «سایر». */
const UPLOADS: Array<{ kind: string; label: string }> = [
    { kind: 'opg', label: 'عکس OPG (رادیوگرافی پانورامیک)' },
    { kind: 'photos', label: 'عکس دندان‌ها یا لبخند' },
    { kind: 'other', label: 'سایر مدارک' },
];

export default function Intake({ token, state, clinic, first_name, questions, document_kinds }: Props) {
    const { errors } = usePage<SharedProps>().props;
    const thisYear = toJalali(new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate()).jy;
    const form = useForm({
        national_code: '',
        birth_date: '',
        gender: null as string | null,
        guardian: { name: '', mobile: '', relation: '' },
        medical: {} as Record<string, Answer>,
        note: '',
    });
    const answer = (code: string, a: Answer) => form.setData('medical', { ...form.data.medical, [code]: { ...form.data.medical[code], ...a } });

    if (state !== 'open') {
        return (
            <GuestLayout title="فرم پیش‌پذیرش">
                <p className="text-[13px] text-muted">{clinic}</p>
                {state === 'submitted' ? (
                    <p className="mt-3 flex items-center gap-2 text-[15px] text-ok"><CheckCircle2 size={20} />فرم شما رسید. سپاس، {first_name}.</p>
                ) : (
                    <p className="mt-3 text-[14px]">مهلت این فرم تمام شده است. برای لینک تازه با مطب تماس بگیرید.</p>
                )}
            </GuestLayout>
        );
    }

    return (
        <GuestLayout title="فرم پیش‌پذیرش">
            <p className="text-[13px] text-muted">{clinic}</p>
            <h2 className="mt-1 text-lg font-bold">{first_name} عزیز، خوش آمدید</h2>
            <p className="mt-1 text-[13px] text-muted">هر چه می‌دانید پر کنید؛ همهٔ موردها اختیاری است. مطب پیش از ثبت در پرونده آن را می‌بیند.</p>
            <form className="mt-4 grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(`/f/${token}`, { preserveScroll: true }); }}>
                {errors.form && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{errors.form}</p>}
                <Field label="کد ملی" error={form.errors.national_code}><input className="input ltr" inputMode="numeric" maxLength={10} value={form.data.national_code} onChange={(e) => form.setData('national_code', toLatinDigits(e.target.value))} /></Field>
                <Field label="تاریخ تولد" error={form.errors.birth_date}><JalaliDateInput optional value={form.data.birth_date} onChange={(v) => form.setData('birth_date', v)} minYear={thisYear - 90} maxYear={thisYear} /></Field>
                <Field label="جنسیت"><ChoiceCards columns={2} size="sm" allowEmpty value={form.data.gender} onChange={(v) => form.setData('gender', v)} options={[{ value: 'female', label: 'زن' }, { value: 'male', label: 'مرد' }]} /></Field>
                <fieldset className="grid gap-2 rounded-xl border border-line p-3">
                    <legend className="px-1 text-[13px] font-medium">همراه یا ولی (برای بیمار زیر ۱۸ سال)</legend>
                    <Field label="نام و نام خانوادگی" error={form.errors.guardian}><input className="input" value={form.data.guardian.name} onChange={(e) => form.setData('guardian', { ...form.data.guardian, name: e.target.value })} /></Field>
                    <Field label="موبایل"><input className="input ltr" inputMode="tel" value={form.data.guardian.mobile} onChange={(e) => form.setData('guardian', { ...form.data.guardian, mobile: toLatinDigits(e.target.value) })} /></Field>
                    <Field label="نسبت"><input className="input" placeholder="مادر، پدر…" value={form.data.guardian.relation} onChange={(e) => form.setData('guardian', { ...form.data.guardian, relation: e.target.value })} /></Field>
                </fieldset>
                {questions.length > 0 && (
                    <fieldset className="grid gap-3 rounded-xl border border-line p-3">
                        <legend className="px-1 text-[13px] font-medium">سابقهٔ پزشکی</legend>
                        {questions.map((q) => (
                            <div key={q.code} className="grid gap-1">
                                <p className="text-[14px]">{q.label}</p>
                                {q.kind === 'yes_no' ? (
                                    <ChoiceCards columns={2} size="sm" allowEmpty value={form.data.medical[q.code]?.yes === undefined || form.data.medical[q.code]?.yes === null ? null : form.data.medical[q.code]?.yes ? 'yes' : 'no'} onChange={(v) => answer(q.code, { yes: v === null ? null : v === 'yes' })} options={[{ value: 'yes', label: 'بله' }, { value: 'no', label: 'خیر' }]} />
                                ) : (
                                    <input className="input" value={form.data.medical[q.code]?.detail ?? ''} onChange={(e) => answer(q.code, { detail: e.target.value })} />
                                )}
                                {q.kind === 'yes_no' && form.data.medical[q.code]?.yes && <input className="input" placeholder="توضیح (اختیاری)" value={form.data.medical[q.code]?.detail ?? ''} onChange={(e) => answer(q.code, { detail: e.target.value })} />}
                            </div>
                        ))}
                    </fieldset>
                )}
                <fieldset className="grid gap-2 rounded-xl border border-line p-3">
                    <legend className="px-1 text-[13px] font-medium">مدارک (اگر دارید)</legend>
                    {UPLOADS.filter((u) => document_kinds.includes(u.kind)).map((u) => <UploadRow key={u.kind} token={token} kind={u.kind} label={u.label} />)}
                </fieldset>
                <Field label="چیزی که مطب باید بداند" error={form.errors.note}><textarea className="input min-h-20" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                <button type="submit" className="btn-primary min-h-11" disabled={form.processing}>{form.processing ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}فرستادن فرم</button>
            </form>
        </GuestLayout>
    );
}

/** One kind of file: pick, sent at once, and the count of files sent. */
function UploadRow({ token, kind, label }: { token: string; kind: string; label: string }) {
    const [sent, setSent] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const send = async (files: FileList | null) => {
        if (!files?.length) return;
        setBusy(true);
        setError(null);
        try {
            for (const f of Array.from(files)) {
                await uploadFile(`/f/${token}/documents?kind=${kind}`, f);
                setSent((n) => n + 1);
            }
        } catch {
            setError('فرستادن فایل نشد. دوباره امتحان کنید.');
        } finally {
            setBusy(false);
        }
    };
    return (
        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-xl bg-canvas px-3 text-[14px]">
            <span className="flex items-center gap-2">{busy ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}{label}</span>
            {sent > 0 && <span className="flex items-center gap-1 text-[13px] text-ok"><CheckCircle2 size={16} />{sent.toLocaleString('fa-IR')} فایل</span>}
            {error && <span className="text-[12px] text-bad">{error}</span>}
            <input type="file" accept="image/*,application/pdf" multiple className="sr-only" onChange={(e) => void send(e.target.files)} />
        </label>
    );
}
