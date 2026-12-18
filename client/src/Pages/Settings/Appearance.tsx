import { router, useForm, usePage } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';
import { Card, ChoiceCards, Field, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { isAbort, JsonError, postJson, uploadFile } from '@/lib/http';
import { AlertTriangle, Save, Trash2, Upload } from '@/lib/icons';
import { setClinicColours } from '@/lib/theme';
import type { SharedProps } from '@/types';
import { buttonReadable, DEFAULT_MENU, type ClinicTheme, themeCss } from '../../../../shared/theme';
import { toLatinDigits, toPersianDigits } from '@/lib/format';

/**
 * «ظاهر و سربرگ» (decisions/0282, 0284): the clinic's colours on screen for day and night, its logo (light and
 * dark), each doctor's stamp image, and the layout of every printed page (letters, consent forms, contracts), with
 * a live preview of a sample letter drawn by the server exactly as it prints. Pages issued earlier keep the layout
 * they were issued with.
 */

interface Layout {
    paper: 'A4' | 'A5';
    margin_mm: number;
    font_size: 'sm' | 'md' | 'lg';
    logo_position: 'right' | 'center' | 'left' | 'none';
    tagline: string;
    contact_position: 'top' | 'bottom' | 'none';
    accent: string;
    show_date: boolean;
    show_number: boolean;
    show_arch: boolean;
    show_stamp: boolean;
    footer_text: string;
    preprinted: boolean;
    header_space_mm: number;
}
interface Appearance { theme: ClinicTheme; layout: Layout; logo_id: number | null; logo_dark_id: number | null; stamps: Record<string, number> }
interface Doctor { id: number; name: string }

/** Ready accents for paper: the clinic's teal first, each dark enough to read as a heading on white. */
const ACCENTS = ['#0f766e', '#0f233a', '#1d4ed8', '#6d28d9', '#be185d', '#b45309', '#15803d', '#334155'];

/** Ready main colours: each carries white button words at 4.5:1. */
const MAIN_COLOURS = ['#1d4ed8', '#0e7490', '#6d28d9', '#be185d', '#b91c1c', '#b45309', '#15803d', '#334155'];
/** Ready menu colours: three dark (the logo for dark backgrounds shows on them) and three light tints. */
const MENU_COLOURS = ['#0f233a', '#134e4a', '#2e1065', '#f0fdfa', '#eff6ff', '#fdf2f8'];

/**
 * `appPrimary` is the app's own main colour under the clinic's (Ortho Core's palette, decisions/0385): the «رنگ خود
 * برنامه» swatch and the base of the live preview.
 */
export default function AppearanceSettings({ appearance, doctors, maxImageKb, appPrimary }: { appearance: Appearance; doctors: Doctor[]; maxImageKb: number; appPrimary: string }) {
    return (
        <AppLayout title="ظاهر و سربرگ">
            <PageHeader title="ظاهر و سربرگ" subtitle="لوگو، مهر پزشکان و شکل برگه‌هایی که مطب چاپ می‌کند: نامه‌ها، رضایت‌نامه‌ها و قراردادها" />
            <div className="grid gap-5">
                <Colours initial={appearance.theme} appPrimary={appPrimary} />
                <Card title="لوگوی مطب">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <ImagePicker label="لوگو" hint="بالای منو و سربرگ برگه‌ها" purpose="logo" current={appearance.logo_id} maxKb={maxImageKb} maxSide={800} />
                        <ImagePicker label="لوگو برای زمینهٔ تیره" hint="اختیاری؛ برای حالت شب برنامه" purpose="logo_dark" current={appearance.logo_dark_id} maxKb={maxImageKb} maxSide={800} dark />
                    </div>
                </Card>
                {doctors.length > 0 && (
                    <Card title="مهر و امضای پزشکان">
                        <p className="mb-4 text-[13px] text-muted">تصویر مهر یا امضای هر پزشک زیر نام او در نامه‌ها چاپ می‌شود. بهتر است تصویر با زمینهٔ شفاف (PNG) باشد.</p>
                        <div className="grid gap-4 sm:grid-cols-2">
                            {doctors.map((d) => <ImagePicker key={d.id} label={d.name} purpose="stamp" staff={d.id} current={appearance.stamps[String(d.id)] ?? null} maxKb={maxImageKb} maxSide={600} />)}
                        </div>
                    </Card>
                )}
                <PrintLayout initial={appearance.layout} />
            </div>
        </AppLayout>
    );
}

/**
 * The clinic's main and menu colours, with optional night values. Every change is drawn on the whole app at once
 * (the same shared/theme.ts the server uses), so the page itself is the preview; leaving without saving puts the
 * saved colours back.
 */
function Colours({ initial, appPrimary }: { initial: ClinicTheme; appPrimary: string }) {
    const saved = usePage<SharedProps>().props.brand?.css ?? '';
    const form = useForm<ClinicTheme>(initial);
    const t = form.data;
    const set = (k: keyof ClinicTheme, v: string | null) => form.setData((prev) => ({ ...prev, [k]: v }));
    const key = JSON.stringify(t);
    useEffect(() => setClinicColours(themeCss(t, appPrimary)), [key, appPrimary]);
    useEffect(() => () => setClinicColours(saved), [saved]);
    const save = (e: React.FormEvent) => {
        e.preventDefault();
        form.put(route('settings.appearance.theme'), { preserveScroll: true });
    };
    const unreadable = [t.primary, t.primary_dark].filter((c): c is string => !!c && !buttonReadable(c));
    return (
        <Card title="رنگ‌های مطب">
            <form onSubmit={save} className="grid gap-5">
                <p className="text-[13px] text-muted">رنگ‌ها همین حالا روی همهٔ صفحه روی‌گذاری می‌شوند تا ببینید؛ با «ذخیره» برای همهٔ همکاران مطب می‌مانند. روز یا شب بودن را هر کس از دکمهٔ پایین منو برای خودش انتخاب می‌کند.</p>
                <div className="grid gap-5 lg:grid-cols-2">
                    <ColourChoice
                        label="رنگ اصلی"
                        hint="دکمه‌ها، پیوندها و گزینهٔ انتخاب‌شدهٔ منو"
                        none="رنگ خود برنامه"
                        noneSwatch={appPrimary}
                        presets={MAIN_COLOURS}
                        value={t.primary}
                        onChange={(v) => set('primary', v)}
                        night={t.primary_dark}
                        onNight={(v) => set('primary_dark', v)}
                        error={form.errors.primary ?? form.errors.primary_dark}
                    />
                    <ColourChoice
                        label="رنگ منو"
                        hint="زمینهٔ منوی کنار صفحه؛ رنگ نوشته‌ها خودش تیره یا روشن می‌شود"
                        none="رنگ خود برنامه"
                        noneSwatch={DEFAULT_MENU}
                        presets={MENU_COLOURS}
                        value={t.sidebar}
                        onChange={(v) => set('sidebar', v)}
                        night={t.sidebar_dark}
                        onNight={(v) => set('sidebar_dark', v)}
                        error={form.errors.sidebar ?? form.errors.sidebar_dark}
                    />
                </div>
                {unreadable.length > 0 && (
                    <p className="flex items-start gap-2 rounded-xl bg-warn/10 p-3 text-[13px] text-ink" role="status">
                        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-warn" />
                        نوشتهٔ سفید روی این رنگ اصلی خوب خوانده نمی‌شود؛ رنگی تیره‌تر بهتر است.
                    </p>
                )}
                <div className="flex flex-wrap items-center gap-3">
                    <span className="text-[13px] text-muted">نمونه:</span>
                    <span className="btn-primary pointer-events-none">دکمهٔ اصلی</span>
                    <span className="font-medium text-brand-700">یک پیوند</span>
                    <span className="rounded-full bg-brand-50 px-3 py-1 text-[13px] text-brand-700">برچسب</span>
                </div>
                <div className="flex justify-end gap-2">
                    {form.isDirty && <button type="button" className="btn-ghost" onClick={() => form.reset()}>برگرداندن</button>}
                    <button type="submit" className="btn-primary" disabled={form.processing || !form.isDirty}><Save size={18} />ذخیره</button>
                </div>
            </form>
        </Card>
    );
}

/** One colour: the app's own, a ready one or any other; and, when asked for, its own night value. */
function ColourChoice({ label, hint, none, noneSwatch, presets, value, onChange, night, onNight, error }: { label: string; hint: string; none: string; noneSwatch?: string; presets: string[]; value: string | null; onChange: (v: string | null) => void; night: string | null; onNight: (v: string | null) => void; error?: string }) {
    return (
        <Field label={label} hint={hint} error={error}>
            <div className="grid gap-3">
                <Swatches none={none} noneSwatch={noneSwatch} presets={presets} value={value} onChange={onChange} />
                <Toggle checked={night !== null} onChange={(on) => onNight(on ? value ?? noneSwatch ?? '#0f233a' : null)} label="رنگ جدا برای حالت شب" />
                {night !== null && <Swatches presets={presets} value={night} onChange={(v) => onNight(v)} />}
            </div>
        </Field>
    );
}

function Swatches({ none, noneSwatch, presets, value, onChange }: { none?: string; noneSwatch?: string; presets: string[]; value: string | null; onChange: (v: string | null) => void }) {
    const ring = (on: boolean) => `size-8 rounded-full border-2 ${on ? 'border-ink' : 'border-line'}`;
    return (
        <div className="flex flex-wrap items-center gap-2">
            {none && (
                <button type="button" onClick={() => onChange(null)} aria-pressed={value === null} className={`flex min-h-9 items-center gap-1.5 rounded-full border-2 px-2.5 text-[13px] ${value === null ? 'border-ink' : 'border-line'}`}>
                    {noneSwatch && <span className="size-4 rounded-full" style={{ background: noneSwatch }} />}
                    {none}
                </button>
            )}
            {presets.map((c) => <button key={c} type="button" onClick={() => onChange(c)} aria-label={c} aria-pressed={value === c} className={ring(value === c)} style={{ background: c }} />)}
            <input type="color" className="h-8 w-10 cursor-pointer rounded border border-line" value={value ?? noneSwatch ?? '#ffffff'} onChange={(e) => onChange(e.target.value)} aria-label="رنگ دلخواه" />
        </div>
    );
}

/**
 * Shrink an image in the browser before sending it, so a phone photo of a logo fits the server's limit: at most
 * `maxSide` pixels a side, PNG (keeps a transparent background) unless WebP is needed to fit.
 */
async function shrink(file: File, maxSide: number, maxKb: number): Promise<File> {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = (type: string, q?: number) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, q));
    let out = await blob('image/png');
    if (!out || out.size > maxKb * 1024) out = await blob('image/webp', 0.9);
    if (!out) return file;
    return new File([out], out.type === 'image/png' ? 'image.png' : 'image.webp', { type: out.type });
}

