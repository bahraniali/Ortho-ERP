/**
 * «پزشکان همکار» (decisions/0283, owner's ask 2026-11-09): the doctors a clinic writes letters to, so a letter's
 * «به:» is picked from a list instead of typed each time, and the verified doctors of Ortho.ir's public directory
 * (doctors who use Ortho's apps) are offered beside them.
 *
 * Rules:
 * - one list per clinic; a doctor the clinic sends a letter to is added to it (or refreshed) when the letter is
 *   sent, so the list fills itself;
 * - a colleague is never deleted, only archived: letters were written to them;
 * - Ortho.ir is asked only with at least two letters typed, through the signed-in person's own clinic-app call;
 *   when it is off or does not answer, the clinic's own list still answers and the reason is returned;
 * - a doctor picked from Ortho.ir is saved with their directory id; their mobile is not public, so the clinic
 *   types it once.
 * Never: read or change another clinic's list; send a patient's details to Ortho.ir (only the typed search words).
 */
import { db, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { OrthoIrAppError, orthoIrAppEnabled, searchOrthoIrDoctors, type OrthoIrState } from '../ortho/orthoIrApp.js';

/** A colleague as the list and the letter's picker show them. */
export interface Colleague {
    id: number;
    name: string;
    specialty: string | null;
    city: string | null;
    mobile: string | null;
    address: string | null;
    note: string | null;
    ortho_id: string | null;
    last_letter_at: string | null;
}

/** A doctor of Ortho.ir's directory, offered in the picker; `colleague_id` when the clinic already saved them. */
export interface OrthoDoctor {
    ortho_id: string;
    name: string;
    city: string | null;
    medical_code: string | null;
    profile_url: string | null;
    colleague_id: number | null;
}

const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

export const colleagueSchema = z.object({
    name: z.string({ message: 'نام پزشک را بنویسید.' }).trim().min(2, 'نام پزشک را بنویسید.').max(150),
    specialty: text(100),
    city: text(80),
    mobile: z
        .string()
        .nullish()
        .transform((v) => (v ? normalizeMobile(v) ?? 'bad' : null))
        .refine((v) => v !== 'bad', 'شمارهٔ همراه درست نیست.'),
    address: text(300),
    note: text(500),
    ortho_id: text(64),
});

const COLUMNS = ['id', 'name', 'specialty', 'city', 'mobile', 'address', 'note', 'ortho_id', 'last_letter_at'] as const;

function view(r: { id: number; name: string; specialty: string | null; city: string | null; mobile: string | null; address: string | null; note: string | null; ortho_id: string | null; last_letter_at: Date | null }): Colleague {
    return { ...r, last_letter_at: r.last_letter_at ? new Date(r.last_letter_at).toISOString() : null };
}

/**
 * The clinic's colleagues, those written to most recently first. `q` narrows by part of the name, specialty or
 * city. At most `limit`. No side effects.
 */
export async function listColleagues(clinicId: number, q = '', limit = 200): Promise<Colleague[]> {
    let query = db().selectFrom('colleague_doctors').select(COLUMNS).where('clinic_id', '=', clinicId).where('archived_at', 'is', null);
    const words = q.trim();
    if (words) query = query.where((eb) => eb.or([eb('name', 'like', `%${words}%`), eb('specialty', 'like', `%${words}%`), eb('city', 'like', `%${words}%`)]));
    const rows = await query.orderBy('last_letter_at', 'desc').orderBy('name').limit(limit).execute();
    return rows.map(view);
}

async function ownColleague(clinicId: number, id: number): Promise<void> {
    const row = await db().selectFrom('colleague_doctors').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) throw new HttpError(404);
}

/**
 * Add a colleague (`id` null) or change one. Result: the colleague's id. Throws ValidationError naming the field,
 * 404 for another clinic's colleague. A doctor picked from Ortho.ir who is already on the list is not added twice.
 * Side effects: audit `colleague.saved`.
 */
