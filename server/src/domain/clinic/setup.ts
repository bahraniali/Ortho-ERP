import { db, sql, transaction } from '../../db/index.js';
import { toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { latinDigits, normalizeMobile } from '../../lib/text.js';
import { isIsoDate, parseHhmm, zonedInstant, hhmm, localDate, localMinutes } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { PASSWORD_NOT_SAVED, setPasswordInCore } from '../identity/coreAccounts.js';
import { coreSignInEnabled, ensureCoreLink } from '../identity/coreSignIn.js';
import { managesPassword, passwordField, setPassword } from '../identity/passwords.js';
import { assertMayGiveRole, assertMaySetPasswordOf } from '../identity/permissions.js';
import { STAFF_ROLE_KEYS, type Role } from '../identity/roles.js';
import type { AuthUser } from '../identity/users.js';
import { MAX_AMOUNT_RIALS } from '../payments/money.js';
import { needsSchema } from '../scheduling/needs.js';

/** Clinic settings: profile, staff, chairs, weekly hours, closures, appointment types and quotas. */

const cid = (u: AuthUser) => u.clinic!.clinicId;

export async function clinicProfile(clinicId: number) {
    const c = await db().selectFrom('clinics').select(['id', 'name', 'phone', 'city', 'address', 'zarinpal_merchant', 'card_number', 'card_holder', 'money_unit', 'menu_mode']).where('id', '=', clinicId).executeTakeFirstOrThrow();
    return c;
}

const profileSchema = z.object({
    name: z.string().trim().min(2).max(150),
    phone: z.string().trim().max(30).nullable().optional(),
    city: z.string().trim().max(80).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    // Where patients pay: the clinic's own ZarinPal merchant and the card for transfers.
    zarinpal_merchant: z
        .string()
        .trim()
        .nullish()
        .refine((v) => !v || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v), 'کد پذیرنده زرین‌پال ۳۶ کاراکتر است.'),
    card_number: z
        .string()
        .nullish()
        .transform((v) => (v ? latinDigits(v).replace(/[\s-]/g, '') : null))
        .refine((v) => !v || /^\d{16}$/.test(v), 'شماره کارت ۱۶ رقم است.'),
    card_holder: z.string().trim().max(120).nullish(),
    // How amounts are typed and read in this clinic; stored amounts stay rials (decisions/0074).
    money_unit: z.enum(['toman', 'rial']).optional(),
    // Which screens the menu lists; display only, permissions stay as set (decisions/0126).
    menu_mode: z.enum(['full', 'simple']).optional(),
});

export async function updateProfile(user: AuthUser, input: unknown) {
    const p = parse(profileSchema, input);
    await db()
        .updateTable('clinics')
        .set({ name: p.name, phone: p.phone || null, city: p.city || null, address: p.address || null, zarinpal_merchant: p.zarinpal_merchant || null, card_number: p.card_number || null, card_holder: p.card_holder || null, ...(p.money_unit ? { money_unit: p.money_unit } : {}), ...(p.menu_mode ? { menu_mode: p.menu_mode } : {}), updated_at: new Date() })
        .where('id', '=', cid(user))
        .execute();
    await audit('clinic.updated', { type: 'clinic', id: cid(user) });
}

// ---- Staff ----

export async function listStaff(clinicId: number) {
    return db()
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['s.id', 's.role', 's.title', 's.is_clinician', 's.color', 's.is_active', 's.access_until', 'u.name', 'u.mobile', sql<number>`(u.password_hash IS NOT NULL OR u.core_linked_at IS NOT NULL)`.as('has_password')])
        .where('s.clinic_id', '=', clinicId)
        .orderBy('s.is_active', 'desc')
        .orderBy('u.name')
        .execute();
}

const mobile = z.string().transform((v) => normalizeMobile(v) ?? '').refine((v) => /^09\d{9}$/.test(v), 'شماره موبایل معتبر نیست.');
const staffSchema = z.object({
    name: z.string().trim().min(2).max(120),
    mobile,
    role: z.enum(STAFF_ROLE_KEYS as [Role, ...Role[]]),
    title: z.string().trim().max(120).nullable().optional(),
    is_clinician: z.boolean().default(false),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    /** Optional; empty keeps the current one. Only for accounts that work in this clinic alone. */
    password: z.preprocess((v) => (v === '' || v === null ? undefined : v), passwordField.optional()),
});

