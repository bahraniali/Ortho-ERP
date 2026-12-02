/**
 * «بیمار جدید» and «ویرایش پرونده». A new record says at once when it may be someone already on file (same mobile, or
 * the same national code by its keyed hash), with «همین بیمار است» to open that record; for a patient under 18 it
 * takes the guardian (name, mobile, relation, «ولی قانونی») with the record, since a minor's contract code goes only
 * to a guardian (decisions/0299). Medical information is not typed here: it is the structured history on the record,
 * asked once (decisions/0299), and the patient app follows the treatment, offered at its start (decisions/0289, 0299).
 */
import { Link, useForm } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import GuardiansEditor, { type Guardian } from '@/Components/patient/GuardiansEditor';
import { Card, ChoiceCards, Field, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum, toLatinDigits } from '@/lib/format';
import { getJson, isAbort } from '@/lib/http';
import { AlertTriangle, Loader2, Save } from '@/lib/icons';
import { toJalali } from '@/lib/jalali';

interface Patient { id: number; first_name: string; last_name: string; mobile: string | null; national_code: string | null; birth_date: string | null; gender: string | null; notes: string | null; notify_channel?: string | null }
interface Duplicate { id: number; name: string; mobile: string | null; file_no: number | null; by: 'mobile' | 'national_code' }

/** Whole years from a birth date (yyyy-mm-dd) to today; null without one. */
function yearsOld(birth: string): number | null {
    if (!birth) return null;
    return Math.floor((Date.now() - new Date(`${birth}T00:00:00Z`).getTime()) / (365.2425 * 86400_000));
}

