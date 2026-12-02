/**
 * «ارتو» → همکاری با کلینیک (decisions/0032): the clinic ↔ doctor links on Ortho.ir. A clinic
 * manager asks a doctor by medical code; the doctor approves or rejects; either side ends a link.
 * Ortho.ir keeps its rule that a clinic left without an orthodontist stops taking bookings.
 */
import { router, useForm } from '@inertiajs/react';
import { Badge, Card, EmptyState, Field } from '@/Components/ui';
import OrthoIrShell, { type OrthoIrFrame, refusal } from '@/Components/OrthoIrShell';
import { ask } from '@/lib/confirm';
import { faDateOrText } from '@/lib/format';
import { Send } from '@/lib/icons';

interface Affiliation { id: string; clinicName?: string; clinicCity?: string; doctorName?: string; doctorMedicalCode?: string; status: 'pending' | 'approved' | 'rejected' | 'terminated'; requestedBy: 'clinic' | 'doctor'; requestedAt: string; message?: string; responseNote?: string }

const STATUS: Record<Affiliation['status'], { label: string; tone: 'gray' | 'brand' | 'ok' | 'bad' }> = {
    pending: { label: 'در انتظار پاسخ', tone: 'brand' },
    approved: { label: 'همکار', tone: 'ok' },
    rejected: { label: 'رد شد', tone: 'bad' },
    terminated: { label: 'پایان‌یافته', tone: 'gray' },
};

export default function OrthoIrAffiliations({ ortho, affiliations }: { ortho: OrthoIrFrame; affiliations?: Affiliation[] }) {
    const manager = ortho.me?.role === 'clinic_manager';
    const end = async (a: Affiliation) => {
        if (await ask(a.status === 'pending' ? 'درخواست پس گرفته شود؟' : 'همکاری در ارتو پایان یابد؟ کلینیکی که پزشک ارتودنتیست دیگری نداشته باشد، نوبت نمی‌گیرد.', { ok: 'تأیید', danger: true }))
            router.delete(route('ortho_ir.affiliations.destroy', a.id), { preserveScroll: true });
    };
    const respond = (a: Affiliation, action: 'approve' | 'reject') => router.post(route('ortho_ir.affiliations.respond', a.id), { action }, { preserveScroll: true });
    return (
        <OrthoIrShell ortho={ortho} title="همکاری با کلینیک‌ها">
            {affiliations && (
                <div className="grid max-w-3xl gap-5">
                    {manager && <RequestCard />}
                    <Card padded={affiliations.length === 0}>
                        {affiliations.length === 0 ? <EmptyState title="همکاری‌ای ثبت نشده است">{manager ? 'برای افزودن ارتودنتیست به کلینیک، شمارهٔ نظام پزشکی او را بالا وارد کنید.' : 'وقتی کلینیکی از شما دعوت به همکاری کند، اینجا می‌آید.'}</EmptyState> : (
                            <ul className="divide-y divide-line">
                                {affiliations.map((a) => (
                                    <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                                        <div className="min-w-0 flex-1">
                                            <div className="font-medium">{manager ? a.doctorName : a.clinicName}{!manager && a.clinicCity && <span className="ms-2 text-[13px] text-muted">{a.clinicCity}</span>}</div>
                                            <div className="text-[12px] text-muted">{faDateOrText(a.requestedAt)} · {a.requestedBy === 'clinic' ? 'درخواست کلینیک' : 'درخواست پزشک'}</div>
                                            {a.message && <p className="mt-1 text-[13px]">{a.message}</p>}
                                        </div>
                                        <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
                                        {!manager && a.status === 'pending' && a.requestedBy === 'clinic' && (
                                            <>
                                                <button type="button" className="btn-primary text-[13px]" onClick={() => respond(a, 'approve')}>می‌پذیرم</button>
                                                <button type="button" className="btn-ghost text-[13px] text-bad" onClick={() => respond(a, 'reject')}>نه</button>
                                            </>
                                        )}
                                        {(a.status === 'approved' || (a.status === 'pending' && (a.requestedBy === 'clinic') === manager)) && (
                                            <button type="button" className="btn-ghost text-[13px] text-bad" onClick={() => end(a)}>{a.status === 'pending' ? 'پس گرفتن' : 'پایان همکاری'}</button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Card>
                </div>
            )}
        </OrthoIrShell>
    );
}

function RequestCard() {
    const form = useForm({ medicalCode: '', message: '' });
    return (
        <Card title="دعوت از ارتودنتیست">
            <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
                <Field label="شمارهٔ نظام پزشکی" error={form.errors.medicalCode}><input className="input ltr" inputMode="numeric" value={form.data.medicalCode} onChange={(e) => form.setData('medicalCode', e.target.value)} /></Field>
                <Field label="پیام (اختیاری)" error={form.errors.message}><input className="input" value={form.data.message} onChange={(e) => form.setData('message', e.target.value)} /></Field>
            </div>
            <div className="mt-4 flex items-center justify-end gap-3">
                {refusal(form.errors) && <p className="text-bad">{refusal(form.errors)}</p>}
                <button type="button" className="btn-primary" disabled={form.processing || !form.data.medicalCode} onClick={() => form.post(route('ortho_ir.affiliations.store'), { preserveScroll: true, onSuccess: () => form.reset() })}><Send size={18} />فرستادن درخواست</button>
            </div>
        </Card>
    );
}