function ImagePicker({ label, hint, purpose, staff, current, maxKb, maxSide, dark = false }: { label: string; hint?: string; purpose: 'logo' | 'logo_dark' | 'stamp'; staff?: number; current: number | null; maxKb: number; maxSide: number; dark?: boolean }) {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const params = { purpose, ...(staff ? { staff } : {}) };
    const send = async (file: File | undefined) => {
        if (!file) return;
        setBusy(true);
        setError('');
        try {
            await uploadFile(route('settings.appearance.images.store', params), await shrink(file, maxSide, maxKb));
            router.reload({ only: ['appearance', 'brand'] });
        } catch (e) {
            setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'این تصویر خوانده نشد؛ عکس PNG یا JPG دیگری را امتحان کنید.');
        } finally {
            setBusy(false);
            if (input.current) input.current.value = '';
        }
    };
    const remove = () => router.delete(route('settings.appearance.images.destroy', params), { preserveScroll: true, only: ['appearance', 'brand', 'flash'] });
    return (
        <div className="grid gap-2 rounded-xl border border-line p-3">
            <div>
                <p className="font-medium">{label}</p>
                {hint && <p className="text-[12px] text-faint">{hint}</p>}
            </div>
            <div className={`flex h-24 items-center justify-center rounded-md ${dark ? 'bg-navy' : 'bg-canvas'}`}>
                {current ? <img src={route('clinic_images.show', current)} alt={label} className="max-h-20 max-w-[85%] object-contain" /> : <span className={`text-[13px] ${dark ? 'text-white/70' : 'text-faint'}`}>تصویری نیست</span>}
            </div>
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => send(e.target.files?.[0])} />
            <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}><Upload size={16} />{busy ? 'در حال ارسال…' : current ? 'تصویر تازه' : 'انتخاب تصویر'}</button>
                {current && <button type="button" className="btn-ghost text-bad" disabled={busy} onClick={remove}><Trash2 size={16} />برداشتن</button>}
            </div>
            {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
        </div>
    );
}

