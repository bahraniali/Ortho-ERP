/**
 * The e2e clinic (decisions/0294): one clinic made the way the CLI's `create-clinic` makes it (the starter set),
 * working in general dentistry, orthodontics, restorative, endodontics and prosthodontics, with:
 * - the ready treatments of those branches («درمان‌های آماده», generalSet.ts) published with prices, and a
 *   «روکش» (crown) treatment made from scratch, as a clinic makes one today in «خدمات»;
 * - staff with passwords (support/people.ts): the owner (manager and doctor A), reception and doctor B;
 * - its messaging wallet linked to the fake Ortho Core the harness runs, so signature codes are "sent".
 * Prices are test values for the throw-away e2e database only (rials, like every amount in the app).
 * Never: run against a database whose name does not end in `_e2e` (serve.mts checks before calling this).
 */
import { db } from '../server/src/db/index.js';
import { readJson, toJson } from '../server/src/db/json.js';
import { addStaff } from '../server/src/domain/clinic/setup.js';
import { setPassword } from '../server/src/domain/identity/passwords.js';
import { loadAuthUser, type AuthUser } from '../server/src/domain/identity/users.js';
import { addGeneralSet } from '../server/src/domain/services/generalSet.js';
import { createService, publishService, startingTreatment } from '../server/src/domain/services/store.js';
import { createClinic } from '../server/src/domain/system/install.js';
import { ASSISTANT, DOCTOR_B, E2E_PASSWORD, MANAGER, RECEPTION } from './support/people.js';

/** Test prices in rials, by treatment code: a base, or one amount per price level. */
const PRICES: Record<string, { base?: number; levels?: Record<string, number> }> = {
    ortho_fixed: { base: 450_000_000 },
    restorative: { levels: { composite: 30_000_000, amalgam: 20_000_000, glass_ionomer: 15_000_000 } },
    endodontic: { levels: { one: 40_000_000, two: 60_000_000, three: 80_000_000 } },
    crown: { base: 90_000_000 },
};

/** What the specs need to know about the seeded clinic. */
export interface SeededClinic {
    clinicId: number;
    coreAccountId: string;
}

/**
 * Make the clinic, its staff and its priced treatments. Input: the fake Core's account id for the clinic's
 * wallet. Result: the ids the harness reports. Side effects: rows and audit entries in the e2e database only.
 */
export async function seedE2eClinic(coreAccountId: string): Promise<SeededClinic> {
    const { clinicId, userId } = await createClinic({
        clinic_name: 'مطب آزمون',
        owner_name: MANAGER.name,
        owner_mobile: MANAGER.mobile,
        owner_password: E2E_PASSWORD,
        owner_is_clinician: true,
        branches: ['general', 'ortho', 'restorative', 'endo', 'prostho'],
    });
    const owner = (await loadAuthUser(userId, clinicId))!;
    await addStaff(owner, { name: RECEPTION.name, mobile: RECEPTION.mobile, role: 'reception', password: E2E_PASSWORD });
    await addStaff(owner, { name: DOCTOR_B.name, mobile: DOCTOR_B.mobile, role: 'clinician', title: 'دندانپزشک عمومی', is_clinician: true, password: E2E_PASSWORD });
    await addStaff(owner, { name: ASSISTANT.name, mobile: ASSISTANT.mobile, role: 'assistant', password: E2E_PASSWORD });
    await addGeneralSet(owner);
    await addCrown(owner);
    // The starter's orthodontic treatments start as drafts too (decisions/0301): priced and published like the rest.
    for (const code of ['ortho_fixed', 'restorative', 'endodontic', 'crown']) await priceAndPublishDraft(owner, code);
    await openAroundTheClock(clinicId);
    // The staff's sign-in uses the password; set again in case the owner already existed (re-seeding a database).
    await setPassword(userId, E2E_PASSWORD, db(), null);
    await db().updateTable('clinics').set({ core_account_id: coreAccountId }).where('id', '=', clinicId).execute();
    return { clinicId, coreAccountId };
}

/**
 * Both doctors work every day around the clock, so a run at any hour can book a visit today and hold its session
 * (a session needs the patient checked in today). Only a visit that would run past midnight finds no slot.
 */
async function openAroundTheClock(clinicId: number): Promise<void> {
    const doctors = await db().selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).execute();
    await db().deleteFrom('working_hours').where('clinic_id', '=', clinicId).where('owner_type', '=', 'staff').execute();
    const rows = doctors.flatMap((d) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ clinic_id: clinicId, owner_type: 'staff' as const, owner_id: d.id, weekday, start_min: 0, end_min: 24 * 60 })));
    await db().insertInto('working_hours').values(rows).execute();
}

/**
 * «روکش», a treatment made from scratch in «خدمات»: a tooth field, a single session with a visit and a path of
 * its own (decisions/0287, 0296).
 */
async function addCrown(owner: AuthUser): Promise<void> {
    const start = await startingTreatment(owner.clinic!.clinicId, 'روکش', null);
    const fields = [{ key: 'teeth', label: 'دندان‌ها', type: 'text', required: true, hint: 'شمارهٔ دندان‌ها، مثلاً ۱۴', options: [] }];
    // «ترتیب در طرح درمان» (decisions/0298): after the root canal of the same tooth, at least 7 days.
    const order = [{ after: 'endodontic', same_tooth: true, min_days: 7 }];
    await createService(owner, { code: 'crown', name: 'روکش', category: 'prostho', summary: 'روکش دندان.' }, { ...start, definition: { ...start.definition, fields, order } as never });
}

/** Put the test prices into a treatment's draft and publish it, as an owner does in «خدمات». */
async function priceAndPublishDraft(owner: AuthUser, code: string): Promise<void> {
    const service = await db().selectFrom('services').select('id').where('clinic_id', '=', owner.clinic!.clinicId).where('code', '=', code).executeTakeFirstOrThrow();
    const draft = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', service.id).where('status', '=', 'draft').executeTakeFirstOrThrow();
    await db().updateTable('service_versions').set({ definition: toJson(priced(code, draft.definition)) }).where('id', '=', draft.id).execute();
    await publishService(owner, service.id);
}

/** A definition with this treatment's test prices. Pure. */
function priced(code: string, raw: unknown): Record<string, unknown> {
    const d = readJson<Record<string, unknown> & { pricing?: { base?: number; levels?: Array<{ key: string; amount: number }> } }>(raw, {});
    const p = PRICES[code];
    const pricing = { ...(d.pricing ?? {}) };
    if (p.base !== undefined) pricing.base = p.base;
    if (p.levels && pricing.levels) pricing.levels = pricing.levels.map((l) => ({ ...l, amount: p.levels![l.key] ?? l.amount }));
    return { ...d, pricing };
}
