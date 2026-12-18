/**
 * The clinic's setup checklist (roadmap phase 2.2, decisions/0012), in the owner's order
 * (decision 2026-10-24): connect the apps, set up the clinic's features, connect the lab, then
 * appear on Ortho.ir and Ortho Space.
 *
 * Rules it guarantees: a step that a record can prove (a phone and address, a connected wallet, a
 * finished import) is worked out from that record every time, never stored; only what a person
 * says by hand is stored (`clinic_setup_marks`), and only for steps that allow it. Steps whose
 * feature is not built yet are listed as coming, never as done, and never count toward progress.
 * A lab doctor's free clinic (decisions/0035) is told why it is here (`welcome`) and its lab step
 * comes first: they arrived for their lab cases, the rest of the clinic is optional for them.
 * Never: mark a step done on the clinic's behalf, or show another clinic's state.
 */
import { clinicModules } from '../app/modules.js';
import { db } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

export type StepKey = (typeof STEPS)[number]['key'];

interface StepDef {
    key: string;
    group: 'connect' | 'features' | 'lab' | 'network';
    title: string;
    /** One line on why it matters, shown under the title. */
    why: string;
    /** The page that does it (a route name), when there is one. */
    route: string | null;
    /** Whether a person may tick it by hand (checked, or not needed). */
    markable: boolean;
    /** False while the feature is still on the road map. */
    available: boolean;
}

export const GROUPS = {
    connect: 'اتصال برنامه',
    features: 'امکانات مطب',
    lab: 'لابراتوار',
    network: 'ارتو و اسپیس',
} as const;

export const STEPS = [
    { key: 'ortho_account', group: 'connect', title: 'اتصال به حساب ارتو', why: 'یک حساب برای همهٔ برنامه‌های ارتو؛ کیف پول و اشتراک‌ها به آن وصل می‌شوند.', route: null, markable: false, available: true },
    { key: 'wallet', group: 'connect', title: 'کیف پول پیام‌رسانی', why: 'یادآوری نوبت و پیام‌های بیماران از کیف پول مطب فرستاده می‌شود.', route: 'settings.messaging', markable: true, available: true },
    { key: 'profile', group: 'features', title: 'مشخصات مطب', why: 'تلفن و نشانی در پیام‌ها و صفحهٔ بیمار دیده می‌شود.', route: 'settings.clinic', markable: false, available: true },
    { key: 'schedule', group: 'features', title: 'ساعت کاری', why: 'نوبت‌ها فقط در ساعت کاری داده می‌شوند. ساعت پیش‌فرض را بررسی کنید.', route: 'settings.schedule', markable: true, available: true },
    { key: 'types', group: 'features', title: 'انواع نوبت', why: 'مدت، هزینه و نوبت‌گیری اینترنتی هر نوع نوبت.', route: 'settings.types', markable: true, available: true },
    { key: 'services', group: 'features', title: 'خدمات و درمان‌ها', why: 'خدمات آماده (ثابت، متحرک، الاینر) را با روش کار مطب یکی کنید.', route: 'services.index', markable: true, available: true },
    { key: 'staff', group: 'features', title: 'کارکنان', why: 'منشی، دستیار و مسئول مالی هر کدام با دسترسی خودشان.', route: 'settings.staff', markable: true, available: true },
    { key: 'payments', group: 'features', title: 'دریافت پول', why: 'درگاه زرین‌پال یا شمارهٔ کارت برای بیعانه و پرداخت بیماران.', route: 'settings.clinic', markable: true, available: true },
    { key: 'policies', group: 'features', title: 'قوانین مطب', why: 'لغو، جابه‌جایی، غیبت، یادآوری و فهرست انتظار.', route: 'settings.policies', markable: true, available: true },
    // Ready-made repeated work, added in one tap on «کارهای تکراری» (decisions/0155).
    { key: 'tasks', group: 'features', title: 'کارهای تکراری مطب', why: 'بستن صندوق، تست اتوکلاو، سرویس دستگاه‌ها، شمارش انبار و مهلت بیمه و مالیات خودشان سر وقت در «کارهای من» می‌آیند.', route: 'tasks.recurring', markable: true, available: true },
    { key: 'import', group: 'features', title: 'آوردن بیماران از نرم‌افزار قبلی', why: 'بیماران و نوبت‌ها از خروجی اکسل یا CSV.', route: 'settings.import', markable: true, available: true },
    { key: 'lab', group: 'lab', title: 'اتصال به لابراتوار ارتو', why: 'ثبت سفارش لابراتوار از پروندهٔ بیمار و دیدن وضعیت آن.', route: 'lab.orders', markable: false, available: true },
    // Built since decisions/0032 (the «ارتو» section); it was still listed as coming (owner's report 2026-12-17).
    { key: 'ortho_ir', group: 'network', title: 'صفحهٔ شما در ارتو ایران', why: 'صفحهٔ عمومی، برنامهٔ مطب، نوبت‌ها و درخواست‌های بیماران ortho.ir از بخش «ارتو» همین‌جا.', route: 'ortho_ir.home', markable: false, available: true },
    { key: 'space', group: 'network', title: 'ارتو اسپیس', why: 'شبکهٔ حرفه‌ای ارتودنتیست‌ها با همان حساب ارتو.', route: null, markable: false, available: false },
] as const satisfies readonly StepDef[];

