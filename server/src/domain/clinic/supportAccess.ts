/**
 * «دسترسی موقت پشتیبانی» (phase 11.8, decisions/0123): the clinic's owner lets a person from Ortho's
 * support into the clinic for a few hours to look at a problem, and takes it back at any time.
 *
 * Rules it guarantees:
 * - only an owner gives or takes it back; at most 72 hours at a time, renewed by giving it again;
 * - the person gets the fixed `support` role: sees records, calendar, tasks, stock, reports and the
 *   audit log, and changes nothing (roles.ts; a clinic cannot widen it);
 * - access ends by itself at `access_until`: sign-in ignores the row after it (users.ts);
 * - every page the person opens is audited as for any staff (`patient.viewed`…), under their name.
 * Never: turn an existing staff member into support, or give support without an end.
 */
import { db, transaction } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { coreSignInEnabled, ensureCoreLink } from '../identity/coreSignIn.js';
import type { AuthUser } from '../identity/users.js';

/** The longest one grant runs: a working day and a half on each side of a night. */
export const MAX_SUPPORT_HOURS = 72;

const grantSchema = z.object({
    name: z.string().trim().min(2, 'نام را بنویسید.').max(120),
    mobile: z.string().transform((v) => normalizeMobile(v) ?? '').refine((v) => /^09\d{9}$/.test(v), 'شماره موبایل معتبر نیست.'),
    hours: z.coerce.number().int().min(1, 'دست‌کم یک ساعت.').max(MAX_SUPPORT_HOURS, `حداکثر ${MAX_SUPPORT_HOURS} ساعت.`),
});

function ownerClinic(user: AuthUser): number {
    if (user.clinic?.role !== 'owner') throw ValidationError.of('mobile', 'فقط مدیر مطب می‌تواند دسترسی پشتیبانی بدهد یا بگیرد.');
    return user.clinic.clinicId;
}

/**
 * Give (or renew) temporary support access. Result: the staff id and the end time. Throws
 * ValidationError 'mobile' (not an owner, a bad number, or a person already on the staff in another
 * role), 'hours'. Side effects: a user and a staff row when new; audit `support.granted`; with
 * CORE_SIGN_IN the account is linked to Core so the person signs in with their Ortho password.
 */
export async function grantSupport(user: AuthUser, input: unknown): Promise<{ staffId: number; until: Date }> {
    const clinicId = ownerClinic(user);
    const v = parse(grantSchema, input);
    const until = new Date(Date.now() + v.hours * 3600_000);
    const { staffId, userId } = await transaction(async (tx) => {
        let u = await tx.selectFrom('users').select('id').where('mobile', '=', v.mobile).executeTakeFirst();
        if (!u) u = { id: Number((await tx.insertInto('users').values({ name: v.name, mobile: v.mobile }).executeTakeFirstOrThrow()).insertId) };
        const row = await tx.selectFrom('staff').select(['id', 'role']).where('clinic_id', '=', clinicId).where('user_id', '=', u.id).executeTakeFirst();
        if (row && row.role !== 'support') throw ValidationError.of('mobile', 'این شخص در همکاران مطب است؛ دسترسی موقت برای کسی است که در مطب کار نمی‌کند.');
        let id = row?.id;
        if (id) await tx.updateTable('staff').set({ is_active: 1, access_until: until }).where('id', '=', id).execute();
        else id = Number((await tx.insertInto('staff').values({ clinic_id: clinicId, user_id: u.id, role: 'support', title: 'پشتیبانی ارتو', is_clinician: 0, color: null, access_until: until }).executeTakeFirstOrThrow()).insertId);
        await audit('support.granted', { type: 'staff', id }, { hours: v.hours, until: until.toISOString() }, tx);
        return { staffId: id, userId: u.id };
    });
    if (coreSignInEnabled()) await ensureCoreLink(userId);
    return { staffId, until };
}

/** End a support access now. Throws HttpError 404 (not this clinic's support), ValidationError (not an owner). Audited `support.revoked`. */
export async function revokeSupport(user: AuthUser, staffId: number): Promise<void> {
    const clinicId = ownerClinic(user);
    const r = await db().updateTable('staff').set({ is_active: 0, access_until: new Date() }).where('id', '=', staffId).where('clinic_id', '=', clinicId).where('role', '=', 'support').executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw new HttpError(404);
    await audit('support.revoked', { type: 'staff', id: staffId }, {});
}