export default function PatientForm({ patient, guardians = [] }: { patient: Patient | null; guardians?: Guardian[] }) {
    const form = useForm({
        first_name: patient?.first_name ?? '',
        last_name: patient?.last_name ?? '',
        mobile: patient?.mobile ?? '',
        national_code: patient?.national_code ?? '',
        birth_date: patient?.birth_date ?? '',
        gender: patient?.gender ?? null,
        notes: patient?.notes ?? '',
        notify_channel: (patient?.notify_channel ?? null) as string | null,
        guardian: { name: '', mobile: '', relation: '', is_legal: true },
    });
    const minor = !patient && (yearsOld(form.data.birth_date) ?? 99) < 18;
    const duplicates = useDuplicates(patient ? null : form.data.mobile, patient ? null : form.data.national_code);
    form.transform((d) => ({ ...d, guardian: minor ? d.guardian : null }));
    const submit = () => (patient ? form.put(route('patients.update', patient.id)) : form.post(route('patients.store')));
    const thisYear = toJalali(new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate()).jy;
    const errors = form.errors as Record<string, string>;
    const setGuardian = (patch: Partial<typeof form.data.guardian>) => form.setData('guardian', { ...form.data.guardian, ...patch });
    return (
        <AppLayout title={patient ? 'ویرایش پرونده' : 'بیمار جدید'}>
            <PageHeader title={patient ? `ویرایش ${patient.first_name} ${patient.last_name}` : 'بیمار جدید'} />
            <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
                <Card className="max-w-3xl">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="نام" error={form.errors.first_name}><input className="input" autoFocus value={form.data.first_name} onChange={(e) => form.setData('first_name', e.target.value)} /></Field>
                        <Field label="نام خانوادگی" error={form.errors.last_name}><input className="input" value={form.data.last_name} onChange={(e) => form.setData('last_name', e.target.value)} /></Field>
                        <Field label="موبایل" error={form.errors.mobile} hint="برای یادآوری نوبت و ورود بیمار به صفحهٔ بیمار."><input className="input ltr" inputMode="tel" value={form.data.mobile} onChange={(e) => form.setData('mobile', toLatinDigits(e.target.value))} /></Field>
                        <Field label="کد ملی" error={form.errors.national_code}><input className="input ltr" inputMode="numeric" maxLength={10} value={form.data.national_code} onChange={(e) => form.setData('national_code', toLatinDigits(e.target.value))} /></Field>
                        {duplicates.length > 0 && (
                            <div className="grid gap-2 rounded-xl border border-sun-ink/25 bg-sun px-4 py-3 text-[13px] sm:col-span-2" role="note">
                                <p className="flex items-center gap-2 font-medium text-warn"><AlertTriangle size={16} />شاید این بیمار پرونده دارد:</p>
                                <ul className="grid gap-1">
                                    {duplicates.map((d) => (
                                        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2">
                                            <span>{d.name}{d.file_no ? ` · پروندهٔ ${faNum(d.file_no)}` : ''} <span className="text-muted">({d.by === 'national_code' ? 'همین کد ملی' : 'همین موبایل'})</span></span>
                                            <Link href={route('patients.show', d.id)} className="btn-secondary min-h-9 text-[13px]">همین بیمار است</Link>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                        <Field label="تاریخ تولد" error={form.errors.birth_date}><JalaliDateInput optional value={form.data.birth_date} onChange={(v) => form.setData('birth_date', v)} minYear={thisYear - 90} maxYear={thisYear} /></Field>
                        <Field label="جنسیت" error={form.errors.gender}>
                            <ChoiceCards columns={2} size="sm" allowEmpty value={form.data.gender} onChange={(v) => form.setData('gender', v)} options={[{ value: 'female', label: 'زن' }, { value: 'male', label: 'مرد' }]} />
                        </Field>
                        {minor && (
                            <section className="grid gap-3 rounded-xl border border-brand-100 bg-brand-50/40 p-4 sm:col-span-2 sm:grid-cols-2" aria-label="ولی بیمار">
                                <p className="text-[13px] text-muted sm:col-span-2">بیمار زیر ۱۸ سال است: ولی را همین‌جا ثبت کنید؛ کد امضای طرح درمان و قرارداد برای او می‌رود.</p>
                                <Field label="نام ولی" error={errors['guardian.name']}><input className="input" value={form.data.guardian.name} onChange={(e) => setGuardian({ name: e.target.value })} /></Field>
                                <Field label="موبایل ولی" error={errors['guardian.mobile']}><input className="input ltr" inputMode="tel" value={form.data.guardian.mobile} onChange={(e) => setGuardian({ mobile: toLatinDigits(e.target.value) })} /></Field>
                                <Field label="نسبت" error={errors['guardian.relation']}><input className="input" placeholder="مادر، پدر…" value={form.data.guardian.relation} onChange={(e) => setGuardian({ relation: e.target.value })} /></Field>
                                <div className="flex items-end pb-2"><Toggle checked={form.data.guardian.is_legal} onChange={(v) => setGuardian({ is_legal: v })} label="ولی قانونی" /></div>
                            </section>
                        )}
                        {/* The patient's own channel for reminders and notices (decisions/0102). */}
                        <Field label="اعلان‌ها به بیمار" error={form.errors.notify_channel} hint="اگر بیمار راه خاصی خواست؛ وگرنه همان تنظیم مطب." className="sm:col-span-2">
                            <ChoiceCards columns={3} size="sm" value={form.data.notify_channel ?? ''} onChange={(v) => form.setData('notify_channel', v || null)} options={[{ value: '', label: 'تنظیم مطب' }, { value: 'app', label: 'اپلیکیشن بیمار' }, { value: 'message', label: 'بله یا پیامک' }]} />
                        </Field>
                        <Field label="یادداشت" error={form.errors.notes} className="sm:col-span-2" hint="حساسیت و بیماری‌ها در «سابقه پزشکی» پرونده ثبت می‌شوند."><textarea className="input min-h-20" value={form.data.notes} onChange={(e) => form.setData('notes', e.target.value)} /></Field>
                    </div>
                    <div className="mt-5 flex justify-end gap-2 border-t border-line pt-4">
                        <Link href={patient ? route('patients.show', patient.id) : route('patients.index')} className="btn-secondary">انصراف</Link>
                        <button className="btn-primary" disabled={form.processing}>{form.processing ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}ذخیره</button>
                    </div>
                </Card>
            </form>
            {patient && <div className="mt-5"><GuardiansEditor patientId={patient.id} guardians={guardians} /></div>}
        </AppLayout>
    );
}

/**
 * Records that may be the same person, asked of the server once the mobile is whole or the national code has its ten
 * digits, a moment after typing stops (patients.duplicates). Empty while editing a record.
 */
function useDuplicates(mobile: string | null, nationalCode: string | null): Duplicate[] {
    const [found, setFound] = useState<Duplicate[]>([]);
    const m = mobile && /^0?9\d{9}$/.test(mobile) ? mobile : '';
    const n = nationalCode && /^\d{10}$/.test(nationalCode) ? nationalCode : '';
    useEffect(() => {
        if (!m && !n) {
            setFound([]);
            return;
        }
        const stop = new AbortController();
        const timer = window.setTimeout(() => {
            getJson<Duplicate[]>(route('patients.duplicates', { mobile: m, national_code: n }), { signal: stop.signal }).then(setFound, (e) => { if (!isAbort(e)) setFound([]); });
        }, 300);
        return () => { window.clearTimeout(timer); stop.abort(); };
    }, [m, n]);
    return found;
}
