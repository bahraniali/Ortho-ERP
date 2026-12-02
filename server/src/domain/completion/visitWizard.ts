/**
 * «ثبت گروهی» (phase 5.2, decisions/0083): the completion engine's wizard for visits left without
 * actions. One card per visit, in a row: the patient, the visit's day, what the last two sessions
 * did, and a prefilled way to write it («مثل دفعهٔ قبل» or a note), alone or for several cards at
 * once, plus a count of recorded and unrecorded visits per day.
 *
 * Rules (owner's design 2026-10-27): only visits that are a gap the person owns (gaps.ts), so a
 * doctor writes their own patients and an assistant writes for the doctors; the session is opened
 * late (openLateSession) and stays a draft for the doctor to sign, like any session; «مثل دفعهٔ قبل»
 * copies the latest earlier session of the same treatment through today's catalogue.
 * Never: sign a session, or write a visit the person does not own.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, isIsoDate, localDate, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { cleanDetails, NOTE } from '../clinical/catalogue.js';
import { treatmentTemplates } from '../clinical/treatmentTemplates.js';
import { actionOffer, offeredActions } from '../services/ownActions.js';
import { activeTreatments, addActions, openLateSession, readDetails, sessionActions, type TreatmentChoice } from '../clinical/sessions.js';
import type { AuthUser } from '../identity/users.js';
import { myGaps, ownsGap, type Gap } from './gaps.js';

/** How many cards one page holds; the rest come once these are written. */
const PAGE = 40;

/** A past session as the card shows it. */
interface PastSession { day: string; service: string | null; lines: string[] }

/** One card of the wizard. */
export interface VisitCard { gap: Gap; treatments: TreatmentChoice[]; previous: PastSession[] }

