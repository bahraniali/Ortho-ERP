/**
 * «شروع درمان هدایت‌شده» (decisions/0299, phase 5 of the treatment overhaul, owner's go 2026-11-09): what the desk's
 * «شروع درمان» needs beyond the treatment's own definition, and the rules the start keeps.
 *
 * Responsible for:
 * - each startable treatment's guide: the doctors allowed to do it (the doctors who take one of its sessions' visit
 *   types, decisions/0194 and 0210), its group in the picker (the category of «درخت درمان», else its branch), the
 *   patient-app type it is connected to (decisions/0289) and its lab works with the answers that pick them
 *   (decisions/0290), so each start-question option can say what it changes;
 * - the doctor rule of the desk's start: a doctor is required when the clinic has doctors, and must be one allowed
 *   for the treatment (review 2026-11-09 «پزشک انتخاب‌نشده»).
 * Rules it guarantees: a doctor with no `clinician_types` list takes every visit, so a clinic that never set them
 * sees every doctor; a treatment whose visits cannot be read (none listed) allows every doctor.
 * Never: change a doctor's list, or start anything (services/store.ts does).
 */
import { db, type Conn } from '../../db/index.js';
import { ValidationError } from '../../lib/errors.js';
import { BRANCHES, type Branch } from '../services/branches.js';
import { readDefinition, startableServices } from '../services/store.js';
import type { Definition } from '../services/definition.js';
import { visitSessions } from '../services/sessionShape.js';

/** What the start dialog knows of one treatment beyond its definition. */
export interface StartGuide {
    /** Staff ids of the doctors allowed to do it; every active doctor when no rule narrows it. */
    doctors: number[];
    /** The picker's group: its category in «درخت درمان», else its branch's name. */
    group: string;
    /** The patient-app type it is connected to (decisions/0289); null when not connected. */
    app_type: string | null;
    /** Its lab works and the start-question answers that pick each (empty answers: every patient). */
    lab_works: Array<{ name: string; answers: Record<string, string> }>;
}

/** The visit type codes a treatment's sessions book (decisions/0296); its path's are not read here. Pure. */
export function sessionVisits(def: Pick<Definition, 'sessions'>): string[] {
    return [...new Set(visitSessions(def.sessions ?? []).map((s) => s.visit))];
}

/**
 * The doctors allowed among `doctors`: those without a list (they take every visit), and those whose list holds one of
 * the treatment's visit types. With no type ids, every doctor. Pure.
 */
export function allowedDoctors(doctors: number[], lists: Map<number, Set<number>>, typeIds: number[]): number[] {
    if (!typeIds.length) return doctors;
    return doctors.filter((d) => !lists.has(d) || typeIds.some((t) => lists.get(d)!.has(t)));
}

/** The clinic's active doctors and each one's visit-type list (missing = every type). No side effects. */
async function doctorLists(conn: Conn, clinicId: number): Promise<{ doctors: number[]; lists: Map<number, Set<number>> }> {
    const [staff, rows] = await Promise.all([
        conn.selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).where('is_active', '=', 1).execute(),
        conn.selectFrom('clinician_types').select(['staff_id', 'appointment_type_id']).where('clinic_id', '=', clinicId).execute(),
    ]);
    const lists = new Map<number, Set<number>>();
    for (const r of rows) lists.set(r.staff_id, (lists.get(r.staff_id) ?? new Set()).add(r.appointment_type_id));
    return { doctors: staff.map((s) => s.id), lists };
}

/** The clinic's visit type ids by code. */
async function typeIdsByCode(conn: Conn, clinicId: number): Promise<Map<string, number>> {
    const rows = await conn.selectFrom('appointment_types').select(['id', 'code']).where('clinic_id', '=', clinicId).execute();
    return new Map(rows.map((r) => [r.code, r.id]));
}

/** Every active treatment's guide, by service id. No side effects. */
export async function startGuides(clinicId: number, conn: Conn = db()): Promise<Map<number, StartGuide>> {
    const [services, categories, types, { doctors, lists }] = await Promise.all([
        conn
            .selectFrom('services as s')
            .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
            .select(['s.id', 's.category', 's.category_id', 's.app_treatment_type', 'v.definition'])
            .where('s.clinic_id', '=', clinicId)
            .where('s.is_active', '=', 1)
            .execute(),
        conn.selectFrom('service_categories').select(['id', 'name']).where('clinic_id', '=', clinicId).execute(),
        typeIdsByCode(conn, clinicId),
        doctorLists(conn, clinicId),
    ]);
    const out = new Map<number, StartGuide>();
    for (const s of services) {
        const def = readDefinition(s.definition);
        const typeIds = sessionVisits(def).map((c) => types.get(c)).filter((id): id is number => id !== undefined);
        out.set(s.id, {
            doctors: allowedDoctors(doctors, lists, typeIds),
            group: categories.find((c) => c.id === s.category_id)?.name ?? BRANCHES[s.category as Branch]?.label ?? BRANCHES.general.label,
            app_type: s.app_treatment_type ?? null,
            lab_works: (def.lab?.works ?? []).map((w) => ({ name: w.name, answers: w.answers })),
        });
    }
    return out;
}

/**
 * The desk's doctor rule at «شروع درمان» (decisions/0299): with doctors in the clinic one must be picked, and only one
 * allowed for this treatment. A clinic with no doctor yet starts without one, as before.
 * Errors: 422 on `clinician_id`. No side effects.
 */
export async function assertStartDoctor(clinicId: number, serviceId: number, clinicianId: number | null | undefined, conn: Conn = db()): Promise<void> {
    const guide = (await startGuides(clinicId, conn)).get(serviceId);
    if (!guide) return;
    const { doctors } = await doctorLists(conn, clinicId);
    if (!doctors.length) return;
    if (!clinicianId) throw ValidationError.of('clinician_id', 'پزشک این درمان را انتخاب کنید.');
    if (!guide.doctors.includes(clinicianId)) throw ValidationError.of('clinician_id', 'این پزشک ویزیت‌های این درمان را انجام نمی‌دهد؛ از «پزشکان» یا صفحهٔ درمان اجازه بدهید، یا پزشک دیگری انتخاب کنید.');
}

/**
 * The treatments «شروع درمان» offers (store.ts `startableServices`), each with its guide. The consultation stays in the
 * list for the server's sake; the dialog leaves it out, since a consultation opens with «مشاوره» (decisions/0299).
 * No side effects.
 */
export async function startChoices(clinicId: number) {
    const [services, guides] = await Promise.all([startableServices(clinicId), startGuides(clinicId)]);
    return services.map((s) => ({ ...s, ...(guides.get(s.id) ?? { doctors: [], group: BRANCHES.general.label, app_type: null, lab_works: [] }) }));
}
