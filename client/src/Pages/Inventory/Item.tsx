/**
 * One item's stock (phase 7.3, decisions/0095): on hand, by place and by lot (first to expire first,
 * those near expiry flagged), and its ledger, newest first. Costs and value only for whoever manages
 * the inventory; the server leaves them out for anyone else.
 */
import { Link } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faDayShort, faNum, money } from '@/lib/format';
import { ArrowRight } from '@/lib/icons';

interface Move { id: number; at: string; kind: string; kind_label: string; qty: number; unit_cost: number | null; location: string; lot: string | null; expires_on: string | null; ref_type: string | null; ref_id: number | null; note: string | null; by: string | null }
interface Props {
    item: { id: number; name: string; usage_unit: string; purchase_unit: string; per_purchase: number };
    on_hand: number;
    cost: { avg: number; value: number } | null;
    places: Array<{ name: string; qty: number }>;
    lots: Array<{ place: string; lot: string | null; expires_on: string | null; qty: number }>;
    warn_before: string;
    moves: Move[];
}

const signed = (n: number) => `${n > 0 ? '+' : ''}${faNum(n)}`;

/** Where a ledger row came from, linked when it has a page. */
function Source({ m }: { m: Move }) {
    if (m.ref_type === 'purchase' && m.ref_id) return <Link href={route('inventory.purchases.show', m.ref_id)} className="hover:text-brand-700">صورت‌حساب خرید</Link>;
    if (m.ref_type === 'session' && m.ref_id) return <Link href={route('sessions.show', m.ref_id)} className="hover:text-brand-700">جلسهٔ بالینی</Link>;
    if (m.ref_type === 'count' && m.ref_id) return <Link href={route('inventory.counts.show', m.ref_id)} className="hover:text-brand-700">انبارگردانی</Link>;
    if (m.ref_type === 'manual') return <>دستی</>;
    return null;
}

export default function InventoryItem({ item, on_hand, cost, places, lots, warn_before, moves }: Props) {
    const unit = item.usage_unit;
    return (
        <AppLayout title={item.name}>
            <PageHeader title={item.name} subtitle={`هر ${item.purchase_unit} = ${faNum(item.per_purchase)} ${unit}`} actions={<Link href={route('inventory.index')} className="btn-ghost"><ArrowRight size={16} />انبار</Link>} />
            <div className="mb-4 grid gap-4 sm:grid-cols-3">
                <Card><p className="text-[13px] text-muted">موجودی</p><p className={`text-xl font-semibold ${on_hand < 0 ? 'text-bad' : ''}`}>{faNum(on_hand)} {unit}</p>{on_hand < 0 && <p className="text-[12px] text-bad">بیش از ثبت‌شده مصرف شده؛ خرید یا انبارگردانی ثبت نشده است.</p>}</Card>
                {cost && <Card><p className="text-[13px] text-muted">میانگین موزون هر {unit}</p><p className="text-xl font-semibold">{money(cost.avg)}</p></Card>}
                {cost && <Card><p className="text-[13px] text-muted">ارزش موجودی</p><p className="text-xl font-semibold">{money(cost.value)}</p></Card>}
            </div>
            <div className="mb-4 grid gap-4 lg:grid-cols-2">
                <Card title="به تفکیک محل">
                    {!places.length ? <p className="text-[13px] text-muted">موجودی ندارد.</p> : (
                        <ul className="grid gap-1 text-[13px]">{places.map((p) => <li key={p.name} className="flex justify-between"><span>{p.name}</span><span>{faNum(p.qty)} {unit}</span></li>)}</ul>
                    )}
                </Card>
                <Card title="سری‌ها، اول آن که زودتر منقضی می‌شود">
                    {!lots.length ? <p className="text-[13px] text-muted">سری ثبت‌شده‌ای نمانده.</p> : (
                        <ul className="grid gap-1 text-[13px]">
                            {lots.map((l, i) => (
                                <li key={i} className="flex flex-wrap items-center justify-between gap-2">
                                    <span>{l.lot ? <span className="ltr inline-block">{l.lot}</span> : 'بدون سری'} · {l.place}</span>
                                    <span className="flex items-center gap-2">
                                        {l.expires_on && <Badge tone={l.expires_on <= warn_before ? 'warn' : 'gray'}>انقضا {faDayShort(l.expires_on)}</Badge>}
                                        {faNum(l.qty)} {unit}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>
            </div>
            <Card title="دفتر گردش کالا" padded={false}>
                {!moves.length ? <div className="p-4"><EmptyState title="گردشی ثبت نشده">با ثبت یک صورت‌حساب خرید، موجودی این کالا شروع می‌شود.</EmptyState></div> : (
                    <ul className="divide-y divide-line">
                        {moves.map((m) => (
                            <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium">{m.kind_label} <span className="font-normal text-muted">· <Source m={m} /></span></p>
                                    <p className="text-muted">{faDateTime(m.at)} · {m.location}{m.lot ? ` · سری ${m.lot}` : ''}{m.by ? ` · ${m.by}` : ''}{m.note ? ` · ${m.note}` : ''}</p>
                                </div>
                                {m.unit_cost !== null && <span className="text-muted">{money(m.unit_cost)}</span>}
                                <span className={`ltr font-medium ${m.qty < 0 ? 'text-bad' : 'text-ok'}`}>{signed(m.qty)}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
        </AppLayout>
    );
}
