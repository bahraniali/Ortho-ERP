/**
 * A running treatment's price as stage 3 of «قیمت‌گذاری» reads it (decisions/0185): the catalogue of
 * the service version the treatment pinned, the level it is priced at, and the quote frozen when it
 * started from an offer (decisions/0132).
 *
 * Rules: the pinned version and the frozen quote win over anything published later; a treatment
 * started without an offer is priced at the level its form's answers pick, else the default level
 * (decisions/0186). Read-only: never writes.
 */
import type { Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import type { Level, Pricing } from './pricing.js';
import { levelFor } from './pricing.js';
import type { Quote } from './quote.js';
import { readDefinition } from './store.js';

/** The quote kept on `patient_treatments.price`, as far as stage 3 reads it. */
export type FrozenPrice = Quote & { level: string | null };

export interface PricedTreatment {
    id: number;
    patient_id: number;
    clinician_id: number | null;
    pricing: Pricing;
    /** The level it is priced at: the offer's, else the one its form's answers pick, else the default; none without levels. */
    level: Level | undefined;
    frozen: FrozenPrice | null;
    /** Units its price counts (decisions/0304); 1 for «کل درمان» and every treatment started before units. */
    quantity: number;
}

/** One treatment of the clinic with its price, or null when it is not the clinic's. */
export async function pricedTreatment(conn: Conn, clinicId: number, treatmentId: number): Promise<PricedTreatment | null> {
    const t = await conn
        .selectFrom('patient_treatments as t')
        .innerJoin('service_versions as v', 'v.id', 't.service_version_id')
        .select(['t.id', 't.patient_id', 't.clinician_id', 't.price', 't.form_data', 't.quantity', 'v.definition'])
        .where('t.id', '=', treatmentId)
        .where('t.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!t) return null;
    const pricing = readDefinition(t.definition).pricing;
    const frozen = readJson<FrozenPrice | null>(t.price, null);
    const level = frozen ? pricing.levels.find((l) => l.key === frozen.level) : levelFor(pricing, readJson<Record<string, unknown>>(t.form_data, {}));
    return { id: t.id, patient_id: t.patient_id, clinician_id: t.clinician_id, pricing, level, frozen, quantity: t.quantity };
}
