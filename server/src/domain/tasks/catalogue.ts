/**
 * The words of the clinic's task list (decisions/0150): the two kinds of task, their categories and
 * the things a back-office task can be about. Shared by the server's checks and the task forms.
 *
 * Rules:
 * - a front-office task is about a patient or a lead; a back-office task is about the clinic itself,
 *   optionally one of its things (a subject);
 * - categories are a fixed list for the alpha: they only group and filter, nothing depends on them,
 *   so a clinic's own categories can come later without a migration (the column is free text);
 * - a subject with a table (supplier, item, staff) is named by id and checked to be the clinic's;
 *   one without (a device such as the autoclave, a bank account, a lease) is named by a short label.
 * Never: decide who may do a task here; that is the permissions' and the assignee's.
 */

/** front: the desk's work with a patient or lead; back: finance, admin and logistics. */
export const TASK_KINDS = { front: 'کارهای پذیرش', back: 'کارهای اداری' } as const;
export type TaskKind = keyof typeof TASK_KINDS;
export const isTaskKind = (v: unknown): v is TaskKind => typeof v === 'string' && v in TASK_KINDS;

/** Categories per kind, in the order the forms show them. */
export const TASK_CATEGORIES = {
    call: { kind: 'front', label: 'تماس' },
    records: { kind: 'front', label: 'پیگیری مدارک' },
    booking: { kind: 'front', label: 'نوبت' },
    collection: { kind: 'front', label: 'پیگیری مالی بیمار' },
    lab: { kind: 'front', label: 'لابراتوار' },
    finance: { kind: 'back', label: 'مالی و حساب‌ها' },
    admin: { kind: 'back', label: 'اداری' },
    stock: { kind: 'back', label: 'انبار و خرید' },
    equipment: { kind: 'back', label: 'دستگاه و نگهداری' },
    staff: { kind: 'back', label: 'کارکنان' },
    compliance: { kind: 'back', label: 'بیمه، مالیات و مجوزها' },
} as const satisfies Record<string, { kind: TaskKind; label: string }>;
export type TaskCategory = keyof typeof TASK_CATEGORIES;
export const isTaskCategory = (v: unknown): v is TaskCategory => typeof v === 'string' && v in TASK_CATEGORIES;

/**
 * The results a front-office task of these categories closes with (decisions/0320, owner's go 2026-11-13: «برای هر نوع
 * کار یک فهرست کوتاه نتیجه، مثل تماس»). A call closes with its call result (telephony/callOutcome.ts), and the other
 * categories and back-office work stay a plain «انجام شد»: a simple job has nothing to report. The lists are the
 * development team's under the owner's go 2026-11-13; to review with the clinic's real use.
 */
export const TASK_RESULTS: Partial<Record<TaskCategory, readonly string[]>> = {
    records: ['مدرک رسید و در پرونده ثبت شد', 'بیمار قول داد بیاورد'],
    booking: ['نوبت گرفته شد', 'بیمار خودش خبر می‌دهد'],
    collection: ['پرداخت شد', 'قرار پرداخت گذاشته شد', 'به مدیر سپرده شد'],
    lab: ['کار از لابراتوار رسید', 'از لابراتوار پیگیری شد'],
};

/** The results a task of this category closes with; empty for a plain «انجام شد». */
export const resultsOf = (category: string | null): readonly string[] => (category && isTaskCategory(category) ? (TASK_RESULTS[category] ?? []) : []);

/** What a back-office task can be about; `table` ones are picked from the clinic's records. */
export const TASK_SUBJECTS = {
    supplier: { label: 'تأمین‌کننده', table: true },
    item: { label: 'کالای انبار', table: true },
    staff: { label: 'کارمند', table: true },
    device: { label: 'دستگاه', table: false },
    account: { label: 'حساب', table: false },
    lease: { label: 'اجاره و قرارداد', table: false },
    other: { label: 'موضوع دیگر', table: false },
} as const;
export type TaskSubjectType = keyof typeof TASK_SUBJECTS;
export const isTaskSubjectType = (v: unknown): v is TaskSubjectType => typeof v === 'string' && v in TASK_SUBJECTS;

/** The most checklist lines one task carries: a longer list is a process, not a task. */
export const MAX_CHECKLIST = 30;