/** Steps on the full clinic's pages; left out while a clinic made by web sign-up has no «مطب کامل» (decisions/0017). */
const FULL_CLINIC_STEPS: ReadonlySet<StepKey> = new Set<StepKey>(['schedule', 'types', 'services', 'payments', 'policies', 'tasks']);

/** Steps that need a module: shown only while the clinic has it (the lab step needs the lab module). */
const MODULE_STEPS: Partial<Record<StepKey, 'lab' | 'ortho_ir'>> = { lab: 'lab', ortho_ir: 'ortho_ir' };

/**
 * The few lines a lab doctor's free clinic opens with (owner's decision 2026-10-25, decisions/0035):
 * why they have a clinic they did not ask for, and that it costs nothing.
 */
export const LAB_WELCOME = 'به ارتو کلینیک خوش آمدید. از این پس کارهای لابراتوار ارتو را از همین‌جا انجام می‌دهید: پرونده‌ها و سفارش‌های شما در لابراتوار به این مطب وصل است و بخش لابراتوار برای شما رایگان است. بقیهٔ امکانات مطب (نوبت‌دهی، پرداخت، اپلیکیشن بیمار) را هر وقت خواستید از «امکانات» روشن کنید.';

const isStep = (v: string): v is StepKey => STEPS.some((s) => s.key === v);

/** One step as the pages show it. */
export interface SetupStep {
    key: StepKey;
    group: keyof typeof GROUPS;
    title: string;
    why: string;
    route: string | null;
    markable: boolean;
    available: boolean;
    /** Built, but its module is off for this clinic: «خاموش», turned on in «امکانات», not «به‌زودی». */
    moduleOff: boolean;
    done: boolean;
    /** Done because a person ticked it (they may untick it), not because a record proves it. */
    marked: boolean;
}

export interface SetupState {
    steps: SetupStep[];
    done: number;
    /** Steps that can be done today (coming ones excluded). */
    total: number;
    hidden: boolean;
    /** Set for a lab doctor's free clinic: the welcome shown above the checklist (decisions/0035). */
    welcome: string | null;
}

