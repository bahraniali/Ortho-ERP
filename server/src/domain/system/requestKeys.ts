/**
 * A form's request key (decisions/0261): the browser makes one random UUID when a form opens and sends it with
 * every submit of that form, so a second click, a slow network's retry or two tabs submitting the same form make
 * the thing once. Used by lead conversion, treatment start, finance's hand-written ledger rows and payment links (decisions/0351); payments keep
 * their own column for the same purpose (payments/receive.ts, decisions/0074).
 *
 * Rules: a key is per clinic and per action (`scope`); the work and the key's row are written in one transaction,
 * so a key is only ever kept for work that was saved; a request without a key runs as before.
 * Never: return what another clinic made, or run the work twice for one key.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { z } from '../../lib/validate.js';

/** The actions that take a request key. */
export type RequestScope = 'lead.convert' | 'treatment.start' | 'plan.start' | 'ledger.adjust' | 'pay_link.send';

/** The form field: a UUID, or nothing for callers that do not send one (other code, older pages). */
export const requestKeyField = z.string().uuid().nullish().transform((v) => v ?? null);

/**
 * Run `work` once per request key, in one transaction with the key's row. Result: what `work` returned, or, when
 * the key was seen before (or a request with the same key won a race), what the first request made. A request
 * without a key runs `work` every time. Errors: whatever `work` throws; nothing is kept then.
 */
export async function oncePerRequest(clinicId: number, scope: RequestScope, key: string | null, work: (tx: Tx) => Promise<number>): Promise<number> {
    if (!key) return transaction(work);
    const earlier = await madeBy(db(), clinicId, scope, key);
    if (earlier !== null) return earlier;
    try {
        return await transaction(async (tx) => {
            // The key is claimed before the work: a second request with it waits here until the first commits,
            // then fails on the primary key instead of running the work against what the first just changed.
            await tx.insertInto('request_keys').values({ clinic_id: clinicId, scope, request_key: key, result_id: 0 }).execute();
            const id = await work(tx);
            await tx.updateTable('request_keys').set({ result_id: id }).where('clinic_id', '=', clinicId).where('scope', '=', scope).where('request_key', '=', key).execute();
            return id;
        });
    } catch (e) {
        // The same key at once: the later request loses on the primary key and returns what the first one made.
        const raced = (e as { code?: string }).code === 'ER_DUP_ENTRY' ? await madeBy(db(), clinicId, scope, key) : null;
        if (raced !== null) return raced;
        throw e;
    }
}

async function madeBy(conn: Conn, clinicId: number, scope: RequestScope, key: string): Promise<number | null> {
    const r = await conn.selectFrom('request_keys').select('result_id').where('clinic_id', '=', clinicId).where('scope', '=', scope).where('request_key', '=', key).executeTakeFirst();
    return r?.result_id ?? null;
}
