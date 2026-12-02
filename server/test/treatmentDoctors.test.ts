import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { takingType } from '../src/domain/scheduling/doctors.js';
import { categoryDoctors, treatmentDoctors } from '../src/domain/services/treatmentDoctors.js';
import { World } from './world.js';

/** «پزشکان مجاز» of a treatment and a category, kept in the list booking reads (decisions/0210). */
describe('allowed doctors', () => {
    let w: World;
    let fixed: number;
    let aligner: number;
    const listOf = async (staffId: number) => (await db().selectFrom('clinician_types').select('appointment_type_id').where('staff_id', '=', staffId).execute()).map((r) => r.appointment_type_id);
    const standing = async (service: number) => (await treatmentDoctors(w.clinicId, service)).doctors.find((d) => d.id === w.clinicianStaffId)!.allowed;

    beforeAll(async () => {
        w = await World.build();
        fixed = await w.serviceId('ortho_fixed');
        aligner = await w.serviceId('ortho_aligner');
        await db().deleteFrom('clinician_types').where('staff_id', '=', w.clinicianStaffId).execute();
    });

    it('shows a doctor with no list as taking every type', async () => {
        expect(await standing(fixed)).toBe('all');
    });

    it('takes a treatment away without changing anything else for the doctor', async () => {
        const browser = await w.as(w.owner);
        expect((await browser.put(`/services/${fixed}/doctors/${w.clinicianStaffId}`, { allowed: false })).status).toBe(303);
        expect(await standing(fixed)).toBe('no');
        expect(await standing(aligner)).toBe('yes');
        const bonding = await w.typeId('bonding');
        const emergency = await w.typeId('emergency');
        expect([...(await takingType(w.clinicId, bonding, [w.clinicianStaffId]))]).toEqual([]);
        expect([...(await takingType(w.clinicId, emergency, [w.clinicianStaffId]))]).toEqual([w.clinicianStaffId]);
    });

    it('gives it back, and a category gives every treatment beneath', async () => {
        const browser = await w.as(w.owner);
        await browser.put(`/services/${fixed}/doctors/${w.clinicianStaffId}`, { allowed: true });
        expect(await standing(fixed)).toBe('yes');
        const ortho = (await db().selectFrom('service_categories').select('id').where('clinic_id', '=', w.clinicId).where('branch', '=', 'ortho').where('parent_id', 'is', null).executeTakeFirstOrThrow()).id;
        await browser.put(`/services/categories/${ortho}/doctors/${w.clinicianStaffId}`, { allowed: false });
        expect((await categoryDoctors(w.clinicId))[ortho][w.clinicianStaffId]).toBe('no');
        expect(await standing(aligner)).toBe('no');
        expect((await listOf(w.clinicianStaffId)).length).toBeGreaterThan(0);
    });

    it('never leaves a doctor with an empty list, which would mean every type', async () => {
        const browser = await w.as(w.owner);
        await db().deleteFrom('clinician_types').where('staff_id', '=', w.clinicianStaffId).execute();
        await db().insertInto('clinician_types').values({ clinic_id: w.clinicId, staff_id: w.clinicianStaffId, appointment_type_id: await w.typeId('bonding') }).execute();
        const r = await browser.put(`/services/${fixed}/doctors/${w.clinicianStaffId}`, { allowed: false });
        expect(r.status).toBe(422);
        expect(await listOf(w.clinicianStaffId)).toEqual([await w.typeId('bonding')]);
    });
});
