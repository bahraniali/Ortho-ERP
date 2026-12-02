/**
 * Settings → «شرط‌های پیش‌فرض درمان» (decisions/0297, owner's decision 3 of 2026-11-09: set once, not in every
 * treatment): the conditions every treatment inherits, each with the treatments it fits (all, or those with more
 * than one visit). A treatment's page shows them «از تنظیمات مطب» and may switch one off or add its own.
 *
 * Rules: saving writes the list and gives every treatment whose path follows its sessions a new path version with
 * it (domain/services/treatmentConditions.ts); running treatments keep theirs. Whose task an unmet condition makes
 * is set on «یادآورها و کارهای خودکار», linked from here. In the `setup` build file, like every settings page.
 */
import { Link, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Card, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ArrowLeft, Plus, Trash2 } from '@/lib/icons';

interface Item { kind: string; doc?: string; scope: 'all' | 'multi'; on: boolean }

export default function TreatmentConditions({ items, kinds, documents, scopes }: { items: Item[]; kinds: Record<string, { label: string; hint: string }>; documents: Record<string, string>; scopes: Record<string, string> }) {
    const form = useForm<{ items: Item[] }>({ items });
    const list = form.data.items;
    const [doc, setDoc] = useState('');
    const set = (i: number, patch: Partial<Item>) => form.setData('items', list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const labelOf = (x: Item) => (x.kind === 'document' ? `مدرک: ${documents[x.doc ?? ''] ?? x.doc}` : kinds[x.kind]?.label ?? x.kind);
    const addDocument = () => {
        if (!doc || list.some((x) => x.kind === 'document' && x.doc === doc)) return;
        form.setData('items', [...list, { kind: 'document', doc, scope: 'all', on: true }]);
        setDoc('');
    };
    const error = Object.values(form.errors)[0];
    return (
        <AppLayout title="شرط‌های پیش‌فرض درمان">
            <PageHeader title="شرط‌های پیش‌فرض درمان" subtitle="شرط‌هایی که همهٔ درمان‌ها پیش از جلسهٔ اول دارند. هر درمان در صفحهٔ خودش («شرط‌ها») می‌تواند یکی را خاموش کند یا شرط خودش را بیفزاید." />
            <div className="grid max-w-3xl gap-4">
                <Card title="شرط‌ها" padded={false}>
                    <ul className="divide-y divide-line">
                        {list.map((x, i) => (
                            <li key={`${x.kind}:${x.doc ?? ''}`} className="flex flex-wrap items-start gap-3 px-4 py-3 sm:px-5">
                                <label className="flex min-w-0 flex-1 basis-64 cursor-pointer items-start gap-2">
                                    <input type="checkbox" className="mt-1 h-4 w-4 accent-brand-600" checked={x.on} onChange={(e) => set(i, { on: e.target.checked })} />
                                    <span>
                                        <span className="font-medium">{labelOf(x)}</span>
                                        {x.kind !== 'document' && <span className="block text-[13px] text-muted">نگه می‌دارد وقتی {kinds[x.kind]?.hint}.</span>}
                                    </span>
                                </label>
                                <div className="flex items-center gap-3">
                                    <select className="input min-h-9 w-auto py-1 text-[13px]" aria-label={`برای کدام درمان‌ها: ${labelOf(x)}`} value={x.scope} onChange={(e) => set(i, { scope: e.target.value as Item['scope'] })}>
                                        {Object.entries(scopes).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                                    </select>
                                    {x.kind === 'document' && <button type="button" className="btn-ghost min-h-9" aria-label="حذف" onClick={() => form.setData('items', list.filter((_, j) => j !== i))}><Trash2 size={16} /></button>}
                                </div>
                            </li>
                        ))}
                    </ul>
                </Card>
                <Card title="مدرک لازم دیگر">
                    <div className="flex flex-wrap items-center gap-2">
                        <select className="input w-auto" aria-label="نوع مدرک" value={doc} onChange={(e) => setDoc(e.target.value)}>
                            <option value="">نوع مدرک…</option>
                            {Object.entries(documents).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                        </select>
                        <button type="button" className="btn-secondary" disabled={!doc} onClick={addDocument}><Plus size={16} />افزودن</button>
                    </div>
                    <p className="mt-2 text-[13px] text-muted">اعتبار هر مدرک (مثلاً OPG شش ماه) از «انواع مدرک» خوانده می‌شود.</p>
                </Card>
                {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <Link href={route('settings.reminders')} className="inline-flex items-center gap-1 text-[13px] text-brand-700 hover:underline"><ArrowLeft size={12} />کار هر شرط برقرارنشده برای کدام نقش: یادآورها و کارهای خودکار</Link>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.put(route('settings.treatment_conditions.update'), { preserveScroll: true })}>ذخیره</button>
                </div>
                <p className="text-[13px] text-muted">با ذخیره، مسیر درمان‌هایی که از جلسه‌هایشان ساخته می‌شود به‌روز می‌شود. درمان‌های در جریان روی نسخهٔ خودشان می‌مانند و درمان‌هایی که مسیر سفارشی دارند شرط‌های مسیر خودشان را نگه می‌دارند.</p>
            </div>
        </AppLayout>
    );
}
