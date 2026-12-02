import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { earningsBoard } from '../src/domain/payments/earnings.js';
import { stageDoctor } from '../src/domain/scheduling/doctors.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { treatmentTeams, updateTeam } from '../src/domain/treatments/team.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World } from './world.js';

/** «تیم درمان» (decisions/0202): one treatment, two doctors, each booked for their stages and paid their share. */
describe('care team', () => {
    let w: World;
    let prostho: number;
    let serviceId: number;
    let stageKey: string;
    beforeAll(async () => {
        w = await World.build();
        await addStaff((await w.user(w.owner))!, { name: 'دکتر نیما پروتز', mobile: '09120000078', role: 'clinician' });
        const u = await db().selectFrom('users').select('id').where('mobile', '=', '09120000078').executeTakeFirstOrThrow();
        prostho = (await db().selectFrom('staff').select('id').where('user_id', '=', u.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
        await db().updateTable('staff').set({ is_clinician: 1 }).where('id', '=', prostho).execute();
        serviceId = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        const graph = await db().selectFrom('process_definitions as d').innerJoin('process_versions as v', 'v.id', 'd.current_version_id').select('v.graph').where('d.clinic_id', '=', w.clinicId).where('d.code', '=', def.process).executeTakeFirstOrThrow();
        stageKey = readJson<{ start: string }>(graph.graph, { start: '' }).start;
        const owner = await w.user(w.owner);
        await expect(saveServiceDraft(owner, serviceId, { ...def, team: [{ code: 'surgeon', label: 'جراح', split: 70 }, { code: 'prostho', label: 'پروتز', split: 20 }] })).rejects.toMatchObject({ errors: { team: expect.stringContaining('۱۰۰') } });
        expect(await saveServiceDraft(owner, serviceId, { ...def, team: [{ code: 'surgeon', label: 'جراح', split: 60 }, { code: 'prostho', label: 'پروتز', split: 40, stages: [stageKey] }] })).toEqual({});
        await publishService(owner, serviceId);
    });

    it('starts with a person per role, the lead as the treatment’s doctor, and books each stage with its role', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const t = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' }, team: { prostho } });
        const team = (await treatmentTeams(db(), w.clinicId, [t])).get(t)!;
        expect(team.map((m) => [m.role, m.staff_id])).toEqual([['surgeon', w.clinicianStaffId], ['prostho', prostho]]);
        const stage = await db().selectFrom('stage_instances as s').innerJoin('process_instances as i', 'i.id', 's.instance_id').select('s.id').where('i.treatment_id', '=', t).where('s.stage_key', '=', stageKey).executeTakeFirstOrThrow();
        expect(await stageDoctor(w.clinicId, stage.id)).toBe(prostho);

        await expect(updateTeam(owner, t, { team: { prostho: 999999 } })).rejects.toMatchObject({ errors: { 'team.prostho': expect.any(String) } });
        await updateTeam(owner, t, { team: { surgeon: prostho, prostho: w.clinicianStaffId } });
        expect((await db().selectFrom('patient_treatments').select('clinician_id').where('id', '=', t).executeTakeFirstOrThrow()).clinician_id).toBe(prostho);
        await updateTeam(owner, t, { team: { surgeon: w.clinicianStaffId, prostho } });
    });

    it('shares the treatment’s money by the roles’ shares, whoever saw the visit', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const t = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' }, team: { prostho } });
        const day = addDays(localDate(), -1);
        for (const [kind, effect] of [['charge', 100_000_000], ['payment', -50_000_000]] as const) {
            await db().insertInto('patient_ledger').values({ clinic_id: w.clinicId, patient_id: patient, kind, amount: Math.abs(effect), effect, ref: `test:${kind}`, occurred_at: zonedInstant(day, 720), treatment_id: t }).execute();
        }
        const board = await earningsBoard(w.clinicId, day, day);
        const of = (id: number) => board.doctors.find((d) => d.staff_id === id)!.work;
        expect([of(w.clinicianStaffId).billed, of(w.clinicianStaffId).collected]).toEqual([60_000_000, 30_000_000]);
        expect([of(prostho).billed, of(prostho).collected]).toEqual([40_000_000, 20_000_000]);
    });

    it('keeps a role without a person on the lead, and refuses another clinic’s treatment', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const t = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        expect((await treatmentTeams(db(), w.clinicId, [t])).get(t)!.map((m) => m.staff_id)).toEqual([w.clinicianStaffId, null]);
        const res = await (await w.as(w.otherOwner)).put(`/treatments/${t}/team`, { team: { prostho: null } });
        expect(res.status).toBe(404);
    });
});
