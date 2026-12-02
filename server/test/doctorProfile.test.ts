import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { doctorHeader, doctorOpenWork, doctorPatients, doctorPerformance, doctorWeek } from '../src/domain/doctors/profile.js';
import { doctorBrandChoices, saveDefaultBrand } from '../src/domain/inventory/brands.js';
import { itemOf, saveItem } from '../src/domain/inventory/items.js';
import { mergeKinds } from '../src/domain/inventory/kinds.js';
import { createJob } from '../src/domain/labwork/jobs.js';
import { saveLab, saveLabPrice } from '../src/domain/labwork/labs.js';
import { startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** «پروفایل پزشک» (decisions/0218): a doctor's week, patients and open work. */
describe('doctor profile', () => {
    let w: World;
    let patient: number;
    beforeAll(async () => {
        w = await World.build();
        const owner = await w.user(w.owner);
        patient = await w.patient(w.clinicId, 'نیلوفر');
        const t = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const start = new Date(Date.now() + 3600_000);
        await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('consult'), clinician_id: w.clinicianStaffId, day: localDate(), starts_at: start, ends_at: new Date(start.getTime() + 1200_000), status: 'confirmed' }).execute();
        await db().insertInto('letters').values({ clinic_id: w.clinicId, patient_id: patient, template_code: 'x', template_version: 1, purpose: 'referral', recipient_kind: 'external', recipient_name: 'دکتر جراح', subject: 'جراحی فک', body: '-', attachments: '[]', reply_kind: 'report', status: 'sent', clinician_id: w.clinicianStaffId, created_by: w.owner.id, sent_at: new Date() }).execute();
        await db().insertInto('letters').values({ clinic_id: w.clinicId, patient_id: patient, template_code: 'x', template_version: 1, purpose: 'referral', recipient_kind: 'external', recipient_name: 'دکتر جراح', subject: 'بی‌پاسخ لازم نیست', body: '-', attachments: '[]', reply_kind: 'none', status: 'sent', clinician_id: w.clinicianStaffId, created_by: w.owner.id, sent_at: new Date() }).execute();
        const lab = await saveLab(owner, null, { name: 'لابراتوار مهر', phone: '02144556677' });
        await saveLabPrice(owner, lab, null, { name: 'روکش زیرکونیا', price: 25_000_000, turnaround_days: 5 });
        const price = (await db().selectFrom('dental_lab_prices').select('id').where('lab_id', '=', lab).executeTakeFirstOrThrow()).id;
        await createJob(owner, patient, { lab_id: lab, price_id: price, treatment_id: t });
    });

    it('is only for an active doctor of the clinic', async () => {
        expect(await doctorHeader(w.clinicId, w.clinicianStaffId)).toMatchObject({ id: w.clinicianStaffId });
        const other = await db().selectFrom('staff').select('id').where('clinic_id', '=', w.otherClinicId).executeTakeFirstOrThrow();
        await expect(doctorHeader(w.clinicId, other.id)).rejects.toMatchObject({ status: 404 });
        const reception = await db().selectFrom('staff').select('id').where('user_id', '=', w.reception.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        await expect(doctorHeader(w.clinicId, reception.id)).rejects.toMatchObject({ status: 404 });
    });

    it('shows today, the week ahead and the nearest free time', async () => {
        const week = await doctorWeek(w.clinicId, w.clinicianStaffId);
        expect(week.today.map((r) => r.patient.id)).toContain(patient);
        expect(week.days).toHaveLength(7);
        expect(week.days[0]).toEqual({ day: localDate(), booked: 1 });
        expect(week.free.length).toBeGreaterThan(0);
        expect(week.free[0].type.name).toBeTruthy();
    });

    it('lists the doctor\'s patients in treatment', async () => {
        const list = await doctorPatients(w.clinicId, w.clinicianStaffId);
        expect(list).toEqual([expect.objectContaining({ id: patient, treatments: [expect.any(String)], behind: false, lost: false })]);
    });

    it('lists letters waiting for an answer and open lab jobs, not letters that need none', async () => {
        const work = await doctorOpenWork(w.clinicId, w.clinicianStaffId);
        expect(work.letters.map((l) => l.subject)).toEqual(['جراحی فک']);
        expect(work.lab).toEqual([expect.objectContaining({ patient: { id: patient, name: expect.stringContaining('نیلوفر') } })]);
    });

    it('opens each tab for reception and refuses a stranger to the calendar', async () => {
        const reception = await w.as(w.reception);
        for (const tab of ['week', 'patients', 'work']) {
            const res = await reception.page(`/doctors/${w.clinicianStaffId}?tab=${tab}`).expect(200);
            expect(res.body.component).toBe('Doctors/Show');
            expect(res.body.props.tab).toBe(tab);
        }
        const other = await db().selectFrom('staff').select('id').where('clinic_id', '=', w.otherClinicId).executeTakeFirstOrThrow();
        await reception.page(`/doctors/${other.id}`).expect(404);
    });

    it('counts the doctor\'s work in a period, without money (decisions/0219)', async () => {
        const yesterday = addDays(localDate(), -1);
        const at = new Date(Date.now() - 86400_000);
        await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('consult'), clinician_id: w.clinicianStaffId, day: yesterday, starts_at: at, ends_at: new Date(at.getTime() + 1200_000), status: 'no_show' }).execute();
        const p = await doctorPerformance(w.clinicId, w.clinicianStaffId, yesterday, localDate());
        expect(p.visits).toEqual({ completed: 0, no_show: 1, cancelled: 0 });
        expect(p.treatments).toMatchObject({ started: 1, completed: 0, stopped: 0, by_service: [{ service: expect.any(String), started: 1 }] });
        expect(JSON.stringify(p)).not.toMatch(/price|amount|billed|earning/);
        expect((await doctorPerformance(w.clinicId, w.clinicianStaffId, addDays(localDate(), -40), addDays(localDate(), -30))).treatments.started).toBe(0);
    });

    it('shows «کارکرد» to reception and to the doctor themself, not to an assistant', async () => {
        const url = (id: number) => `/doctors/${id}?tab=performance`;
        const res = await (await w.as(w.reception)).page(url(w.clinicianStaffId)).expect(200);
        expect(res.body.props.performance.visits).toBeDefined();
        const assistant = await w.as(w.assistant);
        await assistant.page(url(w.clinicianStaffId)).expect(403);
        expect((await assistant.page(`/doctors/${w.clinicianStaffId}`).expect(200)).body.props.tabs).toEqual(['week', 'patients', 'work']);
        const own = await db().selectFrom('staff').select('id').where('user_id', '=', w.assistant.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow();
        await db().updateTable('staff').set({ is_clinician: 1 }).where('id', '=', own.id).execute();
        await assistant.page(url(own.id)).expect(200);
    });

    it('shows «مالی» to finance and the doctor, never to reception (decisions/0220)', async () => {
        const url = `/doctors/${w.clinicianStaffId}?tab=finance`;
        await (await w.as(w.reception)).page(url).expect(403);
        const res = await (await w.as(w.finance)).page(url).expect(200);
        expect(res.body.props.board.doctors.map((d: { staff_id: number }) => d.staff_id)).toEqual([w.clinicianStaffId]);
        expect(res.body.props.can_settle).toBe(true);
        expect(res.body.props.tabs).not.toContain('settings');
        expect((await (await w.as(w.owner)).page(url).expect(200)).body.props.tabs).toEqual(['week', 'patients', 'work', 'performance', 'finance', 'settings']);
    });

    it('gathers the doctor\'s settings, with their own brand of each kind that has more than one', async () => {
        const owner = await w.user(w.owner);
        const item = (name: string) => saveItem(owner, null, { name, category: 'bonding', usage_unit: 'عدد', purchase_unit: 'بسته', per_purchase: 1 });
        const [a, b] = [await item('باندینگ الف'), await item('باندینگ ب')];
        await item('سیم تنها');
        const kind = (await itemOf(w.clinicId, a)).kind.id;
        await mergeKinds(owner, kind, { kind_ids: [(await itemOf(w.clinicId, b)).kind.id], name: 'باندینگ' });
        await saveDefaultBrand(owner, { kind_id: kind, staff_id: w.clinicianStaffId, item_id: b });
        const choices = await doctorBrandChoices(w.clinicId, w.clinicianStaffId);
        expect(choices).toEqual([expect.objectContaining({ kind: { id: kind, name: 'باندینگ' }, chosen: b })]);
        expect(choices[0].items).toHaveLength(2);
        const res = await (await w.as(w.owner)).page(`/doctors/${w.clinicianStaffId}?tab=settings`).expect(200);
        expect(res.body.props.settings).toMatchObject({ profile: { id: w.clinicianStaffId }, brands: [{ chosen: b }] });
        await (await w.as(w.reception)).page(`/doctors/${w.clinicianStaffId}?tab=settings`).expect(403);
    });
});
