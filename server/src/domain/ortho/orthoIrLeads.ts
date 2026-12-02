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
 * Guarantees: bringing the same enquiry over twice changes nothing; Ortho.ir's status only seeds a
 * new lead, it never undoes what reception did here; DUPLICATE enquiries are never brought over.
 * Never: create a patient record (reception does that with «تشکیل پرونده»), or change Ortho.ir.
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { addDays, localDate } from '../../lib/time.js';
import { type LeadStatus, recordExternalLead } from '../crm/leads.js';
import { type Acting, type OrthoIrLead, orthoIrLeads } from './orthoIrApp.js';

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

/**
 * Bring Ortho.ir enquiries into «متقاضیان»: the one with `id`, or every one not here yet when `id`
 * is omitted (DUPLICATE ones never). Result: how many leads were created or linked.
 * Throws HttpError 404 when `id` is not among the user's enquiries on Ortho.ir (or is a duplicate), and whatever
 * orthoIrLeads throws (OrthoIrAppError). Side effects: leads, their status log, `lead.created`.
 */
export async function bringOrthoIrLeads(clinicId: number, acting: Acting, id?: string): Promise<number> {
    const all = await orthoIrLeads(acting, leadWindowStart());
    const chosen = all.filter((l) => l.status !== 'DUPLICATE' && (id === undefined || l.id === id));
    if (id !== undefined && !chosen.length) throw new HttpError(404);
    const here = await clinicLeadsOf(clinicId, chosen);
    let brought = 0;
    for (const l of chosen) {
        if (id === undefined && here.has(l.code)) continue;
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
