/**
 * «پیگیری‌ها» of one enquiry (decisions/0302, owner's go 2026-11-09): one way to record each thing that happened —
 * «تماس» is the shared call sheet (CallResultForm, decisions/0300), «یادداشت» a plain note with the next follow-up
 * day, «پیام» an SMS or Bale message through the clinic's wallet with its saved wordings — and the log below, where a
 * message shows whether it went. It replaced the page's own «تماس/یادداشت» form, so a call is recorded one way only.
 *
 * Rules: the call needs the lead's mobile (the server checks the number is theirs); a message needs the mobile and a
 * connected wallet, and its words in braces are filled by the server. Loaded lazily (Components/rare), so the lead
 * page's first file does not carry it.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import CallResultForm, { type CallResultInput } from '@/Components/rare/CallResultForm';
import { bookingOfLead, firstError } from '@/Components/rare/CallSheet';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Card, ChoiceCards, Field } from '@/Components/ui';
import { faDateTime } from '@/lib/format';
import { postJson } from '@/lib/http';
import { Message, Phone } from '@/lib/icons';

export type LeadNote = { id: number; kind: 'note' | 'call' | 'status' | 'message'; body: string | null; created_at: string; by: string | null; message_status?: string | null; message_channel?: string | null };
export type Messaging = { templates: Array<{ id: number; title: string; body: string }>; channels: Record<string, string>; connected: boolean };

/** How a message stands, in the desk's words. */
const SENT: Record<string, string> = { queued: 'در صف (بعد از ساعت سکوت)', sending: 'در حال فرستادن', sent: 'فرستاده شد', failed: 'فرستاده نشد', dropped: 'فرستاده نشد' };

type Tab = 'call' | 'note' | 'message';

/** One log line in words: a status change by its name, an outcome with its reason, anything else as written. */
function lineOf(n: LeadNote, statuses: Record<string, string>): string | null {
    if (n.kind !== 'status') return n.body;
    if (n.body?.startsWith('lost: ')) return `${statuses.lost}: ${n.body.slice(6)}`;
    if (n.body?.startsWith('deferred: ')) return `${statuses.deferred}: ${n.body.slice(10)}`;
    return `وضعیت: ${statuses[n.body ?? ''] ?? n.body}`;
}

export default function LeadFollowCard({ lead, notes, messaging, canWrite, statuses }: {
    lead: { id: number; mobile: string | null; patient_id: number | null; next_follow_up_on: string | null };
    notes: LeadNote[];
    messaging: Messaging;
    canWrite: boolean;
    statuses: Record<string, string>;
}) {
    const [tab, setTab] = useState<Tab>(lead.mobile ? 'call' : 'note');
    const tabs = [...(lead.mobile ? [{ value: 'call' as Tab, label: 'تماس' }] : []), { value: 'note' as Tab, label: 'یادداشت' }, ...(lead.mobile ? [{ value: 'message' as Tab, label: 'پیام' }] : [])];
    return (
        <Card title="پیگیری‌ها" className="lg:col-span-2">
            {canWrite && (
                <div className="mb-4 grid gap-3 rounded-xl border border-line p-3">
                    <ChoiceCards size="sm" columns={tabs.length === 3 ? 3 : 2} value={tab} onChange={setTab} options={tabs} />
                    {tab === 'call' && <CallForm lead={lead} />}
                    {tab === 'note' && <NoteForm lead={lead} />}
                    {tab === 'message' && <MessageForm leadId={lead.id} messaging={messaging} />}
                </div>
            )}
            {notes.length ? (
                <ol className="grid gap-3">
                    {notes.map((n) => (
                        <li key={n.id} className={`rounded-xl px-3 py-2 ${n.kind === 'status' ? 'bg-canvas text-[13px] text-muted' : 'border border-line'}`}>
                            <p className="whitespace-pre-line">
                                {n.kind === 'call' && <span className="me-1 inline-flex align-middle text-brand-700"><Phone size={14} /></span>}
                                {n.kind === 'message' && <span className="me-1 inline-flex align-middle text-brand-700"><Message size={14} /></span>}
                                {lineOf(n, statuses)}
                            </p>
                            <p className="mt-1 text-[12px] text-muted">
                                {n.by ?? (n.kind === 'message' ? 'قانون خودکار' : '—')} · {faDateTime(n.created_at)}
                                {n.kind === 'message' && n.message_status && <> · <span className={n.message_status === 'sent' ? 'text-ok' : n.message_status === 'failed' || n.message_status === 'dropped' ? 'text-bad' : ''}>{messaging.channels[n.message_channel ?? ''] ?? ''} {SENT[n.message_status] ?? n.message_status}</span></>}
                            </p>
                        </li>
                    ))}
                </ol>
            ) : (
                <p className="text-[14px] text-muted">هنوز پیگیری ثبت نشده است.</p>
            )}
        </Card>
    );
}

