/**
 * The bridge between Ortho.ir's enquiries and the clinic's «متقاضیان» (decisions/0032, building on
 * the webhook intake of decisions/0026).
 *
 * The «ارتو» section lists the enquiries Ortho.ir holds for the signed-in doctor or clinic. Staff
 * bring one (or all new ones) into «متقاضیان» to follow it up here. An enquiry and the first visit
 * booked from it on Ortho.ir are one «متقاضی», whichever reached the clinic first:
 * - a lead brought over carries `external_ref = ortho-ir-lead:<code>`;
 * - a webhook visit carries `external_ref = ortho-ir:<visit id>` and keeps the lead's code in
 *   `external_visits.lead_code`; the webhook finds a lead brought over by its code, and bringing a
 *   lead over finds the visit's lead by that column;
 * - failing both, an open lead with the same mobile takes it (recordExternalLead's rule).
 *
 * Since the owner's decision 2026-12-17 (decisions/0383: the clinic is the doctor's only workspace) the worker
 * brings every new enquiry over by itself every PULL_MINUTES (`pullOrthoIrLeads`), acting as the clinician chosen in
 * «اتصال به ارتو», so the doctor keeps one list. Only for a clinic with the full clinic on: without it «متقاضیان» does
 * not exist and the enquiries are followed in «ارتو ← درخواست‌ها» as before.
 *
 * Guarantees: bringing the same enquiry over twice changes nothing; Ortho.ir's status only seeds a
 * new lead, it never undoes what reception did here; DUPLICATE enquiries are never brought over; one enquiry lands in
 * one clinic only, the one the patient chose or, for the doctor's own office, the doctor's «مطب اصلی» (owner's
 * decision D4 2026-12-18, decisions/0393: before it the worker copied a doctor's enquiries into every clinic that
 * chose them).
 * Never: create a patient record (reception does that with «تشکیل پرونده»), or change Ortho.ir.
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { addDays, localDate } from '../../lib/time.js';
import { type LeadStatus, recordExternalLead } from '../crm/leads.js';
import { logger } from '../../lib/logger.js';
import { clinicModules } from '../app/modules.js';
import { type Acting, OrthoIrAppError, orthoIrAppEnabled, type OrthoIrLead, orthoIrLeads } from './orthoIrApp.js';
import { mainOfficeOf } from './mainOffice.js';
import { sendingClinics } from './orthoIrBusy.js';

/** How far back the section lists Ortho.ir's enquiries: older ones are long settled there. */
export const LEAD_WINDOW_DAYS = 90;

/** The clinic lead reference of an Ortho.ir enquiry, by its code (the webhook sends the code). */
export const orthoIrLeadRef = (code: string): string => `ortho-ir-lead:${code}`;

/**
 * Ortho.ir's status as the first status of the clinic's lead. An enquiry that already has a visit
 * request is `booked`; one Ortho.ir closed is `lost` (with a reason); the rest wait for a call.
 */
function seedStatus(status: string): { status: Exclude<LeadStatus, 'won'>; lostReason?: string } {
    if (status === 'APPOINTMENT_REQUESTED' || status === 'CONVERTED') return { status: 'booked' };
    if (status === 'CONTACTED' || status === 'QUALIFIED') return { status: 'contacted' };
    if (status === 'NOT_QUALIFIED' || status === 'NO_RESPONSE' || status === 'CANCELLED') return { status: 'lost', lostReason: 'بسته‌شده در ارتو' };
    return { status: 'new' };
}

/** The window's first day, for `GET /leads?since`. */
export const leadWindowStart = (): string => addDays(localDate(), -LEAD_WINDOW_DAYS);

/**
 * For each enquiry, the clinic's lead it already is, by code: the lead brought over, or the lead
 * of a webhook visit booked from it. Enquiries not here yet are absent from the map.
 */
