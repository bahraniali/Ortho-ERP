/**
 * «لابراتوارهای همکار» (decisions/0203): the dental labs the clinic sends work to and each one's price
 * list (what the clinic pays the lab, and how many days it usually takes). A lab or a price line is
 * switched off, never deleted: jobs and the lab's account keep pointing at it.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, EmptyState, Field, Modal, NumberInput, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum, money } from '@/lib/format';
import { Pencil, Plus } from '@/lib/icons';
import UsedIn, { type UsedInMap } from '@/Components/services/UsedIn';

interface Price { id: number; name: string; price: number; turnaround_days: number | null; is_active: boolean }
interface Lab { id: number; name: string; phone: string | null; contact: string | null; address: string | null; is_active: boolean; prices: Price[] }

export default function DentalLabs({ labs, used_in }: { labs: Lab[]; used_in: UsedInMap }) {
    const [lab, setLab] = useState<Lab | 'new' | null>(null);
    const [price, setPrice] = useState<{ lab: Lab; price: Price | null } | null>(null);
    return (
        <AppLayout title="لابراتوارهای همکار">
            <PageHeader title="لابراتوارهای همکار" subtitle="لابراتوارهایی که روکش، بریج، پروتز و گارد را برایشان می‌فرستید، با فهرست قیمت هرکدام" actions={<button type="button" className="btn-primary" onClick={() => setLab('new')}><Plus size={16} />لابراتوار تازه</button>} />
            <div className="grid gap-5">
                {!labs.length && <Card><EmptyState title="هنوز لابراتواری ثبت نشده است." /></Card>}
                {labs.map((l) => (
                    <Card key={l.id} padded={false} className={l.is_active ? '' : 'opacity-70'}
                        title={<span className="flex items-center gap-2">{l.name}{!l.is_active && <Badge>خاموش</Badge>}</span>}
                        actions={<span className="flex gap-1"><button type="button" className="btn-ghost text-[13px]" onClick={() => setLab(l)}><Pencil size={14} />ویرایش</button><button type="button" className="btn-ghost text-[13px]" onClick={() => setPrice({ lab: l, price: null })}><Plus size={14} />قیمت</button></span>}>
                        {(l.phone || l.contact || l.address) && <p className="px-5 pt-3 text-[13px] text-muted">{[l.contact, l.phone, l.address].filter(Boolean).join(' · ')}</p>}
                        <p className="px-5 pt-2"><UsedIn refs={used_in[l.id]} tab="lab" /></p>
                        {l.prices.length ? (
                            <ul className="divide-y divide-line">
                                {l.prices.map((p) => (
                                    <li key={p.id} className={`flex items-center gap-3 px-5 py-2.5 text-[13px] ${p.is_active ? '' : 'opacity-60'}`}>
                                        <span className="min-w-0 flex-1 font-medium">{p.name}</span>
                                        {p.turnaround_days && <span className="text-muted">{faNum(p.turnaround_days)} روز</span>}
                                        <span>{money(p.price)}</span>
                                        <button type="button" className="btn-ghost min-h-9 px-2" aria-label={`ویرایش ${p.name}`} onClick={() => setPrice({ lab: l, price: p })}><Pencil size={14} /></button>
                                    </li>
                                ))}
                            </ul>
                        ) : <p className="px-5 py-4 text-[13px] text-muted">فهرست قیمت ندارد.</p>}
                    </Card>
                ))}
            </div>
            {lab && <LabSheet lab={lab === 'new' ? null : lab} onClose={() => setLab(null)} />}
            {price && <PriceSheet lab={price.lab} price={price.price} onClose={() => setPrice(null)} />}
        </AppLayout>
    );
}

function LabSheet({ lab, onClose }: { lab: Lab | null; onClose: () => void }) {
    const form = useForm({ name: lab?.name ?? '', phone: lab?.phone ?? '', contact: lab?.contact ?? '', address: lab?.address ?? '', is_active: lab?.is_active ?? true });
    const save = () => (lab ? form.put(route('settings.dental_labs.update', lab.id), { preserveScroll: true, onSuccess: onClose }) : form.post(route('settings.dental_labs.store'), { preserveScroll: true, onSuccess: onClose }));
    return (
        <Modal open onClose={onClose} title={lab ? lab.name : 'لابراتوار تازه'}>
            <div className="grid gap-4">
                <Field label="نام" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} autoFocus /></Field>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="تلفن" error={form.errors.phone}><input className="input ltr" inputMode="tel" value={form.data.phone} onChange={(e) => form.setData('phone', e.target.value)} /></Field>
                    <Field label="فرد رابط" error={form.errors.contact}><input className="input" value={form.data.contact} onChange={(e) => form.setData('contact', e.target.value)} /></Field>
                </div>
                <Field label="نشانی" error={form.errors.address}><input className="input" value={form.data.address} onChange={(e) => form.setData('address', e.target.value)} /></Field>
                {lab && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" />}
                <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>انصراف</button><button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button></div>
            </div>
        </Modal>
    );
}

function PriceSheet({ lab, price, onClose }: { lab: Lab; price: Price | null; onClose: () => void }) {
    const form = useForm({ name: price?.name ?? '', price: price?.price ?? 0, turnaround_days: price?.turnaround_days ?? (null as number | null), is_active: price?.is_active ?? true });
    const save = () => (price ? form.put(route('settings.dental_labs.prices.update', [lab.id, price.id]), { preserveScroll: true, onSuccess: onClose }) : form.post(route('settings.dental_labs.prices.store', lab.id), { preserveScroll: true, onSuccess: onClose }));
    return (
        <Modal open onClose={onClose} title={`${lab.name}: ${price ? price.name : 'قیمت تازه'}`}>
            <div className="grid gap-4">
                <Field label="کار" error={form.errors.name}><input className="input" placeholder="مثلاً روکش زیرکونیا" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} autoFocus /></Field>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="قیمت لابراتوار" error={form.errors.price}><MoneyInput value={form.data.price} onChange={(v) => form.setData('price', v)} /></Field>
                    <Field label="زمان معمول (روز)" error={form.errors.turnaround_days}><NumberInput className="input" value={form.data.turnaround_days ?? ''} onChange={(e) => form.setData('turnaround_days', e.target.value ? Number(e.target.value) : null)} /></Field>
                </div>
                {price && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" />}
                <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>انصراف</button><button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button></div>
            </div>
        </Modal>
    );
}