/** The latest sessions with actions of a patient before a day, newest first. */
async function pastSessions(clinicId: number, patientId: number, before: IsoDate, treatmentId: number | null, limit: number) {
    let q = db()
        .selectFrom('clinical_sessions as s')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .leftJoin('patient_treatments as t', 't.id', 's.treatment_id')
        .leftJoin('services as sv', 'sv.id', 't.service_id')
        .select(['s.id', 'v.day', 'sv.name as service'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.patient_id', '=', patientId)
        .where('v.day', '<', before)
        .where((eb) => eb.exists(eb.selectFrom('clinical_actions as a').select('a.id').whereRef('a.session_id', '=', 's.id').where('a.removed_at', 'is', null)));
    if (treatmentId !== undefined && treatmentId !== null) q = q.where('s.treatment_id', '=', treatmentId);
    return q.orderBy('v.day', 'desc').orderBy('s.id', 'desc').limit(limit).execute();
}

const filterSchema = z.object({ day: z.string().refine(isIsoDate).optional(), staff_id: z.coerce.number().int().positive().optional() });

/**
 * The cards for this person, newest visit first, narrowed to a day or a doctor when asked, and the
 * doctors those visits belong to (for the filter). No side effects.
 */
export async function visitCards(user: AuthUser, filter: unknown): Promise<{ cards: VisitCard[]; total: number; doctors: Array<{ id: number; name: string }> }> {
    const clinicId = user.clinic!.clinicId;
    const f = parse(filterSchema, filter);
    const all = (await myGaps(user)).gaps.filter((g) => g.type === 'visit_unrecorded');
    const picked = all.filter((g) => (!f.day || g.day === f.day) && (!f.staff_id || g.staff_id === f.staff_id));
    const cards = await Promise.all(
        picked.slice(0, PAGE).map(async (gap): Promise<VisitCard> => {
            const [treatments, past] = await Promise.all([activeTreatments(db(), clinicId, gap.patient.id), pastSessions(clinicId, gap.patient.id, gap.day!, null, 2)]);
            const previous = await Promise.all(past.map(async (s) => ({ day: s.day, service: s.service, lines: (await sessionActions(clinicId, s.id)).map((a) => a.text) })));
            return { gap, treatments, previous };
        }),
    );
    const staffIds = [...new Set(all.flatMap((g) => (g.staff_id ? [g.staff_id] : [])))];
    const doctors = staffIds.length ? await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.id', 'in', staffIds).orderBy('u.name').execute() : [];
    return { cards, total: picked.length, doctors };
}

/**
 * Recorded and unrecorded done visits per day over the last `days` days, among the visits this person
 * owns as gaps would give them («۸ ثبت شده، ۲ ثبت نشده»), newest day first, days without visits left
 * out. No side effects.
 */
export async function dayReport(user: AuthUser, days = 14): Promise<Array<{ day: string; recorded: number; unrecorded: number }>> {
    const clinicId = user.clinic!.clinicId;
    const rows = await db()
        .selectFrom('visits as v')
        .leftJoin('appointments as a', 'a.id', 'v.appointment_id')
        .select((eb) => [
            'v.id',
            'v.day',
            eb.fn.coalesce('v.clinician_id', 'a.clinician_id').as('staff_id'),
            eb.exists(eb.selectFrom('clinical_sessions as s').innerJoin('clinical_actions as ca', 'ca.session_id', 's.id').select('ca.id').whereRef('s.visit_id', '=', 'v.id').where('ca.removed_at', 'is', null)).as('recorded'),
        ])
        .where('v.clinic_id', '=', clinicId)
        .where('v.status', '=', 'done')
        .where('v.day', '>', addDays(localDate(), -days))
        .where((eb) => eb.or([eb('v.clinician_id', 'is not', null), eb('a.clinician_id', 'is not', null)]))
        .execute();
    const byDay = new Map<string, { day: string; recorded: number; unrecorded: number }>();
    for (const r of rows) {
        // The same owner rule as the gaps, so the report and the cards count the same visits.
        const asGap: Gap = { key: '', type: 'visit_unrecorded', patient: { id: 0, name: '' }, day: r.day, detail: '', staff_id: r.staff_id == null ? null : Number(r.staff_id), ref: {} };
        if (!ownsGap(user, asGap)) continue;
        const d = byDay.get(r.day) ?? byDay.set(r.day, { day: r.day, recorded: 0, unrecorded: 0 }).get(r.day)!;
        if (Number(r.recorded)) d.recorded++;
        else d.unrecorded++;
    }
    return [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day));
}

const recordSchema = z.object({
    treatment_id: z.coerce.number().int().positive().nullable().optional(),
    mode: z.enum(['previous', 'note']),
    text: z.string().trim().max(2000).optional(),
});

/** This person's unrecorded visits by visit id. */
async function ownedVisitGaps(user: AuthUser): Promise<Map<number, Gap>> {
    return new Map((await myGaps(user)).gaps.flatMap((g) => (g.type === 'visit_unrecorded' && g.ref.visit_id ? [[g.ref.visit_id, g] as const] : [])));
}

/** The treatment a card writes for: the one chosen, else the patient's only active one, else none. */
async function treatmentFor(user: AuthUser, gap: Gap, chosen: number | null | undefined): Promise<number | null> {
    if (chosen) return chosen;
    const active = await activeTreatments(db(), user.clinic!.clinicId, gap.patient.id);
    if (active.length > 1) throw ValidationError.of('treatment_id', 'درمان این ویزیت را انتخاب کنید.');
    return active[0]?.id ?? null;
}

/** The actions of the latest earlier session of the treatment, through what the treatment offers today (decisions/0288). */
async function previousActions(clinicId: number, gap: Gap, treatmentId: number | null) {
    const [last] = await pastSessions(clinicId, gap.patient.id, gap.day!, treatmentId, 1);
    if (!last) throw ValidationError.of('mode', 'جلسهٔ قبلی برای تکرار نیست؛ یادداشت بنویسید یا جلسه را باز کنید.');
    const [own, rows] = await Promise.all([treatmentTemplates(db(), clinicId, treatmentId), db().selectFrom('clinical_actions').select(['code', 'details']).where('session_id', '=', last.id).where('removed_at', 'is', null).orderBy('sort').execute()]);
    const offered = offeredActions(await actionOffer(db(), clinicId, own.actions, null));
    const actions = rows.flatMap((r) => {
        const def = offered.find((x) => x.code === r.code);
        return def ? [{ code: r.code, details: cleanDetails(def, readDetails(r.details), { partial: true }).data as Record<string, unknown> }] : [];
    });
    if (!actions.length) throw ValidationError.of('mode', 'کارهای درمانی جلسهٔ قبل دیگر در فهرست مطب نیستند.');
    return actions;
}

/**
 * Write one card: open the visit's session late and add the previous session's actions or a note.
 * Inputs: the visit id; `mode` previous | note, `text` for a note, `treatment_id` when the patient has
 * more than one active treatment. Result: the session id, a draft for the doctor's signature. Throws
 * 404 (not this person's gap; `owned` lets a batch pass the gaps it read once), ValidationError 'mode', 'text', 'treatment_id' and openLateSession's.
 */
export async function recordVisit(user: AuthUser, visitId: number, input: unknown, owned?: Map<number, Gap>): Promise<number> {
    const v = parse(recordSchema, input);
    if (v.mode === 'note' && (v.text?.length ?? 0) < 2) throw ValidationError.of('text', 'شرح را بنویسید.');
    const gap = (owned ?? (await ownedVisitGaps(user))).get(visitId);
    if (!gap) throw new HttpError(404);
    const treatmentId = await treatmentFor(user, gap, v.treatment_id);
    const actions = v.mode === 'previous' ? await previousActions(user.clinic!.clinicId, gap, treatmentId) : [{ code: NOTE, details: { text: v.text! } }];
    const sessionId = await openLateSession(user, visitId, treatmentId);
    await addActions(user, sessionId, { actions });
    return sessionId;
}

const batchSchema = z.object({ visit_ids: z.array(z.coerce.number().int().positive()).min(1, 'ویزیتی انتخاب نشده است.').max(PAGE), mode: z.enum(['previous', 'note']), text: z.string().trim().max(2000).optional() });

/**
 * «ثبت گروهی»: the same way of writing for several cards. Each visit is written on its own, so one
 * that cannot be (more than one treatment, no earlier session) is left with its reason and the others
 * are written. Result: how many were written and why the rest were not.
 */
export async function recordVisits(user: AuthUser, input: unknown): Promise<{ written: number; skipped: Array<{ visit_id: number; reason: string }> }> {
    const v = parse(batchSchema, input);
    // The gaps are read once for the batch: each write only removes its own visit from them.
    const owned = await ownedVisitGaps(user);
    let written = 0;
    const skipped: Array<{ visit_id: number; reason: string }> = [];
    for (const id of [...new Set(v.visit_ids)]) {
        try {
            await recordVisit(user, id, { mode: v.mode, text: v.text }, owned);
            written++;
        } catch (e) {
            if (!(e instanceof ValidationError) && !(e instanceof HttpError)) throw e;
            skipped.push({ visit_id: id, reason: e instanceof ValidationError ? Object.values(e.errors)[0] ?? 'ثبت نشد.' : 'این ویزیت در فهرست شما نیست.' });
        }
    }
    return { written, skipped };
}

