import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { previewGenerated } from '../src/domain/patients/generated.js';
import { citableRules, recordCitations, runIncentives } from '../src/domain/payments/incentives.js';
import { ledgerBalance } from '../src/domain/payments/ledger.js';
import { startTreatment } from '../src/domain/services/store.js';
import { World } from './world.js';

/** Penalties and rewards: cited in the contract, suggested, approved by finance (decisions/0080). Rials. */
describe('penalties and rewards', () => {
    let w: World;
    beforeAll(async () => {
        w = await World.build();
        const finance = await w.as(w.finance);
        expect((await finance.put('/incentives/rules', { event: 'no_show', amount: 5_000_000, active: true })).status).toBe(303);
        expect((await finance.put('/incentives/rules', { event: 'late_cancel', amount: 2_000_000, param: 24, active: true })).status).toBe(303);
        expect((await finance.put('/incentives/rules', { event: 'late_cancel', amount: 2_000_000, param: 500, active: true })).status).toBe(422);
        expect((await (await w.as(w.reception)).put('/incentives/rules', { event: 'no_show', amount: 1_000, active: true })).status).toBe(403);
    });

    /** A visit of this patient and its event, `hoursBefore` hours before it starts (negative: after). */
    const visitEvent = async (patient: number, to: 'no_show' | 'cancelled_by_patient', hoursBefore: number, at = new Date()) => {
        const starts = new Date(at.getTime() + hoursBefore * 3600_000);
        const a = await db().insertInto('appointments').values({ clinic_id: w.clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment'), day: starts.toISOString().slice(0, 10), starts_at: starts, ends_at: new Date(starts.getTime() + 1_200_000), status: to, source: 'staff' }).executeTakeFirstOrThrow();
        await db().insertInto('appointment_events').values({ clinic_id: w.clinicId, appointment_id: Number(a.insertId), from_status: 'confirmed', to_status: to, created_at: at }).execute();
        return Number(a.insertId);
    };
    const suggestionsOf = (patient: number) => db().selectFrom('incentive_suggestions').selectAll().where('patient_id', '=', patient).orderBy('id').execute();

    it('prints the active rules in the contract, versioned, and keeps the old version for who signed it', async () => {
        const patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const html = await previewGenerated(await w.user(w.reception), patient, { template: 'treatment_contract', source_id: treatment });
        expect(html).toContain('غیبت بدون اطلاع در نوبت: جریمهٔ ۵٬۰۰۰٬۰۰۰ ریال');
        expect(html).toContain('لغو نوبت کمتر از ۲۴ ساعت');
        const before = await citableRules(w.clinicId);
        expect((await (await w.as(w.finance)).put('/incentives/rules', { event: 'no_show', amount: 7_000_000, active: true })).status).toBe(303);
        expect((await citableRules(w.clinicId)).find((r) => r.event === 'no_show')).toMatchObject({ version: 2, amount: 7_000_000 });
        expect(before.find((r) => r.event === 'no_show')).toMatchObject({ version: 1, amount: 5_000_000 });
    });

    it('suggests only cited rules, only for what happened after signing, once; finance approves into the ledger', async () => {
        const signed = await w.patient();
        const unsigned = await w.patient();
        const old = new Date(Date.now() - 3 * 86400_000);
        await visitEvent(signed, 'no_show', -1, old); // before the contract: not charged
        const cited = (await citableRules(w.clinicId)).filter((r) => r.event !== 'no_show' || r.version === 2);
        await recordCitations(w.clinicId, signed, 999_001, cited);
        await visitEvent(signed, 'no_show', -1);
        await visitEvent(signed, 'cancelled_by_patient', 48); // two days ahead: not late
        await visitEvent(signed, 'cancelled_by_patient', 3);
        await visitEvent(unsigned, 'no_show', -1);
        expect(await runIncentives()).toBe(2);
        expect(await runIncentives()).toBe(0);
        const [noShow, late] = await suggestionsOf(signed);
        expect([noShow.amount, late.amount]).toEqual([7_000_000, 2_000_000]);
        expect(await suggestionsOf(unsigned)).toEqual([]);
        expect(await ledgerBalance(db(), w.clinicId, signed)).toBe(0);

        const finance = await w.as(w.finance);
        expect((await finance.page('/incentives')).body.props.suggestions).toHaveLength(2);
        expect((await finance.post(`/incentives/${noShow.id}/decide`, { approve: true })).status).toBe(303);
        expect(await ledgerBalance(db(), w.clinicId, signed)).toBe(7_000_000);
        expect((await finance.post(`/incentives/${noShow.id}/decide`, { approve: true })).status).toBe(422);
        expect((await finance.post(`/incentives/${late.id}/decide`, { approve: false })).status).toBe(422);
        expect((await finance.post(`/incentives/${late.id}/decide`, { approve: false, note: 'بیمار بیمار بود' })).status).toBe(303);
        expect(await ledgerBalance(db(), w.clinicId, signed)).toBe(7_000_000);
        expect((await (await w.as(w.otherOwner)).post(`/incentives/${late.id}/decide`, { approve: true })).status).toBe(404);
    });
});
