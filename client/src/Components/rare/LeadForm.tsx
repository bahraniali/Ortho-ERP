/**
 * The enquiry form shared by «متقاضی تازه» and the edit dialog of a lead (decisions/0023). The treatments
 * asked about are picked from the clinic's catalog (decisions/0233): the lead closes as «شروع درمان»
 * only when one of them, or one of the same category, starts. With `quick` (a new lead, decisions/0234) the
 * form asks only name, mobile, source and treatment, what reception hears on the phone, and «جزئیات بیشتر»
 * opens the rest. The sources offered are the clinic's (decisions/0302: the base channels and its own, a hidden one
 * kept only by the lead that has it); picking a running campaign gives the lead the campaign's source. Labels are typed and added with Enter or
 * «افزودن»; the clinic's labels in use are offered as quick picks. Loaded lazily (Components/rare),
 * because the lead pages open it only to add or edit.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { ChoiceCards, Field } from '@/Components/ui';
import { X } from '@/lib/icons';

export type LeadFields = {
    name: string;
    mobile: string;
    source: string;
    campaign_id: number | null;
    interest: string;
    service_ids: number[];
    tags: string[];
    next_follow_up_on: string;
    assigned_to: number | null;
    note: string;
};

type Props = {
    initial?: Partial<LeadFields>;
    sources: Record<string, string>;
    /** The source codes offered by hand, in order (decisions/0302); every label is in `sources`. */
    offered?: string[];
    /** The clinic's running campaigns (decisions/0302). */
    campaigns?: Array<{ id: number; name: string; source: string }>;
    /** The clinic's treatments a consultation may be about (the consultation itself left out). */
    treatments: Array<{ id: number; name: string }>;
    staff: Array<{ id: number; name: string }>;
    knownTags: string[];
    /** Where the form posts (new) or puts (edit). */
    action: { method: 'post' | 'put'; url: string };
    withNote?: boolean;
    /** Only the four first fields until «جزئیات بیشتر» is tapped. */
    quick?: boolean;
    onDone: () => void;
    onCancel: () => void;
};

export default function LeadForm({ initial = {}, sources, offered, campaigns = [], treatments, staff, knownTags, action, withNote = false, quick = false, onDone, onCancel }: Props) {
    const form = useForm<LeadFields>({ name: '', mobile: '', source: 'phone', campaign_id: null, interest: '', service_ids: [], tags: [], next_follow_up_on: '', assigned_to: null, note: '', ...initial });
    const [tag, setTag] = useState('');
    const [more, setMore] = useState(!quick);
    const addTag = (t: string) => {
        const v = t.trim();
        if (v && !form.data.tags.includes(v)) form.setData('tags', [...form.data.tags, v]);
        setTag('');
    };
    // The lead's own source stays offered even when the clinic hid it or another app set it.
    const sourceChoices = [...new Set([...(offered ?? Object.keys(sources).filter((v) => v !== 'ortho_ir')), ...(initial.source ? [initial.source] : [])])];
    const submit = () => form[action.method](action.url, { preserveScroll: true, onSuccess: onDone });
    const tagError = Object.entries(form.errors).find(([k]) => k.startsWith('tags'))?.[1];
    return (
        <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="نام" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} autoFocus /></Field>
                <Field label="موبایل" error={form.errors.mobile}><input className="input" dir="ltr" inputMode="tel" value={form.data.mobile} onChange={(e) => form.setData('mobile', e.target.value)} /></Field>
            </div>
            <Field label="از کجا آمده" error={form.errors.source}><ChoiceCards size="sm" columns={4} value={form.data.source} onChange={(v) => form.setData((d) => ({ ...d, source: v, campaign_id: null }))} options={sourceChoices.map((value) => ({ value, label: sources[value] ?? value }))} /></Field>
            {campaigns.length > 0 && (
                <Field label="کمپین (اختیاری)" error={form.errors.campaign_id}>
                    <select className="input" value={form.data.campaign_id ?? ''} onChange={(e) => { const c = campaigns.find((x) => String(x.id) === e.target.value); form.setData((d) => ({ ...d, campaign_id: c?.id ?? null, source: c?.source ?? d.source })); }}>
                        <option value="">بدون کمپین</option>
                        {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name} ({sources[c.source] ?? c.source})</option>)}
                    </select>
                </Field>
            )}
            {treatments.length > 0 && (
                <Field label="دربارهٔ چه درمانی پرسیده" error={Object.entries(form.errors).find(([k]) => k.startsWith('service_ids'))?.[1]}>
                    <ChoiceCards<number> size="sm" columns={3} multiple value={form.data.service_ids} onChange={(v) => form.setData('service_ids', v)} options={treatments.map((t) => ({ value: t.id, label: t.name }))} />
                </Field>
            )}
            {more ? (
                <>
                    <Field label={treatments.length ? 'توضیح درمان (اختیاری)' : 'دربارهٔ چه درمانی پرسیده'} error={form.errors.interest}><input className="input" value={form.data.interest} onChange={(e) => form.setData('interest', e.target.value)} placeholder="مثلاً ارتودنسی ثابت کودک" /></Field>
                    <Field label="برچسب‌ها" error={tagError}>
                        <div className="flex flex-wrap items-center gap-2">
                            {form.data.tags.map((t) => (
                                <span key={t} className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-[13px] text-brand-700">
                                    {t}
                                    <button type="button" aria-label={`حذف ${t}`} onClick={() => form.setData('tags', form.data.tags.filter((x) => x !== t))}><X size={14} /></button>
                                </span>
                            ))}
                            <input className="input min-w-32 flex-1" value={tag} onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(tag); } }} placeholder="برچسب تازه" />
                            <button type="button" className="btn-secondary" disabled={!tag.trim()} onClick={() => addTag(tag)}>افزودن</button>
                        </div>
                        {knownTags.filter((t) => !form.data.tags.includes(t)).length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {knownTags.filter((t) => !form.data.tags.includes(t)).map((t) => <button key={t} type="button" className="rounded-full border border-line px-2.5 py-0.5 text-[12px] text-muted hover:border-brand-300 hover:text-brand-700" onClick={() => addTag(t)}>+ {t}</button>)}
                            </div>
                        )}
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="پیگیری بعدی" error={form.errors.next_follow_up_on}><JalaliDateInput optional value={form.data.next_follow_up_on} onChange={(v) => form.setData('next_follow_up_on', v)} maxYear={1410} /></Field>
                        {staff.length > 1 && (
                            <Field label="مسئول پیگیری" error={form.errors.assigned_to}>
                                <select className="input" value={form.data.assigned_to ?? ''} onChange={(e) => form.setData('assigned_to', e.target.value ? Number(e.target.value) : null)}>
                                    <option value="">بدون مسئول</option>
                                    {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                </select>
                            </Field>
                        )}
                    </div>
                    {withNote && <Field label="یادداشت" error={form.errors.note}><textarea className="input min-h-20" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>}
                </>
            ) : (
                <button type="button" className="btn-ghost justify-self-start text-[13px]" onClick={() => setMore(true)}>جزئیات بیشتر: توضیح، برچسب، پیگیری، مسئول{withNote ? '، یادداشت' : ''}</button>
            )}
            <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onCancel}>انصراف</button>
                <button type="button" className="btn-primary" disabled={form.processing || !form.data.name.trim()} onClick={submit}>ذخیره</button>
            </div>
        </div>
    );
}
