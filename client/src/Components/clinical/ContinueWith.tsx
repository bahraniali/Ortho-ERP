/**
 * «ادامه با درمان دیگر» on a session's page (decisions/0313, owner's go 2026-11-11): the doctor who finds that the
 * patient needs another treatment (a filling that reached the nerve) adds it here, done by themselves, by a colleague
 * of the clinic, or by another clinic, with «بیمار برمی‌گردد» when the patient comes back to them afterwards.
 * Rules: the server prices, orders, refers and follows up (domain/treatments/referrals.ts); this file only collects the
 * ask and lists the referrals made from this treatment.
 * Never: start a treatment or write money here.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import ToothPicker from '@/Components/clinical/ToothPicker';
import { Badge, Card, ChoiceCards, Field, Toggle } from '@/Components/ui';
import { Plus } from '@/lib/icons';

/** The server's ContinueOptions (domain/treatments/referrals.ts). */
export interface ContinueOptions {
    services: Array<{ id: number; name: string; needs_teeth: boolean }>;
    colleagues: Array<{ id: number; name: string }>;
    referrals: Array<{ id: number; what: string; to: string; returns: boolean; status: string; created_at: string }>;
}

type Who = 'self' | 'colleague' | 'external';

const STATUS: Record<string, { label: string; tone: 'warn' | 'ok' | 'gray' }> = { open: { label: 'در جریان', tone: 'warn' }, done: { label: 'انجام شد', tone: 'ok' }, cancelled: { label: 'لغو شد', tone: 'gray' } };

/** The card, closed until the doctor opens it. Inputs: the session and the choices the server sent. */
export default function ContinueWith({ sessionId, options }: { sessionId: number; options: ContinueOptions }) {
    const [open, setOpen] = useState(false);
    const form = useForm({ who: 'self' as Who, service_id: options.services[0]?.id ?? 0, teeth: [] as number[], clinician_id: options.colleagues[0]?.id ?? 0, to_name: '', start_now: false, returns: true, note: '' });
    const d = form.data;
    const e = form.errors as Record<string, string | undefined>;
    form.transform((x) => ({
        who: x.who, teeth: x.teeth, note: x.note || null,
        service_id: x.who === 'external' && !x.service_id ? null : x.service_id || null,
        ...(x.who === 'colleague' ? { clinician_id: x.clinician_id || null } : {}),
        ...(x.who === 'external' ? { to_name: x.to_name } : { start_now: x.start_now }),
        returns: x.who !== 'self' && x.returns,
    }));
    const submit = () => form.post(route('sessions.continue', sessionId), { preserveScroll: true, onSuccess: () => { form.reset(); setOpen(false); } });
    return (
        <Card title="ادامه با درمان دیگر" actions={!open && <button type="button" className="btn-ghost text-[13px]" onClick={() => setOpen(true)}><Plus size={16} />درمان بعدی</button>}>
            {options.referrals.length > 0 && (
                <ul className="mb-3 grid gap-1 text-[13px]">
                    {options.referrals.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center gap-2">
                            <span>ارجاع {r.what} به {r.to}</span>
                            <Badge tone={STATUS[r.status]?.tone ?? 'gray'}>{STATUS[r.status]?.label ?? r.status}</Badge>
                            {r.returns && <span className="text-muted">بیمار برمی‌گردد</span>}
                        </li>
                    ))}
                </ul>
            )}
            {!open ? (
                <p className="text-[13px] text-muted">اگر این دندان درمان دیگری لازم دارد (مثل عصب‌کشی یا روکش)، اینجا اضافه کنید یا ارجاع دهید.</p>
            ) : (
                <div className="grid gap-4">
                    <Field label="چه کسی انجام می‌دهد">
                        <ChoiceCards size="sm" value={d.who} onChange={(who) => form.setData('who', who)} options={[
                            { value: 'self', label: 'خودم', hint: 'در پروندهٔ درمان بیمار' },
                            ...(options.colleagues.length ? [{ value: 'colleague' as const, label: 'همکار در مطب', hint: 'ارجاع داخلی' }] : []),
                            { value: 'external', label: 'مطب دیگر', hint: 'ارجاع بیرونی' },
                        ]} />
                    </Field>
                    <Field label="کدام درمان" error={e.service_id}>
                        <select className="input" value={d.service_id} onChange={(ev) => form.setData('service_id', Number(ev.target.value))}>
                            {d.who === 'external' && <option value={0}>درمانی که مطب ندارد (در توضیح بنویسید)</option>}
                            {options.services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                    </Field>
                    <ToothPicker label="دندان‌ها" value={d.teeth} onChange={(teeth) => form.setData('teeth', teeth)} />
                    {e.teeth && <p className="text-[13px] text-bad">{e.teeth}</p>}
                    {d.who === 'colleague' && (
                        <Field label="همکار" error={e.clinician_id}>
                            <select className="input" value={d.clinician_id} onChange={(ev) => form.setData('clinician_id', Number(ev.target.value))}>
                                {options.colleagues.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>
                        </Field>
                    )}
                    {d.who === 'external' && <Field label="متخصص یا مطب" error={e.to_name}><input className="input" value={d.to_name} maxLength={160} onChange={(ev) => form.setData('to_name', ev.target.value)} /></Field>}
                    <Field label="توضیح" error={e.note}><input className="input" value={d.note} maxLength={500} onChange={(ev) => form.setData('note', ev.target.value)} /></Field>
                    <div className="grid gap-2">
                        {d.who !== 'self' && <Toggle checked={d.returns} onChange={(v) => form.setData('returns', v)} label="بیمار بعد از آن برای ادامه پیش من برمی‌گردد" />}
                        {d.who !== 'external' && <Toggle checked={d.start_now} onChange={(v) => form.setData('start_now', v)} label="همین حالا شروع شود (بیمار موافقت کرد)" />}
                        <p className="text-[12px] text-muted">
                            {d.who === 'external' ? 'پذیرش پیگیری می‌کند و وقتی کار انجام شد، نوبت برگشت را می‌گذارد. نامهٔ ارجاع را از «نامه‌ها»ی بیمار بنویسید.'
                                : d.start_now ? 'درمان با قیمت خودش شروع می‌شود؛ قرارداد و قسط را پذیرش کامل می‌کند.'
                                : 'در پروندهٔ درمان بیمار با قیمت خودش ثبت می‌شود و پذیرش با بیمار هماهنگ می‌کند.'}
                            {d.who !== 'self' && d.returns && ' تا ارجاع تمام نشده، نوبت بعدی همین درمان گرفته نمی‌شود.'}
                        </p>
                    </div>
                    {e.session && <p className="text-[13px] text-bad">{e.session}</p>}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>انصراف</button>
                        <button type="button" className="btn-primary min-h-11" disabled={form.processing} onClick={submit}>ثبت</button>
                    </div>
                </div>
            )}
        </Card>
    );
}
