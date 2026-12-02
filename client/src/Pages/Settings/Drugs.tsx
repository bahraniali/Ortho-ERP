/**
 * Settings → «داروهای نسخه» (decisions/0334): the drugs the clinic prescribes, each with the dose and amount it usually
 * writes, so a doctor's «نسخهٔ تازه» is a few taps. A drug is switched off, never deleted; a short list of drugs dentists
 * often prescribe can be added once and then reviewed.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Pencil, Pill, Plus } from '@/lib/icons';

interface Drug { id: number; name: string; dose: string | null; amount: string | null; is_active: boolean }

export default function Drugs({ drugs }: { drugs: Drug[] }) {
    const [editing, setEditing] = useState<Drug | 'new' | null>(null);
    const starter = () => router.post(route('settings.drugs.starter'), {}, { preserveScroll: true });
    return (
        <AppLayout title="داروهای نسخه">
            <PageHeader title="داروهای نسخه" subtitle="داروهایی که پزشکان مطب تجویز می‌کنند، با دوز و مقدار همیشگی. در «نسخهٔ تازه» پروندهٔ بیمار انتخاب می‌شوند و پیش از چاپ قابل تغییرند."
                actions={<>
                    <button type="button" className="btn-secondary" onClick={starter}>افزودن داروهای رایج</button>
                    <button type="button" className="btn-primary" onClick={() => setEditing('new')}><Plus size={18} />داروی تازه</button>
                </>} />
            {!drugs.length ? (
                <Card><EmptyState title="هنوز دارویی ثبت نشده است.">داروهای مطب را یکی‌یکی اضافه کنید یا با «افزودن داروهای رایج» از چند داروی رایج دندان‌پزشکی شروع کنید و دوز هرکدام را بازبینی کنید.</EmptyState></Card>
            ) : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {drugs.map((d) => (
                            <li key={d.id} className="flex items-start gap-3 px-4 py-3">
                                <Pill size={18} className="mt-1 shrink-0 text-brand-700" />
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2 font-medium">{d.name}{d.amount && <span className="text-[13px] font-normal text-muted">({d.amount})</span>}{!d.is_active && <Badge>خاموش</Badge>}</p>
                                    {d.dose && <p className="text-[13px] text-muted">{d.dose}</p>}
                                </div>
                                <button type="button" className="btn-ghost text-[13px]" onClick={() => setEditing(d)}><Pencil size={16} />ویرایش</button>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
            {editing && <DrugForm drug={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
        </AppLayout>
    );
}

function DrugForm({ drug, onClose }: { drug: Drug | null; onClose: () => void }) {
    const form = useForm({ name: drug?.name ?? '', dose: drug?.dose ?? '', amount: drug?.amount ?? '', is_active: drug?.is_active ?? true });
    const submit = () => {
        const opts = { preserveScroll: true, onSuccess: onClose };
        if (drug) form.put(route('settings.drugs.update', drug.id), opts);
        else form.post(route('settings.drugs.store'), opts);
    };
    return (
        <Modal open onClose={onClose} title={drug ? 'ویرایش دارو' : 'داروی تازه'}>
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                <Field label="نام دارو" hint="با شکل و مقدار، مثل «کپسول آموکسی‌سیلین ۵۰۰»." error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                <Field label="دوز و دستور مصرف" error={form.errors.dose}><input className="input" placeholder="هر ۸ ساعت یک عدد" value={form.data.dose} onChange={(e) => form.setData('dose', e.target.value)} /></Field>
                <Field label="مقدار" error={form.errors.amount}><input className="input" placeholder="۲۰ عدد" value={form.data.amount} onChange={(e) => form.setData('amount', e.target.value)} /></Field>
                {drug && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="در نسخه‌ها پیشنهاد شود" />}
                <div className="flex gap-2">
                    <button type="submit" className="btn-primary" disabled={form.processing}>ذخیره</button>
                    <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                </div>
            </form>
        </Modal>
    );
}
