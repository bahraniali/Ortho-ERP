/**
 * Settings → «دلایل انصراف و تعویق» (decisions/0232): the reasons a consultation is closed with when it
 * did not end in treatment, one list for «انصراف» and one for «درمان در آینده». The base reasons come
 * with the app; a clinic adds its own and switches off those it never uses. A switched-off reason is not
 * offered any more, and leads already closed with it keep it, so old reports stay as they were.
 * «سایر» is always there and always asks for a note.
 * Since decisions/0320 it is one tab of a settings pair (Components/SettingsTabs).
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import SettingsTabs from '@/Components/SettingsTabs';
import AppLayout from '@/Layouts/AppLayout';
import { Plus } from '@/lib/icons';

type Outcome = 'lost' | 'deferred';
interface Reason { code: string; label: string; hidden: boolean; custom: boolean }

export default function LeadReasons({ reasons, outcomes }: { reasons: Record<Outcome, Reason[]>; outcomes: Record<Outcome, string> }) {
    const [adding, setAdding] = useState<Outcome | null>(null);
    const form = useForm({ outcome: 'lost' as Outcome, label: '' });
    const open = (outcome: Outcome) => {
        form.clearErrors();
        form.setData({ outcome, label: '' });
        setAdding(outcome);
    };
    const toggle = (o: Outcome, r: Reason) => router.put(route('settings.lead_reasons.update', [o, r.code]), { hidden: !r.hidden }, { preserveScroll: true });
    return (
        <AppLayout title="دلایل انصراف و تعویق">
            <SettingsTabs group="leads" />
            <PageHeader title="دلایل انصراف و تعویق" subtitle="وقتی مشاوره به شروع درمان نمی‌رسد، یکی از این دلیل‌ها انتخاب می‌شود تا بعداً بشود شمرد چرا. دلیلی که خاموش شود دیگر پیشنهاد نمی‌شود؛ متقاضیان قبلی آن را نگه می‌دارند." />
            <div className="grid gap-4 lg:grid-cols-2">
                {(Object.keys(outcomes) as Outcome[]).map((o) => (
                    <Card key={o} title={outcomes[o]} padded={false} actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => open(o)}><Plus size={16} />دلیل تازه</button>}>
                        <ul className="divide-y divide-line">
                            {reasons[o].map((r) => (
                                <li key={r.code} className="flex min-h-12 items-center gap-3 px-4 py-2 sm:px-5">
                                    <span className={`min-w-0 flex-1 ${r.hidden ? 'text-faint' : ''}`}>{r.label}</span>
                                    {r.custom && <Badge tone="brand">مطب</Badge>}
                                    {r.code === 'other' ? (
                                        <span className="text-[12px] text-muted">همیشه، با توضیح</span>
                                    ) : (
                                        <Toggle checked={!r.hidden} onChange={() => toggle(o, r)} label={<span className="sr-only">{r.hidden ? `روشن کردن ${r.label}` : `خاموش کردن ${r.label}`}</span>} />
                                    )}
                                </li>
                            ))}
                        </ul>
                    </Card>
                ))}
            </div>
            <Modal open={adding !== null} onClose={() => setAdding(null)} title={`دلیل تازه برای «${adding ? outcomes[adding] : ''}»`}>
                <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(route('settings.lead_reasons.store'), { preserveScroll: true, onSuccess: () => setAdding(null) }); }}>
                    <Field label="دلیل" error={form.errors.label}><input className="input" autoFocus value={form.data.label} onChange={(e) => form.setData('label', e.target.value)} maxLength={80} /></Field>
                    <button type="submit" className="btn-primary" disabled={form.processing}>افزودن</button>
                </form>
            </Modal>
        </AppLayout>
    );
}
