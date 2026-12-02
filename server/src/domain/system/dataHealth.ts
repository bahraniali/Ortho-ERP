/**
 * «سلامت داده» (decisions/0300, owner's go 2026-11-09): the checks that the software's own records agree with each
 * other («تسک فرایند لغوشده», «درمان فعال بدون مرحلهٔ باز», «اقساط بدون ردیف دفتر» of decisions/0265), shown to
 * the manager on one page in plain words with what to do, instead of as tasks in everyone's inbox: they are not
 * the clinic's daily work, and their programmer's words read as noise among calls and visits.
 *
 * Rules: read only, computed when the page is opened (nothing stored, so a fixed record disappears at once); each
 * finding names the patient and the page to fix it on; shown only to whoever oversees the clinic's work
 * (`tasks.oversee`).
 * Never: fix anything itself (each finding can have a reason the code does not know), or show another clinic's
 * records.
 */
import { localDate, type IsoDate } from '../../lib/time.js';
import type { Wanted } from '../tasks/fromData.js';
import { bookedLeadsWithoutVisit, duplicatePlanRows, plansWithoutCharge, tasksOfFinishedStages, treatmentsWithoutProcess, visitsLeftCheckedIn } from '../tasks/integrityChecks.js';

/** One kind of disagreement, as the page explains it. */
interface HealthCheck {
    title: string;
    /** Why it matters, in one sentence. */
    why: string;
    /** What the manager does about it. */
    todo: string;
    find(clinicId: number, today: IsoDate): Promise<Wanted[]>;
}

/** The checks, in the order the page lists them; the words are the owner's plain Persian, not the code's. */
const CHECKS: Record<string, HealthCheck> = {
    plan_uncharged: {
        title: 'قرارداد اقساطی که مبلغش در حساب بیمار نیامده',
        why: 'ماندهٔ حساب این بیماران کمتر از واقع نشان داده می‌شود.',
        todo: 'پروندهٔ مالی بیمار را باز کنید؛ اگر قرارداد درست است، قرارداد را یک بار باز و ذخیره کنید یا به پشتیبانی خبر دهید.',
        find: plansWithoutCharge,
    },
    treatment_unprocessed: {
        title: 'درمان فعالی که قدم بعدی ندارد',
        why: 'کسی برای این درمان کار یا نوبت بعدی نمی‌گیرد.',
        todo: 'در پروندهٔ بیمار درمان را تمام یا متوقف کنید، یا مسیر درمانش را دوباره شروع کنید.',
        find: treatmentsWithoutProcess,
    },
    stage_task_left: {
        title: 'کار باز از درمانی که لغو شده',
        why: 'این کار برای درمانی مانده که دیگر ادامه ندارد.',
        todo: 'کار را باز کنید؛ اگر کاری نمانده، «لازم نیست» بزنید.',
        find: tasksOfFinishedStages,
    },
    // decisions/0303 (owner's review 2026-11-10): money and funnel records the old code could leave wrong.
    visit_left_checked_in: {
        title: 'ویزیتی که در «حاضر در مطب» مانده',
        why: 'هزینهٔ این ویزیت‌ها در حساب بیمار نیامده و مشاوره‌شان در قیف شمرده نشده است.',
        todo: 'روز ویزیت را در تقویم باز کنید و «انجام شد» یا لغو را بزنید.',
        find: visitsLeftCheckedIn,
    },
    plan_row_twice: {
        title: 'درمانی که دو بار در طرح درمان آمده',
        why: 'جمع طرح درمان بیشتر از واقع است و «شروع طرح» همان درمان را دوباره می‌سازد.',
        todo: 'طرح درمان بیمار را باز کنید؛ اگر ردیف شروع‌نشده درمان دومی نیست، آن را بردارید و ذخیره کنید.',
        find: duplicatePlanRows,
    },
    lead_booked_without_visit: {
        title: 'متقاضی «نوبت گرفت» بدون نوبت در تقویم',
        why: 'قیف نوبتی را می‌شمارد که شاید در تقویم نیست.',
        todo: 'صفحهٔ متقاضی را باز کنید و «نوبت مشاوره» را ثبت کنید، یا مرحله را به «تماس گرفته شد» برگردانید.',
        find: bookedLeadsWithoutVisit,
    },
};

/** One finding on the page. */
export interface HealthFinding {
    key: string;
    title: string;
    why: string;
    todo: string;
    items: Array<{ label: string; link: string }>;
}

/** The clinic's disagreements now, each kind with its records; kinds with nothing found are left out. No side effects. */
export async function dataHealth(clinicId: number, today: IsoDate = localDate()): Promise<HealthFinding[]> {
    const found = await Promise.all(
        Object.entries(CHECKS).map(async ([key, c]) => ({ key, title: c.title, why: c.why, todo: c.todo, items: (await c.find(clinicId, today)).map((w) => ({ label: w.title, link: w.link })) })),
    );
    return found.filter((f) => f.items.length > 0);
}

/** How many records disagree, for the counter on «کارهای من». */
export async function dataHealthCount(clinicId: number, today: IsoDate = localDate()): Promise<number> {
    return (await dataHealth(clinicId, today)).reduce((n, f) => n + f.items.length, 0);
}