/** «نتیجه چه شد؟» for a call made from the phone in hand: the same sheet as after any call. */
function CallForm({ lead }: { lead: { id: number; mobile: string | null; patient_id: number | null } }) {
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [key, setKey] = useState(0);
    const save = (v: CallResultInput) => {
        setSaving(true);
        setError(null);
        postJson(route('phone_calls.manual'), { number: lead.mobile, lead_id: lead.id, patient_id: lead.patient_id, ...v })
            .then(() => {
                setKey((k) => k + 1);
                if (v.result === 'booked') router.visit(bookingOfLead(lead.id));
                else router.reload();
            })
            .catch((e) => setError(firstError(e, 'ثبت نشد؛ دوباره امتحان کنید.')))
            .finally(() => setSaving(false));
    };
    return <CallResultForm key={key} saving={saving} error={error} onSave={save} />;
}

/** A plain note and the next follow-up day. */
function NoteForm({ lead }: { lead: { id: number; next_follow_up_on: string | null } }) {
    const note = useForm({ kind: 'note', body: '', next_follow_up_on: lead.next_follow_up_on ?? '' });
    return (
        <>
            <Field error={note.errors.body}><textarea className="input min-h-20" value={note.data.body} onChange={(e) => note.setData('body', e.target.value)} placeholder="یادداشت" /></Field>
            <div className="flex flex-wrap items-end gap-3">
                <Field label="پیگیری بعدی" error={note.errors.next_follow_up_on} className="flex-1"><JalaliDateInput optional value={note.data.next_follow_up_on} onChange={(v) => note.setData('next_follow_up_on', v)} maxYear={1410} /></Field>
                <button type="button" className="btn-primary" disabled={note.processing || !note.data.body.trim()} onClick={() => note.post(route('leads.notes', lead.id), { preserveScroll: true, onSuccess: () => note.setData('body', '') })}>ثبت</button>
            </div>
        </>
    );
}

/** A message by hand, from a saved wording or typed; the server fills {name} and the clinic's words. */
function MessageForm({ leadId, messaging }: { leadId: number; messaging: Messaging }) {
    const form = useForm({ text: '', channel: 'auto', template_id: null as number | null });
    const errors = form.errors as Record<string, string | undefined>;
    if (!messaging.connected) return <p className="text-[13px] text-muted">برای پیام، کیف پول پیام‌رسانی مطب را در «تنظیمات ← پیام‌رسانی» وصل کنید.</p>;
    const pick = (id: string) => {
        const t = messaging.templates.find((x) => String(x.id) === id);
        form.setData((d) => ({ ...d, template_id: t?.id ?? null, text: t?.body ?? d.text }));
    };
    return (
        <>
            {messaging.templates.length > 0 && (
                <Field label="متن آماده">
                    <select className="input" value={form.data.template_id ?? ''} onChange={(e) => pick(e.target.value)}>
                        <option value="">بدون متن آماده</option>
                        {messaging.templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                    </select>
                </Field>
            )}
            <Field error={errors.text ?? errors.mobile ?? errors.core} hint="{name} نام، {clinic} نام مطب و {clinic_phone} تلفن مطب می‌شود.">
                <textarea className="input min-h-20" value={form.data.text} maxLength={500} onChange={(e) => form.setData('text', e.target.value)} placeholder="متن پیام" />
            </Field>
            <div className="flex flex-wrap items-end gap-3">
                <Field label="راه فرستادن" className="flex-1">
                    <select className="input" value={form.data.channel} onChange={(e) => form.setData('channel', e.target.value)}>
                        {Object.entries(messaging.channels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                </Field>
                <button type="button" className="btn-primary" disabled={form.processing || !form.data.text.trim()} onClick={() => form.post(route('leads.message', leadId), { preserveScroll: true, onSuccess: () => form.reset() })}>فرستادن</button>
            </div>
        </>
    );
}
