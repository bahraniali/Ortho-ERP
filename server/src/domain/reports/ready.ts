/**
 * The ready reports of «گزارش‌ها» (decisions/0345, owner's ask 2026-11-15: a reporting system for every role),
 * by audience: each a named definition (definition.ts) over a dataset, and the existing report pages the
 * catalogue links to instead of computing their figures again («عملکرد مطب»، «از متقاضی تا درمان»، «گزارش
 * مشاوره‌ها»، «کار همکاران»، «پیش‌بینی‌ها»، «کارکرد من»، «کارکرد پزشکان»، «سود هر درمان»، «حقوق و دستمزد»،
 * «پیگیری بیماران»).
 *
 * Rules it guarantees: every definition here passes checkDefinition (test/reports.test.ts); a report's
 * `needs` are on top of its dataset's own permission, never instead of it; a «من» report (`own`) is shown only
 * to someone who takes patients (a provider) and always reads their own rows.
 * Never: hold a figure; a key is never reused for another report (pins and links hold it).
 */
import type { Permission } from '../identity/roles.js';
import type { ReportDefinition } from './definition.js';

/** Who a group of reports is for, in the catalogue's order. Only a heading: permissions decide who sees what. */
export const AUDIENCES = {
    manager: 'مدیریت مطب',
    doctor: 'پزشک',
    reception: 'پذیرش',
    finance: 'مالی و حسابداری',
    marketing: 'جذب بیمار',
} as const;
export type Audience = keyof typeof AUDIENCES;

/** A ready report. */
export interface ReadyReport {
    key: string;
    audience: Audience;
    title: string;
    description: string;
    definition: ReportDefinition;
    /** Permissions the report needs besides its dataset's (all of them). */
    needs?: readonly Permission[];
    /** The dataset's staff filter set to the viewer: «من» reports, for providers only. */
    own?: string;
    /** Shown only where the practice works in more than one branch of dentistry. */
    multiBranch?: boolean;
}

/** An existing report page the catalogue links to. */
export interface LinkedReport {
    key: string;
    audience: Audience;
    title: string;
    description: string;
    route: string;
    params?: Record<string, string>;
    /** Any one of these opens it (the route's own permission); empty: everyone with the full clinic. */
    needs: readonly Permission[];
    /** Only for someone who takes patients (`earnings.mine`). */
    provider?: boolean;
}

const count = { fn: 'count' } as const;
const sum = (column: string) => ({ fn: 'sum', column }) as const;

