/**
 * Who a call to the lab's patient-app API is made for: the clinician the lab keys the patient on, and the
 * acting person's role and name.
 * Never: make a call without a clinician of this clinic, since the lab keys every patient on a doctor's mobile.
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import type { AuthUser } from '../identity/users.js';
import type { LabActor } from '../lab/client.js';
import { DOCTOR_ROLES } from '../identity/roles.js';

/**
 * Who a lab call is made for. The lab keys patients on a doctor's mobile, so every call names one
 * clinician of this clinic: the one the patient is already attached to, else the acting user when
 * they are a clinician, else the clinic's first clinician. The acting person's role and name travel
 * alongside (owner → 'owner', clinician → 'doctor', everyone else → 'secretary').
 */
export interface AppActor extends LabActor {
    /** The users.id of the doctor the call is about; stored on the patient when attaching. */
    doctorUserId: number;
}

type PatientLike = { app_doctor_user_id: number | null } | null | undefined;

async function doctorById(clinicId: number, userId: number) {
    return db()
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['u.id', 'u.name', 'u.mobile'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.user_id', '=', userId)
        .where('s.is_active', '=', 1)
        .executeTakeFirst();
}

async function firstClinician(clinicId: number) {
    return db()
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['u.id', 'u.name', 'u.mobile'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_clinician', '=', 1)
        // A provider who is not a doctor (an assistant, decisions/0312) is never this clinic's doctor outside it.
        .where('s.role', 'in', DOCTOR_ROLES)
        .where('s.is_active', '=', 1)
        .orderBy('s.id')
        .executeTakeFirst();
}

export async function labActorFor(user: AuthUser, patient?: PatientLike): Promise<AppActor> {
    const m = user.clinic;
    if (!m) throw new HttpError(403);
    let doctor: { id: number; name: string; mobile: string } | undefined;
    if (patient?.app_doctor_user_id) doctor = await doctorById(m.clinicId, patient.app_doctor_user_id);
    if (!doctor && m.isClinician) doctor = { id: user.id, name: user.name, mobile: user.mobile };
    if (!doctor) doctor = await firstClinician(m.clinicId);
    if (!doctor) throw new HttpError(422, 'برای این مطب پزشکی تعریف نشده است؛ ابتدا یک پزشک به همکاران مطب اضافه کنید.');
    const role: LabActor['role'] = m.role === 'owner' ? 'owner' : m.role === 'clinician' ? 'doctor' : 'secretary';
    return { clinic: { id: m.clinicId, name: m.clinicName }, doctor: { mobile: doctor.mobile, name: doctor.name }, role, actorName: user.name, doctorUserId: doctor.id };
}

/**
 * The lab actor for work the clinic does with nobody signed in (the worker's notifications,
 * decisions/0102): the patient's doctor, else the clinic's first clinician, acting as the clinic's
 * desk under the clinic's name. Null when the clinic has no clinician.
 */
export async function clinicLabActor(clinicId: number, patient?: PatientLike): Promise<AppActor | null> {
    const clinic = await db().selectFrom('clinics').select(['id', 'name']).where('id', '=', clinicId).executeTakeFirstOrThrow();
    const doctor = (patient?.app_doctor_user_id ? await doctorById(clinicId, patient.app_doctor_user_id) : undefined) ?? (await firstClinician(clinicId));
    if (!doctor) return null;
    return { clinic: { id: clinic.id, name: clinic.name }, doctor: { mobile: doctor.mobile, name: doctor.name }, role: 'secretary', actorName: clinic.name, doctorUserId: doctor.id };
}
