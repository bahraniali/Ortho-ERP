import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import type { AuthUser } from '../src/domain/identity/users.js';
import { clinicInsurers, saveInsurer, setInsurance } from '../src/domain/payments/insurance.js';
import { removeTariff, saveTariff, serviceTariffs, splitByTariff } from '../src/domain/payments/levelTariffs.js';
import { coverClause, frozenCover, patientCover } from '../src/domain/payments/patientCover.js';
import { publishService, saveServiceDraft, serviceDetail, startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/** «بیمه در صف قیمت» (decisions/0223): an insurer's tariff per price level and the rule above it. */
describe('splitByTariff', () => {
    const t = { insurer_pays: 40_000_000, patient_share: 10_000_000, over_tariff: 'consent' as const };

    it('gives the tariff to the insurer and the patient, and the rest above it as the difference', () => {
        expect(splitByTariff(80_000_000, t)).toEqual({ insurer: 40_000_000, franchise: 10_000_000, remainder: 30_000_000, waived: 0, tariff: 50_000_000, over: 30_000_000 });
    });

    it('never lets the insurer pay more than the price: below the tariff both parts shrink in proportion', () => {
        expect(splitByTariff(25_000_000, t)).toEqual({ insurer: 20_000_000, franchise: 5_000_000, remainder: 0, waived: 0, tariff: 50_000_000, over: 0 });
        const odd = splitByTariff(33_333_333, t);
        expect(odd.insurer + odd.franchise).toBe(33_333_333);
    });
});

describe('level tariffs', () => {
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
        const level = (key: string, label: string, amount: number) => ({ ...def.pricing.levels[0], key, label, amount, answers: {} });
        await saveServiceDraft(owner, service, { ...def, pricing: { ...def.pricing, base: 0, levels: [level('metal', 'فلزی', 80_000_000), level('ceramic', 'سرامیکی', 120_000_000)], default_level: 'metal' } });
        await publishService(owner, service);
        insurer = await saveInsurer(owner, { name: 'بیمهٔ معلم', default_over_tariff: 'consent', default_share_percent: 20 });
    });

    it('keeps each insurer’s defaults for a new row', async () => {
        expect((await clinicInsurers(w.clinicId)).find((i) => i.id === insurer)).toMatchObject({ default_over_tariff: 'consent', default_share_percent: 20 });
    });

    it('covers a level by its tariff, frozen at start, with the difference named in the contract clause', async () => {
        await saveTariff(owner, service, { insurer_id: insurer, level_key: 'metal', insurer_pays: 40_000_000, patient_share: 10_000_000, over_tariff: 'consent' });
        const patient = await w.patient();
        await setInsurance(owner, patient, { insurer_id: insurer });
        const cover = (await patientCover(db(), w.clinicId, patient, service, 80_000_000, 'metal'))!;
        expect(cover.split).toEqual({ insurer: 40_000_000, franchise: 10_000_000, remainder: 30_000_000, waived: 0 });
        expect(cover.tariff).toMatchObject({ level: 'metal', tariff: 50_000_000, over: 30_000_000, over_tariff: 'consent' });
        expect(coverClause(cover)).toContain('مابه‌التفاوت');
        // A level without its own row has no cover here (the insurer has no percent coverage either).
        expect(await patientCover(db(), w.clinicId, patient, service, 120_000_000, 'ceramic')).toBeNull();

        const t = await startTreatment(owner, patient, { service_id: service, clinician_id: w.clinicianStaffId, form });
        expect((await frozenCover(db(), w.clinicId, t))?.tariff?.level).toBe('metal');
    });

    it('gives no cover above the tariff when the row says «بدون بیمه»', async () => {
        await saveTariff(owner, service, { insurer_id: insurer, level_key: 'ceramic', insurer_pays: 40_000_000, patient_share: 10_000_000, over_tariff: 'without' });
        const patient = await w.patient(w.clinicId, 'مینا');
        await setInsurance(owner, patient, { insurer_id: insurer });
        expect(await patientCover(db(), w.clinicId, patient, service, 120_000_000, 'ceramic')).toBeNull();
        expect((await patientCover(db(), w.clinicId, patient, service, 50_000_000, 'ceramic'))?.split.insurer).toBe(40_000_000);
    });

    it('saves from the treatment page and shows the rows and the insurers’ defaults there; only services.manage', async () => {
        const browser = await w.as(w.owner);
        const r = await browser.put(`/services/${service}/insurance-tariffs`, { insurer_id: insurer, level_key: 'metal', insurer_pays: 40_000_000, patient_share: 10_000_000, over_tariff: 'consent' });
        expect([302, 303]).toContain(r.status);
        const page = (await browser.page(`/services/${service}`)).body.props;
        expect(page.level_tariffs.find((t: { level_key: string }) => t.level_key === 'metal')).toMatchObject({ insurer_pays: 40_000_000 });
        expect(page.insurers).toEqual([expect.objectContaining({ id: insurer, default_over_tariff: 'consent', default_share_percent: 20 })]);
        expect((await (await w.as(w.assistant)).put(`/services/${service}/insurance-tariffs`, { insurer_id: insurer, level_key: 'metal', insurer_pays: 1 })).status).toBe(403);
    });

    it('replaces a row on save, removes it, and refuses another clinic’s insurer', async () => {
        await saveTariff(owner, service, { insurer_id: insurer, level_key: 'metal', insurer_pays: 45_000_000, over_tariff: 'patient_choice' });
        const rows = await serviceTariffs(w.clinicId, service);
        expect(rows.filter((r) => r.level_key === 'metal')).toEqual([expect.objectContaining({ insurer_pays: 45_000_000, patient_share: 0, over_tariff: 'patient_choice' })]);
        await removeTariff(owner, service, rows.find((r) => r.level_key === 'metal')!.id);
        expect((await serviceTariffs(w.clinicId, service)).map((r) => r.level_key)).toEqual(['ceramic']);
        await expect(saveTariff(owner, service, { insurer_id: 999_999, level_key: 'metal', insurer_pays: 1 })).rejects.toMatchObject({ errors: { insurer_id: expect.any(String) } });
        const audits = await db().selectFrom('audit_logs').select('action').where('action', 'like', 'insurer.tariff_%').execute();
        expect(audits.length).toBeGreaterThanOrEqual(4);
    });
});
