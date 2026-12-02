import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { guessPhase } from '../src/domain/patients/documentCatalogue.js';
import { addKind, clinicKinds, kindPicker, setKindHidden } from '../src/domain/patients/documentKinds.js';
import { documentFile, listDocuments, recordDocument, uploadDocument } from '../src/domain/patients/documents.js';
import { startTreatment, stopTreatment } from '../src/domain/services/store.js';
import { ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** A document's kind, treatment and phase, the clinic's own kinds and the fingerprint (decisions/0064). */
describe('document dimensions', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    /** A distinct PNG per call: the fingerprint refuses the same bytes twice for one patient. */
    let n = 0;
    const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, ++n)]);
    const staff = () => ({ clinicId: w.clinicId, userId: w.owner.id, source: 'staff' as const });
    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    /** A patient with one fixed treatment started on `started`. */
    const treated = async (started = '2026-01-10') => {
        const patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        await db().updateTable('patient_treatments').set({ started_at: new Date(`${started}T08:00:00Z`) }).where('id', '=', treatment).execute();
        return { patient, treatment };
    };
    const row = (id: number) => db().selectFrom('documents').select(['treatment_id', 'phase', 'sha256']).where('id', '=', id).executeTakeFirstOrThrow();

    it('guesses the phase from the date against the treatment', () => {
        const t = { started: '2026-01-10', ended: '2027-06-01' };
        expect(guessPhase('radiograph', '2026-01-02', t)).toBe('initial');
        expect(guessPhase('radiograph', '2026-01-10', t)).toBe('initial');
        expect(guessPhase('radiograph', '2026-08-01', t)).toBe('progress');
        expect(guessPhase('radiograph', '2027-07-01', t)).toBe('final');
        // A group without the guessed phase takes its first; a group without phases takes none.
        expect(guessPhase('closing', '2026-08-01', t)).toBe('final');
        expect(guessPhase('legal', '2026-08-01', t)).toBeNull();
        expect(guessPhase('radiograph', '2026-08-01', null)).toBeNull();
    });

    it('files under the only active treatment with the guessed phase, unless told otherwise', async () => {
        const { patient, treatment } = await treated();
        expect(await row(await uploadDocument(staff(), patient, { kind: 'opg', taken_on: '2026-01-05' }, png()))).toMatchObject({ treatment_id: treatment, phase: 'initial', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
        expect(await row(await uploadDocument(staff(), patient, { kind: 'opg', taken_on: '2026-09-01' }, png()))).toMatchObject({ treatment_id: treatment, phase: 'progress' });
        expect(await row(await uploadDocument(staff(), patient, { kind: 'opg', taken_on: '2026-09-02', phase: 'final' }, png()))).toMatchObject({ phase: 'final' });
        expect(await row(await uploadDocument(staff(), patient, { kind: 'opg', treatment_id: 'none' }, png()))).toMatchObject({ treatment_id: null, phase: null });
        // A legal paper belongs to the patient: no treatment by default, no phase ever.
        expect(await row(await recordDocument(await w.user(w.owner), patient, { kind: 'id_card' }))).toMatchObject({ treatment_id: null, phase: null });
        expect((await errorsOf(recordDocument(await w.user(w.owner), patient, { kind: 'consent', treatment_id: treatment, phase: 'progress' }))).phase).toBeTruthy();

        const list = await listDocuments(w.clinicId, patient);
        expect(list.find((d) => d.phase === 'initial')).toMatchObject({ kind_label: 'OPG', group: 'radiograph', group_label: 'رادیوگرافی', phase_label: 'پیش از درمان', treatment: expect.any(String), has_original: false });
    });

    it('after the treatment ends, a new image is its final record; another patient\'s treatment is refused', async () => {
        const { patient, treatment } = await treated();
        await stopTreatment(await w.user(w.owner), treatment, 'پایان');
        expect(await row(await uploadDocument(staff(), patient, { kind: 'photos', treatment_id: treatment }, png()))).toMatchObject({ treatment_id: treatment, phase: 'final' });
        // With no active treatment the default is none.
        expect(await row(await uploadDocument(staff(), patient, { kind: 'photos' }, png()))).toMatchObject({ treatment_id: null });
        const other = await treated();
        expect((await errorsOf(uploadDocument(staff(), patient, { kind: 'opg', treatment_id: other.treatment }, png()))).treatment_id).toBeTruthy();
    });

    it('refuses the same file twice for one patient, not for another', async () => {
        const [a, b] = [await w.patient(), await w.patient()];
        const file = png();
        await uploadDocument(staff(), a, { kind: 'opg' }, file);
        expect((await errorsOf(uploadDocument(staff(), a, { kind: 'ceph' }, file))).file).toMatch(/OPG/);
        await expect(uploadDocument(staff(), b, { kind: 'opg' }, file)).resolves.toBeGreaterThan(0);
    });

    it('lets a clinic add its own kinds and hide base ones, for itself only', async () => {
        const owner = await w.user(w.owner);
        const code = await addKind(owner, { group: 'referral', label: 'نامهٔ بیمه' });
        expect((await errorsOf(addKind(owner, { group: 'other', label: 'نامهٔ بیمه' }))).label).toBeTruthy();
        await setKindHidden(owner, 'cbct', true);
        const patient = await w.patient();
        expect((await errorsOf(uploadDocument(staff(), patient, { kind: 'cbct' }, png()))).kind).toBeTruthy();
        const id = await uploadDocument(staff(), patient, { kind: code }, png());
        expect((await listDocuments(w.clinicId, patient)).find((d) => d.id === id)).toMatchObject({ kind_label: 'نامهٔ بیمه', group: 'referral' });
        const picker = await kindPicker(w.clinicId);
        expect(picker.find((g) => g.key === 'radiograph')!.kinds.map((k) => k.code)).not.toContain('cbct');
        expect(picker.find((g) => g.key === 'referral')!.kinds.at(-1)).toEqual({ code, label: 'نامهٔ بیمه' });
        // Clinic B keeps the full base list and never sees A's own kind.
        const theirs = await clinicKinds(w.otherClinicId);
        expect(theirs.find((k) => k.code === 'cbct')!.hidden).toBe(false);
        expect(theirs.some((k) => k.code === code)).toBe(false);
        await setKindHidden(owner, 'cbct', false);
        await expect(uploadDocument(staff(), patient, { kind: 'cbct' }, png())).resolves.toBeGreaterThan(0);
    });

    it('opens the file as it arrived only where a corrected copy is shown', async () => {
        const patient = await w.patient();
        const file = png();
        const id = await uploadDocument(staff(), patient, { kind: 'opg' }, file);
        await expect(documentFile(w.clinicId, id, undefined, { original: true })).rejects.toMatchObject({ status: 404 });
        const { file_path } = await db().selectFrom('documents').select('file_path').where('id', '=', id).executeTakeFirstOrThrow();
        await db().updateTable('documents').set({ original_path: file_path }).where('id', '=', id).execute();
        expect((await documentFile(w.clinicId, id, undefined, { original: true })).body.equals(file)).toBe(true);
        expect((await (await w.as(w.owner)).get(`/documents/${id}?original=1`)).status).toBe(200);
    });

    it('serves the kinds page and its changes to settings.manage only', async () => {
        expect((await (await w.as(w.owner)).page('/settings/document-kinds')).body.component).toBe('Settings/DocumentKinds');
        expect((await (await w.as(w.reception)).put('/settings/document-kinds/opg', { hidden: true })).status).toBe(403);
        expect((await (await w.as(w.owner)).post('/settings/document-kinds', { group: 'photo', label: 'عکس لبخند' })).status).toBe(303);
    });

    it('files a picture of the standard photo series under «photos» with its view', async () => {
        const { patient } = await treated();
        const id = await uploadDocument(staff(), patient, { kind: 'opg', view: 'intra_left' }, png());
        expect(await db().selectFrom('documents').select(['kind', 'view']).where('id', '=', id).executeTakeFirstOrThrow()).toEqual({ kind: 'photos', view: 'intra_left' });
        expect((await listDocuments(w.clinicId, patient)).find((d) => d.id === id)).toMatchObject({ view: 'intra_left', view_label: 'داخل دهان، چپ', phase: 'progress' });
        expect((await errorsOf(uploadDocument(staff(), patient, { kind: 'photos', view: 'side' }, png()))).view).toBeTruthy();
    });
});
