import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addActions, openSession, sessionView, signSession } from '../src/domain/clinical/sessions.js';
import { clinicLocations, saveItem } from '../src/domain/inventory/items.js';
import { recordMoves } from '../src/domain/inventory/ledger.js';
import { fakeLab } from '../src/domain/lab/fake/index.js';
import { saveNotificationRule } from '../src/domain/notifications/notify.js';
import { runNotificationWatch } from '../src/domain/notifications/watch.js';
import { startTreatment } from '../src/domain/services/store.js';
import { endVisit, startWalkIn } from '../src/domain/visits/visits.js';
import { World } from './world.js';

/** Phase 8.4's events: a signed session, an unanswered letter, a reorder (decisions/0104). */
describe('notification events', () => {
    let w: World;
    const told = (event: string) => db().selectFrom('notifications as n').innerJoin('staff as s', 's.id', 'n.staff_id').select(['n.title', 's.role', 'n.staff_id']).where('n.event', '=', event).where('n.clinic_id', '=', w.clinicId).orderBy('n.id').execute();

    beforeAll(async () => {
        w = await World.build();
        fakeLab.reset();
    });

    it('tells the desk of a signed session only when the clinic switched it on', async () => {
        const patient = await w.patient();
        await startTreatment(await w.user(w.owner), patient, { service_id: await w.serviceId('ortho_fixed'), clinician_id: w.clinicianStaffId, form: { jaw: 'both', bracket: 'metal', months: '18' } });
        const treatment = (await db().selectFrom('patient_treatments').select('id').where('patient_id', '=', patient).executeTakeFirstOrThrow()).id;
        const sign = async () => {
            const visit = await startWalkIn(await w.user(w.reception), { patient_id: patient, kind: 'walk_in' });
            const session = await openSession(await w.user(w.assistant), visit, treatment);
            await addActions(await w.user(w.assistant), session, { actions: [{ code: 'wire', details: { jaw: 'both', material: 'niti', size: 'r014' } }] });
            const view = await sessionView(await w.user(w.owner), session);
            await signSession(await w.user(w.owner), session, { version: view.version, outcome: view.outcomes[0]?.key, reason: 'آزمون' });
            await endVisit(await w.user(w.reception), visit, {});
        };
        await sign();
        expect(await told('session.signed')).toEqual([]);
        await saveNotificationRule(await w.user(w.owner), { event: 'session.signed', enabled: true, roles: ['reception'] });
        await sign();
        expect(await told('session.signed')).toEqual([expect.objectContaining({ role: 'reception', title: expect.stringContaining('امضا کرد') })]);
    });

    it('tells the writing doctor of a letter left unanswered past the clinic\'s days, once', async () => {
        const patient = await w.patient(w.clinicId, 'نیلوفر');
        const letter = (sentDaysAgo: number) => db().insertInto('letters').values({ clinic_id: w.clinicId, patient_id: patient, template_code: 'x', template_version: 1, purpose: 'referral', recipient_kind: 'external', recipient_name: 'دکتر جراح', subject: 'جراحی فک', body: '-', attachments: '[]', reply_kind: 'report', status: 'sent', clinician_id: w.clinicianStaffId, created_by: w.owner.id, sent_at: new Date(Date.now() - sentDaysAgo * 86400_000) }).executeTakeFirstOrThrow();
        await letter(20);
        await letter(5);
        expect(await runNotificationWatch()).toBeGreaterThanOrEqual(1);
        const rows = await told('letter.unanswered');
        expect(rows).toEqual([expect.objectContaining({ staff_id: w.clinicianStaffId, title: expect.stringContaining('«جراحی فک» نیلوفر') })]);
        await runNotificationWatch();
        expect(await told('letter.unanswered')).toHaveLength(1);
    });

    it('tells the manager and finance when an item\'s order-by day has come', async () => {
        const fin = await w.user(w.finance);
        const item = await saveItem(fin, null, { name: 'باندینگ', category: 'other', usage_unit: 'عدد', purchase_unit: 'بطری', per_purchase: 5, reorder_level: 10 });
        const main = (await clinicLocations(w.clinicId))[0].id;
        await recordMoves(db(), w.clinicId, null, [{ item_id: item, location_id: main, qty: 3, kind: 'purchase', unit_cost: 1000, ref_type: 'purchase', ref_id: null }]);
        // While the «کمبود کالا» task is on, the notification is off by default (decisions/0300: one event, one signal).
        await runNotificationWatch();
        expect(await told('stock.reorder')).toHaveLength(0);
        await db().insertInto('task_data_checks').values({ clinic_id: w.clinicId, check_key: 'stock_reorder', enabled: 0, role: 'finance', days: null }).execute();
        await runNotificationWatch();
        const rows = await told('stock.reorder');
        expect(rows.map((r) => r.role).sort()).toEqual(['finance', 'owner']);
        expect(rows[0].title).toContain('سفارش باندینگ (۴ بطری)');
        await runNotificationWatch();
        expect(await told('stock.reorder')).toHaveLength(2);
    });
});
