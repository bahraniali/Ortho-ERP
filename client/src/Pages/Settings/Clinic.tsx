/**
 * The clinic's settings: name and contact, the payment gateway, branches and modules (from Ortho Core when the
 * clinic is connected).
 */
import { router, useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import BranchPicker, { type BranchOption } from '@/Components/BranchPicker';
import { Card, ChoiceCards, Field, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { toLatinDigits, toPersianDigits } from '@/lib/format';
import { Save } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Clinic { id: number; name: string; phone: string | null; city: string | null; address: string | null; zarinpal_merchant: string | null; card_number: string | null; card_holder: string | null; money_unit: 'toman' | 'rial'; menu_mode: 'full' | 'simple' }

export default function ClinicSettings({ clinic, modulesInCore, branchOptions, branches }: { clinic: Clinic; modulesInCore: boolean; branchOptions: BranchOption[]; branches: string[] }) {
    const { auth, lab, modules } = usePage<SharedProps>().props;
    const form = useForm({
        name: clinic.name,
        phone: clinic.phone ?? '',
        city: clinic.city ?? '',
        address: clinic.address ?? '',
        zarinpal_merchant: clinic.zarinpal_merchant ?? '',
        card_number: clinic.card_number ?? '',
        card_holder: clinic.card_holder ?? '',
        money_unit: clinic.money_unit,
        menu_mode: clinic.menu_mode,
    });
    const save = (e: React.FormEvent) => {
        e.preventDefault();
        form.put(route('settings.clinic.update'), { preserveScroll: true });
    };
    return (
        <AppLayout title="مشخصات مطب">
            <PageHeader title="مشخصات مطب" subtitle="نام و نشانی‌ای که بیماران در پیامک‌ها و صفحهٔ بیمار می‌بینند" />
            <form className="grid max-w-2xl gap-5" onSubmit={save}>
                <Card>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="نام مطب" error={form.errors.name} className="sm:col-span-2"><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                        <Field label="تلفن" error={form.errors.phone}><input className="input ltr" inputMode="tel" value={form.data.phone} onChange={(e) => form.setData('phone', e.target.value)} /></Field>
                        <Field label="شهر" error={form.errors.city}><input className="input" value={form.data.city} onChange={(e) => form.setData('city', e.target.value)} /></Field>
                        <Field label="نشانی" error={form.errors.address} className="sm:col-span-2"><textarea className="input min-h-20" value={form.data.address} onChange={(e) => form.setData('address', e.target.value)} /></Field>
                    </div>
                </Card>
                <Card title="دریافت پرداخت از بیماران">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="کد پذیرنده زرین‌پال (مرچنت)" error={form.errors.zarinpal_merchant} hint="از پنل زرین‌پال؛ پول مستقیم به حساب همین مطب واریز می‌شود. خالی یعنی پرداخت آنلاین خاموش." className="sm:col-span-2">
                            <input className="input ltr font-mono text-left" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" value={form.data.zarinpal_merchant} onChange={(e) => form.setData('zarinpal_merchant', e.target.value.trim())} />
                        </Field>
                        <Field label="شماره کارت برای کارت‌به‌کارت" error={form.errors.card_number} hint="بیمار پس از واریز کد پیگیری را می‌فرستد و واحد مالی تأیید می‌کند.">
                            <input className="input ltr text-left" inputMode="numeric" maxLength={19} value={toPersianDigits(form.data.card_number)} onChange={(e) => form.setData('card_number', toLatinDigits(e.target.value).replace(/[^\d]/g, ''))} />
                        </Field>
                        <Field label="نام صاحب کارت" error={form.errors.card_holder}><input className="input" value={form.data.card_holder} onChange={(e) => form.setData('card_holder', e.target.value)} /></Field>
                        <Field label="واحد مبلغ‌ها در مطب" hint="فقط نوشتن و نمایش؛ مبلغ‌ها همیشه به ریال ذخیره می‌شوند و کارت‌خوان و درگاه درست می‌مانند." className="sm:col-span-2">
                            <ChoiceCards size="sm" columns={2} value={form.data.money_unit} onChange={(v) => form.setData('money_unit', v)} options={[{ value: 'toman', label: 'تومان' }, { value: 'rial', label: 'ریال' }]} />
                        </Field>
                        <p className="text-[12px] text-faint sm:col-span-2">روش‌های مجاز پرداخت و مهلت آن در «قوانین مطب» تنظیم می‌شود؛ هزینه هر نوبت در «انواع نوبت».</p>
                    </div>
                </Card>
                <Card title="نمای منو">
                    <Field label="کدام صفحه‌ها در منو باشند" hint="«ساده» برای مطب کوچک: فقط کارهای روزانه (خانه، امروز، تقویم، بیماران، پرداخت‌ها). دسترسی‌ها و یادآورها و کارهای خودکار عوض نمی‌شوند و صفحه‌های دیگر با نشانی‌شان باز می‌شوند.">
                        <ChoiceCards size="sm" columns={2} value={form.data.menu_mode} onChange={(v) => form.setData('menu_mode', v)} options={[{ value: 'full', label: 'کامل' }, { value: 'simple', label: 'ساده' }]} />
                    </Field>
                </Card>
                <div className="flex justify-end">
                    <button type="submit" className="btn-primary" disabled={form.processing}><Save size={18} />ذخیره</button>
                </div>
            </form>
            <BranchesCard options={branchOptions} branches={branches} />
            {lab && !modulesInCore && auth?.clinic?.role === 'owner' && <ModulesCard modules={modules} />}
        </AppLayout>
    );
}

/**
 * «بخش‌های درمانی مطب» (decisions/0280): saved on its own, since switching a branch changes treatments, visit
 * types and actions. The server refuses to switch off a branch with running treatments and says why.
 */
function BranchesCard({ options, branches }: { options: BranchOption[]; branches: string[] }) {
    const form = useForm({ branches });
    const changed = [...form.data.branches].sort().join() !== [...branches].sort().join();
    return (
        <Card title="بخش‌های درمانی مطب" className="mt-5 max-w-2xl">
            <form
                className="grid gap-3"
                onSubmit={(e) => {
                    e.preventDefault();
                    form.put(route('settings.clinic.branches'), { preserveScroll: true });
                }}
            >
                <p className="text-[13px] text-muted">
                    هر رشته نوبت‌ها، درمان‌ها، کارهای درمانی جلسه و قانون‌های خودش را دارد. ارتودنسی (با اپلیکیشن بیمار و نگهدارنده) فقط وقتی روشن است که اینجا انتخاب شود. با خاموش کردن یک رشته چیزی پاک نمی‌شود، فقط پنهان می‌شود؛ رشته‌ای که درمان در جریان دارد خاموش نمی‌شود.
                </p>
                <BranchPicker options={options} value={form.data.branches} onChange={(v) => form.setData('branches', v)} disabled={form.processing} />
                {(form.errors as Record<string, string | undefined>).branches && <p role="alert" className="text-[13px] text-bad">{(form.errors as Record<string, string | undefined>).branches}</p>}
                <p className="text-[12px] text-faint">روشن کردن یک رشته درمان‌های آمادهٔ آن را (بدون قیمت، به‌صورت پیش‌نویس) و برای ارتودنسی مجموعهٔ آغازین ارتودنسی را اضافه می‌کند.</p>
                <div className="flex justify-end">
                    <button type="submit" className="btn-primary" disabled={form.processing || !changed}><Save size={18} />ذخیرهٔ رشته‌ها</button>
                </div>
            </form>
        </Card>
    );
}

/** The ORTHO Lab modules; each switch saves at once. Shown to the owner only, and only when a lab is configured. */
function ModulesCard({ modules }: { modules: { app: boolean; lab: boolean } }) {
    const [saving, setSaving] = useState(false);
    const set = (key: 'app' | 'lab', value: boolean) =>
        router.put(route('settings.modules.update'), { [key]: value }, { preserveScroll: true, onStart: () => setSaving(true), onFinish: () => setSaving(false) });
    return (
        <Card title="امکانات ارتو لب" className="mt-5 max-w-2xl">
            <div className={`grid gap-4 ${saving ? 'opacity-60' : ''}`}>
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <p className="font-medium">امکان اپلیکیشن بیمار</p>
                        <p className="text-[12px] text-faint">بیماران در اپلیکیشن عکس می‌فرستند، ساعت استفاده را ثبت می‌کنند و پیام می‌دهند. تنظیمات و بسته‌های آن در منو اضافه می‌شود.</p>
                    </div>
                    <Toggle checked={modules.app} onChange={(v) => set('app', v)} label={modules.app ? 'روشن' : 'خاموش'} />
                </div>
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <p className="font-medium">امکان لابراتوار</p>
                        <p className="text-[12px] text-faint">سفارش الاینر و پیگیری ساخت از همین‌جا؛ مدارک بیمار بدون بارگذاری دوباره به لابراتوار می‌رود.</p>
                    </div>
                    <Toggle checked={modules.lab} onChange={(v) => set('lab', v)} label={modules.lab ? 'روشن' : 'خاموش'} />
                </div>
            </div>
        </Card>
    );
}
