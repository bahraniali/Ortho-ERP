/**
 * «لبخند ارتو» (decisions/0037): list the clinic in Ortho Smile's lead form (people who made a
 * smile preview and chose this clinic arrive in «متقاضیان»), the treatments it accepts, and, with
 * the «لبخند روی سایت مطب» module, the widget for the clinic's own site. The widget key is shown
 * only once, right after it is made.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Card, Field, PageHeader, StatusDot, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { JsonError, postJson } from '@/lib/http';
import { Copy, Key, Save } from '@/lib/icons';

interface Settings {
    enabled: boolean;
    listed: boolean;
    treatments: string[];
    widget: { allowed: boolean; has_key: boolean; origins: string[]; url: string };
}

export default function SmileSettings({ settings, treatments }: { settings: Settings; treatments: Record<string, string> }) {
    const form = useForm({ listed: settings.listed, treatments: settings.treatments, origins: settings.widget.origins.join('\n') });
    form.transform((d) => ({ listed: d.listed, treatments: d.treatments, origins: d.origins.split(/\s+/).filter(Boolean) }));
    const toggle = (key: string) => form.setData('treatments', form.data.treatments.includes(key) ? form.data.treatments.filter((t) => t !== key) : [...form.data.treatments, key]);
    const save = () => form.put(route('settings.smile.update'), { preserveScroll: true });
    return (
        <AppLayout title="لبخند ارتو">
            <PageHeader title="لبخند ارتو" subtitle="کسانی که در لبخند ارتو پیش‌نمایش لبخندشان را می‌بینند و مطب شما را انتخاب می‌کنند، در «متقاضیان» می‌آیند" />
            <div className="grid max-w-2xl gap-5">
                {!settings.enabled && (
                    <Card><StatusDot tone="bad">اتصال این سرور به لبخند ارتو هنوز برقرار نیست؛ تیم ارتو آن را در هسته تنظیم می‌کند.</StatusDot></Card>
                )}
                <Card title="نمایش در لبخند ارتو">
                    <Toggle checked={form.data.listed} onChange={(v) => form.setData('listed', v)} label="مطب در فرم لبخند ارتو نمایش داده شود" />
                    <p className="mt-2 text-[13px] leading-6 text-muted">نام، شهر، نشانی و تلفن مطب در فهرست مطب‌های لبخند ارتو می‌آید. بیمار با رضایت خودش نام، موبایل و پیوند پیش‌نمایش را برای شما می‌فرستد.</p>
                    <Field label="درمان‌هایی که می‌پذیرید" error={form.errors.treatments} className="mt-4">
                        <div className="grid gap-2 sm:grid-cols-2">
                            {Object.entries(treatments).map(([key, label]) => (
                                <label key={key} className="flex items-center gap-2 text-[14px]">
                                    <input type="checkbox" checked={form.data.treatments.includes(key)} onChange={() => toggle(key)} />
                                    {label}
                                </label>
                            ))}
                        </div>
                    </Field>
                </Card>
                <WidgetCard settings={settings} origins={form.data.origins} setOrigins={(v) => form.setData('origins', v)} error={form.errors.origins ?? Object.entries(form.errors).find(([k]) => k.startsWith('origins.'))?.[1]} />
                <div className="flex justify-end">
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={save}><Save size={18} />ذخیره</button>
                </div>
            </div>
        </AppLayout>
    );
}

function WidgetCard({ settings, origins, setOrigins, error }: { settings: Settings; origins: string; setOrigins: (v: string) => void; error?: string }) {
    const [key, setKey] = useState<string | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    if (!settings.widget.allowed) {
        return (
            <Card title="لبخند روی سایت مطب">
                <p className="text-[14px] leading-7 text-muted">با امکان «لبخند روی سایت مطب» می‌توانید ابزار پیش‌نمایش لبخند را در سایت خودتان بگذارید؛ هر متقاضی آن مستقیم به مطب شما می‌آید. این امکان را از «امکانات» فعال کنید.</p>
            </Card>
        );
    }
    const make = async () => {
        if (settings.widget.has_key && !(await ask('کد اتصال تازه ساخته شود؟ کد اتصال فعلی پس از چند دقیقه از کار می‌افتد و باید کد اتصال تازه را در سایت بگذارید.', { ok: 'ساخت کد اتصال تازه' }))) return;
        try {
            setKey((await postJson<{ key: string }>(route('settings.smile.widget_key'), {})).key);
            setProblem(null);
        } catch (e) {
            setProblem(e instanceof JsonError ? e.message : 'ساخت کد اتصال ممکن نشد.');
        }
    };
    const snippet = key ? `<iframe src="${settings.widget.url}/w/${key}" style="width:100%;min-height:720px;border:0" allow="camera" title="پیش‌نمایش لبخند"></iframe>` : null;
    return (
        <Card title="لبخند روی سایت مطب">
            <p className="mb-3">{settings.widget.has_key || key ? <StatusDot tone="ok">کد اتصال ساخته شده است</StatusDot> : <StatusDot tone="warn">هنوز کد اتصالی ساخته نشده</StatusDot>}</p>
            <Field label="سایت‌هایی که ابزار را نشان می‌دهند" hint="هر نشانی در یک خط، مثل https://clinic.ir" error={error}>
                <textarea className="input ltr min-h-24 text-left" value={origins} onChange={(e) => setOrigins(e.target.value)} />
            </Field>
            {snippet && (
                <div className="mt-4 rounded-xl border border-line bg-canvas p-3">
                    <p className="mb-2 text-[13px] text-muted">این کد را در صفحه‌ای از سایت بگذارید. کد اتصال فقط همین یک بار نشان داده می‌شود.</p>
                    <textarea className="input ltr min-h-20 font-mono text-left text-[12px]" readOnly value={snippet} onFocus={(e) => e.target.select()} />
                    <button type="button" className="btn-ghost mt-2 min-h-10" onClick={() => navigator.clipboard?.writeText(snippet)}><Copy size={16} />کپی</button>
                </div>
            )}
            {problem && <p className="mt-2 text-[13px] text-bad">{problem}</p>}
            <div className="mt-4">
                <button type="button" className="btn-ghost" onClick={make}><Key size={18} />{settings.widget.has_key ? 'ساخت کد اتصال تازه' : 'ساخت کد اتصال'}</button>
            </div>
        </Card>
    );
}
