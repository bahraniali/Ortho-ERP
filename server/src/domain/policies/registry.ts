/**
 * Every rule a clinic may set differently. Each has a typed value, a system default and the
 * scopes that may override it. Resolution: appointment type, then service, then clinic, then the
 * default here. Adding a policy means adding an entry; screens list them from this registry.
 */
import { z } from '../../lib/validate.js';
import { ROLE_KEYS, ROLES, type Role } from '../identity/roles.js';
import { BASE_KIND_LABELS } from '../patients/documentCatalogue.js';
import type { Branch } from '../services/branches.js';

/** Where a policy value may be set: the clinic, a service or an appointment type. */
export type PolicyScope = 'clinic' | 'service' | 'appointment_type';

/** The visit changes a patient can be told about (notices.events). */
export const NOTICE_KINDS = ['booked', 'payment_due', 'payment_received', 'moved', 'cancelled', 'expired', 'waitlist_offer'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
const NOTICE_LABELS: Record<NoticeKind, string> = {
    booked: 'ثبت نوبت',
    payment_due: 'رزرو در انتظار پرداخت',
    payment_received: 'دریافت پرداخت و قطعی شدن',
    moved: 'جابه‌جایی توسط مطب',
    cancelled: 'لغو توسط مطب',
    expired: 'آزاد شدن نوبت پرداخت‌نشده',
    waitlist_offer: 'پیشنهاد نوبت خالی از فهرست انتظار',
};

const roles = z.array(z.enum(ROLE_KEYS as [Role, ...Role[]])).max(ROLE_KEYS.length);
const hours = (max: number) => z.number().int().min(0).max(max);

export const POLICIES = {
    // «مشاورهٔ این درمان» (decisions/0308, owner's decisions 2026-11-10). `booking.online_first_visit` was here: no
    // code ever read it (review of 2026-11-10), and each treatment now says which documents its consultation needs
    // before booking, so it was removed; a value a clinic saved for it stays in policy_values, unread.
    'consult.documents_booking': {
        label: 'مدارک مشاوره هنگام رزرو',
        hint: 'وقتی مدرک لازمِ مشاورهٔ درمان درخواستی (مثلاً OPG) هنوز نیامده، هنگام گرفتن نوبت مشاوره چه شود. مدارک هر درمان در صفحهٔ همان درمان، بخش «مشاوره» است.',
        scopes: ['clinic'],
        schema: z.enum(['off', 'warn', 'block']),
        // Warn, never block, by default (decided by the development team under the owner's go 2026-11-10; to review): a
        // phone booking should not be lost for a picture the patient can still bring; the check-in rule stays.
        default: 'warn',
        options: { off: 'بررسی نشود', warn: 'هشدار و درخواست از بیمار', block: 'ثبت نوبت بدون مدرک فقط با ذکر دلیل' },
    },
    'consult.documents_sms': {
        label: 'پیام «مدارک را بیاورید» برای مشاوره',
        hint: 'وقتی نوبت مشاوره با مدرکِ نیامده ثبت شد، به بیمار پیام برود که آن را همراه بیاورد یا پیش از نوبت بفرستد. هزینه از کیف پول پیام‌رسانی مطب کم می‌شود.',
        scopes: ['clinic'],
        schema: z.enum(['off', 'auto', 'sms']),
        // On by default like the visit notices (owner's decision 2026-10-25 for those; for this one decided by the build
        // thread under the owner's go 2026-11-10; to review): a patient who comes without the OPG wastes the doctor's slot.
        default: 'auto',
        options: { off: 'خاموش', auto: 'بله برای بیمارانی که به ربات وصل‌اند، بقیه پیامک', sms: 'فقط پیامک' },
    },
    'consult.deposit': {
        label: 'بیعانهٔ نوبت مشاوره',
        hint: 'هنگام گرفتن نوبت مشاوره از پذیرش، بیعانه گرفته شود یا نه. بیعانه اعتبار بیمار است و هزینهٔ مشاوره پس از انجام ویزیت از آن کم می‌شود؛ تکلیف بیعانه در غیبت با «تشویق و جریمه» است.',
        scopes: ['clinic'],
        schema: z.object({ mode: z.enum(['off', 'optional', 'required']), percent: z.number().int().min(1).max(100) }),
        // Off by default (owner's decision 2026-11-10: the booking deposit is an optional credit by clinic policy):
        // the fee is owed once the visit is done, whatever the deposit; a clinic that wants commitment turns it on.
        default: { mode: 'off', percent: 100 },
        options: { off: 'بیعانه گرفته نمی‌شود', optional: 'اختیاری؛ پذیرش می‌پرسد', required: 'لازم برای رزرو پذیرش' },
        labels: { percent: 'درصد بیعانه از هزینهٔ مشاوره' },
    },
    'consult.fee_credit': {
        label: 'کسر هزینهٔ مشاوره از درمان',
        hint: 'اگر بیمار پس از مشاوره درمان را شروع کرد، هزینهٔ مشاورهٔ پرداخت‌شده از سهم بیمارِ اولین شروع درمان کم شود.',
        scopes: ['clinic'],
        schema: z.enum(['off', 'on']),
        // Not deducted by default (decided by the development team under the owner's go 2026-11-10; to review): the
        // consultation is a service of its own; a clinic that uses it as a sales tool turns it on.
        default: 'off',
        options: { off: 'کسر نشود', on: 'از اولین شروع درمان کسر شود' },
    },
    'consultee.documents': {
        label: 'مدارک لازم مشاورهٔ اول',
        hint: 'مدارکی که مراجعه‌کننده (کسی که هنوز درمانی را شروع نکرده) باید پیش از پذیرش بیاورد، و اینکه نبودنشان پذیرش را نگه دارد یا فقط یادآوری کن دهد. درمانی که در بخش «مشاوره» مدارک خودش را دارد، به جای این فهرست همان را می‌خواهد.',
        scopes: ['clinic'],
        schema: z.object({ mode: z.enum(['block', 'warn', 'off']), kinds: z.array(z.enum(Object.keys(BASE_KIND_LABELS) as [string, ...string[]])).max(10) }),
        // The doctor cannot advise without an OPG, so it is required for the consultation itself
        // (owner's rule 2026-11-01); a role in «عبور از قوانین ← مدرک» may still check in with a reason.
        default: { mode: 'block', kinds: ['opg'] },
        options: { block: 'پذیرش بدون مدرک فقط با ذکر دلیل', warn: 'فقط یادآوری کن', off: 'بررسی نشود' },
        labels: BASE_KIND_LABELS,
    },
    'booking.hold_minutes': {
        label: 'نگه‌داشتن وقت خالی هنگام انتخاب',
        hint: 'چند دقیقه وقت خالی انتخاب‌شده برای بیمار نگه داشته شود تا تأیید یا پرداخت کند.',
        scopes: ['clinic', 'service', 'appointment_type'],
        schema: z.number().int().min(5).max(60),
        default: 15,
        unit: 'دقیقه',
    },
    'booking.horizon_days': {
        label: 'افق رزرو',
        hint: 'بیمار تا چند روز آینده را می‌تواند ببیند.',
        scopes: ['clinic', 'appointment_type'],
        schema: z.number().int().min(7).max(365),
        default: 60,
        unit: 'روز',
    },
    'booking.lead_hours': {
        label: 'حداقل فاصله رزرو',
        hint: 'نزدیک‌ترین زمانی که بیمار می‌تواند رزرو کند.',
        scopes: ['clinic', 'appointment_type'],
        schema: hours(168),
        default: 12,
        unit: 'ساعت',
    },
    'payment.gate': {
        label: 'تأیید وابسته به پرداخت',
        hint: 'وقتی قسطی تا روز نوبت سررسید شده، نوبت چه زمانی قطعی شود.',
        scopes: ['clinic', 'service', 'appointment_type'],
        schema: z.object({ mode: z.enum(['off', 'immediate', 'deadline']), deadline_hours: hours(720) }),
        default: { mode: 'deadline', deadline_hours: 72 },
        options: { off: 'خاموش؛ پذیرش پیگیری می‌کند', immediate: 'پرداخت در زمان رزرو', deadline: 'مهلت تا چند ساعت قبل از نوبت' },
    },
    'payment.overdue_lock': {
        label: 'توقف نوبت تازه با قسط معوق',
        hint: 'قسطی که از سررسیدش گذشته و پرداخت نشده: در روزهای مهلت فقط یادآوری کن، پس از آن نوبت تازه گرفته نمی‌شود تا پرداخت شود؛ پذیرش با ذکر دلیل می‌تواند ثبت کند. نوبت اورژانس هیچ‌گاه متوقف نمی‌شود.',
        scopes: ['clinic', 'appointment_type'],
        schema: z.object({ mode: z.enum(['off', 'warn', 'block']), grace_days: z.number().int().min(0).max(90) }),
        // Block new bookings after seven days' grace, warn before (owner's decision 2026-10-27,
        // decisions/0078): long enough for a salary to arrive, short enough that a debt does not run
        // for months.
        default: { mode: 'block', grace_days: 7 },
        options: { off: 'خاموش', warn: 'فقط یادآوری کن', block: 'هشدار، سپس توقف نوبت تازه' },
    },
    'completion.reminders': {
        label: 'یادآوری تکمیل پرونده',
        hint: 'آخر روز به هر پزشک یک کار برای ویزیت‌های امروزِ بدون کار درمانی یا امضانشده‌اش؛ نقص بالینیِ قدیمی‌تر از چند روز به مدیر مطب می‌رسد.',
        scopes: ['clinic'],
        schema: z.object({ mode: z.enum(['off', 'on']), hour: hours(23), escalate_days: z.number().int().min(1).max(60) }),
        // 20:00 and seven days (decided by the development team under the owner's go 2026-10-31; to review):
        // after the last visits of a usual day, and a week is long enough that a gap left that long
        // is no longer an oversight.
        default: { mode: 'on', hour: 20, escalate_days: 7 },
        options: { off: 'خاموش', on: 'روشن' },
    },
    'notifications.limits': {
        label: 'ساعت سکوت و سقف روزانهٔ اعلان‌ها',
        hint: 'در ساعت سکوت پیامک، بله و پیام اپلیکیشن بیمار فرستاده نمی‌شود و بعد از آن می‌رود؛ هر بیمار در روز بیش از سقف پیام نمی‌گیرد. اعلان فوری از هر دو می‌گذرد.',
        scopes: ['clinic'],
        schema: z.object({ quiet_from: hours(23), quiet_to: hours(23), daily_cap: z.number().int().min(0).max(20) }),
        // 22:00 to 08:00 and three messages a day (owner's approval of the team's design 2026-10-31):
        // no message at night, and a patient with several due things is not flooded. 0 = no cap; the
        // same hour twice = no quiet hours. Edited on «تنظیمات ← اعلان‌ها» (decisions/0103).
        default: { quiet_from: 22, quiet_to: 8, daily_cap: 3 },
    },
    'completion.gaps': {
        label: 'نقص‌های پرونده',
        hint: 'چه چیزهایی در «تکمیل پرونده» نقص شمرده شود. هر نقص به کسی می‌رسد که اجازهٔ رفعش را دارد؛ با ثبت در پرونده خودش برطرف می‌شود.',
        scopes: ['clinic'],
        schema: z.array(z.enum(['visit_unrecorded', 'session_unsigned', 'document_missing', 'contract_unsigned', 'installment_overdue', 'patient_details', 'letter_unanswered'])),
        // Every rule on: the owner asked for one place that shows everything left undone
        // (2026-10-27); a clinic that never uses contracts switches that one off.
        default: ['visit_unrecorded', 'session_unsigned', 'document_missing', 'contract_unsigned', 'installment_overdue', 'patient_details', 'letter_unanswered'],
        options: {
            visit_unrecorded: 'ویزیت بدون کار درمانی ثبت‌شده',
            session_unsigned: 'جلسهٔ امضانشده',
            document_missing: 'مدرک لازمِ نیامده',
            contract_unsigned: 'درمان بدون قرارداد امضاشده',
            installment_overdue: 'قسط معوق',
            patient_details: 'مشخصات ناقص بیمار',
            letter_unanswered: 'نامه یا ارجاعی که ۱۴ روز پاسخ نگرفته',
        },
    },
    'payment.methods': {
        label: 'راه‌های پرداخت',
        hint: 'روش‌هایی که بیمار می‌تواند استفاده کند.',
        scopes: ['clinic'],
        schema: z.array(z.enum(['zarinpal', 'card', 'cash'])).min(1),
        default: ['zarinpal', 'card'],
        options: { zarinpal: 'زرین‌پال', card: 'کارت‌به‌کارت با تأیید مالی', cash: 'پرداخت در مطب' },
    },
    'cancel.patient': {
        label: 'لغو و جابه‌جایی توسط بیمار',
        hint: 'بیمار تا چند ساعت قبل از نوبت خودش لغو یا جابه‌جا کند. بعد از آن فقط پذیرش.',
        scopes: ['clinic', 'service', 'appointment_type'],
        schema: z.object({ mode: z.enum(['off', 'until']), hours: hours(336), max_reschedules: z.number().int().min(0).max(20) }),
        default: { mode: 'until', hours: 48, max_reschedules: 2 },
        options: { off: 'فقط از طریق پذیرش', until: 'تا چند ساعت قبل از نوبت' },
    },
    'no_show.action': {
        label: 'عدم حضور',
        hint: 'بعد از ثبت عدم حضور چه اتفاقی بیفتد.',
        scopes: ['clinic'],
        schema: z.object({ action: z.enum(['record', 'task']), block_online_after: z.number().int().min(0).max(10) }),
        default: { action: 'task', block_online_after: 0 },
        options: { record: 'فقط ثبت', task: 'تسک پیگیری برای پذیرش' },
    },
    // «پیگیری بیماران» (phase 9.2, decisions/0107): a patient in treatment with no visit booked is
    // «عقب‌افتاده» after behind_days since the last visit, «گم‌شده» after lost_days. 45 days is about one
    // and a half monthly adjustments; 120 a whole season (development team's choice 2026-10-31; to review).
    'followup.behind': {
        label: 'بیماران عقب‌افتاده و گم‌شده',
        hint: 'بیمار در حال درمان که نوبتی ندارد، چند روز پس از آخرین ویزیت عقب‌افتاده و چند روز پس از آن گم‌شده حساب شود.',
        scopes: ['clinic'],
        schema: z.object({ behind_days: z.number().int().min(7).max(365), lost_days: z.number().int().min(14).max(730) }).refine((v) => v.lost_days > v.behind_days, 'روزهای «گم‌شده» باید بیشتر از «عقب‌افتاده» باشد.'),
        default: { behind_days: 45, lost_days: 120 },
    },
    // The checks after a treatment, in months from the retainer's start (phase 9.3, decisions/0108):
    // the usual 1, 3, 6, 12 and 24 (development team's choice 2026-10-31; to review). Each plan may differ.
    'retention.schedule': {
        label: 'کنترل‌های نگهدارنده',
        // Retainers follow orthodontics: listed only while the practice works in it (decisions/0280).
        branch: 'ortho',
        hint: 'چند ماه پس از شروع نگهدارنده بیمار برای کنترل فراخوانده شود. برای هر بیمار قابل تغییر است.',
        scopes: ['clinic'],
        schema: z.object({ months: z.array(z.number().int().min(1).max(120)).min(1).max(12) }),
        default: { months: [1, 3, 6, 12, 24] },
    },
    // «نظرسنجی» after visits (phase 9.7, decisions/0112): a monthly patient asked every visit would
    // stop answering; once a quarter is heard (development team's choice 2026-10-31; to review).
    'survey.after': {
        label: 'نظرسنجی پس از ویزیت',
        hint: 'پس از ویزیت انجام‌شده، هر بیمار حداکثر هر چند روز یک بار نظرسنجی بگیرد.',
        scopes: ['clinic'],
        schema: z.object({ mode: z.enum(['off', 'on']), interval_days: z.number().int().min(7).max(365) }),
        default: { mode: 'on', interval_days: 90 },
        options: { off: 'خاموش', on: 'روشن' },
    },
    'waitlist.strategy': {
        label: 'فهرست انتظار',
        hint: 'وقت خالی آزادشده به کدام بیمار پیشنهاد شود و پیشنهاد چقدر اعتبار دارد.',
        scopes: ['clinic'],
        schema: z.object({ mode: z.enum(['off', 'fifo', 'priority_then_fifo', 'manual']), offer_hours: z.number().int().min(1).max(72) }),
        default: { mode: 'priority_then_fifo', offer_hours: 2 },
        options: { off: 'خاموش', fifo: 'به ترتیب ثبت', priority_then_fifo: 'اولویت پزشک، سپس ترتیب ثبت', manual: 'انتخاب دستی پذیرش' },
    },
    'visit.interval_basis': {
        label: 'مبنای فاصله ویزیت‌ها',
        hint: 'پنجره ویزیت بعد از کدام تاریخ حساب شود. فاصله هر مرحله در مسیر درمان تعیین می‌شود.',
        scopes: ['clinic', 'service'],
        schema: z.enum(['completed', 'appointment']),
        default: 'completed',
        options: { completed: 'تاریخ انجام ویزیت قبلی', appointment: 'تاریخ نوبت قبلی' },
    },
    'override.roles': {
        label: 'عبور از قوانین',
        hint: 'کدام نقش‌ها می‌توانند با ذکر دلیل از هر نوع قانون عبور کنند.',
        scopes: ['clinic'],
        // `stock` (decisions/0098) has its own default so values saved before it existed still parse.
        // The doctor and the owner decide whether a visit can go ahead without a critical item
        // (decided by the development team under the owner's go 2026-10-31; to review).
        schema: z.object({ capacity: roles, clinical: roles, document: roles, payment: roles, stock: roles.default(['owner', 'clinician']) }),
        default: { capacity: ['owner', 'reception', 'clinician'], clinical: ['owner', 'clinician'], document: ['owner', 'reception', 'clinician'], payment: ['owner', 'reception', 'finance'], stock: ['owner', 'clinician'] },
        options: { capacity: 'ظرفیت و سقف', clinical: 'پیش‌نیاز بالینی', document: 'مدرک', payment: 'پرداخت', stock: 'کمبود کالای حیاتی انبار' },
    },
    'pricing.discount_caps': {
        label: 'سقف تخفیف هر نقش',
        hint: 'هر نقش تا چند درصد مبلغ درمان بدون تأیید تخفیف بدهد؛ بیشتر از آن را کسی با سقف بالاتر تأیید می‌کند. مدیر مطب سقف ندارد.',
        scopes: ['clinic', 'service'],
        unit: '٪',
        schema: z.record(z.enum(ROLE_KEYS as [Role, ...Role[]]), z.number().min(0).max(100)),
        // A small margin at the desk and the chair, more for finance, none for the assistant
        // (decided by the development team under the owner's go 2026-11-01, decisions/0132; to review):
        // «منشی تا سقف خودش، بیشتر با تأیید مدیر» from the pricing proposal the owner approved.
        default: { clinician: 10, reception: 5, finance: 10, assistant: 0 },
        labels: { clinician: ROLES.clinician.label, reception: ROLES.reception.label, finance: ROLES.finance.label, assistant: ROLES.assistant.label },
    },
    'reminders.schedule': {
        label: 'یادآوری نوبت',
        hint: 'چند ساعت قبل از نوبت قطعی یادآوری فرستاده شود، با لینک تأیید یا لغو. هزینه از کیف پول پیام‌رسانی مطب کم می‌شود.',
        scopes: ['clinic'],
        schema: z.object({ mode: z.enum(['off', 'auto', 'sms']), before_hours: z.array(hours(720)).max(4) }),
        // 72 hours before by default (owner's decision 2026-10-25, changed from 48 the same day):
        // the default cancel rule closes 48 hours before, so a reminder at 72 still lets the patient
        // cancel from the link and gives the clinic a day to fill the slot.
        default: { mode: 'auto', before_hours: [72] },
        options: { off: 'خاموش', auto: 'بله برای بیمارانی که به ربات وصل‌اند، بقیه پیامک', sms: 'فقط پیامک' },
    },
    'notices.events': {
        label: 'پیام‌های نوبت و پرداخت',
        hint: 'برای کدام تغییرها به بیمار پیام برود. هزینه از کیف پول پیام‌رسانی مطب کم می‌شود.',
        scopes: ['clinic'],
        schema: z.object({ mode: z.enum(['off', 'auto', 'sms']), events: z.array(z.enum(NOTICE_KINDS)).max(NOTICE_KINDS.length) }),
        // Every notice on by default (owner's decision 2026-10-25): the patient hears of every
        // change to their visit; each clinic can switch any of them off.
        default: { mode: 'auto', events: [...NOTICE_KINDS] },
        options: { off: 'خاموش', auto: 'بله برای بیمارانی که به ربات وصل‌اند، بقیه پیامک', sms: 'فقط پیامک' },
        labels: NOTICE_LABELS,
    },
    // The lab board (decisions/0293, owner's decision 2026-11-09): telling the patient their lab work is back is the
    // clinic's choice and off by default, since each message is paid from the clinic's wallet.
    'labwork.ready_sms': {
        label: 'پیام رسیدن کار لابراتوار به بیمار',
        hint: 'وقتی کار لابراتوار بیمار به مطب می‌رسد، به بیمار پیام برود که برای نوبت تماس بگیرد. هزینه از کیف پول پیام‌رسانی مطب کم می‌شود.',
        scopes: ['clinic'],
        schema: z.enum(['off', 'auto', 'sms']),
        default: 'off',
        options: { off: 'خاموش', auto: 'بله برای بیمارانی که به ربات وصل‌اند، بقیه پیامک', sms: 'فقط پیامک' },
    },
    // The file's instalment policy (decisions/0306, owner's decision 2 of 2026-11-10 «ONE instalment plan for the
    // non-orthodontic treatments activated together»; pm-reply.md: «یک سیاست اقساط در سطح طرح … با ۲ یا ۳ گزینهٔ
    // آماده»): the terms come from the clinic, not from the file's first row (review 2026-11-10, sales.md §3).
    'plan.instalments': {
        label: 'اقساط پروندهٔ درمان',
        hint: 'شرایط پرداختی که برگهٔ «ارائهٔ طرح» و «شروع» پروندهٔ درمان پیشنهاد می‌کنند: کمترین پیش‌پرداخت، بیشترین تعداد قسط برای هر سطح مبلغ، و ۲ یا ۳ گزینهٔ آماده برای بیمار (مثلاً نقدی با تخفیف، ۳ قسط، ۶ قسط). ارتودنسی اقساط دوره‌ای خودش را دارد.',
        scopes: ['clinic'],
        schema: z.object({
            advance_mode: z.enum(['percent', 'amount']),
            advance_percent: z.number().int().min(0).max(90),
            advance_amount: z.number().int().min(0).max(1_000_000_000_000),
            // Rials; `up_to` null is «بیشتر از آن». Bands are read in order of `up_to`.
            bands: z.array(z.object({ up_to: z.number().int().min(0).max(1_000_000_000_000).nullable(), max_count: z.number().int().min(1).max(60) })).min(1).max(6),
            // count 1 = «نقدی»: everything at once, the only option a discount may come with.
            options: z.array(z.object({ count: z.number().int().min(1).max(60), discount_percent: z.number().min(0).max(30) })).min(1).max(3),
            every_months: z.number().int().min(1).max(12),
        }),
        // 20% down and three monthly instalments were the page's fixed numbers (Show.tsx before 0306); bands and the
        // 3/6 options follow sales.md's example. No cash discount until the manager sets one, so no price a clinic
        // already quotes changes by itself (decided by the development team under the owner's go 2026-11-10; to review).
        default: { advance_mode: 'percent', advance_percent: 20, advance_amount: 0, bands: [{ up_to: 300_000_000, max_count: 3 }, { up_to: null, max_count: 6 }], options: [{ count: 1, discount_percent: 0 }, { count: 3, discount_percent: 0 }, { count: 6, discount_percent: 0 }], every_months: 1 },
        options: { percent: 'درصدی از مبلغ', amount: 'مبلغ ثابت' },
    },
    'plan.proposal_days': {
        label: 'اعتبار قیمت «ارائهٔ طرح»',
        hint: 'قیمت‌های برگهٔ «ارائهٔ طرح» تا چند روز ثابت می‌ماند. پس از آن اگر قیمتی عوض شده باشد، شروع درمان طرح تازه می‌خواهد.',
        scopes: ['clinic'],
        unit: 'روز',
        schema: z.number().int().min(1).max(180),
        // The offers' 30 days (services/offers.ts OFFER_DAYS), so a clinic sees one rule for both (decided by the
        // development team under the owner's go 2026-11-10; to review).
        default: 30,
    },
    'contract.before_charge': {
        label: 'بدهی درمان بعد از امضای قرارداد',
        hint: 'برنامهٔ اقساطی که با شروع درمان ساخته می‌شود تا امضای قرارداد همان درمان در انتظار می‌ماند و بدهی بیمار بعد از امضا ثبت می‌شود.',
        scopes: ['clinic', 'service'],
        schema: z.enum(['on', 'off']),
        // The patient owes nothing until they sign (owner's intake flow 2026-11-01, decisions/0171);
        // a clinic or a service without a contract switches it off and charges at the start.
        default: 'on',
        options: { on: 'بعد از امضای قرارداد', off: 'همان موقع شروع درمان' },
    },
    // The advance before treatment visits (decisions/0268, owner's decision 2026-11-08: a policy at clinic and service
    // level, off by default). On: every appointment stage of the treatment needs the plan's first installment paid
    // before it is booked; staff whose role may pass a payment rule book anyway with a reason.
    'treatment.advance_required': {
        label: 'پیش‌پرداخت پیش از نوبت‌های درمان',
        hint: 'تا قسط اول برنامهٔ اقساط درمان پرداخت نشده، نوبت مراحل درمان رزرو نشود (با دلیل و نقش مجاز قابل عبور است).',
        scopes: ['clinic', 'service'],
        schema: z.enum(['on', 'off']),
        default: 'off',
        options: { off: 'لازم نیست', on: 'قسط اول پیش از نوبت‌های درمان' },
    },
    'signature.minor_signer': {
        label: 'امضای بیمار زیر ۱۸ سال',
        hint: 'کد امضای قرارداد، رضایت‌نامه و طرح درمان بیمار زیر ۱۸ سال به چه کسی فرستاده شود.',
        scopes: ['clinic'],
        schema: z.enum(['guardian', 'any']),
        // A minor cannot bind themselves; the guardian signs (owner's intake flow 2026-11-01, decisions/0173).
        default: 'guardian',
        options: { guardian: 'فقط ولی', any: 'بیمار یا ولی' },
    },
    // How a contract, a consent or a plan is signed (decisions/0332, phase 2 of the plan of 2026-11-13): either way is
    // enough by default, the clinic may keep to one (decided by the development team under the owner's go 2026-11-13).
    'signature.method': {
        label: 'روش امضای قرارداد و رضایت‌نامه',
        hint: 'بیمار یا ولی با کد پیامکی امضا کند، با انگشت یا قلم روی تبلت مطب، یا هر کدام که در مطب پیش آمد.',
        scopes: ['clinic'],
        schema: z.enum(['both', 'sms', 'tablet']),
        default: 'both',
        options: { both: 'کد پیامکی یا تبلت مطب', sms: 'فقط کد پیامکی', tablet: 'فقط امضا روی تبلت مطب' },
    },
    'clinical.voice_dictation': {
        label: 'دیکتهٔ صوتی یادداشت‌ها',
        hint: 'دکمهٔ میکروفون کنار یادداشت‌های جلسه. مرورگر صدا را برای تبدیل به متن به سرویس گفتار خودش (در کروم، گوگل) می‌فرستد.',
        scopes: ['clinic'],
        schema: z.enum(['off', 'on']),
        // Off until the clinic chooses it (decided by the development team under the owner's go
        // 2026-10-31, decisions/0121; to review): the browser's speech service hears what is dictated,
        // so a clinic should decide that knowingly.
        default: 'off',
        options: { off: 'خاموش', on: 'روشن' },
    },
} as const satisfies Record<string, { label: string; hint: string; scopes: readonly PolicyScope[]; schema: z.ZodTypeAny; default: unknown; unit?: string; options?: Record<string, string>; labels?: Record<string, string>; branch?: Branch }>;

export type PolicyKey = keyof typeof POLICIES;
export type PolicyValue<K extends PolicyKey> = z.infer<(typeof POLICIES)[K]['schema']>;
export const POLICY_KEYS = Object.keys(POLICIES) as PolicyKey[];
export const isPolicyKey = (v: unknown): v is PolicyKey => typeof v === 'string' && v in POLICIES;
export type OverrideKind = keyof PolicyValue<'override.roles'>;