/** The ready reports, in the catalogue's order within each audience. */
export const READY_REPORTS: readonly ReadyReport[] = [
    {
        key: 'income_by_month',
        audience: 'manager',
        title: 'درآمد ماه به ماه',
        description: 'پرداخت‌های انجام‌شدهٔ بیماران در ۱۲ ماه گذشته، به تفکیک ماه.',
        needs: ['reports.view'],
        definition: { dataset: 'payments', filters: { status: 'paid' }, period: { filter: 'period', preset: 'last_12_months' }, group_by: ['day:month'], measures: [sum('amount'), count], chart: 'line' },
    },
    {
        key: 'income_by_method',
        audience: 'manager',
        title: 'درآمد به تفکیک روش پرداخت',
        description: 'پرداخت‌های انجام‌شدهٔ این ماه: نقد، کارت، کارت‌به‌کارت، درگاه، چک و …',
        needs: ['reports.view'],
        definition: { dataset: 'payments', filters: { status: 'paid' }, period: { filter: 'period', preset: 'this_month' }, group_by: ['method'], measures: [sum('amount'), count], chart: 'bar' },
    },
    {
        key: 'doctor_performance',
        audience: 'manager',
        title: 'عملکرد هر پزشک',
        description: 'ویزیت‌های انجام‌شده، درمان‌های شروع‌شده و دریافتی کار هر پزشک در این ماه.',
        definition: { dataset: 'doctors', filters: {}, period: { filter: 'period', preset: 'this_month' }, group_by: ['doctor'], measures: [sum('visits'), sum('started'), sum('collected')], chart: 'bar' },
    },
    {
        key: 'plan_acceptance',
        audience: 'manager',
        title: 'پذیرش طرح درمان',
        description: 'طرح‌های درمانی که در ۹۰ روز گذشته ارائه شد و نتیجهٔ هر کدام.',
        definition: { dataset: 'proposals', filters: {}, period: { filter: 'period', preset: 'last_90_days' }, group_by: ['status'], measures: [count, sum('amount')], chart: 'bar' },
    },
    {
        key: 'treatments_by_month',
        audience: 'manager',
        title: 'درمان‌های تازه ماه به ماه',
        description: 'درمان‌هایی که در ۱۲ ماه گذشته شروع شد (بدون مشاوره)، ماه به ماه.',
        needs: ['reports.view'],
        definition: { dataset: 'care', filters: {}, period: { filter: 'started', preset: 'last_12_months' }, group_by: ['started_at:month'], measures: [count], chart: 'line' },
    },
    {
        key: 'branches',
        audience: 'manager',
        title: 'مقایسهٔ بخش‌های درمانی',
        description: 'درمان‌های شروع‌شده در ۱۲ ماه گذشته به تفکیک بخش درمانی (ارتودنسی، ترمیمی، …).',
        needs: ['reports.view'],
        multiBranch: true,
        definition: { dataset: 'care', filters: {}, period: { filter: 'started', preset: 'last_12_months' }, group_by: ['branch'], measures: [count], chart: 'bar' },
    },
    {
        key: 'my_patients',
        audience: 'doctor',
        title: 'بیماران در حال درمان من',
        description: 'درمان‌های جاری شما، به تفکیک نوع درمان.',
        own: 'doctor',
        definition: { dataset: 'care', filters: { status: 'active' }, period: null, group_by: ['service'], measures: [count], chart: 'bar' },
    },
    {
        key: 'my_visits',
        audience: 'doctor',
        title: 'ویزیت‌های من هفته به هفته',
        description: 'ویزیت‌های انجام‌شدهٔ شما در ۱۲ هفتهٔ گذشته.',
        own: 'clinician',
        definition: { dataset: 'appointments', filters: { status: 'completed' }, period: { filter: 'period', preset: 'last_12_weeks' }, group_by: ['day:week'], measures: [count], chart: 'line' },
    },
    {
        key: 'my_behind',
        audience: 'doctor',
        title: 'بیماران عقب‌افتادهٔ من',
        description: 'بیماران در حال درمان شما که نوبتی ندارند و از فاصلهٔ مجاز درمان گذشته‌اند.',
        own: 'doctor',
        definition: { dataset: 'follow_up', filters: {}, period: null, group_by: [], measures: [count], chart: 'none' },
    },
    {
        key: 'appointments_ahead',
        audience: 'reception',
        title: 'نوبت‌های امروز و فردا',
        description: 'نوبت‌های امروز و فردا به تفکیک روز و پزشک، با فهرست بیماران.',
        definition: { dataset: 'appointments', filters: {}, period: { filter: 'period', preset: 'today_tomorrow' }, group_by: ['day', 'clinician'], measures: [count], chart: 'none' },
    },
    {
        key: 'missed_by_week',
        audience: 'reception',
        title: 'عدم حضور و لغو هفته به هفته',
        description: 'نوبت‌هایی که بیمار نیامد یا لغو شد، در ۱۲ هفتهٔ گذشته.',
        definition: { dataset: 'appointments', filters: { missed: '1' }, period: { filter: 'period', preset: 'last_12_weeks' }, group_by: ['day:week', 'status'], measures: [count], chart: 'bar' },
    },
    {
        key: 'to_call',
        audience: 'reception',
        title: 'بیمارانی که باید تماس گرفت',
        description: 'بیماران در حال درمان بدون نوبت، عقب‌افتاده یا گم‌شده، با شمارهٔ تماس.',
        definition: { dataset: 'follow_up', filters: {}, period: null, group_by: ['kind'], measures: [count], chart: 'bar' },
    },
    {
        key: 'leads_due',
        audience: 'reception',
        title: 'متقاضیان منتظر تماس',
        description: 'متقاضیانی که روز پیگیری‌شان رسیده، به تفکیک مسئول پیگیری.',
        definition: { dataset: 'leads', filters: { due: '1' }, period: null, group_by: ['assigned'], measures: [count], chart: 'none' },
    },
    {
        key: 'payments_by_method',
        audience: 'finance',
        title: 'دریافتی‌ها به تفکیک روش',
        description: 'پرداخت‌های انجام‌شدهٔ این ماه به تفکیک روش؛ بازه را می‌توانید عوض کنید.',
        definition: { dataset: 'payments', filters: { status: 'paid' }, period: { filter: 'period', preset: 'this_month' }, group_by: ['method'], measures: [count, sum('amount')], chart: 'bar' },
    },
    {
        key: 'payments_by_month',
        audience: 'finance',
        title: 'دریافتی‌ها ماه به ماه و روش',
        description: 'پرداخت‌های انجام‌شدهٔ ۱۲ ماه گذشته به تفکیک ماه و روش پرداخت.',
        definition: { dataset: 'payments', filters: { status: 'paid' }, period: { filter: 'period', preset: 'last_12_months' }, group_by: ['day:month', 'method'], measures: [sum('amount'), count], chart: 'bar' },
    },
    {
        key: 'debts',
        audience: 'finance',
        title: 'بدهی بیماران',
        description: 'بیمارانی که مانده حسابشان بدهکار است و جمع طلب مطب.',
        needs: ['payments.record'],
        definition: { dataset: 'patients', filters: { filter: 'debt' }, period: null, group_by: [], measures: [count, sum('balance')], chart: 'none' },
    },
    {
        key: 'doctor_earnings',
        audience: 'finance',
        title: 'کارکرد و سهم پزشکان',
        description: 'دریافتی کار هر پزشک و سهم او به روش محاسبهٔ خودش در این ماه؛ تسویه در «کارکرد پزشکان».',
        definition: { dataset: 'doctors', filters: {}, period: { filter: 'period', preset: 'this_month' }, group_by: ['doctor'], measures: [sum('collected'), sum('earning')], chart: 'bar' },
    },
    {
        key: 'patients_by_source',
        audience: 'marketing',
        title: 'بیماران به تفکیک منبع',
        description: 'متقاضیانی که در ۱۲ ماه گذشته ثبت شدند و درمانشان شروع شد، به تفکیک منبع آشنایی.',
        needs: ['reports.view'],
        definition: { dataset: 'leads', filters: { status: 'won' }, period: { filter: 'created', preset: 'last_12_months' }, group_by: ['source'], measures: [count], chart: 'bar' },
    },
    {
        key: 'returning_patients',
        audience: 'marketing',
        title: 'بیماران بازگشته',
        description: 'درمان‌های تازهٔ ۱۲ ماه گذشته، جدا برای بیمار تازه و بیماری که پیش‌تر درمان داشته.',
        needs: ['reports.view'],
        definition: { dataset: 'care', filters: {}, period: { filter: 'started', preset: 'last_12_months' }, group_by: ['started_at:month', 'returning'], measures: [count], chart: 'bar' },
    },
];

