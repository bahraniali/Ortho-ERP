import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { listDoctorProfiles, saveDoctorProfile } from '../src/domain/scheduling/doctorProfiles.js';
import { doctorsForType } from '../src/domain/scheduling/doctors.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

let w: World;
beforeAll(async () => {
    w = await World.build();
});

describe('«پزشکان» (decisions/0195)', () => {
    it('saves specialty, colour and the visit types a doctor takes, and booking follows them', async () => {
        const owner = await w.user(w.owner);
        const consult = await w.typeId('consult');
        await saveDoctorProfile(owner, w.clinicianStaffId, { specialty: 'ortho', title: 'متخصص ارتودنسی', color: '#123456', type_ids: [consult] });
        const [d] = await listDoctorProfiles(w.clinicId);
        expect(d).toMatchObject({ id: w.clinicianStaffId, specialty: 'ortho', color: '#123456', type_ids: [consult] });
        expect(await doctorsForType(w.clinicId, await w.typeId('bonding'))).toEqual([]);
        await saveDoctorProfile(owner, w.clinicianStaffId, { specialty: 'ortho', type_ids: [] });
        expect((await doctorsForType(w.clinicId, await w.typeId('bonding'))).map((x) => x.id)).toEqual([w.clinicianStaffId]);
        const audit = await db().selectFrom('audit_logs').select('id').where('action', '=', 'doctor.updated').execute();
        expect(audit).toHaveLength(2);
    });

    it('refuses another clinic’s visit type and a person who is not a doctor here', async () => {
        const owner = await w.user(w.owner);
        const foreign = await w.typeId('consult', w.otherClinicId);
        await expect(saveDoctorProfile(owner, w.clinicianStaffId, { type_ids: [foreign] })).rejects.toBeInstanceOf(ValidationError);
        const other = await db().selectFrom('staff').select('id').where('clinic_id', '=', w.otherClinicId).executeTakeFirstOrThrow();
        await expect(saveDoctorProfile(owner, other.id, { specialty: 'ortho' })).rejects.toMatchObject({ status: 404 });
    });

    it('shows the page to the owner', async () => {
        const res = await (await w.as(w.owner)).page('/settings/doctors').expect(200);
        expect(res.body.component).toBe('Settings/Doctors');
        expect(res.body.props.doctors[0].id).toBe(w.clinicianStaffId);
    });
});
