/**
 * The catalogue of notification events (phase 8.1, decisions/0101): every event the clinic app can
 * tell its staff about, with its label, the words it may fill in and its default rule.
 *
 * Rules:
 * - an event is listed here once; each clinic keeps only its own changes (notification_rules), so a
 *   new event reaches every clinic with its default and no migration (owner's ask 2026-10-31: each
 *   tenant applies its own settings);
 * - a template uses only the words its event lists, written as {word};
 * - only an event marked `patient` can be sent to the patient, and its words are the patient's first
 *   name and the facts of the event, never more (the same rule as the visit notices, decisions/0009).
 * Never: name a patient's medical details in a title; it shows in a list others may glance at and
 * travels by SMS.
 */
import type { Role } from '../identity/roles.js';

/**
 * How the patient is reached (decisions/0102): `auto` the patient app when they use it, else Bale or
 * SMS through Core; `message` Bale or SMS only; `app` the patient app only.
 */
export const PATIENT_CHANNELS = { auto: 'اپلیکیشن بیمار، وگرنه بله یا پیامک', message: 'فقط بله یا پیامک', app: 'فقط اپلیکیشن بیمار' } as const;
export type PatientChannel = keyof typeof PATIENT_CHANNELS;

/** One event as the settings page shows it and the engine applies it. */
export interface NotifyEvent {
    label: string;
    hint: string;
    /** The words a template may use, with what each one is. */
    words: Record<string, string>;
    /** The title when the clinic wrote none. */
    template: string;
    /** True when the event may go to the patient; the editable template is then the patient's text. */
    patient: boolean;
    /** For a patient event: what staff read, with the patient's full name as {name} (not editable). */
    staffTemplate?: string;
    /** One number the clinic sets for the event (e.g. how many days before), with its bounds. */
    param?: { label: string; default: number; min: number; max: number };
    /**
     * The data check (tasks/fromData.ts) that makes a task for the same thing (decisions/0300: one event, one
     * signal): while the clinic has not set this event's rule itself, the event is off whenever that check is on.
     */
    coveredBy?: 'lab_wait' | 'stock_reorder';
    /** The rule a clinic starts with. */
    defaults: { enabled: boolean; roles: Role[]; to_doctor: boolean; to_patient: boolean; staff_message: boolean; patient_channel: PatientChannel; urgent: boolean };
}

/** Off for the patient and staff in the clinic app only: the default of most staff events. */
const STAFF_ONLY = { to_patient: false, staff_message: false, patient_channel: 'auto', urgent: false } as const;

