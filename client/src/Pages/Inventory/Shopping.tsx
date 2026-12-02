/**
 * «فهرست خرید» (phase 7.7, decisions/0099): what to buy, grouped by usual supplier, with the day stock
 * runs low (counting booked visits' kits) and the day to order by. One tap turns a supplier's lines
 * into a draft invoice; the manager checks the prices against the supplier's and posts it as usual.
 */
import { Link, router } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort } from '@/lib/format';
import { ArrowRight } from '@/lib/icons';

interface Line {
    item: { id: number; name: string; usage_unit: string; purchase_unit: string; per_purchase: number; critical: boolean };
    on_hand: number;
    reserved: number;
    projected: number;
    reorder_level: number | null;
    low_on: string;
    order_by: string;
    packs: number;
    in_draft: number | null;
}
interface Group { supplier: { id: number; name: string; lead_days: number } | null; lines: Line[] }

const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 3 });
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' });

export default function Shopping({ groups }: { groups: Group[] }) {
    const draft = (g: Group) => router.post(route('inventory.shopping.draft'), { supplier_id: g.supplier?.id ?? null });
    return (
        <AppLayout title="فهرست خرید">
            <PageHeader
                title="فهرست خرید"
                subtitle="کالاهایی که موجودی‌شان پس از نوبت‌های رزروشده به نقطهٔ سفارش نمی‌رسد. روز سفارش با زمان رسیدن سفارش هر تأمین‌کننده حساب شده است."
                actions={<Link href={route('inventory.index')} className="btn-ghost"><ArrowRight size={16} />انبار</Link>}
            />
            {!groups.length ? <EmptyState title="چیزی برای خرید نیست">موجودی همهٔ کالاها با نوبت‌های رزروشده بالای نقطهٔ سفارش است.</EmptyState> : (
                <div className="grid gap-4">
                    {groups.map((g) => {
                        const open = g.lines.filter((l) => !l.in_draft).length;
                        return (
                            <Card key={g.supplier?.id ?? 'none'} padded={false}>
                                <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
                                    <p className="flex-1 font-medium">{g.supplier ? `${g.supplier.name} · رسیدن سفارش ${fa(g.supplier.lead_days)} روز` : 'بدون تأمین‌کنندهٔ معمول'}</p>
                                    <button type="button" className="btn-primary" disabled={!open} onClick={() => draft(g)}>ساخت پیش‌نویس صورت‌حساب</button>
                                </div>
                                <ul className="divide-y divide-line">
                                    {g.lines.map((l) => (
                                        <li key={l.item.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                            <div className="min-w-0 flex-1">
                                                <p className="flex flex-wrap items-center gap-2 font-medium">
                                                    <Link href={route('inventory.items.show', l.item.id)} className="hover:text-brand-700">{l.item.name}</Link>
                                                    {l.item.critical && <Badge tone="brand">حیاتی</Badge>}
                                                    {l.order_by <= today && <Badge tone="warn">همین امروز سفارش دهید</Badge>}
                                                    {l.in_draft && <Link href={route('inventory.purchases.show', l.in_draft)}><Badge>در پیش‌نویس</Badge></Link>}
                                                </p>
                                                <p className="text-muted">
                                                    موجودی {fa(l.on_hand)} · رزرو نوبت‌ها {fa(l.reserved)} · پس از نوبت‌ها <span className={l.projected < 0 ? 'text-bad' : ''}>{fa(l.projected)}</span> {l.item.usage_unit}
                                                    {l.reorder_level !== null ? ` · نقطهٔ سفارش ${fa(l.reorder_level)}` : ''}
                                                </p>
                                                <p className="text-muted">کم می‌آید {faDayShort(l.low_on)} · سفارش تا {faDayShort(l.order_by)}</p>
                                            </div>
                                            <span className="font-medium">{fa(l.packs)} {l.item.purchase_unit}</span>
                                        </li>
                                    ))}
                                </ul>
                            </Card>
                        );
                    })}
                </div>
            )}
        </AppLayout>
    );
}
