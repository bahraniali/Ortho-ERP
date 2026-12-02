/**
 * Settings → «انواع مدرک» (decisions/0064): the kinds a document can be filed under, by group. The
 * base kinds come with the app; a clinic adds its own and hides base ones it never files. A hidden
 * kind is not offered for new documents; documents already filed keep it. Each kind also says how long
 * its documents serve a new treatment (decisions/0197): an old OPG is never a gap by itself, only when a
 * new treatment starts after its months.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { Plus } from '@/lib/icons';

interface Kind { code: string; group: string; label: string; hidden: boolean; custom: boolean; validity: 'always' | 'treatment' | number }

const MONTHS = [1, 3, 6, 12, 24];

/** The validity choices, with the kind's own month count kept when it is not a usual one. */
function validityOptions(current: Kind['validity']): Array<{ value: string; label: string }> {
    const months = typeof current === 'number' && !MONTHS.includes(current) ? [...MONTHS, current].sort((a, b) => a - b) : MONTHS;
    return [{ value: 'always', label: 'همیشه معتبر' }, { value: 'treatment', label: 'برای هر درمان جدا' }, ...months.map((m) => ({ value: String(m), label: `${faNum(m)} ماه` }))];
}
interface Group { key: string; label: string }

export default function DocumentKinds({ kinds, groups }: { kinds: Kind[]; groups: Group[] }) {
    const [adding, setAdding] = useState<string | null>(null);
    const form = useForm({ group: 'other', label: '' });
    const open = (group: string) => {
        form.clearErrors();
        form.setData({ group, label: '' });
        setAdding(group);
    };
    const setValidity = (k: Kind, v: string) => router.put(route('settings.document_kinds.update', k.code), { validity: v === 'always' || v === 'treatment' ? v : Number(v) }, { preserveScroll: true });
    const toggle = (k: Kind) => router.put(route('settings.document_kinds.update', k.code), { hidden: !k.hidden }, { preserveScroll: true });
    return (
        <AppLayout title="انواع مدرک">
            <PageHeader title="انواع مدرک" subtitle="نوع‌هایی که مدارک بیمار با آن‌ها ثبت می‌شوند و اینکه هر مدرک تا چند ماه برای شروع درمان تازه کافی است. مدرک قدیمی به‌خودی‌خود کسری نیست؛ فقط درمان تازه نسخهٔ تازه می‌خواهد." />
            <div className="grid gap-4">
                {groups.map((g) => {
                    const list = kinds.filter((k) => k.group === g.key);
                    return (
                        <Card key={g.key} title={g.label} padded={false} actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => open(g.key)}><Plus size={16} />نوع تازه</button>}>
                            <ul className="divide-y divide-line">
                                {list.map((k) => (
                                    <li key={k.code} className="flex min-h-12 items-center gap-3 px-4 py-2 sm:px-5">
                                        <span className={`min-w-0 flex-1 ${k.hidden ? 'text-faint' : ''}`}>{k.label}</span>
                                        {k.custom && <Badge tone="brand">مطب</Badge>}
                                        <select className="input min-h-10 w-auto py-1 text-[13px]" aria-label={`اعتبار ${k.label}`} value={String(k.validity)} onChange={(e) => setValidity(k, e.target.value)}>
                                            {validityOptions(k.validity).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                        </select>
                                        <Toggle checked={!k.hidden} onChange={() => toggle(k)} label={<span className="sr-only">{k.hidden ? `روشن کردن ${k.label}` : `خاموش کردن ${k.label}`}</span>} />
                                    </li>
                                ))}
                            </ul>
                        </Card>
                    );
                })}
            </div>
            <Modal open={adding !== null} onClose={() => setAdding(null)} title={`نوع تازه در «${groups.find((g) => g.key === adding)?.label ?? ''}»`}>
                <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(route('settings.document_kinds.store'), { preserveScroll: true, onSuccess: () => setAdding(null) }); }}>
                    <Field label="نام نوع" error={form.errors.label}><input className="input" autoFocus value={form.data.label} onChange={(e) => form.setData('label', e.target.value)} /></Field>
                    <button type="submit" className="btn-primary" disabled={form.processing}>افزودن</button>
                </form>
            </Modal>
        </AppLayout>
    );
}
