/**
 * Settings → «دریافت همهٔ اطلاعات مطب» (roadmap phase 2.5, decisions/0015): one ZIP with every table of
 * the clinic as JSON and CSV and every patient file by file number, decrypted, for the owner to keep or move elsewhere
 * (the portable layout of decisions/0342); it links to «پشتیبان‌گیری».
 * A plain link (not an Inertia visit): the browser downloads the file.
 */
import { Link } from '@inertiajs/react';
import { Card, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Database, FileCheck } from '@/lib/icons';

export default function Export() {
    return (
        <AppLayout title="دریافت همهٔ اطلاعات مطب">
            <PageHeader title="دریافت همهٔ اطلاعات مطب" subtitle="همهٔ اطلاعات و فایل‌های مطب در یک فایل ZIP" />
            <Card className="max-w-2xl">
                <div className="grid gap-3 text-[14px] leading-7">
                    <p>اطلاعات مطب مال مطب است. این فایل همهٔ جدول‌ها (بیماران، نوبت‌ها، درمان‌ها، پرداخت‌ها، تنظیمات و گزارش رویدادها) و همهٔ فایل‌های بیماران را دارد.</p>
                    <p className="rounded-xl bg-sun px-3 py-2 text-[13px]">کد ملی، سابقهٔ پزشکی، یادداشت‌ها و فایل‌ها در این خروجی <strong>باز و بدون رمز</strong> هستند. فایل را فقط روی رایانهٔ امن نگه دارید و برای کسی نفرستید. گرفتن خروجی در گزارش رویدادها ثبت می‌شود.</p>
                    <p className="text-[13px] text-muted">فایل‌ها به شکل اصلی خود (JPG، PNG، DICOM و…) در پوشه‌هایی به شمارهٔ پرونده هستند و جدول‌ها به صورت JSON و CSV (برای اکسل)؛ فایل manifest.json فهرست همه‌چیز را دارد تا نرم‌افزارهای دیگر هم بتوانند آن را بخوانند.</p>
                    <p className="text-[13px]">برای نسخهٔ رمزشدهٔ خودکار هر شب در فضای ارتو یا فضای ابری خودتان، به <Link href={route('settings.backup')} className="inline-flex items-center gap-1 text-brand-700 underline"><Database size={14} />پشتیبان‌گیری</Link> بروید.</p>
                    <div className="flex justify-end">
                        <a href={route('settings.export.download')} className="btn-primary"><FileCheck size={18} />دریافت خروجی</a>
                    </div>
                </div>
            </Card>
        </AppLayout>
    );
}
