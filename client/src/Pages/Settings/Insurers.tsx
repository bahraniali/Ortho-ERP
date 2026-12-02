/**
 * Settings → «بیمه‌های طرف قرارداد» (decisions/0117, 0212): each insurer's contract (number, dates, the
 * documents it asks for) and what it covers, for every treatment, a category of «درخت درمان» or one
 * treatment. The same rows show on each treatment's «بیمه» tab. Each insurer's defaults fill a new tariff
 * row of a price level (decisions/0223). An insurer is switched off, never deleted,
 * so issued invoices keep its name.
 */
import { Link, router, useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import CoverageEditor, { coverText, type CoverageTarget, type CoverageTerms } from '@/Components/insurance/CoverageEditor';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { OVER_TARIFF, OVER_TARIFF_OPTIONS, type OverTariff } from '@/Components/insurance/tariff';
import UsedIn, { type UsedInMap } from '@/Components/services/UsedIn';
import { Badge, Card, ChoiceCards, EmptyState, Field, NumberInput, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDate, faNum } from '@/lib/format';
import { Pencil, Plus, Trash2 } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Insurer { id: number; name: string; contract_no: string | null; contract_from: string | null; contract_until: string | null; required_documents: string[]; default_over_tariff: OverTariff; default_share_percent: number; accounting_code: string | null; is_active: boolean }
interface Row extends CoverageTerms { id: number; insurer_id: number; target: CoverageTarget; target_id: number }
interface Named { id: number; name: string }
/** `used_in`: per insurer, the treatments and categories with a coverage row of their own («استفاده در», decisions/0211). */
interface Props { insurers: Insurer[]; coverage: Row[]; categories: Named[]; services: Named[]; document_kinds: Array<{ code: string; label: string }>; used_in: UsedInMap }

function InsurerForm({ insurer, kinds, onDone }: { insurer?: Insurer; kinds: Props['document_kinds']; onDone?: () => void }) {
    const form = useForm({ name: insurer?.name ?? '', contract_no: insurer?.contract_no ?? '', contract_from: insurer?.contract_from ?? '', contract_until: insurer?.contract_until ?? '', required_documents: insurer?.required_documents ?? [], default_over_tariff: insurer?.default_over_tariff ?? ('patient_choice' as OverTariff), default_share_percent: insurer?.default_share_percent ?? 0, accounting_code: insurer?.accounting_code ?? '', is_active: insurer?.is_active ?? true });
    const submit = () => {
        const done = { preserveScroll: true, onSuccess: () => (insurer ? onDone?.() : form.reset()) };
        if (insurer) form.put(route('settings.insurers.update', insurer.id), done);
        else form.post(route('settings.insurers.store'), done);
    };
    return (
        <div className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="نام" error={form.errors.name}><input className="input" placeholder="مثلاً بیمهٔ تکمیلی ..." value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                <Field label="شمارهٔ قرارداد (اختیاری)" error={form.errors.contract_no}><input className="input ltr" value={form.data.contract_no} onChange={(e) => form.setData('contract_no', e.target.value)} /></Field>
                <Field label="شروع قرارداد" error={form.errors.contract_from}><JalaliDateInput optional value={form.data.contract_from} onChange={(v) => form.setData('contract_from', v)} /></Field>
                <Field label="پایان قرارداد" error={form.errors.contract_until}><JalaliDateInput optional value={form.data.contract_until} onChange={(v) => form.setData('contract_until', v)} /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="پیش‌فرض: اگر قیمت درمان از تعرفهٔ بیمه بالاتر بود" error={form.errors.default_over_tariff} hint="ردیف بیمهٔ تازه در هر صف قیمت با این پر می‌شود.">
                    <select className="input" value={form.data.default_over_tariff} onChange={(e) => form.setData('default_over_tariff', e.target.value as OverTariff)}>
                        {OVER_TARIFF_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </Field>
                <Field label="پیش‌فرض سهم بیمار (درصد از تعرفهٔ بیمه)" error={form.errors.default_share_percent} hint="در ردیف تازه، سهم بیمار از پرداختی بیمه حساب می‌شود.">
                    <NumberInput className="input" value={form.data.default_share_percent} onChange={(e) => form.setData('default_share_percent', Math.min(100, Number(e.target.value || 0)))} />
                </Field>
            </div>
            <Field label="کد حساب «طلب از این بیمه» در حسابداری" error={form.errors.accounting_code} hint="در خروجی سپیدار و حسابفا، طلب از هر بیمه حساب جدای خود را دارد. خالی بماند تا حسابدار تعیین کند.">
                <input className="input ltr" inputMode="numeric" value={form.data.accounting_code} onChange={(e) => form.setData('accounting_code', e.target.value)} />
            </Field>
            {kinds.length > 0 && (
                <Field label="مدارکی که بیمه می‌خواهد" error={form.errors.required_documents}>
                    <ChoiceCards size="sm" multiple columns={3} value={form.data.required_documents} onChange={(v) => form.setData('required_documents', v)} options={kinds.map((k) => ({ value: k.code, label: k.label }))} />
                </Field>
            )}
            <div className="flex flex-wrap items-center justify-end gap-3">
                {insurer && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={form.data.is_active} onChange={(e) => form.setData('is_active', e.target.checked)} />فعال</label>}
                {insurer && <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>}
                <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>{insurer ? 'ذخیره' : 'افزودن'}</button>
            </div>
        </div>
    );
}

/** The editor's state: a row to change, or a new row for an insurer. */
type Editing = { insurer: Insurer; row: Row | null };

export default function Insurers({ insurers, coverage, categories, services, document_kinds, used_in }: Props) {
    const { auth } = usePage<SharedProps>().props;
    const [editing, setEditing] = useState<number | null>(null);
    const [cover, setCover] = useState<Editing | null>(null);
    const targetName = (r: Row) => (r.target === 'all' ? 'همهٔ درمان‌ها' : r.target === 'category' ? `دستهٔ ${categories.find((c) => c.id === r.target_id)?.name ?? '—'}` : services.find((s) => s.id === r.target_id)?.name ?? 'درمان خاموش');
    const remove = async (insurer: Insurer, r: Row) => {
        if (!(await ask(`پوشش «${targetName(r)}» برداشته شود؟ این مورد پوشش ردیف بالاترش را می‌گیرد.`, { ok: 'برداشتن', danger: true }))) return;
        router.delete(route('settings.insurers.coverage.destroy', [insurer.id, r.id]), { preserveScroll: true });
    };
    const kindLabel = (code: string) => document_kinds.find((k) => k.code === code)?.label ?? code;
    return (
        <AppLayout title="بیمه‌ها">
            <PageHeader title="بیمه‌های طرف قرارداد" subtitle="قرارداد هر بیمه و پوشش آن برای همهٔ درمان‌ها، یک دسته یا یک درمان. نزدیک‌ترین ردیف برنده است: درمان، بعد دسته‌اش و دسته‌های بالاتر، بعد «همهٔ درمان‌ها». همین پوشش در تب «بیمه» صفحهٔ هر درمان هم هست." actions={auth?.permissions.includes('payments.record') && <Link href={route('claims.index')} className="btn-secondary">طلب از بیمه</Link>} />
            <Card title="بیمهٔ تازه" className="mb-4"><InsurerForm kinds={document_kinds} /></Card>
            {!insurers.length ? <Card><EmptyState title="هنوز بیمه‌ای افزوده نشده است" /></Card> : (
                <div className="grid gap-4">
                    {insurers.map((i) => {
                        const rows = coverage.filter((r) => r.insurer_id === i.id);
                        return (
                            <Card key={i.id} padded={false} className={i.is_active ? '' : 'opacity-70'}
                                title={<span className="flex flex-wrap items-center gap-2">{i.name}{!i.is_active && <Badge>خاموش</Badge>}</span>}
                                actions={<span className="flex gap-1"><button type="button" className="btn-ghost text-[13px]" onClick={() => setEditing(i.id)}><Pencil size={14} />قرارداد</button><button type="button" className="btn-ghost text-[13px]" onClick={() => setCover({ insurer: i, row: null })}><Plus size={14} />پوشش</button></span>}>
                                <div className="px-4 pt-3 text-[13px] sm:px-5">
                                    {editing === i.id ? <InsurerForm insurer={i} kinds={document_kinds} onDone={() => setEditing(null)} /> : (
                                        <p className="text-muted">
                                            {i.contract_no ? `قرارداد ${i.contract_no}` : 'بدون شمارهٔ قرارداد'}
                                            {i.contract_from || i.contract_until ? ` · ${i.contract_from ? faDate(i.contract_from) : '—'} تا ${i.contract_until ? faDate(i.contract_until) : '—'}` : ''}
                                            {i.required_documents.length > 0 && ` · مدارک: ${i.required_documents.map(kindLabel).join('، ')}`}
                                            {` · پیش‌فرض تعرفهٔ بالاتر: ${OVER_TARIFF[i.default_over_tariff]}${i.default_share_percent ? ` · سهم بیمار ${faNum(i.default_share_percent)}٪` : ''}`}
                                        </p>
                                    )}
                                    <UsedIn refs={used_in[i.id]} tab="insurance" empty="پوشش مخصوص هیچ درمان یا دسته‌ای ندارد" />
                                </div>
                                {rows.length ? (
                                    <ul className="mt-2 divide-y divide-line">
                                        {rows.map((r) => (
                                            <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px] sm:px-5">
                                                <span className="min-w-0 flex-1"><span className="font-medium">{targetName(r)}</span><span className="block text-muted">{coverText(r)}</span></span>
                                                <button type="button" className="btn-ghost min-h-9 px-2" aria-label={`ویرایش پوشش ${targetName(r)}`} onClick={() => setCover({ insurer: i, row: r })}><Pencil size={14} /></button>
                                                <button type="button" className="btn-ghost min-h-9 px-2" aria-label={`برداشتن پوشش ${targetName(r)}`} onClick={() => remove(i, r)}><Trash2 size={14} /></button>
                                            </li>
                                        ))}
                                    </ul>
                                ) : <p className="px-4 py-4 text-[13px] text-muted sm:px-5">هنوز پوششی تعریف نشده؛ تا وقتی ردیفی نباشد، این بیمه هیچ درمانی را پوشش نمی‌دهد.</p>}
                            </Card>
                        );
                    })}
                </div>
            )}
            {cover && (
                <CoverageEditor
                    insurerId={cover.insurer.id}
                    title={cover.row ? `پوشش ${cover.insurer.name}: ${targetName(cover.row)}` : `پوشش تازهٔ ${cover.insurer.name}`}
                    target={cover.row?.target ?? 'all'}
                    targetId={cover.row?.target_id ?? 0}
                    terms={cover.row}
                    targets={cover.row ? undefined : { categories, services }}
                    onClose={() => setCover(null)}
                />
            )}
        </AppLayout>
    );
}
