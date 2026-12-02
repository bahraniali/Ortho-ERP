/**
 * «پوشش بیمه» (decisions/0212): the terms of one coverage row (covered or not, ceilings, franchise, free
 * remainder, yearly limit, pre-approval) and how they read in one line. The insurer's page and the treatment
 * page's «بیمه» tab both edit rows through this sheet, so the two always save the same thing.
 * The split itself is the server's (domain/payments/coverage.ts `splitPrice`); this file never computes money.
 */
import { useForm } from '@inertiajs/react';
import MoneyInput from '@/Components/MoneyInput';
import { ChoiceCards, Field, Modal, NumberInput, Toggle } from '@/Components/ui';
import { faNum, money } from '@/lib/format';
import type { LayerFrom } from '@/Components/services/LayerSource';

/** The terms of a coverage row, as the server sends them. */
export interface CoverageTerms {
    covered: boolean;
    ceiling_percent: number | null;
    ceiling_rials: number | null;
    franchise_percent: number;
    free_remainder: boolean;
    yearly_limit: number | null;
    needs_approval: boolean;
}

/** What a row is about: every treatment, a category or one treatment. */
export type CoverageTarget = 'all' | 'category' | 'service';

/**
 * The row an effective coverage comes from (domain/payments/coverage.ts `EffectiveCoverage.from`) in the
 * shared layer words: «همهٔ درمان‌ها» is the clinic's default; a category row carries the category's name
 * through `nameOf`. Null when no row covers the place. Pure.
 */
export function coverageFrom(from: { target: CoverageTarget; target_id: number } | null | undefined, nameOf: (categoryId: number) => string): LayerFrom | null {
    if (!from) return null;
    if (from.target === 'all') return { level: 'clinic' };
    return { level: from.target, id: from.target_id, name: from.target === 'category' ? nameOf(from.target_id) : undefined };
}

/** A row's terms in one line, e.g. «تا ۷۰٪ · سقف ۵٬۰۰۰٬۰۰۰ · فرانشیز ۱۰٪ · مابقی با رضایت بیمار». */
export function coverText(t: CoverageTerms): string {
    if (!t.covered) return 'پوشش نمی‌دهد';
    return [
        t.ceiling_percent !== null ? `تا ${faNum(t.ceiling_percent)}٪ قیمت` : 'کل قیمت',
        t.ceiling_rials ? `سقف ${money(t.ceiling_rials)}` : null,
        t.franchise_percent ? `فرانشیز ${faNum(t.franchise_percent)}٪` : null,
        t.free_remainder ? 'مابقی با رضایت بیمار' : 'مابقی تخفیف مطب',
        t.yearly_limit ? `${faNum(t.yearly_limit)} بار در سال` : null,
        t.needs_approval ? 'تأیید پیش از درمان' : null,
    ]
        .filter(Boolean)
        .join(' · ');
}

const FRESH: CoverageTerms = { covered: true, ceiling_percent: 70, ceiling_rials: null, franchise_percent: 0, free_remainder: true, yearly_limit: null, needs_approval: false };

/**
 * Inputs: the insurer, the row's target (fixed when `targets` is not given), its current terms (none for a
 * new row) and, on the insurer's page, the categories and treatments a new row may be about.
 */
export default function CoverageEditor({ insurerId, title, target, targetId = 0, terms, targets, onClose }: {
    insurerId: number;
    title: string;
    target: CoverageTarget;
    targetId?: number;
    terms: CoverageTerms | null;
    targets?: { categories: Array<{ id: number; name: string }>; services: Array<{ id: number; name: string }> };
    onClose: () => void;
}) {
    const form = useForm({ target, target_id: targetId, ...(terms ?? FRESH) });
    const d = form.data;
    const errors = form.errors as Record<string, string>;
    const num = (v: string) => (v === '' ? null : Math.max(0, Math.floor(Number(v.replace(/[^\d]/g, '')) || 0)));
    const save = () => form.put(route('settings.insurers.coverage', insurerId), { preserveScroll: true, preserveState: true, onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title={title} wide>
            <div className="grid gap-4">
                {targets && (
                    <>
                        <Field label="برای" error={errors.target}>
                            <ChoiceCards size="sm" value={d.target} onChange={(v) => form.setData((x) => ({ ...x, target: v, target_id: 0 }))} options={[{ value: 'all' as CoverageTarget, label: 'همهٔ درمان‌ها' }, { value: 'category' as CoverageTarget, label: 'یک دسته' }, { value: 'service' as CoverageTarget, label: 'یک درمان' }]} />
                        </Field>
                        {d.target !== 'all' && (
                            <Field label={d.target === 'category' ? 'دسته (زیرشاخه‌هایش هم همین را می‌گیرند)' : 'درمان'} error={errors.target_id}>
                                <select className="input" value={d.target_id || ''} onChange={(e) => form.setData('target_id', Number(e.target.value) || 0)}>
                                    <option value="">انتخاب کنید</option>
                                    {(d.target === 'category' ? targets.categories : targets.services).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                                </select>
                            </Field>
                        )}
                    </>
                )}
                <Toggle checked={d.covered} onChange={(v) => form.setData('covered', v)} label="این بیمه پوشش می‌دهد" />
                {d.covered && (
                    <>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="سهم بیمه از قیمت (درصد، خالی: کل قیمت)" error={errors.ceiling_percent}>
                                <NumberInput value={d.ceiling_percent ?? ''} onChange={(e) => form.setData('ceiling_percent', num(e.target.value))} />
                            </Field>
                            <Field label="سقف پرداخت بیمه (خالی: بی‌سقف)" hint="هرکدام از درصد و سقف کمتر باشد، همان پرداخت می‌شود." error={errors.ceiling_rials}>
                                <MoneyInput value={d.ceiling_rials ?? 0} onChange={(v) => form.setData('ceiling_rials', v || null)} />
                            </Field>
                            <Field label="فرانشیز بیمار (درصد از سهم بیمه)" error={errors.franchise_percent}>
                                <NumberInput value={d.franchise_percent} onChange={(e) => form.setData('franchise_percent', num(e.target.value) ?? 0)} />
                            </Field>
                            <Field label="حد دفعات در سال (اختیاری)" error={errors.yearly_limit}>
                                <NumberInput value={d.yearly_limit ?? ''} onChange={(e) => form.setData('yearly_limit', num(e.target.value) || null)} />
                            </Field>
                        </div>
                        <Field label="مابقی قیمت (بیشتر از سهم بیمه)">
                            <ChoiceCards size="sm" columns={2} value={d.free_remainder ? 'free' : 'tariff'} onChange={(v) => form.setData('free_remainder', v === 'free')} options={[{ value: 'free', label: 'از بیمار، با رضایت امضاشده' }, { value: 'tariff', label: 'نه؛ با تعرفهٔ بیمه، مابقی تخفیف مطب' }]} />
                        </Field>
                        <Toggle checked={d.needs_approval} onChange={(v) => form.setData('needs_approval', v)} label="پیش از درمان تأیید بیمه لازم است" />
                    </>
                )}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || (d.target !== 'all' && !d.target_id)} onClick={save}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
