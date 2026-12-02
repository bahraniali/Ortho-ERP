/**
 * A category card's «بیمه» and «مسیر درمان» popups on «درمان‌ها» (decisions/0231, owner's ask 2026-11-03: «روی کارت
 * دکمه‌هایی که به صورت پاپ‌آپ باز میشه: تنظیمات بیمه + ... + تنظیمات مسیر درمان پیش‌فرض»).
 * - Insurance edits the same coverage rows as «بیمه‌ها» and a treatment's «بیمه» tab (decisions/0212): each
 *   insurer's row for this category, or where its coverage comes from when it has none. The server picks the
 *   nearest row; this file only shows it.
 * - «دستمزد» (decisions/0241 §3) is the doctor × category fee table of Components/services/FeeRules.tsx, with
 *   target `category`: a rule here applies to every treatment under the category that has none of its own.
 * - The default process is what a treatment newly made in the category starts with. Existing treatments keep
 *   theirs, because a process belongs to a treatment's published version and its care team's stages; the
 *   popup lists the ones that differ, each a link to its treatment's tab.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import CoverageEditor, { coverText, coverageFrom, type CoverageTerms } from '@/Components/insurance/CoverageEditor';
import LayerSource from '@/Components/services/LayerSource';
import { Badge, Field, Modal } from '@/Components/ui';
import FeeRules from './FeeRules';
import { Check, Pencil } from '@/lib/icons';
import type { Category } from './CategorySelect';

/** An insurer's coverage as a category gets it (domain/payments/coverage.ts `categoryCovers`). */
export interface CategoryCover { insurer: { id: number; name: string }; coverage: { terms: CoverageTerms; from: { id: number; target: 'all' | 'category' | 'service'; target_id: number } } | null }

/** The insurers' coverage of one category, each editable as this category's own row. */
export function CategoryInsurance({ category, covers, categories, canEdit, onClose }: { category: Category; covers: CategoryCover[]; categories: Category[]; canEdit: boolean; onClose: () => void }) {
    const [editing, setEditing] = useState<CategoryCover | null>(null);
    const nameOf = (id: number) => categories.find((c) => c.id === id)?.name ?? '—';
    if (editing) return <CoverageEditor insurerId={editing.insurer.id} title={`پوشش ${editing.insurer.name} برای دستهٔ ${category.name}`} target="category" targetId={category.id} terms={editing.coverage?.terms ?? null} onClose={() => setEditing(null)} />;
    return (
        <Modal open onClose={onClose} title={`بیمهٔ «${category.name}»`} wide>
            <p className="mb-3 text-[13px] text-muted">پوشش هر بیمه برای همهٔ درمان‌های این دسته و زیردسته‌هایش، مگر درمانی که پوشش یا تعرفهٔ سطح خودش را دارد. تعرفهٔ هر سطح قیمت در صفحهٔ همان درمان است.</p>
            {covers.length ? (
                <ul className="divide-y divide-line rounded-xl border border-line">
                    {covers.map((c) => {
                        const own = c.coverage?.from.target === 'category' && c.coverage.from.target_id === category.id;
                        return (
                            <li key={c.insurer.id} className="grid gap-1 px-3 py-2.5 text-[13px]">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="min-w-0 flex-1 font-medium">{c.insurer.name}</span>
                                    <LayerSource from={coverageFrom(c.coverage?.from, nameOf)} place="category" placeId={category.id} onOverride={canEdit ? () => setEditing(c) : undefined} onReset={canEdit ? () => router.delete(route('settings.insurers.coverage.destroy', [c.insurer.id, c.coverage!.from.id]), { preserveScroll: true }) : undefined} />
                                    {canEdit && own && <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => setEditing(c)}><Pencil size={14} />ویرایش</button>}
                                </div>
                                <p className="text-muted">{c.coverage ? coverText(c.coverage.terms) : 'این بیمه درمان‌های این دسته را پوشش نمی‌دهد.'}</p>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <p className="text-[13px] text-muted">بیمهٔ فعالی ثبت نشده؛ در «بیمه‌ها» اضافه کنید.</p>
            )}
            {!canEdit && <p className="mt-3 text-[12px] text-muted">تغییر پوشش بیمه با دسترسی «تنظیمات مطب» است.</p>}
        </Modal>
    );
}

/**
 * A category's default path (decisions/0231, 0287): a treatment newly made under it starts from a copy of that
 * path, which then is its own; existing treatments keep theirs. Without one (here or above) a new treatment
 * starts with a fresh path of one visit.
 */
export function CategoryProcess({ category, categories, processes, onClose }: { category: Category & { default_process?: string | null }; categories: Array<Category & { default_process?: string | null }>; processes: Array<{ code: string; name: string }>; onClose: () => void }) {
    const form = useForm({ process: category.default_process ?? null as string | null });
    const inherited = inheritedProcess(category, categories);
    const nameOf = (code: string | null) => (code ? processes.find((p) => p.code === code)?.name ?? code : 'مسیر تازه با یک ویزیت');
    return (
        <Modal open onClose={onClose} title={`مسیر شروع درمان‌های تازهٔ «${category.name}»`}>
            <div className="grid gap-4">
                <Field label="درمان تازه در این دسته با کپی این مسیر شروع می‌شود" error={form.errors.process}>
                    <select className="input" value={form.data.process ?? ''} onChange={(e) => form.setData('process', e.target.value || null)}>
                        <option value="">{category.parent_id === null ? 'پیش‌فرض' : 'مثل دستهٔ بالاتر'} ({nameOf(inherited)})</option>
                        {processes.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
                    </select>
                </Field>
                <p className="-mt-2 text-[12px] text-muted">هر درمان مسیر خودش را دارد؛ کپی از همان لحظه مال درمان تازه است و تغییر اینجا درمان‌های موجود را عوض نمی‌کند.</p>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || form.data.process === (category.default_process ?? null)} onClick={() => form.put(route('services.categories.process', category.id), { preserveScroll: true, onSuccess: onClose })}><Check size={16} />ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}

/** The path a category takes when it sets none: the nearest category above with one, else none (a fresh path). Mirrors categories.ts `defaultProcessFrom`. */
function inheritedProcess(c: { parent_id: number | null }, categories: Array<Category & { default_process?: string | null }>): string | null {
    for (let id = c.parent_id; id !== null; id = categories.find((x) => x.id === id)?.parent_id ?? null) {
        const p = categories.find((x) => x.id === id)?.default_process;
        if (p) return p;
    }
    return null;
}

/** A category's «دستمزد» sheet: the doctors' fee rules for every treatment under it (target `category`). */
export function CategoryFees({ category, onClose }: { category: Category; onClose: () => void }) {
    return (
        <Modal open onClose={onClose} title={`دستمزد پزشکان «${category.name}»`} wide>
            <FeeRules place={{ target: 'category', id: category.id, name: category.name }} url={route('services.categories.fees', category.id)} title=""
                intro="سهم هر پزشک از پول درمان‌های این دسته و زیردسته‌هایش، مگر درمانی که قانون خودش را دارد؛ به‌جای قانون پایهٔ پزشک به کار می‌رود." />
        </Modal>
    );
}