/** The existing report pages, where the catalogue sends people instead of computing their figures again. */
export const LINKED_REPORTS: readonly LinkedReport[] = [
    { key: 'kpis', audience: 'manager', title: 'عملکرد مطب', description: 'پنج عدد اصلی مطب کنار دورهٔ قبل، و به تفکیک پزشک.', route: 'kpis', needs: ['reports.view'] },
    { key: 'funnel', audience: 'marketing', title: 'از متقاضی تا درمان', description: 'هر منبع و کمپین چند متقاضی آورد، چند نفر درمان شروع کردند و به چه هزینه‌ای.', route: 'kpis', needs: ['reports.view'] },
    { key: 'consultations', audience: 'manager', title: 'گزارش مشاوره‌ها', description: 'مشاوره‌ها و نتیجهٔ هر کدام.', route: 'reports.consultations', needs: ['reports.view'] },
    { key: 'staff', audience: 'manager', title: 'کار همکاران', description: 'تماس‌ها، نوبت‌ها و پیگیری‌های دیرشدهٔ هر نفر.', route: 'reports.staff', needs: ['tasks.oversee'] },
    { key: 'my_earnings', audience: 'doctor', title: 'کارکرد من', description: 'کارکرد، سهم و تسویه‌های شما.', route: 'earnings.mine', needs: [], provider: true },
    { key: 'follow_up', audience: 'reception', title: 'پیگیری بیماران', description: 'فهرست کامل با یادآوری و ثبت تماس.', route: 'follow_up', needs: ['appointments.manage'] },
    { key: 'earnings', audience: 'finance', title: 'کارکرد پزشکان و تسویه', description: 'روش محاسبهٔ سهم، کارکرد و تسویهٔ هر پزشک.', route: 'earnings.index', needs: ['payments.adjust'] },
    { key: 'treatment_profit', audience: 'finance', title: 'سود هر درمان', description: 'صورت‌حساب، دریافتی، هزینهٔ مواد و لابراتوار و حاشیهٔ سود هر درمان.', route: 'earnings.treatments', needs: ['payments.adjust'] },
    { key: 'payroll', audience: 'finance', title: 'حقوق و دستمزد', description: 'فیش‌های حقوق ماهانهٔ همکاران.', route: 'payroll.index', needs: ['payments.adjust'] },
];