const PASSWORD_ELSEWHERE = 'این شخص در مطب دیگری هم کار می‌کند؛ رمز را خودش از «حساب من» تعیین می‌کند.';

/** What saving a staff member ended with: its id, and a note for the manager when Core did not take the password. */
export interface StaffSaved {
    id: number;
    notice: string | null;
}

/**
 * Add a person to the clinic. One account per mobile; an existing account just gains the job.
 * With CORE_SIGN_IN on, the person is also given (or matched to) their Core account
 * (`/users/ensure`) and a password typed here is set in Core, never here (decisions/0031). The
 * staff member is saved even when Core is away or refuses the password; `notice` says so.
 * Throws ValidationError for the form, 'password' when the person works in another clinic,
 * 'mobile' when already on the staff, 'role' for an owner added by a non-owner. Side effects: audit `staff.added`; see setPasswordInCore.
 */
export async function addStaff(user: AuthUser, input: unknown): Promise<StaffSaved> {
    const s = parse(staffSchema, input);
    const clinicId = cid(user);
    if (s.role === 'owner') assertOwnerMakesOwner(user);
    await assertMayGiveRole(user, null, null, s.role);
    if (s.password) await assertMaySetPasswordOf(user, null, s.role);
    const core = coreSignInEnabled();
    const { id, userId } = await transaction(async (tx) => {
        let u = await tx.selectFrom('users').select(['id']).where('mobile', '=', s.mobile).executeTakeFirst();
        if (!u) {
            const r = await tx.insertInto('users').values({ name: s.name, mobile: s.mobile }).executeTakeFirstOrThrow();
            u = { id: Number(r.insertId) };
        }
        if (s.password) {
            if (!(await managesPassword(tx, u.id, clinicId))) throw ValidationError.of('password', PASSWORD_ELSEWHERE);
            if (!core) await setPassword(u.id, s.password, tx, user.id);
        }
        const dup = await tx.selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('user_id', '=', u.id).executeTakeFirst();
        if (dup) throw ValidationError.of('mobile', 'این شخص قبلاً در همکاران مطب است.');
        const r = await tx.insertInto('staff').values({ clinic_id: clinicId, user_id: u.id, role: s.role, title: s.title || null, is_clinician: treatsPatients(s.role, s.is_clinician, null) ? 1 : 0, color: s.color || null }).executeTakeFirstOrThrow();
        const staffId = Number(r.insertId);
        await audit('staff.added', { type: 'staff', id: staffId }, { role: s.role }, tx);
        return { id: staffId, userId: u.id };
    });
    if (!core) return { id, notice: null };
    if (!s.password) {
        await ensureCoreLink(userId);
        return { id, notice: null };
    }
    return { id, notice: await corePasswordNotice(user, userId, s.password) };
}

/**
 * Whether a staff member treats patients and takes appointments (decisions/0205). The role «پزشک»
 * always does, so the form no longer asks it twice (owner's ask 2026-11-02). The clinic's manager
 * chooses, because a manager may or may not treat patients, and so does an assistant since
 * decisions/0312 (owner's go 2026-11-11: a photographer or hygienist is a treatment's provider, with
 * appointments and earnings but no doctor's powers, users.ts `isClinician`). Any other role does not.
 * The one exception keeps old data safe: a row already marked as treating keeps the mark while its
 * role stays the same, so no booked visit silently loses its doctor; changing the role clears it.
 * Input: the new role, the form's choice, and the role before the change (null for a new person).
 * No side effects.
 */
export function treatsPatients(role: Role, asked: boolean, previousRole: Role | null): boolean {
    if (role === 'clinician') return true;
    if (role === 'owner' || role === 'assistant') return asked;
    return asked && previousRole === role;
}

/**
 * Only an owner makes, changes or unmakes an owner: with customizable permissions another manager
 * may hold staff.manage, and the owner role carries every permission (decisions/0045).
 */
