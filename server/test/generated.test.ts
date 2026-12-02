import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { readStored } from '../src/domain/files/files.js';
import { listDocuments } from '../src/domain/patients/documents.js';
import { generatedOptions, issuedData, issueGenerated, previewGenerated } from '../src/domain/patients/generated.js';
import { startTreatment, stopTreatment } from '../src/domain/services/store.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { World } from './world.js';

/** Documents the system writes from a template and the record's data, locked once issued (decisions/0072). */
describe('generated documents', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
    });

    const errorsOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return Object.keys((e as ValidationError).errors);
    };
    const treat = async (patient: number) => {
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        return (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).orderBy('id', 'desc').executeTakeFirstOrThrow()).id;
    };
    const paid = async (patient: number, clinicId = w.clinicId) =>
        Number((await db().insertInto('payments').values({ clinic_id: clinicId, patient_id: patient, amount: 12_500_000, method: 'cash', status: 'paid', paid_at: new Date() }).executeTakeFirstOrThrow()).insertId);

    it('offers each template with the records it accepts, and receipts only to who records payments', async () => {
        const patient = await w.patient();
        const treatment = await treat(patient);
        const payment = await paid(patient);
        const byCode = (o: Awaited<ReturnType<typeof generatedOptions>>) => Object.fromEntries(o.templates.map((t) => [t.code, t.records.map((r) => r.id)]));
        expect(byCode(await generatedOptions(await w.user(w.owner), patient))).toEqual({ treatment_summary: [treatment], certificate: [], payment_receipt: [payment], treatment_contract: [treatment], treatment_plan: [treatment], treatment_consent: [treatment], contract_addendum: [] });
        const assistant = await w.user(w.assistant);
        expect(byCode(await generatedOptions(assistant, patient))).not.toHaveProperty('payment_receipt');
        expect(await errorsOf(previewGenerated(assistant, patient, { template: 'payment_receipt', source_id: payment }))).toEqual(['template']);
        await expect(generatedOptions(await w.user(w.otherOwner), patient)).rejects.toBeInstanceOf(HttpError);
    });

    it('escapes what the record holds and loads nothing, so a typed name cannot become code', async () => {
        const patient = await w.patient(w.clinicId, '<script>alert(1)</script>');
        const treatment = await treat(patient);
        const html = await previewGenerated(await w.user(w.owner), patient, { template: 'treatment_summary', source_id: treatment });
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).not.toMatch(/<script|src=|href=/i);
        // Previewing stores nothing.
        expect(await db().selectFrom('documents').select('id').where('patient_id', '=', patient).execute()).toEqual([]);
    });

    it('issues a locked page with its data and version, served in a sandbox; a later issue replaces it and both stay', async () => {
        const patient = await w.patient();
        const treatment = await treat(patient);
        const owner = await w.user(w.owner);
        const first = await issueGenerated(owner, patient, { template: 'treatment_summary', source_id: treatment });
        const row = await db().selectFrom('documents').selectAll().where('id', '=', first).executeTakeFirstOrThrow();
        expect(row).toMatchObject({ kind: 'progress_report', source: 'system', template: 'treatment_summary@1', mime: 'text/html', treatment_id: treatment });
        expect(row.accepted_at).not.toBeNull();
        expect((await readStored(row.file_path!)).toString()).toContain('در حال درمان');
        expect((await issuedData(w.clinicId, first)).content.rows).toContainEqual(['وضعیت', 'در حال درمان']);

        const res = await (await w.as(w.owner)).get(`/documents/${first}`);
        expect(res.status).toBe(200);
        expect(res.headers['content-security-policy']).toMatch(/^sandbox/);

        // The record changes; the issued page does not. A new issue names the one it replaces.
        await stopTreatment(owner, treatment, 'بیمار منصرف شد');
        const second = await issueGenerated(owner, patient, { template: 'treatment_summary', source_id: treatment, supersedes_id: first });
        expect((await readStored(row.file_path!)).toString()).toContain('در حال درمان');
        const listed = await listDocuments(w.clinicId, patient);
        expect(listed.find((d) => d.id === first)!.generated).toEqual({ template: 'treatment_summary@1', code: 'treatment_summary', source_id: treatment, replaced: true });
        expect(listed.find((d) => d.id === second)!.generated!.replaced).toBe(false);
        // Only an earlier issue of the same template for the same record can be replaced.
        expect(await errorsOf(issueGenerated(owner, patient, { template: 'payment_receipt', source_id: await paid(patient), supersedes_id: first }))).toEqual(['supersedes_id']);
    });

    it('writes only from this patient\'s records in this clinic, and a receipt only for a paid payment', async () => {
        const [patient, other] = [await w.patient(), await w.patient()];
        const owner = await w.user(w.owner);
        const othersPayment = await paid(other);
        expect(await errorsOf(previewGenerated(owner, patient, { template: 'payment_receipt', source_id: othersPayment }))).toEqual(['source_id']);
        const pending = Number((await db().insertInto('payments').values({ clinic_id: w.clinicId, patient_id: patient, amount: 1000, method: 'card', status: 'submitted' }).executeTakeFirstOrThrow()).insertId);
        expect(await errorsOf(previewGenerated(owner, patient, { template: 'payment_receipt', source_id: pending }))).toEqual(['source_id']);
        const receipt = await previewGenerated(owner, patient, { template: 'payment_receipt', source_id: await paid(patient) });
        expect(receipt).toContain('۱۲٬۵۰۰٬۰۰۰ ریال');
        expect(await errorsOf(issueGenerated(owner, patient, { template: 'no_such', source_id: 1 }))).toEqual(['template']);

        // Over HTTP: the assistant files documents but cannot reach another clinic's patient.
        const otherClinicPatient = await w.patient(w.otherClinicId);
        expect((await (await w.as(w.owner)).json(`/patients/${otherClinicPatient}/generated`)).status).toBe(404);
    });
});
