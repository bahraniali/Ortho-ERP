/**
 * One count (phase 7.5, decisions/0097). While open: each item at the place with what the ledger
 * says, and a box for what is on the shelf; an empty box is not counted, so a half-done count never
 * zeroes what nobody looked at. Once posted: the differences, and for estimated materials the factor
 * that would bring the usage rules closer to what was really used.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { Badge, Card, EmptyState, NumberInput, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faNum } from '@/lib/format';
import { ArrowRight, Save } from '@/lib/icons';

interface Line { item: { id: number; name: string; usage_unit: string; measure: 'count' | 'estimate' }; expected: number; counted: number | null; estimate: { used_by_rules: number; factor: number | null } | null }
interface Count { id: number; status: 'draft' | 'posted'; posted_at: string | null; location: { id: number; name: string }; lines: Line[] }

export default function CountPage({ count, statuses }: { count: Count; statuses: Record<string, string> }) {
    return (
        <AppLayout title="انبارگردانی">
            <PageHeader
                title={<span className="flex items-center gap-2">انبارگردانی {count.location.name}<Badge tone={count.status === 'draft' ? 'warn' : 'ok'}>{statuses[count.status]}</Badge></span>}
                subtitle={count.posted_at ? faDate(count.posted_at) : undefined}
                actions={<Link href={route('inventory.counts')} className="btn-ghost"><ArrowRight size={16} />انبارگردانی‌ها</Link>}
            />
            {count.status === 'draft' ? <Draft count={count} /> : <Posted count={count} />}
        </AppLayout>
    );
}

function Draft({ count }: { count: Count }) {
    const form = useForm<{ counts: Record<string, string> }>({ counts: Object.fromEntries(count.lines.map((l) => [String(l.item.id), l.counted === null ? '' : String(l.counted)])) });
    const payload = () => ({ counts: Object.fromEntries(Object.entries(form.data.counts).map(([k, v]) => [k, v === '' ? null : Number(v)])) });
    const save = (then?: () => void) => router.put(route('inventory.counts.update', count.id), payload(), { preserveScroll: true, onSuccess: then });
    const done = Object.values(form.data.counts).filter((v) => v !== '').length;
    if (!count.lines.length) return <EmptyState title="کالایی در این محل نیست">کالایی که محلش اینجاست یا موجودی‌اش اینجاست، در شمارش می‌آید.</EmptyState>;
    return (
        <Card padded={false}>
            <ul className="divide-y divide-line">
                {count.lines.map((l) => (
                    <li key={l.item.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                        <div className="min-w-0 flex-1">
                            <p className="flex items-center gap-2 font-medium">{l.item.name}{l.item.measure === 'estimate' && <Badge>تخمینی</Badge>}</p>
                            <p className="text-muted">در دفتر: {faNum(l.expected)} {l.item.usage_unit}</p>
                        </div>
                        <NumberInput className="input w-28" value={form.data.counts[String(l.item.id)] ?? ''} onChange={(e) => form.setData('counts', { ...form.data.counts, [String(l.item.id)]: e.target.value })} aria-label={`شمارش ${l.item.name}`} />
                        <span className="w-14 text-muted">{l.item.usage_unit}</span>
                    </li>
                ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
                <span className="text-[13px] text-muted">{faNum(done)} از {faNum(count.lines.length)} کالا شمرده شد</span>
                <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn-ghost text-bad" onClick={() => router.delete(route('inventory.counts.discard', count.id))}>حذف</button>
                    <button type="button" className="btn-secondary" onClick={() => save()}><Save size={16} />ذخیره</button>
                    <button type="button" className="btn-primary" disabled={!done} onClick={() => save(() => router.post(route('inventory.counts.post', count.id), {}, { preserveScroll: true }))}>ثبت انبارگردانی</button>
                </div>
            </div>
        </Card>
    );
}

function Posted({ count }: { count: Count }) {
    return (
        <Card padded={false}>
            <ul className="divide-y divide-line">
                {count.lines.map((l) => {
                    const diff = Math.round(((l.counted ?? 0) - l.expected) * 1000) / 1000;
                    return (
                        <li key={l.item.id} className="grid gap-1 px-4 py-3 text-[13px]">
                            <div className="flex flex-wrap items-center gap-3">
                                <p className="flex flex-1 items-center gap-2 font-medium">{l.item.name}{l.item.measure === 'estimate' && <Badge>تخمینی</Badge>}</p>
                                <span className="text-muted">دفتر {faNum(l.expected)} · شمارش {faNum(l.counted)}</span>
                                <span className={`ltr font-medium ${diff < 0 ? 'text-bad' : diff > 0 ? 'text-ok' : 'text-muted'}`}>{diff > 0 ? '+' : ''}{faNum(diff)} {l.item.usage_unit}</span>
                            </div>
                            {l.estimate && l.estimate.used_by_rules > 0 && (
                                <div className="flex flex-wrap items-center gap-2 text-muted">
                                    <span>برآورد قوانین از شمارش قبل: {faNum(l.estimate.used_by_rules)} {l.item.usage_unit}</span>
                                    {l.estimate.factor ? (
                                        <>
                                            <span>· مصرف واقعی حدود {faNum(l.estimate.factor)} برابر برآورد بوده است.</span>
                                            <button type="button" className="btn-secondary min-h-9" onClick={() => router.post(route('inventory.counts.factor', count.id), { item_id: l.item.id }, { preserveScroll: true })}>ضریب {faNum(l.estimate.factor)} روی قوانین این کالا</button>
                                        </>
                                    ) : <span>· برآورد با مصرف جور بود.</span>}
                                </div>
                            )}
                        </li>
                    );
                })}
            </ul>
        </Card>
    );
}
