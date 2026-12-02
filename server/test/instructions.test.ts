import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
// After index.js, which registers every fake file.
import { seedInbox } from '../src/domain/lab/fake/inbox.js';
import { fakeIncidentReport } from '../src/domain/lab/fake/incidents.js';
import { fakeAccounts } from '../src/domain/lab/fake/patients.js';
import { startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/** The doctor's instructions and «کارهای انجام‌نشده» (decisions/0020), against the fake lab. */
describe('instructions', () => {
    let w: World;
    const local = (patientId: number) => db().selectFrom('patient_instructions').select(['title', 'body']).where('patient_id', '=', patientId).orderBy('position').execute();
    async function patient(mobile: string, name: string) {
        const id = await w.patient(w.clinicId, name);
        await db().updateTable('patients').set({ mobile }).where('id', '=', id).execute();
        return id;
    }

    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
    });

    it('has no clinic-wide templates page any more: the advice lives in each treatment (decisions/0289)', async () => {
        const owner = await w.as(w.owner);
        expect((await owner.page('/settings/instructions')).status).toBe(404);
    });

    it('gives a patient joining the app the «در اپ» advice of their treatment, and its app type by default', async () => {
        const owner = await w.as(w.owner);
        const fixed = await w.serviceId('ortho_fixed');
        expect((await owner.post(`/services/${fixed}/advice`, { title: 'مسواک', body: 'بعد از هر وعده.', in_app: true, sms: false })).status).toBe(303);
        expect((await owner.post(`/services/${fixed}/advice`, { title: 'کش‌ها', body: 'شب و روز.', in_app: true, sms: false })).status).toBe(303);
        expect((await owner.post(`/services/${fixed}/advice`, { title: 'فقط پیامک', body: 'برای اپ نیست.', in_app: false, sms: true })).status).toBe(303);
        const mina = await patient('09351110001', 'مینا');
        await startTreatment(await w.user(w.owner), mina, { service_id: fixed, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        expect((await owner.page(`/patients/${mina}`)).body.props.app_default_type).toBe('fixed');
        // No type in the form: the treatment's («ارتودنسی ثابت» is connected as «ثابت»).
        expect((await owner.post(`/patients/${mina}/app`, {})).status).toBe(303);
        const expected = [{ title: 'مسواک', body: 'بعد از هر وعده.' }, { title: 'کش‌ها', body: 'شب و روز.' }];
        expect(fakeAccounts().get('09351110001')!.instructions).toEqual(expected);
        expect((await db().selectFrom('patients').select('app_treatment_type').where('id', '=', mina).executeTakeFirstOrThrow()).app_treatment_type).toBe('fixed');
        expect(await local(mina)).toEqual(expected);
        const page = await owner.page(`/patients/${mina}`);
        expect(page.body.props.instructions).toEqual(expected);
        expect(page.body.props.instruction_templates.map((t: { group: string }) => t.group)).toEqual(['ارتودنسی ثابت', 'ارتودنسی ثابت', 'ارتودنسی ثابت']);
    });

    it('keeps a patient\'s own list when they join, and sends every change to the app first', async () => {
        const owner = await w.as(w.owner);
        const ali = await patient('09351110002', 'علی');
        const own = [{ title: 'دستور خاص', body: 'فقط برای علی.' }];
        expect((await owner.put(`/patients/${ali}/instructions`, { instructions: own })).status).toBe(303);
        expect(await local(ali)).toEqual(own);
        expect((await owner.post(`/patients/${ali}/app`, { treatment_type: 'aligner', aligner_total: 20 })).status).toBe(303);
        const account = fakeAccounts().get('09351110002')!;
        expect(account.instructions).toEqual(own);
        const next = [...own, { title: 'غذا', body: 'آدامس نجوید.' }];
        expect((await owner.put(`/patients/${ali}/instructions`, { instructions: next })).status).toBe(303);
        expect(account.instructions).toEqual(next);
        expect(account.log.at(-1)).toMatchObject({ method: 'PUT', path: `/patients/${account.account_id}/instructions` });
        expect(await local(ali)).toEqual(next);
        expect((await owner.put(`/patients/${ali}/instructions`, { instructions: Array.from({ length: 21 }, () => own[0]) })).status).toBe(422);
        // The app refuses (an account it no longer knows): nothing changes here either.
        await db().updateTable('patients').set({ app_account_id: 999_999 }).where('id', '=', ali).execute();
        expect((await owner.put(`/patients/${ali}/instructions`, { instructions: [] })).status).toBe(404);
        expect(await local(ali)).toEqual(next);
        const audit = await db().selectFrom('audit_logs').select(['data']).where('action', '=', 'patient.instructions_updated').execute();
        expect(audit.every((a) => !String(a.data).includes('آدامس'))).toBe(true);
    });

    it('never touches another clinic\'s patient', async () => {
        const owner = await w.as(w.owner);
        const theirs = await w.patient(w.otherClinicId, 'دیگری');
        expect((await owner.put(`/patients/${theirs}/instructions`, { instructions: [] })).status).toBe(404);
    });
});

describe('کارهای انجام‌نشده', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        seedInbox();
    });

    it('lists messages, emergencies and photos to review, urgent first, each pointing at its screen', async () => {
        fakeIncidentReport(w.clinicId, 101, 'trauma', 'urgent', 'افتادم.');
        const me = await w.as(w.owner);
        const page = await me.page('/app/todo');
        expect(page.status).toBe(200);
        expect(page.body.component).toBe('App/Todo');
        const items: Array<{ kind: string; urgent: boolean; target: number; count: number | null }> = page.body.props.items;
        expect(items[0]).toMatchObject({ kind: 'incident', urgent: true });
        expect(items.filter((i) => i.kind === 'photos').map((i) => i.target).sort()).toEqual([2, 3]);
        expect(items.find((i) => i.kind === 'message')).toMatchObject({ target: 101, count: 2 });
    });
});
