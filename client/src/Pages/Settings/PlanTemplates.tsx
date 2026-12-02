/**
 * Settings → «بسته‌های آماده» (decisions/0298, owner's decision 2 of 2026-11-09): ready-made treatment plans such as
 * «ایمپلنت کامل = جراحی + اباتمنت + روکش». A template is only the clinic's treatments in order: on a patient's plan it
 * fills rows in, which reception then changes (teeth, doctors). It has no price (each row is priced from its
 * treatment's levels) and is switched off, never deleted. Suggestions come only from treatments the clinic has.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Plus, Trash2 } from '@/lib/icons';

interface Template { id: number; name: string; service_ids: number[]; is_active: boolean }
interface Suggestion { name: string; service_ids: number[] }
interface Props { templates: Template[]; services: Array<{ id: number; name: string }>; suggestions: Suggestion[] }

export default function PlanTemplates({ templates, services, suggestions }: Props) {
    const [editing, setEditing] = useState<{ id: number | null } | null>(null);
    const form = useForm({ name: '', service_ids: [] as number[], is_active: true });
    const nameOf = (id: number) => services.find((s) => s.id === id)?.name ?? 'درمان حذف‌شده';
    const open = (t: { id: number | null; name: string; service_ids: number[]; is_active?: boolean }) => {
        form.clearErrors();
        form.setData({ name: t.name, service_ids: t.service_ids, is_active: t.is_active ?? true });
        setEditing({ id: t.id });
    };
    const submit = () => {
        const done = { preserveScroll: true, onSuccess: () => setEditing(null) };
        if (editing?.id) form.put(route('settings.plan_templates.update', editing.id), done);
        else form.post(route('settings.plan_templates.store'), done);
    };
    const toggle = (t: Template) => router.put(route('settings.plan_templates.update', t.id), { name: t.name, service_ids: t.service_ids, is_active: !t.is_active }, { preserveScroll: true });
    const errors = form.errors as Record<string, string>;
    return (
        <AppLayout title="بسته‌های آماده">
            <PageHeader title="بسته‌های آماده" subtitle="چند درمان که اغلب با هم انجام می‌شوند. در «طرح درمان» بیمار ردیف‌ها را پر می‌کند؛ دندان و پزشک هر ردیف آنجا تعیین می‌شود و قیمت هر ردیف از همان درمان می‌آید."
                actions={<button type="button" className="btn-primary" onClick={() => open({ id: null, name: '', service_ids: [] })}><Plus size={18} />بستهٔ تازه</button>} />
            <div className="grid gap-5 lg:grid-cols-2">
                <Card title="بسته‌های مطب" padded={false}>
                    {templates.length === 0 && <EmptyState title="هنوز بسته‌ای ندارد." />}
                    <ul className="divide-y divide-line">
                        {templates.map((t) => (
                            <li key={t.id} className="flex min-h-12 items-center gap-3 px-4 py-2 sm:px-5">
                                <button type="button" className={`min-w-0 flex-1 text-start ${t.is_active ? '' : 'text-faint'}`} onClick={() => open(t)}>
                                    <span className="block font-medium">{t.name}</span>
                                    <span className="block text-[12px] text-muted">{t.service_ids.map(nameOf).join(' + ')}</span>
                                </button>
                                <Toggle checked={t.is_active} onChange={() => toggle(t)} label={<span className="sr-only">{t.is_active ? `خاموش کردن ${t.name}` : `روشن کردن ${t.name}`}</span>} />
                            </li>
                        ))}
                    </ul>
                </Card>
                {suggestions.length > 0 && (
                    <Card title="پیشنهاد از درمان‌های مطب" padded={false}>
                        <ul className="divide-y divide-line">
                            {suggestions.map((s) => (
                                <li key={s.name} className="flex min-h-12 items-center gap-3 px-4 py-2 sm:px-5">
                                    <span className="min-w-0 flex-1"><span className="block font-medium">{s.name}</span><span className="block text-[12px] text-muted">{s.service_ids.map(nameOf).join(' + ')}</span></span>
                                    <Badge tone="brand">پیشنهاد</Badge>
                                    <button type="button" className="btn-secondary min-h-9 text-[12px]" onClick={() => open({ id: null, ...s })}>افزودن</button>
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}
            </div>
            <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing?.id ? 'ویرایش بسته' : 'بستهٔ تازه'}>
                <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                    <Field label="نام بسته" error={errors.name}><input className="input" autoFocus value={form.data.name} maxLength={120} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                    <Field label="درمان‌ها به ترتیب" error={errors.service_ids ?? Object.entries(errors).find(([k]) => k.startsWith('service_ids.'))?.[1]}>
                        <ol className="grid gap-2">
                            {form.data.service_ids.map((id, n) => (
                                <li key={`${id}-${n}`} className="flex items-center gap-2">
                                    <select className="input" aria-label={`درمان ${n + 1}`} value={id} onChange={(e) => form.setData('service_ids', form.data.service_ids.map((x, i) => (i === n ? Number(e.target.value) : x)))}>
                                        {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                    </select>
                                    <button type="button" className="btn-ghost min-h-11 px-2" aria-label="برداشتن" onClick={() => form.setData('service_ids', form.data.service_ids.filter((_, i) => i !== n))}><Trash2 size={16} /></button>
                                </li>
                            ))}
                        </ol>
                    </Field>
                    <select className="input" aria-label="افزودن درمان" value="" onChange={(e) => e.target.value && form.setData('service_ids', [...form.data.service_ids, Number(e.target.value)])}>
                        <option value="">افزودن درمان…</option>
                        {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                    <button type="submit" className="btn-primary" disabled={form.processing}>ذخیره</button>
                </form>
            </Modal>
        </AppLayout>
    );
}
