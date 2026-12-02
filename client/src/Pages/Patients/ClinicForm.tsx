/**
 * One copy of a clinic form in a patient's record (decisions/0331). While it is open, the desk hands the clinic's
 * tablet to the patient to fill and sign here; once filled, it shows the answers and prints on the clinic's page.
 * Opening a filled copy is audited by the server.
 */
import { Link, useForm, usePage } from '@inertiajs/react';
import { emptyAnswers, FormAnswersView, FormQuestions, type Answers } from '@/Components/forms/FormFields';
import { Badge, Card, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime } from '@/lib/format';
import { ArrowRight, Loader2, Printer, Send } from '@/lib/icons';
import type { SharedProps } from '@/types';
import type { FormField } from '../../../../shared/forms';

interface Copy {
    id: number;
    title: string;
    intro: string | null;
    fields: FormField[];
    state: 'open' | 'filled' | 'expired';
    filled_at: string | null;
    filled_via: 'link' | 'desk' | null;
    answers: Answers | null;
    patient: { id: number; name: string };
    clinic: string;
}

const VIA = { link: 'با لینک', desk: 'در مطب' };

export default function PatientFormPage({ form: copy }: { form: Copy }) {
    const { errors } = usePage<SharedProps>().props;
    const form = useForm<Answers>(emptyAnswers(copy.fields));
    const back = <Link href={`${route('patients.show', copy.patient.id)}?tab=documents`} className="btn-ghost"><ArrowRight size={18} />پرونده</Link>;
    return (
        <AppLayout title={`${copy.title} · ${copy.patient.name}`}>
            <div className="print:hidden">
                <PageHeader title={copy.title} subtitle={copy.patient.name}
                    actions={<>{back}{copy.answers && <button type="button" className="btn-primary" onClick={() => window.print()}><Printer size={18} />چاپ</button>}</>} />
            </div>
            <Card>
                <div className="mx-auto grid max-w-2xl gap-4">
                    <div className="hidden print:block">
                        <p className="text-[13px] text-muted">{copy.clinic}</p>
                        <h2 className="text-lg font-bold">{copy.title}</h2>
                        <p className="text-[14px]">{copy.patient.name}</p>
                    </div>
                    {copy.answers ? (
                        <>
                            <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted"><Badge tone="ok">پر شد</Badge>{faDateTime(copy.filled_at)}{copy.filled_via && ` · ${VIA[copy.filled_via]}`}</p>
                            <FormAnswersView fields={copy.fields} answers={copy.answers} />
                        </>
                    ) : copy.state === 'expired' ? (
                        <p className="text-[14px]">مهلت لینک این فرم تمام شد و بیمار آن را پر نکرد. از پرونده فرم تازه بفرستید یا در مطب پر کنید.</p>
                    ) : (
                        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(`/patients/${copy.patient.id}/forms/${copy.id}`, { preserveScroll: true }); }}>
                            <p className="text-[13px] text-muted">{copy.intro || 'تبلت را به بیمار بدهید تا پرسش‌ها را پر کند و امضا کند.'}</p>
                            {errors.form && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{errors.form}</p>}
                            <FormQuestions fields={copy.fields} answers={form.data} onChange={(k, a) => form.setData(k, a)} errors={form.errors as Record<string, string | undefined>} />
                            <button type="submit" className="btn-primary min-h-11" disabled={form.processing}>{form.processing ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}ثبت فرم</button>
                        </form>
                    )}
                </div>
            </Card>
        </AppLayout>
    );
}
