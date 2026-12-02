import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { completeStage } from '../src/domain/bpms/engine.js';
import { addAction, amendSession, openSession, signSession } from '../src/domain/clinical/sessions.js';
import { signJobOrder } from '../src/domain/labwork/jobOrders.js';
import { awaitedJobs, moveJob, patientJobs, planJob } from '../src/domain/labwork/jobs.js';
import { saveLab, saveLabPrice } from '../src/domain/labwork/labs.js';
import { bookAppointment, changeStatus, suggest } from '../src/domain/scheduling/booking.js';
import { worksFor, upgradeLabWorks } from '../src/domain/services/labWorks.js';
import { treatmentLinks } from '../src/domain/services/links.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** A treatment's lab works (decisions/0290): the old single lab migrated, the answer's work, the signed visit's job. */
describe('treatment lab works', () => {
    let w: World;
    let serviceId: number;
    let lab: number;
    let hawley: number;
    let expansion: number;
    let typeId: number;
    let slot = 0;

    const priceOf = async (name: string) => (await db().selectFrom('dental_lab_prices').select('id').where('lab_id', '=', lab).where('name', '=', name).executeTakeFirstOrThrow()).id;
    const definition = async () => (await serviceDetail(w.clinicId, serviceId)).definition;
    const draftWith = async (patch: Record<string, unknown>) => saveServiceDraft(await w.user(w.owner), serviceId, { ...(await definition()), ...patch });
    const works = (orderAfter: string[]) => ({
        enabled: true,
        works: [
            { key: 'hawley', name: 'پلاک هاولی', lab_id: lab, price_id: hawley, steps: [], final_days: 6, answers: { bracket: 'metal' }, order_after: orderAfter },
            { key: 'expansion', name: 'پلاک اکسپنشن', lab_id: lab, price_id: expansion, steps: [{ name: 'رکورد بایت', days: 4, optional: false }], final_days: 8, answers: { bracket: 'ceramic' }, order_after: orderAfter },
        ],
    });

    /** A patient on the treatment with this bracket answer, past its first two stages. */
    const treated = async (bracket: string) => {
        const owner = await w.user(w.owner);
        const patient = await w.patient();
        const treatment = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket, months: '18' } });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        await completeStage(owner, (await w.openStage(patient)).id, 'done', { reason: 'آزمون' });
        return { patient, treatment };
    };

    /** A signed session of the treatment at an «adjustment» visit today. */
    const signedVisit = async (t: { patient: number; treatment: number }) => {
        const stage = await w.openStage(t.patient);
        const start = new Date(Date.now() + 600_000 + slot++ * 1_800_000);
        const r = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: t.patient, stage_instance_id: stage.id, appointment_type_id: typeId, clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1_200_000), status: 'confirmed' }).executeTakeFirstOrThrow();
        await changeStatus(await w.user(w.reception), Number(r.insertId), 'checked_in');
        const visit = (await db().selectFrom('visits').select('id').where('appointment_id', '=', Number(r.insertId)).executeTakeFirstOrThrow()).id;
        const session = await openSession(await w.user(w.assistant), visit, t.treatment);
        await addAction(await w.user(w.assistant), session, { code: 'rebond', details: { teeth: [11], reason: 'debonded' } });
        await sign(session);
        return session;
    };
    const sign = async (session: number) => {
        const version = (await db().selectFrom('clinical_sessions').select('version').where('id', '=', session).executeTakeFirstOrThrow()).version;
        await signSession(await w.user(w.owner), session, { version, outcome: 'continue' });
    };

    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        serviceId = await w.serviceId('ortho_fixed');
        typeId = await w.typeId('adjustment');
        lab = await saveLab(owner, null, { name: 'لابراتوار ارتو' });
        await saveLabPrice(owner, lab, null, { name: 'پلاک هاولی', price: 8_000_000, turnaround_days: 5 });
        await saveLabPrice(owner, lab, null, { name: 'پلاک اکسپنشن', price: 12_000_000 });
        hawley = await priceOf('پلاک هاولی');
        expansion = await priceOf('پلاک اکسپنشن');
    });

    it('turns the old single lab into one lab work in the published version and the draft, once', async () => {
        const versions = await db().selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', serviceId).where('status', 'in', ['published', 'draft']).execute();
        for (const v of versions) await db().updateTable('service_versions').set({ definition: toJson({ ...readJson<object>(v.definition, {}), lab: { lab_id: lab, price_id: hawley } }) }).where('id', '=', v.id).execute();
        expect(await upgradeLabWorks(db(), w.clinicId)).toBe(versions.length);
        expect(await upgradeLabWorks(db(), w.clinicId)).toBe(0);
        const lab0 = (await definition()).lab;
        expect(lab0).toMatchObject({ enabled: true, works: [{ key: 'work_1', name: 'پلاک هاولی', lab_id: lab, price_id: hawley, steps: [], answers: {}, order_after: [] }] });
    });

    it('picks the patient\'s lab work from the start answer and checks what a work names', async () => {
        expect(await draftWith({ lab: works(['adjustment']) })).toEqual({});
        const parsed = (await definition()).lab;
        expect(worksFor(parsed, { bracket: 'ceramic' }).map((x) => x.key)).toEqual(['expansion']);
        expect(worksFor({ ...parsed, enabled: false }, { bracket: 'ceramic' })).toEqual([]);

        const bad = works(['nope']);
        bad.works[0].answers = { bracket: 'gold' };
        const errors = await draftWith({ lab: bad });
        // The list places every work (decisions/0317): an order after a visit it does not have is not kept, so only
        // the answer is wrong.
        expect(Object.keys(errors).sort()).toEqual(['lab.works.0.answers']);
        expect((await definition()).lab.works.map((x) => x.order_after)).toEqual([['adjustment'], ['adjustment']]);

        expect(await draftWith({ lab: works(['adjustment']) })).toEqual({});
        await publishService(await w.user(w.owner), serviceId);
        const t = await treated('ceramic');
        expect((await treatmentLinks(w.clinicId, [t.treatment]))[t.treatment].lab).toEqual({ lab_id: lab, price_id: expansion });
    });

    it('makes one job when the ordering visit is signed, with its due day, and never twice', async () => {
        const t = await treated('ceramic');
        const session = await signedVisit(t);
        const [job] = await patientJobs(w.clinicId, t.patient);
        expect(job).toMatchObject({ title: 'پلاک اکسپنشن', status: 'ready', cost: 12_000_000, due_on: addDays(localDate(), 4), ordered_by_session: true, round: 0 });
        expect(job.plan.map((p) => p.name)).toEqual(['رکورد بایت', 'تحویل']);

        await amendSession(await w.user(w.owner), session, { reason: 'اصلاح یادداشت' });
        await sign(session);
        expect(await patientJobs(w.clinicId, t.patient)).toHaveLength(1);

        // Round by round: the bite record comes back for the try-in, then goes on to delivery without a note.
        const owner = await w.user(w.owner);
        // The doctor signs the generated order first (decisions/0291).
        await signJobOrder(owner, job.id, { values: {} });
        await moveJob(owner, job.id, { to: 'sent', confirm_unpaid: true });
        await moveJob(owner, job.id, { to: 'received' });
        await moveJob(owner, job.id, { to: 'try_in' });
        await moveJob(owner, job.id, { to: 'sent', confirm_unpaid: true });
        const [again] = await patientJobs(w.clinicId, t.patient);
        expect(again).toMatchObject({ status: 'sent', due_on: addDays(localDate(), 8), round: 1 });

        // One patient's extra try-in and a later date.
        await planJob(owner, job.id, { steps: [{ name: 'رکورد بایت', days: 4 }, { name: 'امتحان', days: 3 }], final_days: 8, due_on: addDays(localDate(), 12) });
        const [planned] = await patientJobs(w.clinicId, t.patient);
        expect(planned.plan.map((p) => p.name)).toEqual(['رکورد بایت', 'امتحان', 'تحویل']);
        expect(planned.due_on).toBe(addDays(localDate(), 12));
    });

    it('makes no job for a work the patient\'s answer does not pick or a visit that does not order it', async () => {
        const t = await treated('metal');
        // The list places the works (decisions/0317): taking their rows out is what orders them after no visit.
        await draftWith({ lab: works([]), sessions: (await definition()).sessions?.filter((x) => !x.lab) });
        await publishService(await w.user(w.owner), serviceId);
        // The treatment keeps the version it started with (decisions/0290), which orders after «adjustment».
        await signedVisit(t);
        expect((await patientJobs(w.clinicId, t.patient)).map((j) => j.title)).toEqual(['پلاک هاولی']);
        const later = await treated('metal');
        await signedVisit(later);
        expect(await patientJobs(w.clinicId, later.patient)).toEqual([]);
    });

    it('warns when a visit that waits for the lab is booked while the job is out', async () => {
        await draftWith({ lab: works(['adjustment']) });
        await publishService(await w.user(w.owner), serviceId);
        const t = await treated('ceramic');
        await signedVisit(t);
        expect(await awaitedJobs(db(), w.clinicId, t.patient)).toHaveLength(1);
        await db().updateTable('appointment_types').set({ needs_lab: 1 }).where('id', '=', typeId).execute();
        const day = addDays(localDate(), 7);
        const [free] = await suggest(w.clinicId, typeId, day, 14, { clinicianId: w.clinicianStaffId, limit: 1 });
        const r = await bookAppointment(await w.user(w.reception), { patient_id: t.patient, appointment_type_id: typeId, day: free.day, start: free.start, clinician_id: w.clinicianStaffId });
        expect(r.warnings.join(' ')).toContain('کار لابراتوار هنوز به مطب نرسیده است: پلاک اکسپنشن');
        await db().updateTable('appointment_types').set({ needs_lab: 0 }).where('id', '=', typeId).execute();
    });
});