export async function clinicLeadsOf(clinicId: number, leads: Pick<OrthoIrLead, 'code'>[]): Promise<Map<string, number>> {
    const codes = [...new Set(leads.map((l) => l.code).filter(Boolean))];
    const found = new Map<string, number>();
    if (!codes.length) return found;
    const [brought, visits] = await Promise.all([
        db().selectFrom('leads').select(['id', 'external_ref']).where('clinic_id', '=', clinicId).where('external_ref', 'in', codes.map(orthoIrLeadRef)).execute(),
        db().selectFrom('external_visits').select(['lead_code', 'lead_id']).where('clinic_id', '=', clinicId).where('source', '=', 'ortho_ir').where('lead_code', 'in', codes).where('lead_id', 'is not', null).orderBy('id').execute(),
    ]);
    for (const v of visits) if (v.lead_code && v.lead_id && !found.has(v.lead_code)) found.set(v.lead_code, v.lead_id);
    for (const b of brought) found.set(b.external_ref!.slice(orthoIrLeadRef('').length), b.id);
    return found;
}

/** Why one enquiry is not brought into this clinic: its doctor's «مطب اصلی» is another clinic, or it already lives in one. */
export class LeadBelongsElsewhere extends HttpError {
    constructor(clinicName: string) {
        super(409, `این درخواست به مطب «${clinicName}» می‌رود و آنجا پیگیری می‌شود؛ هر درخواست ارتو فقط در یک مطب ثبت می‌شود.`);
    }
}

/**
 * Where each enquiry belongs (owner's decision D4 2026-12-18, decisions/0393): an enquiry for a clinic goes to the
 * clinic here that sees it on Ortho.ir as that clinic (Ortho.ir answers a clinic manager only their clinic's); an
 * enquiry to the doctor's own office goes only to the doctor's «مطب اصلی». And whatever the rule says, an enquiry
 * already brought into another clinic here stays there. Result: per enquiry code, the other clinic's name when it is
 * not this clinic's to bring; absent when it is.
 */
export async function leadsElsewhere(clinicId: number, acting: Acting, leads: Pick<OrthoIrLead, 'code' | 'clinicId'>[]): Promise<Map<string, string>> {
    const elsewhere = new Map<string, string>();
    if (!leads.length) return elsewhere;
    if (leads.some((l) => !l.clinicId)) {
        const office = await mainOfficeOf(await officeOwnerOf(clinicId, acting));
        if (office && office.clinicId !== clinicId) for (const l of leads) if (!l.clinicId) elsewhere.set(l.code, office.name);
    }
    const codes = leads.map((l) => l.code).filter((c) => c && !elsewhere.has(c));
    if (codes.length) {
        const taken = await db()
            .selectFrom('leads as l')
            .innerJoin('clinics as c', 'c.id', 'l.clinic_id')
            .select(['l.external_ref', 'c.name'])
            .where('l.clinic_id', '!=', clinicId)
            .where('l.external_ref', 'in', codes.map(orthoIrLeadRef))
            .execute();
        for (const t of taken) elsewhere.set(t.external_ref!.slice(orthoIrLeadRef('').length), t.name);
    }
    return elsewhere;
}

/**
 * Whose «مطب اصلی» decides the doctor's office enquiries in this clinic: the clinician chosen in «اتصال به ارتو» (the
 * doctor whose Ortho.ir page the clinic follows), else the person acting. Result: a user id (0 for nobody here).
 */
export async function officeOwnerOf(clinicId: number, acting: Acting): Promise<number> {
    const chosen = await db()
        .selectFrom('clinics as c')
        .innerJoin('staff as s', (j) => j.onRef('s.id', '=', 'c.ortho_ir_clinician_id').onRef('s.clinic_id', '=', 'c.id'))
        .select('s.user_id')
        .where('c.id', '=', clinicId)
        .executeTakeFirst();
    if (chosen?.user_id) return chosen.user_id;
    if ('userId' in acting) return acting.userId;
    const user = await db().selectFrom('users').select('id').where('platform_sub', '=', acting.sub).executeTakeFirst();
    return user?.id ?? 0;
}

