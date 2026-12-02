import { Link, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Pencil, Settings, UserRound } from '@/lib/icons';

/**
 * «پزشکان» (decisions/0195, 0220): one card per doctor with specialty and the visit types they take (none
 * chosen = all, decisions/0194). Hours, leave and default brands are on each doctor's profile, tab
 * «تنظیمات», where the rest of the doctor already is. Who is a doctor is still set on «همکاران مطب»
 * («درمانگر است و نوبت می‌گیرد»).
 */

export interface Doctor { id: number; name: string; title: string | null; specialty: string | null; color: string | null; type_ids: number[] }
export interface Type { id: number; name: string }

export default function Doctors({ doctors, types, specialties }: { doctors: Doctor[]; types: Type[]; specialties: Record<string, string> }) {
    const [editing, setEditing] = useState<Doctor | null>(null);
    return (
        <AppLayout title="پزشکان">
            <PageHeader title="پزشکان" subtitle="تخصص و نوبت‌هایی که هر پزشک می‌گیرد؛ ساعت حضور، مرخصی و برند مواد در «تنظیمات» هر پزشک" />
            <div className="grid gap-6">
                {!doctors.length && <Card><EmptyState title="پزشک فعالی نیست.">از «همکاران مطب» برای هر پزشک «درمانگر است و نوبت می‌گیرد» را روشن کنید.</EmptyState></Card>}
                {doctors.map((d) => (
                    <Card key={d.id}>
                    <section className="grid gap-3" aria-label={d.name}>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="size-3 rounded-full border border-line" style={{ background: d.color ?? 'transparent' }} aria-hidden />
                            <h2 className="text-[16px] font-semibold">{d.name}</h2>
                            {d.specialty && <Badge tone="brand">{specialties[d.specialty]}</Badge>}
                            {d.title && <span className="text-[13px] text-muted">{d.title}</span>}
                            <Link href={route('doctors.show', d.id)} className="btn-ghost min-h-10 ms-auto"><UserRound size={16} />پروفایل</Link>
                            <button type="button" className="btn-ghost min-h-10" onClick={() => setEditing(d)}><Pencil size={16} />تخصص و نوبت‌ها</button>
                            <Link href={route('doctors.show', d.id)} data={{ tab: 'settings' }} className="btn-secondary min-h-10"><Settings size={16} />ساعت، مرخصی و مواد</Link>
                        </div>
                        <p className="text-[13px] text-muted">
                            نوبت‌ها: {d.type_ids.length ? types.filter((t) => d.type_ids.includes(t.id)).map((t) => t.name).join('، ') : 'همهٔ انواع نوبت'}
                        </p>
                    </section>
                    </Card>
                ))}
            </div>
            {editing && <ProfileModal doctor={editing} types={types} specialties={specialties} onClose={() => setEditing(null)} />}
        </AppLayout>
    );
}

/** Specialty, title, colour and visit types of one doctor (also used by the profile's «تنظیمات»). */
export function ProfileModal({ doctor, types, specialties, onClose }: { doctor: Doctor; types: Type[]; specialties: Record<string, string>; onClose: () => void }) {
    const form = useForm({ specialty: doctor.specialty, title: doctor.title ?? '', color: doctor.color ?? '#2563eb', type_ids: doctor.type_ids });
    const errs = form.errors as Record<string, string>;
    return (
        <Modal open onClose={onClose} title={`پروفایل ${doctor.name}`}>
            <div className="grid gap-4">
                <Field label="تخصص">
                    <ChoiceCards size="sm" columns={2} allowEmpty value={form.data.specialty} onChange={(v) => form.setData('specialty', v)} options={Object.entries(specialties).map(([value, label]) => ({ value, label }))} />
                </Field>
                <Field label="عنوان (اختیاری)" hint="مثل «متخصص ارتودنسی» یا «دندانپزشک»" error={errs.title}>
                    <input className="input" value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} />
                </Field>
                <Field label="رنگ در تقویم" error={errs.color}>
                    <input type="color" className="h-10 w-16 rounded-xl border border-line" value={form.data.color} onChange={(e) => form.setData('color', e.target.value)} />
                </Field>
                <Field label="نوبت‌هایی که می‌گیرد" hint="هیچ‌کدام را نزنید تا همهٔ انواع نوبت را بگیرد." error={errs.type_ids}>
                    <ChoiceCards size="sm" columns={2} multiple value={form.data.type_ids} onChange={(v) => form.setData('type_ids', v)} options={types.map((t) => ({ value: t.id, label: t.name }))} />
                </Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.put(route('settings.doctors.update', doctor.id), { preserveScroll: true, onSuccess: onClose })}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
