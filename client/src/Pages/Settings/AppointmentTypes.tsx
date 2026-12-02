/**
 * «نوبت‌های عمومی و سقف» (decisions/0209): the general appointment types any treatment may use
 * (consultation, emergency…), the quotas, and a map of each treatment's own types, which are edited on
 * that treatment's page (owner's choice 2026-11-02 «مال درمان»).
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, NumberInput, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import TypeEditor, { type Need, type TypeRow as Type } from '@/Components/services/TypeEditor';
import { faNum, money } from '@/lib/format';
import { Pencil, Plus, Trash2 } from '@/lib/icons';
import UsedIn, { type UsedInMap } from '@/Components/services/UsedIn';

interface Rule { id: number; kind: string; appointment_type_id: number | null; clinician_id: number | null; max_count: number }

export default function AppointmentTypes({ types, rules, rule_kinds, resource_kinds, roles, clinicians, owners, used_in }: {
    types: Type[]; rules: Rule[]; rule_kinds: Record<string, string>; resource_kinds: Record<string, string>; roles: Record<string, string>; clinicians: Array<{ id: number; name: string }>; owners: Array<{ id: number; name: string }>;
    /** The treatments that also offer each general type (decisions/0211). */
    used_in: UsedInMap;
}) {
    const needLabel = (n: Need) => `${n.kind === 'staff' ? roles[n.ref] ?? n.ref : n.kind === 'device' ? resource_kinds[n.ref] ?? n.ref : n.ref}${n.qty > 1 ? ` ×${faNum(n.qty)}` : ''}`;
    const [editing, setEditing] = useState<Type | 'new' | null>(null);
    const general = types.filter((t) => !t.service_id);
    const owned = owners.map((o) => ({ ...o, types: types.filter((t) => t.service_id === o.id) })).filter((o) => o.types.length);
    return (
        <AppLayout title="نوبت‌های عمومی و سقف">
            <PageHeader title="نوبت‌های عمومی و سقف" subtitle="نوبت‌هایی که مال یک درمان نیستند (مثل مشاوره و اورژانس) و سقف‌ها. نوبت‌های هر درمان در صفحهٔ همان درمان تنظیم می‌شوند." actions={<button type="button" className="btn-primary" onClick={() => setEditing('new')}><Plus size={18} />نوبت عمومی تازه</button>} />
            <div className="grid gap-4">
                <Card title="نوبت‌های عمومی" padded={false}>
                    {general.length ? (
                        <ul className="divide-y divide-line">
                            {general.map((t) => (
                                <li key={t.id} className={`flex items-center gap-3 px-4 py-3 sm:px-5 ${t.is_active ? '' : 'opacity-60'}`}>
                                    <span className="size-3 shrink-0 rounded-full" style={{ background: t.color ?? 'var(--color-line-strong)' }} aria-hidden />
                                    <div className="min-w-0 flex-1">
                                        <p className="flex flex-wrap items-center gap-2 font-medium">
                                            {t.name}
                                            {!!t.self_bookable && <Badge tone="brand">رزرو آنلاین</Badge>}
                                            {!!t.needs_lab && <Badge>منتظر لابراتوار</Badge>}
                                            {t.fee > 0 && <Badge>{money(t.fee)}</Badge>}
                                            {!!t.is_heavy && <Badge tone="warn">سنگین</Badge>}
                                            {!t.is_active && <Badge>غیرفعال</Badge>}
                                        </p>
                                        <p className="text-[13px] text-muted">
                                            <span className="ltr inline-block font-mono text-[12px]">{t.code}</span> · {t.duration_min} دقیقه{t.buffer_min ? ` + ${t.buffer_min} آماده‌سازی` : ''}{t.resource_kind ? ` · ${resource_kinds[t.resource_kind]}` : ''}
                                        </p>
                                        {t.needs.length > 0 && <p className="text-[12px] text-muted">آماده شود: {t.needs.map(needLabel).join('، ')}</p>}
                                        <UsedIn refs={used_in[t.code]} tab="sessions" />
                                    </div>
                                    <button type="button" className="btn-ghost min-h-10" aria-label={`ویرایش ${t.name}`} onClick={() => setEditing(t)}><Pencil size={16} /></button>
                                </li>
                            ))}
                        </ul>
                    ) : <EmptyState title="نوبت عمومی تعریف نشده." />}
                </Card>
                {owned.length > 0 && (
                    <Card title="نوبت‌های درمان‌ها" padded={false}>
                        <ul className="divide-y divide-line">
                            {owned.map((o) => (
                                <li key={o.id}>
                                    <Link href={`${route('services.edit', o.id)}#sessions`} className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2 hover:bg-canvas sm:px-5">
                                        <span className="font-medium">{o.name}</span>
                                        <span className="text-[13px] text-muted">{o.types.map((t) => t.name).join('، ')}</span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}
                <Rules rules={rules} kinds={rule_kinds} types={types} clinicians={clinicians} />
            </div>
            {editing && <TypeEditor editing={editing} owner={null} owners={owners} resourceKinds={resource_kinds} roles={roles} onClose={() => setEditing(null)} />}
        </AppLayout>
    );
}

function Rules({ rules, kinds, types, clinicians }: { rules: Rule[]; kinds: Record<string, string>; types: Type[]; clinicians: Array<{ id: number; name: string }> }) {
    const [adding, setAdding] = useState(false);
    const form = useForm({ kind: 'max_per_day', appointment_type_id: null as number | null, clinician_id: null as number | null, max_count: 4 });
    const typeName = (id: number | null) => (id ? types.find((t) => t.id === id)?.name ?? '—' : 'همه انواع');
    const clinicianName = (id: number | null) => (id ? clinicians.find((c) => c.id === id)?.name ?? '—' : 'همه درمانگران');
    const remove = async (r: Rule) => {
        if (await ask('این سقف حذف شود؟')) router.delete(route('settings.rules.destroy', r.id), { preserveScroll: true });
    };
    return (
        <Card title="سقف‌ها" actions={<button type="button" className="btn-secondary min-h-10" onClick={() => setAdding(true)}><Plus size={16} />سقف جدید</button>}>
            <p className="mb-3 text-[13px] text-muted">مثلاً «حداکثر ۲ نصب براکت در هر شیفت». پذیرش با ذکر دلیل می‌تواند از سقف عبور کند (سیاست «عبور از قوانین»).</p>
            {rules.length ? (
                <ul className="divide-y divide-line">
                    {rules.map((r) => (
                        <li key={r.id} className="flex items-center gap-3 py-2.5">
                            <p className="min-w-0 flex-1 text-[14px]"><span className="font-medium">{kinds[r.kind] ?? r.kind}: {r.max_count}</span> <span className="text-muted">· {typeName(r.appointment_type_id)} · {clinicianName(r.clinician_id)}</span></p>
                            <button type="button" className="btn-ghost min-h-10 text-bad" aria-label="حذف" onClick={() => remove(r)}><Trash2 size={16} /></button>
                        </li>
                    ))}
                </ul>
            ) : <p className="text-[13px] text-muted">سقفی تعریف نشده.</p>}
            <Modal open={adding} onClose={() => setAdding(false)} title="سقف جدید">
                <div className="grid gap-4">
                    <Field label="نوع سقف" error={form.errors.kind}><ChoiceCards size="sm" columns={2} value={form.data.kind} onChange={(v) => form.setData('kind', v)} options={Object.entries(kinds).map(([value, label]) => ({ value, label }))} /></Field>
                    {form.data.kind !== 'max_consecutive_heavy' && (
                        <Field label="نوع نوبت">
                            <select className="input" value={form.data.appointment_type_id ?? ''} onChange={(e) => form.setData('appointment_type_id', e.target.value ? Number(e.target.value) : null)}>
                                <option value="">همه انواع</option>
                                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                        </Field>
                    )}
                    <Field label="درمانگر">
                        <select className="input" value={form.data.clinician_id ?? ''} onChange={(e) => form.setData('clinician_id', e.target.value ? Number(e.target.value) : null)}>
                            <option value="">همه درمانگران</option>
                            {clinicians.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                    </Field>
                    <Field label="حداکثر" error={form.errors.max_count}><NumberInput className="input w-24" value={form.data.max_count} onChange={(e) => form.setData('max_count', Number(e.target.value || 1))} /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setAdding(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('settings.rules.store'), { preserveScroll: true, onSuccess: () => { form.reset(); setAdding(false); } })}>ثبت</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}