/**
 * Bring Ortho.ir enquiries into «متقاضیان»: the one with `id`, or every one not here yet when `id`
 * is omitted (DUPLICATE ones never, nor those that belong to another clinic: leadsElsewhere). Result: how many leads
 * were created or linked.
 * Throws HttpError 404 when `id` is not among the user's enquiries on Ortho.ir (or is a duplicate), LeadBelongsElsewhere
 * (409) when it belongs to another clinic, and whatever orthoIrLeads throws (OrthoIrAppError). Side effects: leads,
 * their status log, `lead.created`.
 */
export async function bringOrthoIrLeads(clinicId: number, acting: Acting, id?: string): Promise<number> {
    const all = await orthoIrLeads(acting, leadWindowStart());
    const chosen = all.filter((l) => l.status !== 'DUPLICATE' && (id === undefined || l.id === id));
    if (id !== undefined && !chosen.length) throw new HttpError(404);
    const [here, elsewhere] = await Promise.all([clinicLeadsOf(clinicId, chosen), leadsElsewhere(clinicId, acting, chosen)]);
    let brought = 0;
    for (const l of chosen) {
        if (id === undefined && here.has(l.code)) continue;
        const other = elsewhere.get(l.code);
        if (other !== undefined) {
            if (id !== undefined) throw new LeadBelongsElsewhere(other);
            continue;
        }
        await recordExternalLead(clinicId, {
            ref: orthoIrLeadRef(l.code),
            leadId: here.get(l.code) ?? null,
            name: l.patientName?.trim() || 'بیمار ارتو',
            mobile: l.phone ?? null,
            source: 'ortho_ir',
            interest: l.treatmentName?.trim() ? `${l.treatmentName.trim()} (ارتو)` : 'درخواست از ارتو',
            ...seedStatus(l.status),
            followStatus: false,
        });
        brought++;
    }
    return brought;
}

/**
 * How often the worker asks Ortho.ir for new enquiries. A patient who just wrote waits at most this long to appear
 * in «متقاضیان»; Ortho.ir answers the whole window in one or two pages, so a shorter beat would only add load.
 */
export const PULL_MINUTES = 5;

/** When each clinic was last pulled, in this process: a restart pulls again at once, which is harmless (idempotent). */
const lastPull = new Map<number, number>();

/** Forgets the pull times (tests). */
export function resetOrthoIrLeadPulls(): void {
    lastPull.clear();
}

/**
 * The worker's step (decisions/0383): for each clinic linked to Ortho.ir with the `ortho_ir` module and the full
 * clinic (where «متقاضیان» exists), brings every
 * enquiry not yet in «متقاضیان» over, acting as the chosen clinician, at most every PULL_MINUTES. Result: how many
 * leads were created or linked. Never throws: Ortho.ir down is tried on the next beat; a refusal (no Ortho.ir page for
 * the clinician, a wrong role) waits for the next beat like a success. Side effects: see bringOrthoIrLeads.
 */
export async function pullOrthoIrLeads(now = new Date()): Promise<number> {
    if (!orthoIrAppEnabled()) return 0;
    let brought = 0;
    for (const c of await sendingClinics()) {
        const last = lastPull.get(c.id);
        if (last !== undefined && now.getTime() - last < PULL_MINUTES * 60_000) continue;
        try {
            // «متقاضیان» is a screen of the full clinic; a doctor without it (today most doctors, who use the clinic
            // only for the lab, the patient app and Ortho.ir's «درخواست‌ها»: owner's note 2026-12-17) would never see them.
            const modules = await clinicModules(c.id);
            if (!modules.ortho_ir || !modules.clinic) continue;
            brought += await bringOrthoIrLeads(c.id, { userId: c.userId });
            lastPull.set(c.id, now.getTime());
        } catch (err) {
            // Ortho.ir down: not remembered, so the next beat tries again.
            if (err instanceof OrthoIrAppError && err.state === 'unreachable') continue;
            lastPull.set(c.id, now.getTime());
            logger.info({ clinicId: c.id, reason: err instanceof OrthoIrAppError ? err.state : 'error' }, 'Ortho.ir enquiries were not pulled');
        }
    }
    return brought;
}
