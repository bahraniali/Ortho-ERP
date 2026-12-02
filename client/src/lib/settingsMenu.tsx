/**
 * The clinic's settings, grouped as the owner looks for them (decisions/0047; regrouped around the
 * treatment by decisions/0241, owner's ask 2026-11-07). One list feeds the sidebar's single «تنظیمات»
 * item, the settings page and the Ctrl+K palette's «تنظیمات» group, so a new settings screen is added
 * here once. Each item shows only to those its page lets in; the server still checks every page itself.
 * The groups and their order are the page's layout: «درمان» first, with «درمان‌ها» as the one primary
 * item and the libraries that only define things (the treatment page connects to them) in a compact row.
 * A setting is listed once, where it is owned (decisions/0301, owner's go 2026-11-09): treatment paths, the stock a
 * work takes, the clinic's clinical defaults and the contract texts are reached from «درمان‌ها» and the treatment
 * page, so they are no longer separate items; their old addresses still open the same pages. A doctor's own
 * preferences sit with the doctors, the enquiry lists and follow-up rules with the patients.
 */
import { usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';
import { Bell, Building2, Cash, Clock, Database, DeviceDesktop, FileCheck, FileText, Gift, Globe, Heartbeat, ListCheck, Message, Mood, Package, Palette, Phone, Plug, Puzzle, Receipt, Settings2, ShieldCheck, Smartphone, Stethoscope, Tags, Team, Tooth, Upload, Workflow } from '@/lib/icons';
import { toLatinDigits } from '@/lib/format';
import { pluginIcon } from '@/lib/pluginIcons';
import type { SharedProps } from '@/types';

/**
 * One settings screen. `primary` marks the group's main page, drawn large on the settings page;
 * `library` marks a screen that only defines things a treatment uses, drawn in the compact
 * «کتابخانه‌های درمان» row; `keywords` are words people search for that the label and hint do not say.
 */
export interface SettingsItem { label: string; hint: string; route: string; match: string | string[]; icon: ReactNode; primary?: boolean; library?: boolean; keywords?: string[] }
export interface SettingsGroup { label: string; items: SettingsItem[] }

/** The groups and items this person may open; groups left empty are dropped. */
export function useSettingsMenu(): SettingsGroup[] {
    const { auth, modules, coreBilling, deployment, plugins } = usePage<SharedProps>().props;
    const can = (p: string) => !!auth?.permissions.includes(p);
    const full = !!modules?.clinic;
    const settings = can('settings.manage');
    // The desktop edition's `deployment` prop (docs/desktop/contract.md §4.3).
    const desktop = deployment?.edition === 'desktop';
    // The patient app's settings and packages: the owner and clinicians, when the clinic turned the module on.
    const managesApp = !!modules?.app && !!auth?.clinic && (auth.clinic.role === 'owner' || auth.clinic.isClinician);
    const groups: Array<{ label: string; items: Array<SettingsItem & { show: boolean }> }> = [
        {
            label: 'درمان',
            items: [
                { label: 'درمان‌ها', hint: 'درخت درمان‌ها؛ قیمت، نوبت، پزشک و مسیر هر درمان', route: 'services.index', match: 'services.*', icon: <Tooth size={20} />, show: full && can('services.manage'), primary: true, keywords: ['خدمت', 'قیمت', 'اقساط', 'دسته', 'نوبت', 'بیمه', 'مواد', 'مسیر درمان', 'قرارداد', 'رضایت‌نامه', 'رضایت نامه', 'مرحله', 'کیت', 'مصرف', 'براکت', 'سیم', 'کار درمانی'] },
                { label: 'شرط‌های پیش‌فرض درمان', hint: 'رضایت ولی، قرارداد، مدارک و پیش‌پرداخت پیش از جلسهٔ اول همهٔ درمان‌ها', route: 'settings.treatment_conditions', match: 'settings.treatment_conditions*', icon: <ListCheck size={20} />, show: full && can('services.manage'), keywords: ['شرط', 'رضایت ولی', 'قرارداد', 'مدرک'] },
                { label: 'بسته‌های آماده', hint: 'طرح‌های درمان آماده، مثل ایمپلنت کامل؛ ردیف‌های طرح بیمار را پر می‌کنند', route: 'settings.plan_templates', match: 'settings.plan_templates*', icon: <ListCheck size={20} />, show: full && can('services.manage'), library: true, keywords: ['طرح درمان', 'بسته', 'ایمپلنت', 'درمان ترکیبی'] },
                { label: 'الگوهای نامه و ارجاع', hint: 'متن نامه‌ها، گیرنده، مدارک پیوست و تأیید بازخوانی', route: 'settings.letter_templates', match: 'settings.letter_templates*', icon: <FileText size={20} />, show: full && settings, library: true, keywords: ['نامه', 'ارجاع'] },
                { label: 'پزشکان همکار', hint: 'پزشکانی که برایشان نامه می‌نویسید؛ در «به:» نامه انتخاب می‌شوند', route: 'colleagues.index', match: 'colleagues.*', icon: <Team size={20} />, show: full && can('clinical.draft'), library: true, keywords: ['نامه', 'ارجاع', 'گیرنده', 'پزشک', 'همکار'] },
                { label: 'نوبت‌های عمومی و سقف', hint: 'مدت، هزینه و سقف هر نوع نوبت', route: 'settings.types', match: 'settings.types*', icon: <Tags size={20} />, show: full && settings, library: true, keywords: ['نوع نوبت', 'سقف', 'مدت'] },
                { label: 'لابراتوارهای همکار', hint: 'لابراتوارهای روکش و پروتز و فهرست قیمت هرکدام', route: 'settings.dental_labs', match: 'settings.dental_labs*', icon: <Tooth size={20} />, show: full && settings, library: true, keywords: ['لابراتوار', 'لب', 'پروتز'] },
            ],
        },
        {
            label: 'پزشکان و همکاران مطب',
            items: [
                { label: 'همکاران مطب و دسترسی‌ها', hint: 'افراد، نقش‌ها و آنچه هر کس می‌تواند', route: 'settings.staff', match: 'settings.staff*', icon: <Team size={20} />, show: can('staff.manage'), keywords: ['کارمند', 'منشی', 'نقش', 'دسترسی', 'رمز'] },
                { label: 'پزشکان', hint: 'تخصص، نوبت‌های هر پزشک، ساعت حضور و مرخصی', route: 'settings.doctors', match: 'settings.doctors*', icon: <Stethoscope size={20} />, show: full && settings, keywords: ['دکتر', 'تخصص', 'مرخصی', 'حضور'] },
                { label: 'ترجیحات بالینی من', hint: 'مقدارهای همیشگی شما در کارهای درمانی و الگوهای جلسه', route: 'clinical_preferences.mine', match: 'clinical_preferences.mine*', icon: <Settings2 size={20} />, show: full && can('clinical.draft') && !!auth?.clinic?.isClinician },
                { label: 'حضور و غیاب', hint: 'دستگاه اثر انگشت ZKTeco، فینتو یا ثبت از خود برنامه روی اینترنت مطب', route: 'settings.attendance', match: 'settings.attendance*', icon: <Clock size={20} />, show: full && can('staff.manage'), keywords: ['ورود و خروج', 'اثر انگشت', 'ساعت‌زنی', 'تأخیر', 'غیبت', 'اضافه‌کار', 'فینتو', 'ZKTeco', 'کارت‌زنی'] },
                { label: 'ساعت کاری و تعطیلی', hint: 'شیفت‌ها، یونیت‌ها و روزهای بسته', route: 'settings.schedule', match: 'settings.schedule*', icon: <Clock size={20} />, show: full && settings, keywords: ['شیفت', 'یونیت', 'تعطیل'] },
            ],
        },
        {
            label: 'مالی',
            items: [
                { label: 'قوانین مطب', hint: 'لغو، بیعانه، پرداخت و موارد خاص', route: 'settings.policies', match: 'settings.policies*', icon: <ShieldCheck size={20} />, show: full && settings, keywords: ['لغو', 'بیعانه', 'جریمه', 'پرداخت'] },
                { label: 'بیمه‌ها', hint: 'بیمه‌های طرف قرارداد برای «صورت‌حساب بیمه»', route: 'settings.insurers', match: 'settings.insurers*', icon: <ShieldCheck size={20} />, show: full && settings, keywords: ['پوشش', 'تعرفه', 'طلب از بیمه'] },
                // Doctors' fees moved beside the other money settings so «دستمزد» is found where money is set (decisions/0241).
                { label: 'نرخ‌های حقوق', hint: 'حق اولاد، سهم بیمه، ضریب اضافه‌کار و پله‌های مالیات برای فیش حقوق همکاران', route: 'settings.payroll', match: 'settings.payroll*', icon: <Cash size={20} />, show: full && can('payments.adjust'), keywords: ['حقوق', 'فیش', 'بیمه', 'مالیات', 'حق اولاد', 'اضافه‌کار', 'دستمزد'] },
                { label: 'کارکرد و دستمزد پزشکان', hint: 'قانون دستمزد هر پزشک، درصد یا به ازای هر بیمار، و تسویه‌ها', route: 'earnings.index', match: 'earnings.index', icon: <Cash size={20} />, show: full && can('payments.adjust'), keywords: ['دستمزد', 'درصد', 'به ازای هر بیمار', 'حقوق', 'تسویه', 'سهم پزشک'] },
            ],
        },
        {
            label: 'بیمار و ارتباط',
            items: [
                { label: 'سابقه پزشکی', hint: 'پرسش‌های سابقه و هشدارها', route: 'settings.medical', match: 'settings.medical*', icon: <Heartbeat size={20} />, show: settings, keywords: ['هشدار', 'آلرژی', 'بیماری'] },
                { label: 'باشگاه بیماران', hint: 'امتیاز برای حضور و قسط به‌موقع، معرفی و نظرسنجی؛ سطح‌ها و جایزه‌ها', route: 'settings.club', match: 'settings.club*', icon: <Gift size={20} />, show: full && settings, keywords: ['امتیاز', 'جایزه', 'وفاداری', 'سطح', 'باشگاه مشتریان', 'تخفیف'] },
                { label: 'داروهای نسخه', hint: 'داروهایی که پزشکان تجویز می‌کنند، با دوز و مقدار همیشگی', route: 'settings.drugs', match: 'settings.drugs*', icon: <FileText size={20} />, show: full && settings, keywords: ['دارو', 'نسخه', 'تجویز', 'آنتی‌بیوتیک', 'مسکن'] },
                { label: 'فرم‌های مطب', hint: 'فرم‌ها و رضایت‌نامه‌های خود مطب؛ با لینک یا روی تبلت مطب پر و امضا می‌شوند', route: 'settings.forms', match: 'settings.forms*', icon: <FileText size={20} />, show: settings, keywords: ['فرم', 'پرسش‌نامه', 'رضایت', 'امضا', 'تبلت', 'فرم‌ساز'] },
                { label: 'انواع مدرک', hint: 'نوع‌های مدارک بیمار، گروه‌ها و نوع‌های خود مطب', route: 'settings.document_kinds', match: 'settings.document_kinds*', icon: <FileText size={20} />, show: settings, keywords: ['مدارک', 'عکس', 'رادیوگرافی'] },
                // Every reminder and automatic task in one place (decisions/0300, owner's go 2026-11-09); the pages below
                // keep the texts and details and link back here.
                // The follow-up settings in two items (decisions/0320, owner's go 2026-11-13): each holds a pair of screens
                // with tabs between them (Components/SettingsTabs); someone who may open only the second of a pair keeps
                // its own item.
                { label: 'یادآورها و پیگیری‌ها', hint: 'وقتی… برای…: همهٔ کارهای خودکار و پیام‌ها، و قانون‌های پیگیری که مطب خودش می‌سازد', route: 'settings.reminders', match: ['settings.reminders*', 'automation.*'], icon: <Bell size={20} />, show: full && settings, primary: true, keywords: ['یادآوری', 'پیگیری', 'اعلان', 'کار خودکار', 'تسک', 'متقاضی', 'گم‌شده', 'نظرسنجی', 'اتوماسیون', 'قانون'] },
                { label: 'قانون‌های پیگیری خودکار', hint: 'وقتی… اگر… آن‌وقت…: قانون‌هایی که مطب خودش برای تماس‌ها و پیگیری‌ها می‌سازد', route: 'automation.index', match: 'automation.*', icon: <Workflow size={20} />, show: full && !settings && can('processes.manage'), keywords: ['اتوماسیون', 'پیگیری', 'قانون'] },
                { label: 'متقاضیان', hint: 'منبع‌ها، هزینهٔ تبلیغ، متن‌های آماده و دلیل‌های انصراف و تعویق', route: 'settings.lead_setup', match: ['settings.lead_setup*', 'settings.lead_reasons*'], icon: <Tags size={20} />, show: full && settings, keywords: ['دیوار', 'تبلیغ', 'پیامک', 'منبع', 'کمپین', 'انصراف', 'تعویق', 'مشاوره', 'دلیل'] },
                { label: 'اعلان‌ها', hint: 'هر رویداد به چه کسی و با چه متنی خبر داده شود', route: 'settings.notifications', match: 'settings.notifications*', icon: <Bell size={20} />, show: settings, keywords: ['یادآوری', 'پیامک', 'رویداد'] },
                { label: 'پیام‌رسانی و کیف پول', hint: 'پیامک، بله و شارژ کیف پول', route: 'settings.messaging', match: 'settings.messaging*', icon: <Message size={20} />, show: settings, keywords: ['پیامک', 'بله', 'شارژ', 'کیف پول'] },
                { label: 'تنظیمات اپلیکیشن بیمار', hint: 'آنچه بیماران در اپلیکیشن می‌بینند', route: 'settings.app', match: 'settings.app*', icon: <Smartphone size={20} />, show: managesApp, keywords: ['اپلیکیشن', 'اپلیکیشن'] },
                { label: 'بسته‌های اپلیکیشن بیمار', hint: 'ظرفیت اپلیکیشن از لابراتوار', route: 'app.packages', match: 'app.packages*', icon: <Package size={20} />, show: managesApp && !coreBilling },
                { label: 'امکانات', hint: 'بخش‌هایی که مطب روشن کرده', route: 'settings.modules', match: 'settings.modules*', icon: <Puzzle size={20} />, show: settings },
                { label: 'بسته‌ها', hint: 'فضا، پیامک و بسته‌های دیگر', route: 'settings.packages', match: 'settings.packages*', icon: <Receipt size={20} />, show: settings, keywords: ['اشتراک', 'خرید'] },
            ],
        },
        {
            label: 'اتصال‌ها و اطلاعات',
            items: [
                { label: 'مشخصات مطب', hint: 'نام، نشانی و تلفن', route: 'settings.clinic', match: 'settings.clinic*', icon: <Building2 size={20} />, show: settings, keywords: ['نشانی', 'نام مطب'] },
                { label: 'ظاهر و سربرگ', hint: 'لوگو، مهر پزشکان و چیدمان چاپ نامه‌ها و برگه‌ها', route: 'settings.appearance', match: 'settings.appearance*', icon: <Palette size={20} />, show: settings, keywords: ['لوگو', 'سربرگ', 'چاپ', 'مهر', 'امضا', 'نامه', 'A5', 'رنگ'] },
                { label: 'اتصال به ارتو', hint: 'نوبت و متقاضی از Ortho.ir', route: 'settings.ortho_ir', match: 'settings.ortho_ir*', icon: <Plug size={20} />, show: !!modules?.ortho_ir && settings, keywords: ['ortho.ir', 'متقاضی'] },
                { label: 'تلفن مطب', hint: 'تلفنچی: تماس با یک لمس از پرونده و متقاضی', route: 'settings.telephony', match: 'settings.telephony*', icon: <Phone size={20} />, show: full && settings, keywords: ['تلفنچی', 'تماس'] },
                { label: 'دستگاه‌های مطب', hint: 'پل مطب روی رایانهٔ پذیرش: کارت‌خوان و پوشهٔ اسکنر', route: 'settings.devices', match: 'settings.devices*', icon: <DeviceDesktop size={20} />, show: full && settings, keywords: ['کارت‌خوان', 'اسکنر', 'پل مطب'] },
                { label: 'لبخند ارتو', hint: 'فهرست شدن مطب و ابزارک سایت', route: 'settings.smile', match: 'settings.smile*', icon: <Mood size={20} />, show: settings, keywords: ['ابزارک', 'سایت'] },
                { label: 'آوردن بیماران از نرم‌افزار قبلی', hint: 'ورود بیماران از اکسل', route: 'settings.import', match: 'settings.import*', icon: <Upload size={20} />, show: settings, keywords: ['اکسل', 'excel', 'csv', 'ورود'] },
                { label: 'پشتیبان‌گیری', hint: 'نسخهٔ رمزشدهٔ هر شب در فضای ارتو و جاهای دیگر', route: 'settings.backup', match: 'settings.backup*', icon: <Database size={20} />, show: settings, keywords: ['بکاپ', 'backup', 'پشتیبان', 'S3', 'SFTP'] },
                { label: 'دریافت همهٔ اطلاعات مطب', hint: 'همهٔ اطلاعات مطب در یک فایل', route: 'settings.export', match: 'settings.export*', icon: <FileCheck size={20} />, show: settings, keywords: ['پشتیبان', 'zip', 'خروجی'] },
                // Desktop edition (decisions/0358): only where there is a clinic server or its mirror.
                { label: 'نسخهٔ ابری', hint: 'همگام‌سازی با نسخهٔ ابری', route: 'settings.cloud', match: 'settings.cloud*', icon: <Globe size={20} />, show: settings && (desktop || deployment?.mode === 'mirror'), keywords: ['ابر', 'همگام‌سازی', 'آینه'] },
                { label: 'سرور مطب', hint: 'وصل کردن رایانه‌های دیگر مطب', route: 'settings.server', match: 'settings.server*', icon: <DeviceDesktop size={20} />, show: desktop && settings, keywords: ['شبکه', 'رایانه'] },
                { label: 'پشتیبان‌گیری روی این رایانه', hint: 'پشتیبان شبانه روی دیسک دوم یا فلش', route: 'settings.desktop_backup', match: 'settings.desktop_backup*', icon: <FileCheck size={20} />, show: desktop && settings, keywords: ['پشتیبان', 'بکاپ', 'فلش'] },
            ],
        },
    ];
    // The plugins' screens, last and already filtered by the server for this person (decisions/0354).
    groups.push({ label: 'افزونه‌ها', items: (plugins?.settings ?? []).map((i) => ({ label: i.label, hint: i.hint, route: i.route, match: i.match, icon: pluginIcon(i.icon, 20), keywords: i.keywords, show: true })) });
    return groups.map((g) => ({ label: g.label, items: g.items.filter((i) => i.show) })).filter((g) => g.items.length > 0);
}

/**
 * One searchable form of a text: Persian digits to Latin, Arabic ي/ك to Persian ی/ک, the zero-width
 * joiner dropped and lower-cased, so «رضایت نامه» finds «رضایت‌نامه» and «Excel» finds «excel».
 */
export const searchKey = (s: string): string => toLatinDigits(s).toLowerCase().replace(/[يئ]/g, 'ی').replace(/ك/g, 'ک').replace(/[‌\s]+/g, ' ').trim();

/**
 * The items whose label, hint or keywords contain the query, in menu order and never more than `limit`.
 * The query is split on spaces and every word must match (in any field), so «دستمزد پزشک» still finds
 * the earnings page. An empty query gives no items: callers show the full menu then.
 */
export function searchSettings(groups: SettingsGroup[], query: string, limit = 8): SettingsItem[] {
    const words = searchKey(query).split(' ').filter(Boolean);
    if (words.length === 0) return [];
    const hits: SettingsItem[] = [];
    for (const g of groups) {
        for (const i of g.items) {
            const text = searchKey([i.label, i.hint, ...(i.keywords ?? [])].join(' '));
            if (words.every((w) => text.includes(w))) hits.push(i);
            if (hits.length >= limit) return hits;
        }
    }
    return hits;
}
