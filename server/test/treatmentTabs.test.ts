import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addAction, openSession } from '../src/domain/clinical/sessions.js';
import { startTreatment, updateServiceMeta } from '../src/domain/services/store.js';
import { startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** Each treatment's tab on the patient page: its branch and, for orthodontics, the visit chart (decisions/0067). */
describe('treatment tabs', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const start = async (patient: number, code: string) => {
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId(code), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        return (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
    };

    it('sends an orthodontic treatment with its branch, the mouth now and each session in words', async () => {
        const patient = await w.patient();
        const treatment = await start(patient, 'ortho_fixed');
        const session = await openSession(await w.user(w.owner), await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' }), treatment);
        await addAction(await w.user(w.owner), session, { code: 'wire', details: { jaw: 'both', material: 'niti', size: 'r014' } });

        const page = await (await w.as(w.reception)).page(`/patients/${patient}`);
        const t = page.body.props.treatments.find((x: { id: number }) => x.id === treatment);
        expect(t).toMatchObject({ branch: 'ortho', branch_label: 'ارتودنسی', branch_color: expect.stringMatching(/^#/) });
        expect(t.chart.mouth.wire).toEqual({ upper: { material: 'niti', size: 'r014' }, lower: { material: 'niti', size: 'r014' } });
        expect(t.chart.words.wire.code).toBe('wire');
        expect(t.chart.sessions).toHaveLength(1);
        expect(t.chart.sessions[0]).toMatchObject({ id: session, status: 'draft', signer: null });
        expect(t.chart.sessions[0].actions).toHaveLength(1);
        expect(t.chart.sessions[0].actions[0]).toContain('سیم');
    });

    it('gives another branch its colour but no orthodontic section, and keeps branches to the list', async () => {
        const owner = await w.user(w.owner);
        const service = await w.serviceId('ortho_fixed');
        const name = (await db().selectFrom('services').select('name').where('id', '=', service).executeTakeFirstOrThrow()).name;
        const e = await updateServiceMeta(owner, service, { name, category: 'astrology' }).then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);

        await updateServiceMeta(owner, service, { name, category: 'implant' });
        const patient = await w.patient();
        const treatment = await start(patient, 'ortho_fixed');
        const t = (await (await w.as(w.owner)).page(`/patients/${patient}`)).body.props.treatments.find((x: { id: number }) => x.id === treatment);
        expect(t).toMatchObject({ branch: 'implant', branch_label: 'ایمپلنت', chart: null });
        await updateServiceMeta(owner, service, { name, category: 'ortho' });
    });

    it('offers the branches on the service page', async () => {
        const page = await (await w.as(w.owner)).page(`/services/${await w.serviceId('ortho_fixed')}`);
        expect(page.body.props.branches.map((b: { value: string }) => b.value)).toContain('endo');
    });
});
