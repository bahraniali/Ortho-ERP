/**
 * «فرم‌ها» on the record's documents tab (decisions/0331): send one of the clinic's forms by link, or open it to fill
 * on the clinic's tablet, and see each copy's state. A filled copy opens on its own page (audited there).
 */
import { Link, router } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, Field, Modal } from '@/Components/ui';
import { faDate } from '@/lib/format';
import { Copy, Forms, Send, Writing } from '@/lib/icons';

export interface PatientFormCopy { id: number; title: string; state: 'open' | 'filled' | 'expired'; filled_at: string | null; filled_via: 'link' | 'desk' | null; sent_at: string; link: string | null }
export interface PatientFormsProps { copies: PatientFormCopy[]; available: Array<{ id: number; title: string }> }

const STATE = { open: { tone: 'warn', label: 'منتظر پر شدن' }, filled: { tone: 'ok', label: 'پر شد' }, expired: { tone: 'gray', label: 'مهلت تمام شد' } } as const;

export default function FormsCard({ patientId, forms }: { patientId: number; forms: PatientFormsProps }) {
    const [picking, setPicking] = useState(false);
    const [formId, setFormId] = useState<number | ''>(forms.available[0]?.id ?? '');
    const [copied, setCopied] = useState<number | null>(null);
    const go = (how: 'send' | 'start') => router.post(`/patients/${patientId}/forms/${how}`, { form_id: formId }, { preserveScroll: true, onSuccess: () => setPicking(false) });
    const copy = async (c: PatientFormCopy) => {
        if (!c.link) return;
        await navigator.clipboard.writeText(c.link);
        setCopied(c.id);
    };
    return (
        <Card title={<span className="flex items-center gap-2"><Forms size={16} />فرم‌ها</span>} actions={forms.available.length > 0 && <button type="button" className="btn-ghost text-[13px]" onClick={() => setPicking(true)}><Send size={16} />فرم تازه</button>}>
            {!forms.copies.length ? (
                <p className="text-[13px] text-muted">{forms.available.length ? 'فرم‌های مطب را با لینک برای بیمار بفرستید یا در مطب روی تبلت پر کنید.' : 'مطب هنوز فرمی نساخته است؛ از تنظیمات › فرم‌های مطب بسازید.'}</p>
            ) : (
                <ul className="grid gap-2">
                    {forms.copies.map((c) => (
                        <li key={c.id} className="grid gap-1 rounded-xl bg-canvas px-3 py-2 text-[13px]">
                            <div className="flex flex-wrap items-center gap-2">
                                <Link href={`/patients/${patientId}/forms/${c.id}`} className="min-w-0 flex-1 font-medium text-brand-700 hover:underline">{c.title}</Link>
                                <Badge tone={STATE[c.state].tone}>{STATE[c.state].label}</Badge>
                            </div>
                            <p className="text-faint">{c.filled_at ? `${faDate(c.filled_at)} · ${c.filled_via === 'desk' ? 'در مطب' : 'با لینک'}` : `ساخته شد ${faDate(c.sent_at)}`}</p>
                            {c.link && <button type="button" className="btn-ghost justify-self-start text-[12px]" onClick={() => void copy(c)}><Copy size={16} />{copied === c.id ? 'کپی شد' : 'کپی لینک برای ارسال دستی'}</button>}
                        </li>
                    ))}
                </ul>
            )}
            <Modal open={picking} onClose={() => setPicking(false)} title="فرم تازه برای بیمار">
                <div className="grid gap-4">
                    <Field label="فرم">
                        <select className="input" value={formId} onChange={(e) => setFormId(Number(e.target.value))}>
                            {forms.available.map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}
                        </select>
                    </Field>
                    <div className="grid gap-2 sm:grid-cols-2">
                        <button type="button" className="btn-primary" onClick={() => go('send')}><Send size={18} />ارسال لینک به بیمار</button>
                        <button type="button" className="btn-secondary" onClick={() => go('start')}><Writing size={18} />پر کردن در مطب (تبلت)</button>
                    </div>
                    <p className="text-[12px] text-faint">لینک یک هفته باز است و یک بار پر می‌شود. فرمی که در مطب پر می‌شود همین حالا باز می‌شود.</p>
                </div>
            </Modal>
        </Card>
    );
}
