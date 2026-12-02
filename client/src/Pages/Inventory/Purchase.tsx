/**
 * One purchase invoice (phase 7.2, decisions/0094). While a draft: the header, lines filled by
 * scanning (each scan adds a pack or a unit to that item's line) or by picking an item, and the photo
 * of the paper invoice; «ثبت در انبار» locks it and puts the lines into stock. Once posted it is read
 * only and can only be voided with a reason.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useRef, useState, type KeyboardEvent } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, Field, Modal, NumberInput, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faDayShort, faNum, money } from '@/lib/format';
import { getJson, JsonError, uploadFile } from '@/lib/http';
import { ArrowRight, Barcode, Eye, Plus, Save, Trash2, Upload } from '@/lib/icons';

type Unit = 'usage' | 'purchase';
interface Item { id: number; name: string; usage_unit: string; purchase_unit: string; per_purchase: number }
interface Line { item: Item; qty: number; unit: Unit; usage_qty: number; unit_price: number; line_total: number; lot: string | null; expires_on: string | null }
interface Purchase {
    id: number;
    status: 'draft' | 'posted' | 'voided';
    supplier: { id: number; name: string } | null;
    invoice_no: string | null;
    invoice_date: string;
    location: { id: number; name: string };
    note: string | null;
    total: number;
    has_scan: boolean;
    lines: Line[];
    posted_at: string | null;
    voided: { at: string; reason: string } | null;
}
interface FormLine { item_id: number; qty: number | string; unit: Unit; unit_price: number; lot: string; expires_on: string | null }

const unitName = (it: Item | undefined, u: Unit) => (it ? (u === 'purchase' ? it.purchase_unit : it.usage_unit) : '');

export default function PurchasePage({ purchase, items, suppliers, locations, statuses }: { purchase: Purchase; items: Item[]; suppliers: Array<{ id: number; name: string }>; locations: Array<{ id: number; name: string }>; statuses: Record<string, string> }) {
    const draft = purchase.status === 'draft';
    return (
        <AppLayout title="صورت‌حساب خرید">
            <PageHeader
                title={<span className="flex items-center gap-2">صورت‌حساب خرید <Badge tone={draft ? 'warn' : purchase.status === 'posted' ? 'ok' : 'gray'}>{statuses[purchase.status]}</Badge></span>}
                subtitle={purchase.supplier?.name ?? 'بدون تأمین‌کننده'}
                actions={<Link href={route('inventory.purchases')} className="btn-ghost"><ArrowRight size={16} />خریدها</Link>}
            />
            {draft ? <DraftEditor purchase={purchase} items={items} suppliers={suppliers} locations={locations} /> : <PostedView purchase={purchase} />}
        </AppLayout>
    );
}

function DraftEditor({ purchase, items, suppliers, locations }: { purchase: Purchase; items: Item[]; suppliers: Array<{ id: number; name: string }>; locations: Array<{ id: number; name: string }> }) {
    const byId = new Map(items.map((i) => [i.id, i]));
    const form = useForm({
        supplier_id: purchase.supplier?.id ?? null as number | null,
        invoice_no: purchase.invoice_no ?? '',
        invoice_date: purchase.invoice_date,
        location_id: purchase.location.id,
        note: purchase.note ?? '',
        lines: purchase.lines.map((l): FormLine => ({ item_id: l.item.id, qty: l.qty, unit: l.unit, unit_price: l.unit_price, lot: l.lot ?? '', expires_on: l.expires_on })),
    });
    const [code, setCode] = useState('');
    const [scanError, setScanError] = useState('');
    const [picked, setPicked] = useState('');
    const lines = form.data.lines;
    const setLine = (i: number, patch: Partial<FormLine>) => form.setData('lines', lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
    const addOne = (itemId: number, unit: Unit) => {
        const at = lines.findIndex((l) => l.item_id === itemId && l.unit === unit);
        if (at >= 0) setLine(at, { qty: Number(lines[at].qty || 0) + 1 });
        else form.setData('lines', [...lines, { item_id: itemId, qty: 1, unit, unit_price: 0, lot: '', expires_on: null }]);
    };
    const scan = async (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const typed = code.trim();
        if (!typed) return;
        setCode('');
        try {
            const hit = await getJson<{ item_id: number; unit: Unit }>(`${route('inventory.barcode')}?${new URLSearchParams({ code: typed })}`);
            setScanError('');
            addOne(hit.item_id, hit.unit);
        } catch (err) {
            setScanError(err instanceof JsonError ? Object.values(err.errors)[0] ?? err.message : 'بارکد خوانده نشد.');
        }
    };
    const errorOf = (k: string) => (form.errors as Record<string, string | undefined>)[k];
    const total = lines.reduce((s, l) => s + Math.round(Number(l.qty || 0) * l.unit_price), 0);
    const save = (then?: () => void) => form.put(route('inventory.purchases.update', purchase.id), { preserveScroll: true, onSuccess: then });
    const post = () => save(() => router.post(route('inventory.purchases.post', purchase.id), {}, { preserveScroll: true }));
    return (
        <div className="grid gap-4">
            <Card title="مشخصات صورت‌حساب">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="تأمین‌کننده" error={form.errors.supplier_id} hint={!suppliers.length ? 'از صفحهٔ «خریدها» ← «تأمین‌کننده‌ها» اضافه کنید.' : undefined}>
                        <select className="input" value={form.data.supplier_id ?? ''} onChange={(e) => form.setData('supplier_id', e.target.value ? Number(e.target.value) : null)}>
                            <option value="">—</option>
                            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                    </Field>
                    <Field label="شمارهٔ صورت‌حساب" error={form.errors.invoice_no}><input className="input ltr" value={form.data.invoice_no} onChange={(e) => form.setData('invoice_no', e.target.value)} /></Field>
                    <Field label="تاریخ صورت‌حساب" error={form.errors.invoice_date}><JalaliDateInput value={form.data.invoice_date} onChange={(v) => form.setData('invoice_date', v)} /></Field>
                    <Field label="ورود به" error={form.errors.location_id}>
                        <select className="input" value={form.data.location_id} onChange={(e) => form.setData('location_id', Number(e.target.value))}>
                            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </select>
                    </Field>
                    <Field label="یادداشت (اختیاری)" className="sm:col-span-2" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                </div>
                <ScanUpload purchase={purchase} />
            </Card>

            <Card title="اقلام">
                <div className="mb-4 grid gap-3 sm:grid-cols-2">
                    <Field label="اسکن بارکد" hint="هر اسکن یک بسته یا یک واحد به ردیف همان کالا اضافه می‌کند." error={scanError}>
                        <div className="relative">
                            <Barcode size={16} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-faint" />
                            <input className="input ltr pr-9 font-mono" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={scan} placeholder="بارکدخوان را اینجا بزنید" aria-label="اسکن بارکد" />
                        </div>
                    </Field>
                    <Field label="یا انتخاب کالا">
                        <div className="flex gap-2">
                            <select className="input flex-1" value={picked} onChange={(e) => setPicked(e.target.value)}>
                                <option value="">—</option>
                                {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                            </select>
                            <button type="button" className="btn-secondary" disabled={!picked} onClick={() => { addOne(Number(picked), 'purchase'); setPicked(''); }}><Plus size={16} />افزودن</button>
                        </div>
                    </Field>
                </div>
                {form.errors.lines && <p className="mb-3 text-[13px] text-bad">{form.errors.lines}</p>}
                {!lines.length ? <p className="text-[13px] text-muted">هنوز ردیفی نیست.</p> : (
                    <ul className="divide-y divide-line">
                        {lines.map((l, i) => {
                            const it = byId.get(l.item_id);
                            const err = (k: string) => errorOf(`lines.${i}.${k}`);
                            return (
                                <li key={i} className="grid gap-3 py-3 sm:grid-cols-12 sm:items-end">
                                    <p className="font-medium sm:col-span-12">{it?.name ?? 'کالای غیرفعال'}{err('item_id') && <span className="mr-2 text-[12px] text-bad">{err('item_id')}</span>}</p>
                                    <Field label="تعداد" className="sm:col-span-2" error={err('qty')}><NumberInput className="input" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></Field>
                                    <Field label="واحد" className="sm:col-span-2">
                                        <select className="input" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value as Unit })}>
                                            <option value="purchase">{unitName(it, 'purchase')}</option>
                                            <option value="usage">{unitName(it, 'usage')}</option>
                                        </select>
                                    </Field>
                                    <Field label={`قیمت هر ${unitName(it, l.unit)}`} className="sm:col-span-3" error={err('unit_price')}><MoneyInput value={l.unit_price} onChange={(v) => setLine(i, { unit_price: v })} /></Field>
                                    <Field label="سری ساخت" className="sm:col-span-2"><input className="input ltr" value={l.lot} onChange={(e) => setLine(i, { lot: e.target.value })} /></Field>
                                    <Field label="انقضا" className="sm:col-span-3"><JalaliDateInput optional value={l.expires_on ?? ''} onChange={(v) => setLine(i, { expires_on: v || null })} /></Field>
                                    <div className="flex items-center justify-between gap-2 sm:col-span-12">
                                        <span className="text-[13px] text-muted">
                                            {it && l.unit === 'purchase' ? `= ${faNum(Number(l.qty || 0) * it.per_purchase)} ${it.usage_unit} · ` : ''}جمع ردیف {money(Math.round(Number(l.qty || 0) * l.unit_price))}
                                        </span>
                                        <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label="حذف ردیف" onClick={() => form.setData('lines', lines.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                    <p className="font-medium">جمع صورت‌حساب: {money(total)}{errorOf('total') && <span className="mr-2 text-[13px] text-bad">{errorOf('total')}</span>}</p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className="btn-ghost text-bad" onClick={() => router.delete(route('inventory.purchases.discard', purchase.id))}>حذف پیش‌نویس</button>
                        <button type="button" className="btn-secondary" disabled={form.processing} onClick={() => save()}><Save size={16} />ذخیره</button>
                        <button type="button" className="btn-primary" disabled={form.processing || !lines.length} onClick={post}>ثبت در انبار</button>
                    </div>
                </div>
            </Card>
        </div>
    );
}

/** The paper invoice's photo or PDF: upload or replace, and open it. */
function ScanUpload({ purchase }: { purchase: Purchase }) {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const send = async (file: File | undefined) => {
        if (!file) return;
        setBusy(true);
        setError('');
        try {
            await uploadFile(route('inventory.purchases.scan', purchase.id), file);
            router.reload({ only: ['purchase'] });
        } catch (e) {
            setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'ارسال فایل ناموفق بود.');
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="mt-4 flex flex-wrap items-center gap-2">
            <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e) => send(e.target.files?.[0])} />
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}><Upload size={16} />{purchase.has_scan ? 'عکس تازهٔ صورت‌حساب' : 'عکس صورت‌حساب'}</button>
            {purchase.has_scan && <a href={route('inventory.purchases.scan.show', purchase.id)} target="_blank" rel="noreferrer" className="btn-ghost"><Eye size={16} />دیدن صورت‌حساب</a>}
            {error && <span className="text-[13px] text-bad">{error}</span>}
        </div>
    );
}

