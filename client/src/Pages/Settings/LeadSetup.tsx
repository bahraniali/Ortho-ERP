/**
 * Settings → «منبع، کمپین و پیام متقاضی» (decisions/0302, owner's go 2026-11-09): where enquiries come from, what the
 * clinic spends to bring them, and the wordings reception sends them.
 * - Sources: the real channels come with the app (دیوار، گوگل، اینستاگرام…); the clinic adds its own and switches off
 *   the ones it never uses. Leads already saved with a switched-off source keep it.
 * - Campaigns: a name, one source, its days and its spend in the clinic's money unit; «عملکرد مطب» divides the spend
 *   by the leads and started patients it brought. A finished campaign is switched off, never deleted.
 * - Saved wordings: picked on a lead's «پیام»; {name}, {clinic} and {clinic_phone} are filled when sent.
 * Since decisions/0320 it is one tab of a settings pair (Components/SettingsTabs).
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import SettingsTabs from '@/Components/SettingsTabs';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort, money } from '@/lib/format';
import { Pencil, Plus } from '@/lib/icons';

interface Source { code: string; label: string; hidden: boolean; custom: boolean; system: boolean }
interface Campaign { id: number; name: string; source: string; starts_on: string; ends_on: string | null; spend_rials: number; is_active: boolean; leads: number }
interface Template { id: number; title: string; body: string; is_active: boolean }

const today = () => new Date().toISOString().slice(0, 10);

export default function LeadSetup({ sources, campaigns, templates, words }: { sources: Source[]; campaigns: Campaign[]; templates: Template[]; words: Record<string, string> }) {
    const [adding, setAdding] = useState(false);
    const [campaign, setCampaign] = useState<Campaign | 'new' | null>(null);
    const [template, setTemplate] = useState<Template | 'new' | null>(null);
    const source = useForm({ label: '' });
    const label = Object.fromEntries(sources.map((s) => [s.code, s.label]));
    const toggle = (s: Source) => router.put(route('settings.lead_sources.update', s.code), { hidden: !s.hidden }, { preserveScroll: true });
    return (
        <AppLayout title="منبع، کمپین و پیام متقاضی">
            <SettingsTabs group="leads" />
            <PageHeader title="منبع، کمپین و پیام متقاضی" subtitle="متقاضیان از کجا می‌آیند، برای آوردنشان چقدر خرج شد و چه پیامی برایشان فرستاده می‌شود. هزینهٔ هر متقاضی و هر بیمار در «عملکرد مطب» حساب می‌شود." />
            <div className="grid gap-4 lg:grid-cols-2">
                <Card title="منبع‌ها" padded={false} actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => setAdding(true)}><Plus size={16} />منبع تازه</button>}>
                    <ul className="divide-y divide-line">
                        {sources.filter((s) => !s.system).map((s) => (
                            <li key={s.code} className="flex min-h-12 items-center gap-3 px-4 py-2 sm:px-5">
                                <span className={`min-w-0 flex-1 ${s.hidden ? 'text-faint' : ''}`}>{s.label}</span>
                                {s.custom && <Badge tone="brand">مطب</Badge>}
                                {s.code === 'other' ? <span className="text-[12px] text-muted">همیشه</span> : <Toggle checked={!s.hidden} onChange={() => toggle(s)} label={<span className="sr-only">{s.label}</span>} />}
                            </li>
                        ))}
                    </ul>
                </Card>
                <div className="grid content-start gap-4">
                    <Card title="کمپین‌ها" padded={false} actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => setCampaign('new')}><Plus size={16} />کمپین تازه</button>}>
                        {campaigns.length ? (
                            <ul className="divide-y divide-line">
                                {campaigns.map((c) => (
                                    <li key={c.id} className="flex min-h-12 items-center gap-3 px-4 py-2 sm:px-5">
                                        <div className={`min-w-0 flex-1 ${c.is_active ? '' : 'text-faint'}`}>
                                            <p>{c.name} <span className="text-[12px] text-muted">({label[c.source] ?? c.source})</span></p>
                                            <p className="text-[12px] text-muted">از {faDayShort(c.starts_on)}{c.ends_on ? ` تا ${faDayShort(c.ends_on)}` : ''} · {money(c.spend_rials)} · {c.leads} متقاضی</p>
                                        </div>
                                        {!c.is_active && <Badge>تمام‌شده</Badge>}
                                        <button type="button" className="btn-ghost" aria-label={`ویرایش ${c.name}`} onClick={() => setCampaign(c)}><Pencil size={16} /></button>
                                    </li>
                                ))}
                            </ul>
                        ) : <p className="px-4 py-3 text-[13px] text-muted sm:px-5">هنوز کمپینی ثبت نشده است. مثلاً «آگهی دیوار آبان» با هزینهٔ آن.</p>}
                    </Card>
                    <Card title="متن‌های آماده" padded={false} actions={<button type="button" className="btn-ghost text-[13px]" onClick={() => setTemplate('new')}><Plus size={16} />متن تازه</button>}>
                        {templates.length ? (
                            <ul className="divide-y divide-line">
                                {templates.map((t) => (
                                    <li key={t.id} className="flex min-h-12 items-center gap-3 px-4 py-2 sm:px-5">
                                        <div className={`min-w-0 flex-1 ${t.is_active ? '' : 'text-faint'}`}><p>{t.title}</p><p className="truncate text-[12px] text-muted">{t.body}</p></div>
                                        <button type="button" className="btn-ghost" aria-label={`ویرایش ${t.title}`} onClick={() => setTemplate(t)}><Pencil size={16} /></button>
                                    </li>
                                ))}
                            </ul>
                        ) : <p className="px-4 py-3 text-[13px] text-muted sm:px-5">متنی که منشی بارها برای متقاضی می‌فرستد را اینجا ذخیره کنید.</p>}
                    </Card>
                </div>
            </div>
            <Modal open={adding} onClose={() => setAdding(false)} title="منبع تازه">
                <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); source.post(route('settings.lead_sources.store'), { preserveScroll: true, onSuccess: () => { setAdding(false); source.reset(); } }); }}>
                    <Field label="نام منبع" error={source.errors.label}><input className="input" autoFocus value={source.data.label} onChange={(e) => source.setData('label', e.target.value)} maxLength={60} placeholder="مثلاً نمایشگاه دندان" /></Field>
                    <button type="submit" className="btn-primary" disabled={source.processing}>افزودن</button>
                </form>
            </Modal>
            {campaign && <CampaignForm campaign={campaign === 'new' ? null : campaign} sources={sources.filter((s) => !s.hidden && !s.system)} onClose={() => setCampaign(null)} />}
            {template && <TemplateForm template={template === 'new' ? null : template} words={words} onClose={() => setTemplate(null)} />}
        </AppLayout>
    );
}

function CampaignForm({ campaign, sources, onClose }: { campaign: Campaign | null; sources: Source[]; onClose: () => void }) {
    const form = useForm({ name: campaign?.name ?? '', source: campaign?.source ?? 'instagram', starts_on: campaign?.starts_on ?? today(), ends_on: campaign?.ends_on ?? '', spend_rials: campaign?.spend_rials ?? 0, is_active: campaign?.is_active ?? true });
    const done = { preserveScroll: true, onSuccess: onClose };
    const save = () => (campaign ? form.put(route('settings.campaigns.update', campaign.id), done) : form.post(route('settings.campaigns.store'), done));
    return (
        <Modal open onClose={onClose} title={campaign ? 'ویرایش کمپین' : 'کمپین تازه'}>
            <div className="grid gap-4">
                <Field label="نام" error={form.errors.name}><input className="input" autoFocus value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} maxLength={120} placeholder="مثلاً آگهی دیوار آبان" /></Field>
                <Field label="منبع" error={form.errors.source}>
                    <select className="input" value={form.data.source} onChange={(e) => form.setData('source', e.target.value)}>{sources.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}</select>
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="شروع" error={form.errors.starts_on}><JalaliDateInput value={form.data.starts_on} onChange={(v) => form.setData('starts_on', v)} maxYear={1410} /></Field>
                    <Field label="پایان (اختیاری)" error={form.errors.ends_on}><JalaliDateInput optional value={form.data.ends_on} onChange={(v) => form.setData('ends_on', v)} maxYear={1410} /></Field>
                </div>
                <Field label="هزینهٔ تبلیغ" error={form.errors.spend_rials} hint="همهٔ آنچه برای این کمپین پرداخت شد."><MoneyInput value={form.data.spend_rials} onChange={(v) => form.setData('spend_rials', v)} /></Field>
                {campaign && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="در جریان است (متقاضی تازه می‌تواند به آن وصل شود)" />}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}

function TemplateForm({ template, words, onClose }: { template: Template | null; words: Record<string, string>; onClose: () => void }) {
    const form = useForm({ title: template?.title ?? '', body: template?.body ?? '', is_active: template?.is_active ?? true });
    const done = { preserveScroll: true, onSuccess: onClose };
    const save = () => (template ? form.put(route('settings.message_templates.update', template.id), done) : form.post(route('settings.message_templates.store'), done));
    return (
        <Modal open onClose={onClose} title={template ? 'ویرایش متن آماده' : 'متن آمادهٔ تازه'}>
            <div className="grid gap-4">
                <Field label="عنوان" error={form.errors.title}><input className="input" autoFocus value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} maxLength={80} placeholder="مثلاً پس از تماس اول" /></Field>
                <Field label="متن" error={form.errors.body} hint={`کلمه‌ها: ${Object.entries(words).map(([k, l]) => `{${k}} ${l}`).join('، ')}`}>
                    <textarea className="input min-h-20" value={form.data.body} maxLength={500} onChange={(e) => form.setData('body', e.target.value)} placeholder="{name} عزیز، از تماس شما با {clinic} ممنونیم." />
                </Field>
                {template && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="پیشنهاد شود" />}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
