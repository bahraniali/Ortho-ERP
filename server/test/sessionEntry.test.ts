import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { STARTING_CATALOGUE } from '../src/domain/clinical/catalogue.js';
import { mouthState, optionLimits, savePreferences, sessionAids } from '../src/domain/clinical/defaults.js';
import { actionSentence } from '../src/domain/clinical/sentence.js';
import { addActions, openSession, previousSession, sessionView } from '../src/domain/clinical/sessions.js';
import { startTreatment } from '../src/domain/services/store.js';
import { endVisit, startWalkIn } from '../src/domain/visits/visits.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** The session entry page's aids: sentences, «مثل دفعهٔ قبل», templates, fitting options (decisions/0060). */
describe('session entry', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const def = (code: string) => STARTING_CATALOGUE.actions.find((a) => a.code === code)!;
    const sessionFor = async (patient: number) => openSession(await w.user(w.owner), await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' }), null);

    it('reads each starting action as a Persian sentence, leaving out what was not filled', () => {
        expect(actionSentence(def('wire'), 'wire', { jaw: 'upper', material: 'niti', size: 'r016', arch_form: 'ovoid' })).toBe('سیم 016 NiTi برای فک بالا گذاشته شد، قوس بیضی.');
        expect(actionSentence(def('elastic'), 'elastic', { pattern: 'class_2', side: 'both', hours: 22 })).toBe('الاستیک کلاس II سمت دو طرف داده شد، 22 ساعت در روز.');
        expect(actionSentence(def('rebond'), 'rebond', { teeth: [21], reason: 'debonded' })).toBe('دندان 21 دوباره باند شد (براکت افتاده).');
        expect(actionSentence(def('chain'), 'chain', { kind: 'power_chain', teeth: [13, 23] })).toBe('پاور چین از دندان 13 تا 23 گذاشته شد.');
        expect(actionSentence(def('aligner'), 'aligner', { set: 5, sets_given: 2, change_days: 14 })).toBe('الاینر ست 5 تا 6 تحویل شد، تعویض هر 14 روز.');
        expect(actionSentence(def('debond'), 'debond', { jaw: 'both', retainer: 'none' })).toBe('هر دو فک دباند شد، بدون نگهدارنده.');
        expect(actionSentence(def('bond'), 'bond', { jaw: 'upper', teeth: [11, 21], bracket: 'metal', slot: 's022' })).toBe('براکت فلزی اسلات 0.022 روی دندان‌های 11، 21 باند شد.');
    });

    it('adds a template or the previous session all together, or nothing when one is wrong', async () => {
        const patient = await w.patient();
        const owner = await w.user(w.owner);
        const first = await sessionFor(patient);
        await addActions(owner, first, { actions: [{ code: 'wire', details: { jaw: 'both', material: 'niti', size: 'r014' } }, { code: 'elastic', details: { pattern: 'class_2' } }] });
        await endVisit(owner, (await db().selectFrom('clinical_sessions').select('visit_id').where('id', '=', first).executeTakeFirstOrThrow()).visit_id, {});
        const second = await sessionFor(patient);
        const e = await addActions(owner, second, { actions: [{ code: 'exam', details: { hygiene: 'good' } }, { code: 'wire', details: { jaw: 'upper' } }] }).then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        expect(Object.keys((e as ValidationError).errors).sort()).toEqual(['actions.1.details.material', 'actions.1.details.size']);
        expect((await sessionView(owner, second)).actions).toHaveLength(0);

        const prev = await previousSession(w.clinicId, second);
        expect(prev).toMatchObject({ actions: [{ code: 'wire', details: { jaw: 'both', material: 'niti', size: 'r014' } }, { code: 'elastic', details: { pattern: 'class_2' } }] });
        await addActions(owner, second, { actions: prev!.actions });
        expect((await sessionView(owner, second)).actions.map((a) => a.code)).toEqual(['wire', 'elastic']);
        expect(await previousSession(w.clinicId, first)).toBeNull();
    });

    it('hides wires a 0.018 slot cannot take, and offers no templates without a treatment (decisions/0227)', async () => {
        const owner = await w.user(w.owner);
        await savePreferences(owner, w.clinicianStaffId, { defaults: { bond: { slot: 's018' } } });
        const patient = await w.patient();
        const aids = await sessionAids(w.clinicId, w.clinicianStaffId, await mouthState(w.clinicId, patient, null), { patientId: patient, treatmentId: null });
        expect(aids.templates).toEqual([]);
        expect(aids.limits).toEqual({ wire: { size: ['x19_25', 'x21_25'] } });
        // The patient's own bonding wins over the doctor's usual slot.
        const s = await sessionFor(patient);
        await addActions(owner, s, { actions: [{ code: 'bond', details: { jaw: 'upper', teeth: [11], bracket: 'metal', slot: 's022' } }] });
        expect(optionLimits(await mouthState(w.clinicId, patient, null), { defaults: { bond: { slot: 's018' } } })).toEqual({});
    });

    it('takes the treatment\'s doctor for a walk-in, so that doctor\'s preferences apply', async () => {
        const patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const visit = await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
        const s = await openSession(await w.user(w.assistant), visit, treatment);
        expect((await db().selectFrom('clinical_sessions').select('clinician_id').where('id', '=', s).executeTakeFirstOrThrow()).clinician_id).toBe(w.clinicianStaffId);
    });

    it('serves the page with the aids and saves a batch through the route', async () => {
        const patient = await w.patient();
        const s = await sessionFor(patient);
        const page = await (await w.as(w.assistant)).page(`/sessions/${s}`);
        expect(Object.keys(page.body.props)).toEqual(expect.arrayContaining(['mouth', 'previous', 'defaults', 'limits', 'wire_sequence', 'templates']));
        const r = await (await w.as(w.assistant)).post(`/sessions/${s}/actions/batch`, { actions: [{ code: 'exam', details: { hygiene: 'fair' } }] });
        expect(r.status).toBe(303);
        expect(await db().selectFrom('clinical_actions').select('id').where('session_id', '=', s).execute()).toHaveLength(1);
        expect((await (await w.as(w.reception)).post(`/sessions/${s}/actions/batch`, { actions: [{ code: 'exam', details: { hygiene: 'fair' } }] })).status).toBe(403);
    });
});
