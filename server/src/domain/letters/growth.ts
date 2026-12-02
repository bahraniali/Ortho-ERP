/**
 * External doctors who answer a letter as Ortho growth leads (phase 6.7, decisions/0092; owner's
 * design 2026-10-27). When a doctor outside Ortho answers a clinic's letter on its link, the reply form
 * asks whether the Ortho team may contact them about the software; with that box ticked their name,
 * mobile and specialty go to Ortho Core's CRM (`POST /api/v1/crm/leads`, Core's decisions/0032).
 *
 * Rules:
 * - only with the person's own consent, never by default, never for a colleague inside the clinic;
 * - the contact is the one they typed (not the clinic's note of their number), kept sealed only until
 *   Core takes it, then cleared; nothing about the patient or the letter goes with it;
 * - the worker sends it, so a reply never waits on Core; while Core is not connected it waits.
 * Never: send a lead without consent, or send the patient's or the clinic's data with it.
 */
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { open, seal } from '../../lib/crypto.js';
import { ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { normalizeMobile } from '../../lib/text.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { callCore, CoreApiError } from '../messaging/core.js';

const consentSchema = z.object({
    ortho_contact: z.boolean().default(false),
    contact_mobile: z.string().default(''),
    specialty: z.string().trim().max(80).default(''),
    name: z.string().trim().max(150).default(''),
});

type Contact = { name: string; mobile: string; specialty: string };
const MOBILE_NEEDED = 'شمارهٔ همراه خود را برای تماس بنویسید.';

/**
 * Keep a responder's consent to be contacted by Ortho, after their reply was taken. A missing tick is
 * no consent and does nothing. Errors: 422 `contact_mobile` (ticked without a valid mobile).
 * Side effects: the sealed contact on the letter; audit `letter.growth_consent` (without the contact).
 */
export async function keepGrowthConsent(letterId: number, input: unknown): Promise<void> {
    const v = parse(consentSchema, input);
    if (!v.ortho_contact) return;
    const mobile = normalizeMobile(v.contact_mobile);
    if (!mobile) throw ValidationError.of('contact_mobile', MOBILE_NEEDED);
    const contact: Contact = { name: v.name, mobile, specialty: v.specialty };
    const row = await db().selectFrom('letters').select(['patient_id', 'clinic_id']).where('id', '=', letterId).executeTakeFirstOrThrow();
    await db().updateTable('letters').set({ growth_contact: seal(toJson(contact)) }).where('id', '=', letterId).where('growth_sent_at', 'is', null).execute();
    await audit('letter.growth_consent', { type: 'patient', id: row.patient_id }, { letter: letterId, clinic: row.clinic_id });
}

/** Whether the consent's mobile is valid, for the reply form to check before taking the reply. */
export function growthConsentError(input: unknown): string | null {
    const v = consentSchema.safeParse(input);
    if (!v.success || !v.data.ortho_contact) return null;
    return normalizeMobile(v.data.contact_mobile) ? null : MOBILE_NEEDED;
}

/**
 * Worker step: hand each kept contact to Core's CRM, a few per tick. Result: how many went.
 * Side effects: the contact cleared and `growth_sent_at` set once Core took it. Core being down or
 * busy leaves it for the next tick; a contact Core refuses as invalid (422) is dropped, since sending
 * it again cannot succeed. Logged without the contact.
 */
export async function sendGrowthLeads(limit = 5): Promise<number> {
    if (!config.core.url || !config.core.clientId) return 0;
    const rows = await db().selectFrom('letters').select(['id', 'growth_contact']).where('growth_contact', 'is not', null).where('growth_sent_at', 'is', null).orderBy('id').limit(limit).execute();
    let sent = 0;
    for (const r of rows) {
        const c = readJson<Contact | null>(open(r.growth_contact), null);
        try {
            if (c) await callCore('POST', '/crm/leads', { name: c.name, mobile: c.mobile, specialty: c.specialty || undefined, source: 'letter_reply', consent: true });
            await db().updateTable('letters').set({ growth_contact: null, growth_sent_at: new Date() }).where('id', '=', r.id).execute();
            sent++;
        } catch (err) {
            if (!(err instanceof CoreApiError)) throw err;
            if (err.status === 422) await db().updateTable('letters').set({ growth_contact: null }).where('id', '=', r.id).execute();
            logger.warn({ letter: r.id, status: err.status }, 'growth lead not taken by Ortho Core; will retry');
        }
    }
    return sent;
}