/** The print layout form beside its live preview; the preview follows every change, saved or not. */
function PrintLayout({ initial }: { initial: Layout }) {
    const form = useForm<Layout>(initial);
    const d = form.data;
    const set = <K extends keyof Layout>(k: K, v: Layout[K]) => form.setData((prev) => ({ ...prev, [k]: v }));
    const save = (e: React.FormEvent) => {
        e.preventDefault();
        form.put(route('settings.appearance.print'), { preserveScroll: true });
    };
    const number = (k: 'margin_mm' | 'header_space_mm') => (
        <input className="input ltr text-left" inputMode="numeric" value={toPersianDigits(String(d[k]))} onChange={(e) => set(k, Number(toLatinDigits(e.target.value).replace(/\D/g, '')) || 0)} />
    );
    return (
        <form onSubmit={save} className="grid gap-5 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
            <Card title="چیدمان چاپ">
                <div className="grid gap-4">
                    <Field label="اندازهٔ کاغذ">
                        <ChoiceCards size="sm" columns={2} value={d.paper} onChange={(v) => set('paper', v)} options={[{ value: 'A4', label: 'A4' }, { value: 'A5', label: 'A5 (نصف A4)' }]} />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="حاشیهٔ کاغذ (میلی‌متر)" error={form.errors.margin_mm} hint="۸ تا ۳۵">{number('margin_mm')}</Field>
                        <Field label="اندازهٔ قلم">
                            <ChoiceCards size="sm" columns={3} value={d.font_size} onChange={(v) => set('font_size', v)} options={[{ value: 'sm', label: 'ریز' }, { value: 'md', label: 'معمولی' }, { value: 'lg', label: 'درشت' }]} />
                        </Field>
                    </div>
                    <Toggle checked={d.preprinted} onChange={(v) => set('preprinted', v)} label="روی کاغذ سربرگ‌دار چاپ می‌کنم (سربرگ چاپ نشود)" />
                    {d.preprinted ? (
                        <Field label="فضای خالی بالای برگه (میلی‌متر)" error={form.errors.header_space_mm} hint="به اندازهٔ سربرگ چاپی کاغذتان؛ ۱۰ تا ۹۰">{number('header_space_mm')}</Field>
                    ) : (
                        <>
                            <Field label="جای لوگو">
                                <ChoiceCards size="sm" columns={4} value={d.logo_position} onChange={(v) => set('logo_position', v)} options={[{ value: 'right', label: 'راست' }, { value: 'center', label: 'وسط' }, { value: 'left', label: 'چپ' }, { value: 'none', label: 'بدون لوگو' }]} />
                            </Field>
                            <Field label="خط زیر نام مطب" error={form.errors.tagline} hint="مثلاً «متخصص ارتودنسی» یا شمارهٔ نظام پزشکی؛ اختیاری">
                                <input className="input" maxLength={120} value={d.tagline} onChange={(e) => set('tagline', e.target.value)} />
                            </Field>
                            <Field label="نشانی و تلفن مطب">
                                <ChoiceCards size="sm" columns={3} value={d.contact_position} onChange={(v) => set('contact_position', v)} options={[{ value: 'top', label: 'بالای برگه' }, { value: 'bottom', label: 'پایین برگه' }, { value: 'none', label: 'چاپ نشود' }]} />
                            </Field>
                        </>
                    )}
                    <Field label="رنگ عنوان‌ها و خط‌ها" error={form.errors.accent}>
                        <div className="flex flex-wrap items-center gap-2">
                            {ACCENTS.map((c) => (
                                <button key={c} type="button" onClick={() => set('accent', c)} aria-label={c} aria-pressed={d.accent === c} className={`size-8 rounded-full border-2 ${d.accent === c ? 'border-ink' : 'border-transparent'}`} style={{ background: c }} />
                            ))}
                            <input type="color" className="h-8 w-10 cursor-pointer rounded border border-line" value={d.accent} onChange={(e) => set('accent', e.target.value)} aria-label="رنگ دلخواه" />
                        </div>
                    </Field>
                    <fieldset className="grid gap-2">
                        <legend className="mb-1 text-[13px] font-medium">در نامه‌ها چاپ شود</legend>
                        <Toggle checked={d.show_number} onChange={(v) => set('show_number', v)} label="شمارهٔ نامه" />
                        <Toggle checked={d.show_date} onChange={(v) => set('show_date', v)} label="تاریخ" />
                        <Toggle checked={d.show_arch} onChange={(v) => set('show_arch', v)} label="چارت دندان بیمار (دندان‌های درخواستی، یا چارت پریو)" />
                        <Toggle checked={d.show_stamp} onChange={(v) => set('show_stamp', v)} label="تصویر مهر و امضای پزشک" />
                    </fieldset>
                    <Field label="پانویس" error={form.errors.footer_text} hint="پایین همهٔ برگه‌ها؛ مثلاً ساعت کاری یا نشانی سایت">
                        <textarea className="input min-h-16" maxLength={300} value={d.footer_text} onChange={(e) => set('footer_text', e.target.value)} />
                    </Field>
                    <p className="text-[12px] text-faint">رضایت‌نامه‌ها و قراردادهایی که از این پس صادر شوند هم همین چیدمان را می‌گیرند؛ برگه‌های صادرشدهٔ قبلی همان‌طور می‌مانند.</p>
                    <div className="flex justify-end">
                        <button type="submit" className="btn-primary" disabled={form.processing || !form.isDirty}><Save size={18} />ذخیره</button>
                    </div>
                </div>
            </Card>
            <Card title="پیش‌نمایش" padded={false}>
                <Preview layout={d} />
            </Card>
        </form>
    );
}

/** The sample letter as the server prints it, refreshed shortly after each change, in a sandboxed frame (no script). */
function Preview({ layout }: { layout: Layout }) {
    const [html, setHtml] = useState('');
    const [error, setError] = useState('');
    const key = JSON.stringify(layout);
    useEffect(() => {
        const timer = window.setTimeout(() => {
            postJson<{ html: string }>(route('settings.appearance.preview'), layout)
                .then((r) => {
                    setHtml(r.html);
                    setError('');
                })
                .catch((e) => !isAbort(e) && setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'پیش‌نمایش ساخته نشد.'));
        }, 350);
        return () => window.clearTimeout(timer);
        // `key` stands for `layout`: a new object each render, the same content most of the time.
    }, [key]);
    return (
        <div className="bg-subtle p-3">
            {error && <p className="mb-2 text-[13px] text-bad" role="alert">{error}</p>}
            <iframe title="پیش‌نمایش نامه" sandbox="" srcDoc={html} className="h-[70vh] min-h-[480px] w-full rounded-md border border-line bg-white" />
        </div>
    );
}
