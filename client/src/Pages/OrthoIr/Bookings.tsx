/**
 * «ارتو» → نوبت‌ها (decisions/0032): the first consultations booked on Ortho.ir for the doctor or
 * clinic, a week back to a month ahead by default, with Ortho.ir's status actions (confirm,
 * cancel, done, no-show). Ortho.ir tells the patient; its webhook keeps the clinic's calendar block in step.
 */
import { router, usePage } from '@inertiajs/react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Badge, Card, EmptyState, Field } from '@/Components/ui';
import OrthoIrShell, { type OrthoIrFrame } from '@/Components/OrthoIrShell';
import { ask } from '@/lib/confirm';
import { faDateOrText, faDateTime } from '@/lib/format';
import { toJalali } from '@/lib/jalali';

const now = new Date();
/** A range may reach into next Persian year (visits are booked weeks ahead). */
const nextJalaliYear = toJalali(now.getFullYear(), now.getMonth() + 1, now.getDate()).jy + 1;

interface Booking { id: string; patientName: string; phone?: string | null; status: string; slotStart?: string | null; preferredDate?: string | null; location?: { type: 'office' | 'clinic'; name?: string } | null; doctorName?: string | null; notes?: string | null }
type Action = 'confirmed' | 'cancelled' | 'completed' | 'no_show';

/** Ortho.ir's visit statuses, in the clinic's words (as on «اتصال به ارتو»). */
const STATUS: Record<string, { label: string; tone: 'gray' | 'brand' | 'ok' | 'bad' | 'warn' }> = {
    pending_payment: { label: 'منتظر پرداخت', tone: 'warn' },
    requested: { label: 'درخواست', tone: 'brand' },
    confirmed: { label: 'تأییدشده', tone: 'ok' },
    rescheduled: { label: 'جابه‌جاشده', tone: 'brand' },
    completed: { label: 'انجام‌شده', tone: 'gray' },
    cancelled: { label: 'لغوشده', tone: 'bad' },
    no_show: { label: 'نیامد', tone: 'bad' },
};
const ACTION_LABELS: Record<Action, string> = { confirmed: 'تأیید', completed: 'انجام شد', no_show: 'نیامد', cancelled: 'لغو' };
/** Which actions make sense from each status; a closed visit has none. */
const NEXT: Record<string, Action[]> = {
    pending_payment: ['cancelled'],
    requested: ['confirmed', 'cancelled'],
    rescheduled: ['confirmed', 'cancelled'],
    confirmed: ['completed', 'no_show', 'cancelled'],
};

export default function OrthoIrBookings({ ortho, bookings, from, to }: { ortho: OrthoIrFrame; bookings?: Booking[]; from?: string; to?: string }) {
    const refused = (usePage().props.errors as Record<string, string> | undefined)?.ortho_ir;
    const go = (next: { from?: string; to?: string }) => router.get(route('ortho_ir.bookings'), { from, to, ...next }, { preserveScroll: true, replace: true });
    const act = async (b: Booking, status: Action) => {
        if (status === 'cancelled') {
            if (!(await ask(`نوبت ${b.patientName} در ارتو لغو شود؟ ارتو به بیمار خبر می‌دهد.`, { ok: 'لغو نوبت', danger: true }))) return;
        }
        router.post(route('ortho_ir.bookings.status', b.id), { status }, { preserveScroll: true });
    };
    return (
        <OrthoIrShell ortho={ortho} title="نوبت‌های ارتو">
            {bookings && (
                <div className="grid gap-5">
                    <div className="flex flex-wrap gap-4">
                        <Field label="از"><JalaliDateInput value={from ?? ''} onChange={(d) => d && go({ from: d })} /></Field>
                        <Field label="تا"><JalaliDateInput value={to ?? ''} maxYear={nextJalaliYear} onChange={(d) => d && go({ to: d })} /></Field>
                    </div>
                    {refused && <p className="text-bad">{refused}</p>}
                    <Card padded={bookings.length === 0}>
                        {bookings.length === 0 ? <EmptyState title="در این بازه نوبتی از ارتو نیست" /> : (
                            <ul className="divide-y divide-line">
                                {bookings.map((b) => {
                                    const s = STATUS[b.status] ?? { label: b.status, tone: 'gray' as const };
                                    return (
                                        <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                                            <div className="min-w-0 flex-1">
                                                <div className="font-medium">{b.patientName}{b.phone && <span className="ltr ms-2 inline-block text-[13px] text-muted">{b.phone}</span>}</div>
                                                <div className="text-[12px] text-muted">
                                                    {b.slotStart ? faDateTime(b.slotStart) : b.preferredDate ? `ترجیح: ${faDateOrText(b.preferredDate)}` : 'بدون ساعت'}
                                                    {b.location && <span className="ms-2">{b.location.type === 'clinic' ? `کلینیک ${b.location.name ?? ''}` : 'مطب'}</span>}
                                                    {b.doctorName && <span className="ms-2">{b.doctorName}</span>}
                                                </div>
                                            </div>
                                            <Badge tone={s.tone}>{s.label}</Badge>
                                            <div className="flex gap-1">
                                                {(NEXT[b.status] ?? []).map((a) => (
                                                    <button key={a} type="button" className={`btn-ghost text-[13px] ${a === 'cancelled' || a === 'no_show' ? 'text-bad' : ''}`} onClick={() => act(b, a)}>{ACTION_LABELS[a]}</button>
                                                ))}
                                            </div>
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
