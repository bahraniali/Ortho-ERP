/**
 * «بیمه در صف قیمت» (decisions/0223, owner's ask 2026-11-03): an insurer's tariff for one price level of a
 * treatment, in rials: what the insurer pays («پرداختی بیمه») and the share it asks of the patient («سهم
 * بیمار»); the two together are the insurer's tariff. Each row also says what happens when the clinic's price
 * is above that tariff: the patient pays the difference with a signed consent, the treatment is given
 * without insurance, or the patient chooses at «درمان جدید».
 *
 * Rules it guarantees:
 * - a level's row wins over the insurer's percent coverage of the treatment (decisions/0212), which still
 *   serves levels without a row;
 * - the insurer never pays more than the clinic's price: below the tariff, both parts shrink in proportion
 *   (decided by the development team under the owner's go 2026-11-03; to review);
 * - amounts are whole rials and the parts always add up to the price;
 * - every change is audited `insurer.tariff_saved` / `insurer.tariff_removed`.
 * Never: read or change another clinic's insurers or treatments.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import type { PriceSplit } from './coverage.js';
import { MAX_AMOUNT_RIALS } from './money.js';

/** What happens when the clinic's price is above the insurer's tariff. */
export type OverTariff = 'consent' | 'without' | 'patient_choice';

/** The labels the screens and the consent letter use. */
export const OVER_TARIFF: Record<OverTariff, string> = {
    consent: 'انجام درمان با دریافت رضایت‌نامه',
    without: 'ارائهٔ خدمت بدون بیمه',
    patient_choice: 'به انتخاب بیمار',
};

/** The terms of one level's tariff. */
export interface TariffTerms { insurer_pays: number; patient_share: number; over_tariff: OverTariff }

/** A stored row. `level_key` is '' for a treatment priced without levels. */
export interface LevelTariff extends TariffTerms { id: number; insurer_id: number; service_id: number; level_key: string }

/** A price split by a tariff; `over` is the part above the tariff (in `remainder` too). */
export interface TariffSplit extends PriceSplit { tariff: number; over: number }

/**
 * Split `price` by a level's tariff. Pure. At or below the tariff the insurer and the patient's share shrink
 * in proportion; above it they are the tariff's and the rest is `over`, the patient's when they consent.
 */
export function splitByTariff(price: number, t: TariffTerms): TariffSplit {
    const total = Math.max(0, Math.floor(price));
    const tariff = t.insurer_pays + t.patient_share;
    if (total <= tariff) {
        const insurer = tariff ? Math.floor((t.insurer_pays * total) / tariff) : 0;
        return { insurer, franchise: total - insurer, remainder: 0, waived: 0, tariff, over: 0 };
    }
    const over = total - tariff;
    return { insurer: t.insurer_pays, franchise: t.patient_share, remainder: over, waived: 0, tariff, over };
}

type Raw = { id: number; insurer_id: number; service_id: number; level_key: string; insurer_pays: number | string; patient_share: number | string; over_tariff: OverTariff };
const rowOf = (r: Raw): LevelTariff => ({ ...r, insurer_pays: Number(r.insurer_pays), patient_share: Number(r.patient_share) });
const COLUMNS = ['id', 'insurer_id', 'service_id', 'level_key', 'insurer_pays', 'patient_share', 'over_tariff'] as const;

/** Every level tariff of one treatment. No side effects. */
export async function serviceTariffs(clinicId: number, serviceId: number, conn: Conn = db()): Promise<LevelTariff[]> {
    const rows = await conn.selectFrom('insurance_level_tariffs').select([...COLUMNS]).where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).orderBy('level_key').orderBy('insurer_id').execute();
    return rows.map((r) => rowOf(r as Raw));
}

/** One insurer's tariff for one level of a treatment (null level: the treatment without levels), or null. */
export async function levelTariff(conn: Conn, clinicId: number, insurerId: number, serviceId: number, level: string | null): Promise<LevelTariff | null> {
    const r = await conn
        .selectFrom('insurance_level_tariffs')
        .select([...COLUMNS])
        .where('clinic_id', '=', clinicId)
        .where('insurer_id', '=', insurerId)
        .where('service_id', '=', serviceId)
        .where('level_key', '=', level ?? '')
        .executeTakeFirst();
    return r ? rowOf(r as Raw) : null;
}

const amount = z.coerce.number().int().min(0).max(MAX_AMOUNT_RIALS);
const tariffSchema = z.object({
    insurer_id: z.coerce.number().int().min(1),
    level_key: z.string().trim().max(64).default(''),
    insurer_pays: amount.refine((v) => v > 0, 'پرداختی بیمه را بنویسید.'),
    patient_share: amount.default(0),
    over_tariff: z.enum(['consent', 'without', 'patient_choice']).default('patient_choice'),
});

/**
 * Set an insurer's tariff for one level of a treatment (one row per insurer and level, replaced on save).
 * Throws 404 for another clinic's treatment; 422 for another clinic's insurer or bad amounts.
 * Side effect: audit `insurer.tariff_saved`.
 */
export async function saveTariff(user: AuthUser, serviceId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        // The treatment first: another clinic's is a 404 whatever the body says.
        const service = await tx.selectFrom('services').select('id').where('id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!service) throw new HttpError(404);
        const v = parse(tariffSchema, input);
        const insurer = await tx.selectFrom('insurers').select('id').where('id', '=', v.insurer_id).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!insurer) throw ValidationError.of('insurer_id', 'بیمه را انتخاب کنید.');
        const terms = { insurer_pays: v.insurer_pays, patient_share: v.patient_share, over_tariff: v.over_tariff, updated_by: user.id };
        await tx
            .insertInto('insurance_level_tariffs')
            .values({ clinic_id: clinicId, insurer_id: v.insurer_id, service_id: serviceId, level_key: v.level_key, ...terms })
            .onDuplicateKeyUpdate(terms)
            .execute();
        await audit('insurer.tariff_saved', { type: 'insurer', id: v.insurer_id }, { service: serviceId, level: v.level_key, ...terms }, tx);
    });
}

/** Remove one tariff row; the level falls back to the insurer's percent coverage. Throws 404 when it is not this treatment's. Side effect: audit `insurer.tariff_removed`. */
export async function removeTariff(user: AuthUser, serviceId: number, tariffId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const row = await tx.selectFrom('insurance_level_tariffs').select(['insurer_id', 'level_key']).where('id', '=', tariffId).where('service_id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!row) throw new HttpError(404);
        await tx.deleteFrom('insurance_level_tariffs').where('id', '=', tariffId).execute();
        await audit('insurer.tariff_removed', { type: 'insurer', id: row.insurer_id }, { service: serviceId, level: row.level_key }, tx);
    });
}
