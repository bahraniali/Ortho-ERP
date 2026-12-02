/**
 * Settings → «الگوهای نامه» (phase 6.1, decisions/0086): what each letter says by default, who it
 * goes to, which documents it suggests, the answer it waits for and whether the recipient confirms
 * what they read, and which view of the patient's chart it shows (decisions/0322). Each save is a new version;
 * letters already written keep the version they used.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { CHART_VIEW_LABELS, type ChartView } from '@/lib/chartView';
import { faNum } from '@/lib/format';
import { Check, Plus } from '@/lib/icons';
import UsedIn, { type UsedInMap } from '@/Components/services/UsedIn';

interface Template { code: string; version: number; name: string; purpose: string; recipient_kind: string; specialty: string; subject: string; body: string; attachment_kinds: string[]; reply_kind: string; requires_ack: boolean; active: boolean; chart_view?: ChartView }
interface Props { templates: Template[]; purposes: Record<string, string>; recipient_kinds: Record<string, string>; reply_kinds: Record<string, string>; placeholders: string[]; kinds: Array<{ code: string; label: string }> }

const BLANK: Template = { code: '', version: 0, name: '', purpose: 'referral', recipient_kind: 'specialty', specialty: '', subject: '', body: '', attachment_kinds: [], reply_kind: 'text', requires_ack: false, active: true, chart_view: 'normal' };

function Select({ value, options, onChange }: { value: string; options: Record<string, string>; onChange: (v: string) => void }) {
    return <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>{Object.entries(options).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
}

function Editor({ template, props, onDone }: { template: Template; props: Props; onDone: () => void }) {
    const { code, version, ...definition } = template;
    void version;
    const form = useForm({ code, ...definition, chart_view: definition.chart_view ?? 'normal' });
    const set = (k: keyof typeof form.data, v: string | boolean | string[]) => form.setData((d) => ({ ...d, [k]: v }));
    const toggleKind = (k: string) => set('attachment_kinds', form.data.attachment_kinds.includes(k) ? form.data.attachment_kinds.filter((x) => x !== k) : [...form.data.attachment_kinds, k]);
    return (
        <div className="grid gap-4 border-t border-line pt-4">
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="نام الگو" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => set('name', e.target.value)} /></Field>
                <Field label="هدف"><Select value={form.data.purpose} options={props.purposes} onChange={(v) => set('purpose', v)} /></Field>
                <Field label="گیرنده"><Select value={form.data.recipient_kind} options={props.recipient_kinds} onChange={(v) => set('recipient_kind', v)} /></Field>
                <Field label="رشته یا تخصص پیش‌فرض"><input className="input" value={form.data.specialty} onChange={(e) => set('specialty', e.target.value)} /></Field>
                <Field label="نوع پاسخ"><Select value={form.data.reply_kind} options={props.reply_kinds} onChange={(v) => set('reply_kind', v)} /></Field>
                <Field label="چارت دندان روی نامه" hint="«معمولی»: چارت بیمار با دندان‌های درخواستی؛ «پریو»: چارت پریوی بیمار.">
                    <Select value={form.data.chart_view} options={CHART_VIEW_LABELS} onChange={(v) => set('chart_view', v)} />
                </Field>
                <div className="grid content-end gap-2 text-[13px]">
                    <label className="flex items-center gap-2"><input type="checkbox" checked={form.data.requires_ack} onChange={(e) => set('requires_ack', e.target.checked)} />گیرنده آنچه خواسته شده را پیش از انجام کار تأیید کند</label>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={form.data.active} onChange={(e) => set('active', e.target.checked)} />روشن (در پرونده قابل انتخاب)</label>
                </div>
            </div>
            <Field label="موضوع" error={form.errors.subject}><input className="input" value={form.data.subject} onChange={(e) => set('subject', e.target.value)} /></Field>
            <Field label="متن" hint={`جای‌نگه‌دارها: ${props.placeholders.join(' ')}`} error={form.errors.body}><textarea className="input min-h-48 leading-8" value={form.data.body} onChange={(e) => set('body', e.target.value)} /></Field>
            <Field label="مدارک پیشنهادی برای پیوست">
                <div className="flex flex-wrap gap-2">
                    {props.kinds.map((k) => (
                        <button key={k.code} type="button" onClick={() => toggleKind(k.code)} className={`rounded-xl border px-2.5 py-1 text-[12px] ${form.data.attachment_kinds.includes(k.code) ? 'border-brand-500 bg-brand-50' : 'border-line bg-surface'}`}>{k.label}</button>
                    ))}
                </div>
            </Field>
            <div className="flex justify-end gap-2">
                <button type="button" className="btn-ghost" onClick={onDone}>بستن</button>
                <button type="button" className="btn-primary" disabled={form.processing || !form.isDirty} onClick={() => form.put(route('settings.letter_templates.update'), { preserveScroll: true, onSuccess: onDone })}><Check size={16} />ذخیره به‌عنوان نسخهٔ تازه</button>
            </div>
        </div>
    );
}

/** `work_codes`: letters made from the requested work, which no treatment links (decisions/0201, 0211). */
export default function LetterTemplates(props: Props & { used_in: UsedInMap; work_codes: string[] }) {
    const [open, setOpen] = useState<string | null>(null);
    const all = [...props.templates, ...(open === '' ? [BLANK] : [])];
    return (
        <AppLayout title="الگوهای نامه">
            <PageHeader
                title="الگوهای نامه و ارجاع"
                subtitle="متن پیش‌فرض هر نامه، گیرنده، مدارک پیشنهادی و نوع پاسخ. هر ذخیره نسخهٔ تازه‌ای است؛ نامه‌های نوشته‌شده با نسخهٔ خودشان می‌مانند. هر درمان در تب «نامه و قرارداد» صفحهٔ خودش به این الگوها وصل می‌شود."
                actions={<button type="button" className="btn-secondary" onClick={() => setOpen('')}><Plus size={16} />الگوی تازه</button>}
            />
            <div className="grid gap-3">
                {all.map((t) => (
                    <Card key={t.code || 'new'} title={<span className="flex flex-wrap items-center gap-2">{t.name || 'الگوی تازه'}{!t.active && <Badge>خاموش</Badge>}{t.requires_ack && <Badge tone="brand">تأیید بازخوانی</Badge>}</span>} actions={<span className="flex items-center gap-2 text-[12px] text-muted">{t.version ? `نسخهٔ ${faNum(t.version)}` : t.code ? 'پیش‌فرض' : ''}{open !== t.code && <button type="button" className="btn-ghost min-h-9 px-2" onClick={() => setOpen(t.code)}>ویرایش</button>}</span>}>
                        <p className="text-[13px] text-muted">{props.purposes[t.purpose]} · {props.recipient_kinds[t.recipient_kind]}{t.specialty ? ` (${t.specialty})` : ''} · {props.reply_kinds[t.reply_kind]}</p>
                        {t.code && !props.work_codes.includes(t.code) && <UsedIn refs={props.used_in[t.code]} tab="letters" />}
                        {open === t.code && <Editor template={t} props={props} onDone={() => setOpen(null)} />}
                    </Card>
                ))}
            </div>
        </AppLayout>
    );
}