/** What the clinic's records prove, step by step. */
async function provenSteps(clinicId: number): Promise<Set<StepKey>> {
    const [clinic, linkedOwner, staffCount, imported, labLinked, series] = await Promise.all([
        db().selectFrom('clinics').select(['phone', 'address', 'core_account_id', 'zarinpal_merchant', 'card_number']).where('id', '=', clinicId).executeTakeFirstOrThrow(),
        db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('s.id').where('s.clinic_id', '=', clinicId).where('s.role', '=', 'owner').where('u.platform_sub', 'is not', null).executeTakeFirst(),
        db().selectFrom('staff').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirstOrThrow(),
        db().selectFrom('import_batches').select('id').where('clinic_id', '=', clinicId).where('status', '=', 'done').executeTakeFirst(),
        // Linked to a lab doctor's account, or already ordering from the lab: either proves the connection.
        db()
            .selectFrom('clinic_lab_links')
            .select('id')
            .where('clinic_id', '=', clinicId)
            .union(db().selectFrom('lab_orders').select('id').where('clinic_id', '=', clinicId))
            .limit(1)
            .executeTakeFirst(),
        db().selectFrom('task_series').select('id').where('clinic_id', '=', clinicId).limit(1).executeTakeFirst(),
    ]);
    const proven = new Set<StepKey>();
    if (linkedOwner) proven.add('ortho_account');
    if (clinic.core_account_id) proven.add('wallet');
    if (clinic.phone && clinic.address) proven.add('profile');
    if (Number(staffCount.n) > 1) proven.add('staff');
    if (clinic.zarinpal_merchant || clinic.card_number) proven.add('payments');
    if (imported) proven.add('import');
    if (labLinked) proven.add('lab');
    // With the module on the section is there; the doctor's page itself lives on Ortho.ir.
    if ((await clinicModules(clinicId)).ortho_ir) proven.add('ortho_ir');
    if (series) proven.add('tasks');
    return proven;
}

/** The checklist for one clinic. */
export async function setupState(clinicId: number): Promise<SetupState> {
    const [proven, marks, clinic, modules] = await Promise.all([
        provenSteps(clinicId),
        db().selectFrom('clinic_setup_marks').select('step').where('clinic_id', '=', clinicId).execute(),
        db().selectFrom('clinics').select(['setup_hidden_at', 'lab_free_at']).where('id', '=', clinicId).executeTakeFirstOrThrow(),
        clinicModules(clinicId),
    ]);
    const marked = new Set(marks.map((m) => m.step));
    const labClinic = !!clinic.lab_free_at;
    const steps = STEPS.filter((s) => modules.clinic || !FULL_CLINIC_STEPS.has(s.key))
        .map((s): SetupStep => {
            const needs = MODULE_STEPS[s.key];
            const moduleOff = s.available && !!needs && !modules[needs];
            const available = s.available && !moduleOff;
            const byRecord = available && proven.has(s.key);
            const byHand = available && s.markable && !byRecord && marked.has(s.key);
            return { ...s, available, moduleOff, done: byRecord || byHand, marked: byHand };
        })
        .sort((a, b) => (labClinic ? Number(b.group === 'lab') - Number(a.group === 'lab') : 0));
    const available = steps.filter((s) => s.available);
    return { steps, done: available.filter((s) => s.done).length, total: available.length, hidden: !!clinic.setup_hidden_at, welcome: labClinic ? LAB_WELCOME : null };
}

/**
 * Tick or untick a step by hand. Throws ValidationError('step') for an unknown step, one that
 * cannot be ticked, or one still on the road map. Side effect: audit `clinic.setup_marked`.
 */
export async function markStep(user: AuthUser, step: string, done: boolean): Promise<void> {
    const def = STEPS.find((s) => s.key === step);
    if (!isStep(step) || !def || !def.markable || !def.available) throw ValidationError.of('step', 'این مرحله را نمی‌شود دستی علامت زد.');
    const clinicId = user.clinic!.clinicId;
    if (done) await db().insertInto('clinic_setup_marks').values({ clinic_id: clinicId, step, marked_by: user.id }).onDuplicateKeyUpdate({ marked_by: user.id }).execute();
    else await db().deleteFrom('clinic_setup_marks').where('clinic_id', '=', clinicId).where('step', '=', step).execute();
    await audit('clinic.setup_marked', { type: 'clinic', id: clinicId }, { step, done });
}

/** Hide or show the dashboard card. Side effect: audit `clinic.setup_hidden`. */
export async function hideSetup(user: AuthUser, hidden: boolean): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await db().updateTable('clinics').set({ setup_hidden_at: hidden ? new Date() : null }).where('id', '=', clinicId).execute();
    await audit('clinic.setup_hidden', { type: 'clinic', id: clinicId }, { hidden });
}
