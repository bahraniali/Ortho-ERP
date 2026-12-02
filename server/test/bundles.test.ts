import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addGeneralSet } from '../src/domain/services/generalSet.js';
import { publishService, startTreatment, stopTreatment } from '../src/domain/services/store.js';
import { closeBundle, patientBundles, renameBundle, reopenBundle } from '../src/domain/treatments/bundles.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

let w: World;
let extraction: number;
let filling: number;
beforeAll(async () => {
    w = await World.build();
    await w.allBranches();
    const owner = await w.user(w.owner);
    await addGeneralSet(owner);
    extraction = await w.serviceId('extraction');
    filling = await w.serviceId('restorative');
    await publishService(owner, extraction);
    await publishService(owner, filling);
});

const bundleOf = async (treatmentId: number) => (await db().selectFrom('patient_treatments').select('bundle_id').where('id', '=', treatmentId).executeTakeFirstOrThrow()).bundle_id!;

describe('treatment bundles (decisions/0199)', () => {
    it('puts orthodontics in a bundle of its own and short treatments in the one open general bundle', async () => {
        const owner = await w.user(w.owner);
        const p = await w.patient();
        const ortho = await startTreatment(owner, p, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const a = await startTreatment(owner, p, { service_id: extraction, clinician_id: w.clinicianStaffId, form: { teeth: '۳۸', kind: 'simple' } });
        const b = await startTreatment(owner, p, { service_id: filling, clinician_id: w.clinicianStaffId, form: { teeth: '۲۶', material: 'composite' } });
        expect(await bundleOf(a)).toBe(await bundleOf(b));
        expect(await bundleOf(ortho)).not.toBe(await bundleOf(a));
        const bundles = await patientBundles(w.clinicId, p);
        expect(bundles.map((x) => [x.kind, x.status, x.treatment_ids.length])).toEqual([['general', 'open', 2], ['periodic', 'open', 1]]);
        expect(bundles[0].title).toBeNull();
        expect(bundles[0].state.code).toBe('no_visit');

        // The orthodontic bundle closes with its treatment.
        await stopTreatment(owner, ortho, 'بیمار منصرف شد');
        expect((await patientBundles(w.clinicId, p)).find((x) => x.kind === 'periodic')!.status).toBe('closed');
    });

    it('closes a general bundle only when every item is done or stopped, then opens a new one for the next treatment', async () => {
        const owner = await w.user(w.owner);
        const reception = await w.user(w.reception);
        const p = await w.patient();
        const a = await startTreatment(owner, p, { service_id: extraction, clinician_id: w.clinicianStaffId, form: { teeth: '۴۸', kind: 'simple' } });
        const bundle = await bundleOf(a);
        await expect(closeBundle(reception, bundle, {})).rejects.toBeInstanceOf(ValidationError);
        await stopTreatment(owner, a, 'به متخصص ارجاع شد');
        await closeBundle(reception, bundle, { note: 'تمام' });
        await renameBundle(reception, bundle, { title: 'کشیدن دندان عقل' });

        const next = await startTreatment(owner, p, { service_id: filling, clinician_id: w.clinicianStaffId, form: { teeth: '۱۶', material: 'composite' } });
        expect(await bundleOf(next)).not.toBe(bundle);
        // Reopening needs a manager, and never two open general bundles.
        await expect(reopenBundle(reception, bundle)).rejects.toBeInstanceOf(HttpError);
        await expect(reopenBundle(owner, bundle)).rejects.toBeInstanceOf(ValidationError);
        const list = await patientBundles(w.clinicId, p);
        expect(list.find((x) => x.id === bundle)).toMatchObject({ status: 'closed', title: 'کشیدن دندان عقل', state: { code: 'closed' } });
        await expect(closeBundle(await w.user(w.otherOwner, w.otherClinicId), bundle, {})).rejects.toMatchObject({ status: 404 });
    });
});

describe('the teeth a treatment names (bundle card chart)', () => {
    it('reads FDI numbers in Persian or Latin digits and drops anything else', async () => {
        const { teethOf } = await import('../src/domain/patients/patients.js');
        expect(teethOf('۳۸، ۲۶ و 16')).toEqual([38, 26, 16]);
        expect(teethOf(['55', '19', '99'])).toEqual([55]);
        expect(teethOf(null)).toEqual([]);
    });
});
