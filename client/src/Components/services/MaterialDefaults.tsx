/**
 * «مواد» of a treatment or a category (decisions/0216): the default brand of each «نوع ماده» it uses, for
 * every doctor and, on a treatment, for each doctor. What is not set here comes from a category above or
 * the clinic, and the row says so. Each change saves at once; the choice of brand itself is the server's
 * (domain/inventory/brands.ts), this file never ranks brands.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Field } from '@/Components/ui';
import { layerText, type LayerFrom } from './LayerSource';

/** One kind as the server sends it for this treatment or category. */
export interface TargetKind {
    kind: { id: number; name: string; usage_unit: string };
    brands: Array<{ id: number; name: string }>;
    own: Record<number, number>;
    inherited: { item_id: number; from: LayerFrom } | null;
}

/** A kind that may be added, with its active brands. */
export interface KindChoice { id: number; name: string; usage_unit: string; brands: Array<{ id: number; name: string }> }

export default function MaterialDefaults({ rows, choices, target, targetId, doctors = [] }: { rows: TargetKind[]; choices: KindChoice[]; target: 'service' | 'category'; targetId: number; doctors?: Array<{ id: number; name: string }> }) {
    const [added, setAdded] = useState<TargetKind[]>([]);
    const shown = [...rows, ...added.filter((a) => !rows.some((r) => r.kind.id === a.kind.id))];
    const free = choices.filter((c) => !shown.some((r) => r.kind.id === c.id));
    const save = (kind: number, staff: number, item: number | null) => router.put(route('material_defaults.save'), { kind_id: kind, staff_id: staff, target, target_id: targetId, item_id: item }, { preserveScroll: true, preserveState: true });
    const name = (r: TargetKind, id: number) => r.brands.find((b) => b.id === id)?.name ?? '—';
    return (
        <div className="grid gap-4">
            {!shown.length && <p className="text-[13px] text-muted">{target === 'service' ? 'اقلام قیمت این درمان ماده‌ای ندارند.' : 'هنوز برندی برای این دسته تعیین نشده.'} برای تعیین برند، نوع ماده را اضافه کنید.</p>}
            {shown.map((r) => {
                const all = r.own[0];
                const fallback = r.inherited ? `${name(r, r.inherited.item_id)} (${layerText(r.inherited.from, target)})` : 'زودتر منقضی‌شونده از موجودی';
                return (
                    <div key={r.kind.id} className="grid gap-2 rounded-xl border border-line p-3">
                        <p className="font-medium">{r.kind.name} <span className="text-[13px] font-normal text-muted">· {r.kind.usage_unit}</span></p>
                        <Field label="برند برای همهٔ پزشکان">
                            <select className="input" value={all ?? ''} onChange={(e) => save(r.kind.id, 0, e.target.value ? Number(e.target.value) : null)}>
                                <option value="">{fallback}</option>
                                {r.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                            </select>
                        </Field>
                        {doctors.length > 0 && (
                            <div className="grid gap-2 sm:grid-cols-2">
                                {doctors.map((d) => (
                                    <Field key={d.id} label={d.name}>
                                        <select className="input" value={r.own[d.id] ?? ''} onChange={(e) => save(r.kind.id, d.id, e.target.value ? Number(e.target.value) : null)}>
                                            <option value="">مثل همه</option>
                                            {r.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                                        </select>
                                    </Field>
                                ))}
                            </div>
                        )}
                    </div>
                );
            })}
            {free.length > 0 && (
                <Field label="افزودن نوع ماده">
                    <select className="input" value="" onChange={(e) => {
                        const c = free.find((x) => x.id === Number(e.target.value));
                        if (c) setAdded((a) => [...a, { kind: { id: c.id, name: c.name, usage_unit: c.usage_unit }, brands: c.brands, own: {}, inherited: null }]);
                    }}>
                        <option value="">انتخاب کنید</option>
                        {free.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                </Field>
            )}
        </div>
    );
}