function PostedView({ purchase }: { purchase: Purchase }) {
    const [voiding, setVoiding] = useState(false);
    const form = useForm({ reason: '' });
    return (
        <div className="grid gap-4">
            <Card>
                <dl className="grid gap-2 text-[13px] sm:grid-cols-2">
                    <div><dt className="text-muted">شمارهٔ صورت‌حساب</dt><dd className="ltr text-right">{purchase.invoice_no ?? '—'}</dd></div>
                    <div><dt className="text-muted">تاریخ صورت‌حساب</dt><dd>{faDayShort(purchase.invoice_date)}</dd></div>
                    <div><dt className="text-muted">ورود به</dt><dd>{purchase.location.name}</dd></div>
                    <div><dt className="text-muted">ثبت در انبار</dt><dd>{faDate(purchase.posted_at)}</dd></div>
                    {purchase.note && <div className="sm:col-span-2"><dt className="text-muted">یادداشت</dt><dd>{purchase.note}</dd></div>}
                    {purchase.voided && <div className="sm:col-span-2"><dt className="text-muted">ابطال</dt><dd>{faDate(purchase.voided.at)} · {purchase.voided.reason}</dd></div>}
                </dl>
                {purchase.has_scan && <a href={route('inventory.purchases.scan.show', purchase.id)} target="_blank" rel="noreferrer" className="btn-ghost mt-3"><Eye size={16} />دیدن صورت‌حساب</a>}
            </Card>
            <Card title="اقلام" padded={false}>
                <ul className="divide-y divide-line">
                    {purchase.lines.map((l, i) => (
                        <li key={i} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                            <div className="min-w-0 flex-1">
                                <p className="font-medium">{l.item.name}</p>
                                <p className="text-muted">
                                    {faNum(l.qty)} {unitName(l.item, l.unit)}{l.unit === 'purchase' ? ` (${faNum(l.usage_qty)} ${l.item.usage_unit})` : ''} × {money(l.unit_price)}
                                    {l.lot ? ` · سری ${l.lot}` : ''}{l.expires_on ? ` · انقضا ${faDayShort(l.expires_on)}` : ''}
                                </p>
                            </div>
                            <span className="font-medium">{money(l.line_total)}</span>
                        </li>
                    ))}
                </ul>
                <p className="border-t border-line px-4 py-3 font-medium">جمع صورت‌حساب: {money(purchase.total)}</p>
            </Card>
            {purchase.status === 'posted' && (
                <div><button type="button" className="btn-ghost text-bad" onClick={() => setVoiding(true)}>ابطال صورت‌حساب</button></div>
            )}
            <Modal open={voiding} onClose={() => setVoiding(false)} title="ابطال صورت‌حساب">
                <div className="grid gap-4">
                    <p className="text-[13px] text-muted">موجودی همهٔ ردیف‌ها از انبار کم می‌شود. صورت‌حساب و ابطالش هر دو در دفتر می‌مانند.</p>
                    <Field label="دلیل" error={form.errors.reason}><input className="input" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setVoiding(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('inventory.purchases.void', purchase.id), { preserveScroll: true, onSuccess: () => setVoiding(false) })}>ابطال</button>
                    </div>
                </div>
            </Modal>
        </div>
    );
}