function assertOwnerMakesOwner(user: AuthUser): void {
    if (user.clinic?.role !== 'owner') throw ValidationError.of('role', 'فقط مدیر مطب می‌تواند نقش مدیر را بدهد یا بگیرد.');
}

/** Sets a staff member's password in Core after they were saved; a refusal becomes a note, not an error. */
async function corePasswordNotice(manager: AuthUser, userId: number, password: string): Promise<string | null> {
    try {
        return (await setPasswordInCore(userId, password, { ref: String(manager.id), name: manager.name })) === 'saved' ? null : PASSWORD_NOT_SAVED;
    } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        return `به همکاران مطب اضافه شد ولی رمز گذاشته نشد: ${e.errors.password ?? e.message}`;
    }
}

/**
 * Change a staff member's role, title, colour, active state and, optionally, password. With
 * CORE_SIGN_IN on the password is set in Core first: a refusal stops the whole change
 * (ValidationError 'password'); Core away saves the rest and returns a notice.
 * Throws HttpError 404 (not this clinic's), ValidationError 'role' (last active owner, or an owner's row changed by a non-owner), 'password'.
 * Side effects: audit `staff.updated`; see setPasswordInCore.
 */
export async function updateStaff(user: AuthUser, id: number, input: unknown): Promise<StaffSaved> {
    const s = parse(staffSchema.omit({ mobile: true, name: true }).extend({ is_active: z.boolean().default(true) }), input);
    const clinicId = cid(user);
    const row = await db().selectFrom('staff').select(['id', 'user_id', 'role']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    if (row.role === 'owner' || s.role === 'owner') assertOwnerMakesOwner(user);
    await assertMayGiveRole(user, row.id, row.role as Role, s.role);
    if (s.password) await assertMaySetPasswordOf(user, row.id, row.role as Role);
    if (row.role === 'owner' && (s.role !== 'owner' || !s.is_active)) {
        const owners = await db().selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('role', '=', 'owner').where('is_active', '=', 1).execute();
        if (owners.length <= 1) throw ValidationError.of('role', 'مطب باید دست‌کم یک مدیر فعال داشته باشد.');
    }
    if (s.password && !(await managesPassword(db(), row.user_id, clinicId))) throw ValidationError.of('password', PASSWORD_ELSEWHERE);
    const core = coreSignInEnabled();
    let notice: string | null = null;
    if (s.password && core) notice = (await setPasswordInCore(row.user_id, s.password, { ref: String(user.id), name: user.name })) === 'saved' ? null : PASSWORD_NOT_SAVED;
    await db().updateTable('staff').set({ role: s.role, title: s.title || null, is_clinician: treatsPatients(s.role, s.is_clinician, row.role as Role) ? 1 : 0, color: s.color || null, is_active: s.is_active ? 1 : 0 }).where('id', '=', id).execute();
    if (s.password && !core) await setPassword(row.user_id, s.password, db(), user.id);
    await audit('staff.updated', { type: 'staff', id }, { role: s.role, active: s.is_active });
    return { id, notice };
}

// ---- Resources (chairs, rooms, scanners) ----

// Kept in its own module so scheduling/needs.ts can read it without importing this one (an import cycle).
export { RESOURCE_KINDS } from './resourceKinds.js';
import { RESOURCE_KINDS } from './resourceKinds.js';

export async function listResources(clinicId: number) {
    return db().selectFrom('resources').selectAll().where('clinic_id', '=', clinicId).orderBy('sort').orderBy('id').execute();
}

const resourceSchema = z.object({ kind: z.enum(Object.keys(RESOURCE_KINDS) as [string, ...string[]]), name: z.string().trim().min(1).max(80), is_active: z.boolean().default(true) });

export async function saveResource(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const r = parse(resourceSchema, input);
    const clinicId = cid(user);
    if (id) {
        const res = await db().updateTable('resources').set({ kind: r.kind, name: r.name, is_active: r.is_active ? 1 : 0 }).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!Number(res.numUpdatedRows)) throw new HttpError(404);
        return id;
    }
    const ins = await db().insertInto('resources').values({ clinic_id: clinicId, kind: r.kind, name: r.name }).executeTakeFirstOrThrow();
    return Number(ins.insertId);
}

