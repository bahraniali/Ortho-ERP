/**
 * The waitlist (decisions/0009): who wants a visit or an earlier one, best first, and the offer
 * each one has open. Freed times are offered by the server as the clinic's waitlist.strategy says;
 * in manual mode reception books from this list by hand.
 * Since decisions/0320 it is one of the lists of «پیگیری‌ها» in «فضای کار» (Components/WorkspaceTabs). Since
 * decisions/0321 (owner's go 2026-11-13) a row books the visit itself («نوبت بده»), which ends the entry as booked;
 * before, the row had only delete, and booking meant leaving the list.
 */
import { Link, router, useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import BookingModal, { type BookingType } from '@/Components/BookingModal';
import { PatientPicker } from '@/Components/PatientPicker';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import WorkspaceTabs from '@/Components/WorkspaceTabs';
import AppLayout from '@/Layouts/AppLayout';
import { addDays } from '@/lib/format';
import { todayIso } from '@/lib/jalali';
import { CalendarPlus, Hourglass, Plus, Trash2 } from '@/lib/icons';
import { ask } from '@/lib/confirm';
import type { SharedProps } from '@/types';

interface Entry {
    id: number;
    patient: { id: number; name: string; mobile: string | null };
    type: string;
    type_id: number;
    clinician: string | null;
    range: { label: string };
    priority: number;
    priority_label: string;
    note: string | null;
    source: string;
    status: string;
    status_label: string;
    earlier_than_visit: number | null;
    offer: { when: string; until: string } | null;
}
interface Props {
    entries: Entry[];
    types: BookingType[];
    clinicians: Array<{ id: number; name: string }>;
    priorities: Record<string, string>;
    strategy: { mode: string; offer_hours: number; label: string };
}

export default function Waitlist({ entries, types, clinicians, priorities, strategy }: Props) {
    const { auth } = usePage<SharedProps>().props;
    const can = (p: string) => auth!.permissions.includes(p);
    const [adding, setAdding] = useState(false);
    const [booking, setBooking] = useState<Entry | null>(null);
    const [patientName, setPatientName] = useState('');
    const form = useForm({ patient_id: null as number | null, appointment_type_id: types[0]?.id ?? null, clinician_id: null as number | null, earliest_day: todayIso(), latest_day: addDays(todayIso(), 30), priority: 0, note: '' });
    const remove = async (e: Entry) => { if (await ask(`${e.patient.name} از فهرست انتظار حذف شود؟`)) router.delete(route('waitlist.destroy', e.id), { preserveScroll: true }); };
    const auto = strategy.mode === 'fifo' || strategy.mode === 'priority_then_fifo';
    return (
        <AppLayout title="فهرست انتظار">
            <WorkspaceTabs />
            <PageHeader
                title="فهرست انتظار"
                subtitle={auto ? `نوبت آزادشده خودکار پیشنهاد می‌شود (${strategy.label})؛ هر پیشنهاد ${strategy.offer_hours} ساعت اعتبار دارد.` : `پیشنهاد خودکار خاموش است (${strategy.label}). از قوانین مطب روشنش کنید.`}
                actions={can('appointments.manage') && <button type="button" className="btn-primary" onClick={() => setAdding(true)}><Plus size={18} />افزودن بیمار</button>}
            />
            <Card padded={false}>
                {entries.length ? (
                    <ul className="divide-y divide-line">
                        {entries.map((e) => (
                            <li key={e.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                                <span className="mt-1 text-muted"><Hourglass size={18} /></span>
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2">
                                        <Link href={route('patients.show', e.patient.id)} className="font-medium hover:text-brand-700">{e.patient.name}</Link>
                                        <Badge tone={e.status === 'offered' ? 'brand' : 'gray'}>{e.status_label}</Badge>
                                        {e.priority > 0 && <Badge tone="warn">{e.priority_label}</Badge>}
                                        {e.source === 'patient' && <Badge>از صفحهٔ بیمار</Badge>}
                                    </p>
                                    <p className="text-[13px] text-muted">{e.type}{e.clinician ? ` با ${e.clinician}` : ''}، {e.range.label}{e.earlier_than_visit ? '، زودتر از نوبت فعلی' : ''}</p>
                                    {e.offer && <p className="text-[13px] text-brand-700">پیشنهاد {e.offer.when}، تا {e.offer.until}</p>}
                                    {e.note && <p className="text-[13px] text-muted">{e.note}</p>}
                                </div>
                                {can('appointments.manage') && (
                                    <span className="flex shrink-0 flex-wrap items-center gap-1">
                                        <button type="button" className="btn-primary min-h-11 text-[14px]" onClick={() => setBooking(e)}><CalendarPlus size={18} />نوبت بده</button>
                                        <button type="button" className="btn-ghost min-h-11 px-3 text-[14px] text-bad" onClick={() => remove(e)}><Trash2 size={18} />حذف</button>
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <EmptyState title="کسی در فهرست انتظار نیست.">بیماری که نوبت زودتر می‌خواهد را اینجا اضافه کنید، یا خودش از صفحهٔ بیمار درخواست می‌دهد.</EmptyState>
                )}
            </Card>
            {booking && (
                <BookingModal open onClose={() => setBooking(null)} types={types.filter((t) => t.id === booking.type_id)} patient={{ id: booking.patient.id, name: booking.patient.name }}
                    onBooked={() => router.post(route('waitlist.booked', booking.id), {}, { preserveScroll: true })} />
            )}
            <Modal open={adding} onClose={() => setAdding(false)} title="افزودن به فهرست انتظار">
                <div className="grid gap-4">
                    <Field label="بیمار" error={form.errors.patient_id}>
                        <PatientPicker value={patientName} onPick={(p) => { form.setData('patient_id', p.id); setPatientName(p.name); }} onClear={() => { form.setData('patient_id', null); setPatientName(''); }} />
                    </Field>
                    <Field label="نوع نوبت" error={form.errors.appointment_type_id}><ChoiceCards size="sm" columns={2} value={form.data.appointment_type_id} onChange={(v) => form.setData('appointment_type_id', v)} options={types.map((t) => ({ value: t.id, label: t.name }))} /></Field>
                    {clinicians.length > 1 && <Field label="پزشک"><ChoiceCards size="sm" columns={2} allowEmpty value={form.data.clinician_id} onChange={(v) => form.setData('clinician_id', v)} options={clinicians.map((c) => ({ value: c.id, label: c.name }))} /></Field>}
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="از روز" error={form.errors.earliest_day}><JalaliDateInput value={form.data.earliest_day} onChange={(v) => form.setData('earliest_day', v)} maxYear={1410} /></Field>
                        <Field label="تا روز" error={form.errors.latest_day}><JalaliDateInput value={form.data.latest_day} onChange={(v) => form.setData('latest_day', v)} maxYear={1410} /></Field>
                    </div>
                    <Field label="اولویت" hint="در روش «اولویت پزشک، سپس ترتیب ثبت» اول به اولویت بالاتر پیشنهاد می‌شود."><ChoiceCards size="sm" value={form.data.priority} onChange={(v) => form.setData('priority', v)} options={Object.entries(priorities).map(([v, label]) => ({ value: Number(v), label }))} /></Field>
                    <Field label="یادداشت" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setAdding(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing || !form.data.patient_id} onClick={() => form.post(route('waitlist.store'), { preserveScroll: true, onSuccess: () => { form.reset(); setPatientName(''); setAdding(false); } })}>ثبت</button>
                    </div>
                </div>
            </Modal>
        </AppLayout>
    );
}
