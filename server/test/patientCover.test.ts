import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { gather } from '../src/domain/patients/generated.js';
import { saveCoverage } from '../src/domain/payments/coverage.js';
import { saveInsurer, setInsurance } from '../src/domain/payments/insurance.js';
import { coverClause, frozenCover, patientCover } from '../src/domain/payments/patientCover.js';
import { patientOffers } from '../src/domain/services/offers.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { addDays, localDate } from '../src/lib/time.js';
import { World } from './world.js';

/** The patient's insurer on an offer, frozen at start, and the contract's clause (decisions/0213). */
describe('patient cover', () => {
    let w: World;
    let owner: AuthUser;
    let insurer: number;
    let service: number;
    const form = { jaw: 'both', bracket: 'metal', months: '18' };

    beforeAll(async () => {
        w = await World.build();
        owner = await w.user(w.owner);
        service = await w.serviceId('ortho_fixed');
        const def = (await serviceDetail(w.clinicId, service)).definition;
        await saveServiceDraft(owner, service, { ...def, pricing: { ...def.pricing, base: 100_000_000, levels: [] } });
        await publishService(owner, service);
        insurer = await saveInsurer(owner, { name: 'بیمهٔ تکمیلی' });
        await saveCoverage(owner, insurer, { target: 'all', covered: true, ceiling_percent: 50, ceiling_rials: 30_000_000, franchise_percent: 10 });
    });

    it('applies only a valid policy of an active insurer within its contract', async () => {
        const patient = await w.patient();
        expect(await patientCover(db(), w.clinicId, patient, service, 100_000_000, null)).toBeNull();
        await setInsurance(owner, patient, { insurer_id: insurer, valid_until: addDays(localDate(), -1) });
        expect(await patientCover(db(), w.clinicId, patient, service, 100_000_000, null)).toBeNull();
        await setInsurance(owner, patient, { insurer_id: insurer });
        const cover = await patientCover(db(), w.clinicId, patient, service, 100_000_000, null);
        expect(cover?.split).toEqual({ insurer: 27_000_000, franchise: 3_000_000, remainder: 70_000_000, waived: 0 });
        await saveInsurer(owner, { name: 'بیمهٔ تکمیلی', contract_until: addDays(localDate(), -1) }, insurer);
        expect(await patientCover(db(), w.clinicId, patient, service, 100_000_000, null)).toBeNull();
        await saveInsurer(owner, { name: 'بیمهٔ تکمیلی' }, insurer);
    });

    it('shows the split on an offer and freezes it when the treatment starts', async () => {
        const patient = await w.patient(w.clinicId, 'سارا');
        await setInsurance(owner, patient, { insurer_id: insurer });
        const browser = await w.as(w.owner);
        await browser.post(`/patients/${patient}/offers`, { service_id: service });
        const [offer] = await patientOffers(owner, patient);
        expect(offer.options.every((o) => o.cover?.insurer === 'بیمهٔ تکمیلی')).toBe(true);

        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form });
        const frozen = (await frozenCover(db(), w.clinicId, t))!;
        expect(frozen.insurer_id).toBe(insurer);
        // A later change of the contract does not change a treatment already agreed.
        await saveCoverage(owner, insurer, { target: 'all', covered: false });
        expect((await frozenCover(db(), w.clinicId, t))!.split).toEqual(frozen.split);
        await saveCoverage(owner, insurer, { target: 'all', covered: true, ceiling_percent: 50, ceiling_rials: 30_000_000, franchise_percent: 10 });

        const page = await gather(owner, patient, { template: 'treatment_contract', source_id: t });
        const terms = page.content.terms ?? [];
        expect(terms).toContain(coverClause(frozen));
        expect(coverClause(frozen)).toContain('کسری آن به حساب اینجانب منظور می‌شود');
        expect(page.content.rows.map(([k]) => k)).toContain('سهم بیمار');
    });

    it('freezes nothing for a patient without insurance', async () => {
        const patient = await w.patient(w.clinicId, 'نادر');
        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form });
        expect(await frozenCover(db(), w.clinicId, t)).toBeNull();
    });
});