// ---- Weekly hours ----

export async function weeklyHours(clinicId: number) {
    const rows = await db().selectFrom('working_hours').selectAll().where('clinic_id', '=', clinicId).orderBy('owner_type').orderBy('owner_id').orderBy('weekday').orderBy('start_min').execute();
    return rows.map((r) => ({ id: r.id, owner_type: r.owner_type, owner_id: r.owner_id, weekday: r.weekday, start: hhmm(r.start_min), end: hhmm(r.end_min) }));
}

const hoursSchema = z.object({
    owner_type: z.enum(['staff', 'resource']),
    owner_id: z.coerce.number().int().positive(),
    rows: z
        .array(z.object({ weekday: z.coerce.number().int().min(0).max(6), start: z.string(), end: z.string() }))
        .max(40),
});

/** Replace one clinician's (or resource's) week. */
export async function saveHours(user: AuthUser, input: unknown): Promise<void> {
    const h = parse(hoursSchema, input);
    const clinicId = cid(user);
    const table = h.owner_type === 'staff' ? 'staff' : 'resources';
    const owner = await db().selectFrom(table).select('id').where('id', '=', h.owner_id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!owner) throw new HttpError(404);
    const rows = h.rows.map((r, i) => {
        const start = parseHhmm(r.start);
        const end = parseHhmm(r.end);
        if (start === null) throw ValidationError.of(`rows.${i}.start`, 'ساعت معتبر نیست.');
        if (end === null || end <= start) throw ValidationError.of(`rows.${i}.end`, 'پایان باید بعد از شروع باشد.');
        return { weekday: r.weekday, start_min: start, end_min: end };
    });
    rows.forEach((a, i) => rows.forEach((b, j) => {
        if (i < j && a.weekday === b.weekday && a.start_min < b.end_min && b.start_min < a.end_min) throw ValidationError.of(`rows.${j}.start`, 'این بازه با بازه دیگری در همین روز هم‌پوشانی دارد.');
    }));
    await transaction(async (tx) => {
        await tx.deleteFrom('working_hours').where('clinic_id', '=', clinicId).where('owner_type', '=', h.owner_type).where('owner_id', '=', h.owner_id).execute();
        if (rows.length) await tx.insertInto('working_hours').values(rows.map((r) => ({ clinic_id: clinicId, owner_type: h.owner_type, owner_id: h.owner_id, ...r }))).execute();
        await audit('hours.saved', { type: h.owner_type, id: h.owner_id }, { rows: rows.length }, tx);
    });
}

// ---- Closures ----

export async function upcomingBlocks(clinicId: number) {
    const rows = await db().selectFrom('schedule_blocks').selectAll().where('clinic_id', '=', clinicId).where('ends_at', '>', new Date()).orderBy('starts_at').limit(100).execute();
    return rows.map((b) => ({ id: b.id, owner_type: b.owner_type, owner_id: b.owner_id, from_day: localDate(b.starts_at), from: hhmm(localMinutes(b.starts_at)), to_day: localDate(b.ends_at), to: hhmm(localMinutes(b.ends_at)), reason: b.reason }));
}

const blockSchema = z.object({
    owner_type: z.enum(['clinic', 'staff', 'resource']),
    owner_id: z.coerce.number().int().positive().nullable().optional(),
    from_day: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
    from: z.string().default('00:00'),
    to_day: z.string().refine(isIsoDate, 'تاریخ معتبر نیست.'),
    to: z.string().default('23:59'),
    reason: z.string().trim().max(200).nullable().optional(),
});

