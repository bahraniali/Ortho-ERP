/**
 * The medical history card: the clinic's questions, the patient's answers and the alerts they raise by severity.
 * The answers are stored encrypted on the server; this card only shows and sends them.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, Field, Modal } from '@/Components/ui';
import { faDate } from '@/lib/format';
import { AlertTriangle, Check, Heartbeat, Pencil } from '@/lib/icons';
import type { MedicalAlert } from '@/types';

export interface MedicalItem { id: number; code: string; label: string; hint: string | null; kind: 'yes_no' | 'text'; severity: MedicalAlert['severity'] }
export interface Medical {
    items: MedicalItem[];
    answers: Record<string, { yes?: boolean; detail?: string }>;
    updated_at: string | null;
    reviewed_at: string | null;
    reviewer: string | null;
    complete: boolean;
    alerts: MedicalAlert[];
}

const TONE = { critical: 'bad', warn: 'warn', info: 'gray' } as const;

/** Positive answers, most serious first: a red band for critical items, amber for warnings. */
export function MedicalAlerts({ alerts, compact = false }: { alerts: MedicalAlert[]; compact?: boolean }) {
    const shown = alerts.filter((a) => a.severity !== 'info');
    if (!shown.length) return null;
    if (compact) {
        return (
            <span className="flex flex-wrap gap-1">
                {shown.map((a) => <Badge key={a.code} tone={TONE[a.severity]}>{a.label}</Badge>)}
            </span>
        );
    }
    const critical = shown.some((a) => a.severity === 'critical');
    return (
        <div className={`flex items-start gap-2 rounded-xl border px-4 py-3 ${critical ? 'border-peach-ink/20 bg-peach text-peach-ink' : 'border-sun-ink/25 bg-sun text-sun-ink'}`} role="alert">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" />
            <ul className="grid gap-1">
                {shown.map((a) => (
                    <li key={a.code}>
                        <span className="font-medium">{a.label}</span>
                        {a.detail && <span>: {a.detail}</span>}
                        {a.hint && <span className="block text-[13px] opacity-80">{a.hint}</span>}
                    </li>
                ))}
            </ul>
        </div>
    );
}

export function MedicalCard({ patientId, medical, canEdit, canReview }: { patientId: number; medical: Medical; canEdit: boolean; canReview: boolean }) {
    const [editing, setEditing] = useState(false);
    const form = useForm({ answers: medical.answers });
    const set = (code: string, v: { yes?: boolean; detail?: string }) => form.setData('answers', { ...form.data.answers, [code]: { ...form.data.answers[code], ...v } });
    // An empty text item means "none", which still counts as answered.
    const save = () => {
        form.transform((d) => ({ answers: Object.fromEntries(medical.items.map((it) => [it.code, it.kind === 'text' ? { detail: d.answers[it.code]?.detail ?? '' } : d.answers[it.code]]).filter(([, v]) => v)) }));
        form.put(route('patients.medical.update', patientId), { preserveScroll: true, onSuccess: () => setEditing(false) });
    };
    const status = !medical.updated_at
        ? <Badge tone="warn">ثبت نشده</Badge>
        : medical.reviewed_at
          ? <Badge tone="ok"><Check size={13} />تأیید {medical.reviewer ?? 'پزشک'} · {faDate(medical.reviewed_at)}</Badge>
          : <Badge tone="warn">در انتظار تأیید پزشک</Badge>;
    return (
        <Card
            title={<span className="flex items-center gap-2"><Heartbeat size={16} />سابقه پزشکی</span>}
            actions={canEdit && <button type="button" className="btn-ghost min-h-10 text-[13px]" onClick={() => { form.setData('answers', medical.answers); setEditing(true); }}><Pencil size={15} />{medical.updated_at ? 'ویرایش' : 'ثبت'}</button>}
        >
            <div className="grid gap-3 text-[13px]">
                <div className="flex flex-wrap items-center gap-2">{status}{medical.updated_at && !medical.complete && <Badge>ناقص</Badge>}</div>
                {medical.alerts.length ? (
                    <ul className="grid gap-1">
                        {medical.alerts.map((a) => (
                            <li key={a.code} className="flex items-start gap-2">
                                <span className={`mt-1.5 size-2 shrink-0 rounded-full ${a.severity === 'critical' ? 'bg-bad' : a.severity === 'warn' ? 'bg-warn' : 'bg-line-strong'}`} aria-hidden />
                                <span>{a.label}{a.detail ? `: ${a.detail}` : ''}</span>
                            </li>
                        ))}
                    </ul>
                ) : medical.updated_at ? <p className="text-muted">مورد مثبتی ثبت نشده.</p> : <p className="text-muted">پیش از شروع درمان فعال، سابقه باید ثبت و توسط پزشک تأیید شود.</p>}
                {canReview && medical.updated_at && !medical.reviewed_at && (
                    <button type="button" className="btn-secondary justify-center" onClick={() => router.post(route('patients.medical.review', patientId), {}, { preserveScroll: true })}><Check size={16} />سابقه را بررسی کردم</button>
                )}
            </div>
            <Modal open={editing} onClose={() => setEditing(false)} title="سابقه پزشکی" wide>
                <div className="grid gap-3">
                    {medical.items.map((it) => {
                        const a = form.data.answers[it.code] ?? {};
                        return (
                            <div key={it.code} className="grid gap-2 border-b border-line pb-3 last:border-0">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[14px] font-medium">{it.label}</span>
                                    {it.kind === 'yes_no' && (
                                        <span className="flex gap-1" role="radiogroup" aria-label={it.label}>
                                            {[{ v: false, l: 'خیر' }, { v: true, l: 'بله' }].map((o) => (
                                                <button key={o.l} type="button" role="radio" aria-checked={a.yes === o.v}
                                                    className={`min-h-10 min-w-14 rounded-xl border px-3 text-[13px] ${a.yes === o.v ? (o.v ? 'border-bad bg-peach font-medium text-peach-ink' : 'border-brand-500 bg-brand-50 font-medium text-brand-700') : 'border-line'}`}
                                                    onClick={() => set(it.code, { yes: o.v })}>{o.l}</button>
                                            ))}
                                        </span>
                                    )}
                                </div>
                                {it.hint && <p className="text-[12px] text-muted">{it.hint}</p>}
                                {(it.kind === 'text' || a.yes) && (
                                    <Field label={it.kind === 'text' ? undefined : 'توضیح (اختیاری)'}>
                                        <input className="input" aria-label={it.label} value={a.detail ?? ''} onChange={(e) => set(it.code, { detail: e.target.value })} placeholder={it.kind === 'text' ? 'ندارد' : ''} />
                                    </Field>
                                )}
                            </div>
                        );
                    })}
                    <p className="text-[13px] text-muted">با هر تغییر، سابقه دوباره به تأیید پزشک نیاز دارد.</p>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}
