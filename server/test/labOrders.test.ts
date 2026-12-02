import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { config } from '../src/config.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { fakeCases } from '../src/domain/lab/fake/cases.js';
import { saveModules } from '../src/domain/app/modules.js';
import { World } from './world.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PDF = Buffer.from('%PDF-1.4\n%scan of the upper and lower arches');

describe('lab orders', () => {
    let w: World;
    let patient: number;
    let photos: number;
    let scan: number;
    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
        // The lab module is off by default; the owner turns it on in the clinic settings.
        await saveModules(w.clinicId, { app: true, lab: true });
        patient = await w.patient();
        await db().updateTable('patients').set({ gender: 'female' }).where('id', '=', patient).execute();
        const owner = await w.as(w.owner);
        photos = (await owner.raw(`/patients/${patient}/documents/upload?kind=photos`, PNG, 'image/png').expect(200)).body.id;
        scan = (await owner.raw(`/patients/${patient}/documents/upload?kind=scan`, PDF, 'application/pdf').expect(200)).body.id;
    });

    it('creates the case at the lab with the decrypted documents, without the national code', async () => {
        const owner = await w.as(w.owner);
        await owner.put(`/patients/${patient}`, { first_name: 'مینا', last_name: 'کریمی', mobile: '09350000000', birth_date: '2010-05-01', gender: 'female', national_code: '0012345678', medical_alerts: 'آلرژی', notes: 'محرمانه' }).expect(303);
        const r = await owner.post(`/patients/${patient}/lab-orders`, { service: 'aligner', notes: 'الاینر دو فک', document_ids: [photos] });
        expect(r.status).toBe(303);

        const sent = fakeCases().rows;
        expect(sent).toHaveLength(1);
        const c = sent[0];
        expect(c.patient).toEqual({ name: 'مینا کریمی', mobile: '09350000000', birth_date: '2010-05-01', sex: 'female' });
        expect(JSON.stringify(c)).not.toContain('0012345678');
        expect(JSON.stringify(c)).not.toContain('آلرژی');
        expect(JSON.stringify(c)).not.toContain('محرمانه');
        expect(c.documents).toHaveLength(1);
        expect(c.documents[0].mime).toBe('image/png');
        expect(Buffer.from(c.documents[0].base64!, 'base64').equals(PNG)).toBe(true);
        expect(c.missing).toEqual(['scan_upper', 'scan_lower']);

        const rows = await db().selectFrom('lab_orders').selectAll().where('patient_id', '=', patient).execute();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ lab_case_id: c.id, lab_code: c.code, status: 'draft', service: 'aligner' });
        expect(JSON.parse(rows[0].missing!)).toEqual(['scan_upper', 'scan_lower']);
        const log = await db().selectFrom('audit_logs').select('user_id').where('action', '=', 'lab.order_created').where('subject_id', '=', patient).execute();
        expect(log).toEqual([{ user_id: w.owner.id }]);

        const page = await owner.page(`/patients/${patient}`).expect(200);
        expect(page.body.props.lab.can_order).toBe(true);
        expect(page.body.props.lab.orders[0]).toMatchObject({ code: c.code, status: 'draft', missing: ['scan_upper', 'scan_lower'], can_submit: false });
        expect(page.body.props.modules).toEqual({ app: true, lab: true, clinic: true, ortho_ir: false, space: false });
    });

    it('is idempotent: ordering again for the same patient keeps one case and one row', async () => {
        const owner = await w.as(w.owner);
        await owner.post(`/patients/${patient}/lab-orders`, { service: 'aligner', document_ids: [] }).expect(303);
        expect(fakeCases().rows).toHaveLength(1);
        expect(await db().selectFrom('lab_orders').select('id').where('patient_id', '=', patient).execute()).toHaveLength(1);
    });

    it('adds documents (clearing missing items), submits and refreshes', async () => {
        const owner = await w.as(w.owner);
        const order = (await db().selectFrom('lab_orders').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        await owner.post(`/lab/orders/${order}/submit`).expect(422);

        await owner.post(`/lab/orders/${order}/documents`, { document_ids: [scan] }).expect(303);
        const c = fakeCases().rows[0];
        expect(c.documents).toHaveLength(2);
        expect(Buffer.from(c.documents[1].base64!, 'base64').equals(PDF)).toBe(true);
        expect(c.missing).toEqual([]);
        expect(JSON.parse((await db().selectFrom('lab_orders').select('missing').where('id', '=', order).executeTakeFirstOrThrow()).missing!)).toEqual([]);

        await owner.post(`/lab/orders/${order}/submit`).expect(303);
        expect(c.status).toBe('submitted');
        expect((await db().selectFrom('lab_orders').select('status').where('id', '=', order).executeTakeFirstOrThrow()).status).toBe('submitted');

        c.status = 'production';
        c.step = 'printing';
        await owner.post(`/lab/orders/${order}/refresh`).expect(303);
        expect(await db().selectFrom('lab_orders').select(['status', 'step']).where('id', '=', order).executeTakeFirstOrThrow()).toEqual({ status: 'production', step: 'printing' });

        const list = await owner.page('/lab/orders?status=production').expect(200);
        expect(list.body.component).toBe('Lab/Orders');
        expect(list.body.props.orders).toHaveLength(1);
        expect(list.body.props.orders[0]).toMatchObject({ id: order, status: 'production', patient: { id: patient, name: 'مینا کریمی' } });
        expect((await owner.page('/lab/orders?status=draft')).body.props.orders).toHaveLength(0);
    });

    it('refuses documents of another patient or without a file', async () => {
        const owner = await w.as(w.owner);
        const order = (await db().selectFrom('lab_orders').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const other = await w.patient(w.clinicId, 'سارا');
        const foreign = (await owner.raw(`/patients/${other}/documents/upload?kind=photos`, PNG, 'image/png').expect(200)).body.id;
        await owner.post(`/lab/orders/${order}/documents`, { document_ids: [foreign] }).expect(422);
        await owner.post(`/patients/${patient}/documents`, { kind: 'opg' }).expect(303);
        const noFile = (await db().selectFrom('documents').select('id').where('patient_id', '=', patient).where('kind', '=', 'opg').executeTakeFirstOrThrow()).id;
        expect((await owner.post(`/lab/orders/${order}/documents`, { document_ids: [noFile] })).status).toBe(422);
    });

    it('refuses the secretary and other clinics', async () => {
        const reception = await w.as(w.reception);
        await reception.post(`/patients/${patient}/lab-orders`, { service: 'aligner', document_ids: [] }).expect(403);
        await reception.page('/lab/orders').expect(403);
        const order = (await db().selectFrom('lab_orders').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        await reception.post(`/lab/orders/${order}/refresh`).expect(403);
        await saveModules(w.otherClinicId, { app: true, lab: true });
        const otherOwner = await w.as(w.otherOwner);
        await otherOwner.post(`/lab/orders/${order}/refresh`).expect(404);
        expect((await otherOwner.page('/lab/orders')).body.props.orders).toHaveLength(0);
    });

    it('hides everything when the lab module is off', async () => {
        const owner = await w.as(w.owner);
        const before = config.lab.driver;
        config.lab.driver = 'off';
        try {
            await owner.page('/lab/orders').expect(404);
            await owner.post(`/patients/${patient}/lab-orders`, { service: 'aligner', document_ids: [] }).expect(404);
            const page = await owner.page(`/patients/${patient}`).expect(200);
            expect(page.body.props.lab).toBeNull();
            expect(page.body.props.modules).toEqual({ app: false, lab: false, clinic: true, ortho_ir: false, space: false });
        } finally {
            config.lab.driver = before;
        }
    });
});
