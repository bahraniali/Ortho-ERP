import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { patientJourney, usualPathAfter } from '../src/domain/bpms/journey.js';
import type { Graph } from '../src/domain/bpms/graph.js';
import { startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/** «مسیر درمان من» (decisions/0109): done, now and the usual path ahead, as the patient sees it. */
describe('treatment journey', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const stage = (key: string, kind: string, next: string | null, extra: object = {}) => ({ key, label: key, kind, role: 'any', description: '', checklist: [], prerequisites: [], on_enter: [], outcomes: [{ key: 'ok', label: 'ok', next, actions: [] }], ...extra });

    it('follows first outcomes, hides waits, and never goes round a loop', () => {
        const g = { start: 'a', stages: [stage('a', 'appointment', 'w'), stage('w', 'wait', 'b', { wait_days: 7 }), stage('b', 'appointment', 'c'), stage('c', 'task', 'a')] } as unknown as Graph;
        expect(usualPathAfter(g, 'a', new Set(['a'])).map((s) => s.key)).toEqual(['b', 'c']);
    });

    it("shows the patient's own process with the clinic's patient wording", async () => {
        const patient = await w.patient(w.clinicId, 'نیما');
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
        const [j] = await patientJourney(w.clinicId, patient);
        expect(j.steps.filter((s) => s.state === 'current')).toHaveLength(1);
        expect(j.steps.every((s) => typeof s.label === 'string' && s.label.length > 0)).toBe(true);
        expect(await patientJourney(w.clinicId, await w.patient(w.clinicId, 'دیگری'))).toEqual([]);
        // Staff fields never leave: only label, text, state and day.
        expect(Object.keys(j.steps[0]).sort()).toEqual(['done_on', 'label', 'state', 'text']);
        const other = await db().selectFrom('process_instances').select('id').where('patient_id', '=', patient).execute();
        expect(other.length).toBeGreaterThan(0);
    });
});
