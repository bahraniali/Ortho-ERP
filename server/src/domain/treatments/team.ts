/**
 * «تیم درمان» (decisions/0202): one treatment done by several doctors, e.g. an implant placed by a surgeon
 * and restored by a prosthodontist, or a root canal and its crown by two people. The service names the
 * roles (definition.ts `team`): each role's share of the treatment's money and the process stages its
 * person does; the treatment holds who fills each role (`treatment_team`).
 *
 * Rules it guarantees:
 * - the first role leads, and its person is the treatment's doctor (`patient_treatments.clinician_id`),
 *   so everything that already reads the treatment's doctor keeps working;
 * - a stage a role does is booked with that role's person; any other stage with the treatment's doctor;
 * - in the doctors' earnings, every rial of the treatment is shared by the roles' shares; a role still
 *   without a person leaves its share with the lead (decided by the development team under the owner's go
 *   2026-11-01; to review);
 * - only active doctors of the clinic fill a role. Every change is audited `treatment.team_updated`.
 * Never: change a service's roles from here, or reach another clinic's treatments.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import type { TeamRole } from '../services/definition.js';

/** One role of a treatment's team, with who fills it. */
export interface TeamMember { role: string; label: string; split: number; specialty: string | null; stages: string[]; staff_id: number | null; name: string | null }

/** A service version's roles, read leniently: an old definition without a team has none. */
const rolesOf = (definition: unknown): TeamRole[] => (readJson<{ team?: TeamRole[] }>(definition, {}).team ?? []);

/**
 * The teams of the given treatments of a clinic, by treatment id; a treatment whose service has no
 * roles is left out. The lead role falls back to the treatment's doctor. No side effects.
 */