export const NOTIFY_EVENTS = {
    // The completion engine's reminders (decisions/0085) also reach the bell, so a doctor sees them
    // without opening «کارها» (decided by the development team under the owner's go 2026-10-31; to review).
    'completion.day_end': {
        label: 'پایان روز پزشک',
        hint: 'بعد از ساعت یادآوری مطب، به هر پزشک که ویزیت بدون کار درمانی یا جلسهٔ امضانشدهٔ امروز دارد.',
        words: { counts: 'تعداد ویزیت‌ها و جلسه‌های مانده' },
        template: 'تکمیل پروندهٔ امروز: {counts}',
        patient: false,
        defaults: { enabled: true, roles: [], to_doctor: true, ...STAFF_ONLY },
    },
    'completion.escalation': {
        label: 'نقص قدیمی پرونده‌ها',
        hint: 'وقتی نقص بالینی از چند روز مطب قدیمی‌تر شد.',
        words: { days: 'چند روز', doctors: 'تعداد پزشکان' },
        template: 'نقص بالینیِ بیش از {days} روز در پروندهٔ {doctors} پزشک',
        patient: false,
        defaults: { enabled: true, roles: ['owner'], to_doctor: false, ...STAFF_ONLY },
    },
    // Installments (decisions/0102): the patient hears a few days before the day and once after it;
    // finance sees the overdue ones in the clinic app. The 3 days and the default channels were decided
    // by the development team under the owner's go 2026-10-31; to review.
    'installment.due': {
        label: 'سررسید قسط',
        hint: 'چند روز پیش از سررسید قسطی که هنوز پرداخت نشده است.',
        words: { first_name: 'نام بیمار', seq: 'شمارهٔ قسط', plan: 'عنوان قرارداد', due: 'روز سررسید', amount: 'مبلغ مانده' },
        template: '{first_name} عزیز، قسط {seq} «{plan}» به مبلغ {amount} در {due} سررسید می‌شود.',
        patient: true,
        staffTemplate: 'سررسید قسط {seq} «{plan}» {name} در {due} ({amount})',
        param: { label: 'چند روز پیش از سررسید', default: 3, min: 0, max: 30 },
        defaults: { enabled: true, roles: [], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    'installment.overdue': {
        label: 'قسط معوق',
        hint: 'چند روز پس از سررسید قسطی که هنوز پرداخت نشده است.',
        words: { first_name: 'نام بیمار', seq: 'شمارهٔ قسط', plan: 'عنوان قرارداد', due: 'روز سررسید', amount: 'مبلغ مانده' },
        template: '{first_name} عزیز، قسط {seq} «{plan}» به مبلغ {amount} از {due} پرداخت نشده است.',
        patient: true,
        staffTemplate: 'قسط معوق {name}: قسط {seq} «{plan}» از {due} ({amount})',
        param: { label: 'چند روز پس از سررسید', default: 1, min: 1, max: 60 },
        defaults: { enabled: true, roles: ['finance'], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    // Cheques (decisions/0330): the patient hears a few days before their cheque's day so the account is funded;
    // finance hears the same day to take it to the bank; the clinic's own cheques remind finance and the owner to
    // fund the account. The days and defaults were decided by the development team under the owner's go 2026-11-13; to
    // review.
    'cheque.due': {
        label: 'سررسید چک بیمار',
        hint: 'چند روز پیش از سررسید چکی که بیمار داده و هنوز وصول نشده است.',
        words: { first_name: 'نام بیمار', amount: 'مبلغ چک', bank: 'بانک', due: 'روز سررسید' },
        template: '{first_name} عزیز، چک شما به مبلغ {amount} (بانک {bank}) در {due} سررسید می‌شود. لطفاً موجودی حساب را کامل کنید.',
        patient: true,
        staffTemplate: 'سررسید چک {name} در {due}: {amount}، بانک {bank}',
        param: { label: 'چند روز پیش از سررسید', default: 3, min: 0, max: 30 },
        defaults: { enabled: true, roles: ['finance'], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    'cheque.issued_due': {
        label: 'سررسید چک مطب',
        hint: 'چند روز پیش از سررسید چکی که مطب کشیده و هنوز پاس نشده است.',
        words: { payee: 'در وجه', amount: 'مبلغ چک', account: 'حساب', due: 'روز سررسید' },
        template: 'چک مطب در وجه {payee} به مبلغ {amount} در {due} از {account} پاس می‌شود؛ موجودی را ببینید.',
        patient: false,
        param: { label: 'چند روز پیش از سررسید', default: 2, min: 0, max: 30 },
        defaults: { enabled: true, roles: ['finance', 'owner'], to_doctor: false, ...STAFF_ONLY },
    },
    // Phase 8.4 (decisions/0104): what the desk, the doctor and the manager would otherwise have to go
    // and look for. Their defaults were decided by the development team under the owner's go 2026-10-31; to
    // review.
    'payment.card_submitted': {
        label: 'واریز کارت‌به‌کارت تازه',
        hint: 'بیمار از صفحهٔ بیمار گفت کارت‌به‌کارت کرده و واریز منتظر بررسی است.',
        words: { name: 'نام بیمار', amount: 'مبلغ' },
        template: 'واریز کارت‌به‌کارت {name}، {amount}، منتظر بررسی',
        patient: false,
        defaults: { enabled: true, roles: ['finance'], to_doctor: false, ...STAFF_ONLY },
    },
    'appointment.booked_online': {
        label: 'نوبت آنلاین تازه',
        hint: 'بیمار خودش از صفحهٔ بیمار نوبت گرفت.',
        words: { name: 'نام بیمار', when: 'روز و ساعت نوبت', type: 'نوع نوبت' },
        template: 'نوبت آنلاین: {name}، {type}، {when}',
        patient: false,
        defaults: { enabled: true, roles: ['reception'], to_doctor: true, ...STAFF_ONLY },
    },
    // Off by default: on a busy day it would be one line per visit.
    'session.signed': {
        label: 'امضای جلسهٔ بالینی',
        hint: 'پزشک جلسه را امضا کرد؛ پذیرش می‌تواند تسویه و نوبت بعدی را انجام دهد.',
        words: { name: 'نام بیمار', doctor: 'نام پزشک' },
        template: 'جلسهٔ {name} را {doctor} امضا کرد',
        patient: false,
        defaults: { enabled: false, roles: ['reception'], to_doctor: false, ...STAFF_ONLY },
    },
    'letter.unanswered': {
        label: 'نامه یا ارجاع بی‌پاسخ',
        hint: 'نامه‌ای که منتظر پاسخ است و در این چند روز پاسخی نگرفته.',
        words: { name: 'نام بیمار', subject: 'موضوع نامه', to: 'گیرنده', days: 'چند روز' },
        template: 'نامهٔ «{subject}» {name} به {to} پس از {days} روز بی‌پاسخ است',
        patient: false,
        param: { label: 'چند روز پس از ارسال', default: 14, min: 1, max: 90 },
        defaults: { enabled: true, roles: [], to_doctor: true, ...STAFF_ONLY },
    },
    'stock.reorder': {
        label: 'وقت سفارش کالا',
        hint: 'کالایی از «فهرست خرید» که روز سفارشش رسیده و در پیش‌نویس صورت‌حسابی نیست.',
        words: { item: 'نام کالا', low_on: 'روز کمبود', packs: 'تعداد پیشنهادی' },
        template: 'سفارش {item} ({packs})؛ از {low_on} کم می‌آید',
        patient: false,
        coveredBy: 'stock_reorder',
        defaults: { enabled: true, roles: ['owner', 'finance'], to_doctor: false, ...STAFF_ONLY },
    },
    // A treatment process's automatic actions (phase 8.5, decisions/0105): the patient is asked
    // directly; staff get a task only when the patient cannot be reached.
    'process.document_requested': {
        label: 'درخواست مدرک از بیمار (فرایند)',
        hint: 'مرحله‌ای از فرایند درمان مدرکی از بیمار می‌خواهد.',
        words: { first_name: 'نام بیمار', document: 'نام مدرک' },
        template: '{first_name} عزیز، لطفاً {document} را برای پرونده‌تان به مطب بیاورید یا در اپلیکیشن بفرستید.',
        patient: true,
        staffTemplate: 'از {name} {document} خواسته شد',
        defaults: { enabled: true, roles: [], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    'process.recall': {
        label: 'فراخوان بیمار (فرایند)',
        hint: 'چند روز پس از مرحله‌ای از فرایند درمان، بیمار برای ادامه فراخوانده می‌شود.',
        words: { first_name: 'نام بیمار', title: 'عنوان فراخوان', phone: 'تلفن مطب' },
        template: '{first_name} عزیز، {title}. برای گرفتن نوبت با مطب تماس بگیرید: {phone}',
        patient: true,
        staffTemplate: 'فراخوان {name}: {title}',
        defaults: { enabled: true, roles: [], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    // The pre-visit form (phase 9.1, decisions/0106): the link to the patient, and reception told
    // when it comes back so someone reviews it and presses «ثبت در پرونده».
    'intake.requested': {
        label: 'فرم پیش‌پذیرش',
        hint: 'کسی در پروندهٔ بیمار «ارسال فرم پیش‌پذیرش» را زد.',
        words: { first_name: 'نام بیمار', link: 'لینک فرم', clinic: 'نام مطب' },
        template: '{first_name} عزیز، لطفاً پیش از ویزیت فرم پروندهٔ خود در {clinic} را پر کنید: {link}',
        patient: true,
        staffTemplate: 'فرم پیش‌پذیرش برای {name} فرستاده شد',
        defaults: { enabled: true, roles: [], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    'intake.submitted': {
        label: 'فرم پیش‌پذیرش پر شد',
        hint: 'بیمار فرم پیش‌پذیرش را فرستاد و منتظر بازبینی است.',
        words: { name: 'نام بیمار' },
        template: '{name} فرم پیش‌پذیرش را پر کرد؛ بازبینی و ثبت در پرونده',
        patient: false,
        defaults: { enabled: true, roles: ['reception'], to_doctor: false, ...STAFF_ONLY },
    },
    // The clinic's own forms (decisions/0331): the patient gets the link; the desk hears when it comes back. Defaults
    // follow the intake form's (decisions/0106).
    'form.requested': {
        label: 'فرم مطب برای بیمار',
        hint: 'کسی در پروندهٔ بیمار یکی از فرم‌های مطب را برایش فرستاد.',
        words: { first_name: 'نام بیمار', form: 'نام فرم', link: 'لینک فرم', clinic: 'نام مطب' },
        template: '{first_name} عزیز، لطفاً فرم «{form}» {clinic} را پر کنید: {link}',
        patient: true,
        staffTemplate: 'فرم «{form}» برای {name} فرستاده شد',
        defaults: { enabled: true, roles: [], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    'form.submitted': {
        label: 'فرم مطب پر شد',
        hint: 'بیمار یکی از فرم‌های مطب را از لینک پر کرد.',
        words: { name: 'نام بیمار', form: 'نام فرم' },
        template: '{name} فرم «{form}» را پر کرد',
        patient: false,
        defaults: { enabled: true, roles: ['reception'], to_doctor: false, ...STAFF_ONLY },
    },
    // «پیگیری بیماران» (phase 9.2, decisions/0107): patients in treatment who dropped out of the
    // schedule, and the message after a missed visit. Defaults by the development team under the owner's
    // go 2026-10-31; to review. A lost patient is a task since decisions/0300, not a notification.
    'patient.behind': {
        label: 'بیمار عقب‌افتاده',
        hint: 'بیمار در حال درمان از آخرین ویزیت نوبتی نگرفته است (روزها در «قوانین مطب»). یک بار برای هر فاصله.',
        words: { first_name: 'نام بیمار', link: 'نشانی نوبت‌گیری', phone: 'تلفن مطب' },
        template: '{first_name} عزیز، وقت ویزیت بعدی درمانتان گذشته است. برای گرفتن نوبت: {link} یا {phone}',
        patient: true,
        staffTemplate: 'به {name} یادآوری نوبت‌گیری فرستاده شد',
        defaults: { enabled: true, roles: [], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    'appointment.no_show': {
        label: 'عدم حضور در نوبت',
        hint: 'پذیرش برای نوبتی «عدم حضور» ثبت کرد؛ بیمار نشانی نوبت تازه را می‌گیرد.',
        words: { first_name: 'نام بیمار', day: 'روز نوبت', link: 'نشانی نوبت‌گیری', phone: 'تلفن مطب' },
        template: '{first_name} عزیز، در نوبت {day} شما را ندیدیم. برای نوبت تازه: {link} یا {phone}',
        patient: true,
        staffTemplate: 'پیام عدم حضور برای {name}',
        defaults: { enabled: true, roles: [], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    // Retainer checks (phase 9.3, decisions/0108): a week ahead by default.
    'retention.recall': {
        label: 'فراخوان کنترل نگهدارنده',
        hint: 'چند روز پیش از هر کنترل نگهدارنده، بیمار برای گرفتن نوبت فراخوانده می‌شود.',
        words: { first_name: 'نام بیمار', due: 'روز کنترل', link: 'نشانی نوبت‌گیری', phone: 'تلفن مطب' },
        template: '{first_name} عزیز، وقت کنترل نگهدارندهٔ شما {due} است. لطفاً نوبت بگیرید: {link} یا {phone}',
        patient: true,
        staffTemplate: 'فراخوان کنترل نگهدارندهٔ {name} برای {due}',
        param: { label: 'چند روز پیش از کنترل', default: 7, min: 0, max: 30 },
        defaults: { enabled: true, roles: [], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    // Visits that wait for the lab (phase 9.6, decisions/0111).
    'lab.shipped': {
        label: 'سفارش لابراتوار به مطب رسید',
        hint: 'لابراتوار سفارش بیمار را به مطب فرستاد؛ بیمار برای تحویل نوبت بگیرد.',
        words: { first_name: 'نام بیمار', code: 'کد سفارش', link: 'نشانی نوبت‌گیری' },
        template: '{first_name} عزیز، سفارش شما از لابراتوار به مطب رسید. برای تحویل نوبت بگیرید: {link}',
        patient: true,
        staffTemplate: 'سفارش {code} {name} به مطب رسید؛ نوبت تحویل',
        defaults: { enabled: true, roles: ['reception'], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    // The lab's push (decisions/0352, owner's decision 2026-11-15: each change shows at once in notifications): the
    // doctor who ordered and reception, who already hear when an order ships, learn every step the case reaches.
    'lab.step': {
        label: 'مرحلهٔ تازهٔ سفارش لابراتوار',
        hint: 'سفارش بیمار در لابراتوار ارتو به مرحلهٔ تازه‌ای رسید (بررسی، طرح درمان، تولید، ارسال...).',
        words: { name: 'نام بیمار', code: 'کد سفارش', step: 'مرحله' },
        template: 'سفارش {code} {name}: {step}',
        patient: false,
        defaults: { enabled: true, roles: ['reception'], to_doctor: true, ...STAFF_ONLY },
    },
    'lab.not_ready': {
        label: 'نوبت منتظر لابراتوار',
        hint: 'نوبتی وابسته به لابراتوار تا سه روز دیگر است و سفارش یا کار لابراتوار بیمار هنوز به مطب نرسیده.',
        words: { name: 'نام بیمار', type: 'نوع نوبت', day: 'روز نوبت', orders: 'سفارش‌ها' },
        template: '{type} {name} در {day}؛ {orders} هنوز نرسیده است',
        patient: false,
        coveredBy: 'lab_wait',
        defaults: { enabled: true, roles: ['reception'], to_doctor: true, ...STAFF_ONLY },
    },
    // «نظرسنجی» and «معرفی دوستان» (phase 9.7, decisions/0112). The unhappy answer and the lead's follow-up day
    // became tasks (decisions/0300).
    'survey.requested': {
        label: 'نظرسنجی پس از ویزیت',
        hint: 'پس از ویزیت (حداکثر هر چند روز یک بار، در «قوانین مطب»)، از بیمار نظر خواسته می‌شود.',
        words: { first_name: 'نام بیمار', clinic: 'نام مطب', link: 'لینک نظرسنجی' },
        template: '{first_name} عزیز، ویزیت امروزتان در {clinic} چطور بود؟ نظرتان در یک دقیقه: {link}',
        patient: true,
        staffTemplate: 'نظرسنجی برای {name} فرستاده شد',
        defaults: { enabled: true, roles: [], to_doctor: false, to_patient: true, staff_message: false, patient_channel: 'auto', urgent: false },
    },
    // Late tasks, in two steps (decisions/0151, owner 2026-11-01: «اول به خود فرد، بعد به مدیر»):
    // the person or role the task is for hears when it passes its due time; the managers hear when it
    // is still open the set hours later. 24 hours was decided by the development team under the owner's
    // go 2026-11-01; to review.
    'task.late': {
        label: 'کار دیرشده',
        hint: 'وقتی مهلت کاری گذشت و هنوز باز است؛ به همان کسی که کار برای اوست.',
        words: { title: 'عنوان کار', due: 'مهلت' },
        template: 'کار «{title}» از مهلتش ({due}) گذشته است.',
        patient: false,
        defaults: { enabled: true, roles: [], to_doctor: false, ...STAFF_ONLY },
    },
    'task.escalated': {
        label: 'کار دیرشده برای مدیر',
        hint: 'وقتی کاری چند ساعت پس از مهلتش هنوز باز است.',
        words: { title: 'عنوان کار', due: 'مهلت', who: 'برای چه کسی' },
        template: 'کار «{title}» ({who}) از {due} هنوز انجام نشده است.',
        patient: false,
        param: { label: 'چند ساعت پس از مهلت', default: 24, min: 1, max: 168 },
        defaults: { enabled: true, roles: ['owner'], to_doctor: false, ...STAFF_ONLY },
    },
    // «ارجاع داخلی» (decisions/0320, owner's go 2026-11-13: «ارجاع داخلی کارها به درون سازمان رو امکان پذیر کن»): the
    // colleague or the role a task was handed to hears it. The note stays on the task (sealed), never in the
    // notification, since it may name the patient's health.
    'task.referred': {
        label: 'کاری به شما سپرده شد',
        hint: 'وقتی همکاری کاری را با یادداشت به شما یا نقش شما سپرد.',
        words: { title: 'عنوان کار', who: 'سپارنده' },
        template: '{who} کار «{title}» را به شما سپرد.',
        patient: false,
        defaults: { enabled: true, roles: [], to_doctor: false, ...STAFF_ONLY },
    },
    // The patient chose an offer's level and plan in the app (decisions/0188), or a level of a row of the treatment
    // file (decisions/0307, `plan` then reads «پروندهٔ درمان»): the desk starts the treatment from it. Reception by
    // default, decided by the development team under the owner's go 2026-11-01; to review.
    'offer.chosen_in_app': {
        label: 'انتخاب گزینهٔ درمان در اپلیکیشن',
        hint: 'وقتی بیمار در اپلیکیشن بیمار گزینهٔ یک درمان پیشنهادی (یا روش پرداخت پیشنهاد قدیمی) را انتخاب کرد.',
        words: { name: 'نام بیمار', level: 'سطح انتخابی', plan: 'روش پرداخت یا پروندهٔ درمان' },
        template: '{name} در اپلیکیشن «{level}» را انتخاب کرد ({plan})؛ شروع درمان با پذیرش',
        patient: false,
        defaults: { enabled: true, roles: ['reception'], to_doctor: false, ...STAFF_ONLY },
    },
    // A clinic's backup failed (decisions/0342, owner's ask 2026-11-15): the managers hear once per streak of failures,
    // not every night, and again only after a good run. Owners by default, decided by the development team under the
    // owner's go 2026-11-15; to review.
    'backup.failed': {
        label: 'پشتیبان‌گیری ناموفق',
        hint: 'وقتی پشتیبان‌گیری مطب انجام نشد یا به همهٔ محل‌های نگهداری نرسید؛ یک بار تا پشتیبان‌گیری بعدیِ موفق.',
        words: { reason: 'علت' },
        template: 'پشتیبان‌گیری مطب کامل انجام نشد: {reason}',
        patient: false,
        defaults: { enabled: true, roles: ['owner'], to_doctor: false, ...STAFF_ONLY },
    },
    // The weekly restore test could not read the newest full backup back (decisions/0346, owner's ask 2026-11-15):
    // owners hear once per streak, like `backup.failed`; decided by the development team under the owner's go
    // 2026-11-15; to review.
    'backup.test_failed': {
        label: 'آزمایش بازگردانی ناموفق',
        hint: 'وقتی آزمایش هفتگی نتوانست آخرین پشتیبان کامل را باز کند؛ یک بار تا آزمایش موفق بعدی.',
        words: { reason: 'علت' },
        template: 'آزمایش بازگردانی پشتیبان مطب ناموفق بود: {reason}',
        patient: false,
        defaults: { enabled: true, roles: ['owner'], to_doctor: false, ...STAFF_ONLY },
    },
} as const satisfies Record<string, NotifyEvent>;

export type NotifyEventKey = keyof typeof NOTIFY_EVENTS;
export const NOTIFY_EVENT_KEYS = Object.keys(NOTIFY_EVENTS) as NotifyEventKey[];
export const isNotifyEvent = (v: unknown): v is NotifyEventKey => typeof v === 'string' && v in NOTIFY_EVENTS;

/** The words in a template ({word}), each once. */
export const templateWords = (template: string): string[] => [...new Set([...template.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]))];

/** Fill a template; a word the caller did not give becomes empty. Pure. */
export function fillTemplate(template: string, values: Record<string, string | number>): string {
    return template.replace(/\{([a-z_]+)\}/g, (_m, w: string) => (values[w] === undefined ? '' : String(values[w]))).replace(/\s+/g, ' ').trim();
}

/** One event's catalogue entry, typed as the common shape (some events have no param or staff text). */
export const eventOf = (key: NotifyEventKey): NotifyEvent => NOTIFY_EVENTS[key];
