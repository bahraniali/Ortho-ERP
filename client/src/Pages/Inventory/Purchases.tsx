/**
 * «خریدها» (phase 7.2, decisions/0094): the clinic's purchase invoices, newest first, by status, and
 * the suppliers they come from. A new invoice starts as a draft and opens its own page.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, Modal, NumberInput, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort, faNum, money } from '@/lib/format';
import { ArrowRight, Pencil, Plus } from '@/lib/icons';

interface Line { id: number; status: string; status_label: string; invoice_no: string | null; invoice_date: string; total: number; supplier: string | null; lines: number }
interface Supplier { id: number; name: string; phone: string | null; lead_days: number; note: string | null; is_active: boolean }

const TONES: Record<string, 'warn' | 'ok' | 'gray'> = { draft: 'warn', posted: 'ok', voided: 'gray' };

export default function Purchases({ purchases, statuses, status, suppliers }: { purchases: Line[]; statuses: Record<string, string>; status: string; suppliers: Supplier[] }) {
    const [suppliersOpen, setSuppliersOpen] = useState(false);
    const pick = (s: string) => router.get(route('inventory.purchases'), s ? { status: s } : {}, { preserveScroll: true });
    return (
        <AppLayout title="خریدها">
            <PageHeader
                title="خریدها"
                subtitle="صورت‌حساب‌های خرید. پیش‌نویس را با اسکن بارکد پر کنید و با «ثبت در انبار» موجودی را بالا ببرید."
                actions={
                    <>
                        <Link href={route('inventory.index')} className="btn-ghost"><ArrowRight size={16} />انبار</Link>
                        <button type="button" className="btn-secondary" onClick={() => setSuppliersOpen(true)}>تأمین‌کننده‌ها</button>
                        <button type="button" className="btn-primary" onClick={() => router.post(route('inventory.purchases.store'))}><Plus size={18} />صورت‌حساب تازه</button>
                    </>
                }
            />
            <div className="mb-4 flex flex-wrap gap-2">
                {[['', 'همه'], ...Object.entries(statuses)].map(([k, label]) => (
                    <button key={k} type="button" onClick={() => pick(k)} className={`rounded-xl border px-3 py-1.5 text-[13px] ${status === k ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface'}`}>{label}</button>
                ))}
            </div>
            {!purchases.length ? <EmptyState title="صورت‌حسابی نیست">با «صورت‌حساب تازه» اولین خرید را ثبت کنید.</EmptyState> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {purchases.map((p) => (
                            <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                <div className="min-w-0 flex-1">
                                    <Link href={route('inventory.purchases.show', p.id)} className="font-medium hover:text-brand-700">{p.supplier ?? 'بدون تأمین‌کننده'}{p.invoice_no ? ` · صورت‌حساب ${p.invoice_no}` : ''}</Link>
                                    <p className="text-muted">{faDayShort(p.invoice_date)} · {faNum(p.lines)} ردیف · {money(p.total)}</p>
                                </div>
                                <Badge tone={TONES[p.status] ?? 'gray'}>{p.status_label}</Badge>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
            <Suppliers open={suppliersOpen} onClose={() => setSuppliersOpen(false)} suppliers={suppliers} />
        </AppLayout>
    );
}

const blank = { name: '', phone: '', lead_days: 3 as number | string, note: '', is_active: true };

/** The clinic's suppliers: add, change, switch off. */
function Suppliers({ open, onClose, suppliers }: { open: boolean; onClose: () => void; suppliers: Supplier[] }) {
    const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
    const form = useForm(blank);
    const edit = (s: Supplier | 'new') => {
        form.clearErrors();
        form.setData(s === 'new' ? blank : { name: s.name, phone: s.phone ?? '', lead_days: s.lead_days, note: s.note ?? '', is_active: s.is_active });
        setEditing(s);
    };
    const save = () => {
        const done = { preserveScroll: true, onSuccess: () => setEditing(null) };
        if (editing === 'new') form.post(route('inventory.suppliers.store'), done);
        else if (editing) form.put(route('inventory.suppliers.update', editing.id), done);
    };
    return (
        <Modal open={open} onClose={onClose} title="تأمین‌کننده‌ها">
            {editing ? (
                <div className="grid gap-4">
                    <Field label="نام" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                    <Field label="تلفن (اختیاری)" error={form.errors.phone}><input className="input ltr" value={form.data.phone} onChange={(e) => form.setData('phone', e.target.value)} /></Field>
                    <Field label="چند روز طول می‌کشد تا سفارش برسد؟" hint="فهرست خرید با آن می‌گوید کی سفارش بدهید" error={form.errors.lead_days}><NumberInput className="input" value={form.data.lead_days} onChange={(e) => form.setData('lead_days', e.target.value)} /></Field>
                    <Field label="یادداشت (اختیاری)" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                    {editing !== 'new' && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" />}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>بازگشت</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
                    </div>
                </div>
            ) : (
                <div className="grid gap-2">
                    {suppliers.map((s) => (
                        <div key={s.id} className={`flex items-center gap-2 ${s.is_active ? '' : 'opacity-60'}`}>
                            <p className="flex-1">{s.name}{s.phone ? <span className="ltr mr-2 text-[12px] text-muted">{s.phone}</span> : null}</p>
                            <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label={`ویرایش ${s.name}`} onClick={() => edit(s)}><Pencil size={16} /></button>
                        </div>
                    ))}
                    <button type="button" className="btn-primary w-fit" onClick={() => edit('new')}><Plus size={16} />تأمین‌کنندهٔ تازه</button>
                </div>
            )}
        </Modal>
    );
}