export async function treatmentTeams(conn: Conn, clinicId: number, treatmentIds: number[]): Promise<Map<number, TeamMember[]>> {
    const out = new Map<number, TeamMember[]>();
    if (!treatmentIds.length) return out;
    const treatments = await conn
        .selectFrom('patient_treatments as t')
        .innerJoin('service_versions as v', 'v.id', 't.service_version_id')
        .select(['t.id', 't.clinician_id', 'v.definition'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.id', 'in', treatmentIds)
        .execute();
    const withTeam = treatments.map((t) => ({ ...t, roles: rolesOf(t.definition) })).filter((t) => t.roles.length);
    if (!withTeam.length) return out;
    const rows = await conn.selectFrom('treatment_team').select(['treatment_id', 'role', 'staff_id']).where('clinic_id', '=', clinicId).where('treatment_id', 'in', withTeam.map((t) => t.id)).execute();
    const people = new Set<number>([...rows.map((r) => r.staff_id), ...withTeam.map((t) => t.clinician_id)].filter((id): id is number => !!id));
    const names = people.size ? new Map((await conn.selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.id', 'in', [...people]).execute()).map((s) => [s.id, s.name])) : new Map<number, string>();
    for (const t of withTeam) {
        out.set(
            t.id,
            t.roles.map((r, k) => {
                const row = rows.find((x) => x.treatment_id === t.id && x.role === r.code);
                const staffId = row ? row.staff_id : k === 0 ? t.clinician_id : null;
                return { role: r.code, label: r.label, split: r.split, specialty: r.specialty ?? null, stages: r.stages, staff_id: staffId, name: staffId ? (names.get(staffId) ?? null) : null };
            }),
        );
    }
    return out;
}

/**
 * How a treatment's money is shared in the earnings: each role's person and the fraction they get; a
 * role without a person adds its share to the lead's. No side effects.
 */
export function earningParts(team: TeamMember[]): Array<{ staffId: number | null; fraction: number }> {
    const lead = team[0]?.staff_id ?? null;
    const parts = new Map<number | null, number>();
    for (const m of team) {
        const who = m.staff_id ?? lead;
        parts.set(who, (parts.get(who) ?? 0) + m.split / 100);
    }
    return [...parts].map(([staffId, fraction]) => ({ staffId, fraction }));
}

/** The active doctors of a clinic among `ids`; throws ValidationError on `field` when one is not. */
async function checkDoctors(conn: Conn, clinicId: number, ids: number[], field: (id: number) => string): Promise<void> {
    if (!ids.length) return;
    const found = new Set((await conn.selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).where('is_active', '=', 1).where('id', 'in', ids).execute()).map((s) => s.id));
    const missing = ids.find((id) => !found.has(id));
    if (missing) throw ValidationError.of(field(missing), 'این فرد پزشک فعال این مطب نیست.');
}

const picksSchema = z.record(z.string().max(40), z.coerce.number().int().positive().nullable()).default({});

/**
 * Fill a just-started treatment's roles, inside startTreatment's transaction: the picks given, the lead
 * with the treatment's doctor when not picked. Throws ValidationError `team.<role>` for an unknown role
 * or someone who is not an active doctor. Result: the lead's person, for the treatment's doctor.
 */
export async function startTeam(tx: Tx, t: { clinicId: number; treatmentId: number; roles: TeamRole[]; picks: unknown; doctorId: number | null; userId: number | null }): Promise<number | null> {
    if (!t.roles.length) return t.doctorId;
    const picks = parse(picksSchema, t.picks ?? {});
    const unknown = Object.keys(picks).find((code) => !t.roles.some((r) => r.code === code));
    if (unknown) throw ValidationError.of(`team.${unknown}`, 'این نقش در این خدمت نیست.');
    await checkDoctors(tx, t.clinicId, Object.values(picks).filter((id): id is number => !!id), (id) => `team.${Object.keys(picks).find((k) => picks[k] === id)}`);
    const people = t.roles.map((r, k) => picks[r.code] ?? (k === 0 ? t.doctorId : null));
    await tx.insertInto('treatment_team').values(t.roles.map((r, k) => ({ clinic_id: t.clinicId, treatment_id: t.treatmentId, role: r.code, staff_id: people[k], updated_by: t.userId }))).execute();
    return people[0];
}

const updateSchema = z.object({ team: picksSchema });

/**
 * Change who fills a treatment's roles (`treatments.manage`). Input: { team: { role: staff id or null } }.
 * The lead's person becomes the treatment's doctor. Throws 404 for another clinic's treatment;
 * ValidationError `team` (the service has no roles), `team.<role>` (unknown role, not an active
 * doctor). Side effect: audit `treatment.team_updated`.
 */
export async function updateTeam(user: AuthUser, treatmentId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const t = await db().selectFrom('patient_treatments as t').innerJoin('service_versions as v', 'v.id', 't.service_version_id').select(['t.id', 't.clinician_id', 'v.definition']).where('t.id', '=', treatmentId).where('t.clinic_id', '=', clinicId).executeTakeFirst();
    if (!t) throw new HttpError(404);
    const roles = rolesOf(t.definition);
    if (!roles.length) throw ValidationError.of('team', 'این خدمت تیم درمان ندارد.');
    const { team } = parse(updateSchema, input);
    const unknown = Object.keys(team).find((code) => !roles.some((r) => r.code === code));
    if (unknown) throw ValidationError.of(`team.${unknown}`, 'این نقش در این خدمت نیست.');
    await checkDoctors(db(), clinicId, Object.values(team).filter((id): id is number => !!id), (id) => `team.${Object.keys(team).find((k) => team[k] === id)}`);
    await transaction(async (tx) => {
        for (const [role, staffId] of Object.entries(team)) {
            await tx.insertInto('treatment_team').values({ clinic_id: clinicId, treatment_id: treatmentId, role, staff_id: staffId, updated_by: user.id }).onDuplicateKeyUpdate({ staff_id: staffId, updated_by: user.id }).execute();
        }
        if (roles[0].code in team) await tx.updateTable('patient_treatments').set({ clinician_id: team[roles[0].code] }).where('id', '=', treatmentId).execute();
        await audit('treatment.team_updated', { type: 'treatment', id: treatmentId }, { team }, tx);
    });
}

/**
 * The person whose role does a stage of a treatment, for booking its visit; null when no role names
 * the stage or the role has no one yet (the caller falls back to the treatment's doctor). No side effects.
 */
export async function stagePerson(clinicId: number, treatmentId: number, stageKey: string): Promise<number | null> {
    const team = (await treatmentTeams(db(), clinicId, [treatmentId])).get(treatmentId);
    return team?.find((m) => m.stages.includes(stageKey))?.staff_id ?? null;
}
