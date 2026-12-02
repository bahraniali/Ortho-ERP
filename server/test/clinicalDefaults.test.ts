import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson } from '../src/db/json.js';
import { mouthState, nextWire, savePreferences, sessionDefaults } from '../src/domain/clinical/defaults.js';
import { addAction, openSession } from '../src/domain/clinical/sessions.js';
import { startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** Clinical defaults in four layers and the doctor's wire sequence (decisions/0059). */
describe('clinical defaults', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const niti = (size: string) => ({ material: 'niti', size });
    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };

    it('steps through the sequence one wire at a time', () => {
        const seq = [niti('r014'), niti('r016'), niti('x16_22'), { material: 'ss', size: 'x19_25' }];
        expect(nextWire(seq, null)).toEqual(niti('r014'));
        expect(nextWire(seq, niti('r016'))).toEqual(niti('x16_22'));
        expect(nextWire(seq, { material: 'ss', size: 'x19_25' })).toBeNull();
        expect(nextWire(seq, { material: 'tma', size: 'r016' })).toBeNull();
        expect(nextWire([], niti('r014'))).toBeNull();
    });

    it('checks preferences against the catalogue and keeps them to the clinic', async () => {
        const owner = await w.user(w.owner);
        expect(Object.keys(await errorsOf(savePreferences(owner, w.clinicianStaffId, { defaults: { bond: { slot: 's030' } }, wire_sequence: [niti('r099')] })))).toEqual(['defaults.bond.slot', 'wire_sequence.0']);
        await expect(savePreferences(await w.user(w.otherOwner, w.otherClinicId), w.clinicianStaffId, { defaults: {} })).rejects.toMatchObject({ status: 404 });
    });

    it('layers catalogue, clinic, doctor and patient, the later over the earlier', async () => {
        const owner = await w.user(w.owner);
        await savePreferences(owner, null, { defaults: { elastic: { hours: 20, size: 'i3_16' }, bond: { brand: 'American Orthodontics' } } });
        await savePreferences(owner, w.clinicianStaffId, { defaults: { elastic: { hours: 18 }, bond: { system: 'mbt', slot: 's022' } }, wire_sequence: [niti('r014'), niti('r016'), niti('x16_22')] });

        const patient = await w.patient();
        const session = await openSession(owner, await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' }), null);
        const empty = await sessionDefaults(w.clinicId, w.clinicianStaffId, await mouthState(w.clinicId, patient, null));
        expect(empty.elastic).toEqual({ size: 'i3_16', hours: 18 });
        expect(empty.bond).toEqual({ brand: 'American Orthodontics', system: 'mbt', slot: 's022', method: 'direct' });
        expect(empty.wire).toMatchObject({ jaw: 'both', ...niti('r014'), arch_form: 'ovoid' });
        expect((await sessionDefaults(w.clinicId, null, await mouthState(w.clinicId, patient, null))).elastic).toEqual({ size: 'i3_16', hours: 20 });

        await addAction(owner, session, { code: 'wire', details: { jaw: 'both', ...niti('r014') } });
        await addAction(owner, session, { code: 'wire', details: { jaw: 'upper', ...niti('r016') } });
        await addAction(owner, session, { code: 'aligner', details: { set: 3, sets_given: 2 } });
        const state = await mouthState(w.clinicId, patient, null);
        expect(state).toMatchObject({ wire: { upper: niti('r016'), lower: niti('r014') }, aligner_set: 4 });
        const next = await sessionDefaults(w.clinicId, w.clinicianStaffId, state);
        expect(next.wire).toMatchObject({ jaw: 'upper', ...niti('x16_22') });
        expect(next.aligner).toMatchObject({ set: 5, sets_given: 1, change_days: 14 });
    });

    it('lets each doctor edit their own, and those who manage services the clinic\'s', async () => {
        expect((await (await w.as(w.owner)).page('/clinical-preferences/mine')).body.component).toBe('ClinicalPreferences/Edit');
        expect((await (await w.as(w.assistant)).page('/clinical-preferences/mine')).status).toBe(403);
        expect((await (await w.as(w.reception)).page('/clinical-preferences/clinic')).status).toBe(403);
        const saved = await (await w.as(w.owner)).put('/clinical-preferences/clinic', { defaults: { exam: { hygiene: 'good' } } });
        expect(saved.status).toBe(303);
        const row = await db().selectFrom('clinical_preferences').select('prefs').where('clinic_id', '=', w.clinicId).where('staff_key', '=', 0).executeTakeFirstOrThrow();
        expect(readJson<{ defaults: Record<string, unknown> }>(row.prefs, { defaults: {} }).defaults.exam).toEqual({ hygiene: 'good' });
    });
});