/** Close the clinic, a clinician or a chair for a period. Existing appointments stay; the calendar flags them. */
export async function addBlock(user: AuthUser, input: unknown): Promise<number> {
    const b = parse(blockSchema, input);
    const from = parseHhmm(b.from);
    const to = parseHhmm(b.to);
    if (from === null) throw ValidationError.of('from', 'ساعت معتبر نیست.');
    if (to === null) throw ValidationError.of('to', 'ساعت معتبر نیست.');
    const startsAt = zonedInstant(b.from_day, from);
    const endsAt = zonedInstant(b.to_day, to === 23 * 60 + 59 ? 1440 : to);
    if (endsAt <= startsAt) throw ValidationError.of('to_day', 'پایان باید بعد از شروع باشد.');
    if (b.owner_type !== 'clinic' && !b.owner_id) throw ValidationError.of('owner_id', 'شخص یا یونیت را انتخاب کنید.');
    if (b.owner_type !== 'clinic' && !(await ownsBlockOwner(cid(user), b.owner_type, b.owner_id!))) throw ValidationError.of('owner_id', 'شخص یا یونیت پیدا نشد.');
    const r = await db()
        .insertInto('schedule_blocks')
        .values({ clinic_id: cid(user), owner_type: b.owner_type, owner_id: b.owner_type === 'clinic' ? null : b.owner_id!, starts_at: startsAt, ends_at: endsAt, reason: b.reason || null, created_by: user.id })
        .executeTakeFirstOrThrow();
    await audit('block.added', { type: 'schedule_block', id: Number(r.insertId) }, { from: b.from_day, to: b.to_day });
    return Number(r.insertId);
}

/** The clinician or chair a block closes is this clinic's own (decisions/0044). */
async function ownsBlockOwner(clinicId: number, type: 'staff' | 'resource', id: number): Promise<boolean> {
    const table = type === 'staff' ? 'staff' : 'resources';
    return !!(await db().selectFrom(table).select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst());
}

export async function removeBlock(user: AuthUser, id: number): Promise<void> {
    const r = await db().deleteFrom('schedule_blocks').where('id', '=', id).where('clinic_id', '=', cid(user)).executeTakeFirst();
    if (!Number(r.numDeletedRows)) throw new HttpError(404);
    await audit('block.removed', { type: 'schedule_block', id });
}

// ---- Appointment types and quotas ----

export async function listTypes(clinicId: number) {
    return db().selectFrom('appointment_types').selectAll().where('clinic_id', '=', clinicId).orderBy('sort').orderBy('name').execute();
}

const typeSchema = z.object({
    // Optional on a new type, like a process's code (owner's report 2026-11-09: a doctor naming a visit in
    // Persian left the English code empty and could not save); one is made up when it is missing.
    code: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _').optional()),
    name: z.string().trim().min(2).max(80),
    duration_min: z.coerce.number().int().min(5).max(480),
    buffer_min: z.coerce.number().int().min(0).max(120).default(0),
    needs_clinician: z.boolean().default(true),
    resource_kind: z.enum(Object.keys(RESOURCE_KINDS) as [string, ...string[]]).nullable().optional(),
    self_bookable: z.boolean().default(false),
    fee: z.coerce.number().int().min(0).max(MAX_AMOUNT_RIALS).default(0),
    is_heavy: z.boolean().default(false),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    is_active: z.boolean().default(true),
    sort: z.coerce.number().int().min(0).max(999).default(0),
    needs: needsSchema,
    // The visit waits for the patient's lab order (decisions/0111).
    needs_lab: z.boolean().default(false),
    /** The treatment that owns it (decisions/0209); null is a general type; left out keeps it as it is. */
    service_id: z.coerce.number().int().positive().nullable().optional(),
});

/** The first `type_<n>` the clinic has not used, for a type made without a code. */
async function freeTypeCode(clinicId: number): Promise<string> {
    const used = new Set((await db().selectFrom('appointment_types').select('code').where('clinic_id', '=', clinicId).execute()).map((r) => r.code));
    let n = used.size + 1;
    while (used.has(`type_${n}`)) n++;
    return `type_${n}`;
}

/**
 * Add or change an appointment type. Its code never changes, because processes refer to it; a new type
 * without one gets `type_<n>`. `service_id` makes it a treatment's own type, edited on that treatment's
 * page (decisions/0209); null makes it general.
 * Throws 404 for another clinic's type, 422 for a bad field, a used code or another clinic's treatment.
 * Side effect: audit `appointment_type.created` / `.updated`.
 */
