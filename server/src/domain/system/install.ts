/**
 * First install and new clinics. The hosted service runs many clinics; each starts with the
 * starter set (starter.ts). A clinic is created by the installer, by the platform admin, or by a
 * doctor from the web with an invite grant from Ortho Core (multiClinic/signup.ts).
 *
 * Guarantees: a clinic, its owner's staff row and its starter set are created together or not at
 * all. Never: change an existing user's name, password or Ortho link here.
 */
import { db, sql, transaction, type Conn } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { passwordField, setPassword } from '../identity/passwords.js';
import { branchListSchema, DEFAULT_BRANCHES, normalizeBranches } from '../clinic/branches.js';
import { addReadySet } from '../services/generalSet.js';
import { seedClinic } from './starter.js';

/** True on a server with no users yet (the installer runs). */
export async function needsInstall(): Promise<boolean> {
    const u = await db().selectFrom('users').select('id').limit(1).executeTakeFirst();
    return !u;
}

/**
 * The web installer's first clinic: made only while the server has no users, checked again under a
 * named lock, so two posts with the install key at the same moment cannot both make an owner who
 * is also the hosted service's platform admin (security audit 2026-11-09).
 * Throws HttpError 404 when the server is already installed, and what createClinic throws.
 */
export async function installFirstClinic(input: unknown): Promise<{ clinicId: number; userId: number }> {
    return db()
        .connection()
        .execute(async (c) => {
            await sql`SELECT GET_LOCK('ortho_clinic_install', 10)`.execute(c);
            try {
                if (await c.selectFrom('users').select('id').limit(1).executeTakeFirst()) throw new HttpError(404);
                return await createClinic(input, { platformAdmin: true }, c);
            } finally {
                await sql`SELECT RELEASE_LOCK('ortho_clinic_install')`.execute(c);
            }
        });
}

export const clinicSchema = z.object({
    clinic_name: z.string().trim().min(2).max(150),
    owner_name: z.string().trim().min(2).max(120),
    owner_mobile: z.string().transform((v) => normalizeMobile(v) ?? '').refine((v) => v !== '', 'شماره موبایل معتبر نیست.'),
    /** Signs the owner in without SMS. Optional for clinics added later by the platform admin. */
    owner_password: passwordField.optional(),
    /** The owner is also the clinic's doctor (the pilot clinic: one clinician, one chair). */
    owner_is_clinician: z.boolean().default(true),
    /**
     * «چه درمان‌هایی انجام می‌دهید؟» (decisions/0280): the practice's branches; orthodontics only when listed.
     * Absent (the CLI, older callers) keeps what every clinic had: general and orthodontics.
     */
    branches: branchListSchema.optional(),
});

/**
 * Create a clinic and its owner: an existing user with that mobile becomes the owner, otherwise a
 * new user is made. Input: clinicSchema. Runs in the caller's transaction when given one.
 * Throws ValidationError for bad input. Side effects: the starter set of its branches; audit `clinic.created`.
 */
export async function createClinic(input: unknown, opts: { platformAdmin?: boolean } = {}, conn: Conn = db()): Promise<{ clinicId: number; userId: number }> {
    const c = parse(clinicSchema, input);
    return transaction(async (tx) => {
        const branches = normalizeBranches(c.branches ?? DEFAULT_BRANCHES);
        const ortho = branches.includes('ortho');
        const r = await tx.insertInto('clinics').values({ name: c.clinic_name, branches: JSON.stringify(branches) }).executeTakeFirstOrThrow();
        const clinicId = Number(r.insertId);
        let user = await tx.selectFrom('users').select('id').where('mobile', '=', c.owner_mobile).executeTakeFirst();
        if (!user) {
            const u = await tx.insertInto('users').values({ name: c.owner_name, mobile: c.owner_mobile, is_platform_admin: opts.platformAdmin ? 1 : 0 }).executeTakeFirstOrThrow();
            user = { id: Number(u.insertId) };
            if (c.owner_password) await setPassword(user.id, c.owner_password, tx, null);
        }
        const s = await tx.insertInto('staff').values({ clinic_id: clinicId, user_id: user.id, role: 'owner', title: c.owner_is_clinician && ortho ? 'متخصص ارتودنسی' : null, is_clinician: c.owner_is_clinician ? 1 : 0, color: '#6366f1' }).executeTakeFirstOrThrow();
        await seedClinic(tx, clinicId, user.id, c.owner_is_clinician ? Number(s.insertId) : null, branches);
        // The ready treatments of the other branches, as drafts without prices (generalSet.ts).
        if (branches.some((b) => b !== 'general' && b !== 'ortho')) await addReadySet(tx, clinicId, user.id, branches);
        await audit('clinic.created', { type: 'clinic', id: clinicId }, { name: c.clinic_name }, tx);
        return { clinicId, userId: user.id };
    }, conn);
}
