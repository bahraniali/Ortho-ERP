/**
 * «ارتو» → درخواست‌ها (decisions/0032): the enquiries Ortho.ir holds for the doctor or clinic over
 * the last 90 days, with Ortho.ir's status actions. Staff with patients.manage bring them into
 * «متقاضیان» to follow up here; an enquiry already there (brought over, or as a webhook visit
 * booked from it) links to its lead instead, so nothing is entered twice.
 */
import { Link, router, usePage } from '@inertiajs/react';
import { Badge, Card, EmptyState } from '@/Components/ui';
import OrthoIrShell, { type OrthoIrFrame } from '@/Components/OrthoIrShell';
import { faDateOrText, faNum } from '@/lib/format';
import { UserPlus } from '@/lib/icons';

interface Lead { id: string; code: string; patientName: string; phone?: string | null; city?: string | null; treatmentName?: string | null; message?: string | null; status: string; createdAt: string; clinic_lead_id: number | null; elsewhere: string | null }
/** Where the doctor's own-office enquiries go (decisions/0393): their «مطب اصلی», chosen or the first clinic by default. */
interface MainOffice { name: string; chosen: boolean; here: boolean }

/** Ortho.ir's lead statuses in Persian; the tone says whether it is still open there. */
const STATUS: Record<string, { label: string; tone: 'gray' | 'brand' | 'ok' | 'bad' | 'warn' }> = {
    NEW: { label: 'تازه', tone: 'brand' },
    ASSIGNED: { label: 'سپرده‌شده', tone: 'brand' },
    CONTACTED: { label: 'تماس گرفته شد', tone: 'warn' },
    QUALIFIED: { label: 'مناسب درمان', tone: 'warn' },
    APPOINTMENT_REQUESTED: { label: 'درخواست نوبت', tone: 'ok' },
    CONVERTED: { label: 'بیمار شد', tone: 'ok' },
    NOT_QUALIFIED: { label: 'مناسب نبود', tone: 'gray' },
    NO_RESPONSE: { label: 'پاسخ نداد', tone: 'gray' },
    CANCELLED: { label: 'منصرف شد', tone: 'gray' },
    DUPLICATE: { label: 'تکراری', tone: 'gray' },
};

export default function OrthoIrLeads({ ortho, leads, actions, window_days, can_bring, auto_minutes, main_office }: { ortho: OrthoIrFrame; leads?: Lead[]; actions?: string[]; window_days?: number; can_bring?: boolean; auto_minutes?: number | null; main_office?: MainOffice | null }) {
    const refused = (usePage().props.errors as Record<string, string> | undefined)?.ortho_ir;
    const waiting = (leads ?? []).filter((l) => !l.clinic_lead_id && !l.elsewhere && l.status !== 'DUPLICATE').length;
    return (
        <OrthoIrShell ortho={ortho} title="درخواست‌های ارتو">
            {leads && (
                <div className="grid gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-muted">درخواست‌های {faNum(window_days ?? 90)} روز گذشته در ortho.ir.</p>
                        {can_bring && waiting > 0 && (
                            <button type="button" className="btn-primary" onClick={() => router.post(route('ortho_ir.leads.bring_all'), {}, { preserveScroll: true })}>
                                <UserPlus size={18} />آوردن {faNum(waiting)} درخواست به متقاضیان
                            </button>
                        )}
                    </div>
                    {main_office && (
                        // One enquiry, one clinic (owner's decision 2026-12-18): say where the office's enquiries go.
                        <p className="rounded-xl bg-subtle px-4 py-3 text-[13px]">
                            درخواست‌هایی که بیمار برای مطب شخصی دکتر فرستاده (نه برای کلینیک) فقط به «مطب اصلی» می‌رود:{' '}
                            <b>{main_office.name}</b>
                            {main_office.chosen ? '' : ' (پیش‌فرض: اولین مطبی که ساخته شده)'}
                            {main_office.here ? '.' : '؛ اینجا فقط درخواست‌های کلینیکی که بیمار انتخاب کرده می‌آید.'}{' '}
                            <Link href={route('account')} className="font-bold text-brand-700 hover:underline">تغییر مطب اصلی</Link>
                        </p>
                    )}
                    {auto_minutes ? (
                        // One list for the doctor (decisions/0383): this page is only a look at Ortho.ir's side.
                        <p className="rounded-xl bg-subtle px-4 py-3 text-[13px]">
                            درخواست‌های تازه هر {faNum(auto_minutes)} دقیقه خودکار به{' '}
                            <Link href={route('leads.index')} className="font-bold text-brand-700 hover:underline">متقاضیان</Link>{' '}
                            می‌آیند و پیگیری از همان‌جا است.
                        </p>
                    ) : null}
                    {refused && <p className="text-bad">{refused}</p>}
                    <Card padded={leads.length === 0}>
                        {leads.length === 0 ? <EmptyState title="درخواستی نیامده است">درخواست‌هایی که بیماران در صفحهٔ شما در ارتو می‌فرستند اینجا دیده می‌شود.</EmptyState> : (
                            <ul className="divide-y divide-line">
                                {leads.map((l) => {
                                    const s = STATUS[l.status] ?? { label: l.status, tone: 'gray' as const };
                                    return (
                                        <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                                            <div className="min-w-0 flex-1">
                                                <div className="font-medium">{l.patientName}{l.phone && <span className="ltr ms-2 inline-block text-[13px] text-muted">{l.phone}</span>}</div>
                                                <div className="text-[12px] text-muted">
                                                    <span className="ltr inline-block">{l.code}</span> · {faDateOrText(l.createdAt)}
                                                    {l.treatmentName && <span className="ms-2">{l.treatmentName}</span>}
                                                    {l.city && <span className="ms-2">{l.city}</span>}
                                                </div>
                                                {l.message && <p className="mt-1 text-[13px]">{l.message}</p>}
                                            </div>
                                            <Badge tone={s.tone}>{s.label}</Badge>
                                            <select className="input w-40 text-[13px]" aria-label="وضعیت در ارتو" value="" onChange={(e) => e.target.value && router.post(route('ortho_ir.leads.status', l.id), { status: e.target.value }, { preserveScroll: true })}>
                                                <option value="">تغییر وضعیت…</option>
                                                {(actions ?? []).filter((a) => a !== l.status).map((a) => <option key={a} value={a}>{STATUS[a]?.label ?? a}</option>)}
                                            </select>
                                            {l.clinic_lead_id ? (
                                                <Link href={route('leads.show', l.clinic_lead_id)} className="btn-ghost text-[13px]">در متقاضیان</Link>
                                            ) : l.elsewhere ? (
                                                <span className="text-[13px] text-muted">در مطب «{l.elsewhere}»</span>
                                            ) : can_bring && l.status !== 'DUPLICATE' ? (
                                                <button type="button" className="btn-ghost text-[13px]" onClick={() => router.post(route('ortho_ir.leads.bring', l.id), {}, { preserveScroll: true })}><UserPlus size={16} />به متقاضیان</button>
                                            ) : null}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </Card>
                </div>
            )}
        </OrthoIrShell>
    );
}