export async function saveType(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const t = parse(typeSchema, input);
    const clinicId = cid(user);
    if (t.service_id) {
        const owner = await db().selectFrom('services').select('id').where('id', '=', t.service_id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!owner) throw ValidationError.of('service_id', 'این درمان پیدا نشد.');
    }
    const values = {
        ...(t.service_id === undefined ? {} : { service_id: t.service_id }), name: t.name, duration_min: t.duration_min, buffer_min: t.buffer_min, needs_clinician: t.needs_clinician ? 1 : 0, resource_kind: t.resource_kind || null, self_bookable: t.self_bookable ? 1 : 0, fee: t.fee, is_heavy: t.is_heavy ? 1 : 0, color: t.color || null, is_active: t.is_active ? 1 : 0, sort: t.sort, needs: toJson(t.needs), needs_lab: t.needs_lab ? 1 : 0 };
    if (id) {
        // The code is what processes refer to, so it never changes.
        const r = await db().updateTable('appointment_types').set(values).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw new HttpError(404);
        await audit('appointment_type.updated', { type: 'appointment_type', id }, values);
        return id;
    }
    const code = t.code ?? (await freeTypeCode(clinicId));
    const dup = await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).where('code', '=', code).executeTakeFirst();
    if (dup) throw ValidationError.of('code', 'این کد قبلاً استفاده شده است.');
    const r = await db().insertInto('appointment_types').values({ clinic_id: clinicId, code, ...values }).executeTakeFirstOrThrow();
    await audit('appointment_type.created', { type: 'appointment_type', id: Number(r.insertId) }, { code });
    return Number(r.insertId);
}

export const RULE_KINDS = { max_per_day: 'حداکثر در روز', max_per_session: 'حداکثر در هر شیفت (صبح/عصر)', max_consecutive_heavy: 'حداکثر کار سنگین پشت‌سرهم' } as const;

export async function listRules(clinicId: number) {
    return db().selectFrom('capacity_rules').selectAll().where('clinic_id', '=', clinicId).orderBy('id').execute();
}

const ruleSchema = z.object({
    kind: z.enum(Object.keys(RULE_KINDS) as [keyof typeof RULE_KINDS, ...Array<keyof typeof RULE_KINDS>]),
    appointment_type_id: z.coerce.number().int().positive().nullable().optional(),
    clinician_id: z.coerce.number().int().positive().nullable().optional(),
    max_count: z.coerce.number().int().min(1).max(100),
});

export async function addRule(user: AuthUser, input: unknown): Promise<number> {
    const r = parse(ruleSchema, input);
    const clinicId = cid(user);
    if (r.kind !== 'max_consecutive_heavy' && !r.appointment_type_id) throw ValidationError.of('appointment_type_id', 'نوع نوبت را انتخاب کنید.');
    if (r.appointment_type_id) {
        const t = await db().selectFrom('appointment_types').select('id').where('id', '=', r.appointment_type_id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!t) throw ValidationError.of('appointment_type_id', 'نوع نوبت معتبر نیست.');
    }
    if (r.clinician_id) {
        const s = await db().selectFrom('staff').select('id').where('id', '=', r.clinician_id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!s) throw ValidationError.of('clinician_id', 'پزشک معتبر نیست.');
    }
    const ins = await db()
        .insertInto('capacity_rules')
        .values({ clinic_id: clinicId, kind: r.kind, appointment_type_id: r.kind === 'max_consecutive_heavy' ? null : r.appointment_type_id ?? null, clinician_id: r.clinician_id ?? null, max_count: r.max_count })
        .executeTakeFirstOrThrow();
    await audit('capacity_rule.added', { type: 'capacity_rule', id: Number(ins.insertId) }, r);
    return Number(ins.insertId);
}

export async function removeRule(user: AuthUser, id: number): Promise<void> {
    const r = await db().deleteFrom('capacity_rules').where('id', '=', id).where('clinic_id', '=', cid(user)).executeTakeFirst();
    if (!Number(r.numDeletedRows)) throw new HttpError(404);
    await audit('capacity_rule.removed', { type: 'capacity_rule', id });
}
