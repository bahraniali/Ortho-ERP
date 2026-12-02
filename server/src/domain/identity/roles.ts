/**
 * Staff roles and the permissions each starts with. Checked on the server for every route; the
 * client only uses the list to hide what would be refused anyway. These lists are defaults: each
 * clinic may change a role's list and give any person more or less (permissions.ts, decisions/0045).
 * Who may bypass a rule (capacity, clinical or document prerequisites, payment) is a clinic policy
 * ('override.roles'), not a fixed permission.
 */
export const PERMISSIONS = [
    'patients.view',
    'patients.manage',
    'treatments.manage',
    'stages.work',
    'clinical.draft',
    'clinical.sign',
    'appointments.view',
    'appointments.manage',
    'visits.seat',
    'tasks.view',
    'tasks.manage',
    'tasks.oversee',
    'doctors.performance',
    'app.messages',
    'offers.manage',
    'payments.record',
    'payments.review',
    'payments.adjust',
    'inventory.use',
    'inventory.manage',
    'labwork.manage',
    'labwork.pay',
    'services.manage',
    'processes.manage',
    'settings.manage',
    'staff.manage',
    'audit.view',
    'reports.view',
    'data.export',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** What each permission lets a person do, in the words of the permission editor, grouped as it shows them. */
export const PERMISSION_GROUPS: Array<{ label: string; permissions: Array<{ key: Permission; label: string }> }> = [
    {
        label: 'بیماران',
        permissions: [
            { key: 'patients.view', label: 'دیدن بیماران و پرونده‌ها' },
            { key: 'patients.manage', label: 'ثبت و ویرایش بیمار، مدرک و متقاضی' },
        ],
    },
    {
        label: 'درمان',
        permissions: [
            { key: 'treatments.manage', label: 'شروع و توقف درمان' },
            { key: 'stages.work', label: 'انجام مرحله‌های درمان و ثبت ویزیت' },
            { key: 'clinical.draft', label: 'نوشتن کارهای درمانی جلسهٔ بالینی' },
            { key: 'clinical.sign', label: 'امضا و اصلاحیهٔ جلسهٔ بالینی' },
        ],
    },
    {
        label: 'نوبت و کار روزانه',
        permissions: [
            { key: 'appointments.view', label: 'دیدن تقویم و نوبت‌ها' },
            { key: 'appointments.manage', label: 'گرفتن، جابه‌جایی و لغو نوبت' },
            { key: 'visits.seat', label: 'نشاندن بیمار روی یونیت و صدا زدن پزشک' },
            { key: 'tasks.view', label: 'دیدن و انجام تسک‌ها' },
            { key: 'tasks.manage', label: 'نوشتن تسک برای دیگران' },
            // Seeing everyone's load and moving their tasks is the manager's by default: only the owner
            // role starts with it; a clinic gives it to a head nurse or office manager (decisions/0154).
            { key: 'tasks.oversee', label: 'دیدن حجم کار همه و جابه‌جایی کارها' },
            // Work counted, never money: the desk plans the doctors' days by it (owner's plan 2026-11-02, decisions/0219).
            { key: 'doctors.performance', label: 'دیدن کارکرد پزشکان (بدون مبالغ)' },
        ],
    },
    {
        label: 'اپلیکیشن بیمار',
        permissions: [{ key: 'app.messages', label: 'پیام‌ها، اورژانس‌ها و عکس‌های بیماران در اپلیکیشن' }],
    },
    {
        label: 'مالی',
        permissions: [
            { key: 'offers.manage', label: 'پیشنهاد درمان: سطح قیمت، خدمات جانبی و تخفیف تا سقف نقش' },
            { key: 'payments.record', label: 'ثبت پرداخت و قرارداد اقساط' },
            { key: 'payments.review', label: 'تأیید یا رد واریزهای کارت‌به‌کارت' },
            { key: 'payments.adjust', label: 'تخفیف، بخشودگی، بازگشت وجه و برگرداندن این ردیف در دفتر بیمار' },
        ],
    },
    {
        // «کار لابراتوار» (decisions/0203): the dental labs' work; paying a lab is money out, so apart.
        label: 'لابراتوار',
        permissions: [
            { key: 'labwork.manage', label: 'ثبت، ارسال، دریافت و تحویل کار لابراتوار' },
            { key: 'labwork.pay', label: 'حساب لابراتوارها و پرداخت به آن‌ها' },
        ],
    },
    {
        label: 'انبار',
        permissions: [
            { key: 'inventory.use', label: 'دیدن موجودی و ثبت مصرف' },
            { key: 'inventory.manage', label: 'کالاها، خرید، انبارگردانی و تأمین‌کننده‌ها' },
        ],
    },
    {
        label: 'مدیریت مطب',
        permissions: [
            { key: 'services.manage', label: 'خدمات درمانی' },
            { key: 'processes.manage', label: 'فرایندهای درمان' },
            { key: 'settings.manage', label: 'تنظیمات مطب، امکانات و کیف پول' },
            { key: 'staff.manage', label: 'همکاران مطب و دسترسی‌ها' },
            { key: 'audit.view', label: 'دیدن گزارش رویدادها' },
            { key: 'reports.view', label: 'دیدن عملکرد مطب و پیش‌بینی‌های مطب' },
            // A file leaves the clinic's control once downloaded, so exporting is its own permission, apart from seeing
            // the list (owner's go 2026-11-15, decisions/0341); each list still needs its own permission too.
            { key: 'data.export', label: 'خروجی اکسل از فهرست‌هایی که می‌بیند' },
        ],
    },
];

export const ROLES = {
    owner: { label: 'مدیر مطب', permissions: [...PERMISSIONS] },
    // app.messages: those who answer patients; finance does not read their chat by default (decisions/0046).
    // visits.seat: whoever walks the patient to a unit; finance does not (decisions/0050).
    // clinical.draft: the doctor and the assistant at the chair write the session; reception does not (decisions/0057).
    // clinical.sign: the signature is the doctor's; it moves the treatment on (decisions/0061).
    // inventory.use: whoever works at the chair or the desk sees stock and records a use; buying, counting
    // and the catalogue are the manager's and finance's (decided by the development team under the owner's go
    // 2026-10-31; to review, decisions/0093).
    // offers.manage: whoever talks price with the patient makes the offer: the doctor, the desk and
    // finance; how much discount each may give is the clinic's `pricing.discount_caps` (decisions/0132).
    clinician: { label: 'پزشک', permissions: ['patients.view', 'patients.manage', 'treatments.manage', 'offers.manage', 'stages.work', 'clinical.draft', 'clinical.sign', 'appointments.view', 'appointments.manage', 'visits.seat', 'tasks.view', 'tasks.manage', 'app.messages', 'inventory.use', 'labwork.manage'] },
    // No treatments.manage by default: starting or stopping a treatment is the clinician's call (owner's decision 2026-10-30).
    // doctors.performance: reception and finance see every doctor's work; a doctor sees their own without it
    // (owner's plan 2026-11-02, decisions/0219).
    reception: { label: 'پذیرش', permissions: ['patients.view', 'patients.manage', 'stages.work', 'appointments.view', 'appointments.manage', 'visits.seat', 'tasks.view', 'tasks.manage', 'app.messages', 'offers.manage', 'payments.record', 'inventory.use', 'labwork.manage', 'doctors.performance'] },
    assistant: { label: 'دستیار', permissions: ['patients.view', 'stages.work', 'clinical.draft', 'appointments.view', 'visits.seat', 'tasks.view', 'app.messages', 'inventory.use', 'labwork.manage'] },
    // payments.adjust: changing what a patient owes by hand is finance's, not the desk's (decisions/0073).
    // labwork.manage: the chair and the desk send and receive lab work; labwork.pay: finance pays the labs
    // (decided by the development team under the owner's go 2026-11-01; to review, decisions/0203).
    // reports.view: the practice's numbers are the manager's and finance's; a doctor gets them by a
    // clinic's choice (decided by the development team under the owner's go 2026-10-31; to review, decisions/0113).
    // data.export: the owner (every permission) and finance start with the «خروجی اکسل» button; the desk and the chair
    // get it by the clinic's choice (decided by the development team under the owner's go 2026-11-15; to review, decisions/0341).
    finance: { label: 'مالی', permissions: ['patients.view', 'appointments.view', 'tasks.view', 'offers.manage', 'payments.record', 'payments.review', 'payments.adjust', 'inventory.use', 'inventory.manage', 'labwork.pay', 'reports.view', 'doctors.performance', 'data.export'] },
    // Ortho's support for a few hours (decisions/0123): sees what the clinic sees to find a problem,
    // changes nothing; fixed, so no clinic widens it by accident. Given only through «دسترسی موقت
    // پشتیبانی», never in the staff form (decided by the development team under the owner's go 2026-10-31; to review).
    support: { label: 'پشتیبانی ارتو (موقت)', permissions: ['patients.view', 'appointments.view', 'tasks.view', 'inventory.use', 'audit.view', 'reports.view'] },
} as const satisfies Record<string, { label: string; permissions: readonly Permission[] }>;

export type Role = keyof typeof ROLES;

/**
 * The roles whose providers are doctors (decisions/0312, owner's go 2026-11-11): a provider of another role (an
 * assistant who photographs or scales) takes appointments and earns, but never acts or appears as a doctor.
 */
export const DOCTOR_ROLES: readonly Role[] = ['clinician', 'owner'];
export const ROLE_KEYS = Object.keys(ROLES) as Role[];
export const isRole = (v: unknown): v is Role => typeof v === 'string' && v in ROLES;
/** The roles a manager gives in the staff form and names in rules: every one but the temporary support. */
export const STAFF_ROLE_KEYS = ROLE_KEYS.filter((r) => r !== 'support');
/** Roles whose permissions a clinic cannot change. */
export const FIXED_ROLES: readonly Role[] = ['owner', 'support'];

export const isPermission = (v: unknown): v is Permission => typeof v === 'string' && (PERMISSIONS as readonly string[]).includes(v);

/** A starter role's default permissions (none for an unknown role). */
export function permissionsOf(role: string): Set<Permission> {
    return new Set(isRole(role) ? ROLES[role].permissions : []);
}