export async function saveColleague(user: AuthUser, id: number | null, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(colleagueSchema, input);
    if (id) {
        await ownColleague(clinicId, id);
        await db().updateTable('colleague_doctors').set(v).where('id', '=', id).execute();
    } else {
        const known = v.ortho_id ? await db().selectFrom('colleague_doctors').select('id').where('clinic_id', '=', clinicId).where('ortho_id', '=', v.ortho_id).executeTakeFirst() : undefined;
        if (known) {
            await db().updateTable('colleague_doctors').set({ ...v, archived_at: null }).where('id', '=', known.id).execute();
            id = known.id;
        } else id = Number((await db().insertInto('colleague_doctors').values({ ...v, clinic_id: clinicId, created_by: user.id }).executeTakeFirstOrThrow()).insertId);
    }
    await audit('colleague.saved', { type: 'clinic', id: clinicId }, { colleague: id });
    return id;
}

/** Take a colleague off the list; letters to them stay as they are. Throws 404 for another clinic's. Side effects: audit `colleague.archived`. */
export async function archiveColleague(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await ownColleague(clinicId, id);
    await db().updateTable('colleague_doctors').set({ archived_at: new Date() }).where('id', '=', id).execute();
    await audit('colleague.archived', { type: 'clinic', id: clinicId }, { colleague: id });
}

/**
 * Keep the recipient of a sent letter on the list (decisions/0283): the colleague of that name is brought back
 * and marked as written to now, a missing specialty or mobile filled in; an unknown name is added. Run inside the
 * letter's sending transaction. No audit (the letter's own `letter.sent` says it).
 */
export async function rememberRecipient(tx: Conn, clinicId: number, r: { name: string | null; specialty: string | null; mobile: string | null }): Promise<void> {
    if (!r.name) return;
    const known = await tx.selectFrom('colleague_doctors').select(['id', 'specialty', 'mobile']).where('clinic_id', '=', clinicId).where('name', '=', r.name).orderBy('archived_at').executeTakeFirst();
    if (known) {
        await tx
            .updateTable('colleague_doctors')
            .set({ last_letter_at: new Date(), archived_at: null, specialty: known.specialty ?? r.specialty, mobile: known.mobile ?? r.mobile })
            .where('id', '=', known.id)
            .execute();
    } else await tx.insertInto('colleague_doctors').values({ clinic_id: clinicId, name: r.name, specialty: r.specialty, mobile: r.mobile, last_letter_at: new Date() }).execute();
}

/**
 * What the letter's «به:» picker offers for the typed words: the clinic's colleagues, and Ortho.ir's verified
 * doctors when the words are at least two letters and Ortho.ir is connected. `ortho_state` says why Ortho.ir's
 * part is empty (off, no account, not reachable…), null when it answered. No side effects in the clinic.
 */
export async function findRecipients(user: AuthUser, q: string): Promise<{ colleagues: Colleague[]; ortho: OrthoDoctor[]; ortho_state: OrthoIrState | null }> {
    const clinicId = user.clinic!.clinicId;
    const words = q.trim();
    const colleagues = await listColleagues(clinicId, words, 8);
    if (words.length < 2) return { colleagues, ortho: [], ortho_state: null };
    if (!orthoIrAppEnabled()) return { colleagues, ortho: [], ortho_state: 'off' };
    try {
        const found = await searchOrthoIrDoctors({ userId: user.id }, words);
        const saved = new Map((await listColleagues(clinicId)).filter((c) => c.ortho_id).map((c) => [c.ortho_id!, c.id]));
        const ortho = found.slice(0, 8).map((d) => ({ ortho_id: d.id, name: d.name, city: d.city ?? null, medical_code: d.medicalCode ?? null, profile_url: d.profileUrl ?? null, colleague_id: saved.get(d.id) ?? null }));
        return { colleagues, ortho, ortho_state: null };
    } catch (e) {
        if (e instanceof OrthoIrAppError) return { colleagues, ortho: [], ortho_state: e.state };
        // Ortho.ir refused the search for this person: their own list still answers.
        if (e instanceof ValidationError) return { colleagues, ortho: [], ortho_state: 'forbidden' };
        throw e;
    }
}
