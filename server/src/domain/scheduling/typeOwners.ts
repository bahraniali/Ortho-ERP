/**
 * Which treatment owns an appointment type (decisions/0209, owner's choice 2026-11-02 «مال درمان»). A type
 * owned by a treatment is edited on that treatment's page; a general type (no owner) can be used by any
 * treatment.
 * Never: change a type's code, or touch another clinic's types.
 */
import type { Conn } from '../../db/index.js';
import { readJson } from '../../db/json.js';

/**
 * Give each general type that exactly one treatment's definition (published, else its draft) lists to that treatment
 * (decisions/0209), as migration 0175 did for existing clinics. Used after a starter or ready set adds
 * treatments and types together. Types already owned are left alone. No audit: it only files what the
 * set itself defined.
 */
export async function assignTypeOwners(conn: Conn, clinicId: number): Promise<void> {
    const [types, services] = await Promise.all([
        conn.selectFrom('appointment_types').select(['id', 'code']).where('clinic_id', '=', clinicId).where('service_id', 'is', null).execute(),
        conn.selectFrom('service_versions').select(['service_id', 'status', 'definition']).where('clinic_id', '=', clinicId).where('status', 'in', ['published', 'draft']).execute(),
    ]);
    // A treatment's published definition, or its draft while it has none (the ready set adds drafts).
    const chosen = new Map<number, unknown>();
    for (const v of services) if (v.status === 'published' || !chosen.has(v.service_id)) chosen.set(v.service_id, v.definition);
    const listing = [...chosen].map(([id, definition]) => ({ id, codes: new Set(readJson<{ appointment_types?: string[] }>(definition, {}).appointment_types ?? []) }));
    for (const t of types) {
        const owners = listing.filter((s) => s.codes.has(t.code));
        if (owners.length === 1) await conn.updateTable('appointment_types').set({ service_id: owners[0].id }).where('id', '=', t.id).execute();
    }
}

