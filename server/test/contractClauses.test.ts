import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { clinicClauses, fill, holds, saveClause } from '../src/domain/patients/contractClauses.js';
import { gather, previewGenerated } from '../src/domain/patients/generated.js';
import { saveLayer } from '../src/domain/services/contractLayers.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { HttpError, ValidationError } from '../src/lib/errors.js';
import { localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** The contract engine (decisions/0187): a clause library, each treatment's own list, merge fields, pre-send check. */
describe('contract clauses', () => {
    let w: World;
    let serviceId: number;
    beforeAll(async () => {
        w = await World.build();
        serviceId = await w.serviceId('ortho_fixed');
    });

    const errorOf = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        return (e as ValidationError).errors;
    };
    const clause = (body: string, extra: Record<string, unknown> = {}) => ({ kind: 'contract', title: 'بند', body, condition: 'always', is_active: true, ...extra });

    it('fills fields and reports the ones the record lacks; conditions follow the facts', () => {
        expect(fill('بیمار {{patient.name}} با کد {{patient.national_code}}', { 'patient.name': 'سارا', 'patient.national_code': null })).toEqual({ text: 'بیمار سارا با کد …', missing: ['patient.national_code'] });
        const facts = { age: 15, installments: 4, extras: ['mini_screw'], level: 'ceramic' };
        expect(['always', 'minor', 'installments', 'extra:mini_screw', 'level:ceramic'].every((c) => holds(c, facts))).toBe(true);
        expect(['adult', 'single_payment', 'extra:retainer', 'level:metal'].some((c) => holds(c, facts))).toBe(false);
    });

    it('saves a new version on each change, nothing when unchanged, and refuses an unknown field or code', async () => {
        const owner = await w.user(w.owner);
        expect(await errorOf(saveClause(owner, clause('مبلغ {{price.secret}} پرداخت می‌شود.')))).toHaveProperty('body');
        const code = await saveClause(owner, clause('هزینهٔ کل {{total}} است و در {{plan.count}} قسط پرداخت می‌شود.', { condition: 'installments' }));
        await saveClause(owner, { ...clause('هزینهٔ کل {{total}} است و در {{plan.count}} قسط پرداخت می‌شود.', { condition: 'installments' }), code });
        await saveClause(owner, { ...clause('هزینهٔ کل درمان {{total}} است و در {{plan.count}} قسط پرداخت می‌شود.', { condition: 'installments' }), code });
        expect((await clinicClauses(w.clinicId)).find((c) => c.code === code)?.version).toBe(2);
        await expect(saveClause(owner, { ...clause('متنی که به جایی نمی‌رسد.'), code: 'c999' })).rejects.toBeInstanceOf(HttpError);
        expect(await clinicClauses(w.otherClinicId)).toEqual([]);
        const audits = await db().selectFrom('audit_logs').select('action').where('action', '=', 'contract_clause.saved').execute();
        expect(audits).toHaveLength(2);
    });

    it('prints the service\'s own clauses with the price and schedule, and stops the send while a field is missing', async () => {
        const owner = await w.user(w.owner);
        const plan = await saveClause(owner, clause('هزینهٔ کل {{total}} در {{plan.count}} قسط، نخستین قسط {{plan.first_due}}.', { condition: 'installments' }));
        const minor = await saveClause(owner, clause('ولی بیمار، {{guardian.name}}، این قرارداد را امضا می‌کند.', { condition: 'minor' }));
        const adult = await saveClause(owner, clause('بیمار بزرگسال {{patient.name}} خود امضا می‌کند.', { condition: 'adult' }));
        const def = (await serviceDetail(w.clinicId, serviceId)).definition;
        expect(await saveServiceDraft(owner, serviceId, { ...def, pricing: { ...def.pricing, base: 400_000_000 } })).toEqual({});
        await publishService(owner, serviceId);
        // The treatment's own list is its contract layer now (decisions/0230).
        await saveLayer(owner, 'service', serviceId, 'contract', { active: true, clauses: [plan, minor, adult] });

        const patient = await w.patient(w.clinicId, 'نیما');
        const t = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' }, plan: { down_percent: null, split: 'count', count: 4, every_months: 1, first_due_on: localDate() } });
        // The world's patients are born in 2010: a minor without a guardian on file cannot be sent.
        const errors = await errorOf(previewGenerated(owner, patient, { template: 'treatment_contract', source_id: t }));
        expect(errors.source_id).toContain('نام ولی');

        await db().insertInto('guardians').values({ clinic_id: w.clinicId, patient_id: patient, name: 'رضا کریمی', relation: 'پدر', mobile: '09120000001' }).execute();
        const html = await previewGenerated(owner, patient, { template: 'treatment_contract', source_id: t });
        expect(html).toContain('ولی بیمار، رضا کریمی');
        expect(html).toContain('۴ قسط');
        expect(html).not.toContain('بیمار بزرگسال');
    });

    it('records the clause versions a page used, and a treatment that lists none keeps the clinic\'s wording', async () => {
        const owner = await w.user(w.owner);
        const patient = await w.patient(w.clinicId, 'لیلا');
        await db().insertInto('guardians').values({ clinic_id: w.clinicId, patient_id: patient, name: 'مینا', relation: 'مادر', mobile: '09120000002' }).execute();
        const t = await startTreatment(owner, patient, { service_id: serviceId, clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' }, plan: { down_percent: null, split: 'count', count: 2, every_months: 1, first_due_on: localDate() } });
        const page = await gather(owner, patient, { template: 'treatment_contract', source_id: t });
        expect(page.template).toBe('treatment_contract@7');
        expect(page.content.clauses?.map((c) => c.version)).toEqual([1, 1]);
        const consent = await gather(owner, patient, { template: 'treatment_consent', source_id: t });
        expect(consent.content.clauses ?? []).toEqual([]);
        expect(consent.content.terms?.length).toBeGreaterThan(0);
    });
});
