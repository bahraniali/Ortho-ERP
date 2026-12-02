/** The clinic's medical-history questions. Codes are what process conditions use (`medical:<code>`). */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, ChoiceCards, Field, Modal, NumberInput, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Pencil, Plus } from '@/lib/icons';

interface Item { id: number; code: string; label: string; hint: string | null; kind: string; severity: string; sort: number; is_active: number | boolean }

const TONE: Record<string, 'bad' | 'warn' | 'gray'> = { critical: 'bad', warn: 'warn', info: 'gray' };
const blank = { code: '', label: '', hint: '', kind: 'yes_no', severity: 'warn', sort: 0, is_active: true };

/** The medical-history questions page. */
export default function MedicalSettings({ items, kinds, severities }: { items: Item[]; kinds: Record<string, string>; severities: Record<string, string> }) {
    const [editing, setEditing] = useState<Item | 'new' | null>(null);
    const form = useForm(blank);
    const open = (it: Item | 'new') => {
        form.clearErrors();
        form.setData(it === 'new' ? { ...blank, sort: items.length + 1 } : { code: it.code, label: it.label, hint: it.hint ?? '', kind: it.kind, severity: it.severity, sort: it.sort, is_active: !!it.is_active });
        setEditing(it);
    };
    const submit = () => {
        const done = { preserveScroll: true, onSuccess: () => setEditing(null) };
        if (editing === 'new') form.post(route('settings.medical.store'), done);
        else if (editing) form.put(route('settings.medical.update', editing.id), done);
    };
    return (
        <AppLayout title="سابقه پزشکی">
            <PageHeader title="سابقه پزشکی" subtitle="پرسش‌هایی که برای هر بیمار ثبت می‌شود. پاسخ مثبت به موارد حیاتی و هشدار، در پرونده، فرم نوبت و تقویم دیده می‌شود." actions={<button type="button" className="btn-primary" onClick={() => open('new')}><Plus size={18} />پرسش جدید</button>} />
            <Card padded={false}>
                <ul className="divide-y divide-line">
                    {items.map((it) => (
                        <li key={it.id} className={`flex items-center gap-3 px-4 py-3 sm:px-5 ${it.is_active ? '' : 'opacity-60'}`}>
                            <div className="min-w-0 flex-1">
                                <p className="flex flex-wrap items-center gap-2 font-medium">{it.label}<Badge tone={TONE[it.severity]}>{severities[it.severity]}</Badge>{!it.is_active && <Badge>غیرفعال</Badge>}</p>
                                <p className="text-[13px] text-muted"><span className="ltr inline-block font-mono text-[12px]">medical:{it.code}</span> · {kinds[it.kind]}{it.hint ? ` · ${it.hint}` : ''}</p>
                            </div>
                            <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label={`ویرایش ${it.label}`} onClick={() => open(it)}><Pencil size={16} /></button>
                        </li>
                    ))}
                </ul>
            </Card>
            <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'پرسش جدید' : 'ویرایش پرسش'}>
                <div className="grid gap-4">
                    <Field label="پرسش" error={form.errors.label}><input className="input" value={form.data.label} onChange={(e) => form.setData('label', e.target.value)} /></Field>
                    <Field label="کد" hint={editing === 'new' ? 'انگلیسی؛ در شرط‌های مسیر درمان استفاده می‌شود و بعداً عوض نمی‌شود' : 'ثابت'} error={form.errors.code}>
                        <input className="input ltr font-mono" disabled={editing !== 'new'} value={form.data.code} onChange={(e) => form.setData('code', e.target.value)} />
                    </Field>
                    <Field label="نوع پاسخ"><ChoiceCards size="sm" columns={2} value={form.data.kind} onChange={(v) => form.setData('kind', v)} options={Object.entries(kinds).map(([value, label]) => ({ value, label }))} /></Field>
                    <Field label="اهمیت پاسخ مثبت"><ChoiceCards size="sm" value={form.data.severity} onChange={(v) => form.setData('severity', v)} options={Object.entries(severities).map(([value, label]) => ({ value, label }))} /></Field>
                    <Field label="راهنما برای همکاران مطب (اختیاری)" error={form.errors.hint}><input className="input" value={form.data.hint} onChange={(e) => form.setData('hint', e.target.value)} /></Field>
                    <Field label="ترتیب"><NumberInput className="input w-24" value={form.data.sort} onChange={(e) => form.setData('sort', Number(e.target.value || 0))} /></Field>
                    {editing !== 'new' && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فعال" />}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>ذخیره</button>
                    </div>
                </div>
            </Modal>
        </AppLayout>
    );
}
