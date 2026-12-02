import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readJson, toJson } from '../src/db/json.js';
import { mouthState, preferencesOf, savePreferences, sessionAids } from '../src/domain/clinical/defaults.js';
import { addActions, openSession, previousSession, sessionView } from '../src/domain/clinical/sessions.js';
import { moveSessionTemplates, templatesOf } from '../src/domain/clinical/treatmentTemplates.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { endVisit, startWalkIn } from '../src/domain/visits/visits.js';
import { World } from './world.js';

/**
 * Each treatment's own session forms (decisions/0227): offered, recorded, carried, moved; the doctor's values (0228).
 * Since decisions/0296 a form's fields are one of the treatment's actions under the form's code and its presets are
 * its session's starting values, so the same behaviours are checked through them.
 */
describe('treatment session templates', () => {
    let w: World;
    let owner: AuthUser;
    beforeAll(async () => {
        w = await World.build();
        await w.allBranches();
        owner = await w.user(w.owner);
    });

    /** A walk-in visit's session for the treatment; the visit ends so the next one can open. */
    const session = async (patient: number, treatment: number) => {
        const visit = await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
        return { id: await openSession(owner, visit, treatment), end: () => endVisit(owner, visit, {}) };
    };
    const aidsOf = async (patient: number, treatment: number, visit: string | null = null) => sessionAids(w.clinicId, w.clinicianStaffId, await mouthState(w.clinicId, patient, treatment), { patientId: patient, treatmentId: treatment, visit });

    it('offers a session only its treatment’s templates, each form an action with its defaults', async () => {
        const patient = await w.patient();
        const t = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_aligner'), clinician_id: w.clinicianStaffId, form: { jaw: 'both' } });
        const aids = await aidsOf(patient, t, 'aligner_delivery');
        // No forms any more: the forms' fields are actions and their presets the session's starting values.
        expect(aids.templates).toEqual([]);
        expect(aids.defaults.tpl_check).toEqual({ fit: 'good', wear_reported: 22, hygiene: 'good', ipr: 'no' });
        expect(aids.defaults.aligner).toMatchObject({ sets_given: 1, change_days: 14 });

        const s = await session(patient, t);
        await addActions(owner, s.id, { actions: [{ code: 'tpl_check', details: { fit: 'fair', wear_reported: 18, hygiene: 'good' } }] });
        const view = await sessionView(owner, s.id);
        expect(view.actions[0].text).toBe('کنترل الاینر: نشست متوسط، استفادهٔ گزارش‌شده 18 ساعت، بهداشت خوب');
        const row = await db().selectFrom('clinical_actions').select('service_version_id').where('session_id', '=', s.id).executeTakeFirstOrThrow();
        expect(row.service_version_id).toBeGreaterThan(0);
        // Another treatment's template is not this session's.
        await expect(addActions(owner, s.id, { actions: [{ code: 'tpl_monthly', details: {} }] })).rejects.toMatchObject({ errors: { 'actions.0.code': expect.any(String) } });
        await s.end();
        expect((await previousSession(w.clinicId, (await session(patient, t)).id))?.actions).toEqual([{ code: 'tpl_check', details: { fit: 'fair', wear_reported: 18, hygiene: 'good' } }]);
    });

    it('starts «از جلسهٔ قبل» fields from the patient’s last session and keeps old sessions in their words', async () => {
        await addGeneralSet(owner);
        const service = await w.serviceId('ortho_children');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        expect(def.own_actions!.filter((a) => a.code.startsWith('tpl_')).map((a) => a.code)).toEqual(['tpl_delivery', 'tpl_check', 'tpl_active_end']);
        await publishService(owner, service);
        const patient = await w.patient();
        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form: { appliance: 'face_mask', jaw: 'upper' } });
        // The appliance comes from the treatment's own answer; the screw plan from the template's default.
        expect((await aidsOf(patient, t)).defaults.tpl_delivery).toMatchObject({ appliance: 'face_mask', wear_hours: 14, screw: 'every_3', instruction: 'yes' });

        const first = await session(patient, t);
        await addActions(owner, first.id, { actions: [{ code: 'tpl_delivery', details: { appliance: 'face_mask', wear_hours: 12, screw: 'every_2' } }] });
        await first.end();
        expect((await aidsOf(patient, t)).defaults.tpl_check).toMatchObject({ appliance: 'face_mask', screw: 'every_2', hygiene: 'good', state: 'intact' });

        // A renamed form action shapes later sessions; the recorded one still reads as it was written.
        await saveServiceDraft(owner, service, { ...def, own_actions: def.own_actions!.map((x) => (x.code === 'tpl_delivery' ? { ...x, label: 'تحویل پلاک' } : x)) });
        await publishService(owner, service);
        expect((await sessionView(owner, first.id)).actions[0].text).toMatch(/^تحویل دستگاه: /);
        const second = await session(patient, t);
        await addActions(owner, second.id, { actions: [{ code: 'tpl_delivery', details: { appliance: 'face_mask' } }] });
        expect((await sessionView(owner, second.id)).actions[0].text).toMatch(/^تحویل پلاک: /);
    });

    it('refuses a template action the clinic’s catalogue does not offer', async () => {
        const service = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        const errors = await saveServiceDraft(owner, service, { ...def, session_templates: [{ key: 'odd', name: 'عجیب', fields: [], actions: [{ code: 'teleport', details: {} }] }] });
        expect(errors).toMatchObject({ 'session_templates.0.actions.0': expect.any(String) });
        await db().deleteFrom('service_versions').where('service_id', '=', service).where('status', '=', 'draft').execute();
    });

    it('moves the old clinic and doctor templates into fixed orthodontics once', async () => {
        const old = (name: string) => ({ defaults: {}, wire_sequence: [], templates: [{ name, actions: [{ code: 'wire', details: {} }, { code: 'elastic', details: { pattern: 'class_2' } }] }] });
        await db().insertInto('clinical_preferences').values({ clinic_id: w.clinicId, staff_id: null, prefs: toJson(old('وایر و کش')), updated_by: w.owner.id }).onDuplicateKeyUpdate({ prefs: toJson(old('وایر و کش')) }).execute();
        await db().insertInto('clinical_preferences').values({ clinic_id: w.clinicId, staff_id: w.clinicianStaffId, prefs: toJson(old('کنترل من')), updated_by: w.owner.id }).onDuplicateKeyUpdate({ prefs: toJson(old('کنترل من')) }).execute();

        expect(await moveSessionTemplates()).toBe(2);
        const service = await w.serviceId('ortho_fixed');
        const current = (await db().selectFrom('services').innerJoin('service_versions as v', 'v.id', 'services.current_version_id').select('v.definition').where('services.id', '=', service).executeTakeFirstOrThrow()).definition;
        const moved = templatesOf(current).filter((x) => x.key.startsWith('moved_'));
        expect(moved.map((x) => x.name)).toEqual([expect.stringMatching(/^(وایر و کش|کنترل من \(.+\))$/), expect.stringMatching(/^(وایر و کش|کنترل من \(.+\))$/)]);
        expect(moved.map((x) => x.name).some((n) => n.startsWith('کنترل من ('))).toBe(true);
        const prefs = await db().selectFrom('clinical_preferences').select('prefs').where('clinic_id', '=', w.clinicId).execute();
        expect(prefs.every((p) => !readJson<{ templates?: unknown[] }>(p.prefs, {}).templates?.length)).toBe(true);
        expect(await moveSessionTemplates()).toBe(0);
    });

    it('gives a ready treatment that has sessions no forms back: its forms are actions (decisions/0296)', async () => {
        const service = await w.serviceId('ortho_aligner');
        await db().deleteFrom('service_versions').where('service_id', '=', service).where('status', '=', 'draft').execute();
        expect((await addGeneralSet(owner)).templates).toEqual([]);
        const def = (await serviceDetail(w.clinicId, service)).definition;
        expect(def.session_templates).toEqual([]);
        expect(def.own_actions!.map((a) => a.code)).toEqual(expect.arrayContaining(['tpl_delivery', 'tpl_check']));
    });

    it('starts a doctor’s sessions at the doctor’s own template values, under the patient’s last session (decisions/0228)', async () => {
        const doctor = w.clinicianStaffId;
        const errors = await savePreferences(owner, doctor, { template_defaults: { ortho_children: { check: { state: 'perfect' } } } }).then(() => ({}), (e) => e.errors);
        expect(errors).toEqual({ 'template_defaults.ortho_children.check.state': expect.any(String) });
        await savePreferences(owner, doctor, { template_defaults: { ortho_aligner: { delivery: { wear_hours: 20, gone: 'x' }, removed: { a: 1 } }, ortho_children: { check: { screw: 'weekly' } } } });
        expect((await preferencesOf(db(), w.clinicId, doctor)).template_defaults).toEqual({ ortho_aligner: { delivery: { wear_hours: 20 } }, ortho_children: { check: { screw: 'weekly' } } });

        const patient = await w.patient();
        const aligner = await startTreatment(owner, patient, { service_id: await w.serviceId('ortho_aligner'), clinician_id: doctor, form: { jaw: 'both' } });
        expect((await aidsOf(patient, aligner)).defaults.tpl_delivery).toMatchObject({ wear_hours: 20, attachments: 'yes' });
        // Another doctor's session keeps the treatment's own default.
        expect((await sessionAids(w.clinicId, null, await mouthState(w.clinicId, patient, aligner), { patientId: patient, treatmentId: aligner })).defaults.tpl_delivery).toMatchObject({ wear_hours: 22 });

        const child = await w.patient();
        const t = await startTreatment(owner, child, { service_id: await w.serviceId('ortho_children'), clinician_id: doctor, form: { appliance: 'rpe', jaw: 'upper' } });
        expect((await aidsOf(child, t)).defaults.tpl_check).toMatchObject({ screw: 'weekly' });
        const s = await session(child, t);
        await addActions(owner, s.id, { actions: [{ code: 'tpl_delivery', details: { appliance: 'rpe', screw: 'daily' } }] });
        await s.end();
        expect((await aidsOf(child, t)).defaults.tpl_check).toMatchObject({ screw: 'daily' });

        // A treatment switched off keeps the doctor's values for when it comes back.
        await db().updateTable('services').set({ is_active: 0 }).where('id', '=', await w.serviceId('ortho_children')).execute();
        await savePreferences(owner, doctor, { template_defaults: { ortho_aligner: { delivery: { wear_hours: 19 } } } });
        expect((await preferencesOf(db(), w.clinicId, doctor)).template_defaults).toEqual({ ortho_aligner: { delivery: { wear_hours: 19 } }, ortho_children: { check: { screw: 'weekly' } } });
        await db().updateTable('services').set({ is_active: 1 }).where('id', '=', await w.serviceId('ortho_children')).execute();

        // The clinic's row holds no template values: the treatment page is the clinic's default.
        await savePreferences(owner, null, { template_defaults: { ortho_aligner: { delivery: { wear_hours: 10 } } } });
        expect((await preferencesOf(db(), w.clinicId, null)).template_defaults).toEqual({});
        const page = (await (await w.as(w.owner)).page('/clinical-preferences/mine')).body.props;
        expect(page.treatments.map((x: { code: string }) => x.code)).toEqual(expect.arrayContaining(['ortho_aligner', 'ortho_children']));
    });
});
