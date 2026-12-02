import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { graphSchema, type Graph } from '../src/domain/bpms/graph.js';
import { publishImpact, trialRun, type TrialPatient } from '../src/domain/bpms/trial.js';
import { startTreatment } from '../src/domain/services/store.js';
import { STARTER_PROCESSES, starterGraph } from '../src/domain/system/starter.js';
import { World } from './world.js';

/** «اجرای آزمایشی» and the publish preview of the process builder (decisions/0169). */
describe('process trial run and publish impact', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });
    const consultation = () => starterGraph(STARTER_PROCESSES.find((p) => p.code === 'consultation')!);
    const teen: TrialPatient = { age: 14, documents: [], medical_yes: [], medical_complete: false };

    it('stops at each person\'s stage with its prerequisites for this patient and the outcomes it offers', () => {
        const first = trialRun(consultation(), teen, []);
        expect(first.steps).toEqual([]);
        expect(first.at?.key).toBe('consult_visit');
        expect(first.at?.prerequisites.map((p) => p.ok)).toEqual([false, false]);
        expect(first.at?.outcomes.map((o) => o.key)).toEqual(['records', 'not_yet', 'declined', 'no_need']);
        const withOpg = trialRun(consultation(), { ...teen, documents: ['opg'], medical_complete: true }, []);
        expect(withOpg.at?.prerequisites.every((p) => p.ok)).toBe(true);
        const second = trialRun(consultation(), teen, ['records']);
        expect(second.steps.map((s) => s.outcome)).toEqual(['نیاز به درمان دارد']);
        expect(second.at?.key).toBe('file_and_advance');
        const ended = trialRun(consultation(), teen, ['declined']);
        expect(ended.at).toBeNull();
    });

    it('moves automatic stages by itself, using the patient\'s facts', () => {
        const g: Graph = graphSchema.parse({
            start: 'check',
            stages: [
                { key: 'check', label: 'سن', kind: 'auto', outcomes: [{ key: 'minor', label: 'زیر ۱۸', next: 'guardian', when: { fact: 'patient:age', op: 'lte', value: 17 } }, { key: 'adult', label: 'بزرگسال', next: null }] },
                { key: 'guardian', label: 'رضایت ولی', kind: 'task', outcomes: [{ key: 'done', label: 'امضا شد', next: null }] },
            ],
        });
        const minor = trialRun(g, teen, []);
        expect(minor.steps).toEqual([expect.objectContaining({ label: 'سن', outcome: 'زیر ۱۸', by_itself: true })]);
        expect(minor.at?.key).toBe('guardian');
        expect(trialRun(g, { ...teen, age: 30 }, []).at).toBeNull();
    });

    it('a choice the stage does not offer stops there instead of jumping ahead', () => {
        expect(trialRun(consultation(), teen, ['nope']).at?.key).toBe('consult_visit');
    });

    it('tells before publishing how many treatments run and which sit on a removed stage', async () => {
        const proc = await db().selectFrom('process_definitions').select('id').where('clinic_id', '=', w.clinicId).where('code', '=', 'consultation').executeTakeFirstOrThrow();
        const patient = await w.patient(w.clinicId, 'نمونه');
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('consultation'), form: {} });
        const draft = consultation();
        const without = { ...draft, stages: draft.stages.filter((s) => s.key !== 'consult_visit'), start: 'records_visit' };
        const impact = await publishImpact(w.clinicId, proc.id, without);
        expect(impact.running).toBe(1);
        expect(impact.started_last_30_days).toBe(1);
        expect(impact.on_removed_stages).toEqual([{ label: 'ویزیت مشاوره', count: 1 }]);
        expect((await publishImpact(w.clinicId, proc.id, draft)).on_removed_stages).toEqual([]);
        const owner = await w.as(w.owner);
        const res = await owner.post(`/processes/${proc.id}/impact`, { graph: draft });
        expect(res.status).toBe(200);
        expect(res.body.running).toBe(1);
    });
});
