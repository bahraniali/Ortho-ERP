import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import type { Colleague as Picked } from '@/Components/letters/RecipientPicker';
import { Badge, Card, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDateTime, toLatinDigits, toPersianDigits } from '@/lib/format';
import { Pencil, Plus, Search, Trash2 } from '@/lib/icons';

/**
 * «پزشکان همکار» (decisions/0283): the doctors the clinic writes letters to. A doctor a letter is sent to joins
 * the list by itself; a doctor picked from Ortho.ir's directory in a letter carries «ارتو». Here the list is read,
 * searched, corrected (most often the mobile, which Ortho.ir does not give) and trimmed.
 */

interface Colleague extends Picked { address: string | null; note: string | null; last_letter_at: string | null }
const BLANK = { name: '', specialty: '', city: '', mobile: '', address: '', note: '' };

export default function Colleagues({ colleagues, orthoIr }: { colleagues: Colleague[]; orthoIr: boolean }) {
    const [query, setQuery] = useState('');
    const [editing, setEditing] = useState<Colleague | 'new' | null>(null);
    const q = query.trim();
    const shown = q ? colleagues.filter((c) => [c.name, c.specialty, c.city].some((v) => v?.includes(q))) : colleagues;
    const archive = async (c: Colleague) => {
        if (await ask(`«${c.name}» از فهرست برداشته شود؟ نامه‌هایی که برای او نوشته شده همان‌طور می‌مانند.`, { ok: 'برداشتن', danger: true })) router.delete(route('colleagues.destroy', c.id), { preserveScroll: true });
    };
    return (
        <AppLayout title="پزشکان همکار">
            <PageHeader
                title="پزشکان همکار"
                subtitle={orthoIr ? 'پزشکانی که برایشان نامه می‌نویسید؛ در نامه، پزشکان ارتو هم جستجو می‌شوند' : 'پزشکانی که برایشان نامه می‌نویسید'}
                actions={<button type="button" className="btn-primary" onClick={() => setEditing('new')}><Plus size={18} />پزشک تازه</button>}
            />
            {colleagues.length > 0 && (
                <div className="relative mb-4">
                    <Search size={16} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-faint" />
                    <input className="input pr-9" placeholder="جستجو با نام، تخصص یا شهر" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="جستجو" />
                </div>
            )}
            <Card padded={false}>
                {!shown.length ? (
                    <EmptyState title={colleagues.length ? 'پزشکی با این نام نیست.' : 'هنوز پزشکی در فهرست نیست.'}>هر پزشکی که برایش نامه بفرستید خودش به این فهرست اضافه می‌شود.</EmptyState>
                ) : (
                    <ul className="divide-y divide-line">
                        {shown.map((c) => (
                            <li key={c.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2 font-medium">{c.name}{c.ortho_id && <Badge tone="brand">ارتو</Badge>}</p>
                                    <p className="truncate text-[13px] text-muted">{[c.specialty, c.city, c.mobile && toPersianDigits(c.mobile)].filter(Boolean).join(' · ') || '—'}</p>
                                    {c.last_letter_at && <p className="text-[12px] text-faint">آخرین نامه: {faDateTime(c.last_letter_at)}</p>}
                                </div>
                                <button type="button" className="btn-ghost min-h-11 min-w-11" aria-label={`ویرایش ${c.name}`} onClick={() => setEditing(c)}><Pencil size={18} /></button>
                                <button type="button" className="btn-ghost min-h-11 min-w-11 text-bad" aria-label={`برداشتن ${c.name}`} onClick={() => archive(c)}><Trash2 size={18} /></button>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
            {editing && <ColleagueForm colleague={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
        </AppLayout>
    );
}

function ColleagueForm({ colleague, onClose }: { colleague: Colleague | null; onClose: () => void }) {
    const form = useForm(colleague ? { name: colleague.name, specialty: colleague.specialty ?? '', city: colleague.city ?? '', mobile: colleague.mobile ?? '', address: colleague.address ?? '', note: colleague.note ?? '' } : BLANK);
    const save = (e: React.FormEvent) => {
        e.preventDefault();
        const done = { preserveScroll: true, onSuccess: onClose };
        if (colleague) form.put(route('colleagues.update', colleague.id), done);
        else form.post(route('colleagues.store'), done);
    };
    const text = (k: keyof typeof BLANK, label: string, extra: Partial<React.InputHTMLAttributes<HTMLInputElement>> = {}) => (
        <Field label={label} error={form.errors[k]}><input className="input" value={form.data[k]} onChange={(e) => form.setData(k, e.target.value)} {...extra} /></Field>
    );
    return (
        <Modal open onClose={onClose} title={colleague ? 'ویرایش پزشک' : 'پزشک تازه'}>
            <form className="grid gap-4" onSubmit={save}>
                {text('name', 'نام', { placeholder: 'مثلاً دکتر رضا نوری', autoFocus: true })}
                <div className="grid gap-4 sm:grid-cols-2">
                    {text('specialty', 'رشته یا تخصص', { placeholder: 'مثلاً جراح فک و صورت' })}
                    {text('city', 'شهر')}
                </div>
                <Field label="همراه" hint="برای فرستادن پیوند نامه با پیامک" error={form.errors.mobile}>
                    <input className="input ltr text-left" inputMode="tel" value={toPersianDigits(form.data.mobile)} onChange={(e) => form.setData('mobile', toLatinDigits(e.target.value))} />
                </Field>
                {text('address', 'نشانی مطب')}
                {text('note', 'یادداشت')}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                    <button type="submit" className="btn-primary" disabled={form.processing}>ذخیره</button>
                </div>
            </form>
        </Modal>
    );
}
