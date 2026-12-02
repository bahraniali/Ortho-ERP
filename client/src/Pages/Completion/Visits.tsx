/**
 * «ثبت گروهی» (phase 5.2, decisions/0083): unrecorded visits one card after another. The card
 * shows the patient, the visit's day and what the last two sessions did, and writes the visit with
 * «مثل دفعهٔ قبل» or a note; saving moves to the next card. Several cards can take the same writing
 * at once. Every written visit stays a draft for the doctor's signature. A count per day shows how
 * many visits were written and how many were not.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import GapMarkModal, { type Gap } from '@/Components/GapMarkModal';
import { Card, EmptyState, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort, faNum } from '@/lib/format';
import { Check, Copy } from '@/lib/icons';

interface Card { gap: Gap; treatments: Array<{ id: number; service: string }>; previous: Array<{ day: string; service: string | null; lines: string[] }> }
interface Props {
    cards: Card[];
    total: number;
    doctors: Array<{ id: number; name: string }>;
    report: Array<{ day: string; recorded: number; unrecorded: number }>;
    filter: { day?: string; staff_id?: string };
}

function CurrentCard({ card, onLater }: { card: Card; onLater: () => void }) {
    const form = useForm({ mode: 'previous' as 'previous' | 'note', text: '', treatment_id: card.treatments.length === 1 ? card.treatments[0].id : (null as number | null) });
    const url = route('completion.visits.record', card.gap.ref.visit_id!);
    const save = (mode: 'previous' | 'note') => {
        form.transform((d) => ({ ...d, mode }));
        form.post(url, { preserveScroll: true, onSuccess: () => form.reset() });
    };
    const needsTreatment = card.treatments.length > 1 && !form.data.treatment_id;
    return (
        <Card title={<span>{card.gap.patient.name} <span className="font-normal text-muted">· {faDayShort(card.gap.day)} · {card.gap.detail}</span></span>} actions={<Link href={route('patients.show', card.gap.patient.id)} className="btn-ghost min-h-9 px-2">پرونده</Link>}>
            <div className="grid gap-4">
                {card.previous.length ? (
                    <div className="grid gap-2">
                        {card.previous.map((p) => (
                            <div key={p.day} className="rounded-xl bg-canvas px-3 py-2 text-[13px]">
                                <p className="mb-1 font-medium">{faDayShort(p.day)}{p.service ? ` · ${p.service}` : ''}</p>
                                <ul className="list-disc ps-5 text-muted">{p.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
                            </div>
                        ))}
                    </div>
                ) : <p className="text-[13px] text-muted">جلسهٔ ثبت‌شده‌ای پیش از این ویزیت نیست.</p>}
                {card.treatments.length > 1 && (
                    <Field label="درمان" error={form.errors.treatment_id}>
                        <select className="input" value={form.data.treatment_id ?? ''} onChange={(e) => form.setData('treatment_id', e.target.value ? Number(e.target.value) : null)}>
                            <option value="">انتخاب کنید</option>
                            {card.treatments.map((t) => <option key={t.id} value={t.id}>{t.service}</option>)}
                        </select>
                    </Field>
                )}
                <Field label="یا آنچه انجام شد" error={form.errors.text ?? form.errors.mode}>
                    <textarea className="input min-h-20 leading-7" value={form.data.text} onChange={(e) => form.setData('text', e.target.value)} placeholder="مثلاً: کنترل ماهانه، بدون تغییر" />
                </Field>
                <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" className="btn-ghost" onClick={onLater}>بعداً / مورد ندارد</button>
                    <button type="button" className="btn-secondary" disabled={form.processing || needsTreatment || form.data.text.trim().length < 2} onClick={() => save('note')}><Check size={16} />ثبت یادداشت</button>
                    {!!card.previous.length && <button type="button" className="btn-primary" disabled={form.processing || needsTreatment} onClick={() => save('previous')}><Copy size={16} />مثل دفعهٔ قبل، ثبت</button>}
                </div>
                <p className="text-[12px] text-muted">ثبت پیش‌نویس است؛ پزشک آن را مثل هر جلسه امضا می‌کند و با برچسب «ثبت با تأخیر» در پرونده می‌ماند.</p>
            </div>
        </Card>
    );
}

export default function Visits({ cards, total, doctors, report, filter }: Props) {
    const [marking, setMarking] = useState<Gap | null>(null);
    const [picked, setPicked] = useState<number[]>([]);
    const batch = useForm({ visit_ids: [] as number[], mode: 'previous' as 'previous' | 'note', text: '' });
    const [current, ...rest] = cards;
    const go = (next: Props['filter']) => router.get(route('completion.visits'), { ...filter, ...next }, { preserveScroll: true });
    const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    const runBatch = (mode: 'previous' | 'note') => {
        batch.transform((d) => ({ ...d, mode, visit_ids: picked }));
        batch.post(route('completion.visits.batch'), { preserveScroll: true, onSuccess: () => { setPicked([]); batch.reset(); } });
    };
    return (
        <AppLayout title="ثبت گروهی">
            <PageHeader title="ثبت کارهای درمانی ویزیت‌ها" subtitle={`${faNum(total)} ویزیت بدون کار درمانی. با هر ثبت، بیمار بعدی می‌آید.`} actions={<Link href={route('completion.index')} className="btn-secondary">تکمیل پرونده</Link>} />
            <div className="grid gap-5">
                {!!report.length && (
                    <div className="flex flex-wrap gap-2">
                        {report.map((d) => (
                            <button key={d.day} type="button" onClick={() => go({ day: filter.day === d.day ? undefined : d.day })} className={`rounded-xl border px-3 py-2 text-[12px] ${filter.day === d.day ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface'}`}>
                                <span className="font-medium">{faDayShort(d.day)}</span> · {faNum(d.recorded)} ثبت شده{d.unrecorded ? <span className="text-bad"> · {faNum(d.unrecorded)} ثبت نشده</span> : ''}
                            </button>
                        ))}
                    </div>
                )}
                {doctors.length > 1 && (
                    <div className="w-64">
                        <Field label="پزشک">
                            <select className="input" value={filter.staff_id ?? ''} onChange={(e) => go({ staff_id: e.target.value || undefined })}>
                                <option value="">همهٔ پزشکان</option>
                                {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                            </select>
                        </Field>
                    </div>
                )}
                {!current ? <EmptyState title="همهٔ ویزیت‌ها ثبت شده‌اند">ویزیت بدون کار درمانی‌ای در این فهرست نمانده است.</EmptyState> : (
                    <>
                        <CurrentCard key={current.gap.key} card={current} onLater={() => setMarking(current.gap)} />
                        {!!rest.length && (
                            <Card title={`بعدی‌ها (${faNum(rest.length)})`} padded={false}>
                                <ul className="divide-y divide-line">
                                    {rest.map((c) => (
                                        <li key={c.gap.key} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                                            <input type="checkbox" checked={picked.includes(c.gap.ref.visit_id!)} onChange={() => toggle(c.gap.ref.visit_id!)} aria-label={`انتخاب ${c.gap.patient.name}`} />
                                            <span className="flex-1">{c.gap.patient.name} <span className="text-muted">· {faDayShort(c.gap.day)} · {c.gap.detail}{c.previous.length ? '' : ' · بدون جلسهٔ قبلی'}{c.treatments.length > 1 ? ' · چند درمان' : ''}</span></span>
                                        </li>
                                    ))}
                                </ul>
                                {!!picked.length && (
                                    <div className="grid gap-3 border-t border-line p-4">
                                        <p className="text-[13px] font-medium">برای {faNum(picked.length)} ویزیت انتخاب‌شده</p>
                                        <textarea className="input min-h-16" value={batch.data.text} onChange={(e) => batch.setData('text', e.target.value)} placeholder="یک یادداشت برای همه" />
                                        <div className="flex flex-wrap justify-end gap-2">
                                            <button type="button" className="btn-secondary" disabled={batch.processing || batch.data.text.trim().length < 2} onClick={() => runBatch('note')}><Check size={16} />همین یادداشت برای همه</button>
                                            <button type="button" className="btn-primary" disabled={batch.processing} onClick={() => runBatch('previous')}><Copy size={16} />مثل دفعهٔ قبل برای همه</button>
                                        </div>
                                    </div>
                                )}
                            </Card>
                        )}
                    </>
                )}
            </div>
            {marking && <GapMarkModal gap={marking} onClose={() => setMarking(null)} />}
        </AppLayout>
    );
}
